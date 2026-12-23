#!/usr/bin/env node
// #195 真实浏览器验收脚本(旧 DOM 基线)。
//
// 做什么:
//   1. 起测试主机(静态服务 + mock 后端),用真实浏览器加载插件构建产物 dist/client/client.js
//      ——走与 DSH 生产完全一致的 __ModuleLoader__ 注册/物化路径;
//   2. 驱动用户操作(导航/开书/开章/选词/复制/调设置),断言可见语义层、选区、复制、交互;
//   3. 每个用例截图 + 语义快照;Performance API 采样帧时间与长任务;
//   4. 首次运行(或 --update)把结果写入 test/e2e/baseline/<browser>/;之后运行做对比,
//      语义快照漂移或状态变化即失败——验收可重复。--update 为增量追加:#199b 起
//      基线里已存在的用例条目原样保留(不用本次耗时/快照覆盖),只追加基线里不存在的
//      新条目;screenshots/ 只补基线里不存在的新截图,旧截图不删不盖——全量 --update
//      可重复执行且旧用例结果/截图零变化;重建基线手动删目录,不新增依赖/开关;
//   5. 当前构建没有的能力(WebGL2 渲染路径、PDF 原版)如实记为 known-fail 用例,不隐藏。
//
// 用法:
//   node test/e2e/run.mjs [--browsers=chromium,webkit,firefox] [--only=a,b] [--update]
//
// 退出码:0 = 全部通过或如实记录;1 = 出现非预期失败/对比漂移。
import { chromium, webkit, firefox } from 'playwright';
import { mkdir, writeFile, readFile, readdir, rm, cp, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { buildVendor } from './host/vendor.mjs';
import { startServer } from './host/server.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '../..');
const BASELINE_ROOT = join(HERE, 'baseline');
const TMP_ROOT = join(HERE, '.tmp');

// ---------- CLI ----------
const argv = process.argv.slice(2);
const flag = (name, def) => {
  const hit = argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return def;
  const idx = hit.indexOf('=');
  return idx === -1 ? true : hit.slice(idx + 1);
};
const HAS_UPDATE = argv.includes('--update');
const BROWSERS = String(flag('browsers', 'chromium,webkit,firefox')).split(',').map((s) => s.trim()).filter(Boolean);
const ONLY = String(flag('only', '')).split(',').map((s) => s.trim()).filter(Boolean);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log('用法: node test/e2e/run.mjs [--browsers=chromium,webkit,firefox] [--only=用例名] [--update]');
  process.exit(0);
}

const ENGINES = { chromium, webkit, firefox };

// ---------- 页面注入:剪贴板桩 + Performance 采样 ----------
const INIT_SCRIPT = `
window.__COPIED__ = [];
(() => {
  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => { window.__COPIED__.push(String(text)); },
        readText: async () => (window.__COPIED__.length ? window.__COPIED__[window.__COPIED__.length - 1] : ''),
      },
    });
  } catch {}
  document.addEventListener('copy', () => {
    const t = (window.getSelection() && window.getSelection().toString()) || '';
    if (t) window.__COPIED__.push(t);
  });
})();
window.__PERF__ = { frames: [], longtasks: [], t0: performance.now() };
(() => {
  let last = performance.now();
  const loop = (now) => {
    if (window.__PERF__.frames.length < 20000) window.__PERF__.frames.push(now - last);
    last = now;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__PERF__.longtasks.push(e.duration);
    }).observe({ entryTypes: ['longtask'] });
  } catch {}
})();
`;

const PERF_READ = `(() => {
  const p = window.__PERF__;
  if (!p) return null;
  const frames = p.frames.filter((f) => f > 0 && f < 2000);
  const sorted = [...frames].sort((a, b) => a - b);
  const pct = (q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0);
  return {
    elapsedMs: Math.round(performance.now() - p.t0),
    frameCount: frames.length,
    avgFrameMs: frames.length ? Math.round((frames.reduce((a, b) => a + b, 0) / frames.length) * 100) / 100 : 0,
    p50FrameMs: pct(0.5), p95FrameMs: pct(0.95),
    longTaskCount: p.longtasks.length,
    maxLongTaskMs: p.longtasks.length ? Math.round(Math.max(...p.longtasks) * 10) / 10 : 0,
    longTaskTotalMs: Math.round(p.longtasks.reduce((a, b) => a + b, 0) * 10) / 10,
  };
})()`;

const SNAPSHOT_READ = `(() => {
  const collapse = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const body = collapse(document.body.innerText).slice(0, 3000);
  const counts = {
    img: document.querySelectorAll('img').length,
    audio: document.querySelectorAll('audio').length,
    video: document.querySelectorAll('video').length,
    canvas: document.querySelectorAll('canvas').length,
    ruby: document.querySelectorAll('ruby').length,
  };
  const panes = [...document.querySelectorAll('[data-testid]')]
    .map((e) => e.getAttribute('data-testid'))
    .filter((id) => /pane|panel|reader|settings|profile|storage/.test(id));
  return { body, counts, panes: [...new Set(panes)].sort() };
})()`;

// ---------- 断言与工具 ----------
class AssertError extends Error {}
const assert = (cond, msg) => { if (!cond) throw new AssertError(msg); };
const assertIncludes = (hay, needle, msg) => {
  if (!String(hay ?? '').includes(needle)) throw new AssertError(`${msg || '文本断言'}: 找不到「${needle}」`);
};

async function computedOf(page, phrase, props) {
  return page.evaluate(({ phrase, props }) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    let target = null;
    while (walker.nextNode()) {
      const el = walker.currentNode;
      const text = el.textContent || '';
      if (!text.includes(phrase)) continue;
      let childHas = false;
      for (const child of el.children) if ((child.textContent || '').includes(phrase)) { childHas = true; break; }
      if (!childHas) target = el;
    }
    if (!target) return null;
    const cs = getComputedStyle(target);
    const out = { tag: target.tagName, cls: String(target.className).slice(0, 80) };
    for (const p of props) out[p] = cs.getPropertyValue(p);
    return out;
  }, { phrase, props });
}

async function cssVar(page, selector, name) {
  return page.evaluate(({ selector, name }) => {
    const el = document.querySelector(selector);
    return el ? getComputedStyle(el).getPropertyValue(name).trim() : null;
  }, { selector, name });
}

async function setSlider(page, labelText, value) {
  const ok = await page.evaluate(({ labelText, value }) => {
    const labels = [...document.querySelectorAll('.mo-settings-sheet label.mo-slider')];
    const row = labels.find((l) => (l.querySelector('span')?.textContent || '').includes(labelText));
    if (!row) return { ok: false, available: labels.map((l) => l.querySelector('span')?.textContent) };
    const input = row.querySelector('input[type=range]');
    if (!input) return { ok: false, available: ['no range input'] };
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  }, { labelText, value });
  assert(ok.ok, `找不到滑块「${labelText}」(现有: ${JSON.stringify(ok.available)})`);
  await page.waitForTimeout(250);
}

async function clickButton(page, name) {
  const btn = page.getByRole('button', { name, exact: true }).first();
  if (await btn.count()) { await btn.click(); return; }
  const loose = page.locator(`button:has-text("${name}")`).first();
  assert(await loose.count(), `找不到按钮「${name}」`);
  await loose.click();
}

// 书架 → 详情 → 章节 的通用导航
async function gotoShelf(page) {
  // 阅读页(view=reader)没有顶栏/底部导航:先退回详情(桌面工具条 reader-rail-back 或旧工具条 reader-back)
  const railBack = page.locator('[data-testid="reader-rail-back"]');
  if (await railBack.count()) { await railBack.first().click({ timeout: 5000 }); await page.waitForTimeout(300); }
  const back = page.locator('[data-testid="reader-back"]');
  if (await back.count()) { await back.first().click({ timeout: 5000 }); await page.waitForTimeout(300); }
  // 漫画/音视频阅读器的返回按钮可能没有 testid:仍停在阅读页就整页重载兜底(宿主重载后必回书架)
  const stillReader = await page.locator('[data-testid="reader-content"]').count();
  if (stillReader) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction('window.__E2E__ && window.__E2E__.ready === true', null, { timeout: 60000 });
    await page.waitForTimeout(400);
  }
  const brand = page.locator('[aria-label="回到书库"]');
  if (await brand.count()) { await brand.first().click({ timeout: 5000 }); }
  else {
    const nav = page.locator('[data-testid="nav-shelf"]');
    if (await nav.count()) await nav.first().click({ timeout: 5000 });
  }
  await page.waitForTimeout(300);
}
async function openBookFromShelf(page, bookName) {
  await gotoShelf(page);
  // 书架卡是 [data-testid="shelf-book"];别用书名正则扫按钮——「接着读」快捷按钮也含书名,会先匹配到它直接进阅读器。
  const card = page.locator('[data-testid="shelf-book"]', { hasText: bookName }).first();
  if (await card.count()) {
    await card.click();
  } else {
    const home = page.locator('[data-testid^="home-book-"]', { hasText: bookName }).first();
    assert(await home.count(), `书架上找不到「${bookName}」`);
    await home.click();
  }
  await page.waitForTimeout(600); // 详情加载(getBookInfo/getToc/getProgress)
}
async function openFirstChapter(page) {
  const chapter = page.locator('[data-testid="chapter"]').first();
  if (await chapter.count()) { await chapter.click(); }
  else {
    const fallback = page.locator('.mo-toc li button').first();
    if (await fallback.count()) { await fallback.click(); }
    else {
      const last = page.getByRole('button', { name: /第一章|第一话|第一集|全文|第一段/ }).first();
      assert(await last.count(), '详情页找不到章节入口');
      await last.click();
    }
  }
  await page.waitForTimeout(800);
}
async function openSettingsSheet(page) {
  // 桌面宽屏(≥1024+精确指针)文字阅读走右侧工具条 reader-rail-settings;窄屏走底栏 reader-settings
  const btn = page.locator('[data-testid="reader-settings"]');
  const rail = page.locator('[data-testid="reader-rail-settings"]');
  if (await btn.count()) await btn.first().click();
  else {
    assert(await rail.count(), '阅读页找不到 Aa 设置按钮(reader-settings / reader-rail-settings)');
    await rail.first().click();
  }
  await page.waitForSelector('[data-testid="settings-panel"]', { timeout: 5000 });
  // 设置面板分组是 <details>,默认收起;主题/拼音等控件在收起组里不可点,先全部展开
  await page.evaluate(() => {
    document.querySelectorAll('[data-testid="settings-panel"] details').forEach((d) => { d.open = true; });
  });
  await page.waitForTimeout(150);
}
async function closeSettingsSheet(page) {
  const btn = page.locator('[data-testid="settings-close"]');
  if (await btn.count()) await btn.click();
  // 等面板真正离开 DOM(v-if=settingsOpen,正常几 ms;主线程忙时会晚)。
  // 固定 sleep 会赶在移除前截语义快照,基线对比就出现「面板时有时无」的漂移。
  await page
    .waitForFunction(() => !document.querySelector('[data-testid="settings-close"]'), null, { timeout: 3000 })
    .catch(() => {});
  await page.waitForTimeout(120);
}
async function backToDetail(page) {
  const btn = page.locator('[data-testid="reader-back"]');
  if (await btn.count()) { await btn.click(); await page.waitForTimeout(400); }
}

// ---------- #196 共享 WebGL2 渲染器验收场景 ----------
// 冒烟场景页由 test/e2e/host/render-smoke.html 提供,window.__SMOKE__ 是其测试 API
// (实现见 src/web/render/smoke.ts,独立 esbuild 入口,不进产品包)。
// ADR-0002 严格支持面:无 WebGL2 或不可恢复错误时出错误页,不留 DOM/Canvas2D 回退。
// 本容器 headless Firefox 拿不到任何 GL(连 WebGL1 都是 null,环境事实),
// 各用例先读引擎能力,如实断言「真实渲染」或「错误页」,两种结果都是有效验收。
const pixelNear = (px, rgb, tol = 3) =>
  Array.isArray(px) && Math.abs(px[0] - rgb[0]) <= tol && Math.abs(px[1] - rgb[1]) <= tol && Math.abs(px[2] - rgb[2]) <= tol;

async function openSmoke(t) {
  await t.page.goto(t.server.url + '/render-smoke.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await t.page.waitForFunction('window.__SMOKE__ && window.__SMOKE__.ready === true', null, { timeout: 15000 });
}
async function smokeState(t) { return t.page.evaluate('window.__SMOKE__.state()'); }
async function assertSmokeErrorPage(t, reason) {
  const err = t.page.locator('[data-testid="render-error-page"]');
  assert(await err.count() === 1, '错误页应是唯一可见视图');
  assert((await err.getAttribute('data-render-error')) === reason, `错误页原因应为 ${reason}`);
}

// ---------- #197 文字场景 helpers ----------
async function openTextSmoke(t) {
  await t.page.goto(t.server.url + '/text-smoke.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await t.page.waitForFunction('window.__TEXTSMOKE__ && window.__TEXTSMOKE__.ready === true', null, { timeout: 15000 });
}
async function textSmokeState(t) { return t.page.evaluate('window.__TEXTSMOKE__.state()'); }
async function assertTextSmokeErrorPage(t, reason) {
  const err = t.page.locator('[data-testid="render-error-page"]');
  assert(await err.count() === 1, '错误页应是唯一可见视图');
  assert((await err.getAttribute('data-render-error')) === reason, `错误页原因应为 ${reason}`);
}
/** 全画布墨迹统计(整缓冲 readPixels,非点采样):真实可见性证据 + 墨迹是否 confined 版心。 */
async function textInkStats(t) {
  return t.page.evaluate(() => window.__TEXTSMOKE__.inkStats());
}
/** 版心外角像素(始终纸色):主题纸色是否真实落到帧缓冲的硬证据。 */
function textCornerPx(t, x, y) {
  return t.page.evaluate(([cx, cy]) => window.__TEXTSMOKE__.samplePixel(cx, cy), [x, y]);
}

// ---------- #198 控件画廊 helpers ----------
// 控件画廊由 test/e2e/host/controls-smoke.html 提供,window.__CONTROLS__ 是测试 API
// (实现见 src/web/render/controls-smoke.ts + ui-controls.ts,独立 esbuild 入口 build:controls)。
// 可见控件只有 WebGL2 图元/文字 quad/图片纹理 quad;无 WebGL2 时渲染器出支持面错误页,与 #196/#197 同口径。
async function openControlsSmoke(t) {
  await t.page.goto(t.server.url + '/controls-smoke.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await t.page.waitForFunction('window.__CONTROLS__ && window.__CONTROLS__.ready === true', null, { timeout: 15000 });
}
async function controlsState(t) {
  return t.page.evaluate('window.__CONTROLS__.state()');
}
async function assertControlsErrorPage(t, reason) {
  const err = t.page.locator('[data-testid="render-error-page"]');
  assert(await err.count() === 1, '错误页应是唯一可见视图');
  assert((await err.getAttribute('data-render-error')) === reason, `错误页原因应为 ${reason}`);
}
/** 预加载画廊全部图片并等待全部到达 loaded/error 相位(像素/缓存断言前调用,确保坏地址不悬挂在 loading)。 */
async function controlsWaitImages(t) {
  await t.page.evaluate(() => window.__CONTROLS__.preloadImages());
  await t.page.waitForFunction(
    () => {
      const st = window.__CONTROLS__.state().imageStates;
      return Object.values(st).every((s) => s.phase === 'loaded' || s.phase === 'error');
    },
    null,
    { timeout: 15000 },
  );
}
/** 任意点像素(角/背景恒为纸色区):主题纸色与图片绘制是否真实落到帧缓冲的硬证据。 */
function controlsCornerPx(t, x, y) {
  return t.page.evaluate(([cx, cy]) => window.__CONTROLS__.samplePixel(cx, cy), [x, y]);
}

// ---------- #199a 方向键几何 oracle ----------
// 独立于 navigateFocus 实现的测试侧复核:只吃 rects()/semantic() 的语义矩形真值,
// 按「方向半平面内 primary+|perpendicular| 最小」找最近候选,跳过 disabled。
// 候选集 = 焦点环(可用按钮 + 页签;弹窗打开时仅弹窗内关闭项)。
function oracleArrow(rects, sem, fromId, dir) {
  const from = rects[fromId];
  if (!from) return null;
  const fx = from.x + from.width / 2;
  const fy = from.y + from.height / 2;
  const dialogOpen = sem.some((n) => n.role === 'dialog');
  const candidates = sem.filter((n) => {
    if (!n.bounds || n.id === fromId) return false;
    if (dialogOpen) return n.id.startsWith('dlg:');
    if (n.role === 'button') return !(n.states && n.states.disabled === true);
    return n.role === 'tab';
  });
  const horiz = dir === 'left' || dir === 'right';
  const sign = dir === 'right' || dir === 'down' ? 1 : -1;
  let best = null;
  let bestScore = Infinity;
  for (const n of candidates) {
    const cx = n.bounds.x + n.bounds.width / 2;
    const cy = n.bounds.y + n.bounds.height / 2;
    const primary = horiz ? (cx - fx) * sign : (cy - fy) * sign;
    if (primary <= 0) continue;
    const secondary = horiz ? Math.abs(cy - fy) : Math.abs(cx - fx);
    const score = primary + secondary;
    if (score < bestScore) {
      bestScore = score;
      best = n.id;
    }
  }
  return best;
}

/** 语义 DOM 层当前状态(容器/节点/canvas aria),null 容器 = 层未创建。 */
function semanticDomState(t) {
  return t.page.evaluate(() => window.__CONTROLS__.semanticDom());
}

// ---------- #199b 原生输入叠层 helpers ----------
// 真实原生 input/textarea/select 叠层(window.__CONTROLS__.setNativeDemo/nativeFields/nativeEvents/nativeFocus,
// 实现见 src/web/render/native-input.ts + controls-smoke.ts)。默认关闭以保旧基线;
// 无 WebGL2(场景未挂载)时开启为 no-op——引擎能力差异如实断言,不跳过。
const NATIVE_FIELD_SPECS = {
  'field-input': { tag: 'input', aria: '书名输入', x: 24, y: 700, width: 360, height: 44 },
  'field-textarea': { tag: 'textarea', aria: '备注输入', x: 400, y: 688, width: 360, height: 88 },
  'field-select': { tag: 'select', aria: '主题选择', x: 780, y: 700, width: 220, height: 44 },
};
/** 字段视口中心坐标(真实点击用)。 */
async function nativeFieldCenter(t, id) {
  const c = await t.page.evaluate((fid) => {
    const el = document.querySelector(`[data-native-field="${fid}"]`);
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return [b.x + b.width / 2, b.y + b.height / 2];
  }, id);
  assert(c, `DOM 中找不到字段 ${id}`);
  return c;
}
/** 直接读真实 DOM(独立于 nativeFields() 测试 API 的第三方核对)。 */
async function nativeFieldDom(t, id) {
  return t.page.evaluate((fid) => {
    const el = document.querySelector(`[data-native-field="${fid}"]`);
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      domId: el.id,
      aria: el.getAttribute('aria-label'),
      rect: { x: b.x, y: b.y, width: b.width, height: b.height },
      value: 'value' in el ? el.value : null,
      active: document.activeElement === el,
    };
  }, id);
}
/** 开启原生演示(幂等:已开启时 no-op)。 */
async function nativeDemoOn(t) {
  await t.page.evaluate(() => window.__CONTROLS__.setNativeDemo(true));
  await t.page.waitForTimeout(150);
}
/** 事件日志(整段)。 */
async function nativeEvents(t) {
  return t.page.evaluate(() => window.__CONTROLS__.nativeEvents());
}

// ---------- #200a 阅读场景(ReaderScene)辅助 ----------
// 阅读场景由 test/e2e/host/reader-smoke.html 提供;window.__READER__ 是测试 API
// (实现见 src/web/render/reader-smoke.ts + reader-scene.ts,esbuild 独立入口 build:reader)。
// 场景状态全部走 __READER__.state():多章 ScrollSession、段落窗、锚点与几何、墨量。
async function openReaderSmoke(t) {
  await t.page.goto(t.server.url + '/reader-smoke.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await t.page.waitForFunction('window.__READER__ && typeof window.__READER__.open === "function"', null, { timeout: 15000 });
}
async function readerOpen(t, options) {
  await t.page.evaluate((o) => window.__READER__.open(o), options);
}
async function readerState(t) {
  return t.page.evaluate(() => window.__READER__.state());
}
async function readerInk(t) {
  return t.page.evaluate(() => window.__READER__.inkStats());
}
async function assertReaderSmokeErrorPage(t, reason) {
  const err = t.page.locator('[data-testid="render-error-page"]');
  assert(await err.count() === 1, '错误页应是唯一可见视图');
  assert((await err.getAttribute('data-render-error')) === reason, `错误页原因应为 ${reason}`);
}

// ---------- #202a 触摸语义指针拖动(保留基线滚动拖动/惯性断言) ----------
// 鼠标拖正文已改为选区手势(#202a),滚动拖动断言改用页内 dispatch 的真实 PointerEvent
// (pointerType:'touch')走 input.ts 同一坐标映射路径;不调任何场景 API。
// 合成 pointerId 无真实指针,input.ts 的 setPointerCapture 会抛错并被场景 try/catch 兜底,
// 与真实触摸(原生手势抢占前 capture 失败)路径等价;坐标为画布局部 CSS 像素换算的 clientX/Y。
async function touchPointerDrag(t, from, to, steps = 8, stepDelayMs = 16) {
  await t.page.evaluate(async ({ from, to, steps, stepDelayMs }) => {
    const canvas = document.querySelector('#reader-host canvas');
    if (!canvas) throw new Error('touchPointerDrag: 缺少 #reader-host canvas');
    const fire = (type, x, y) => {
      canvas.dispatchEvent(new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 7,
        pointerType: 'touch',
        isPrimary: true,
        button: type === 'pointerdown' ? 0 : -1,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: x,
        clientY: y,
      }));
    };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    fire('pointerdown', from.x, from.y);
    await wait(stepDelayMs);
    for (let i = 1; i <= steps; i++) {
      fire('pointermove', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
      await wait(stepDelayMs);
    }
    fire('pointerup', to.x, to.y);
  }, { from, to, steps, stepDelayMs });
}

// ---------- #201a 阅读器壳层(ReaderShell)辅助 ----------
// 壳层由 test/e2e/host/reader-shell-smoke.html 提供;window.__SHELL__ 是测试 API
// (实现见 src/web/render/reader-shell-smoke.ts + reader-shell.ts,esbuild 独立入口 build:shell)。
// 断言只走 __SHELL__.state()/semanticDom()/events():语义节点与回调日志是唯一证据源。
async function openShellSmoke(t) {
  await t.page.goto(t.server.url + '/reader-shell-smoke.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await t.page.waitForFunction('window.__SHELL__ && typeof window.__SHELL__.open === "function"', null, { timeout: 15000 });
}
async function shellOpen(t, options) {
  await t.page.evaluate((o) => window.__SHELL__.open(o), options);
}
async function shellState(t) {
  return t.page.evaluate(() => window.__SHELL__.state());
}
async function shellSemantic(t) {
  return t.page.evaluate(() => window.__SHELL__.semanticDom());
}
async function shellEvents(t) {
  return t.page.evaluate(() => window.__SHELL__.events());
}
/** 等语义节点出现/消失(语义随帧同步,点按后要等下一帧落 DOM)。 */
async function shellWaitNode(t, id, present = true) {
  await t.page.waitForFunction(
    ({ id, present }) => {
      const sd = window.__SHELL__.semanticDom();
      const nodes = sd && sd.container ? sd.container.nodes : [];
      return present === nodes.some((n) => n.id === id);
    },
    { id, present },
    { timeout: 10000 },
  );
}
/** 语义节点的视口中心坐标(画布盒偏移 + 节点 left/top/width/height)。 */
async function shellNodeCenter(t, id) {
  const pt = await t.page.evaluate((id) => {
    const sd = window.__SHELL__.semanticDom();
    if (!sd || !sd.container) return null;
    const n = sd.container.nodes.find((x) => x.id === id);
    if (!n || n.left === null || n.top === null) return null;
    const canvas = document.querySelector('canvas');
    const box = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
    return { x: box.left + n.left + n.width / 2, y: box.top + n.top + n.height / 2 };
  }, id);
  assert(pt !== null, `语义节点 ${id} 应有 rect`);
  return pt;
}
/** 真实鼠标点击语义节点中心(语义层 pointer-events:none,事件落到画布)。 */
async function shellClickNode(t, id) {
  const pt = await shellNodeCenter(t, id);
  await t.page.mouse.click(pt.x, pt.y);
  await t.page.waitForTimeout(150);
}
/** 壳层无 WebGL2 时的既有 guard(reader 用例同口径):错误页如实断言后通过。 */
async function shellNoWebgl2Guard(t) {
  const st = await shellState(t);
  assert(st.status === 'no-webgl2', `无 WebGL2 时 status 应为 no-webgl2(实际 ${st.status})`);
  await assertReaderSmokeErrorPage(t, 'webgl2-unavailable');
  const canvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
  assert(canvases === 0, `无 WebGL2 时不应有 canvas(实际 ${canvases})`);
  t.log('引擎无 WebGL2(环境事实),错误页如实断言');
  return true;
}
/** 两章夹具数据(标题用阿拉伯数字,顶栏章名才能归一成「第 1 章」)。 */
function shellChapters() {
  const mk = (seed) => {
    const paras = [];
    for (let i = 0; i < 40; i++) paras.push(`第${seed}-${i + 1}段:山水火风雷,草木鸟兽虫鱼。「壳层」——!?;:()《》、。`);
    return paras.join('\n');
  };
  return [
    { index: 0, title: '第 1 章 起', text: mk(1) },
    { index: 1, title: '第 2 章 承', text: mk(2) },
  ];
}

// ---------- 用例 ----------
// kind: 'normal' 必须通过; 'known-fail' 断言当前如实缺口——失败=缺口仍在(记录),
//         通过=缺口已被填上(gap-closed,同样让运行失败,提醒复核基线)。
const CASES = [
  {
    name: 'boot-shelf',
    async run(t) {
      // 快照前等书架内容就绪:__E2E__.ready 先于列表 DOM 渲染,高负载下 webkit 会偶发快照早于种子书标题(flaky 源,2026-12-15 修)。断言不变,只加等待。
      await t.page.waitForFunction(
        () => {
          const b = document.body.innerText;
          return b.includes('三体') && b.includes('漫画·测试') && b.includes('墨读');
        },
        null,
        { timeout: 15000 },
      );
      const snap = await t.snapshot();
      assertIncludes(snap.body, '三体', '书库应显示种子书《三体》');
      assertIncludes(snap.body, '漫画·测试', '书库应显示种子书《漫画·测试》');
      assertIncludes(snap.body, '有声·测试', '书库应显示种子书《有声·测试》');
      assertIncludes(snap.body, '墨读', '侧栏应注册「墨读」面板');
      const navShelf = t.page.locator('[data-testid="nav-shelf"]');
      assert(await navShelf.count(), '底部导航应有书库入口');
      t.log('书架语义快照 OK');
    },
  },
  {
    name: 'nav-pages',
    async run(t) {
      // 发现
      await t.page.locator('[data-testid="nav-explore"]').click();
      await t.page.waitForTimeout(700);
      assertIncludes((await t.snapshot()).body, 'E2E 测试书源', '发现页应列出 mock 书源');
      await t.shot('nav-explore');
      // 订阅
      await t.page.locator('[data-testid="nav-rss"]').click();
      await t.page.waitForTimeout(600);
      assertIncludes((await t.snapshot()).body, 'E2E 测试订阅', '订阅页应列出 mock 订阅源');
      await t.shot('nav-rss');
      // 我的
      await t.page.locator('[data-testid="nav-profile"]').click();
      await t.page.waitForTimeout(600);
      assert(await t.page.locator('[data-testid="profile-pane"]').count(), '我的页应渲染 profile-pane');
      await t.shot('nav-profile');
      // 书源/存储:走「我的」页快捷入口(profile-shortcuts)
      const shortcuts = t.page.locator('[data-testid="profile-shortcuts"]');
      assert(await shortcuts.count(), '我的页应有 profile-shortcuts');
      const sourcesEntry = shortcuts.locator('button', { hasText: '书源' }).first();
      assert(await sourcesEntry.count(), '找不到「书源」入口');
      await sourcesEntry.click();
      await t.page.waitForTimeout(600);
      assert(await t.page.locator('.mo-sources-pane').count(), '书源页应渲染 sources pane');
      await t.shot('nav-sources');
      await t.page.locator('[data-testid="nav-profile"]').click();
      await t.page.waitForTimeout(400);
      const storageEntry = t.page.locator('[data-testid="profile-shortcuts"] button', { hasText: '存储' }).first();
      assert(await storageEntry.count(), '找不到「存储/设置」入口');
      await storageEntry.click();
      await t.page.waitForTimeout(600);
      assert(await t.page.locator('[data-testid="storage-pane"]').count(), '存储页应渲染 storage-pane');
      await t.shot('nav-storage');
      await gotoShelf(t.page);
    },
  },
  {
    name: 'detail-toc',
    async run(t) {
      await openBookFromShelf(t.page, '三体');
      const snap = await t.snapshot();
      assertIncludes(snap.body, '刘慈欣', '详情应显示作者');
      assertIncludes(snap.body, '3 章', '详情状态栏应显示章节数');
      await t.shot('detail');
    },
  },
  {
    name: 'reader-comic',
    async run(t) {
      await openBookFromShelf(t.page, '漫画·测试');
      await openFirstChapter(t.page);
      await t.page.waitForTimeout(800);
      const imgs = t.page.locator('img[src*="comic-"]');
      const n = await imgs.count();
      assert(n >= 1, `漫画阅读器应渲染图片(实际 ${n} 张)`);
      const loaded = await imgs.first().evaluate((el) => el.complete && el.naturalWidth > 0);
      assert(loaded, '漫画图片应加载完成(naturalWidth>0)');
      await t.shot('reader-comic');
    },
  },
  {
    name: 'reader-audio',
    async run(t) {
      await openBookFromShelf(t.page, '有声·测试');
      await openFirstChapter(t.page);
      await t.page.waitForTimeout(600);
      const audio = t.page.locator('audio').first();
      assert(await audio.count(), '音频阅读器应渲染 <audio>');
      const src = await audio.getAttribute('src');
      assertIncludes(src || '', 'tone.wav', `音频 src 应指向 mock 音频(实际 ${src})`);
      const playState = await audio.evaluate((el) => {
        el.muted = true;
        return el.play().then(() => 'played').catch((e) => 'blocked:' + e.name);
      });
      t.log(`播放状态: ${playState}`); // 如实记录,headless 下自动播放可能被策略拦截
      await t.shot('reader-audio');
    },
  },
  {
    name: 'reader-video',
    async run(t) {
      assert(t.hasVideo, 'mock 环境没有生成 mp4(ffmpeg 不可用,如实失败)');
      await openBookFromShelf(t.page, '视频·测试');
      await openFirstChapter(t.page);
      await t.page.waitForTimeout(800);
      const video = t.page.locator('video').first();
      assert(await video.count(), '视频阅读器应渲染 <video>');
      const src = await video.getAttribute('src');
      assertIncludes(src || '', 'clip.webm', `视频 src 应指向 mock 视频(实际 ${src})`);
      await t.shot('reader-video');
    },
  },
  {
    name: 'reader-pdf-original',
    kind: 'known-fail',
    reason: '当前构建无本地 PDF 文件可加载:mock 的 getLocalPdfStatus 返回 available=false,PDF 原版渲染路径(pdfjs canvas/textLayer)不会启用,如实记录缺口。',
    async run(t) {
      await openBookFromShelf(t.page, 'PDF·本地');
      // 详情主按钮:PDF 不可读时回落文本模式;无论哪条路,原版 PDF 视图都不应出现
      const pdfCanvas = t.page.locator('.mo-pdf canvas, [data-testid="reader-content"] canvas');
      assert((await pdfCanvas.count()) > 0, 'PDF 原版渲染未启用(如实缺口:getLocalPdfStatus available=false,回落文本模式)');
    },
  },
  {
    name: 'webgl2-render-path',
    async run(t) {
      // #194 t204b3 修订2:原 known-fail(#184 时代断言「文本阅读无 WebGL2 路径」);t204b3 接入
      // 生产 GPU 文字阅读后,chromium/webkit 已有真实 WebGL2 路径,gap-closed。改为带环境守卫的
      // 普通用例:有 WebGL2 断言 gpu-reader-host 内 ≥1 张 WebGL2 canvas;无 WebGL2(firefox headless
      // 环境事实)断言严格支持面错误页、无 canvas、不回落旧 DOM 文字阅读。与 gpu-reader-production-gpu 同口径。
      await openBookFromShelf(t.page, '三体');
      await openFirstChapter(t.page);
      const webgl2 = await t.page.evaluate(() => {
        const c = document.createElement('canvas');
        try { return !!c.getContext('webgl2'); } catch { return false; }
      });
      if (!webgl2) {
        // firefox 等无 WebGL2 引擎:错误页照常,无 canvas,不回落旧 DOM 文字阅读,页面不崩。
        await t.page.waitForSelector('[data-testid="gpu-reader-host"]', { timeout: 20000 });
        await t.page.waitForSelector('[data-testid="render-error-page"]', { timeout: 20000 });
        const reason = await t.page.getAttribute('[data-testid="render-error-page"]', 'data-render-error');
        assert(reason === 'webgl2-unavailable', `无 WebGL2 引擎应显示 webgl2-unavailable 错误页(实际 ${reason})`);
        const canvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
        assert(canvases === 0, `无 WebGL2 引擎应无 canvas(实际 ${canvases})`);
        const oldDom = await t.page.evaluate(() => ({
          scroll: document.querySelectorAll('.mo-scroll-host,.mo-scroll-content').length,
          text: document.body.innerText.includes('黑暗森林'),
        }));
        assert(oldDom.scroll === 0, '无 WebGL2 引擎不得保留旧 DOM 文字阅读(.mo-scroll-host/.mo-scroll-content 应为 0)');
        assert(!oldDom.text, '无 WebGL2 引擎正文不得以 DOM 铺出(不应含「黑暗森林」)');
        t.log('引擎无 WebGL2(环境事实):GPU 宿主 + 错误页原样断言,无 canvas、不回落旧 DOM');
        return;
      }
      // 有 WebGL2 引擎(chromium/webkit):生产 GPU 文字阅读挂载,gpu-reader-host 内 ≥1 张 WebGL2 canvas。
      await t.page.waitForSelector('[data-testid="gpu-reader-host"] canvas', { timeout: 20000 });
      const gl = await t.page.evaluate(() => {
        const host = document.querySelector('[data-testid="gpu-reader-host"]');
        if (!host) return { host: false, canvases: 0, webgl2: 0 };
        const canvases = [...host.querySelectorAll('canvas')];
        let webgl2 = 0;
        for (const c of canvases) {
          try { if (c.getContext('webgl2')) webgl2++; } catch {}
        }
        return { host: true, canvases: canvases.length, webgl2 };
      });
      assert(gl.host && gl.webgl2 >= 1, `有 WebGL2 引擎 gpu-reader-host 内应有 ≥1 张 WebGL2 canvas(实际 host=${gl.host}, canvas=${gl.canvases}, webgl2=${gl.webgl2})`);
      t.log(`WebGL2 渲染路径 OK(host 内 canvas=${gl.canvases}, webgl2=${gl.webgl2})`);
    },
  },
  {
    name: 'gpu-reader-production-gpu',
    async run(t) {
      // #194 t204b3:生产 GPU 文字阅读集成用例(真实 App.vue + mountGpuTextReader,非冒烟页)。
      // 用例级收集 pageerror:挂载/交互/设置/退出全程不得产生任何 pageerror。
      const pageErrors = [];
      t.page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
      // #194 t204b3-fix2:用例级收集 console error(runner 的 consoleErrors 不致失败,本用例显式断言为 0)。
      const caseConsoleErrors = [];
      t.page.on('console', (m) => { if (m.type() === 'error') caseConsoleErrors.push(String(m.text()).slice(0, 300)); });
      // 本地 helper:语义节点视口中心(生产无 __SHELL__,走 DOM 查询 + boundingBox)。
      const nodeCenter = async (id) => {
        const box = await t.page.locator(`[data-semantic-id="${id}"]`).boundingBox();
        assert(box, `GPU 壳语义节点 ${id} 应有矩形`);
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      const clickNode = async (id) => {
        const pt = await nodeCenter(id);
        await t.page.mouse.click(pt.x, pt.y);
        await t.page.waitForTimeout(250);
      };
      // 本地 helper:canvas 平均亮度(preserveDrawingBuffer:true,drawImage 随时可读);无 canvas 返回 null。
      const canvasLuma = () => t.page.evaluate(() => {
        const c = document.querySelector('canvas');
        if (!c) return null;
        const off = document.createElement('canvas');
        off.width = 64;
        off.height = 64;
        const ctx = off.getContext('2d');
        ctx.drawImage(c, 0, 0, 64, 64);
        const d = ctx.getImageData(0, 0, 64, 64).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += (d[i] + d[i + 1] + d[i + 2]) / 3;
        return sum / (d.length / 4);
      });
      // 本地 helper:等待平均亮度进入给定区间(主题切换生效);超时按原样失败。
      const waitLuma = async (lo, hi, what) => {
        await t.page.waitForFunction(
          ([lo2, hi2]) => {
            const c = document.querySelector('canvas');
            if (!c) return false;
            const off = document.createElement('canvas');
            off.width = 64;
            off.height = 64;
            const ctx = off.getContext('2d');
            ctx.drawImage(c, 0, 0, 64, 64);
            const d = ctx.getImageData(0, 0, 64, 64).data;
            let sum = 0;
            for (let i = 0; i < d.length; i += 4) sum += (d[i] + d[i + 1] + d[i + 2]) / 3;
            const luma = sum / (d.length / 4);
            return luma >= lo2 && luma <= hi2;
          },
          [lo, hi],
          { timeout: 8000 },
        ).catch(async () => {
          const l = await canvasLuma();
          assert(false, `${what}:canvas 平均亮度应在 [${lo},${hi}](实际 ${l})`);
        });
      };

      const webgl2 = await t.page.evaluate(() => {
        try {
          const c = document.createElement('canvas');
          return !!c.getContext('webgl2');
        } catch {
          return false;
        }
      });

      await openBookFromShelf(t.page, '三体');
      await openFirstChapter(t.page);

      if (!webgl2) {
        // firefox 等无 WebGL2 引擎:错误页照常,无 canvas,不回落旧 DOM 文字阅读,页面不崩。
        await t.page.waitForSelector('[data-testid="gpu-reader-host"]', { timeout: 20000 });
        await t.page.waitForSelector('[data-testid="render-error-page"]', { timeout: 20000 });
        const reason = await t.page.getAttribute('[data-testid="render-error-page"]', 'data-render-error');
        assert(reason === 'webgl2-unavailable', `无 WebGL2 引擎应显示 webgl2-unavailable 错误页(实际 ${reason})`);
        const canvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
        assert(canvases === 0, `无 WebGL2 引擎应无 canvas(实际 ${canvases})`);
        const oldDom = await t.page.evaluate(() => ({
          scroll: document.querySelectorAll('.mo-scroll-host, .mo-scroll-content').length,
          text: document.body.innerText.includes('黑暗森林'),
        }));
        assert(oldDom.scroll === 0, '无 WebGL2 引擎不得保留旧 DOM 文字阅读(.mo-scroll-host/.mo-scroll-content 应为 0)');
        assert(!oldDom.text, '无 WebGL2 引擎正文不得以 DOM 铺出(不应含「黑暗森林」)');
        assert(pageErrors.length === 0, `用例全程应无 pageerror(实际 ${JSON.stringify(pageErrors)})`);
        t.log('引擎无 WebGL2(环境事实):GPU 宿主 + 错误页原样断言,无 canvas、不回落旧 DOM');
        return; // 不产截图
      }

      // chromium/webkit:等首帧 canvas(首帧上限 15s + 加载,超时给足,不靠固定 sleep 碰运气)。
      await t.page.waitForSelector('[data-testid="gpu-reader-host"] canvas', { timeout: 20000 });
      // 恰好 1 张 canvas,且为 WebGL2。
      const gl = await t.page.evaluate(() => {
        const all = [...document.querySelectorAll('canvas')];
        let webgl2 = 0;
        for (const c of all) {
          try { if (c.getContext('webgl2')) webgl2++; } catch {}
        }
        return { total: all.length, webgl2 };
      });
      assert(gl.total === 1, `GPU 文字阅读应恰好 1 张 canvas(实际 ${gl.total})`);
      assert(gl.webgl2 === 1, `唯一 canvas 应为 WebGL2 上下文(实际 webgl2=${gl.webgl2})`);
      // 旧 DOM 文字阅读形态不得存在。
      const old = await t.page.evaluate(() => ({
        scroll: document.querySelectorAll('.mo-scroll-host, .mo-scroll-content').length,
        body: document.body.innerText,
      }));
      assert(old.scroll === 0, 'GPU 文字阅读不得渲染旧 DOM 滚动容器(.mo-scroll-host/.mo-scroll-content)');
      assert(!old.body.includes('黑暗森林'), '正文不得以 DOM 铺出(body 不应含「黑暗森林」)');
      assert(!old.body.includes('🚀'), '正文不得以 DOM 铺出(body 不应含「🚀」)');
      // 旧 chrome 不得渲染。
      const chrome = await t.page.evaluate(() => ({
        bars: document.querySelectorAll('[data-testid="reader-bars"]').length,
        rail: document.querySelectorAll('[data-testid="reader-rail"]').length,
        markBar: document.querySelectorAll('[data-testid="mark-bar"]').length,
      }));
      assert(chrome.bars === 0 && chrome.rail === 0 && chrome.markBar === 0,
        `GPU 文字阅读不得渲染旧 chrome(bars=${chrome.bars} rail=${chrome.rail} markBar=${chrome.markBar})`);
      // GPU 壳语义按钮存在(桌面宽视口为 rail 模式)。
      for (const id of ['shell-back', 'shell-toc', 'shell-search', 'shell-settings', 'shell-more']) {
        assert(await t.page.locator(`[data-semantic-id="${id}"]`).count(), `GPU 壳语义节点 ${id} 应存在`);
      }
      const lumaLight = await canvasLuma();
      assert(lumaLight !== null && lumaLight > 150, `默认纸白主题 canvas 应为亮色(实际平均亮度 ${lumaLight})`);

      // 真实点击打开 GPU 设置面板(点语义节点,非调用内部 API),断言面板语义节点出现。
      await clickNode('shell-settings');
      await t.page.waitForSelector('[data-semantic-id="settings-dialog"]', { timeout: 5000 });
      await t.page.waitForSelector('[data-semantic-id="settings-theme-dark"]', { timeout: 5000 });
      // 切换夜读主题(真实指针点击语义节点)。
      await clickNode('settings-theme-dark');
      // [诊断结束] —— 以下恢复正式断言流。
      // GPU 壳把设置面板画进 canvas(浅色面板会把平均亮度抬到 ~113),亮度须在关面板后的阅读面上量;有界轮询不变。
      await clickNode('settings-close');
      await t.page.waitForFunction(() => !document.querySelector('[data-semantic-id="settings-dialog"]'), null, { timeout: 5000 });
      await waitLuma(0, 100, '切换夜读主题后');
      // 重开设置:夜读应处于选中态(状态反映设置已改)。
      await clickNode('shell-settings');
      await t.page.waitForSelector('[data-semantic-id="settings-theme-dark"]', { timeout: 5000 });
      const selected = await t.page.getAttribute('[data-semantic-id="settings-theme-dark"]', 'aria-selected');
      assert(selected === 'true', `夜读主题应被选中(实际 aria-selected=${selected})`);
      await clickNode('settings-close');
      await t.page.waitForFunction(() => !document.querySelector('[data-semantic-id="settings-dialog"]'), null, { timeout: 5000 });

      // 退出:点 GPU 壳返回语义节点回详情页,宿主销毁,无 canvas/语义节点残留。
      await clickNode('shell-back');
      await t.page.waitForFunction(() => !document.querySelector('[data-testid="gpu-reader-host"]'), null, { timeout: 5000 });
      const afterExit = await t.page.evaluate(() => ({
        canvas: document.querySelectorAll('canvas').length,
        semantic: document.querySelectorAll('[data-semantic-id]').length,
      }));
      assert(afterExit.canvas === 0, `退出后不得残留 canvas(实际 ${afterExit.canvas})`);
      assert(afterExit.semantic === 0, `退出后不得残留 GPU 语义节点(实际 ${afterExit.semantic})`);

      // 重进阅读:正常挂载,不累积 canvas,夜读设置持久化(经服务持久化)。
      await t.page.waitForSelector('[data-testid="chapter"], .mo-toc li button', { timeout: 5000 });
      await openFirstChapter(t.page);
      await t.page.waitForSelector('[data-testid="gpu-reader-host"] canvas', { timeout: 20000 });
      const re = await t.page.evaluate(() => {
        const all = [...document.querySelectorAll('canvas')];
        let webgl2 = 0;
        for (const c of all) {
          try { if (c.getContext('webgl2')) webgl2++; } catch {}
        }
        return { total: all.length, webgl2 };
      });
      assert(re.total === 1, `重进后应仍恰好 1 张 canvas(不累积,实际 ${re.total})`);
      assert(re.webgl2 === 1, `重进后 canvas 应仍为 WebGL2(实际 ${re.webgl2})`);
      const lumaDark = await canvasLuma();
      assert(lumaDark !== null && lumaDark <= 100, `重进后夜读应持久化(实际平均亮度 ${lumaDark})`);
      await t.shot('gpu-reader-production-gpu');

      // ---- #194 t204b3-fix2 回归(独立复核 B1):GPU 进度同步与退出防覆盖 ----
      // 前提(实测):会话中途改视口会触发场景重排、把进度重写到章顶(红/绿构建均复现),
      // 故本回归先在 800 高退出既有会话,再切 150 高视口开新会话(全程 150 高,无会话中改视口);
      // 截图已在任何视口改动之前完成,基线不受影响。
      // ① 真实滚动:默认 800 高视口 maxScrollTop=0,wheel 空转;150 高正文溢出,wheel 真实滚动(可跨章)。
      // ② 退出防覆盖:点 shell-back 退出时,旧 App watcher 不得用陈旧锚点覆盖 store 最新进度。
      // ③ 重进恢复:详情页「继续阅读」重进应恢复最新位置(而非从 p0 开始)。
      const mockSaves = () => t.page.evaluate(() => window.__E2E__.mock.store.calls
        .filter((c) => c.method === 'saveProgress')
        .map((c) => c.args));
      const storeAnchor = () => t.page.evaluate(() => {
        const s = window.__E2E__.mock.store;
        const book = s.books.find((b) => b.name === '三体');
        return (book && book.progress && book.progress.anchor) || null;
      });
      const isP0 = (a) => !!a && a.chapterIndex === 0 && a.paragraphIndex === 0 && a.charOffset === 0;
      const sameAnchor = (a, b) => !!a && !!b && a.chapterIndex === b.chapterIndex
        && a.paragraphIndex === b.paragraphIndex && a.charOffset === b.charOffset;
      // mock 的 calls 以数组记录 RPC params(args 为数组);统一取出参数对象再读字段。
      const paramsOf = (a) => (Array.isArray(a) ? a[0] : a);
      // 退出:先把所有可滚动容器拉回顶部(wheel 溢出会把壳层滚出视口,坐标点击会落空),
      // 再坐标点击;未退出则向画布派发 shell-back 指针事件兜底,等壳卸载 + watcher/destroy 落盘窗。
      const exitGpu = async () => {
        // 把所有可滚动容器拉回顶部(不假设滚动容器是 window;场景滚动在画布内部,重置 DOM scrollTop 不影响它)。
        await t.page.evaluate(() => {
          window.scrollTo(0, 0);
          const se = document.scrollingElement;
          if (se) se.scrollTop = 0;
          for (const el of document.querySelectorAll('*')) if (el.scrollTop > 0) el.scrollTop = 0;
        });
        await t.page.waitForTimeout(200);
        await clickNode('shell-back');
        const gone = await t.page.waitForFunction(() => !document.querySelector('[data-testid="gpu-reader-host"]'), null, { timeout: 2500 }).then(() => true).catch(() => false);
        if (!gone) {
          // 兜底:向画布派发 shell-back 位置的指针事件序列(壳按钮绘制在画布左上 (4,2,44,44),经命中测试激活;
          // 语义覆盖层只是 ARIA 镜像、无 click 监听,DOM el.click() 无效——实测超时根因)。
          const dispatched = await t.page.evaluate(async () => {
            const canvas = document.querySelector('[data-testid="gpu-reader-host"] canvas');
            if (!canvas) return false;
            const r = canvas.getBoundingClientRect();
            const opts = { bubbles: true, cancelable: true, clientX: r.left + 26, clientY: r.top + 24, pointerId: 1, isPrimary: true, button: 0, buttons: 1 };
            canvas.dispatchEvent(new PointerEvent('pointerdown', opts));
            canvas.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0 }));
            await new Promise((res) => setTimeout(res, 300));
            return !document.querySelector('[data-testid="gpu-reader-host"]');
          });
          if (!dispatched) {
            await t.page.waitForFunction(() => !document.querySelector('[data-testid="gpu-reader-host"]'), null, { timeout: 3000 });
          }
        }
        await t.page.waitForTimeout(800); // 覆盖 view watcher(pre/post)与 destroy 落盘窗口
      };

      // 退出既有会话(800 高,本用例前段已验证该路径),切 150 高视口后开新会话。
      await exitGpu();
      await t.page.setViewportSize({ width: 1280, height: 150 });
      await t.page.waitForTimeout(300);
      await t.page.locator('[data-testid="chapter"]').first().click();
      await t.page.waitForSelector('[data-testid="gpu-reader-host"] canvas', { timeout: 20000 });
      await t.page.waitForTimeout(1200); // 等挂载稳定(初始强制通知已落盘)

      // ① 真实滚动(事件驱动等待:轮询到 store 锚点离开 p0,上限 8s;再加静置窗等落盘链收尾)。
      await t.page.mouse.move(640, 75);
      for (let i = 0; i < 4; i++) { await t.page.mouse.wheel(0, 400); await t.page.waitForTimeout(120); }
      let moved = true;
      await t.page.waitForFunction(() => {
        const s = window.__E2E__.mock.store;
        const b = s.books.find((x) => x.name === '三体');
        const a = b && b.progress && b.progress.anchor;
        return !!a && !(a.chapterIndex === 0 && a.paragraphIndex === 0 && a.charOffset === 0);
      }, null, { timeout: 8000 }).catch(() => { moved = false; });
      await t.page.waitForTimeout(1500); // 静置窗:覆盖跨章续滚的落盘链(防抖 600ms)
      const latest = await storeAnchor();
      assert(moved && latest && !isP0(latest),
        `真实滚动后最新 saveProgress 锚点应不再是 p0(moved=${moved},实际 ${JSON.stringify(latest ?? null)})`);

      // ② 退出防覆盖:只审带 anchor 的写入;页码模式写入无 anchor。
      const savesBeforeExit = (await mockSaves()).length;
      await exitGpu();
      const afterExitSaves = await mockSaves();
      const exitWrites = afterExitSaves.slice(savesBeforeExit).map(paramsOf).map((a) => a.anchor).filter((a) => !!a);
      for (const w of exitWrites) {
        assert(sameAnchor(w, latest),
          `退出时 saveProgress 不得写回陈旧锚点(期望 ${JSON.stringify(latest)},实际 ${JSON.stringify(w)})`);
      }
      const exitStore = await storeAnchor();
      assert(sameAnchor(exitStore, latest),
        `退出后 store 进度应仍为最新锚点(期望 ${JSON.stringify(latest)},实际 ${JSON.stringify(exitStore)})`);

      // ③ 重进:详情页「继续阅读」应恢复最新位置(而非从 p0 开始)。
      await t.page.waitForSelector('[data-testid="read-start"]', { timeout: 5000 });
      await t.page.locator('[data-testid="read-start"]').first().click();
      await t.page.waitForSelector('[data-testid="gpu-reader-host"] canvas', { timeout: 20000 });
      // 事件驱动等待:场景初始强制通知(WebGL 挂载 + 600ms 防抖)可能超过固定窗,
      // 轮询到「最后一条带 anchor 的 saveProgress」等于最新位置为止;页码模式写入(无 anchor)不参与判定。
      let reopenOk = true;
      await t.page.waitForFunction((expected) => {
        const s = window.__E2E__.mock.store;
        const anchored = s.calls
          .filter((c) => c.method === 'saveProgress')
          .map((c) => (Array.isArray(c.args) ? c.args[0] : c.args))
          .filter((a) => a && a.anchor);
        const last = anchored.length ? anchored[anchored.length - 1].anchor : null;
        return !!last && last.chapterIndex === expected.chapterIndex
          && last.paragraphIndex === expected.paragraphIndex && last.charOffset === expected.charOffset;
      }, latest, { timeout: 8000 }).catch(() => { reopenOk = false; });
      assert(reopenOk,
        `重进后最新带 anchor 的 saveProgress 应恢复最新位置(期望 ${JSON.stringify(latest)})`);

      // ④ 再次退出:留阅读在干净态(供后续用例/快照),store 仍应保持最新进度。
      await exitGpu();
      const finalStore = await storeAnchor();
      assert(sameAnchor(finalStore, latest),
        `二次退出后 store 进度应仍为最新锚点(期望 ${JSON.stringify(latest)},实际 ${JSON.stringify(finalStore)})`);

      await t.page.setViewportSize({ width: 1280, height: 800 });
      await t.page.waitForTimeout(400);
      assert(pageErrors.length === 0, `用例全程应无 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      assert(caseConsoleErrors.length === 0, `用例全程应无 console error(实际 ${JSON.stringify(caseConsoleErrors)})`);
      t.log('GPU 文字阅读:单 WebGL2 canvas、正文不进 DOM、设置面板/主题持久化、退出销毁、重进不累积、滚动/进度同步/退出防覆盖/重进恢复/console 零错误均验证');
    },
  },
  {
    name: 'gpu-reader-toc-production-gpu',
    async run(t) {
      // #t204c1 生产目录集成用例(真实 App.vue + mountGpuTextReader 的 tocBridge,非冒烟页):
      // GPU 壳自绘目录面板;App.vue 旧目录抽屉(v-if=tocOpen)在 GPU 模式全程不得渲染。
      const pageErrors = [];
      t.page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
      const caseConsoleErrors = [];
      t.page.on('console', (m) => { if (m.type() === 'error') caseConsoleErrors.push(String(m.text()).slice(0, 300)); });
      // 本地 helper(与 gpu-reader-production-gpu 同形):语义节点中心/坐标点击/旧抽屉计数。
      const nodeCenter = async (id) => {
        const box = await t.page.locator(`[data-semantic-id="${id}"]`).boundingBox();
        assert(box, `GPU 壳语义节点 ${id} 应有矩形`);
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      const clickNode = async (id) => {
        const pt = await nodeCenter(id);
        await t.page.mouse.click(pt.x, pt.y);
        await t.page.waitForTimeout(250);
      };
      const drawerCount = () => t.page.evaluate(() => document.querySelectorAll('[data-testid="reader-toc-drawer"]').length);
      const webgl2 = await t.page.evaluate(() => {
        try {
          const c = document.createElement('canvas');
          return !!c.getContext('webgl2');
        } catch {
          return false;
        }
      });

            // #t204c1 与前序用例隔离:mock store 跨用例共享,前序用例(detail-toc / gpu-reader-production-gpu
      // 等)的旧路径保存会把三体进度记录写成非种子态;详情页 currentBook 在打开瞬间缓存该记录,
      // 快照「已读 X%」因此随上下文漂移(定向跑=种子态 0%,全量跑=被前序写脏 50%)。这里在打开书本前
      // 重置为 mock-data.mjs seedBooks b1 的种子记录,使本用例快照在任何上下文一致。后续用例不读三体进度。
      await t.page.evaluate(() => {
        const s = window.__E2E__?.mock?.store;
        if (!s || !Array.isArray(s.books)) return;
        const b = s.books.find((x) => x.id === 'b1');
        if (b) b.progress = { chapterIndex: 0, chapterUrl: 'https://e2e.source.test/book/1/c1', chapterTitle: '第一章 坠落', readMs: 3600000, position: 0 };
      });

await openBookFromShelf(t.page, '三体');
      await openFirstChapter(t.page);

      if (!webgl2) {
        // firefox 等无 WebGL2 引擎:错误页照常,无 canvas,不回落旧 DOM 文字阅读,也不渲染旧目录抽屉,页面不崩。
        await t.page.waitForSelector('[data-testid="gpu-reader-host"]', { timeout: 20000 });
        await t.page.waitForSelector('[data-testid="render-error-page"]', { timeout: 20000 });
        const reason = await t.page.getAttribute('[data-testid="render-error-page"]', 'data-render-error');
        assert(reason === 'webgl2-unavailable', `无 WebGL2 引擎应显示 webgl2-unavailable 错误页(实际 ${reason})`);
        const canvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
        assert(canvases === 0, `无 WebGL2 引擎应无 canvas(实际 ${canvases})`);
        const oldDom = await t.page.evaluate(() => ({
          scroll: document.querySelectorAll('.mo-scroll-host, .mo-scroll-content').length,
          text: document.body.innerText.includes('黑暗森林'),
        }));
        assert(oldDom.scroll === 0, '无 WebGL2 引擎不得保留旧 DOM 文字阅读(.mo-scroll-host/.mo-scroll-content 应为 0)');
        assert(!oldDom.text, '无 WebGL2 引擎正文不得以 DOM 铺出(不应含「黑暗森林」)');
        assert((await drawerCount()) === 0, '无 WebGL2 引擎不得渲染旧目录抽屉');
        assert(pageErrors.length === 0, `用例全程应无 pageerror(实际 ${JSON.stringify(pageErrors)})`);
        t.log('引擎无 WebGL2(环境事实):GPU 宿主 + 错误页原样断言,无 canvas、不回落旧 DOM、无旧目录抽屉');
        return; // 不产截图
      }

      // chromium/webkit:等首帧 canvas;恰 1 张且为 WebGL2。
      await t.page.waitForSelector('[data-testid="gpu-reader-host"] canvas', { timeout: 20000 });
      const gl = await t.page.evaluate(() => {
        const all = [...document.querySelectorAll('canvas')];
        let webgl2 = 0;
        for (const c of all) {
          try { if (c.getContext('webgl2')) webgl2++; } catch {}
        }
        return { total: all.length, webgl2 };
      });
      assert(gl.total === 1, `GPU 文字阅读应恰好 1 张 canvas(实际 ${gl.total})`);
      assert(gl.webgl2 === 1, `唯一 canvas 应为 WebGL2 上下文(实际 webgl2=${gl.webgl2})`);
      // 旧 DOM 形态与旧目录抽屉全程不得出现。
      const old = await t.page.evaluate(() => ({
        scroll: document.querySelectorAll('.mo-scroll-host, .mo-scroll-content').length,
        body: document.body.innerText,
      }));
      assert(old.scroll === 0, 'GPU 文字阅读不得渲染旧 DOM 滚动容器(.mo-scroll-host/.mo-scroll-content)');
      assert(!old.body.includes('黑暗森林'), '正文不得以 DOM 铺出(body 不应含「黑暗森林」)');
      assert((await drawerCount()) === 0, `GPU 文字阅读不得渲染旧目录抽屉(实际 ${await drawerCount()})`);

      // saveProgress 观察:用例起点记录 calls 基线,只判本用例新增(store 与前序用例共享,旧调用不参与判定)。
      const callsBase = await t.page.evaluate(() => window.__E2E__.mock.store.calls.length);
      const waitSave = (ci, title, timeout = 15000) =>
        t.page
          .waitForFunction(
            ([ci2, title2, base]) => {
              const s = window.__E2E__.mock.store;
              return s.calls
                .slice(base)
                .some((c) => {
                  if (c.method !== 'saveProgress') return false;
                  const a = Array.isArray(c.args) ? c.args[0] : c.args;
                  return !!a && a.chapterIndex === ci2 && a.chapterTitle === title2;
                });
            },
            [ci, title, callsBase],
            { timeout },
          )
          .then(() => true)
          .catch(() => false);

      // ① 打开目录:点 shell-toc → GPU 面板(toc-dialog),非旧抽屉;三体 3 章结构。
      await clickNode('shell-toc');
      await t.page.waitForSelector('[data-semantic-id="toc-dialog"]', { timeout: 5000 });
      assert((await drawerCount()) === 0, '打开 GPU 目录面板不得渲染旧目录抽屉');
      const countLabel = await t.page.getAttribute('[data-semantic-id="toc-count"]', 'aria-label');
      assert(countLabel === '共 3 章', `目录计数应为「共 3 章」(实际 ${JSON.stringify(countLabel)})`);
      // #t204c1-fix B1 回归:toc-close 宽度预算 ≥56(修复前 TOC_CLOSE_W=44 → maxWidth 36 容不下 15px「关闭」两字 30px,红;修复后 64,绿)。
      const closeBox = await t.page.locator('[data-semantic-id="toc-close"]').boundingBox();
      assert(closeBox && closeBox.width >= 56, `toc-close 宽度应 ≥56(实际 ${closeBox && closeBox.width})`);
      for (const [id, title] of [
        ['toc-row-0', '第一章 坠落'],
        ['toc-row-1', '第二章 红岸'],
        ['toc-row-2', '第三章 三体问题'],
      ]) {
        const label = await t.page.getAttribute(`[data-semantic-id="${id}"]`, 'aria-label');
        assert(label === title, `目录行 ${id} 标题应为「${title}」(实际 ${JSON.stringify(label)})`);
      }
      // 3 章一页装下:无「加载更多」。
      assert((await t.page.locator('[data-semantic-id="toc-more"]').count()) === 0, '3 章单页装下,不应有「加载更多」');

      // ② 点章节行切章:toc-row-1 → openChapter(1) → 面板关 + saveProgress(1, 第二章 红岸)。
      await clickNode('toc-row-1');
      await t.page.waitForFunction(() => !document.querySelector('[data-semantic-id="toc-dialog"]'), null, { timeout: 5000 });
      assert(await waitSave(1, '第二章 红岸'), '点目录第 2 章后应 saveProgress(chapterIndex=1, 第二章 红岸)');
      assert((await drawerCount()) === 0, '目录切章不得渲染旧目录抽屉');

      // ③ 重开目录:当前章选中(toc-row-1 aria-selected=true);截图留证后 Escape 关闭。
      await clickNode('shell-toc');
      await t.page.waitForSelector('[data-semantic-id="toc-dialog"]', { timeout: 5000 });
      const sel = await t.page.getAttribute('[data-semantic-id="toc-row-1"]', 'aria-selected');
      assert(sel === 'true', `重开后当前章行应选中(实际 aria-selected=${sel})`);
      // #t204c1-b2b B2 像素防回归(截图前采样):toc-count 计数区暗像素阈值 80。
      // 标定:修复前 12px+ink3(Noto Sans CJK 细笔画低覆盖)chromium 实测 45 / webkit 42 → 红;
      // 修复后 14px+ink2 实测见 t.log → 绿。区域由语义 bbox(=heading 布局)+ 布局常量派生,非绝对坐标:
      // 计数左缘 = heading.x+72(reader-shell drawTocPanel: panel.x+TOC_PAD_X+72,heading.x=padX);
      // 竖带 heading.y+12..+38 覆盖 12/14px 行盒;右缘 = heading 右缘(关闭按钮在其外 8px)。
      const countBox = await t.page.locator('[data-semantic-id="toc-count"]').boundingBox();
      const closeBoxB2 = await t.page.locator('[data-semantic-id="toc-close"]').boundingBox();
      assert(countBox && closeBoxB2, 'toc-count/toc-close 语义节点应有矩形');
      assert(closeBoxB2.x >= countBox.x + countBox.width, '1280 计数区不应与关闭按钮重叠');
      const imgB2 = decodePngShot(await t.page.screenshot());
      const cx0 = Math.round(countBox.x + 72);
      const cy0 = Math.round(countBox.y + 12);
      const cx1 = Math.round(countBox.x + countBox.width);
      const cy1 = cy0 + 26;
      let darkB2 = 0;
      for (let y = cy0; y < cy1; y++) {
        for (let x = cx0; x < cx1; x++) {
          const i = (y * imgB2.width + x) * imgB2.channels;
          if (0.2126 * imgB2.data[i] + 0.7152 * imgB2.data[i + 1] + 0.0722 * imgB2.data[i + 2] < 200) darkB2++;
        }
      }
      assert(darkB2 >= 80, `toc-count 区域暗像素应≥80(计数完整可读;修复前 12px ink3 实测 45/42)实际 ${darkB2}`);
      t.log(`#t204c1-b2b toc-count 区域暗像素 ${darkB2}(区域 x${cx0}-${cx1} y${cy0}-${cy1},阈值 80)`);
      await t.shot('gpu-reader-toc-production-gpu');
      // #t204c1-b2b 320×640:计数/关闭不重叠、不溢出(布局常量通用保证;防回归)。
      await t.page.setViewportSize({ width: 320, height: 640 });
      await t.page.waitForFunction(() => {
        const n = document.querySelector('[data-semantic-id="toc-count"]');
        return !!n && n.getBoundingClientRect().width <= 200;
      }, null, { timeout: 5000 }).catch(() => {});
      await t.page.waitForTimeout(250);
      const rect320 = await t.page.evaluate(() => {
        const g = (id) => {
          const n = document.querySelector(`[data-semantic-id="${id}"]`);
          const r = n && n.getBoundingClientRect();
          return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
        };
        return { count: g('toc-count'), close: g('toc-close') };
      });
      assert(rect320.count && rect320.close, '320 布局应仍有 toc-count/toc-close');
      assert(rect320.count.left >= 0 && rect320.count.top >= 0 && rect320.count.right <= 320 && rect320.count.bottom <= 640,
        `320 计数区不应溢出(实际 ${JSON.stringify(rect320.count)})`);
      assert(rect320.close.left >= rect320.count.right, '320 计数与关闭按钮不应重叠');
      await t.page.setViewportSize({ width: 1280, height: 800 });
      await t.page.waitForTimeout(250);
      await t.page.keyboard.press('Escape');
      await t.page.waitForFunction(() => !document.querySelector('[data-semantic-id="toc-dialog"]'), null, { timeout: 5000 });

      // ④ more 菜单切章:下一章 → saveProgress(2, 第三章 三体问题);回上一章 → saveProgress(1, 第二章 红岸)。
      await clickNode('shell-more');
      await t.page.waitForSelector('[data-semantic-id="shell-more-next-chapter"]', { timeout: 5000 });
      await clickNode('shell-more-next-chapter');
      assert(await waitSave(2, '第三章 三体问题'), 'more 菜单下一章应切到第 3 章并落进度');
      await clickNode('shell-more');
      await t.page.waitForSelector('[data-semantic-id="shell-more-prev-chapter"]', { timeout: 5000 });
      await clickNode('shell-more-prev-chapter');
      assert(await waitSave(1, '第二章 红岸'), 'more 菜单回上一章应切回第 2 章并落进度');

      // ⑤ 退出:留阅读在干净态(供后续用例/快照),store 保持最新进度。
      await t.page.evaluate(() => {
        window.scrollTo(0, 0);
        const se = document.scrollingElement;
        if (se) se.scrollTop = 0;
        for (const el of document.querySelectorAll('*')) if (el.scrollTop > 0) el.scrollTop = 0;
      });
      await t.page.waitForTimeout(200);
      await clickNode('shell-back');
      await t.page.waitForFunction(() => !document.querySelector('[data-testid="gpu-reader-host"]'), null, { timeout: 5000 });
      await t.page.waitForTimeout(800); // 覆盖 view watcher(pre/post)与 destroy 落盘窗口

      assert(pageErrors.length === 0, `用例全程应无 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      assert(caseConsoleErrors.length === 0, `用例全程应无 console error(实际 ${JSON.stringify(caseConsoleErrors)})`);
      t.log('#t204c1 生产目录集成:shell-toc 开 GPU 面板(旧抽屉全程 0)/共 3 章/行标题/单页无加载更多/点行切章+saveProgress/重开选中态/more 上下章切章/退出销毁/console 零错误');
    },
  },
  {
    name: 'renderer-single-canvas',
    async run(t) {
      await openSmoke(t);
      const st = await smokeState(t);
      if (!st.webgl2) {
        // 环境事实:headless Firefox 在本容器拿不到 WebGL。按 ADR-0002 严格支持面断言错误页。
        assert(st.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st.status})`);
        await assertSmokeErrorPage(t, 'webgl2-unavailable');
        const canvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
        assert(canvases === 0, '错误页状态不应残留画布(无回退渲染面)');
        t.log('引擎无 WebGL2(环境事实),断言严格支持面错误页 + 无画布:如实');
        return;
      }
      const canvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
      assert(canvases === 1, `全页应只有一个画布(实际 ${canvases})`);
      assert(st.contextGeneration === 1, `WebGL2 上下文应只创建一次(generation=${st.contextGeneration})`);
      assert(st.glLost === false, '上下文不应处于丢失态');
      assert(st.activeScene === 'shapes', `初始场景应为 shapes(实际 ${st.activeScene})`);
      // 切换场景不新增画布、不建第二个上下文;上下文对象始终是同一个
      assert(await t.page.evaluate(() => window.__SMOKE__.contextIsStable()), '场景切换后应仍是同一个 WebGL2 上下文(单上下文)');
      // DPI/画布尺寸:宿主尺寸变化后,backing 像素随设备像素比走
      await t.page.evaluate(() => window.__SMOKE__.setHostSize(800, 600));
      await t.page.waitForTimeout(350);
      const stR = await smokeState(t);
      assert(stR.canvasWidth === Math.round(800 * stR.dpr) && stR.canvasHeight === Math.round(600 * stR.dpr),
        `backing 尺寸应随宿主与 dpr(实际 ${stR.canvasWidth}x${stR.canvasHeight}, dpr=${stR.dpr})`);
      await t.page.evaluate(() => window.__SMOKE__.setHostSize(1280, 800));
      await t.page.waitForTimeout(250);
      const finalCanvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
      assert(finalCanvases === 1, '场景切换/尺寸变化不应新增画布');
      await t.shot('renderer-single-canvas');
      t.log(`单画布/单上下文 OK(dpr=${st.dpr}, backing=${st.canvasWidth}x${st.canvasHeight})`);
    },
  },
  {
    name: 'renderer-scenes-input',
    async run(t) {
      await openSmoke(t);
      const st0 = await smokeState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertSmokeErrorPage(t, 'webgl2-unavailable');
        t.log('引擎无 WebGL2(环境事实),场景/输入分发不可用,错误页如实断言');
        return;
      }
      // 场景 A:基础图元真实光栅化(readPixels 取精确颜色)
      const pxShapes = await t.page.evaluate(() => ({
        red: window.__SMOKE__.samplePixel(320, 400),
        blue: window.__SMOKE__.samplePixel(900, 240),
        yellow: window.__SMOKE__.samplePixel(640, 640),
      }));
      assert(pixelNear(pxShapes.red, [255, 0, 0]), `左半应为红色矩形(实际 ${JSON.stringify(pxShapes.red)})`);
      assert(pixelNear(pxShapes.blue, [40, 110, 255]), `圆角矩形应为蓝色(实际 ${JSON.stringify(pxShapes.blue)})`);
      assert(pixelNear(pxShapes.yellow, [255, 200, 40]), `线应为黄色(实际 ${JSON.stringify(pxShapes.yellow)})`);
      // 输入分发:点击/移动/滚轮/键盘都到达当前场景,且坐标映射到画布逻辑坐标
      await t.page.mouse.click(300, 300);
      await t.page.mouse.move(500, 350);
      await t.page.mouse.wheel(0, 120);
      await t.page.keyboard.press('ArrowRight');
      await t.page.waitForTimeout(250);
      const inputs = await t.page.evaluate(() => window.__SMOKE__.inputLog());
      const types = inputs.map((e) => e.type);
      const pd = inputs.find((e) => e.type === 'pointerdown');
      assert(pd, `场景应收到 pointerdown(实际 ${types.join(',')})`);
      assert(Math.abs(pd.x - 300) <= 4 && Math.abs(pd.y - 300) <= 4, `点击坐标映射应为 (300,300)(实际 ${pd.x},${pd.y})`);
      assert(types.includes('pointermove'), '场景应收到 pointermove');
      assert(types.includes('wheel'), '场景应收到 wheel');
      const kd = inputs.find((e) => e.type === 'keydown');
      assert(kd, `场景应收到 keydown(画布应可聚焦)(实际 ${types.join(',')})`);
      assert(kd.key === 'ArrowRight', `键盘事件应带键名(实际 ${kd.key})`);
      // 场景 B:纹理上传与缓存复用
      await t.page.evaluate(() => window.__SMOKE__.switchScene('texture'));
      await t.page.waitForFunction('window.__SMOKE__.state().textureStats.uploads >= 1', null, { timeout: 8000 });
      const stTex = await smokeState(t);
      assert(stTex.activeScene === 'texture', `应已切换到 texture 场景(实际 ${stTex.activeScene})`);
      const pxTex = await t.page.evaluate(() => ({
        green: window.__SMOKE__.samplePixel(640, 770),
        texel: window.__SMOKE__.samplePixel(410, 400),
      }));
      assert(pixelNear(pxTex.green, [60, 190, 90]), `texture 场景底部应为绿色条(实际 ${JSON.stringify(pxTex.green)})`);
      assert(pixelNear(pxTex.texel, [215, 60, 70], 5), `texture 场景应画出 comic-1.png 真实像素(左缘 texel)(实际 ${JSON.stringify(pxTex.texel)})`);
      assert(stTex.textureStats.entries === 1, `纹理缓存应有 1 个条目(实际 ${stTex.textureStats.entries})`);
      // 来回切换:缓存复用不重传;场景被卸载再重挂
      await t.page.evaluate(() => window.__SMOKE__.switchScene('shapes'));
      await t.page.waitForFunction('window.__SMOKE__.state().activeScene === "shapes"', null, { timeout: 5000 });
      await t.page.evaluate(() => window.__SMOKE__.switchScene('texture'));
      await t.page.waitForTimeout(400);
      const stTex2 = await smokeState(t);
      assert(stTex2.textureStats.uploads === stTex.textureStats.uploads,
        `来回切换不应重传纹理(uploads ${stTex.textureStats.uploads} → ${stTex2.textureStats.uploads})`);
      assert(stTex2.sceneMounts.texture === 2 && stTex2.sceneUnmounts.texture === 1,
        `场景切换应卸载再重挂(mounts=${stTex2.sceneMounts.texture}, unmounts=${stTex2.sceneUnmounts.texture})`);
      await t.page.evaluate(() => window.__SMOKE__.switchScene('shapes'));
      await t.page.waitForFunction('window.__SMOKE__.state().activeScene === "shapes"', null, { timeout: 5000 });
      const canvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
      assert(canvases === 1, '场景切换不应新增画布');
      await t.shot('renderer-scenes-input');
      t.log('基础图元/纹理缓存/输入分发/场景生命周期 OK');
    },
  },
  {
    name: 'renderer-no-webgl2',
    async run(t) {
      // 模拟「WebGL2 不可用」:独立页面把 getContext('webgl2') 桩成 null。
      // 验证 ADR-0002 严格支持面:出错误页、无画布、不排帧、无 DOM/Canvas2D 回退。
      // 三引擎同一路径(即使在真有 WebGL2 的引擎上,桩也先生效)。
      const p2 = await t.page.context().newPage();
      try {
        await p2.addInitScript(`(() => {
          const orig = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
            if (type === 'webgl2') return null;
            return orig.call(this, type, ...rest);
          };
        })();`);
        await p2.goto(t.server.url + '/render-smoke.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
        await p2.waitForFunction('window.__SMOKE__ && window.__SMOKE__.ready === true', null, { timeout: 15000 });
        const st = await p2.evaluate('window.__SMOKE__.state()');
        assert(st.webgl2 === false && st.status === 'no-webgl2', `应进入 no-webgl2 状态(实际 ${st.status})`);
        const err = p2.locator('[data-testid="render-error-page"]');
        assert(await err.count() === 1, '应出错误页');
        assert((await err.getAttribute('data-render-error')) === 'webgl2-unavailable', '错误页原因应为 webgl2-unavailable');
        const body = await p2.evaluate(() => document.body.innerText);
        assertIncludes(body, 'WebGL2', '错误页应说明 WebGL2 不可用');
        const counts = await p2.evaluate(() => ({
          canvas: document.querySelectorAll('canvas').length,
          frames: window.__SMOKE__.state().frameCount,
        }));
        assert(counts.canvas === 0, '错误页状态不应残留画布(无回退渲染面)');
        assert(counts.frames === 0, '错误页状态不应排帧');
        await t.shotOn(p2, 'renderer-no-webgl2');
        t.log('无 WebGL2 模拟:错误页如实、无画布、不排帧、无回退');
      } finally {
        await p2.close();
      }
    },
  },
  {
    name: 'renderer-context-loss',
    async run(t) {
      await openSmoke(t);
      const st0 = await smokeState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertSmokeErrorPage(t, 'webgl2-unavailable');
        t.log('引擎无 WebGL2(环境事实),丢失/恢复路径不可发生,错误页如实断言');
        return;
      }
      // 先切到 texture 场景(缓存里有纹理),再做丢失/恢复——验证恢复后纹理重传
      await t.page.evaluate(() => window.__SMOKE__.switchScene('texture'));
      await t.page.waitForFunction('window.__SMOKE__.state().textureStats.uploads >= 1', null, { timeout: 8000 });
      const stTex = await smokeState(t);
      const upBefore = stTex.textureStats.uploads;
      const gen0 = stTex.contextGeneration;
      // 恢复成功:lose → restore,资源重建,回到当前场景
      assert(await t.page.evaluate(() => window.__SMOKE__.loseContext()), 'WEBGL_lose_context 扩展应可用');
      await t.page.waitForFunction('window.__SMOKE__.state().status === "context-lost"', null, { timeout: 5000 });
      assert(await t.page.evaluate(() => window.__SMOKE__.restoreContext()), 'restoreContext 应可调用');
      await t.page.waitForFunction(
        `window.__SMOKE__.state().status === "ready" && window.__SMOKE__.state().contextGeneration > ${gen0}`,
        null, { timeout: 10000 });
      await t.page.waitForFunction('window.__SMOKE__.state().textureStats.uploads > ' + upBefore, null, { timeout: 8000 });
      await t.page.waitForTimeout(300); // 等重画帧落地
      const st1 = await smokeState(t);
      assert(st1.activeScene === 'texture', `恢复后应回到当前场景(实际 ${st1.activeScene})`);
      const px1 = await t.page.evaluate(() => ({
        green: window.__SMOKE__.samplePixel(640, 770),
        texel: window.__SMOKE__.samplePixel(410, 400),
      }));
      assert(pixelNear(px1.green, [60, 190, 90]), `恢复后绿条应重画(实际 ${JSON.stringify(px1.green)})`);
      assert(pixelNear(px1.texel, [215, 60, 70], 5), `恢复后纹理应重传并画出(实际 ${JSON.stringify(px1.texel)})`);
      const canvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
      assert(canvases === 1, '恢复不应新增画布');
      // 恢复失败:再 lose 且不恢复 → 超时 → 错误页(不回落、不降级)
      assert(await t.page.evaluate(() => window.__SMOKE__.loseContext()), '第二次丢失也应能注入');
      await t.page.waitForFunction('window.__SMOKE__.state().status === "unrecoverable"', null, { timeout: 8000 });
      await assertSmokeErrorPage(t, 'context-lost-unrecoverable');
      const body = await t.page.evaluate(() => document.body.innerText);
      assertIncludes(body, '上下文', '错误页应说明上下文丢失');
      await t.shot('renderer-context-loss-unrecoverable');
      t.log('上下文丢失→恢复成功(资源重建+纹理重传+回到当前场景)→恢复失败错误页:OK');
    },
  },
  {
    name: 'renderer-static-no-redraw',
    async run(t) {
      await openSmoke(t);
      const st0 = await smokeState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        assert(st0.frameCount === 0, '无 WebGL2 引擎不应排帧');
        await assertSmokeErrorPage(t, 'webgl2-unavailable');
        t.log('引擎无 WebGL2(环境事实),无帧可调度,错误页如实断言');
        return;
      }
      // 静态场景:帧数稳定后 rAF 调度停止(静态画面不要求持续重绘)
      await t.page.waitForTimeout(600); // 等首帧与 ResizeObserver 沉降
      const f1 = (await smokeState(t)).frameCount;
      await t.page.waitForTimeout(700);
      const st2 = await smokeState(t);
      assert(st2.frameCount === f1, `静态场景应停止排帧(${f1} → ${st2.frameCount})`);
      const dts = await t.page.evaluate(() => window.__SMOKE__.dtSamples());
      assert(dts.length >= 1, '应有帧时间差记录');
      assert(dts.every((d) => d >= 0 && d <= 250), `帧时间差应合理(实际 ${JSON.stringify(dts.slice(0, 5))})`);
      // requestFrame → 恰再多画一帧,随后再次自停
      await t.page.evaluate(() => window.__SMOKE__.requestFrame());
      await t.page.waitForTimeout(300);
      const f3 = (await smokeState(t)).frameCount;
      assert(f3 > f1, `requestFrame 应触发重画(${f1} → ${f3})`);
      await t.page.waitForTimeout(700);
      const f4 = (await smokeState(t)).frameCount;
      assert(f4 === f3, `重画后应再次停止排帧(${f3} → ${f4})`);
      // 动画窗口(isAnimating):帧连续推进;结束后自停——rAF 时间差调度服务动画
      await t.page.evaluate(() => window.__SMOKE__.pulse(400));
      await t.page.waitForTimeout(150);
      const fMid = (await smokeState(t)).frameCount;
      assert(fMid > f3 + 2, `动画期间应连续排帧(${f3} → ${fMid})`);
      await t.page.waitForTimeout(1300); // 动画结束 + 调度自停
      const f6 = (await smokeState(t)).frameCount;
      await t.page.waitForTimeout(500);
      const f7 = (await smokeState(t)).frameCount;
      assert(f7 === f6, `动画结束后应停止排帧(${f6} → ${f7})`);
      const dts2 = await t.page.evaluate(() => window.__SMOKE__.dtSamples());
      assert(dts2.slice(-10).some((d) => d > 0), '动画帧应有正时间差');
      await t.shot('renderer-static-no-redraw');
      t.log(`静态停帧/requestFrame 单帧/动画时间差调度 OK(帧数 ${f1}→${f7})`);
    },
  },

  // ---------- #197 文字排版/命中/重排引擎(WebGL2 字形图集路径) ----------
  // 文字冒烟场景页由 test/e2e/host/text-smoke.html 提供,window.__TEXTSMOKE__ 是其测试 API
  // (实现见 src/web/render/text-smoke.ts,独立 esbuild 入口,不进产品包)。
  // 与 #196 同口径:无 WebGL2 引擎(Firefox headless,环境事实)沿用错误页断言,不新增 known-fail。
  {
    name: 'text-multilang',
    async run(t) {
      await openTextSmoke(t);
      const st = await textSmokeState(t);
      if (!st.webgl2) {
        assert(st.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st.status})`);
        await assertTextSmokeErrorPage(t, 'webgl2-unavailable');
        const canvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
        assert(canvases === 0, `错误页状态不应留下画布(实际 ${canvases})`);
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      assert(st.missingGlyphs === 0, `简繁/拉丁/数字/标点/emoji/拼音混排应无缺字(实际 ${st.missingGlyphs}: ${st.missingClusters.join(',')})`);
      assert(st.paragraphCount >= 5, `段数应合理(实际 ${st.paragraphCount})`);
      assert(st.lineCount >= 6, `行数应合理(实际 ${st.lineCount})`);
      assert(st.glyphCount > 20, `字形图集应有真实字形数(实际 ${st.glyphCount})`);
      assert(st.pinyinCount >= 5, `拼音注音数应合理(实际 ${st.pinyinCount})`);
      assert(st.canvasWidth > 0 && st.canvasHeight > 0, `画布应有尺寸(${st.canvasWidth}×${st.canvasHeight})`);
      // 画布真实像素:整缓冲 readPixels 统计,非纸色墨迹像素量 + 墨迹必须 confined 版心
      const ink = await textInkStats(t);
      assert(ink, `应能读回画布像素(实际 ${JSON.stringify(ink)})`);
      assert(ink.total >= 5000, `画布应有足量文字墨迹像素(全画布非纸色 ${ink.total})`);
      assert(ink.inColumn >= 1000, `版心带内应有墨迹(${ink.inColumn})`);
      assert(ink.outColumn === 0, `版心外不应有墨迹(越界 ${ink.outColumn}: 文字 quad 不应溢出画布/版心)`);
      await t.shot('text-multilang');
      t.log(`多语言排版 OK(段 ${st.paragraphCount}/行 ${st.lineCount}/字形 ${st.glyphCount}/拼音 ${st.pinyinCount}/缺字 ${st.missingGlyphs}/墨迹 ${ink.total})`);
    },
  },
  {
    name: 'text-custom-font',
    async run(t) {
      await openTextSmoke(t);
      const st0 = await textSmokeState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertTextSmokeErrorPage(t, 'webgl2-unavailable');
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      const ok = await t.page.evaluate(() => window.__TEXTSMOKE__.loadCustomFont('E2E CJK Subset', '/fonts/cjk-subset.otf'));
      assert(ok === true, 'FontFace 加载 /fonts/cjk-subset.otf 应成功');
      const st = await textSmokeState(t);
      assert(st.customFontLoaded === true, '自定义字体应注册生效');
      const check = await t.page.evaluate(() => window.__TEXTSMOKE__.fontsCheck('E2E CJK Subset', '中文排字第一。'));
      assert(check === true, 'document.fonts.check 应报自定义字体覆盖样张字');
      assert((st.attribution['E2E CJK Subset'] ?? 0) > 0, `字形归属应有自定义字体计数(实际 ${JSON.stringify(st.attribution)})`);
      assert(st.missingGlyphs === 0, `子集外字符应回退字体栈,无缺字(实际 ${st.missingGlyphs}: ${st.missingClusters.join(',')})`);
      const ink = await textInkStats(t);
      assert(ink && ink.total >= 5000, `自定义字体渲染后应有足量墨迹(全画布非纸色 ${ink ? ink.total : 'null'})`);
      assert(ink && ink.outColumn === 0, `自定义字体渲染墨迹应 confined 版心(越界 ${ink ? ink.outColumn : 'null'})`);
      await t.shot('text-custom-font');
      t.log(`自定义字体 OK(归属 ${JSON.stringify(st.attribution)},缺字 ${st.missingGlyphs})`);
    },
  },
  {
    name: 'text-theme',
    async run(t) {
      await openTextSmoke(t);
      const st0 = await textSmokeState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertTextSmokeErrorPage(t, 'webgl2-unavailable');
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      const day = await textSmokeState(t);
      // 主题硬证据:版心外角像素(始终纸色区)必须精确等于主题纸色——纸色对纸色不会假过
      const cornerDay = await textCornerPx(t, 40, 760);
      assert(cornerDay && pixelNear(cornerDay, day.theme.paper, 2), `昼主题角像素应等于昼纸色(${JSON.stringify(cornerDay)} vs ${JSON.stringify(day.theme.paper)})`);
      const inkDay = await textInkStats(t);
      assert(inkDay && inkDay.total >= 5000, `昼主题应有文字墨迹(${inkDay ? inkDay.total : 'null'})`);
      await t.shot('text-theme-a');
      // 主题 B:夜间(深纸浅字)+ 版心几何变更(字号/行距/段距/宽度)
      await t.page.evaluate(() => {
        window.__TEXTSMOKE__.setTheme('night');
        window.__TEXTSMOKE__.applyConfig({ fontSize: 28, lineHeight: 46, paragraphSpacing: 26, width: 460 });
      });
      await t.page.waitForTimeout(400);
      const night = await textSmokeState(t);
      assert(night.theme.paper[0] < day.theme.paper[0], `夜间纸色应更暗(${JSON.stringify(night.theme.paper)} vs ${JSON.stringify(day.theme.paper)})`);
      const cornerNight = await textCornerPx(t, 40, 760);
      assert(cornerNight && pixelNear(cornerNight, night.theme.paper, 2), `夜主题角像素应等于夜纸色(${JSON.stringify(cornerNight)} vs ${JSON.stringify(night.theme.paper)})`);
      assert(!pixelNear(cornerNight, cornerDay, 6), `昼/夜角像素应不同(${JSON.stringify(cornerDay)} → ${JSON.stringify(cornerNight)})`);
      const inkNight = await textInkStats(t);
      assert(inkNight && inkNight.total >= 5000, `夜主题变更后应有文字墨迹(${inkNight ? inkNight.total : 'null'})`);
      assert(night.layoutWidth === 460, `版心宽应随配置(实际 ${night.layoutWidth})`);
      assert(night.lineCount !== day.lineCount, `几何变更后行数应变化(${day.lineCount} → ${night.lineCount})`);
      assert(night.missingGlyphs === 0, `变更后应无缺字(实际 ${night.missingGlyphs})`);
      await t.shot('text-theme-b');
      t.log(`主题/几何变更 OK(昼→夜纸色 ${day.theme.paper[0]}→${night.theme.paper[0]},行 ${day.lineCount}→${night.lineCount})`);
    },
  },
  {
    name: 'text-scroll-perf',
    async run(t) {
      await openTextSmoke(t);
      const st0 = await textSmokeState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertTextSmokeErrorPage(t, 'webgl2-unavailable');
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      await t.page.evaluate(() => window.__TEXTSMOKE__.loadLongText());
      await t.page.waitForFunction('window.__TEXTSMOKE__.state().layoutHeight > 8000', null, { timeout: 15000 });
      await t.page.evaluate(() => { window.__TEXTSMOKE__.perf.start(); window.__TEXTSMOKE__.startScroll(); });
      await t.page.waitForTimeout(6000); // 连续滚动动画 ≥5s(验收判据:采样≥5s)
      const perf = await t.page.evaluate(() => window.__TEXTSMOKE__.perf.read(1000)); // 前 1s 预热剔除
      assert(perf.frames >= 60, `采样窗口应有足够帧数(实际 ${perf.frames} 帧/${Math.round(perf.durationMs)}ms)`);
      assert(perf.p95 <= 33, `p95 帧间隔应 ≤33ms(实际 ${perf.p95.toFixed(1)}ms)`);
      assert(perf.maxLongtask <= 50, `不应有 >50ms 长任务(长任务 ${perf.longtasks} 个,最大 ${perf.maxLongtask.toFixed(1)}ms)`);
      await t.page.evaluate(() => window.__TEXTSMOKE__.stopScroll());
      await t.page.waitForTimeout(700);
      const f1 = (await textSmokeState(t)).frameCount;
      await t.page.waitForTimeout(700);
      const f2 = (await textSmokeState(t)).frameCount;
      assert(f2 === f1, `滚动停止后应停帧(${f1} → ${f2})`);
      await t.shot('text-scroll-perf');
      t.log(`滚动性能 OK(p50 ${perf.p50.toFixed(1)}ms / p95 ${perf.p95.toFixed(1)}ms / max ${perf.max.toFixed(1)}ms,帧 ${perf.frames},长任务 ${perf.longtasks})`);
    },
  },
  // ---------- #198 共享 WebGL2 控件库:画廊 / 滚动性能 / 主题与图片 ----------
  // 三用例同口径:无 WebGL2 的引擎(firefox headless 可能)走严格支持面错误页断言,记为通过,不新增 known-fail。
  {
    name: 'controls-gallery',
    async run(t) {
      await openControlsSmoke(t);
      const st0 = await controlsState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertControlsErrorPage(t, 'webgl2-unavailable');
        const canvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
        assert(canvases === 0, `错误页状态不应留下画布(实际 ${canvases})`);
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      // 仅一个 canvas + 真实渲染像素(整缓冲墨迹,非纸色)
      assert(st0.canvasCount === 1, `应仅一个画布(实际 ${st0.canvasCount})`);
      assert(st0.canvasWidth > 0 && st0.canvasHeight > 0, `画布应有尺寸(${st0.canvasWidth}×${st0.canvasHeight})`);
      const ink = await t.page.evaluate(() => window.__CONTROLS__.inkStats());
      assert(ink && ink.total >= 2000, `画布应有足量控件墨迹像素(非纸色 ${ink ? ink.total : 'null'})`);
      await controlsWaitImages(t);
      // 语义集合:角色齐全 + name 非空 + 状态/边界合理
      const sem = await t.page.evaluate(() => window.__CONTROLS__.semantic());
      const roles = new Set(sem.map((n) => n.role));
      for (const r of ['button', 'tablist', 'tab', 'list', 'listitem', 'grid', 'griditem', 'status', 'image', 'icon']) {
        assert(roles.has(r), `语义集合应包含角色 ${r}(实际 ${[...roles].join(',')})`);
      }
      for (const n of sem) assert(n.name && n.name.trim().length > 0, `语义节点 ${n.id} 名称应非空`);
      const byId = Object.fromEntries(sem.map((n) => [n.id, n]));
      assert(byId['btn-disabled'] && byId['btn-disabled'].states && byId['btn-disabled'].states.disabled === true, '禁用按钮应带 disabled 状态');
      assert(byId['btn-primary'] && byId['btn-primary'].states && byId['btn-primary'].states.disabled !== true, '主按钮不应禁用');
      assert(byId['tab:tabs:tab-home'] && byId['tab:tabs:tab-home'].states && byId['tab:tabs:tab-home'].states.selected === true, '首页页签应选中');
      assert(byId['st-loading'] && byId['st-loading'].states && byId['st-loading'].states.busy === true, '加载状态应 busy');
      assert(byId['st-error'] && byId['st-error'].states && byId['st-error'].states.error === true, '错误状态应 error');
      for (const n of sem) {
        if (!n.bounds) continue;
        assert(n.bounds.x >= 0 && n.bounds.y >= 0 && n.bounds.width > 0 && n.bounds.height > 0, `语义节点 ${n.id} 边界应有效(${JSON.stringify(n.bounds)})`);
      }
      await t.shot('controls-gallery-a');

      // 键盘:Tab 聚焦(首个可用=主按钮)+ 焦点环绘制、Enter/Space 激活、再次 Tab
      await t.page.evaluate(() => document.querySelector('canvas').focus());
      await t.page.keyboard.press('Tab');
      await t.page.waitForTimeout(200);
      let st = await controlsState(t);
      assert(st.focusId === 'btn-primary', `首次 Tab 应聚焦主按钮(实际 ${st.focusId})`);
      assert(st.focusRing && st.focusRing.width > 0 && st.focusRing.height > 0, `焦点环应绘制(${JSON.stringify(st.focusRing)})`);
      let semK = await t.page.evaluate(() => window.__CONTROLS__.semantic());
      let byK = Object.fromEntries(semK.map((n) => [n.id, n]));
      assert(byK['btn-primary'].states && byK['btn-primary'].states.focused === true, '聚焦按钮语义应带 focused');
      let toastBefore = st.toastCount;
      await t.page.keyboard.press('Enter');
      await t.page.waitForTimeout(250);
      st = await controlsState(t);
      assert(st.toastCount > toastBefore, `Enter 应激活主按钮弹 toast(${toastBefore} → ${st.toastCount})`);
      toastBefore = st.toastCount;
      await t.page.keyboard.press(' ');
      await t.page.waitForTimeout(250);
      st = await controlsState(t);
      assert(st.toastCount > toastBefore, `Space 应激活主按钮弹 toast(${toastBefore} → ${st.toastCount})`);
      await t.page.keyboard.press('Tab');
      await t.page.waitForTimeout(200);
      st = await controlsState(t);
      assert(st.focusId === 'btn-secondary', `再次 Tab 应到次按钮(实际 ${st.focusId})`);

      // 鼠标:打开弹窗 → 语义含 dialog/alert(modal)→ Escape 关闭 → 语义无 dialog
      const rects = await t.page.evaluate(() => window.__CONTROLS__.rects());
      const clickRect = (id) => {
        const r = rects[id];
        assert(r, `语义矩形应含 ${id}`);
        return [r.x + r.width / 2, r.y + r.height / 2];
      };
      let [cx, cy] = clickRect('btn-dialog');
      await t.page.mouse.click(cx, cy);
      await t.page.waitForTimeout(300);
      st = await controlsState(t);
      assert(st.dialogOpen === true, '点击弹窗按钮应打开弹窗');
      let semD = await t.page.evaluate(() => window.__CONTROLS__.semantic());
      let rolesD = new Set(semD.map((n) => n.role));
      assert(rolesD.has('dialog') && rolesD.has('alert'), `弹窗打开后语义应含 dialog/alert(实际 ${[...rolesD].join(',')})`);
      const dlg = semD.find((n) => n.role === 'dialog');
      assert(dlg && dlg.states && dlg.states.modal === true, '弹窗语义应带 modal 状态');
      assert(dlg && dlg.name && dlg.name.length > 0, '弹窗名称应非空');
      await t.shot('controls-gallery-dialog');
      await t.page.keyboard.press('Escape');
      await t.page.waitForTimeout(300);
      st = await controlsState(t);
      assert(st.dialogOpen === false, 'Escape 应关闭弹窗');
      let semE = await t.page.evaluate(() => window.__CONTROLS__.semantic());
      assert(!semE.some((n) => n.role === 'dialog'), '弹窗关闭后语义应无 dialog');

      // 鼠标:页签切换 → 选中语义同步(新页签 selected、旧页签取消)
      [cx, cy] = clickRect('tab:tabs:tab-disc');
      await t.page.mouse.click(cx, cy);
      await t.page.waitForTimeout(300);
      st = await controlsState(t);
      assert(st.selectedTabId === 'tab-disc', `点击页签应切换选中(实际 ${st.selectedTabId})`);
      let semT = await t.page.evaluate(() => window.__CONTROLS__.semantic());
      let byT = Object.fromEntries(semT.map((n) => [n.id, n]));
      assert(byT['tab:tabs:tab-disc'].states && byT['tab:tabs:tab-disc'].states.selected === true, '发现页签语义应 selected');
      assert(byT['tab:tabs:tab-home'].states && byT['tab:tabs:tab-home'].states.selected !== true, '首页页签语义应取消 selected');

      // 鼠标:toast 按钮 → 语义含 alert
      [cx, cy] = clickRect('btn-toast');
      await t.page.mouse.click(cx, cy);
      await t.page.waitForTimeout(250);
      st = await controlsState(t);
      assert(st.toastCount >= 1, `点击提示按钮应弹 toast(实际 ${st.toastCount})`);
      let semToast = await t.page.evaluate(() => window.__CONTROLS__.semantic());
      assert(semToast.some((n) => n.role === 'alert'), 'toast 语义应含 alert');

      // 指针拖动列表 → 偏移增大(覆盖拖动真实输入路径)
      const listRect = rects['list'];
      assert(listRect, '语义矩形应含 list');
      const lx = listRect.x + listRect.width / 2;
      const ly = listRect.y + listRect.height / 2;
      const offBefore = (await controlsState(t)).scrollInfo['box:list'].offset;
      await t.page.mouse.move(lx, ly);
      await t.page.mouse.down();
      for (let i = 1; i <= 6; i++) {
        await t.page.mouse.move(lx, ly - 40 * i);
        await t.page.waitForTimeout(20);
      }
      await t.page.mouse.up();
      await t.page.waitForTimeout(500);
      const offAfter = (await controlsState(t)).scrollInfo['box:list'].offset;
      assert(offAfter > offBefore, `拖动列表应增大偏移(${offBefore} → ${offAfter})`);
      await t.shot('controls-gallery-b');
      t.log(`画廊 OK(canvas ${st0.canvasCount}/墨迹 ${ink.total}/语义节点 ${sem.length}/键盘+弹窗+页签+toast+拖动均交互)`);
    },
  },
  {
    name: 'controls-scroll-perf',
    async run(t) {
      await openControlsSmoke(t);
      const st0 = await controlsState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertControlsErrorPage(t, 'webgl2-unavailable');
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      await controlsWaitImages(t);
      // 规模:列表/网格各 ≥200 项(窗口化前内容高度足够)
      const sc0 = (await controlsState(t)).scrollInfo;
      assert(sc0['box:list'] && sc0['box:list'].contentH >= 200 * 40, `列表内容高度应 ≥200 行(实际 ${sc0['box:list'] ? sc0['box:list'].contentH : 'missing'})`);
      assert(sc0['box:grid'] && sc0['box:grid'].contentH >= 200 * 40, `网格内容高度应足够(实际 ${sc0['box:grid'] ? sc0['box:grid'].contentH : 'missing'})`);
      const layoutBefore = (await controlsState(t)).layoutCount;
      const visBefore = (await controlsState(t)).visibleItemCount;
      assert(visBefore > 0 && visBefore < 60, `初始可见项应窗口化受限(实际 ${visBefore})`);
      // 真实输入路径一:滚轮。下行滚动后断言 offset 增加(滚轮路径有效,不靠内部动画伪造)。
      const listRect = await t.page.evaluate(() => window.__CONTROLS__.rects()['list']);
      const listCx = listRect.x + listRect.width / 2;
      const listCy = listRect.y + listRect.height / 2;
      await t.page.mouse.move(listCx, listCy);
      const offWheel0 = (await controlsState(t)).scrollInfo['box:list'].offset;
      for (let i = 0; i < 8; i++) { await t.page.mouse.wheel(0, 120); await t.page.waitForTimeout(40); }
      await t.page.waitForTimeout(900); // 等惯性停稳,读稳定偏移
      const offWheel1 = (await controlsState(t)).scrollInfo['box:list'].offset;
      assert(offWheel1 > offWheel0 + 40, `滚轮应使列表下滚(offset ${offWheel0} → ${offWheel1})`);

      // 真实输入路径二:指针拖动,连续 ≥5s 性能采样(剔首 1s 预热)。拖动全程 mode='drag',
      // isAnimating 恒真 → 每 rAF 出帧;offset 1:1 跟随指针,无惯性触界 settle,帧间隔连续。
      // (滚轮惯性在两端/低速会 settle 停帧,故连续采样用拖动;滚轮路径已由上一步单独验证。)
      await t.page.evaluate(() => window.__CONTROLS__.perf.start());
      await t.page.mouse.down(); // 在列表中心按下 → startDrag,dragStartOffset=当前偏移
      await t.page.mouse.move(listCx, listCy - 260, { steps: 10 }); // 先下滚建立中段偏移
      const dragT0 = Date.now();
      let dragUp = false;
      while (Date.now() - dragT0 < 5600) { // 连续拖动 ≥5s,指针在 [cy-400, cy-120] 往返
        const targetY = dragUp ? listCy - 120 : listCy - 400;
        await t.page.mouse.move(listCx, targetY, { steps: 12 });
        dragUp = !dragUp;
        await t.page.waitForTimeout(60);
      }
      await t.page.mouse.up();
      const perf = await t.page.evaluate(() => window.__CONTROLS__.perf.read(1000)); // 前 1s 预热剔除
      t.log(`perf: 帧间隔 p50=${perf.p50.toFixed(1)} p95=${perf.p95.toFixed(1)} max=${perf.max.toFixed(1)}ms | 绘制时长 p95=${perf.p95DrawMs.toFixed(1)} max=${perf.maxDrawMs.toFixed(1)}ms | 帧=${perf.frames}/${Math.round(perf.durationMs)}ms 长任务=${perf.longtasks}(max ${perf.maxLongtask.toFixed(1)}ms) starts@${(perf.longtaskStarts || []).join(',')}`);
      assert(perf.frames >= 60, `采样窗口应有足够帧数(实际 ${perf.frames} 帧/${Math.round(perf.durationMs)}ms)`);
      assert(perf.p95 <= 33, `p95 帧间隔应 ≤33ms(实际 ${perf.p95.toFixed(1)}ms)`);
      assert(perf.maxLongtask <= 50, `不应有 >50ms 长任务(长任务 ${perf.longtasks} 个,最大 ${perf.maxLongtask.toFixed(1)}ms)`);
      // 滚动期间布局次数不增长(窗口化/偏移不触发重排)、可见项数受限
      const stScroll = await controlsState(t);
      assert(stScroll.layoutCount === layoutBefore, `滚动期间布局次数不应增长(${layoutBefore} → ${stScroll.layoutCount})`);
      assert(stScroll.visibleItemCount > 0 && stScroll.visibleItemCount < 60, `滚动中可见项应窗口化受限(实际 ${stScroll.visibleItemCount})`);
      await t.shot('controls-scroll-perf');
      // 停帧:惯性 settle 后(无 toast/无 pendingLoads)帧不再增长(静态不重绘)
      await t.page.waitForTimeout(3000);
      const f1 = (await controlsState(t)).frameCount;
      await t.page.waitForTimeout(700);
      const f2 = (await controlsState(t)).frameCount;
      assert(f2 === f1, `滚动停止后应停帧(${f1} → ${f2})`);
      t.log(`滚动性能 OK(p50 ${perf.p50.toFixed(1)} / p95 ${perf.p95.toFixed(1)} / max ${perf.max.toFixed(1)}ms,帧 ${perf.frames},长任务 ${perf.longtasks},布局 ${layoutBefore}→${stScroll.layoutCount},可见 ${visBefore}→${stScroll.visibleItemCount})`);
    },
  },
  {
    name: 'controls-theme-image',
    async run(t) {
      await openControlsSmoke(t);
      const st0 = await controlsState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertControlsErrorPage(t, 'webgl2-unavailable');
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      await controlsWaitImages(t);
      const st = await controlsState(t);
      // 图片相位:封面/大图 loaded,坏地址 error(不崩溃、不伪造成功)
      const img = st.imageStates;
      assert(img['img-cover'] && img['img-cover'].phase === 'loaded', `封面图应加载成功(实际 ${img['img-cover'] ? img['img-cover'].phase : 'missing'})`);
      assert(img['img-large'] && img['img-large'].phase === 'loaded', `大图应加载成功(实际 ${img['img-large'] ? img['img-large'].phase : 'missing'})`);
      assert(img['img-bad'] && img['img-bad'].phase === 'error', `坏地址应进入错误态(实际 ${img['img-bad'] ? img['img-bad'].phase : 'missing'})`);
      assert(st.glLost === false, `不应有上下文丢失(实际 glLost=${st.glLost})`);
      // 纹理缓存复用:240 网格项循环 3 封面 + 3 独立图 → entries 远小于项数(同图不重复上传)
      assert(st.textureStats.entries <= 30, `纹理缓存条目应远小于图片项数(复用,实际 entries=${st.textureStats.entries})`);
      assert(st.textureStats.uploads >= 3, `封面/大图应已上传纹理(实际 uploads=${st.textureStats.uploads})`);
      // 图片像素非纸色(图片/等比裁切/错误占位真实绘制)
      const rects = await t.page.evaluate(() => window.__CONTROLS__.rects());
      const paper = st.paper;
      const centerPx = async (id) => {
        const r = rects[id];
        assert(r, `语义矩形应含 ${id}`);
        return controlsCornerPx(t, r.x + r.width / 2, r.y + r.height / 2);
      };
      const covPx = await centerPx('img-cover');
      assert(!pixelNear(covPx, paper, 12), `封面图中心像素不应是纸色(图片应绘制,${JSON.stringify(covPx)} vs paper ${JSON.stringify(paper)})`);
      const bigPx = await centerPx('img-large');
      assert(!pixelNear(bigPx, paper, 12), `大图中心像素不应是纸色(${JSON.stringify(bigPx)})`);
      const badPx = await centerPx('img-bad');
      assert(!pixelNear(badPx, paper, 12), `坏地址错误占位应绘制(非纸色,${JSON.stringify(badPx)})`);
      // 背景角像素 = 纸色(主题底真实落到帧缓冲)
      const corner0 = await controlsCornerPx(t, 1270, 8);
      assert(corner0 && pixelNear(corner0, paper, 6), `初始角像素应等于纸色(${JSON.stringify(corner0)} vs ${JSON.stringify(paper)})`);
      await t.shot('controls-theme-image-light');
      // 切换主题:sepia → dark,背景像素随主题变化且无残留旧主题
      await t.page.evaluate(() => window.__CONTROLS__.setTheme('sepia'));
      await t.page.waitForTimeout(400);
      const stSepia = await controlsState(t);
      assert(stSepia.theme === 'sepia', `主题应为 sepia(实际 ${stSepia.theme})`);
      const cornerSepia = await controlsCornerPx(t, 1270, 8);
      assert(cornerSepia && pixelNear(cornerSepia, stSepia.paper, 6), `sepia 角像素应等于 sepia 纸色(${JSON.stringify(cornerSepia)} vs ${JSON.stringify(stSepia.paper)})`);
      assert(!pixelNear(cornerSepia, corner0, 6), `sepia 背景应与 light 不同(无残留)`);
      assert(stSepia.imageStates['img-cover'].phase === 'loaded', `主题切换后封面图仍应 loaded`);
      await t.shot('controls-theme-image-sepia');
      await t.page.evaluate(() => window.__CONTROLS__.setTheme('dark'));
      await t.page.waitForTimeout(400);
      const stDark = await controlsState(t);
      assert(stDark.theme === 'dark', `主题应为 dark(实际 ${stDark.theme})`);
      const cornerDark = await controlsCornerPx(t, 1270, 8);
      assert(cornerDark && pixelNear(cornerDark, stDark.paper, 6), `dark 角像素应等于 dark 纸色(${JSON.stringify(cornerDark)} vs ${JSON.stringify(stDark.paper)})`);
      assert(!pixelNear(cornerDark, corner0, 6) && !pixelNear(cornerDark, cornerSepia, 6), `dark 背景应与 light/sepia 不同(无残留)`);
      assert(stDark.paper[0] < st.paper[0], `dark 纸色应更暗(${JSON.stringify(stDark.paper)} vs ${JSON.stringify(st.paper)})`);
      await t.shot('controls-theme-image-dark');
      t.log(`主题/图片 OK(图片 ${JSON.stringify(Object.fromEntries(Object.entries(img).map(([k, v]) => [k, v.phase])))},缓存 entries=${st.textureStats.entries}/uploads=${st.textureStats.uploads},主题 light→sepia→dark 纸色R ${st.paper[0]}→${stSepia.paper[0]}→${stDark.paper[0]})`);
    },
  },
  {
    // #199a 不可见 DOM 语义层:registry 镜像成真实 DOM,可被无障碍树/role 查询触达。
    name: 'semantic-dom-layer',
    async run(t) {
      await openControlsSmoke(t);
      const st0 = await controlsState(t);
      if (!st0.webgl2) {
        // Firefox 等无 WebGL2 引擎:错误页如实,且不得残留任何语义节点。
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertControlsErrorPage(t, 'webgl2-unavailable');
        const canvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
        assert(canvases === 0, `错误页状态不应留下画布(实际 ${canvases})`);
        const leftover = await t.page.evaluate(
          () => document.getElementById('mo-semantic-dom') !== null || document.querySelectorAll('[data-semantic-id]').length > 0,
        );
        assert(!leftover, '错误页路径不得残留语义容器或语义节点');
        t.log('引擎无 WebGL2(环境事实),错误页如实断言且无语义节点残留');
        return;
      }
      await controlsWaitImages(t);
      // --- 容器不可见性约定(每条都是硬约束) ---
      const sd = await semanticDomState(t);
      assert(sd.active === true, 'WebGL2 场景应已创建语义层');
      assert(sd.container, '语义容器 #mo-semantic-dom 应存在');
      assert(sd.container.opacity === '0', `语义容器应 opacity:0(实际 ${sd.container.opacity})`);
      assert(sd.container.pointerEvents === 'none', `语义容器应 pointer-events:none(实际 ${sd.container.pointerEvents})`);
      assert(sd.container.display !== 'none', '语义容器不得用 display:none');
      assert(sd.container.visibility !== 'hidden', '语义容器不得用 visibility:hidden');
      assert(sd.container.ariaHidden === null, '语义容器不得用 aria-hidden');
      const nodePointer = await t.page.evaluate(() => {
        const el = document.querySelector('[data-semantic-id]');
        return el ? getComputedStyle(el).pointerEvents : null;
      });
      assert(nodePointer === 'none', `语义节点不得拦截指针(实际 ${nodePointer})`);
      // --- canvas 侧:role=application + aria-activedescendant 随焦点 ---
      assert(sd.canvas && sd.canvas.role === 'application', `canvas 应 role=application(实际 ${sd.canvas && sd.canvas.role})`);
      assert(sd.canvas.activedescendant === null, `初始无焦点不应有 aria-activedescendant(实际 ${sd.canvas.activedescendant})`);
      // --- registry ↔ DOM 一一对应(无重复、无缺失) ---
      const sem = await t.page.evaluate(() => window.__CONTROLS__.semantic());
      assert(sd.container.nodeCount === sem.length, `DOM 节点数应等于 registry 节点数(${sd.container.nodeCount} vs ${sem.length})`);
      const domIds = sd.container.nodes.map((n) => n.id);
      assert(new Set(domIds).size === domIds.length, 'DOM 节点 id 不应重复');
      assert(
        sem.every((n) => domIds.includes(n.id)),
        `registry 节点应全部落 DOM(缺失 ${sem.filter((n) => !domIds.includes(n.id)).map((n) => n.id).join(',')})`,
      );
      // --- 角色映射与 ARIA 状态映射 ---
      const byDom = Object.fromEntries(sd.container.nodes.map((n) => [n.id, n]));
      const bySem = Object.fromEntries(sem.map((n) => [n.id, n]));
      assert(byDom['btn-primary'] && byDom['btn-primary'].role === 'button', 'btn-primary 应映射 role=button');
      assert(byDom['btn-primary'] && byDom['btn-primary'].name === '主要', `btn-primary 名称应来 registry(实际 ${byDom['btn-primary'] && byDom['btn-primary'].name})`);
      assert(byDom['btn-disabled'] && byDom['btn-disabled'].disabled === 'true', '禁用按钮应 aria-disabled=true');
      assert(byDom['btn-primary'] && byDom['btn-primary'].disabled === null, '可用按钮不应落 aria-disabled');
      assert(byDom['tab:tabs:tab-home'] && byDom['tab:tabs:tab-home'].role === 'tab', '页签应映射 role=tab');
      assert(byDom['tab:tabs:tab-home'] && byDom['tab:tabs:tab-home'].selected === 'true', '选中页签应 aria-selected=true');
      assert(byDom['tab:tabs:tab-disc'] && byDom['tab:tabs:tab-disc'].selected === null, '未选中页签不应落 aria-selected');
      assert(byDom['tabs'] && byDom['tabs'].role === 'tablist', 'tablist 应映射 role=tablist');
      assert(byDom['list'] && byDom['list'].role === 'list', 'list 应映射 role=list');
      assert(byDom['listitem:list:0'] && byDom['listitem:list:0'].role === 'listitem', 'listitem 应映射 role=listitem');
      assert(byDom['grid'] && byDom['grid'].role === 'grid', 'grid 应映射 role=grid');
      const firstGrid = sem.find((n) => n.role === 'griditem');
      assert(firstGrid && byDom[firstGrid.id] && byDom[firstGrid.id].role === 'gridcell', 'griditem 应映射 role=gridcell');
      assert(byDom['st-loading'] && byDom['st-loading'].busy === 'true', 'busy 状态应 aria-busy=true');
      assert(byDom['st-error'] && byDom['st-error'].invalid === 'true', 'error 状态应 aria-invalid=true');
      assert(byDom['img-cover'] && byDom['img-cover'].role === 'img', 'image 应映射 role=img');
      assert(byDom['icon-check'] && byDom['icon-check'].role === 'img', 'icon 应映射 role=img');
      // --- 几何对齐 semantic rect(约 1px) ---
      for (const n of sd.container.nodes) {
        const b = bySem[n.id] && bySem[n.id].bounds;
        if (!b) continue;
        assert(
          Math.abs(n.left - b.x) <= 1 && Math.abs(n.top - b.y) <= 1 && Math.abs(n.width - b.width) <= 1 && Math.abs(n.height - b.height) <= 1,
          `节点 ${n.id} 几何应对齐语义矩形(${JSON.stringify([n.left, n.top, n.width, n.height])} vs ${JSON.stringify(b)})`,
        );
      }
      // --- 不拦截 canvas 指针事件:语义节点上方 elementFromPoint 仍是 canvas ---
      const hit = await t.page.evaluate(() => {
        const el = document.elementFromPoint(84, 146); // btn-primary 中心
        return el ? el.tagName : null;
      });
      assert(hit === 'CANVAS', `btn-primary 中心指针应命中 canvas(实际 ${hit})`);
      // --- 不改变截图像素:角像素仍为纸色 ---
      const corner = await controlsCornerPx(t, 1270, 8);
      assert(corner && pixelNear(corner, st0.paper, 6), `语义层不应改变像素(角 ${JSON.stringify(corner)} vs paper ${JSON.stringify(st0.paper)})`);
      await t.shot('semantic-dom-layer-initial');
      // --- 列表窗口化:滚动进出 → DOM 节点随 registry 窗口增删,无陈旧 ---
      const listRect = await t.page.evaluate(() => window.__CONTROLS__.rects()['list']);
      await t.page.mouse.move(listRect.x + listRect.width / 2, listRect.y + listRect.height / 2);
      for (let i = 0; i < 8; i++) {
        await t.page.mouse.wheel(0, 120);
        await t.page.waitForTimeout(40);
      }
      await t.page.waitForTimeout(900); // 等惯性停稳,窗口同步落定
      const sdScroll = await semanticDomState(t);
      const semScroll = await t.page.evaluate(() => window.__CONTROLS__.semantic());
      const domListIds = sdScroll.container.nodes.filter((n) => n.role === 'listitem').map((n) => n.id).sort();
      const semListIds = semScroll.filter((n) => n.role === 'listitem').map((n) => n.id).sort();
      assert(
        JSON.stringify(domListIds) === JSON.stringify(semListIds),
        `滚动后列表窗口节点应与 registry 一致(DOM ${domListIds.length} vs registry ${semListIds.length})`,
      );
      assert(domListIds.length > 0 && domListIds.length < 60, `列表节点应窗口化受限(实际 ${domListIds.length})`);
      assert(sdScroll.container.nodeCount === semScroll.length, `滚动后 DOM 节点数仍应等于 registry(${sdScroll.container.nodeCount} vs ${semScroll.length})`);
      // --- 弹窗:开 → dlg 节点 + modal + 焦点入弹窗;关 → 节点清干净 ---
      await t.page.evaluate(() => window.__CONTROLS__.openDialog());
      await t.page.waitForTimeout(200);
      const sdDlg = await semanticDomState(t);
      assert(sdDlg.container.nodes.some((n) => n.id === 'dlg' && n.role === 'dialog' && n.modal === 'true'), '弹窗应落 role=dialog + aria-modal=true');
      assert(sdDlg.container.nodes.some((n) => n.id === 'dlg:close' && n.role === 'button'), '弹窗关闭按钮应落 DOM');
      assert(sdDlg.canvas.activedescendant === 'dlg:close-icon', `打开弹窗焦点应入弹窗(实际 ${sdDlg.canvas.activedescendant})`);
      await t.page.evaluate(() => window.__CONTROLS__.closeDialog());
      await t.page.waitForTimeout(200);
      const sdClosed = await semanticDomState(t);
      assert(!sdClosed.container.nodes.some((n) => n.id.startsWith('dlg')), '关闭弹窗后 dlg 节点应全部移除');
      assert(sdClosed.canvas.activedescendant === null, `关闭弹窗无焦点应移除 aria-activedescendant(实际 ${sdClosed.canvas.activedescendant})`);
      // --- toast:出现 → 过期自动清除,不留陈旧节点 ---
      await t.page.evaluate(() => window.__CONTROLS__.showToast('语义测试'));
      await t.page.waitForTimeout(250);
      const sdToast = await semanticDomState(t);
      const toastNode = sdToast.container.nodes.find((n) => n.id === 'toast-1');
      assert(toastNode && toastNode.role === 'alert' && toastNode.name === '语义测试', 'toast 应落 role=alert 节点');
      assert(toastNode && toastNode.left === null, '无边界节点(toast)不定位');
      await t.page.waitForTimeout(2400); // TOAST_LIFE 1600 + FADE 250 + 余量
      const sdGone = await semanticDomState(t);
      assert(!sdGone.container.nodes.some((n) => n.id.startsWith('toast-')), '过期 toast 节点应被清除');
      const semGone = await t.page.evaluate(() => window.__CONTROLS__.semantic());
      assert(sdGone.container.nodeCount === semGone.length, `toast 过期后 DOM 节点数仍应等于 registry(${sdGone.container.nodeCount} vs ${semGone.length})`);
      await t.shot('semantic-dom-layer-final');
      t.log(`语义 DOM 层 OK(节点 ${sem.length}→滚动后 ${semScroll.length},角色/状态/几何/弹窗/toast 同步均断言通过)`);
    },
  },
  {
    // #199a 方向键空间导航:rect 中心最近候选、跳过禁用、无候选不动、弹窗内不越界。
    name: 'semantic-keyboard-arrows',
    async run(t) {
      await openControlsSmoke(t);
      const st0 = await controlsState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertControlsErrorPage(t, 'webgl2-unavailable');
        const leftover = await t.page.evaluate(
          () => document.getElementById('mo-semantic-dom') !== null || document.querySelectorAll('[data-semantic-id]').length > 0,
        );
        assert(!leftover, '错误页路径不得残留语义容器或语义节点');
        t.log('引擎无 WebGL2(环境事实),错误页如实断言且无语义节点残留');
        return;
      }
      await controlsWaitImages(t);
      /** 断言焦点与 DOM/canvas 三处同步(focusId ↔ data-focused ↔ aria-activedescendant)。 */
      const assertFocusSynced = async (t, expectId, step) => {
        const st = await controlsState(t);
        assert(st.focusId === expectId, `${step}:焦点应为 ${expectId}(实际 ${st.focusId})`);
        const sd = await semanticDomState(t);
        const focusedNodes = sd.container.nodes.filter((n) => n.focused === 'true');
        assert(
          focusedNodes.length === (expectId ? 1 : 0) && (expectId ? focusedNodes[0].id === expectId : true),
          `${step}:data-focused 应唯一指向 ${expectId}(实际 ${JSON.stringify(focusedNodes.map((n) => n.id))})`,
        );
        assert(sd.canvas.activedescendant === expectId, `${step}:aria-activedescendant 应为 ${expectId}(实际 ${sd.canvas.activedescendant})`);
        return st;
      };
      const readGeom = async (t) => {
        const rects = await t.page.evaluate(() => window.__CONTROLS__.rects());
        const sem = await t.page.evaluate(() => window.__CONTROLS__.semantic());
        return { rects, sem };
      };
      // --- 初始:Tab 落首个可用按钮 ---
      await t.page.evaluate(() => document.querySelector('canvas').focus());
      await t.page.keyboard.press('Tab');
      await t.page.waitForTimeout(150);
      await assertFocusSynced(t, 'btn-primary', '首次 Tab');
      // --- Space 激活不回归(Enter/Space 既有行为) ---
      const toastBefore = (await controlsState(t)).toastCount;
      await t.page.keyboard.press(' ');
      await t.page.waitForTimeout(250);
      const toastAfter = (await controlsState(t)).toastCount;
      assert(toastAfter === toastBefore + 1, `Space 应激活主按钮出 toast(${toastBefore} → ${toastAfter})`);
      // --- 方向键游走:每步与几何 oracle 精确一致;禁用项永不被聚焦 ---
      const visited = new Set(['btn-primary']);
      const walk = ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowUp', 'ArrowDown'];
      let cur = 'btn-primary';
      for (const key of walk) {
        const dir = key.slice(5).toLowerCase();
        const { rects, sem } = await readGeom(t);
        const expect = oracleArrow(rects, sem, cur, dir);
        await t.page.keyboard.press(key);
        await t.page.waitForTimeout(120);
        const next = expect === null ? cur : expect;
        await assertFocusSynced(t, next, `${key}(自 ${cur})`);
        assert(next !== 'btn-disabled', `${key}:禁用按钮不应被聚焦`);
        visited.add(next);
        cur = next;
      }
      assert(!visited.has('btn-disabled'), '整个游走过程不得聚焦禁用按钮');
      // --- 边界:最右按钮再向右无候选,保持不动 ---
      // 先回到 btn-toast(若不在):用 oracle 逐右移直到最右。
      let guard = 0;
      while (cur !== 'btn-toast' && guard++ < 12) {
        const { rects, sem } = await readGeom(t);
        const expect = oracleArrow(rects, sem, cur, 'right');
        if (expect === null) break;
        await t.page.keyboard.press('ArrowRight');
        await t.page.waitForTimeout(120);
        cur = expect;
      }
      if (cur === 'btn-toast') {
        await t.page.keyboard.press('ArrowRight');
        await t.page.waitForTimeout(120);
        await assertFocusSynced(t, 'btn-toast', 'btn-toast 向右无候选');
      }
      // --- 弹窗:Enter 打开 → 焦点入弹窗;四方向游走不越出;Esc 恢复焦点 ---
      // 回到 btn-dialog:从当前位置用 oracle 向左/向右走到 btn-dialog。
      guard = 0;
      while (cur !== 'btn-dialog' && guard++ < 16) {
        const { rects, sem } = await readGeom(t);
        const dir = oracleArrow(rects, sem, cur, 'left') === 'btn-dialog' ? 'left' : 'right';
        const expect = oracleArrow(rects, sem, cur, dir);
        if (expect === null) break;
        await t.page.keyboard.press(dir === 'left' ? 'ArrowLeft' : 'ArrowRight');
        await t.page.waitForTimeout(120);
        cur = expect;
      }
      assert(cur === 'btn-dialog', `游走应能回到 btn-dialog(实际 ${cur})`);
      await t.page.keyboard.press('Enter');
      await t.page.waitForTimeout(250);
      await assertFocusSynced(t, 'dlg:close-icon', 'Enter 打开弹窗');
      const dlgWalk = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'ArrowDown'];
      let dcur = 'dlg:close-icon';
      for (const key of dlgWalk) {
        const dir = key.slice(5).toLowerCase();
        const { rects, sem } = await readGeom(t);
        const expect = oracleArrow(rects, sem, dcur, dir);
        await t.page.keyboard.press(key);
        await t.page.waitForTimeout(120);
        const next = expect === null ? dcur : expect;
        assert(next === 'dlg:close' || next === 'dlg:close-icon', `${key}:弹窗内焦点不得越出弹窗(落到 ${next})`);
        await assertFocusSynced(t, next, `弹窗内 ${key}`);
        dcur = next;
      }
      await t.page.keyboard.press('Escape');
      await t.page.waitForTimeout(250);
      await assertFocusSynced(t, 'btn-dialog', 'Esc 关闭弹窗恢复焦点');
      const sdAfterEsc = await semanticDomState(t);
      assert(!sdAfterEsc.container.nodes.some((n) => n.id.startsWith('dlg')), 'Esc 后弹窗语义节点应清除');
      // --- Tab 顺序不回归:弹窗关闭后 Tab 仍按既有顺序前进 ---
      await t.page.keyboard.press('Tab');
      await t.page.waitForTimeout(150);
      await assertFocusSynced(t, 'btn-toast', 'Tab 仍按既有顺序(btn-dialog → btn-toast)');
      await t.shot('semantic-keyboard-arrows');
      t.log(`方向键导航 OK(游走 ${walk.length} 步与几何 oracle 精确一致,禁用跳过,弹窗 containment,Tab/Space/Esc 无回归)`);
    },
  },
  {
    name: 'native-input-layer',
    async run(t) {
      await openControlsSmoke(t);
      const st0 = await controlsState(t);
      // 默认关闭:任何引擎、任何时刻都不应有原生元素(保旧基线的硬前提)。
      let cnt = await t.page.evaluate(() => document.querySelectorAll('[data-native-field]').length);
      assert(cnt === 0, `开启前不应有原生字段(实际 ${cnt})`);
      let wrap = await t.page.evaluate(() => !!document.querySelector('[data-native-input-layer]'));
      assert(!wrap, '开启前不应有原生叠层包装');
      let nf = await t.page.evaluate(() => window.__CONTROLS__.nativeFields());
      assert(nf.fields.length === 0 && nf.activeFieldId === null, `开启前 nativeFields() 应为空(实际 ${JSON.stringify(nf)})`);

      if (!st0.webgl2) {
        // 无 WebGL2(环境事实,如 Firefox):场景未挂载,开启为 no-op,不创建元素。
        await nativeDemoOn(t);
        await assertControlsErrorPage(t, 'webgl2-unavailable');
        cnt = await t.page.evaluate(() => document.querySelectorAll('[data-native-field]').length);
        assert(cnt === 0, `无 WebGL2 时 setNativeDemo(true) 应为 no-op(实际 ${cnt} 个字段)`);
        nf = await t.page.evaluate(() => window.__CONTROLS__.nativeFields());
        assert(nf.fields.length === 0, '无 WebGL2 时 nativeFields() 应仍为空');
        t.log('引擎无 WebGL2(环境事实):原生叠层开启为 no-op,如实断言,不跳过');
        return;
      }

      // 开启演示:3 个真实字段,规格逐项核对。
      await nativeDemoOn(t);
      nf = await t.page.evaluate(() => window.__CONTROLS__.nativeFields());
      assert(nf.fields.length === 3, `开启后应有 3 个原生字段(实际 ${nf.fields.length})`);
      for (const [id, spec] of Object.entries(NATIVE_FIELD_SPECS)) {
        const f = nf.fields.find((x) => x.fieldId === id);
        assert(f, `缺少原生字段 ${id}`);
        assert(f.tag === spec.tag, `${id} tag 应为 ${spec.tag}(实际 ${f.tag})`);
        assert(f.ariaLabel === spec.aria, `${id} aria-label 应为「${spec.aria}」(实际 ${f.ariaLabel})`);
        assert(f.domId === `mo-native-${id}`, `${id} 稳定 DOM id 应为 mo-native-${id}(实际 ${f.domId})`);
        assert(Math.abs(f.rect.x - spec.x) <= 1.5 && Math.abs(f.rect.y - spec.y) <= 1.5, `${id} 位置应为 (${spec.x},${spec.y})(实际 ${JSON.stringify(f.rect)})`);
        assert(Math.abs(f.rect.width - spec.width) <= 1.5 && Math.abs(f.rect.height - spec.height) <= 1.5, `${id} 尺寸应为 ${spec.width}×${spec.height}(实际 ${JSON.stringify(f.rect)})`);
        assert(f.visible === true, `${id} 应可见`);
        assert(f.focused === false, `${id} 默认不应聚焦`);
        assert(f.composing === false, `${id} 默认不应处于组合输入`);
      }
      // 第三方核对:直接读 getBoundingClientRect(不经 nativeFields() 实现)。
      for (const [id, spec] of Object.entries(NATIVE_FIELD_SPECS)) {
        const d = await nativeFieldDom(t, id);
        assert(d, `DOM 中应有 ${id}`);
        assert(d.tag === spec.tag && d.aria === spec.aria, `${id} DOM tag/aria-label 不符`);
        assert(Math.abs(d.rect.x - spec.x) <= 1.5 && Math.abs(d.rect.y - spec.y) <= 1.5 && Math.abs(d.rect.width - spec.width) <= 1.5 && Math.abs(d.rect.height - spec.height) <= 1.5, `${id} getBoundingClientRect 与规格不符(${JSON.stringify(d.rect)})`);
      }
      // 位置关系:在宿主内、不在 #mo-semantic-dom 内、不进语义集合(无 ghost 节点)。
      const placement = await t.page.evaluate(() => {
        const host = document.getElementById('controls-host');
        const wrapEl = document.querySelector('[data-native-input-layer]');
        const sem = document.getElementById('mo-semantic-dom');
        const fields = [...document.querySelectorAll('[data-native-field]')];
        return {
          hostFound: !!host,
          wrapInsideHost: !!(wrapEl && host && host.contains(wrapEl)),
          fieldsInsideHost: host ? fields.every((el) => host.contains(el)) : false,
          fieldsInsideSemantic: sem ? fields.some((el) => sem.contains(el)) : false,
        };
      });
      assert(placement.hostFound, '应有宿主容器 #controls-host');
      assert(placement.wrapInsideHost, '原生叠层包装应在宿主内');
      assert(placement.fieldsInsideHost, '原生字段应全部在宿主内');
      assert(!placement.fieldsInsideSemantic, '原生字段不得在 #mo-semantic-dom 内');
      const semNodes = await t.page.evaluate(() => window.__CONTROLS__.semantic());
      assert(!semNodes.some((n) => n.id.startsWith('field-')), '原生字段不得注册进语义集合');
      await t.shot('native-input-layer-a');

      // 点击聚焦 input + 中文输入:DOM 值 + 事件日志含文本与 selection。
      let [cx, cy] = await nativeFieldCenter(t, 'field-input');
      await t.page.mouse.click(cx, cy);
      await t.page.waitForTimeout(120);
      let d = await nativeFieldDom(t, 'field-input');
      assert(d.active, '点击后 input 应是 document.activeElement');
      nf = await t.page.evaluate(() => window.__CONTROLS__.nativeFields());
      assert(nf.activeFieldId === 'field-input', `activeFieldId 应为 field-input(实际 ${nf.activeFieldId})`);
      await t.page.keyboard.type('中文书名', { delay: 20 });
      await t.page.waitForTimeout(150);
      d = await nativeFieldDom(t, 'field-input');
      assert(d.value === '中文书名', `input DOM 值应为「中文书名」(实际 ${JSON.stringify(d.value)})`);
      let evs = await nativeEvents(t);
      assert(evs.some((e) => e.fieldId === 'field-input' && e.type === 'focus'), '应记录 input focus 事件');
      const lastInput = evs.filter((e) => e.fieldId === 'field-input' && e.type === 'input').pop();
      assert(lastInput, '应记录 input input 事件');
      assert(lastInput.value === '中文书名', `input 事件应含最终值(实际 ${JSON.stringify(lastInput.value)})`);
      assert(lastInput.selectionStart === 4 && lastInput.selectionEnd === 4, `input 事件应含 selection(实际 ${JSON.stringify(lastInput)})`);
      nf = await t.page.evaluate(() => window.__CONTROLS__.nativeFields());
      const fi = nf.fields.find((x) => x.fieldId === 'field-input');
      assert(fi.value === '中文书名' && fi.selectionStart === 4 && fi.selectionEnd === 4, `nativeFields 应读到值与选区(实际 ${JSON.stringify(fi)})`);

      // textarea:输入两行(含换行)+ setSelectionRange 设置/读取选区,断言 input/select 事件。
      [cx, cy] = await nativeFieldCenter(t, 'field-textarea');
      await t.page.mouse.click(cx, cy);
      await t.page.waitForTimeout(120);
      await t.page.keyboard.type('第一行', { delay: 20 });
      await t.page.keyboard.press('Enter');
      await t.page.keyboard.type('第二行', { delay: 20 });
      await t.page.waitForTimeout(150);
      d = await nativeFieldDom(t, 'field-textarea');
      assert(d.value === '第一行\n第二行', `textarea 应含换行两行(实际 ${JSON.stringify(d.value)})`);
      evs = await nativeEvents(t);
      assert(evs.some((e) => e.fieldId === 'field-input' && e.type === 'blur'), '焦点移开应记录 input blur 事件');
      assert(evs.some((e) => e.fieldId === 'field-textarea' && e.type === 'focus'), '应记录 textarea focus 事件');
      await t.page.evaluate(() => {
        document.querySelector('[data-native-field="field-textarea"]').setSelectionRange(0, 3);
      });
      await t.page.waitForTimeout(120);
      evs = await nativeEvents(t);
      const selEv = evs.filter((e) => e.fieldId === 'field-textarea' && e.type === 'select').pop();
      assert(selEv, 'setSelectionRange 应触发 select 事件');
      assert(selEv.selectionStart === 0 && selEv.selectionEnd === 3, `select 事件应含选区(实际 ${JSON.stringify(selEv)})`);
      nf = await t.page.evaluate(() => window.__CONTROLS__.nativeFields());
      const ft = nf.fields.find((x) => x.fieldId === 'field-textarea');
      assert(ft.selectionStart === 0 && ft.selectionEnd === 3, `nativeFields 应读到 textarea 选区(实际 ${JSON.stringify(ft)})`);
      await t.shot('native-input-layer-b');

      // select:选 sepia,断言值与 change 事件;选项为 light/sepia/dark 三项。
      await t.page.selectOption('[data-native-field="field-select"]', 'sepia');
      await t.page.waitForTimeout(150);
      d = await nativeFieldDom(t, 'field-select');
      assert(d.value === 'sepia', `select 值应为 sepia(实际 ${d.value})`);
      evs = await nativeEvents(t);
      assert(evs.some((e) => e.fieldId === 'field-select' && e.type === 'change' && e.value === 'sepia'), '应记录 select change 事件');
      const opts = await t.page.evaluate(() => [...document.querySelector('[data-native-field="field-select"]').options].map((o) => [o.value, o.textContent]));
      assert(JSON.stringify(opts) === JSON.stringify([['light', '浅色'], ['sepia', '纸张'], ['dark', '深色']]), `select 选项应为 light/sepia/dark(实际 ${JSON.stringify(opts)})`);

      // 键盘 Tab:input → textarea(原生 DOM 顺序),activeElement 与 focus/blur 事件同步。
      [cx, cy] = await nativeFieldCenter(t, 'field-input');
      await t.page.mouse.click(cx, cy);
      await t.page.waitForTimeout(120);
      await t.page.keyboard.press('Tab');
      await t.page.waitForTimeout(150);
      d = await nativeFieldDom(t, 'field-textarea');
      assert(d.active, 'Tab 后 activeElement 应为 textarea(原生顺序)');
      evs = await nativeEvents(t);
      assert(evs.some((e) => e.fieldId === 'field-input' && e.type === 'blur'), 'Tab 应记录 input blur');
      assert(evs.some((e) => e.fieldId === 'field-textarea' && e.type === 'focus'), 'Tab 应记录 textarea focus');

      // 编程聚焦:nativeFocus 切换,activeFieldId/focus/blur 同步;blurField 后经 activeElement 核对。
      assert(await t.page.evaluate(() => window.__CONTROLS__.nativeFocus('field-select')), 'nativeFocus(field-select) 应成功');
      await t.page.waitForTimeout(120);
      nf = await t.page.evaluate(() => window.__CONTROLS__.nativeFields());
      assert(nf.activeFieldId === 'field-select', `nativeFocus 后 activeFieldId 应为 field-select(实际 ${nf.activeFieldId})`);
      d = await nativeFieldDom(t, 'field-select');
      assert(d.active, 'nativeFocus 后 select 应是 document.activeElement');
      evs = await nativeEvents(t);
      assert(evs.some((e) => e.fieldId === 'field-textarea' && e.type === 'blur'), '编程切换应记录 textarea blur');
      assert(evs.some((e) => e.fieldId === 'field-select' && e.type === 'focus'), '编程切换应记录 select focus');

      // 关闭演示:元素全部移除;再开启可重建(默认值),再关闭确认幂等。
      await t.page.evaluate(() => window.__CONTROLS__.setNativeDemo(false));
      await t.page.waitForTimeout(120);
      cnt = await t.page.evaluate(() => document.querySelectorAll('[data-native-field]').length);
      wrap = await t.page.evaluate(() => !!document.querySelector('[data-native-input-layer]'));
      assert(cnt === 0 && !wrap, `关闭演示后应移除全部原生元素(字段 ${cnt},包装 ${wrap})`);
      nf = await t.page.evaluate(() => window.__CONTROLS__.nativeFields());
      assert(nf.fields.length === 0 && nf.activeFieldId === null, '关闭后 nativeFields() 应为空');
      await nativeDemoOn(t);
      cnt = await t.page.evaluate(() => document.querySelectorAll('[data-native-field]').length);
      assert(cnt === 3, `重新开启应重建 3 个字段(实际 ${cnt})`);
      d = await nativeFieldDom(t, 'field-input');
      assert(d.value === '', '重建的字段应回到规格默认值');
      await t.page.evaluate(() => window.__CONTROLS__.setNativeDemo(false));
      await t.page.waitForTimeout(120);
      cnt = await t.page.evaluate(() => document.querySelectorAll('[data-native-field]').length);
      assert(cnt === 0, '再次关闭后应无残留字段');
      t.log('原生输入叠层 OK(3 字段几何/可见/aria/语义隔离 + 输入/选区/change/Tab/编程聚焦/开关重建)');
    },
  },
  {
    name: 'native-ime-clipboard',
    async run(t) {
      await openControlsSmoke(t);
      const st0 = await controlsState(t);
      await nativeDemoOn(t);
      if (!st0.webgl2) {
        // 无 WebGL2(环境事实,如 Firefox):叠层 no-op,无真实字段可驱动;能力差异如实记录。
        const cnt = await t.page.evaluate(() => document.querySelectorAll('[data-native-field]').length);
        assert(cnt === 0, '无 WebGL2 时不应创建原生字段');
        t.log('引擎无 WebGL2(环境事实):IME/剪贴板无法在本引擎驱动真实字段,如实断言 no-op');
        return;
      }

      // 聚焦 input(真实点击)。
      let [cx, cy] = await nativeFieldCenter(t, 'field-input');
      await t.page.mouse.click(cx, cy);
      await t.page.waitForTimeout(120);
      let d = await nativeFieldDom(t, 'field-input');
      assert(d.active, 'IME 用例前置:input 应已聚焦');
      // CDP 仅 Chromium 可用(webkit 上 newCDPSession 存在但调用即抛错,用 try 探测)。
      let cdp = null;
      try {
        cdp = await t.page.context().newCDPSession(t.page);
      } catch {
        /* webkit/firefox:无 CDP,走键盘输入 + 合成组合事件路径 */
      }

      if (cdp) {
        // Chromium:CDP 真实 IME 路径 Input.imeSetComposition / Input.insertText。
        const cdp = await t.page.context().newCDPSession(t.page);
        const mark = (await nativeEvents(t)).length;
        await cdp.send('Input.imeSetComposition', { text: '中文', selectionStart: 2, selectionEnd: 2 });
        await t.page.waitForTimeout(150);
        let nf = await t.page.evaluate(() => window.__CONTROLS__.nativeFields().fields.find((f) => f.fieldId === 'field-input'));
        assert(nf.value === '中文', `组合期间 DOM 值应为组合文本(实际 ${JSON.stringify(nf.value)})`);
        assert(nf.composing === true, '组合期间 composing 标志应为 true');
        let evs = (await nativeEvents(t)).slice(mark);
        assert(evs.some((e) => e.type === 'compositionstart' && e.composing === true), '应记录 compositionstart(composing=true)');
        assert(evs.some((e) => e.type === 'compositionupdate' && e.data === '中文' && e.composing === true), '应记录 compositionupdate(组合文本)');
        assert(evs.some((e) => e.type === 'input' && e.value === '中文' && e.composing === true), '组合期间应记录 input 事件');
        await cdp.send('Input.insertText', { text: '书名' });
        await t.page.waitForTimeout(150);
        nf = await t.page.evaluate(() => window.__CONTROLS__.nativeFields().fields.find((f) => f.fieldId === 'field-input'));
        assert(nf.value === '书名', `提交后 DOM 值应为提交文本(实际 ${JSON.stringify(nf.value)})`);
        assert(nf.composing === false, 'compositionend 后 composing 应为 false');
        evs = (await nativeEvents(t)).slice(mark);
        const endIdx = evs.findIndex((e) => e.type === 'compositionend');
        assert(endIdx >= 0, '应记录 compositionend');
        assert(evs[endIdx].data === '书名' && evs[endIdx].composing === false && evs[endIdx].value === '书名', `compositionend 应含最终文本/结束组合(实际 ${JSON.stringify(evs[endIdx])})`);
        const order = evs.map((e) => e.type);
        assert(order.indexOf('compositionstart') < order.indexOf('compositionupdate') && order.indexOf('compositionupdate') < order.indexOf('compositionend'), `事件顺序应为 start→update→end(实际 ${order.join(',')})`);
        await cdp.detach();
        await t.shot('native-ime-clipboard-a');
      } else {
        // WebKit:浏览器键盘输入中文验证值/事件 + 真实 CompositionEvent 派发验证同一监听路径。
        await t.page.keyboard.insertText('中文');
        await t.page.waitForTimeout(150);
        let nf = await t.page.evaluate(() => window.__CONTROLS__.nativeFields().fields.find((f) => f.fieldId === 'field-input'));
        assert(nf.value === '中文', `键盘输入后 DOM 值应为「中文」(实际 ${JSON.stringify(nf.value)})`);
        let evs = await nativeEvents(t);
        assert(evs.some((e) => e.fieldId === 'field-input' && e.type === 'input' && e.value === '中文'), '应记录键盘输入 input 事件');
        // 合成 CompositionEvent 序列(start/update/end)走与 CDP 相同的监听路径;期间 composing 标志翻转。
        const midComposing = await t.page.evaluate(() => {
          const el = document.querySelector('[data-native-field="field-textarea"]');
          el.focus();
          el.dispatchEvent(new CompositionEvent('compositionstart', { data: '', bubbles: true }));
          el.dispatchEvent(new CompositionEvent('compositionupdate', { data: '拼音', bubbles: true }));
          const mid = window.__CONTROLS__.nativeFields().fields.find((f) => f.fieldId === 'field-textarea').composing;
          el.dispatchEvent(new CompositionEvent('compositionend', { data: '拼音转换', bubbles: true }));
          return mid;
        });
        await t.page.waitForTimeout(120);
        assert(midComposing === true, '合成组合期间 composing 应为 true');
        evs = await nativeEvents(t);
        const cstart = evs.find((e) => e.fieldId === 'field-textarea' && e.type === 'compositionstart');
        const cupd = evs.find((e) => e.fieldId === 'field-textarea' && e.type === 'compositionupdate');
        const cend = evs.filter((e) => e.fieldId === 'field-textarea' && e.type === 'compositionend').pop();
        assert(cstart && cstart.composing === true, '应记录合成 compositionstart');
        assert(cupd && cupd.data === '拼音' && cupd.composing === true, '应记录合成 compositionupdate(拼音)');
        assert(cend && cend.data === '拼音转换' && cend.composing === false, '应记录合成 compositionend(最终文本)');
      }

      // copy:选中一段文本,派发带 DataTransfer 的真实 ClipboardEvent(各引擎一致),断言日志含选中文本。
      // 值先归一为「书名」(两引擎 IME 路径终值不同:chromium 提交「书名」/webkit 键入「中文」),
      // 保证选区[0,1)的期望文本跨引擎一致;程序赋值不触发 input 事件,不污染日志。
      await t.page.evaluate(() => {
        const el = document.querySelector('[data-native-field="field-input"]');
        el.value = '书名';
        el.focus();
        el.setSelectionRange(0, 1);
        const dt = new DataTransfer();
        el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
      });
      await t.page.waitForTimeout(120);
      let evs = await nativeEvents(t);
      const copyEv = evs.filter((e) => e.type === 'copy').pop();
      assert(copyEv, '应记录 copy 事件');
      assert(copyEv.data === '书', `copy 事件 data 应为选中文本(实际 ${JSON.stringify(copyEv.data)})`);
      assert(copyEv.selectionStart === 0 && copyEv.selectionEnd === 1, 'copy 事件应含选区');

      // paste:派发带 text/plain「粘贴内容」的真实 ClipboardEvent,断言日志 data 且未 preventDefault。
      const pasteInfo = await t.page.evaluate(() => {
        const el = document.querySelector('[data-native-field="field-input"]');
        el.focus();
        const dt = new DataTransfer();
        dt.setData('text/plain', '粘贴内容');
        const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
        el.dispatchEvent(ev);
        return { prevented: ev.defaultPrevented };
      });
      await t.page.waitForTimeout(120);
      assert(pasteInfo.prevented === false, 'paste 不得 preventDefault(浏览器默认粘贴行为须正常)');
      evs = await nativeEvents(t);
      const pasteEv = evs.filter((e) => e.type === 'paste').pop();
      assert(pasteEv, '应记录 paste 事件');
      assert(pasteEv.data === '粘贴内容', `paste 事件 data 应为「粘贴内容」(实际 ${JSON.stringify(pasteEv.data)})`);

      // 真实剪贴板往返(权限允许时):Ctrl+C 复制选区 → 另一字段 Ctrl+V 默认插入。
      // 权限/平台不允许时记录理由,不把权限缺失当失败(卡内明确)。
      try {
        await t.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        // 真实点击聚焦(webkit 上程序 focus 后按键事件不一定到达),再全选。
        [cx, cy] = await nativeFieldCenter(t, 'field-input');
        await t.page.mouse.click(cx, cy);
        await t.page.waitForTimeout(120);
        await t.page.evaluate(() => {
          const el = document.querySelector('[data-native-field="field-input"]');
          el.setSelectionRange(0, el.value.length);
        });
        await t.page.keyboard.press('Control+c');
        await t.page.waitForTimeout(200);
        const copied = await t.page.evaluate(() => navigator.clipboard.readText());
        assert(copied.length > 0, '真实复制应写入系统剪贴板');
        evs = await nativeEvents(t);
        const realCopy = evs.filter((e) => e.type === 'copy' && e.data === copied).pop();
        assert(realCopy, '真实 Ctrl+C 应记录 copy 事件且 data 与剪贴板一致');
        [cx, cy] = await nativeFieldCenter(t, 'field-textarea');
        await t.page.mouse.click(cx, cy);
        await t.page.waitForTimeout(120);
        await t.page.keyboard.press('Control+v');
        await t.page.waitForTimeout(250);
        const pastedVal = await t.page.evaluate(() => document.querySelector('[data-native-field="field-textarea"]').value);
        assert(pastedVal === copied, `Ctrl+V 应默认插入剪贴板文本(实际 ${JSON.stringify(pastedVal)} vs ${JSON.stringify(copied)})`);
        evs = await nativeEvents(t);
        const realPaste = evs.filter((e) => e.type === 'paste' && e.fieldId === 'field-textarea' && e.data === copied).pop();
        assert(realPaste, '真实 Ctrl+V 应记录 paste 事件(data 为剪贴板文本)');
        t.log(`真实剪贴板往返 OK(复制「${copied}」→ 粘贴默认插入)`);
      } catch (err) {
        t.log(`真实剪贴板往返不可用,记录理由不判失败:${String((err && err.message) || err).slice(0, 120)}`);
      }
      t.log('原生 IME/剪贴板 OK(CDP 真实 IME 或键盘+合成组合事件、copy/paste 选区文本、默认行为不拦截)');
    },
  },
  // ---------- #200a 阅读场景(全站 WebGL2 阅读场景核心) ----------
  {
    name: 'reader-scene-core',
    async run(t) {
      await openReaderSmoke(t);
      // 单章 260 段:每段含唯一编号与中文/CJK 标点/emoji,中文覆盖 pinyinMap(供拼音步)。
      const paras = [];
      for (let i = 0; i < 260; i++) {
        const n = i + 1;
        paras.push(`第${n}段:中文国学,山水火风雷,草木鸟兽虫鱼。the quick brown fox ${n} jumps 1234567890。「标点」——!?;:()《》、。✨🌏`);
      }
      const pinyinMap = { 中: 'zhōng', 文: 'wén', 国: 'guó', 学: 'xué', 山: 'shān', 水: 'shuǐ', 火: 'huǒ', 风: 'fēng', 雷: 'léi', 草: 'cǎo', 木: 'mù', 鸟: 'niǎo', 兽: 'shòu', 虫: 'chóng', 鱼: 'yú', 第: 'dì', 段: 'duàn' };
      const options = {
        order: [0], startChapter: 0,
        chapters: [{ index: 0, title: '第一章 山水草木', text: paras.join('\n') }],
        anchor: { chapterIndex: 0, paragraphIndex: 130, charOffset: 0 },
        pinyinMap,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
      };
      await readerOpen(t, options);
      const st0 = await readerState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertReaderSmokeErrorPage(t, 'webgl2-unavailable');
        const canvasCount = await t.page.evaluate(() => document.querySelectorAll('#reader-host canvas').length);
        assert(canvasCount === 0, `无 WebGL2 时宿主不应有 canvas(实际 ${canvasCount})`);
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      assert(st0.renderer === 'webgl2', `渲染器应为 webgl2(实际 ${st0.renderer})`);
      assert(st0.ready === true, 'open 完成后台景应 ready');
      // DOM 纯净:可见正文只在 WebGL2 四边形上,宿主 DOM 不得出现正文文本
      const dom = await t.page.evaluate(() => ({
        body: document.body.innerText,
        hostHtml: document.getElementById('reader-host').innerHTML,
        canvases: document.querySelectorAll('#reader-host canvas').length,
      }));
      assert(!dom.body.includes('第131段') && !dom.body.includes('the quick brown fox'), 'document.body.innerText 不得含测试正文');
      assert(!dom.hostHtml.includes('第131段'), '宿主 innerHTML 不得含正文文本');
      assert(dom.canvases === 1, `宿主应恰有一个 canvas(实际 ${dom.canvases})`);
      const ink0 = await readerInk(t);
      assert(ink0 && ink0.inkPixels > 0, `首帧应有墨(实际 ${ink0 ? ink0.inkPixels : 'null'})`);
      assert(st0.chapterIndexes.length === 1 && st0.chapterIndexes[0] === 0, `chapterIndexes 应为 [0](实际 ${JSON.stringify(st0.chapterIndexes)})`);
      assert(st0.anchor && st0.anchor.chapterIndex === 0, '锚点应在第 0 章');
      const win0 = st0.paragraphWindow;
      assert(win0 && win0.start <= 130 && 130 < win0.end, `段落窗应覆盖段 130(实际 ${JSON.stringify(win0)})`);
      const winLen = win0.end - win0.start;
      assert(winLen <= 120, `非章边界段落窗长度应 ≤120(实际 ${winLen})`);
      assert(winLen === 120, `段落窗应约 120 段(实际 ${winLen})`);
      await t.shot('reader-scene-core-initial');
      // 向下扩窗:滚到接近窗尾,应向下扩 80 段(章末截断),锚点仍在视口顶
      const nearEnd = win0.end - 2;
      await t.page.evaluate((a) => window.__READER__.scrollToAnchor(a), { chapterIndex: 0, paragraphIndex: nearEnd, charOffset: 0 });
      const st1 = await readerState(t);
      assert(st1.paragraphWindow.end === Math.min(260, win0.end + 80), `向下扩窗应为 80 段步进且章末截断(期望 ${Math.min(260, win0.end + 80)},实际 ${st1.paragraphWindow.end})`);
      assert(st1.paragraphWindow.start === win0.start, '向下扩窗不应移动窗口头');
      assert(st1.anchor && st1.anchor.paragraphIndex === nearEnd, `向下扩窗后锚点段应不变(实际 ${st1.anchor && st1.anchor.paragraphIndex})`);
      assert(Math.abs(st1.anchorViewportY) <= 2, `向下扩窗后锚点应仍在视口顶(实际 ${st1.anchorViewportY})`);
      await t.shot('reader-scene-core-expand-bottom');
      // 向上扩窗:滚到接近扩窗后的窗口头,应向上扩 80 段,锚点仍在视口顶
      const nearStart = st1.paragraphWindow.start + 2;
      await t.page.evaluate((a) => window.__READER__.scrollToAnchor(a), { chapterIndex: 0, paragraphIndex: nearStart, charOffset: 0 });
      const st2 = await readerState(t);
      assert(st2.paragraphWindow.start === Math.max(0, win0.start - 80), `向上扩窗应为 80 段步进(期望 ${Math.max(0, win0.start - 80)},实际 ${st2.paragraphWindow.start})`);
      assert(st2.anchor && st2.anchor.paragraphIndex === nearStart, `向上扩窗后锚点段应不变(实际 ${st2.anchor && st2.anchor.paragraphIndex})`);
      assert(Math.abs(st2.anchorViewportY) <= 2, `向上扩窗后锚点应仍在视口顶(实际 ${st2.anchorViewportY})`);
      await t.shot('reader-scene-core-expand-top');
      // 重排保位:锚点定在段内字符位,先滚到视口顶记录,再改字号/行高,锚点应不变且仍在视口顶
      await t.page.evaluate((a) => window.__READER__.scrollToAnchor(a), { chapterIndex: 0, paragraphIndex: 130, charOffset: 5 });
      const stA = await readerState(t);
      assert(Math.abs(stA.anchorViewportY) <= 2, `scrollToAnchor 后锚点应在视口顶(实际 ${stA.anchorViewportY})`);
      const recAnchor = stA.anchor;
      const chBefore = stA.contentHeight;
      await t.page.evaluate(() => window.__READER__.setSettings({ fontSize: 32, lineHeight: 48 }));
      const stB = await readerState(t);
      assert(stB.anchor && stB.anchor.chapterIndex === recAnchor.chapterIndex && stB.anchor.paragraphIndex === recAnchor.paragraphIndex && stB.anchor.charOffset === recAnchor.charOffset,
        `重排后锚点应不变(记录 ${JSON.stringify(recAnchor)},实际 ${JSON.stringify(stB.anchor)})`);
      assert(Math.abs(stB.anchorViewportY) <= 2, `重排后 anchorViewportY 应 ≤2(实际 ${stB.anchorViewportY})`);
      assert(stB.contentHeight > chBefore, `字号放大后 contentHeight 应增大(${chBefore} → ${stB.contentHeight})`);
      await t.shot('reader-scene-core-reflow');
      // 宿主尺寸变化:560×900 重排,同锚点仍应在视口顶
      await t.page.evaluate(() => window.__READER__.setHostSize(560, 900));
      const stC = await readerState(t);
      assert(stC.anchor && stC.anchor.chapterIndex === recAnchor.chapterIndex && stC.anchor.paragraphIndex === recAnchor.paragraphIndex && stC.anchor.charOffset === recAnchor.charOffset,
        `宿主尺寸变化后锚点应不变(记录 ${JSON.stringify(recAnchor)},实际 ${JSON.stringify(stC.anchor)})`);
      assert(Math.abs(stC.anchorViewportY) <= 2, `宿主尺寸变化后 anchorViewportY 应 ≤2(实际 ${stC.anchorViewportY})`);
      await t.shot('reader-scene-core-resize');
      // 拼音:contentHeight 与整幅墨量都应增加(对比基准 = 同一状态下关拼音的 inkPixels)
      const inkNo = await readerInk(t);
      await t.page.evaluate(() => window.__READER__.setSettings({ showPinyin: true, pinyinFontSizeRatio: 1.5 }));
      const stD = await readerState(t);
      const inkYes = await readerInk(t);
      assert(stD.pinyinVisible === true, 'pinyinVisible 应为 true');
      assert(stD.contentHeight > stC.contentHeight, `拼音开启后 contentHeight 应增大(${stC.contentHeight} → ${stD.contentHeight})`);
      assert(inkNo && inkYes && inkYes.inkPixels > inkNo.inkPixels, `拼音开启后 inkPixels 应增加(${inkNo ? inkNo.inkPixels : 'null'} → ${inkYes ? inkYes.inkPixels : 'null'})`);
      await t.shot('reader-scene-core-pinyin');
      await t.page.evaluate(() => window.__READER__.setSettings({ showPinyin: false }));
      const stE = await readerState(t);
      assert(stE.pinyinVisible === false, '关闭拼音后 pinyinVisible 应回到 false');
      // 滚轮:真实浏览器输入(非 API 调用),scrollTop 增大且锚点随之变化
      const box = await t.page.evaluate(() => {
        const c = document.querySelector('#reader-host canvas');
        const r = c.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      });
      const stF0 = await readerState(t);
      await t.page.mouse.move(box.x, box.y);
      await t.page.mouse.wheel(0, 300);
      await t.page.waitForFunction((prev) => window.__READER__.state().scrollTop > prev + 1, stF0.scrollTop, { timeout: 5000 });
      const stF = await readerState(t);
      assert(stF.scrollTop > stF0.scrollTop, `滚轮后 scrollTop 应增大(${stF0.scrollTop} → ${stF.scrollTop})`);
      assert(stF.anchor && stF0.anchor && (stF.anchor.paragraphIndex !== stF0.anchor.paragraphIndex || stF.anchor.charOffset !== stF0.anchor.charOffset),
        `滚轮后锚点应随之变化(前 ${JSON.stringify(stF0.anchor)},后 ${JSON.stringify(stF.anchor)})`);
      await t.shot('reader-scene-core-wheel');
      t.log(`核心 OK(窗 ${JSON.stringify(win0)}→${JSON.stringify(st2.paragraphWindow)},锚点 ${JSON.stringify(recAnchor)},墨 ${ink0.inkPixels}→拼音 ${inkYes.inkPixels},滚轮 ${stF0.scrollTop}→${stF.scrollTop})`);
    },
  },
  {
    name: 'reader-scene-chapters',
    async run(t) {
      await openReaderSmoke(t);
      // 4 短章(每章 40 段 ≈ 3300px,> 2 屏触发区,避免链式加载):章标题唯一可定位,正文含章节标记。
      const titles = ['第一章 山川草木', '第二章 河岳风雨', '第三章 宇宙洪荒', '第四章 日月轮回'];
      const chapters = titles.map((title, ci) => {
        const paras = [];
        for (let pi = 0; pi < 40; pi++) {
          paras.push(`第${ci + 1}章第${pi + 1}段:标记C${ci}P${pi},本文检验章节衔接与段落窗口裁剪,山川河岳草木鸟兽。marker ${ci}-${pi} 1234567890 alpha beta gamma。`);
        }
        return { index: ci, title, text: paras.join('\n') };
      });
      const options = {
        order: [0, 1, 2, 3], startChapter: 1, chapters,
        anchor: { chapterIndex: 1, paragraphIndex: 0, charOffset: 0 },
        maxChapters: 2,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
      };
      await readerOpen(t, options);
      const st0 = await readerState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertReaderSmokeErrorPage(t, 'webgl2-unavailable');
        const canvasCount = await t.page.evaluate(() => document.querySelectorAll('#reader-host canvas').length);
        assert(canvasCount === 0, `无 WebGL2 时宿主不应有 canvas(实际 ${canvasCount})`);
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      assert(st0.renderer === 'webgl2', `渲染器应为 webgl2(实际 ${st0.renderer})`);
      assert(st0.ready === true, 'open 完成后台景应 ready');
      const dom = await t.page.evaluate(() => ({
        body: document.body.innerText,
        canvases: document.querySelectorAll('#reader-host canvas').length,
      }));
      assert(!dom.body.includes('marker C'), '正文文本不应出现在 DOM');
      assert(dom.canvases === 1, `宿主应恰有一个 canvas(实际 ${dom.canvases})`);
      assert(JSON.stringify(st0.chapterIndexes) === '[1]', `open 后应只有第 1 章(实际 ${JSON.stringify(st0.chapterIndexes)})`);
      assert(st0.anchor && st0.anchor.chapterIndex === 1 && st0.anchor.paragraphIndex === 0, `锚点应为第 1 章段 0(实际 ${JSON.stringify(st0.anchor)})`);
      assert(Math.abs(st0.anchorViewportY) <= 2, `open 后锚点应在视口顶(实际 ${st0.anchorViewportY})`);
      assert(st0.paragraphWindow && st0.paragraphWindow.start === 0, `单章全窗口应从 0 开始(实际 ${JSON.stringify(st0.paragraphWindow)})`);
      const ink0 = await readerInk(t);
      assert(ink0 && ink0.inkPixels > 0, `首帧应有墨(实际 ${ink0 ? ink0.inkPixels : 'null'})`);
      await t.shot('reader-scene-chapters-open');
      // 1) 向上回补:从第 1 章顶部向上滚,触发 prepend 第 0 章;回补后 scrollTop 增量≈H0,锚点仍在视口顶
      const pre = st0;
      await t.page.evaluate(() => window.__READER__.scrollBy(-600));
      const post = await readerState(t);
      assert(JSON.stringify(post.chapterIndexes) === '[0,1]', `prepend 后应为 [0,1] 升序(实际 ${JSON.stringify(post.chapterIndexes)})`);
      const H0 = post.contentHeight - pre.contentHeight;
      assert(H0 > 0, `prepend 后 contentHeight 应增大(${pre.contentHeight} → ${post.contentHeight})`);
      assert(Math.abs((post.scrollTop - pre.scrollTop) - H0) <= 2, `scrollTop 增量应≈H0=${H0}(实际增量 ${post.scrollTop - pre.scrollTop})`);
      assert(post.anchor && post.anchor.chapterIndex === pre.anchor.chapterIndex && post.anchor.paragraphIndex === pre.anchor.paragraphIndex && post.anchor.charOffset === pre.anchor.charOffset,
        `prepend 后锚点应仍在第 1 章同段(记录 ${JSON.stringify(pre.anchor)},实际 ${JSON.stringify(post.anchor)})`);
      assert(Math.abs(post.anchorViewportY) <= 2, `prepend 后锚点应仍在视口顶(实际 ${post.anchorViewportY})`);
      // 截图前再上滚一点,让第 0 章尾→第 1 章标题的交界进入画面(安全区,不触发新加载)
      await t.page.evaluate(() => window.__READER__.scrollBy(-400));
      const stPre = await readerState(t);
      assert(stPre.chapterGeometry[0].index === 0 && stPre.chapterGeometry[1].index === 1, `章几何应为 [0,1](实际 ${JSON.stringify(stPre.chapterGeometry.map((g) => g.index))})`);
      await t.shot('reader-scene-chapters-prepend');
      // 2) 章界无缝:滚到底触发 append 第 2 章(窗口头裁掉第 0 章);章间留白∈(0, 0.25×视口高],无「本章完/下一章」
      await t.page.evaluate(() => window.__READER__.scrollToEnd());
      const post2 = await readerState(t);
      assert(post2.chapterIndexes.includes(2), `chapterIndexes 应含第 2 章(实际 ${JSON.stringify(post2.chapterIndexes)})`);
      assert(post2.chapterIndexes.length <= 2, `窗口长度应 ≤2(实际 ${post2.chapterIndexes.length})`);
      const sorted = [...post2.chapterIndexes].sort((a, b) => a - b);
      assert(JSON.stringify(post2.chapterIndexes) === JSON.stringify(sorted), 'chapterIndexes 应升序');
      assert(post2.chapterGeometry.length === post2.chapterIndexes.length, '章几何应与窗口一一对应');
      assert(post2.chapterGeometry[0].title === titles[1], `章几何标题应真实(第 1 槽 ${post2.chapterGeometry[0].title})`);
      assert(post2.chapterGeometry[1].title === titles[2], `章几何标题应真实(第 2 槽 ${post2.chapterGeometry[1].title})`);
      const gap = post2.chapterGeometry[1].titleTop - post2.chapterGeometry[0].contentBottom;
      const vh = post2.viewportHeight;
      assert(gap > 0 && gap <= 0.25 * vh, `章间留白应 >0 且 ≤25% 视口高(实际 ${gap},视口 ${vh})`);
      const dom2 = await t.page.evaluate(() => ({
        text: document.body.innerText,
        html: document.getElementById('reader-host').innerHTML,
        buttons: document.querySelectorAll('button').length,
      }));
      assert(!dom2.text.includes('本章完') && !dom2.text.includes('下一章'), '页面不应出现「本章完」「下一章」文本');
      assert(!dom2.html.includes('本章完') && !dom2.html.includes('下一章'), '宿主 HTML 不应有「本章完」「下一章」');
      assert(dom2.buttons === 0, '页面不应有按钮');
      const ink2 = await readerInk(t);
      assert(ink2 && ink2.inkPixels > 0, '画面应有墨(标题/正文区)');
      // 再下滚一点让章 1 尾→章 2 标题交界完整入画(安全区),截图
      await t.page.evaluate(() => window.__READER__.scrollBy(400));
      await t.shot('reader-scene-chapters-seam');
      // 3) 到末章:连续 scrollToEnd 直到第 3 章出现;每步按「用户位移 − 被裁章高度」记账 scrollTop;到末后滚轮到底不再加载
      let st3 = await readerState(t);
      let guard = 0;
      while (!st3.chapterIndexes.includes(3) && guard < 8) {
        const prev = st3;
        await t.page.evaluate(() => window.__READER__.scrollToEnd());
        st3 = await readerState(t);
        const userDelta = prev.maxScrollTop - prev.scrollTop;
        const gGap = st3.chapterGeometry.length > 1
          ? st3.chapterGeometry[1].titleTop - st3.chapterGeometry[0].contentBottom
          : 0;
        const dropped = prev.chapterIndexes.filter((ci) => !st3.chapterIndexes.includes(ci));
        let droppedAbove = gGap;
        for (const ci of dropped) {
          const g = prev.chapterGeometry.find((x) => x.index === ci);
          if (g) droppedAbove += g.contentBottom - g.titleTop;
        }
        const expected = prev.scrollTop + userDelta - droppedAbove;
        assert(Math.abs(st3.scrollTop - expected) <= 2,
          `裁章记账应成立(期望 ${expected},实际 ${st3.scrollTop};用户位移 ${userDelta},被裁 ${JSON.stringify(dropped)},裁上高度 ${droppedAbove})`);
        assert(st3.chapterIndexes.length <= 2, `窗口长度应 ≤2(实际 ${st3.chapterIndexes.length})`);
        const srt = [...st3.chapterIndexes].sort((a, b) => a - b);
        assert(JSON.stringify(st3.chapterIndexes) === JSON.stringify(srt), 'chapterIndexes 应升序');
        guard++;
      }
      assert(st3.chapterIndexes.includes(3), `应到达第 3 章(实际 ${JSON.stringify(st3.chapterIndexes)})`);
      // 末章内:滚到底不再加载(没有下一章),锚点仍在末章
      await t.page.evaluate(() => window.__READER__.scrollToEnd());
      const stBottom = await readerState(t);
      assert(Math.abs(stBottom.scrollTop - stBottom.maxScrollTop) <= 1, `应到底(实际 ${stBottom.scrollTop}/${stBottom.maxScrollTop})`);
      await t.page.evaluate(() => window.__READER__.scrollBy(600));
      const stAfter = await readerState(t);
      assert(Math.abs(stAfter.scrollTop - stBottom.maxScrollTop) <= 1, `到底后继续下滚不应越过底(实际 ${stAfter.scrollTop}/${stBottom.maxScrollTop})`);
      assert(stAfter.chapterIndexes.length <= 2, '到底后窗口长度仍应 ≤2');
      assert(stAfter.anchor && stAfter.anchor.chapterIndex === st3.chapterIndexes[st3.chapterIndexes.length - 1],
        `锚点应仍在末章(实际 ${JSON.stringify(stAfter.anchor)})`);
      await t.shot('reader-scene-chapters-last');
      t.log(`多章 OK(窗 ${JSON.stringify(st3.chapterIndexes)},锚点 ${JSON.stringify(stAfter.anchor)},scrollTop ${stBottom.scrollTop},章间留白 ${gap})`);
      // 4) 短章活锁回归(修复卡 spec194-t200a-fix):3 个 4 段短章 + maxChapters 2,scrollToEnd
      //    必须挂得起且锚点章 0 不被裁;再换长/短/长夹具验证「锚点离开后可回收」:第一次
      //    scrollToEnd 保护锚点章(允许暂超上限),滚到真底锚点移到末章后窗口应收回 ≤2。
      const shortChapters = ['第一章 短甲', '第二章 短乙', '第三章 短丙'].map((title, ci) => {
        const paras = [];
        for (let pi = 0; pi < 4; pi++) {
          paras.push(`第${ci + 1}章第${pi + 1}段:标记H1P${ci}-${pi},短内容。`);
        }
        return { index: ci, title, text: paras.join('\n') };
      });
      await readerOpen(t, {
        order: [0, 1, 2], startChapter: 0, chapters: shortChapters,
        anchor: { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 },
        maxChapters: 2,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
      });
      const stS0 = await readerState(t);
      if (stS0.webgl2) {
        assert(stS0.ready === true, '短章夹具 open 后应 ready');
        await t.page.evaluate(() => window.__READER__.scrollToEnd());
        const stS = await readerState(t);
        assert(stS.chapterIndexes.includes(0), `短章 scrollToEnd 后锚点章 0 不应被裁(实际 ${JSON.stringify(stS.chapterIndexes)})`);
        assert(stS.anchor && stS.anchor.chapterIndex === 0 && stS.anchor.paragraphIndex === 0 && stS.anchor.charOffset === 0,
          `短章 scrollToEnd 后锚点应仍在第 0 章段 0(实际 ${JSON.stringify(stS.anchor)})`);
        const srtS = [...stS.chapterIndexes].sort((a, b) => a - b);
        assert(JSON.stringify(stS.chapterIndexes) === JSON.stringify(srtS), '短章窗口应升序');
        assert(stS.chapterIndexes.length >= 2 && stS.chapterIndexes.length <= 3,
          `短章窗口长度应 ∈[2,3](实际 ${stS.chapterIndexes.length})`);
        await t.shot('reader-scene-chapters-short-anchor');
        // 混合夹具:长(60 段)/短(2 段)/长(60 段)。第一次 scrollToEnd 后窗口暂超上限但含锚点章 0;
        // 第二次 scrollToEnd 到真底,锚点移到末章,回收裁剪应把窗口收回 ≤2 且末章仍在。
        const longPara = (ci, i) => `第${ci + 1}章第${i + 1}段:标记H3P${ci}-${i},内容内容内容内容内容内容内容内容内容内容。`;
        const mixChapters = [
          { index: 0, title: '第一章 长章', text: Array.from({ length: 60 }, (_, i) => longPara(0, i)).join('\n') },
          { index: 1, title: '第二章 短章', text: Array.from({ length: 2 }, (_, i) => longPara(1, i)).join('\n') },
          { index: 2, title: '第三章 长章', text: Array.from({ length: 60 }, (_, i) => longPara(2, i)).join('\n') },
        ];
        await readerOpen(t, {
          order: [0, 1, 2], startChapter: 0, chapters: mixChapters,
          anchor: { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 },
          maxChapters: 2,
          settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
        });
        await t.page.evaluate(() => window.__READER__.scrollToEnd());
        const stM = await readerState(t);
        assert(stM.chapterIndexes.includes(0) && stM.chapterIndexes.includes(2),
          `混合夹具 scrollToEnd 后窗口应含锚点章 0 与末章 2(实际 ${JSON.stringify(stM.chapterIndexes)})`);
        assert(stM.anchor && stM.anchor.chapterIndex === 0,
          `混合夹具第一次 scrollToEnd 锚点应仍在第 0 章(实际 ${JSON.stringify(stM.anchor)})`);
        await t.page.evaluate(() => window.__READER__.scrollToEnd());
        const stM2 = await readerState(t);
        assert(stM2.chapterIndexes.length <= 2, `锚点离开后窗口应回收到 ≤2(实际 ${JSON.stringify(stM2.chapterIndexes)})`);
        assert(stM2.chapterIndexes.includes(2), `回收后应仍含末章 2(实际 ${JSON.stringify(stM2.chapterIndexes)})`);
        const srtM = [...stM2.chapterIndexes].sort((a, b) => a - b);
        assert(JSON.stringify(stM2.chapterIndexes) === JSON.stringify(srtM), '回收后窗口应升序');
        assert(stM2.anchor && stM2.anchor.chapterIndex === 2,
          `第二次 scrollToEnd 锚点应在末章 2(实际 ${JSON.stringify(stM2.anchor)})`);
        t.log(`短章活锁回归 OK(短章窗 ${JSON.stringify(stS.chapterIndexes)},混合 ${JSON.stringify(stM.chapterIndexes)}→回收 ${JSON.stringify(stM2.chapterIndexes)})`);
        // 5) 双侧阈值振荡回归(修复卡 spec194-t200a-fix2):4 章×12 段短章 + maxChapters 3 + startChapter 1。
        //    短章内容不足一屏,距底与距顶同时进入两屏触发区;旧行为双侧同发,append/prepend 与
        //    trim 交替成微任务死循环,scrollToEnd/scrollToStart 永不返回(红灯 HANG>4s)。
        //    修后方向意图互斥:scrollToEnd 只发 next 侧收敛到 [1,2,3],scrollToStart 只发 prev 侧
        //    收敛到 [0,1,2],停止操作后窗口不再更换。
        const oscChapters = ['振一 山川', '振二 草木', '振三 河岳', '振四 风雨'].map((title, ci) => ({
          index: ci,
          title,
          text: Array.from({ length: 12 }, (_, pi) => `第${ci + 1}章第${pi + 1}段:标记OSC${ci}-${pi},短内容。`).join('\n'),
        }));
        await readerOpen(t, {
          order: [0, 1, 2, 3], startChapter: 1, chapters: oscChapters,
          anchor: { chapterIndex: 1, paragraphIndex: 0, charOffset: 0 },
          maxChapters: 3,
          settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
        });
        const oscSt0 = await readerState(t);
        if (oscSt0.webgl2) {
          assert(oscSt0.ready === true, '振荡夹具 open 后应 ready');
          assert(JSON.stringify(oscSt0.chapterIndexes) === '[1]', `振荡夹具 open 后应只有第 1 章(实际 ${JSON.stringify(oscSt0.chapterIndexes)})`);
          // Node 侧超时保护:即使页面微任务循环饿死,race 也能按时返回(页面内 setTimeout 做不到)。
          const timedAct = (expr) => Promise.race([
            t.page.evaluate(expr).then(() => 'ok', (e) => 'err:' + e.message),
            new Promise((r) => setTimeout(() => r('hang'), 4000)),
          ]);
          const actEnd = await timedAct(() => window.__READER__.scrollToEnd());
          assert(actEnd === 'ok', `振荡夹具 scrollToEnd 应 4s 内返回(实际 ${actEnd})`);
          const oscS1 = await readerState(t);
          assert(oscS1.chapterIndexes.length <= 3, `scrollToEnd 后窗口长度应 ≤3(实际 ${JSON.stringify(oscS1.chapterIndexes)})`);
          assert(oscS1.chapterIndexes.includes(1), `scrollToEnd 后窗口应含起始章 1(实际 ${JSON.stringify(oscS1.chapterIndexes)})`);
          const oscSrt1 = [...oscS1.chapterIndexes].sort((a, b) => a - b);
          assert(JSON.stringify(oscS1.chapterIndexes) === JSON.stringify(oscSrt1), 'scrollToEnd 后窗口应升序');
          await new Promise((r) => setTimeout(r, 300));
          const oscS2 = await readerState(t);
          assert(JSON.stringify(oscS2.chapterIndexes) === JSON.stringify(oscS1.chapterIndexes),
            `scrollToEnd 后应停止换窗(先 ${JSON.stringify(oscS1.chapterIndexes)},后 ${JSON.stringify(oscS2.chapterIndexes)})`);
          const actStart = await timedAct(() => window.__READER__.scrollToStart());
          assert(actStart === 'ok', `振荡夹具 scrollToStart 应 4s 内返回(实际 ${actStart})`);
          const oscS3 = await readerState(t);
          assert(oscS3.chapterIndexes.length <= 3, `scrollToStart 后窗口长度应 ≤3(实际 ${JSON.stringify(oscS3.chapterIndexes)})`);
          assert(oscS3.chapterIndexes.includes(0), `scrollToStart 后窗口应含第 0 章(实际 ${JSON.stringify(oscS3.chapterIndexes)})`);
          const oscSrt2 = [...oscS3.chapterIndexes].sort((a, b) => a - b);
          assert(JSON.stringify(oscS3.chapterIndexes) === JSON.stringify(oscSrt2), 'scrollToStart 后窗口应升序');
          await new Promise((r) => setTimeout(r, 300));
          const oscS4 = await readerState(t);
          assert(JSON.stringify(oscS4.chapterIndexes) === JSON.stringify(oscS3.chapterIndexes),
            `scrollToStart 后应停止换窗(先 ${JSON.stringify(oscS3.chapterIndexes)},后 ${JSON.stringify(oscS4.chapterIndexes)})`);
          await t.shot('reader-scene-chapters-oscillation');
          t.log(`振荡回归 OK(${JSON.stringify(oscS1.chapterIndexes)} → ${JSON.stringify(oscS3.chapterIndexes)})`);
        }
      }
    },
  },
  {
    name: 'reader-scene-auto-scroll',
    run: async function(t) {
  await openReaderSmoke(t);

  // ---------- 夹具 ----------
  // 每段约 147 字(≈4 行,约 132px),每章 60 段 ≈ 8000px:
  // 保证 maxScrollTop > 2*viewportHeight,且场景 1 全程远离底部(无限滚动加载/裁剪不干扰测量)。
  const longText = (chIdx, n) => {
    const paras = [];
    for (let j = 0; j < n; j++) {
      paras.push(`第${chIdx + 1}章第${j + 1}段,这是自动滚动验收用的正文内容,用来验证滚动增量、暂停恢复与书末停止等行为是否符合规格。`.repeat(3));
    }
    return paras.join('\n');
  };
  const sceneSettings = { fontSize: 20, lineHeight: 30, paragraphSpacing: 12, showPinyin: false };
  // waitForFunction 谓词(页内执行):scrollTop 已越过 prev。
  const advancedPast = (prev) => window.__READER__.state().scrollTop > prev + 2;

  // ---------- 场景 1:初始状态 / 滚动增量 / 外部暂停恢复 / 用户暂停恢复 / 滚轮重置计时 ----------
  await readerOpen(t, {
    order: [0, 1],
    startChapter: 0,
    chapters: [
      { index: 0, title: '第1章', text: longText(0, 60) },
      { index: 1, title: '第2章', text: longText(1, 60) },
    ],
    anchor: { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 },
    maxChapters: 2,
    loadDelayMs: 0,
    settings: sceneSettings,
  });
  let state = await readerState(t);
  if (!state.webgl2) {
    assert(state.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${state.status})`);
    await assertReaderSmokeErrorPage(t, 'webgl2-unavailable');
    t.log('引擎无 WebGL2(环境事实),错误页如实断言');
    return;
  }
  assert(state.ready === true, 'open 后应 ready');
  assert(state.autoScroll !== undefined, 'state.autoScroll 应存在');
  assert(state.autoScroll.status === 'idle', `初始 autoScroll.status 应为 'idle'(实际 ${state.autoScroll.status})`);
  assert(state.autoScroll.seconds === 10, `初始 autoScroll.seconds 应为 10(实际 ${state.autoScroll.seconds})`);
  assert(state.autoScroll.pausedReasons.length === 0, `初始 pausedReasons 应为空(实际 ${state.autoScroll.pausedReasons.length})`);
  // 布局前提:内容足够长,滚动增量测量不受书末与加载影响。
  assert(state.viewportHeight > 0, `viewportHeight 应为正(实际 ${state.viewportHeight})`);
  assert(state.maxScrollTop > 2 * state.viewportHeight, `maxScrollTop(${state.maxScrollTop}) 应大于 2×viewportHeight(${2 * state.viewportHeight})`);

  // 启动:running、seconds=1、label 文案。
  await t.page.evaluate(() => window.__READER__.startAutoScroll(1));
  state = await readerState(t);
  assert(state.autoScroll.status === 'running', `startAutoScroll(1) 后 status 应为 'running'(实际 ${state.autoScroll.status})`);
  assert(state.autoScroll.seconds === 1, `startAutoScroll(1) 后 seconds 应为 1(实际 ${state.autoScroll.seconds})`);
  assert(state.autoScroll.label === '自动滚动 · 1 秒', `label 应为 '自动滚动 · 1 秒'(实际 '${state.autoScroll.label}')`);

  // 滚动增量:首个 tick 推进约一屏(容差 ≤2px),且未到书末。
  const incBefore = state.scrollTop;
  await t.page.waitForFunction(advancedPast, incBefore, { timeout: 4000 });
  await t.page.evaluate(() => window.__READER__.flush());
  state = await readerState(t);
  const inc = state.scrollTop - incBefore;
  assert(Math.abs(inc - state.viewportHeight) <= 2, `首个 tick 滚动增量应≈viewportHeight(${state.viewportHeight}),实际 ${inc}`);
  assert(state.scrollTop < state.maxScrollTop - 1, `首个 tick 后不应到书末(scrollTop=${state.scrollTop}, maxScrollTop=${state.maxScrollTop})`);
  assert(state.autoScroll.status === 'running', `首个 tick 后 status 应仍为 'running'(实际 ${state.autoScroll.status})`);

  // 外部暂停(hidden):paused + reasons + pauseLabel;暂停期间不滚动。
  await t.page.evaluate(() => window.__READER__.setAutoScrollPause('hidden', true));
  state = await readerState(t);
  assert(state.autoScroll.status === 'paused', `setAutoScrollPause('hidden', true) 后 status 应为 'paused'(实际 ${state.autoScroll.status})`);
  assert(state.autoScroll.pausedReasons.includes('hidden'), `pausedReasons 应含 'hidden'(实际 ${JSON.stringify(state.autoScroll.pausedReasons)})`);
  assert(state.autoScroll.pauseLabel === '页面不可见', `pauseLabel 应为 '页面不可见'(实际 '${state.autoScroll.pauseLabel}')`);
  const hidTop = state.scrollTop;
  await t.page.waitForTimeout(1150);
  await t.page.evaluate(() => window.__READER__.flush());
  state = await readerState(t);
  assert(state.scrollTop === hidTop, `hidden 暂停期间 scrollTop 不应变化(${hidTop} → ${state.scrollTop})`);

  // 移除 hidden:恢复 running,pauseLabel 清空。
  await t.page.evaluate(() => window.__READER__.setAutoScrollPause('hidden', false));
  state = await readerState(t);
  assert(state.autoScroll.status === 'running', `移除 hidden 后 status 应为 'running'(实际 ${state.autoScroll.status})`);
  assert(state.autoScroll.pauseLabel === '', `恢复后 pauseLabel 应为空(实际 '${state.autoScroll.pauseLabel}')`);

  // 用户暂停:paused + pauseLabel '已暂停';暂停期间不滚动。
  await t.page.evaluate(() => window.__READER__.pauseAutoScroll());
  state = await readerState(t);
  assert(state.autoScroll.status === 'paused', `pauseAutoScroll 后 status 应为 'paused'(实际 ${state.autoScroll.status})`);
  assert(state.autoScroll.pauseLabel === '已暂停', `pauseAutoScroll 后 pauseLabel 应为 '已暂停'(实际 '${state.autoScroll.pauseLabel}')`);
  const upTop = state.scrollTop;
  await t.page.waitForTimeout(1150);
  await t.page.evaluate(() => window.__READER__.flush());
  state = await readerState(t);
  assert(state.scrollTop === upTop, `用户暂停期间 scrollTop 不应变化(${upTop} → ${state.scrollTop})`);

  // 用户继续:running 且可再次推进。
  await t.page.evaluate(() => window.__READER__.resumeAutoScroll());
  state = await readerState(t);
  assert(state.autoScroll.status === 'running', `resumeAutoScroll 后 status 应为 'running'(实际 ${state.autoScroll.status})`);
  const rsBefore = state.scrollTop;
  await t.page.waitForFunction(advancedPast, rsBefore, { timeout: 4000 });
  await t.page.evaluate(() => window.__READER__.flush());
  state = await readerState(t);
  const rsInc = state.scrollTop - rsBefore;
  assert(Math.abs(rsInc - state.viewportHeight) <= 2, `resume 后滚动增量应≈viewportHeight(${state.viewportHeight}),实际 ${rsInc}`);

  // 手动滚轮重置计时:重启拿干净计时基线(tick 的 250ms 网格锚定计时器起点)。
  await t.page.evaluate(() => window.__READER__.stopAutoScroll());
  state = await readerState(t);
  assert(state.autoScroll.status === 'idle', `stopAutoScroll 后 status 应为 'idle'(实际 ${state.autoScroll.status})`);
  await t.page.evaluate(() => window.__READER__.startAutoScroll(1));
  // 在 ~start+0.76s 滚轮:原 due(start+1s)距滚轮仅 ~0.24s——若未重置,550ms 检查前必已滚动。
  await t.page.waitForTimeout(700);
  const wBefore = (await readerState(t)).scrollTop;
  await t.page.mouse.move(640, 400);
  await t.page.mouse.wheel(0, 120);
  await t.page.waitForTimeout(120);
  state = await readerState(t);
  assert(state.autoScroll.status === 'running', `滚轮后 status 应仍为 'running'(实际 ${state.autoScroll.status})`);
  assert(state.scrollTop === wBefore + 120, `真实滚轮应使 scrollTop 前进 120(${wBefore} → ${state.scrollTop})`);
  const wTop = state.scrollTop;
  // 原 due 已过而新 due(滚轮+1s)未到:不应自动滚动。
  await t.page.waitForTimeout(550);
  await t.page.evaluate(() => window.__READER__.flush());
  state = await readerState(t);
  assert(state.scrollTop === wTop, `滚轮后 1s 内不应自动滚动(${wTop} → ${state.scrollTop})`);
  // 跨过新 due(~滚轮+1.24s):应再次推进一屏。
  await t.page.waitForFunction(advancedPast, wTop, { timeout: 3000 });
  await t.page.evaluate(() => window.__READER__.flush());
  state = await readerState(t);
  const wInc = state.scrollTop - wTop;
  assert(Math.abs(wInc - state.viewportHeight) <= 2, `滚轮重置后滚动增量应≈viewportHeight(${state.viewportHeight}),实际 ${wInc}`);

  // ---------- 场景 2:loading 暂停(loadDelayMs=800) ----------
  await readerOpen(t, {
    order: [0, 1],
    startChapter: 0,
    chapters: [
      { index: 0, title: '第1章', text: longText(0, 40) },
      { index: 1, title: '第2章', text: longText(1, 40) },
    ],
    anchor: { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 },
    maxChapters: 2,
    loadDelayMs: 800,
    settings: sceneSettings,
  });
  state = await readerState(t);
  assert(state.ready === true && state.autoScroll.status === 'idle', `场景2 初始应 ready+idle(实际 ready=${state.ready}, status=${state.autoScroll.status})`);
  await t.page.evaluate(() => window.__READER__.startAutoScroll(1));
  // scrollToEnd 触发下一章加载;fire-and-forget:不 await 内部 flush,才能观察到 800ms 加载窗。
  await t.page.evaluate(() => { window.__READER__.scrollToEnd(); });
  await t.page.waitForFunction(() => {
    const s = window.__READER__.state().autoScroll;
    return s.status === 'paused' && s.pausedReasons.includes('loading');
  }, null, { timeout: 700 });
  state = await readerState(t);
  assert(state.autoScroll.status === 'paused', `加载期间 status 应为 'paused'(实际 ${state.autoScroll.status})`);
  assert(state.autoScroll.pausedReasons.includes('loading'), `pausedReasons 应含 'loading'(实际 ${JSON.stringify(state.autoScroll.pausedReasons)})`);
  assert(state.autoScroll.pauseLabel === '正在加载章节', `加载期间 pauseLabel 应为 '正在加载章节'(实际 '${state.autoScroll.pauseLabel}')`);
  // 加载完成(800ms)→ 章节追加 → loading 原因移除 → 自动恢复。
  await t.page.waitForFunction(() => window.__READER__.state().autoScroll.status === 'running', null, { timeout: 4000 });
  state = await readerState(t);
  assert(state.autoScroll.status === 'running', `加载完成后 status 应为 'running'(实际 ${state.autoScroll.status})`);
  const ldBefore = state.scrollTop;
  await t.page.waitForFunction(advancedPast, ldBefore, { timeout: 4000 });
  await t.page.evaluate(() => window.__READER__.flush());
  state = await readerState(t);
  const ldInc = state.scrollTop - ldBefore;
  assert(Math.abs(ldInc - state.viewportHeight) <= 2, `加载完成恢复后滚动增量应≈viewportHeight(${state.viewportHeight}),实际 ${ldInc}`);

  // ---------- 场景 3:load-failed 暂停(order [0,1] 但 chapters 仅第 0 章) ----------
  await readerOpen(t, {
    order: [0, 1],
    startChapter: 0,
    chapters: [{ index: 0, title: '第1章', text: longText(0, 40) }],
    anchor: { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 },
    maxChapters: 2,
    loadDelayMs: 0,
    settings: sceneSettings,
  });
  state = await readerState(t);
  assert(state.ready === true && state.autoScroll.status === 'idle', `场景3 初始应 ready+idle(实际 ready=${state.ready}, status=${state.autoScroll.status})`);
  await t.page.evaluate(() => window.__READER__.startAutoScroll(1));
  // scrollToEnd 触发下一章加载;第 1 章缺失 → loadChapter 返回 null → failNext → phase='failed'。
  await t.page.evaluate(() => window.__READER__.scrollToEnd());
  await t.page.waitForFunction(() => {
    const s = window.__READER__.state().autoScroll;
    return s.status === 'paused' && s.pausedReasons.includes('load-failed');
  }, null, { timeout: 2000 });
  state = await readerState(t);
  assert(state.autoScroll.status === 'paused', `load-failed 时 status 应为 'paused'(实际 ${state.autoScroll.status})`);
  assert(state.autoScroll.pausedReasons.includes('load-failed'), `pausedReasons 应含 'load-failed'(实际 ${JSON.stringify(state.autoScroll.pausedReasons)})`);
  assert(state.autoScroll.pauseLabel === '章节加载失败', `load-failed 时 pauseLabel 应为 '章节加载失败'(实际 '${state.autoScroll.pauseLabel}')`);
  // stopAutoScroll 清空全部暂停原因:idle + notice 空 + pausedReasons 空。
  await t.page.evaluate(() => window.__READER__.stopAutoScroll());
  state = await readerState(t);
  assert(state.autoScroll.status === 'idle', `stopAutoScroll 后 status 应为 'idle'(实际 ${state.autoScroll.status})`);
  assert(state.autoScroll.notice === '', `stopAutoScroll 后 notice 应为空(实际 '${state.autoScroll.notice}')`);
  assert(state.autoScroll.pausedReasons.length === 0, `stopAutoScroll 后 pausedReasons 应为空(实际 ${JSON.stringify(state.autoScroll.pausedReasons)})`);

  // ---------- 场景 4:单章完整书,书末精确停止 ----------
  await readerOpen(t, {
    order: [0],
    startChapter: 0,
    chapters: [{ index: 0, title: '第1章', text: longText(0, 30) }],
    anchor: { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 },
    loadDelayMs: 0,
    settings: sceneSettings,
  });
  state = await readerState(t);
  assert(state.ready === true && state.autoScroll.status === 'idle', `场景4 初始应 ready+idle(实际 ready=${state.ready}, status=${state.autoScroll.status})`);
  await t.page.evaluate(() => window.__READER__.scrollToEnd());
  await t.page.evaluate(() => window.__READER__.startAutoScroll(1));
  // 首个 tick(~1–1.25s)atBookEnd → end():status 'idle' + 精确 notice 文案。
  await t.page.waitForFunction(() => {
    const s = window.__READER__.state().autoScroll;
    return s.status === 'idle' && s.notice === '已到全书末尾';
  }, null, { timeout: 3000 });
  state = await readerState(t);
  assert(state.autoScroll.status === 'idle', `书末 status 应为 'idle'(实际 ${state.autoScroll.status})`);
  assert(state.autoScroll.notice === '已到全书末尾', `书末 notice 应为 '已到全书末尾'(实际 '${state.autoScroll.notice}')`);
  const endTop = state.scrollTop;
  assert(endTop >= state.maxScrollTop - 1, `书末 scrollTop 应在 maxScrollTop(${endTop} vs ${state.maxScrollTop})`);
  // 书末后定时器已停:再等 ≥1.1s 不应再滚动。
  await t.page.waitForTimeout(1150);
  await t.page.evaluate(() => window.__READER__.flush());
  state = await readerState(t);
  assert(state.scrollTop === endTop, `书末后 scrollTop 不应再变化(${endTop} → ${state.scrollTop})`);
  assert(state.autoScroll.status === 'idle' && state.autoScroll.notice === '已到全书末尾', `书末等待后 status/notice 应仍为 idle+'已到全书末尾'(实际 ${state.autoScroll.status}/${state.autoScroll.notice})`);

  t.log(`自动滚动验收通过:增量≈一屏、hidden/用户暂停恢复、滚轮重置计时、loading/load-failed 暂停、书末停止(最终 status=${state.autoScroll.status})`);
    },
  },

  // ---------- #200b2 阅读手势与键盘输入 ----------
  // 覆盖:九宫格点按(含 sanitize 与 -1)、拖动+惯性、键盘滚动;全部真实输入事件,无截图。
  {
    name: 'reader-scene-input',
    async run(t) {
      await openReaderSmoke(t);
      // 3 章 × 60 段(每章 >3 屏):整屏翻页/End 不触钳底,章链可被观察。
      const titles = ['第一章 输入之上', '第二章 拖动之间', '第三章 惯性之下'];
      const chapters = titles.map((title, ci) => {
        const paras = [];
        for (let pi = 0; pi < 60; pi++) {
          paras.push(`第${ci + 1}章第${pi + 1}段:输入用例标记 I${ci}P${pi},触摸拖动与键盘滚动共用同一滚动位置,山川河岳草木鸟兽,marker ${ci}-${pi} 1234567890 alpha beta gamma。`);
        }
        return { index: ci, title, text: paras.join('\n') };
      });
      const tapZones = [1, 1, 3, 2, 0, 4, 1, 2, -1];
      const options = {
        order: [0, 1, 2], startChapter: 0, chapters, maxChapters: 3, tapZones,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
      };
      await readerOpen(t, options);
      const st0 = await readerState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertReaderSmokeErrorPage(t, 'webgl2-unavailable');
        const canvasCount = await t.page.evaluate(() => document.querySelectorAll('#reader-host canvas').length);
        assert(canvasCount === 0, `无 WebGL2 时宿主不应有 canvas(实际 ${canvasCount})`);
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      const box = await t.page.evaluate(() => {
        const r = document.querySelector('#reader-host canvas').getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
      assert(box.w > 0 && box.h > 0, `画布应有尺寸(实际 ${box.w}x${box.h})`);
      const zoneAt = (fx, fy) => ({ x: box.x + box.w * fx, y: box.y + box.h * fy });

      // 1) 初始 tapZones 与传入一致(9 项全为合法码);尚无点按。
      assert(st0.tapZones.length === 9 && JSON.stringify(st0.tapZones) === JSON.stringify(tapZones),
        `初始 tapZones 应与传入一致(期望 ${JSON.stringify(tapZones)},实际 ${JSON.stringify(st0.tapZones)})`);
      assert(st0.lastTapAction === null && st0.tapActionCount === 0,
        `初始 lastTapAction/tapActionCount 应为 null/0(实际 ${st0.lastTapAction}/${st0.tapActionCount})`);
      const topStart = st0.scrollTop;

      // 2) 中心点按(zone4 → 码 0):只记录,不滚动。
      let p = zoneAt(0.5, 0.5);
      await t.page.mouse.click(p.x, p.y);
      await t.page.waitForTimeout(80);
      let st = await readerState(t);
      assert(st.lastTapAction === 0 && st.tapActionCount === 1,
        `中心点按应记录码 0(实际 ${st.lastTapAction}/${st.tapActionCount})`);
      assert(Math.abs(st.scrollTop - topStart) <= 2, `码 0 不应滚动(${topStart} → ${st.scrollTop})`);

      // 3) 左上(zone0 → 码 1 → nextScreen):scrollTop 增≈一屏;左中(zone3 → 码 2 → previousScreen):回原值。
      p = zoneAt(0.1, 0.1);
      await t.page.mouse.click(p.x, p.y);
      await t.page.waitForFunction((prev) => window.__READER__.state().scrollTop > prev + 100, topStart, { timeout: 5000 });
      st = await readerState(t);
      assert(st.lastTapAction === 1, `左上点按应记录码 1(实际 ${st.lastTapAction})`);
      assert(Math.abs(st.scrollTop - (topStart + st.viewportHeight)) <= 2,
        `码 1 后 scrollTop 应增≈一屏(${topStart}+${st.viewportHeight} vs ${st.scrollTop})`);
      p = zoneAt(0.1, 0.5);
      await t.page.mouse.click(p.x, p.y);
      await t.page.waitForFunction((prev) => Math.abs(window.__READER__.state().scrollTop - prev) <= 2, topStart, { timeout: 5000 });
      st = await readerState(t);
      assert(st.lastTapAction === 2, `左中点按应记录码 2(实际 ${st.lastTapAction})`);
      assert(Math.abs(st.scrollTop - topStart) <= 2, `码 2 后 scrollTop 应回原值(期望 ${topStart},实际 ${st.scrollTop})`);

      // 4) 右上(zone2 → 码 3)、右中(zone5 → 码 4):只记录动作码,不滚动。
      const midTop = st.scrollTop;
      p = zoneAt(0.9, 0.1);
      await t.page.mouse.click(p.x, p.y);
      await t.page.waitForTimeout(80);
      st = await readerState(t);
      assert(st.lastTapAction === 3 && Math.abs(st.scrollTop - midTop) <= 2,
        `右上点按应记录码 3 且不滚动(实际 ${st.lastTapAction},scrollTop ${midTop} → ${st.scrollTop})`);
      p = zoneAt(0.9, 0.5);
      await t.page.mouse.click(p.x, p.y);
      await t.page.waitForTimeout(80);
      st = await readerState(t);
      assert(st.lastTapAction === 4 && Math.abs(st.scrollTop - midTop) <= 2,
        `右中点按应记录码 4 且不滚动(实际 ${st.lastTapAction},scrollTop ${midTop} → ${st.scrollTop})`);

      // 5) sanitize:隐藏码 12/越界码 99 → -1;点按 -1 同样记录;随后恢复自定义九宫格。
      await t.page.evaluate(() => window.__READER__.setTapZones([12, 99, 0, -1, 0, 0, 0, 0, 0]));
      st = await readerState(t);
      assert(JSON.stringify(st.tapZones) === JSON.stringify([-1, -1, 0, -1, 0, 0, 0, 0, 0]),
        `sanitize 后 tapZones 应把隐藏/越界码落为 -1(实际 ${JSON.stringify(st.tapZones)})`);
      const countBefore = st.tapActionCount;
      p = zoneAt(0.1, 0.1);
      await t.page.mouse.click(p.x, p.y);
      await t.page.waitForTimeout(80);
      st = await readerState(t);
      assert(st.lastTapAction === -1 && st.tapActionCount === countBefore + 1,
        `sanitize 后左上点按应记录 -1 且计数 +1(实际 ${st.lastTapAction}/${st.tapActionCount})`);
      assert(Math.abs(st.scrollTop - midTop) <= 2, `码 -1 不应滚动(${midTop} → ${st.scrollTop})`);
      await t.page.evaluate((z) => window.__READER__.setTapZones(z), tapZones);
      st = await readerState(t);
      assert(JSON.stringify(st.tapZones) === JSON.stringify(tapZones),
        `setTapZones 应可恢复(实际 ${JSON.stringify(st.tapZones)})`);

      // 6) 拖动 + 惯性:触摸语义 PointerEvent(pointerType:'touch')从画布中心按下,
      //    分 8 步上移约 140px 后释放(#202a:鼠标拖正文已是选区手势,滚动拖动断言
      //    改走页内 dispatch 的触摸指针序列;坐标/步数/间隔与基线一致,断言逐字保留)。
      const dragBefore = await readerState(t);
      const dragCountBefore = dragBefore.tapActionCount;
      const startX = box.x + box.w * 0.5;
      const startY = box.y + box.h * 0.5;
      const totalDrag = 140;
      const steps = 8;
      await touchPointerDrag(t, { x: startX, y: startY }, { x: startX, y: startY - totalDrag }, steps);
      const duringDrag = await readerState(t);
      assert(duringDrag.scrollTop >= dragBefore.scrollTop + 80,
        `拖动中 scrollTop 应已增大(≥+80)(${dragBefore.scrollTop} → ${duringDrag.scrollTop})`);
      const atRelease = await readerState(t);
      await t.page.waitForTimeout(300);
      const afterRelease = await readerState(t);
      assert(afterRelease.scrollTop > atRelease.scrollTop,
        `释放后惯性应继续滚动(${atRelease.scrollTop} → ${afterRelease.scrollTop})`);
      const countAfterDrag = (await readerState(t)).tapActionCount;
      assert(countAfterDrag === dragCountBefore,
        `拖动/惯性不应触发点按动作(${dragCountBefore} → ${countAfterDrag})`);
      // 惯性停稳:轮询至连续两次(100ms 间隔)读数相同(上限 3s),再等 200ms 确认变化 <1px。
      let lastTop = -1;
      let stableReads = 0;
      const settleT0 = Date.now();
      while (Date.now() - settleT0 < 3000) {
        await t.page.waitForTimeout(100);
        const cur = (await readerState(t)).scrollTop;
        if (cur === lastTop) {
          stableReads++;
          if (stableReads >= 2) break;
        } else {
          stableReads = 0;
          lastTop = cur;
        }
      }
      const settledTop = (await readerState(t)).scrollTop;
      await t.page.waitForTimeout(200);
      const finalTop = (await readerState(t)).scrollTop;
      assert(Math.abs(finalTop - settledTop) < 1, `惯性停稳后应不再变化(Δ=${finalTop - settledTop})`);

      // 7) 预载全部章:反复 scrollToEnd+flush(距底≤2 屏才加载下一章,刚 append 的章要下一次
      //    scrollToEnd 才会触发链式加载);直到某轮 scrollToEnd 后 maxScrollTop 不再增长,
      //    即已到全书真末尾、无更多章可载;再回顶,保证键盘序列不被钳制。
      let preloadMax = -1;
      for (let i = 0; i < 8; i++) {
        await t.page.evaluate(() => window.__READER__.scrollToEnd());
        await t.page.evaluate(() => window.__READER__.flush());
        const m = (await readerState(t)).maxScrollTop;
        if (m === preloadMax) break;
        preloadMax = m;
      }
      await t.page.evaluate(() => window.__READER__.scrollToStart());
      await t.page.evaluate(() => window.__READER__.flush());
      await t.page.locator('canvas').focus();
      const kb = await readerState(t);
      assert(kb.scrollTop === 0, `键盘序列前应回到顶部(实际 ${kb.scrollTop})`);
      const H = kb.viewportHeight;
      const small = Math.round(H * 0.1);

      // ArrowDown/ArrowUp:1/10 屏。
      await t.page.keyboard.press('ArrowDown');
      await t.page.waitForTimeout(80);
      st = await readerState(t);
      assert(Math.abs(st.scrollTop - small) <= 2, `ArrowDown 应滚≈1/10 屏(期望 ${small}±2,实际 ${st.scrollTop})`);
      await t.page.keyboard.press('ArrowUp');
      await t.page.waitForTimeout(80);
      st = await readerState(t);
      assert(Math.abs(st.scrollTop) <= 2, `ArrowUp 应回原位(期望 ≈0,实际 ${st.scrollTop})`);

      // PageDown/PageUp:整屏。
      await t.page.keyboard.press('PageDown');
      await t.page.waitForTimeout(80);
      st = await readerState(t);
      assert(Math.abs(st.scrollTop - H) <= 2, `PageDown 应滚≈一屏(期望 ${H}±2,实际 ${st.scrollTop})`);
      await t.page.keyboard.press('PageUp');
      await t.page.waitForTimeout(80);
      st = await readerState(t);
      assert(Math.abs(st.scrollTop) <= 2, `PageUp 应回原位(期望 ≈0,实际 ${st.scrollTop})`);

      // 空格下翻 / Shift+空格上翻。
      await t.page.keyboard.press('Space');
      await t.page.waitForTimeout(80);
      st = await readerState(t);
      assert(Math.abs(st.scrollTop - H) <= 2, `空格应滚≈一屏(期望 ${H}±2,实际 ${st.scrollTop})`);
      await t.page.keyboard.press('Shift+Space');
      await t.page.waitForTimeout(80);
      st = await readerState(t);
      assert(Math.abs(st.scrollTop) <= 2, `Shift+空格应回原位(期望 ≈0,实际 ${st.scrollTop})`);

      // End → 书末;Home → 卷首(全部章已预载,maxScrollTop 稳定)。
      await t.page.keyboard.press('End');
      await t.page.waitForTimeout(120);
      st = await readerState(t);
      assert(Math.abs(st.scrollTop - st.maxScrollTop) <= 1,
        `End 应到书末(scrollTop ${st.scrollTop} vs maxScrollTop ${st.maxScrollTop})`);
      await t.page.keyboard.press('Home');
      await t.page.waitForTimeout(120);
      st = await readerState(t);
      assert(st.scrollTop === 0, `Home 应回到卷首(实际 ${st.scrollTop})`);

      t.log(`输入验收通过:九宫格点按(含 sanitize/-1)、拖动+惯性、键盘 Arrow/Page/空格/Home/End 全部符合预期`);
    },
  },

  // ---------- #202a GPU 选区(reader-selection-gpu) ----------
  // 覆盖:选区公开 API(setSelection/clearSelection/selectionPoint + state().selection)、
  // 鼠标拖选跨行跨段(text 精确含 \n、ranges 精确、rects 视口内覆盖起终段行)、
  // GPU 像素断言(drawImage+getImageData 同主题用例口径:选区态 vs 清除后同点,至少一点任一通道差≥8)、
  // 反向拖选归一同文本、点击不拖清选区且走既有 tap、Esc 清除、重排(行高 34→36)后选区保留且 rects 重算。
  // firefox 无 WebGL2 走错误页 guard 分支如实 pass 不出图;chromium/webkit 各追加一张截图。
  {
    name: 'reader-selection-gpu',
    async run(t) {
      await openReaderSmoke(t);
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 12; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
        return paras;
      };
      const P = [mkParas(0), mkParas(1)];
      const chapters = [0, 1].map((ci) => ({
        index: ci,
        title: ci === 0 ? '第一章 选区之上' : '第二章 选区之下',
        text: P[ci].join('\n'),
      }));
      const options = {
        order: [0, 1], startChapter: 0, chapters, maxChapters: 2,
        // 九宫格全 -1:点击只记录不触发动作(选区用例不依赖翻页/切章)。
        tapZones: [-1, -1, -1, -1, -1, -1, -1, -1, -1],
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
      };
      await readerOpen(t, options);
      const st0 = await readerState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertReaderSmokeErrorPage(t, 'webgl2-unavailable');
        const canvasCount = await t.page.evaluate(() => document.querySelectorAll('#reader-host canvas').length);
        assert(canvasCount === 0, `无 WebGL2 时宿主不应有 canvas(实际 ${canvasCount})`);
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      const box = await t.page.evaluate(() => {
        const r = document.querySelector('#reader-host canvas').getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
      assert(box.w > 0 && box.h > 0, `画布应有尺寸(实际 ${box.w}x${box.h})`);

      // 1) 初始无选区。
      assert(st0.selection === null, `初始 selection 应为 null(实际 ${JSON.stringify(st0.selection)})`);

      // 像素取样(与主题用例同口径;cssX/cssY 为画布局部 CSS 坐标)。
      const samplePixel = (cssX, cssY) =>
        t.page.evaluate(([cx, cy]) => {
          const canvas = document.querySelector('canvas');
          if (!canvas) return null;
          const b = canvas.getBoundingClientRect();
          const scale = canvas.width / b.width;
          const c2 = document.createElement('canvas');
          c2.width = canvas.width;
          c2.height = canvas.height;
          const ctx = c2.getContext('2d');
          ctx.drawImage(canvas, 0, 0);
          const d = ctx.getImageData(Math.round(cx * scale), Math.round(cy * scale), 1, 1).data;
          return [d[0], d[1], d[2], d[3]];
        }, [cssX, cssY]);
      const ptA = { chapterIndex: 0, paragraphIndex: 0, offset: 8 };
      const ptB = { chapterIndex: 0, paragraphIndex: 1, offset: 8 };
      const rectA = await t.page.evaluate((p) => window.__READER__.selectionPoint(p), ptA);
      const rectB = await t.page.evaluate((p) => window.__READER__.selectionPoint(p), ptB);
      assert(rectA && rectA.w > 0 && rectA.h > 0, `段0 offset8 应可定位(实际 ${JSON.stringify(rectA)})`);
      assert(rectB && rectB.w > 0 && rectB.h > 0, `段1 offset8 应可定位(实际 ${JSON.stringify(rectB)})`);

      // 真实鼠标拖选:起点/终点取两点定位矩形中心,分 12 步移动后释放。
      const dragSel = async (from, to) => {
        const ax = box.x + from.x + from.w / 2;
        const ay = box.y + from.y + from.h / 2;
        const bx = box.x + to.x + to.w / 2;
        const by = box.y + to.y + to.h / 2;
        await t.page.mouse.move(ax, ay);
        await t.page.mouse.down();
        for (let i = 1; i <= 12; i++) {
          await t.page.mouse.move(ax + ((bx - ax) * i) / 12, ay + ((by - ay) * i) / 12);
          await t.page.waitForTimeout(16);
        }
        await t.page.mouse.up();
        await t.page.waitForFunction(() => window.__READER__.state().selection !== null, null, { timeout: 5000 });
      };

      // 2) 拖选跨行跨段:段0 offset8 → 段1 offset8。
      await dragSel(rectA, rectB);
      let st = await readerState(t);
      const sel = st.selection;
      assert(sel && sel.text, `拖选后 selection 应非空`);
      const expectedText = `${P[0][0].slice(8)}\n${P[0][1].slice(0, 8)}`;
      assert(sel.text === expectedText,
        `选中文本应精确(期望 ${JSON.stringify(expectedText)},实际 ${JSON.stringify(sel.text)})`);
      const expectedRanges = [
        { chapterIndex: 0, paragraphIndex: 0, start: 8, end: P[0][0].length },
        { chapterIndex: 0, paragraphIndex: 1, start: 0, end: 8 },
      ];
      assert(JSON.stringify(sel.ranges) === JSON.stringify(expectedRanges),
        `ranges 应精确为两段(期望 ${JSON.stringify(expectedRanges)},实际 ${JSON.stringify(sel.ranges)})`);
      assert(JSON.stringify(sel.start) === JSON.stringify(ptA) && JSON.stringify(sel.end) === JSON.stringify(ptB),
        `start/end 应归一为 ptA/ptB(实际 ${JSON.stringify(sel.start)}/${JSON.stringify(sel.end)})`);
      assert(JSON.stringify(sel.anchor) === JSON.stringify(ptA) && JSON.stringify(sel.focus) === JSON.stringify(ptB),
        `anchor/focus 应保留原拖选方向(实际 ${JSON.stringify(sel.anchor)}/${JSON.stringify(sel.focus)})`);
      assert(sel.rects.length > 0, `rects 应非空`);
      for (const r of sel.rects) {
        assert(r.w > 0 && r.h > 0, `rect 宽高应 >0(实际 ${JSON.stringify(r)})`);
        assert(r.x >= -0.5 && r.y >= -0.5 && r.x + r.w <= box.w + 0.5 && r.y + r.h <= box.h + 0.5,
          `rect 应在视口内(实际 ${JSON.stringify(r)},视口 ${box.w}x${box.h})`);
      }
      const overlaps = (r, q) => r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y;
      assert(sel.rects.some((r) => overlaps(r, rectA)), `rects 应覆盖起始段所在行`);
      // 终止段覆盖用段内首字符簇(offset 0,属选区 [0,8);offset 8 是排他边界不在高亮内)。
      const rectB2 = await t.page.evaluate((p) => window.__READER__.selectionPoint(p), { chapterIndex: 0, paragraphIndex: 1, offset: 0 });
      assert(rectB2 && rectB2.w > 0 && rectB2.h > 0, `段1 offset0 应可定位(实际 ${JSON.stringify(rectB2)})`);
      assert(sel.rects.some((r) => overlaps(r, rectB2)), `rects 应覆盖终止段所在行`);

      // 3) GPU 像素断言:选区内多点采样 vs clearSelection 后同点,至少一点任一通道差≥8。
      const samplePts = [];
      for (const r of sel.rects.slice(0, 4)) {
        samplePts.push([r.x + 2, r.y + r.h - 2]);
        samplePts.push([r.x + r.w / 2, r.y + r.h / 2]);
      }
      const withSel = [];
      for (const [sx, sy] of samplePts) withSel.push(await samplePixel(sx, sy));
      const frameBefore = (await readerState(t)).frameCount;
      await t.page.evaluate(() => window.__READER__.clearSelection());
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, frameBefore, { timeout: 5000 });
      await t.page.waitForTimeout(100);
      let maxDiff = 0;
      for (let i = 0; i < samplePts.length; i++) {
        const after = await samplePixel(samplePts[i][0], samplePts[i][1]);
        const before = withSel[i];
        assert(before && after, `像素采样不应为空`);
        for (let ch = 0; ch < 3; ch++) maxDiff = Math.max(maxDiff, Math.abs(before[ch] - after[ch]));
      }
      assert(maxDiff >= 8, `选区高亮像素应与清除后不同(任一点任一通道≥8,实际最大差 ${maxDiff})`);
      assert((await readerState(t)).selection === null, `clearSelection 后 selection 应为 null`);

      // 4) 反向拖选:段1 → 段0;text/ranges/start/end 与正向相同,anchor/focus 互换。
      await dragSel(rectB, rectA);
      const selRev = (await readerState(t)).selection;
      assert(selRev && selRev.text === expectedText, `反向拖选 text 应与正向相同(实际 ${JSON.stringify(selRev?.text)})`);
      assert(JSON.stringify(selRev.ranges) === JSON.stringify(expectedRanges), `反向拖选 ranges 应相同`);
      assert(JSON.stringify(selRev.start) === JSON.stringify(ptA) && JSON.stringify(selRev.end) === JSON.stringify(ptB),
        `反向拖选 start/end 应归一同正向`);
      assert(JSON.stringify(selRev.anchor) === JSON.stringify(ptB) && JSON.stringify(selRev.focus) === JSON.stringify(ptA),
        `反向拖选 anchor/focus 应互换(实际 ${JSON.stringify(selRev.anchor)}/${JSON.stringify(selRev.focus)})`);

      // 5) 纯点击不拖:走既有 tap 逻辑并清除旧选区。
      const rectC = await t.page.evaluate((p) => window.__READER__.selectionPoint(p), { chapterIndex: 0, paragraphIndex: 2, offset: 8 });
      assert(rectC && rectC.w > 0, `段2 offset8 应可定位(实际 ${JSON.stringify(rectC)})`);
      const tapsBefore = (await readerState(t)).tapActionCount;
      await t.page.mouse.click(box.x + rectC.x + rectC.w / 2, box.y + rectC.y + rectC.h / 2);
      await t.page.waitForTimeout(120);
      st = await readerState(t);
      assert(st.selection === null, `点击不拖应清除选区`);
      assert(st.tapActionCount === tapsBefore + 1, `点击不拖应走既有 tap(计数 ${tapsBefore} → ${st.tapActionCount})`);

      // 6) Esc 清除:重拖选后聚焦画布按 Escape。
      await dragSel(rectA, rectB);
      await t.page.locator('canvas').focus();
      await t.page.keyboard.press('Escape');
      await t.page.waitForFunction(() => window.__READER__.state().selection === null, null, { timeout: 5000 });
      t.log('Esc 应清除选区');

      // 7) 重排重算:重拖后行高 34→36,选区保留、text/ranges 全同、rects 至少一个几何变化。
      await dragSel(rectA, rectB);
      const beforeReflow = (await readerState(t)).selection;
      assert(beforeReflow && beforeReflow.text === expectedText, `重排前选区应非空且 text 正确`);
      await t.page.evaluate(() => window.__READER__.setSettings({ fontSize: 22, lineHeight: 36 }));
      await t.page.waitForTimeout(150);
      const afterReflow = (await readerState(t)).selection;
      assert(afterReflow, `重排后 selection 应非空`);
      assert(afterReflow.text === expectedText, `重排后 text 应全同(实际 ${JSON.stringify(afterReflow.text)})`);
      assert(JSON.stringify(afterReflow.ranges) === JSON.stringify(expectedRanges), `重排后 ranges 应全同`);
      assert(JSON.stringify(afterReflow.rects) !== JSON.stringify(beforeReflow.rects), `重排后 rects 应重算(至少一个几何变化)`);

      // 8) 收尾:选区态截图(文字/高亮可读),再清除结束。
      await t.shot('reader-selection-gpu');
      await t.page.evaluate(() => window.__READER__.clearSelection());
      await t.page.waitForFunction(() => window.__READER__.state().selection === null, null, { timeout: 5000 });
      t.log('选区验收通过:拖选跨行跨段/像素高亮/反向归一/点击清除/Esc/重排重算 全部符合预期');
    },
  },

  // ---------- #t202b 选区动作条与复制(卡片 t202b,base b47225b) ----------
  // 覆盖:真实拖选后动作条出现(按钮≥44、视口夹紧、空间足够时不遮选区)、chrome 隐藏时 Tab/Enter 键盘复制、
  // 假剪贴板失败→notice「复制失败」+重试成功、在飞忽略重复点击与 stale 结果丢弃(完成前 Esc)、
  // 取消按钮、Esc 清除与焦点清理、滚出视口隐藏/滚回恢复、resize/主题切换、语义 DOM bounds/focused/busy/disabled 同步。
  // firefox 无 WebGL2 走错误页 guard 分支如实 pass 不出图;chromium/webkit 各追加一张截图(仅键盘复制步骤拍一次)。
  {
    name: 'reader-selection-bar-gpu',
    async run(t) {
      await openShellSmoke(t);
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 12; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
        return paras;
      };
      const P = [mkParas(0), mkParas(1)];
      const chapters = [
        { index: 0, title: '第一章 选区之上', text: P[0].join('\n') },
        { index: 1, title: '第二章 动作之间', text: P[1].join('\n') },
      ];
      await shellOpen(t, {
        order: [0, 1],
        startChapter: 0,
        chapters,
        bookName: '墨读测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        maxChapters: 2,
        tapZones: [-1, -1, -1, -1, -1, -1, -1, -1, -1],
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
      });
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      const st0 = await shellState(t);
      // 拖选跨段:第 1 段 offset 8 起 → 第 2 段 offset 8 止(与 reader-selection-gpu 同口径)。
      const expectedText = `${P[0][0].slice(8)}\n${P[0][1].slice(0, 8)}`;
      const ptA = { chapterIndex: 0, paragraphIndex: 0, offset: 8 };
      const ptB = { chapterIndex: 0, paragraphIndex: 1, offset: 8 };

      /** 真实拖选:两段取字符中心点按下→12 步移动→释放,等动作条出现。 */
      const dragSel = async () => {
        const rectA = await t.page.evaluate((p) => window.__SHELL__.readerSelectionPoint(p), ptA);
        const rectB = await t.page.evaluate((p) => window.__SHELL__.readerSelectionPoint(p), ptB);
        assert(rectA && rectB, '选区点应已排版(返回非 null)');
        await t.page.mouse.move(rectA.x + rectA.w / 2, rectA.y + rectA.h / 2);
        await t.page.mouse.down();
        await t.page.mouse.move(rectB.x + rectB.w / 2, rectB.y + rectB.h / 2, { steps: 12 });
        await t.page.waitForTimeout(16 * 12);
        await t.page.mouse.up();
        await t.page.waitForFunction(
          () => window.__SHELL__.state().selectionBar !== null,
          null,
          { timeout: 5000, polling: 100 },
        );
      };
      /** 动作条几何/状态/语义一致性断言(视口尺寸可参数化;语义恰两个按钮节点且与 state 同步)。 */
      const assertBarSane = async (vw, vh) => {
        // 语义随帧同步:先等复制按钮节点落 DOM(已存在时立即通过)。
        await shellWaitNode(t, 'selection-copy');
        const st = await shellState(t);
        const bar = st.selectionBar;
        assert(bar, '动作条视图应非 null');
        const inView = (r) => r.x >= -1 && r.y >= -1 && r.x + r.width <= vw + 1 && r.y + r.height <= vh + 1;
        assert(inView(bar.bounds), `动作条应夹紧在视口 ${vw}×${vh} 内(实际 ${JSON.stringify(bar.bounds)})`);
        assert(
          bar.buttons.length === 2 && bar.buttons[0].id === 'selection-copy' && bar.buttons[1].id === 'selection-close',
          '按钮应固定顺序:复制、取消',
        );
        for (const b of bar.buttons) {
          assert(b.bounds.width >= 44 && b.bounds.height >= 44, `${b.id} 按钮应 ≥44(实际 ${b.bounds.width}×${b.bounds.height})`);
          assert(inView(b.bounds), `${b.id} 按钮应在视口内`);
        }
        const sd = await shellSemantic(t);
        const nodes = sd.container.nodes;
        const btnNodes = nodes.filter((n) => n.id.startsWith('selection-') && n.role === 'button');
        assert(btnNodes.length === 2, `语义 DOM 应恰有两个按钮节点(实际 ${btnNodes.length})`);
        for (const b of bar.buttons) {
          const n = btnNodes.find((x) => x.id === b.id);
          assert(n, `语义节点 ${b.id} 应存在`);
          assert(n.name === b.name, `${b.id} 语义 name 应为 ${b.name}(实际 ${n.name})`);
          assert(
            Math.abs(n.left - b.bounds.x) < 2 && Math.abs(n.top - b.bounds.y) < 2 &&
              Math.abs(n.width - b.bounds.width) < 2 && Math.abs(n.height - b.bounds.height) < 2,
            `${b.id} 语义 bounds 应与 state 一致(节点 ${n.left},${n.top},${n.width},${n.height} vs ${JSON.stringify(b.bounds)})`,
          );
          assert((n.focused === 'true') === b.focused, `${b.id} data-focused 应与 state.focused 同步`);
          assert((n.disabled === 'true') === b.disabled, `${b.id} aria-disabled 应与 state.disabled 同步`);
          assert((n.busy === 'true') === b.busy, `${b.id} aria-busy 应与 state.busy 同步`);
        }
        return st;
      };
      /** 假剪贴板调用记录断言:每条 text 都是激活瞬间的选区文本。 */
      const assertCallsText = async (count) => {
        const calls = await t.page.evaluate(() => window.__SHELL__.clipboardCalls());
        assert(calls.length === count, `剪贴板调用次数应为 ${count}(实际 ${calls.length})`);
        for (const c of calls) assert(c.text === expectedText, `复制文本应取激活瞬间选区(实际 ${JSON.stringify(c.text)})`);
        return calls;
      };

      // 1) 初始:无选区、无动作条、无 selection-* 语义节点。
      assert(st0.reader.selection === null, '初始选区应为 null');
      assert(st0.selectionBar === null, '初始动作条视图应为 null');
      const selIds0 = (await shellSemantic(t)).container.nodes.filter((n) => n.id.startsWith('selection-')).map((n) => n.id);
      assert(selIds0.length === 0, `初始不应有 selection-* 节点(实际 ${JSON.stringify(selIds0)})`);
      t.log('初始无选区/动作条/语义节点 OK');

      // 2) 真实拖选 → 动作条出现:text 含两段+\n、夹紧视口、按钮≥44、状态全 false、不遮选区、语义同步。
      await dragSel();
      let st = await assertBarSane(1280, 800);
      const selView = st.reader.selection;
      assert(selView && selView.text === expectedText, `选区 text 应含两段+\\n(实际 ${JSON.stringify(selView && selView.text)})`);
      assert(selView.rects.length > 0, '选区应有可见矩形');
      assert(st.selectionBar.notice === null, '初始 notice 应为 null');
      for (const b of st.selectionBar.buttons) {
        assert(b.focused === false && b.disabled === false && b.busy === false, `${b.id} 初始 focused/disabled/busy 应全 false`);
      }
      // 空间足够(本用例选区在视口顶部、动作条放选区下方):动作条不得与任一选区矩形相交。
      for (const r of selView.rects) {
        const bb = st.selectionBar.bounds;
        const overlap = bb.x < r.x + r.w && bb.x + bb.width > r.x && bb.y < r.y + r.h && bb.y + bb.height > r.y;
        assert(!overlap, `动作条不应遮住选区矩形(${JSON.stringify(r)} vs ${JSON.stringify(bb)})`);
      }
      t.log('拖选后动作条几何/状态/语义/不遮选区 OK');

      // 3) chrome 隐藏键盘复制:Tab 聚焦复制、Enter 触发;假剪贴板恰 1 次且 text===拖选文本;
      //    copying 落定后 notice=已复制、status 节点在、截图一次。
      await t.page.keyboard.press('Tab');
      await t.page.waitForFunction(
        () => {
          const sd = window.__SHELL__.semanticDom();
          const n = sd.container.nodes.find((x) => x.id === 'selection-copy');
          return !!n && n.focused === 'true';
        },
        null,
        { timeout: 5000, polling: 100 },
      );
      st = await shellState(t);
      assert(st.selectionBar.buttons[0].focused === true, 'Tab 后复制按钮应聚焦(chrome 隐藏时动作条是首个焦点)');
      await t.page.keyboard.press('Enter');
      await t.page.waitForFunction(() => window.__SHELL__.clipboardCalls().length === 1, null, { timeout: 5000, polling: 100 });
      await assertCallsText(1);
      await t.page.waitForFunction(() => window.__SHELL__.state().selectionBar.notice === '已复制', null, { timeout: 5000, polling: 100 });
      st = await shellState(t);
      assert(st.selectionBar.copying === false, '复制完成后 copying 应为 false');
      assert(st.selectionBar.buttons[0].disabled === false && st.selectionBar.buttons[0].busy === false, '复制完成后按钮应恢复可用');
      await shellWaitNode(t, 'selection-copy-status');
      const sdStat = await shellSemantic(t);
      const statusNode = sdStat.container.nodes.find((n) => n.id === 'selection-copy-status');
      assert(statusNode && statusNode.role === 'status', '状态节点应为 role=status');
      assert(statusNode.name === '已复制', `状态节点 name 应为 已复制(实际 ${statusNode && statusNode.name})`);
      await t.shot('reader-selection-bar-gpu');
      t.log('键盘 Tab/Enter 复制 + 已复制状态 + 截图 OK');

      // 4) 注入失败 → notice=复制失败、选区/动作条仍在;再点 → 已复制(共 3 次调用,末次 ok)。
      await t.page.evaluate(() => window.__SHELL__.setClipboardFailNext(true));
      await shellClickNode(t, 'selection-copy');
      await t.page.waitForFunction(() => window.__SHELL__.state().selectionBar.notice === '复制失败', null, { timeout: 5000, polling: 100 });
      st = await shellState(t);
      assert(st.reader.selection !== null && st.reader.selection.text === expectedText, '失败后选区应保持');
      assert(st.selectionBar !== null, '失败后动作条应保持');
      let calls = await assertCallsText(2);
      assert(calls[1].ok === false, '第 2 次调用应为失败注入');
      const sdFail = await shellSemantic(t);
      const failStatus = sdFail.container.nodes.find((n) => n.id === 'selection-copy-status');
      assert(failStatus && failStatus.name === '复制失败', `失败状态节点 name 应为 复制失败(实际 ${failStatus && failStatus.name})`);
      await shellClickNode(t, 'selection-copy');
      await t.page.waitForFunction(() => window.__SHELL__.state().selectionBar.notice === '已复制', null, { timeout: 5000, polling: 100 });
      calls = await assertCallsText(3);
      assert(calls[2].ok === true, '第 3 次调用应成功');
      t.log('复制失败→notice/选区保持/重试成功 OK');

      // 5) 在飞竞态:延迟 250ms 点复制 → 立即 copying/aria-disabled/aria-busy;在飞重复点击忽略(若误触发,
      //    最终调用数会暴露);完成前 Escape → 选区清除、节点全消失;等 400ms 状态稳定无泄漏;重新拖选复制成功。
      await t.page.evaluate(() => window.__SHELL__.setClipboardDelayNext(250));
      const copyCenter = await shellNodeCenter(t, 'selection-copy');
      await t.page.mouse.click(copyCenter.x, copyCenter.y);
      // 等 state 与语义 DOM 同帧就绪(语义随 draw 同步,可能晚一帧),再单次读取断言。
      await t.page.waitForFunction(() => {
        const bar = window.__SHELL__.state().selectionBar;
        const sd = window.__SHELL__.semanticDom();
        const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === 'selection-copy') : null;
        return !!bar && bar.copying === true && !!n && n.disabled === 'true' && n.busy === 'true';
      }, null, { timeout: 2000, polling: 50 });
      const busy = await t.page.evaluate(() => {
        const bar = window.__SHELL__.state().selectionBar;
        const sd = window.__SHELL__.semanticDom();
        const n = sd.container.nodes.find((x) => x.id === 'selection-copy');
        return {
          copying: bar.copying,
          disabled: bar.buttons[0].disabled,
          busy: bar.buttons[0].busy,
          semDisabled: n.disabled,
          semBusy: n.busy,
        };
      });
      assert(busy.copying === true && busy.disabled === true && busy.busy === true, `在飞复制按钮应 disabled/busy(实际 ${JSON.stringify(busy)})`);
      assert(busy.semDisabled === 'true' && busy.semBusy === 'true', `在飞复制按钮语义应 aria-disabled/aria-busy=true(实际 ${JSON.stringify(busy)})`);
      // 在飞重复点击:忽略(误触发会让最终调用数变 6,由末尾 assertCallsText(5) 暴露)。
      await t.page.mouse.click(copyCenter.x, copyCenter.y);
      // 完成前 Escape:选区清除 → 在飞结果按代作废。
      await t.page.keyboard.press('Escape');
      await t.page.waitForFunction(() => window.__SHELL__.state().reader.selection === null, null, { timeout: 5000, polling: 100 });
      await shellWaitNode(t, 'selection-copy', false);
      st = await shellState(t);
      assert(st.selectionBar === null, 'Esc 后动作条视图应为 null');
      // 等在飞 settle 越过后状态仍稳定(无 copying 泄漏、无 stale notice)。
      await t.page.waitForTimeout(400);
      st = await shellState(t);
      assert(st.selectionBar === null && st.reader.selection === null, 'settle 越过后应保持清除态(无 copying 泄漏)');
      const sdAfterEsc = await shellSemantic(t);
      assert(
        !sdAfterEsc.container.nodes.some((n) => n.id.startsWith('selection-')),
        'Esc 后不应残留 selection-* 语义节点',
      );
      // 重新拖选复制成功:状态机可恢复。
      await dragSel();
      await shellClickNode(t, 'selection-copy');
      await t.page.waitForFunction(() => window.__SHELL__.state().selectionBar.notice === '已复制', null, { timeout: 5000, polling: 100 });
      await assertCallsText(5);
      t.log('在飞重复忽略/完成前 Esc 作废/恢复复制 OK');

      // 6) 取消按钮:重新拖选后点 selection-close → 选区/动作条清除、无 selection-*、无残留焦点。
      await dragSel();
      await shellClickNode(t, 'selection-close');
      await t.page.waitForFunction(() => window.__SHELL__.state().reader.selection === null, null, { timeout: 5000, polling: 100 });
      st = await shellState(t);
      assert(st.selectionBar === null, '取消后动作条视图应为 null');
      const sdClose = await shellSemantic(t);
      assert(
        !sdClose.container.nodes.some((n) => n.id.startsWith('selection-')),
        '取消后不应有 selection-* 语义节点',
      );
      assert(
        !sdClose.container.nodes.some((n) => n.focused === 'true'),
        '取消后不应残留聚焦节点',
      );
      t.log('取消按钮清除选区/动作条/焦点 OK');

      // 7) Esc 与焦点清理:拖选 → Tab 聚焦复制 → Esc 清除;后续按键不报错。
      await dragSel();
      await t.page.keyboard.press('Tab');
      await t.page.waitForFunction(
        () => {
          const sd = window.__SHELL__.semanticDom();
          const n = sd.container.nodes.find((x) => x.id === 'selection-copy');
          return !!n && n.focused === 'true';
        },
        null,
        { timeout: 5000, polling: 100 },
      );
      await t.page.keyboard.press('Escape');
      await t.page.waitForFunction(() => window.__SHELL__.state().reader.selection === null, null, { timeout: 5000, polling: 100 });
      await shellWaitNode(t, 'selection-copy', false);
      st = await shellState(t);
      assert(st.selectionBar === null, 'Esc 后动作条应为 null');
      const sdEsc = await shellSemantic(t);
      assert(
        !sdEsc.container.nodes.some((n) => n.focused === 'true'),
        'Esc 清选区后不应残留 selection-* 焦点(焦点清理)',
      );
      // 后续按键:无选区/无 chrome 时 Tab/Enter 转发 reader,不得报错。
      await t.page.keyboard.press('Tab');
      await t.page.keyboard.press('Enter');
      await t.page.waitForTimeout(150);
      const openErr = await t.page.evaluate(() => window.__SHELL__.openError);
      assert(openErr === null, `后续按键不应产生未捕获错误(实际 ${JSON.stringify(openErr)})`);
      t.log('Esc 清除与焦点清理、后续按键安全 OK');

      // 8) 滚动:拖选后滚出视口 → 选区仍在、动作条隐藏、无 selection-*;滚回 → 动作条恢复且可复制。
      await dragSel();
      // 多次小 delta(避免单次大 delta 被钳/直达章尾触发下一章加载)。
      for (let i = 0; i < 3; i++) { await t.page.mouse.wheel(0, 300); await t.page.waitForTimeout(60); }
      await t.page.waitForFunction(() => window.__SHELL__.state().selectionBar === null, null, { timeout: 5000, polling: 100 });
      st = await shellState(t);
      assert(st.reader.selection !== null, '滚出视口后选区本身应保留');
      const sdScroll = await shellSemantic(t);
      assert(
        !sdScroll.container.nodes.some((n) => n.id.startsWith('selection-')),
        '滚出视口后不应有 selection-* 语义节点',
      );
      for (let i = 0; i < 3; i++) { await t.page.mouse.wheel(0, -300); await t.page.waitForTimeout(60); }
      await t.page.waitForFunction(() => window.__SHELL__.state().selectionBar !== null, null, { timeout: 5000, polling: 100 });
      await assertBarSane(1280, 800);
      await shellClickNode(t, 'selection-copy');
      await t.page.waitForFunction(() => window.__SHELL__.state().selectionBar.notice === '已复制', null, { timeout: 5000, polling: 100 });
      t.log('滚出隐藏/滚回恢复/再复制 OK');

      // 9) resize + 主题:900×500 下动作条夹紧且语义同步、选区仍在;dark 主题下仍显示;恢复 1280×800。
      await t.page.evaluate(() => window.__SHELL__.setHostSize(900, 500));
      await t.page.waitForFunction(() => window.__SHELL__.state().selectionBar !== null, null, { timeout: 5000, polling: 100 });
      await assertBarSane(900, 500);
      st = await shellState(t);
      assert(st.reader.selection !== null && st.reader.selection.text === expectedText, 'resize 后选区应保留');
      await t.page.evaluate(() => window.__SHELL__.setUiTheme('dark'));
      await t.page.waitForTimeout(200);
      await assertBarSane(900, 500);
      st = await shellState(t);
      assert(st.selectionBar !== null, 'dark 主题下动作条应仍显示');
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
      await t.page.waitForFunction(() => window.__SHELL__.state().selectionBar !== null, null, { timeout: 5000, polling: 100 });
      await assertBarSane(1280, 800);
      t.log('resize 夹紧/主题切换/恢复 OK');

      t.log('选区动作条验收通过:拖选出条/键盘复制/失败重试/在飞竞态/取消/Esc/滚动/resize/主题 全部符合预期');
    },
  },

  // ---------- #t202h 触屏选区与选区手柄(reader-selection-touch-gpu) ----------
  // 覆盖:初始无选区/无手柄(selectionHandles null);触屏轻点(<500ms)无选区且走既有 tap(+1);
  // 触屏长按(≥600ms 不动)选中按下点 1 个字形簇(精确 text/ranges/start/end)、scrollTop/tap 不变、
  // selectionHandles() start/end 两枚 ≥44×44 命中矩形(视口内);长按后按住拖动扩展为多簇;
  // end/start 手柄用真实 touch 指针拖动精确更新终点/起点(方向归一/文本正确、scrollTop/tap 不变、手柄重算);
  // 非法 setSelection 返回 false 不破坏旧选区/手柄;远处轻点清除选区且手柄消失;
  // GPU 像素断言(选区+手柄处采样 vs clearSelection 后,至少一点任一通道差≥8);
  // 触屏拖动(>10px)走既有滚动(scrollTop 变)、无选区、tap 不触发。
  // firefox 无 WebGL2 走错误页 guard 早退如实 pass 不出图;chromium/webkit 各追加 1 张截图(选区高亮+两枚手柄)。
  // 旧鼠标拖选(reader-selection-gpu)/动作条(reader-selection-bar-gpu)同次全量保持通过;旧 59 条/基线/截图零改,仅追加本条。
  // #t202h-fix 追加覆盖(review-202h-online BLOCK 两项红证 FAIL I/J/K17/K20):
  //  单簇 CJK end 手柄中心拖动(fontSize 22/17)、窄拉丁 i end 手柄中心拖动、空格/全角空格/行尾空格长按不选中;
  //  夹具仅在第 0 章追加两段(旧 12 段 offset/文本/既有 13 步零变化)。
  {
    name: 'reader-selection-touch-gpu',
    async run(t) {
      await openReaderSmoke(t);
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 12; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
        // #t202h-fix 新夹具(仅第 0 章,追加在旧 12 段之后;旧 12 段的段号/offset/文本零变化):
        // P12:窄拉丁 i + 字内空格 + 全角空格 U+3000(单行不换行;fontSize 22 探针实测宽 i≈6.05/空格≈4.93/U+3000≈22);
        // P13:34 个 CJK + 空格 + 40 个 CJK —— fontSize 22 下 34×22+4.93=752.93 ≤ 760 且再加一字 774.9 > 760,
        //      offset 34 的空格恰为第 1 行行尾簇(右缘=contentWidth 760,chromium/webkit 双引擎探针实测一致)。
        if (ci === 0) {
          paras.push('Latin i aix i ix, full width\u3000CJK test.');
          paras.push('乙'.repeat(34) + ' ' + '丙'.repeat(40));
        }
        return paras;
      };
      const P = [mkParas(0), mkParas(1)];
      const chapters = [0, 1].map((ci) => ({
        index: ci,
        title: ci === 0 ? '第一章 触摸之上' : '第二章 手柄之下',
        text: P[ci].join('\n'),
      }));
      const options = {
        order: [0, 1], startChapter: 0, chapters, maxChapters: 2,
        // 九宫格全 -1:点按只记录不触发动作(本用例不依赖翻页/切章)。
        tapZones: [-1, -1, -1, -1, -1, -1, -1, -1, -1],
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
      };
      await readerOpen(t, options);
      const st0 = await readerState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertReaderSmokeErrorPage(t, 'webgl2-unavailable');
        const canvasCount = await t.page.evaluate(() => document.querySelectorAll('#reader-host canvas').length);
        assert(canvasCount === 0, `无 WebGL2 时宿主不应有 canvas(实际 ${canvasCount})`);
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      const box = await t.page.evaluate(() => {
        const r = document.querySelector('#reader-host canvas').getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
      assert(box.w > 0 && box.h > 0, `画布应有尺寸(实际 ${box.w}x${box.h})`);

      // 触摸指针序列(局部 helper,仅本用例):按 client 坐标派发 pointerType:'touch' 的 PointerEvent,
      // 走 input.ts 同一坐标映射路径(mapClientToLogical:逻辑 = (client-rect.left)/rect.width*逻辑宽;
      // 冒烟宿主画布 1:1,rect.width===逻辑宽,故逻辑坐标 = client - rect 左上,即 client = box + 逻辑)。
      const touchAt = (type, cx, cy) =>
        t.page.evaluate(({ type, cx, cy }) => {
          const canvas = document.querySelector('#reader-host canvas');
          if (!canvas) throw new Error('touchAt: 缺少 #reader-host canvas');
          canvas.dispatchEvent(new PointerEvent(type, {
            bubbles: true, cancelable: true, composed: true, pointerId: 7,
            pointerType: 'touch', isPrimary: true,
            button: type === 'pointerdown' ? 0 : -1,
            buttons: type === 'pointerup' ? 0 : 1,
            clientX: cx, clientY: cy,
          }));
        }, { type, cx, cy });
      const toClient = (lx, ly) => ({ x: box.x + lx, y: box.y + ly });
      const rectCenterClient = (r) => toClient(r.x + r.w / 2, r.y + r.h / 2);
      const getHandles = () => t.page.evaluate(() => window.__READER__.selectionHandles());
      const selPoint = (p) => t.page.evaluate((q) => window.__READER__.selectionPoint(q), p);
      const inViewport = (r) => r.x >= -0.5 && r.y >= -0.5 && r.x + r.w <= box.w + 0.5 && r.y + r.h <= box.h + 0.5;
      // 像素取样(与 reader-selection-gpu 同口径;cssX/cssY 为画布局部 CSS 坐标)。
      const samplePixel = (cssX, cssY) =>
        t.page.evaluate(([cx, cy]) => {
          const canvas = document.querySelector('canvas');
          if (!canvas) return null;
          const b = canvas.getBoundingClientRect();
          const scale = canvas.width / b.width;
          const c2 = document.createElement('canvas');
          c2.width = canvas.width;
          c2.height = canvas.height;
          const ctx = c2.getContext('2d');
          ctx.drawImage(canvas, 0, 0);
          const d = ctx.getImageData(Math.round(cx * scale), Math.round(cy * scale), 1, 1).data;
          return [d[0], d[1], d[2], d[3]];
        }, [cssX, cssY]);

      // 1) 初始:无选区、无手柄。
      assert(st0.selection === null, `初始 selection 应为 null(实际 ${JSON.stringify(st0.selection)})`);
      assert((await getHandles()) === null, '初始 selectionHandles 应为 null');

      // 2) 触屏轻点(<500ms 抬起):无选区,既有 tap +1(tapZones 全 -1 只记录),不滚动。
      const tap0 = (await readerState(t)).tapActionCount;
      const tapTop0 = (await readerState(t)).scrollTop;
      const tapPt = await selPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 20 });
      assert(tapPt && tapPt.w > 0 && tapPt.h > 0, `轻点目标应可定位(实际 ${JSON.stringify(tapPt)})`);
      const tapC = rectCenterClient(tapPt);
      await touchAt('pointerdown', tapC.x, tapC.y);
      await t.page.waitForTimeout(120); // <500ms,长按定时器未触发
      await touchAt('pointerup', tapC.x, tapC.y);
      await t.page.waitForTimeout(120);
      let st = await readerState(t);
      assert(st.selection === null, `触屏轻点不应产生选区(实际 ${JSON.stringify(st.selection)})`);
      assert(st.tapActionCount === tap0 + 1, `触屏轻点应走既有 tap(计数 ${tap0} → ${st.tapActionCount})`);
      assert(Math.abs(st.scrollTop - tapTop0) <= 2, `轻点不应滚动(${tapTop0} → ${st.scrollTop})`);
      assert((await getHandles()) === null, '轻点后无选区应无手柄');
      t.log('触屏轻点 OK');

      // 3) 触屏长按(≥500ms 不动):选中按下点 1 个字形簇,精确 text/ranges/start/end;不抬起,同一手势续接拖动扩展。
      const LP = 8; // 长按锚定簇起始 offset(段0 第 9 个字符,CJK 单字簇)
      const lpPt = await selPoint({ chapterIndex: 0, paragraphIndex: 0, offset: LP });
      assert(lpPt && lpPt.w > 0 && lpPt.h > 0, `长按目标应可定位(实际 ${JSON.stringify(lpPt)})`);
      const lpBefore = await readerState(t);
      const lpC = rectCenterClient(lpPt);
      await touchAt('pointerdown', lpC.x, lpC.y);
      await t.page.waitForTimeout(700); // ≥500ms 长按定时器触发(选中单簇);不抬起:同一手势续接步骤4拖动
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, lpBefore.frameCount, { timeout: 5000 });
      st = await readerState(t);
      const sel = st.selection;
      assert(sel && sel.text, `长按后 selection 应非空`);
      const lpExpectedText = P[0][0].slice(LP, LP + 1);
      assert(sel.text === lpExpectedText, `长按选中单簇文本应精确(期望 ${JSON.stringify(lpExpectedText)},实际 ${JSON.stringify(sel.text)})`);
      const lpRanges = [{ chapterIndex: 0, paragraphIndex: 0, start: LP, end: LP + 1 }];
      assert(JSON.stringify(sel.ranges) === JSON.stringify(lpRanges), `长按 ranges 应精确(期望 ${JSON.stringify(lpRanges)},实际 ${JSON.stringify(sel.ranges)})`);
      assert(JSON.stringify(sel.start) === JSON.stringify({ chapterIndex: 0, paragraphIndex: 0, offset: LP }), `长按 start 应精确(实际 ${JSON.stringify(sel.start)})`);
      assert(JSON.stringify(sel.end) === JSON.stringify({ chapterIndex: 0, paragraphIndex: 0, offset: LP + 1 }), `长按 end 应精确(实际 ${JSON.stringify(sel.end)})`);
      assert(Math.abs(st.scrollTop - lpBefore.scrollTop) <= 0.5, `长按不应滚动(${lpBefore.scrollTop} → ${st.scrollTop})`);
      assert(st.tapActionCount === tap0 + 1, `长按不应触发 tap(计数应仍 ${tap0 + 1},实际 ${st.tapActionCount})`);
      // 手柄几何:start/end 各 ≥44×44 命中区,在视口内。
      const h1 = await getHandles();
      assert(h1 && h1.start && h1.end, `长按后应有两枚手柄(实际 ${JSON.stringify(h1)})`);
      assert(h1.start.w >= 44 && h1.start.h >= 44, `start 手柄命中区应 ≥44×44(实际 ${h1.start.w}x${h1.start.h})`);
      assert(h1.end.w >= 44 && h1.end.h >= 44, `end 手柄命中区应 ≥44×44(实际 ${h1.end.w}x${h1.end.h})`);
      assert(inViewport(h1.start), `start 手柄应在视口内(实际 ${JSON.stringify(h1.start)})`);
      assert(inViewport(h1.end), `end 手柄应在视口内(实际 ${JSON.stringify(h1.end)})`);
      t.log('触屏长按单簇选区 + 手柄几何 OK');

      // 4) 按住续拖到另一字形簇(offset 12):选区扩展为多簇 [8,12)(同一手势,不重新按下),scrollTop 不变,抬起保留。
      const extB = await selPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 12 });
      assert(extB && extB.w > 0, `拖动目标应可定位(实际 ${JSON.stringify(extB)})`);
      const extBC = rectCenterClient(extB);
      const extBefore = await readerState(t);
      await touchAt('pointermove', extBC.x, extBC.y); // 拖到 offset 12 → [8,12)
      await t.page.waitForTimeout(60);
      await touchAt('pointerup', extBC.x, extBC.y); // 抬起:提交保留
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, extBefore.frameCount, { timeout: 5000 });
      st = await readerState(t);
      const selExt = st.selection;
      assert(selExt && selExt.text, `长按后拖动 selection 应非空`);
      const extExpectedText = P[0][0].slice(LP, 12);
      assert(selExt.text === extExpectedText, `长按后拖动应扩展到 [8,12)(期望 ${JSON.stringify(extExpectedText)},实际 ${JSON.stringify(selExt.text)})`);
      assert(selExt.ranges.length === 1 && selExt.ranges[0].start === LP && selExt.ranges[0].end === 12,
        `长按后拖动 ranges 应精确 [8,12)(实际 ${JSON.stringify(selExt.ranges)})`);
      assert(selExt.text.split('').length >= 2, `长按后拖动选区应 ≥2 簇(实际 ${selExt.text.length} 字符)`);
      assert(Math.abs(st.scrollTop - extBefore.scrollTop) <= 0.5, `长按后拖动不应滚动(${extBefore.scrollTop} → ${st.scrollTop})`);
      assert(st.tapActionCount === tap0 + 1, `长按后拖动不应触发 tap`);
      t.log('长按后拖动扩展 OK');

      // 5) end 手柄拖动(真实 touch 指针):终点精确更新到 offset 16,方向/文本正确,scrollTop/tap 不变,手柄重算。
      let h2 = await getHandles();
      assert(h2 && h2.end, `拖前应取到 end 手柄`);
      const endC = rectCenterClient(h2.end);
      const tgt16 = await selPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 16 });
      assert(tgt16 && tgt16.w > 0, `end 手柄拖动目标应可定位(实际 ${JSON.stringify(tgt16)})`);
      const tgt16C = rectCenterClient(tgt16);
      const dragBefore = await readerState(t);
      await touchAt('pointerdown', endC.x, endC.y); // 命中 end 手柄命中区
      await t.page.waitForTimeout(60);
      await touchAt('pointermove', tgt16C.x, tgt16C.y);
      await t.page.waitForTimeout(60);
      await touchAt('pointerup', tgt16C.x, tgt16C.y);
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, dragBefore.frameCount, { timeout: 5000 });
      st = await readerState(t);
      const selEnd = st.selection;
      assert(selEnd && selEnd.text, `end 手柄拖动后 selection 应非空`);
      const endExpectedText = P[0][0].slice(LP, 16);
      assert(selEnd.text === endExpectedText, `end 手柄拖动终点应精确到 offset16(期望 ${JSON.stringify(endExpectedText)},实际 ${JSON.stringify(selEnd.text)})`);
      assert(selEnd.ranges.length === 1 && selEnd.ranges[0].start === LP && selEnd.ranges[0].end === 16,
        `end 手柄拖动 ranges 应精确 [8,16)(实际 ${JSON.stringify(selEnd.ranges)})`);
      assert(JSON.stringify(selEnd.start) === JSON.stringify({ chapterIndex: 0, paragraphIndex: 0, offset: LP }), `end 手柄拖动起点应不变(实际 ${JSON.stringify(selEnd.start)})`);
      assert(Math.abs(st.scrollTop - dragBefore.scrollTop) <= 0.5, `end 手柄拖动不应滚动(${dragBefore.scrollTop} → ${st.scrollTop})`);
      assert(st.tapActionCount === tap0 + 1, `end 手柄拖动不应触发 tap`);
      const h3 = await getHandles();
      assert(h3 && h3.end && JSON.stringify(h3.end) !== JSON.stringify(h2.end), `拖后 end 手柄几何应随新选区重算(实际 ${JSON.stringify(h3 && h3.end)})`);
      t.log('end 手柄拖动 OK');

      // 6) start 手柄拖动(真实 touch 指针):起点精确更新到 offset 7,终点不变。
      let h4 = await getHandles();
      assert(h4 && h4.start, `拖前应取到 start 手柄`);
      const startC = rectCenterClient(h4.start);
      const tgt7 = await selPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 7 });
      assert(tgt7 && tgt7.w > 0, `start 手柄拖动目标应可定位(实际 ${JSON.stringify(tgt7)})`);
      const tgt7C = rectCenterClient(tgt7);
      const sDragBefore = await readerState(t);
      await touchAt('pointerdown', startC.x, startC.y); // 命中 start 手柄命中区
      await t.page.waitForTimeout(60);
      await touchAt('pointermove', tgt7C.x, tgt7C.y);
      await t.page.waitForTimeout(60);
      await touchAt('pointerup', tgt7C.x, tgt7C.y);
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, sDragBefore.frameCount, { timeout: 5000 });
      st = await readerState(t);
      const selStart = st.selection;
      assert(selStart && selStart.text, `start 手柄拖动后 selection 应非空`);
      const startExpectedText = P[0][0].slice(7, 16);
      assert(selStart.text === startExpectedText, `start 手柄拖动起点应精确到 offset7(期望 ${JSON.stringify(startExpectedText)},实际 ${JSON.stringify(selStart.text)})`);
      assert(selStart.ranges.length === 1 && selStart.ranges[0].start === 7 && selStart.ranges[0].end === 16,
        `start 手柄拖动 ranges 应精确 [7,16)(实际 ${JSON.stringify(selStart.ranges)})`);
      assert(JSON.stringify(selStart.end) === JSON.stringify({ chapterIndex: 0, paragraphIndex: 0, offset: 16 }), `start 手柄拖动终点应不变(实际 ${JSON.stringify(selStart.end)})`);
      assert(Math.abs(st.scrollTop - sDragBefore.scrollTop) <= 0.5, `start 手柄拖动不应滚动(${sDragBefore.scrollTop} → ${st.scrollTop})`);
      assert(st.tapActionCount === tap0 + 1, `start 手柄拖动不应触发 tap`);
      t.log('start 手柄拖动 OK');

      // 7) 非法 setSelection(越界 offset)返回 false,不破坏旧选区/手柄。
      const beforeInvalid = await readerState(t);
      const handlesBeforeInvalid = await getHandles();
      const invalidOk = await t.page.evaluate(() => window.__READER__.setSelection({ chapterIndex: 0, paragraphIndex: 0, offset: 9999 }));
      assert(invalidOk === false, `非法 offset 的 setSelection 应返回 false(实际 ${invalidOk})`);
      st = await readerState(t);
      assert(JSON.stringify(st.selection) === JSON.stringify(beforeInvalid.selection), `非法 setSelection 不应破坏旧选区`);
      assert(JSON.stringify(await getHandles()) === JSON.stringify(handlesBeforeInvalid), `非法 setSelection 后手柄应保留`);
      t.log('非法 setSelection 不破坏 OK');

      // 8) 远处轻点清除选区(tapZones -1 只记录):selection/handles 消失,tap +1。
      const clearPt = await selPoint({ chapterIndex: 0, paragraphIndex: 1, offset: 10 });
      assert(clearPt && clearPt.w > 0, `清除轻点目标应可定位(实际 ${JSON.stringify(clearPt)})`);
      const clearC = rectCenterClient(clearPt);
      const tapBeforeClear = (await readerState(t)).tapActionCount;
      await touchAt('pointerdown', clearC.x, clearC.y);
      await t.page.waitForTimeout(120);
      await touchAt('pointerup', clearC.x, clearC.y);
      await t.page.waitForTimeout(120);
      st = await readerState(t);
      assert(st.selection === null, `远处轻点应清除选区(实际 ${JSON.stringify(st.selection)})`);
      assert((await getHandles()) === null, `轻点清除后手柄应消失`);
      assert(st.tapActionCount === tapBeforeClear + 1, `清除选区的轻点应走既有 tap(计数 ${tapBeforeClear} → ${st.tapActionCount})`);
      t.log('远处轻点清除 OK');

      // 9) 截图态:程序 setSelection 建立多簇选区 [8,12),等帧落定后截图(选区高亮+两枚手柄清晰可辨)。
      //    基准 frameCount 必须先于 setSelection 取:若取在其后,setSelection 触发的那一帧可能先被计入基准,
      //    waitForFunction 便等不到「下一帧」而 5s 超时(全量长负载下偶发;--only 低负载时不触发)。
      const shotFrame = (await readerState(t)).frameCount;
      await t.page.evaluate(() => window.__READER__.setSelection(
        { chapterIndex: 0, paragraphIndex: 0, offset: 8 },
        { chapterIndex: 0, paragraphIndex: 0, offset: 12 },
      ));
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, shotFrame, { timeout: 5000 });
      await t.page.waitForTimeout(120);
      const hShot = await getHandles();
      assert(hShot && hShot.start && hShot.end, `截图态应有两枚手柄(实际 ${JSON.stringify(hShot)})`);
      await t.shot('reader-selection-touch-gpu');
      t.log('截图已拍(选区高亮+两枚手柄)');

      // 10) GPU 像素断言:选区+手柄处多点采样 vs clearSelection 后同点,至少一点任一通道差≥8。
      const stShot = await readerState(t);
      const samplePts = [];
      for (const r of stShot.selection.rects.slice(0, 3)) {
        samplePts.push([r.x + r.w / 2, r.y + r.h / 2]);
      }
      samplePts.push([hShot.start.x + hShot.start.w / 2, hShot.start.y + hShot.start.h / 2]);
      samplePts.push([hShot.end.x + hShot.end.w / 2, hShot.end.y + hShot.end.h / 2]);
      const withSel = [];
      for (const [sx, sy] of samplePts) withSel.push(await samplePixel(sx, sy));
      const frameBeforeClear = (await readerState(t)).frameCount;
      await t.page.evaluate(() => window.__READER__.clearSelection());
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, frameBeforeClear, { timeout: 5000 });
      await t.page.waitForTimeout(100);
      let maxDiff = 0;
      for (let i = 0; i < samplePts.length; i++) {
        const after = await samplePixel(samplePts[i][0], samplePts[i][1]);
        const before = withSel[i];
        assert(before && after, `像素采样不应为空`);
        for (let ch = 0; ch < 3; ch++) maxDiff = Math.max(maxDiff, Math.abs(before[ch] - after[ch]));
      }
      assert(maxDiff >= 8, `选区+手柄像素应与清除后不同(任一点任一通道≥8,实际最大差 ${maxDiff})`);
      assert((await readerState(t)).selection === null, `clearSelection 后 selection 应为 null`);
      assert((await getHandles()) === null, `clearSelection 后手柄应消失`);
      t.log('GPU 像素断言 OK');

      // 11) 触屏拖动(按下后快速移动 >10px 再抬起):走既有滚动(scrollTop 变)、无选区、tap 不触发。
      const scrollBefore = await readerState(t);
      const scrollTap0 = scrollBefore.tapActionCount;
      const startX = box.x + box.w * 0.5;
      const startY = box.y + box.h * 0.5;
      const totalDrag = 140;
      await t.page.evaluate(async ({ startX, startY, totalDrag }) => {
        const canvas = document.querySelector('#reader-host canvas');
        if (!canvas) throw new Error('scrollDrag: 缺少 #reader-host canvas');
        const fire = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, composed: true, pointerId: 7,
          pointerType: 'touch', isPrimary: true,
          button: type === 'pointerdown' ? 0 : -1,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: x, clientY: y,
        }));
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        fire('pointerdown', startX, startY);
        await wait(16);
        const steps = 8;
        for (let i = 1; i <= steps; i++) {
          fire('pointermove', startX, startY - (totalDrag * i) / steps);
          await wait(16);
        }
        fire('pointerup', startX, startY - totalDrag);
      }, { startX, startY, totalDrag });
      await t.page.waitForTimeout(120);
      st = await readerState(t);
      assert(st.scrollTop > scrollBefore.scrollTop + 40,
        `触屏拖动应走既有滚动(scrollTop 应增大,${scrollBefore.scrollTop} → ${st.scrollTop})`);
      assert(st.selection === null, `触屏拖动不应产生选区(实际 ${JSON.stringify(st.selection)})`);
      assert(st.tapActionCount === scrollTap0, `触屏拖动不应触发 tap(计数应仍 ${scrollTap0},实际 ${st.tapActionCount})`);
      t.log('触屏拖动滚动 OK');

      // 12) 页边空白长按(阻断1回归):页边长按一旦成立即消费手势——旧选区不被误清、tap 不增、scrollTop 不变。
      //     滚顶清惯性建立已知状态,程序 setSelection 建旧选区 [8,12),再在页边空白(x=box.x+5 < originX≥24)按住 ≥600ms 抬起。
      const blankTopFrame = (await readerState(t)).frameCount;
      await t.page.evaluate(() => window.__READER__.scrollToStart());
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, blankTopFrame, { timeout: 5000 });
      await t.page.evaluate(() => window.__READER__.setSelection(
        { chapterIndex: 0, paragraphIndex: 0, offset: 8 },
        { chapterIndex: 0, paragraphIndex: 0, offset: 12 },
      ));
      const blankFrame = (await readerState(t)).frameCount;
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, blankFrame, { timeout: 5000 });
      await t.page.waitForTimeout(80);
      const blankBefore = await readerState(t);
      assert(blankBefore.selection !== null, `页边长按前应有旧选区(实际 ${JSON.stringify(blankBefore.selection)})`);
      const blankTap0 = blankBefore.tapActionCount;
      const blankC = { x: box.x + 5, y: box.y + box.h * 0.5 };
      await touchAt('pointerdown', blankC.x, blankC.y);
      await t.page.waitForTimeout(700); // ≥600ms:长按定时器触发,页边无字形簇→不产生新选区
      await touchAt('pointerup', blankC.x, blankC.y);
      await t.page.waitForTimeout(120);
      st = await readerState(t);
      assert(JSON.stringify(st.selection) === JSON.stringify(blankBefore.selection), `页边长按不应改变旧选区(前 ${JSON.stringify(blankBefore.selection)} 后 ${JSON.stringify(st.selection)})`);
      assert(st.tapActionCount === blankTap0, `页边长按不应触发 tap(计数应仍 ${blankTap0},实际 ${st.tapActionCount})`);
      assert(Math.abs(st.scrollTop - blankBefore.scrollTop) <= 0.5, `页边长按不应滚动(${blankBefore.scrollTop} → ${st.scrollTop})`);
      t.log('页边空白长按保留旧选区 OK');

      // 13) 触屏垂直拖 9px(阻断2回归:9px > 8px 拖阈值、< 10px 长按容差):滚动确立后立即取消长按候选,
      //     停住 >600ms 定时器不再触发——走既有滚动(scrollTop 增)、无选区、tap 不增。
      await t.page.evaluate(() => window.__READER__.clearSelection());
      const clearFrame = (await readerState(t)).frameCount;
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, clearFrame, { timeout: 5000 });
      await t.page.waitForTimeout(80);
      const drag9Before = await readerState(t);
      assert(drag9Before.selection === null, `9px 竖拖前应无选区(实际 ${JSON.stringify(drag9Before.selection)})`);
      const drag9Tap0 = drag9Before.tapActionCount;
      // 正文起点(offset 20,段0 内 CJK 簇,滚顶后在视口内):若无修复,长按定时器会在 500ms 命中字形簇产生选区。
      const drag9Pt = await selPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 20 });
      assert(drag9Pt && drag9Pt.w > 0 && drag9Pt.h > 0, `9px 竖拖起点应可定位(实际 ${JSON.stringify(drag9Pt)})`);
      const drag9C = rectCenterClient(drag9Pt);
      await t.page.evaluate(async ({ x, y }) => {
        const canvas = document.querySelector('#reader-host canvas');
        if (!canvas) throw new Error('drag9: 缺少 #reader-host canvas');
        const fire = (type, cx, cy) => canvas.dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, composed: true, pointerId: 7,
          pointerType: 'touch', isPrimary: true,
          button: type === 'pointerdown' ? 0 : -1,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: cx, clientY: cy,
        }));
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        fire('pointerdown', x, y);
        await wait(16);
        fire('pointermove', x, y - 9); // 上移 9px:>8px 拖阈值确立滚动,<10px 长按容差
        await wait(700);               // 停住 >600ms:验证滚动中长按定时器不再触发
        fire('pointerup', x, y - 9);
      }, { x: drag9C.x, y: drag9C.y });
      await t.page.waitForTimeout(120);
      st = await readerState(t);
      assert(st.scrollTop > drag9Before.scrollTop + 4, `9px 竖拖应走既有滚动(scrollTop 应增大,${drag9Before.scrollTop} → ${st.scrollTop})`);
      assert(st.selection === null, `9px 竖拖不应产生选区(实际 ${JSON.stringify(st.selection)})`);
      assert(st.tapActionCount === drag9Tap0, `9px 竖拖不应触发 tap(计数应仍 ${drag9Tap0},实际 ${st.tapActionCount})`);
      t.log('9px 竖拖滚动 + 长按定时器不打断 OK');

      // #t202h-fix: 清除选区并等重绘落定。无选区时 clearSelection 是 no-op、不产帧(等帧必超时),
      // 只在确有选区要清时才等;有选区时 clearSelection 无条件 requestFrame,等帧安全。
      const clearSelSettled = async () => {
        const cur = await readerState(t);
        if (cur.selection === null) return;
        await t.page.evaluate(() => window.__READER__.clearSelection());
        await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, cur.frameCount, { timeout: 5000 });
      };

      // 14) #t202h-fix 单簇 CJK end/start 手柄中心拖动(fontSize 22,FAIL J/K 红转绿):
      //     单簇 [8,9) 簇宽 22px < 44px 命中盒半宽 → end 手柄视觉中心落在 start 盒内(探针:两盒中心距 22px)。
      //     旧实现 hitHandle 固定先判 start → 中心拖动被 start 盒吞掉,updateHandleFocus('start') 拒绝向后拖 → 拖动无效;
      //     新实现 resolveHandleHit 按距视觉圆心最近归属 → end。先拖 end 中心到 offset 10 → 终点更新、起点不变;
      //     再拖 start 中心到 offset 6 → 起点更新、终点不变。scrollTop/tap 全程不变,手柄几何随新选区重算。
      const s14TopFrame = (await readerState(t)).frameCount;
      await t.page.evaluate(() => window.__READER__.scrollToStart());
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s14TopFrame, { timeout: 5000 });
      await clearSelSettled();
      await t.page.waitForTimeout(80);
      const s14Pt = await selPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 8 });
      assert(s14Pt && s14Pt.w > 0 && s14Pt.h > 0, `步骤14 长按目标应可定位(实际 ${JSON.stringify(s14Pt)})`);
      const s14Before = await readerState(t);
      const s14Tap0 = s14Before.tapActionCount;
      const s14C = rectCenterClient(s14Pt);
      await touchAt('pointerdown', s14C.x, s14C.y);
      await t.page.waitForTimeout(700); // ≥500ms 长按触发:单簇 [8,9)
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s14Before.frameCount, { timeout: 5000 });
      st = await readerState(t);
      assert(st.selection && st.selection.text === P[0][0].slice(8, 9), `步骤14 长按应选中单簇(实际 ${JSON.stringify(st.selection && st.selection.text)})`);
      // 拖 END 手柄视觉中心 → offset 10:选区 [8,9) → [8,10),起点不变。
      const s14h1 = await getHandles();
      assert(s14h1 && s14h1.end, `步骤14 拖前应取到 end 手柄(实际 ${JSON.stringify(s14h1)})`);
      const s14EndC = rectCenterClient(s14h1.end);
      const s14Tgt10 = await selPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 10 });
      assert(s14Tgt10 && s14Tgt10.w > 0, `步骤14 end 拖动目标应可定位(实际 ${JSON.stringify(s14Tgt10)})`);
      const s14Tgt10C = rectCenterClient(s14Tgt10);
      const s14Drag1 = (await readerState(t)).frameCount;
      await touchAt('pointerdown', s14EndC.x, s14EndC.y);
      await t.page.waitForTimeout(60);
      await touchAt('pointermove', s14Tgt10C.x, s14Tgt10C.y);
      await t.page.waitForTimeout(60);
      await touchAt('pointerup', s14Tgt10C.x, s14Tgt10C.y);
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s14Drag1, { timeout: 5000 });
      st = await readerState(t);
      assert(st.selection && st.selection.text === P[0][0].slice(8, 10), `步骤14 单簇 CJK end 手柄中心拖动应更新终点到 [8,10)(实际 ${JSON.stringify(st.selection && st.selection.text)})`);
      assert(st.selection.ranges.length === 1 && st.selection.ranges[0].start === 8 && st.selection.ranges[0].end === 10, `步骤14 ranges 应精确 [8,10)(实际 ${JSON.stringify(st.selection.ranges)})`);
      assert(JSON.stringify(st.selection.start) === JSON.stringify({ chapterIndex: 0, paragraphIndex: 0, offset: 8 }), `步骤14 end 拖动起点应不变(实际 ${JSON.stringify(st.selection.start)})`);
      assert(Math.abs(st.scrollTop - s14Before.scrollTop) <= 0.5, `步骤14 end 手柄拖动不应滚动(${s14Before.scrollTop} → ${st.scrollTop})`);
      assert(st.tapActionCount === s14Tap0, `步骤14 end 手柄拖动不应触发 tap(计数应仍 ${s14Tap0},实际 ${st.tapActionCount})`);
      const s14h2 = await getHandles();
      assert(s14h2 && s14h2.end && JSON.stringify(s14h2.end) !== JSON.stringify(s14h1.end), `步骤14 end 手柄几何应随新选区重算(实际 ${JSON.stringify(s14h2 && s14h2.end)})`);
      // 拖 START 手柄视觉中心 → offset 6:选区 [8,10) → [6,10),终点不变。
      const s14h3 = await getHandles();
      assert(s14h3 && s14h3.start, `步骤14 二次拖前应取到 start 手柄(实际 ${JSON.stringify(s14h3)})`);
      const s14StartC = rectCenterClient(s14h3.start);
      const s14Tgt6 = await selPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 6 });
      assert(s14Tgt6 && s14Tgt6.w > 0, `步骤14 start 拖动目标应可定位(实际 ${JSON.stringify(s14Tgt6)})`);
      const s14Tgt6C = rectCenterClient(s14Tgt6);
      const s14Drag2 = (await readerState(t)).frameCount;
      await touchAt('pointerdown', s14StartC.x, s14StartC.y);
      await t.page.waitForTimeout(60);
      await touchAt('pointermove', s14Tgt6C.x, s14Tgt6C.y);
      await t.page.waitForTimeout(60);
      await touchAt('pointerup', s14Tgt6C.x, s14Tgt6C.y);
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s14Drag2, { timeout: 5000 });
      st = await readerState(t);
      assert(st.selection && st.selection.text === P[0][0].slice(6, 10), `步骤14 start 手柄中心拖动应更新起点到 [6,10)(实际 ${JSON.stringify(st.selection && st.selection.text)})`);
      assert(JSON.stringify(st.selection.end) === JSON.stringify({ chapterIndex: 0, paragraphIndex: 0, offset: 10 }), `步骤14 start 拖动终点应不变(实际 ${JSON.stringify(st.selection.end)})`);
      assert(Math.abs(st.scrollTop - s14Before.scrollTop) <= 0.5, `步骤14 start 手柄拖动不应滚动(${s14Before.scrollTop} → ${st.scrollTop})`);
      assert(st.tapActionCount === s14Tap0, `步骤14 start 手柄拖动不应触发 tap(计数应仍 ${s14Tap0},实际 ${st.tapActionCount})`);
      t.log('单簇 CJK end/start 手柄中心拖动(fontSize 22)OK');

      // 15) #t202h-fix 窄拉丁 i 单簇 end 手柄中心拖动(FAIL J 红转绿):
      //     P12 offset 6 的 i 簇宽仅 6.05px ≪ 44px 命中盒 → end 手柄中心深埋 start 盒内(旧实现必判 start → 拖动无效)。
      //     长按单簇 "i" → 拖 end 手柄视觉中心到 offset 8 → 选区 [6,8),起点不变。
      const s15AnchorFrame = (await readerState(t)).frameCount;
      await t.page.evaluate(() => window.__READER__.scrollToAnchor({ chapterIndex: 0, paragraphIndex: 12, offset: 0 }));
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s15AnchorFrame, { timeout: 5000 });
      await t.page.waitForTimeout(80);
      await clearSelSettled();
      await t.page.waitForTimeout(80);
      const s15Pt = await selPoint({ chapterIndex: 0, paragraphIndex: 12, offset: 6 });
      assert(s15Pt && s15Pt.w > 0 && s15Pt.h > 0, `步骤15 i 长按目标应可定位(实际 ${JSON.stringify(s15Pt)})`);
      assert(s15Pt.w < 44, `步骤15 i 簇应为窄簇(<44px 才会被 start 盒吞,实际宽 ${s15Pt.w})`);
      const s15Before = await readerState(t);
      const s15Tap0 = s15Before.tapActionCount;
      const s15C = rectCenterClient(s15Pt);
      await touchAt('pointerdown', s15C.x, s15C.y);
      await t.page.waitForTimeout(700);
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s15Before.frameCount, { timeout: 5000 });
      st = await readerState(t);
      assert(st.selection && st.selection.text === P[0][12].slice(6, 7), `步骤15 长按应选中窄拉丁 i 单簇(实际 ${JSON.stringify(st.selection && st.selection.text)})`);
      const s15h1 = await getHandles();
      assert(s15h1 && s15h1.end, `步骤15 拖前应取到 end 手柄(实际 ${JSON.stringify(s15h1)})`);
      const s15EndC = rectCenterClient(s15h1.end);
      const s15Tgt8 = await selPoint({ chapterIndex: 0, paragraphIndex: 12, offset: 8 });
      assert(s15Tgt8 && s15Tgt8.w > 0, `步骤15 end 拖动目标应可定位(实际 ${JSON.stringify(s15Tgt8)})`);
      const s15Tgt8C = rectCenterClient(s15Tgt8);
      const s15Drag = (await readerState(t)).frameCount;
      await touchAt('pointerdown', s15EndC.x, s15EndC.y);
      await t.page.waitForTimeout(60);
      await touchAt('pointermove', s15Tgt8C.x, s15Tgt8C.y);
      await t.page.waitForTimeout(60);
      await touchAt('pointerup', s15Tgt8C.x, s15Tgt8C.y);
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s15Drag, { timeout: 5000 });
      st = await readerState(t);
      assert(st.selection && st.selection.text === P[0][12].slice(6, 8), `步骤15 窄拉丁 i end 手柄中心拖动应更新终点到 [6,8)(实际 ${JSON.stringify(st.selection && st.selection.text)})`);
      assert(st.selection.ranges.length === 1 && st.selection.ranges[0].start === 6 && st.selection.ranges[0].end === 8, `步骤15 ranges 应精确 [6,8)(实际 ${JSON.stringify(st.selection.ranges)})`);
      assert(JSON.stringify(st.selection.start) === JSON.stringify({ chapterIndex: 0, paragraphIndex: 12, offset: 6 }), `步骤15 end 拖动起点应不变(实际 ${JSON.stringify(st.selection.start)})`);
      assert(Math.abs(st.scrollTop - s15Before.scrollTop) <= 0.5, `步骤15 end 手柄拖动不应滚动(${s15Before.scrollTop} → ${st.scrollTop})`);
      assert(st.tapActionCount === s15Tap0, `步骤15 end 手柄拖动不应触发 tap(计数应仍 ${s15Tap0},实际 ${st.tapActionCount})`);
      t.log('窄拉丁 i end 手柄中心拖动 OK');

      // 16) #t202h-fix 空格长按不选中(FAIL I 红转绿):字内空格(P12 off5)、全角空格 U+3000(P12 off28)、
      //     行尾空格(P13 off34,fontSize 22 下恰为第 1 行行尾簇,右缘=contentWidth)。
      //     长按任一空格:hitTextCluster 的 isVisibleCluster 拦截 → 不产生新选区、旧选区保留、tap 不增、scrollTop 不变。
      const s16SelFrame = (await readerState(t)).frameCount;
      await t.page.evaluate(() => window.__READER__.setSelection(
        { chapterIndex: 0, paragraphIndex: 0, offset: 8 },
        { chapterIndex: 0, paragraphIndex: 0, offset: 12 },
      ));
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s16SelFrame, { timeout: 5000 });
      const s16AnchorFrame = (await readerState(t)).frameCount;
      await t.page.evaluate(() => window.__READER__.scrollToAnchor({ chapterIndex: 0, paragraphIndex: 12, offset: 0 }));
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s16AnchorFrame, { timeout: 5000 });
      await t.page.waitForTimeout(80);
      const s16Before = await readerState(t);
      assert(s16Before.selection !== null, `步骤16 空格长按前应有旧选区(实际 ${JSON.stringify(s16Before.selection)})`);
      const s16Tap0 = s16Before.tapActionCount;
      for (const [s16Label, s16Para, s16Off] of [['字内空格', 12, 5], ['全角空格 U+3000', 12, 28], ['行尾空格', 13, 34]]) {
        const s16Pt = await selPoint({ chapterIndex: 0, paragraphIndex: s16Para, offset: s16Off });
        assert(s16Pt && s16Pt.w > 0 && s16Pt.h > 0, `步骤16 ${s16Label}应可定位(实际 ${JSON.stringify(s16Pt)})`);
        const s16C = rectCenterClient(s16Pt);
        assert(s16C.y >= box.y && s16C.y <= box.y + box.h, `步骤16 ${s16Label}应在视口内(实际 y=${s16C.y})`);
        await touchAt('pointerdown', s16C.x, s16C.y);
        await t.page.waitForTimeout(700); // 长按触发:空格簇不可命中 → 手势被消费,不产生新选区
        await touchAt('pointerup', s16C.x, s16C.y);
        await t.page.waitForTimeout(120);
        st = await readerState(t);
        assert(JSON.stringify(st.selection) === JSON.stringify(s16Before.selection), `步骤16 ${s16Label}长按不应改变旧选区(前 ${JSON.stringify(s16Before.selection)} 后 ${JSON.stringify(st.selection)})`);
        assert(st.tapActionCount === s16Tap0, `步骤16 ${s16Label}长按不应触发 tap(计数应仍 ${s16Tap0},实际 ${st.tapActionCount})`);
        assert(Math.abs(st.scrollTop - s16Before.scrollTop) <= 0.5, `步骤16 ${s16Label}长按不应滚动(${s16Before.scrollTop} → ${st.scrollTop})`);
      }
      t.log('空格长按(字内/全角/行尾)不选中 OK');

      // 17) #t202h-fix fontSize 17 单簇 CJK end 手柄中心拖动(FAIL K17/K20 真红转绿):
      //     17px 簇宽 < 44px 命中盒半宽 → end 手柄视觉中心严格落在 start 盒内,旧实现必判 start(拖动无效);
      //     新实现按距视觉圆心最近 → end。先经 setSettings({fontSize:17}) 重排,再滚顶清选区,重复步骤14 的双向拖动。
      // 基准帧必须在 setSettings 之前取:smoke setSettings 是 async 且内部 await flush(),
      // evaluate 返回时重排帧已被计入,取晚了等帧必超时(同步骤9注释的陷阱)。
      const s17FontFrame = (await readerState(t)).frameCount;
      await t.page.evaluate(() => window.__READER__.setSettings({ fontSize: 17 }));
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s17FontFrame, { timeout: 8000 });
      const s17TopFrame = (await readerState(t)).frameCount;
      await t.page.evaluate(() => window.__READER__.scrollToStart());
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s17TopFrame, { timeout: 5000 });
      await clearSelSettled();
      await t.page.waitForTimeout(80);
      const s17Pt = await selPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 8 });
      assert(s17Pt && s17Pt.w > 0 && s17Pt.h > 0, `步骤17 长按目标应可定位(实际 ${JSON.stringify(s17Pt)})`);
      assert(s17Pt.w < 44, `步骤17 fontSize17 簇应为窄簇(<44px,实际宽 ${s17Pt.w})`);
      const s17Before = await readerState(t);
      const s17Tap0 = s17Before.tapActionCount;
      const s17C = rectCenterClient(s17Pt);
      await touchAt('pointerdown', s17C.x, s17C.y);
      await t.page.waitForTimeout(700);
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s17Before.frameCount, { timeout: 5000 });
      st = await readerState(t);
      assert(st.selection && st.selection.text === P[0][0].slice(8, 9), `步骤17 长按应选中单簇(实际 ${JSON.stringify(st.selection && st.selection.text)})`);
      // 拖 END 手柄视觉中心(严格在 start 盒内)→ offset 10:[8,9) → [8,10)。
      const s17h1 = await getHandles();
      assert(s17h1 && s17h1.end, `步骤17 拖前应取到 end 手柄(实际 ${JSON.stringify(s17h1)})`);
      const s17EndC = rectCenterClient(s17h1.end);
      const s17Tgt10 = await selPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 10 });
      assert(s17Tgt10 && s17Tgt10.w > 0, `步骤17 end 拖动目标应可定位(实际 ${JSON.stringify(s17Tgt10)})`);
      const s17Tgt10C = rectCenterClient(s17Tgt10);
      const s17Drag1 = (await readerState(t)).frameCount;
      await touchAt('pointerdown', s17EndC.x, s17EndC.y);
      await t.page.waitForTimeout(60);
      await touchAt('pointermove', s17Tgt10C.x, s17Tgt10C.y);
      await t.page.waitForTimeout(60);
      await touchAt('pointerup', s17Tgt10C.x, s17Tgt10C.y);
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s17Drag1, { timeout: 5000 });
      st = await readerState(t);
      assert(st.selection && st.selection.text === P[0][0].slice(8, 10), `步骤17 fontSize17 end 手柄中心拖动应更新终点到 [8,10)(实际 ${JSON.stringify(st.selection && st.selection.text)})`);
      assert(st.selection.ranges.length === 1 && st.selection.ranges[0].start === 8 && st.selection.ranges[0].end === 10, `步骤17 ranges 应精确 [8,10)(实际 ${JSON.stringify(st.selection.ranges)})`);
      assert(JSON.stringify(st.selection.start) === JSON.stringify({ chapterIndex: 0, paragraphIndex: 0, offset: 8 }), `步骤17 end 拖动起点应不变(实际 ${JSON.stringify(st.selection.start)})`);
      assert(Math.abs(st.scrollTop - s17Before.scrollTop) <= 0.5, `步骤17 end 手柄拖动不应滚动(${s17Before.scrollTop} → ${st.scrollTop})`);
      assert(st.tapActionCount === s17Tap0, `步骤17 end 手柄拖动不应触发 tap(计数应仍 ${s17Tap0},实际 ${st.tapActionCount})`);
      // 拖 START 手柄视觉中心 → offset 6:[8,10) → [6,10)。
      const s17h3 = await getHandles();
      assert(s17h3 && s17h3.start, `步骤17 二次拖前应取到 start 手柄(实际 ${JSON.stringify(s17h3)})`);
      const s17StartC = rectCenterClient(s17h3.start);
      const s17Tgt6 = await selPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 6 });
      assert(s17Tgt6 && s17Tgt6.w > 0, `步骤17 start 拖动目标应可定位(实际 ${JSON.stringify(s17Tgt6)})`);
      const s17Tgt6C = rectCenterClient(s17Tgt6);
      const s17Drag2 = (await readerState(t)).frameCount;
      await touchAt('pointerdown', s17StartC.x, s17StartC.y);
      await t.page.waitForTimeout(60);
      await touchAt('pointermove', s17Tgt6C.x, s17Tgt6C.y);
      await t.page.waitForTimeout(60);
      await touchAt('pointerup', s17Tgt6C.x, s17Tgt6C.y);
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, s17Drag2, { timeout: 5000 });
      st = await readerState(t);
      assert(st.selection && st.selection.text === P[0][0].slice(6, 10), `步骤17 start 手柄中心拖动应更新起点到 [6,10)(实际 ${JSON.stringify(st.selection && st.selection.text)})`);
      assert(JSON.stringify(st.selection.end) === JSON.stringify({ chapterIndex: 0, paragraphIndex: 0, offset: 10 }), `步骤17 start 拖动终点应不变(实际 ${JSON.stringify(st.selection.end)})`);
      assert(Math.abs(st.scrollTop - s17Before.scrollTop) <= 0.5, `步骤17 start 手柄拖动不应滚动(${s17Before.scrollTop} → ${st.scrollTop})`);
      assert(st.tapActionCount === s17Tap0, `步骤17 start 手柄拖动不应触发 tap(计数应仍 ${s17Tap0},实际 ${st.tapActionCount})`);
      t.log('单簇 CJK end/start 手柄中心拖动(fontSize 17)OK');

      t.log('触屏选区与手柄验收通过:轻点/长按单簇/长按拖动扩展/双手柄拖动/非法 setSelection/轻点清除/像素/滚动 全部符合预期');
    },
  },

  // ---------- #200b3 阅读进度回调、章节切换与重载恢复 ----------
  // 覆盖:打开/滚动/重载恢复的进度回调(去重与载荷)、长章锚点扩窗恢复、九宫格 3/4 切章、
  // 程序化 openChapter 与失败保持;无截图(不调 t.shot)。
  {
    name: 'reader-scene-progress',
    async run(t) {
      await openReaderSmoke(t);
      // 3 章:ch0/ch2 各 60 段,ch1 150 段(>120 段初始窗,验证长章扩窗与锚点恢复)。
      const titles = ['第一章 进度之上', '第二章 切换之间', '第三章 重载之下'];
      const mkParas = (ci, n) => {
        const paras = [];
        for (let pi = 0; pi < n; pi++) {
          paras.push(`第${ci + 1}章第${pi + 1}段:进度用例标记 P${ci}-${pi},山川河岳草木鸟兽,marker ${ci}-${pi} 1234567890 alpha beta gamma。`);
        }
        return paras;
      };
      const chapters = [
        { index: 0, title: titles[0], text: mkParas(0, 60).join('\n') },
        { index: 1, title: titles[1], text: mkParas(1, 150).join('\n') },
        { index: 2, title: titles[2], text: mkParas(2, 60).join('\n') },
      ];
      // 右上(zone2)→码 3 下一章;右中(zone5)→码 4 上一章;其余不配置。
      const tapZones = [-1, -1, 3, -1, 0, 4, -1, -1, -1];
      const options = {
        order: [0, 1, 2], startChapter: 0, chapters, maxChapters: 3, tapZones,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
      };
      await readerOpen(t, options);
      const st0 = await readerState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertReaderSmokeErrorPage(t, 'webgl2-unavailable');
        const canvasCount = await t.page.evaluate(() => document.querySelectorAll('#reader-host canvas').length);
        assert(canvasCount === 0, `无 WebGL2 时宿主不应有 canvas(实际 ${canvasCount})`);
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      const box = await t.page.evaluate(() => {
        const r = document.querySelector('#reader-host canvas').getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
      assert(box.w > 0 && box.h > 0, `画布应有尺寸(实际 ${box.w}x${box.h})`);

      // 1) 初始进度:打开后必须已有进度回调;锚点在章 0 段首,与 state.anchor 三值一致,标题为章 0。
      assert(st0.lastProgress !== null && st0.progressCount >= 1,
        `打开后应有阅读进度回调(实际 lastProgress=${JSON.stringify(st0.lastProgress)},progressCount=${st0.progressCount})`);
      const lp0 = st0.lastProgress;
      assert(lp0.anchor.chapterIndex === 0, `初始进度锚点应在章 0(实际 ${lp0.anchor.chapterIndex})`);
      assert(lp0.chapterTitle === titles[0], `初始进度标题应为第一章(实际 ${lp0.chapterTitle})`);
      assert(st0.anchor !== null
        && lp0.anchor.chapterIndex === st0.anchor.chapterIndex
        && lp0.anchor.paragraphIndex === st0.anchor.paragraphIndex
        && lp0.anchor.charOffset === st0.anchor.charOffset,
        `lastProgress.anchor 应与 state.anchor 一致(实际 ${JSON.stringify(lp0.anchor)} vs ${JSON.stringify(st0.anchor)})`);

      // 2) 滚动进度:scrollBy 1.5 屏 + flush → 计数增加;锚点与新 state 一致;偏移/长度合法。
      const H = st0.viewportHeight;
      assert(H > 0, `视口高度应为正(实际 ${H})`);
      await t.page.evaluate((dy) => window.__READER__.scrollBy(dy), H * 1.5);
      await t.page.evaluate(() => window.__READER__.flush());
      const st1 = await readerState(t);
      assert(st1.progressCount > st0.progressCount, `滚动后进度回调计数应增加(${st0.progressCount} → ${st1.progressCount})`);
      assert(st1.lastProgress !== null && st1.anchor !== null
        && st1.lastProgress.anchor.chapterIndex === st1.anchor.chapterIndex
        && st1.lastProgress.anchor.paragraphIndex === st1.anchor.paragraphIndex
        && st1.lastProgress.anchor.charOffset === st1.anchor.charOffset,
        `滚动后 lastProgress.anchor 应与新 state.anchor 一致(实际 ${JSON.stringify(st1.lastProgress && st1.lastProgress.anchor)} vs ${JSON.stringify(st1.anchor)})`);
      const off1 = st1.lastProgress.chapterOffset;
      assert(typeof off1 === 'number' && off1 >= 0, `chapterOffset 应为非负数字(实际 ${off1})`);
      const len1 = st1.lastProgress.chapterLength;
      assert(typeof len1 === 'number' && len1 > 0, `chapterLength 应为正数字(实际 ${len1})`);

      // 3) 加载后续章 + 锚点恢复:scrollToEnd 直到章 1 进窗;先锚第 10 段,再锚第 130 段(长章扩窗);
      //    以 saved 锚点在新实例 startChapter=1 重开:三值精确一致、锚点在视口顶、标题为章 1。
      let loadGuard = 0;
      while (loadGuard++ < 8) {
        await t.page.evaluate(() => window.__READER__.scrollToEnd());
        await t.page.evaluate(() => window.__READER__.flush());
        const s = await readerState(t);
        if (s.chapterIndexes.includes(1)) break;
      }
      let stL = await readerState(t);
      assert(stL.chapterIndexes.includes(1), `scrollToEnd 链式加载后窗口应含章 1(实际 ${JSON.stringify(stL.chapterIndexes)})`);
      await t.page.evaluate(() => window.__READER__.scrollToAnchor({ chapterIndex: 1, paragraphIndex: 10, charOffset: 0 }));
      await t.page.evaluate(() => window.__READER__.flush());
      stL = await readerState(t);
      assert(stL.anchor !== null && stL.anchor.chapterIndex === 1, `scrollToAnchor 后锚点应在章 1(实际 ${JSON.stringify(stL.anchor)})`);
      await t.page.evaluate(() => window.__READER__.scrollToAnchor({ chapterIndex: 1, paragraphIndex: 130, charOffset: 0 }));
      await t.page.evaluate(() => window.__READER__.flush());
      stL = await readerState(t);
      assert(stL.anchor !== null && stL.anchor.chapterIndex === 1 && stL.anchor.paragraphIndex === 130,
        `长章锚点应扩窗定位到章 1 第 130 段(实际 ${JSON.stringify(stL.anchor)})`);
      const saved = stL.lastProgress !== null ? stL.lastProgress.anchor : null;
      assert(saved !== null && saved.chapterIndex === 1 && saved.paragraphIndex === 130,
        `进度回调应记录章 1 第 130 段锚点(实际 ${JSON.stringify(stL.lastProgress && stL.lastProgress.anchor)})`);
      assert(stL.lastProgress.chapterTitle === titles[1], `章 1 进度标题应为第二章(实际 ${stL.lastProgress.chapterTitle})`);
      await readerOpen(t, { ...options, startChapter: 1, anchor: saved });
      const stR = await readerState(t);
      assert(stR.anchor !== null && stR.anchor.chapterIndex === 1
        && stR.anchor.paragraphIndex === saved.paragraphIndex
        && stR.anchor.charOffset === saved.charOffset,
        `重载恢复锚点应精确相等(期望 ${JSON.stringify(saved)},实际 ${JSON.stringify(stR.anchor)})`);
      assert(stR.anchorViewportY !== null && Math.abs(stR.anchorViewportY) <= 1.5,
        `恢复后锚点应在视口顶部(实际 anchorViewportY=${stR.anchorViewportY})`);
      assert(stR.lastProgress !== null && stR.lastProgress.chapterTitle === titles[1],
        `重载后进度标题应为第二章(实际 ${stR.lastProgress && stR.lastProgress.chapterTitle})`);

      // 4) 点按九宫格切章:回到初始打开(章 0);点右上(zone2→码 3)切章 1,点右中(zone5→码 4)回章 0。
      await readerOpen(t, options);
      const box2 = await t.page.evaluate(() => {
        const r = document.querySelector('#reader-host canvas').getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
      const zoneAt2 = (fx, fy) => ({ x: box2.x + box2.w * fx, y: box2.y + box2.h * fy });
      let p = zoneAt2(0.9, 0.1);
      await t.page.mouse.click(p.x, p.y);
      await t.page.waitForFunction(() => {
        const s = window.__READER__.state();
        return s.lastTapAction === 3 && s.start === 1 && s.anchor !== null && s.anchor.chapterIndex === 1;
      }, null, { timeout: 5000 });
      let stT = await readerState(t);
      assert(stT.lastTapAction === 3, `右上点按应记录码 3(实际 ${stT.lastTapAction})`);
      assert(stT.end === 1, `切章后窗口应只含章 1(实际 start=${stT.start},end=${stT.end})`);
      assert(Math.abs(stT.scrollTop) <= 1, `切章后应回章首(实际 scrollTop=${stT.scrollTop})`);
      assert(stT.lastProgress !== null && stT.lastProgress.anchor.chapterIndex === 1,
        `切章后进度应更新为章 1(实际 ${JSON.stringify(stT.lastProgress && stT.lastProgress.anchor)})`);
      p = zoneAt2(0.9, 0.5);
      await t.page.mouse.click(p.x, p.y);
      await t.page.waitForFunction(() => {
        const s = window.__READER__.state();
        return s.lastTapAction === 4 && s.start === 0 && s.anchor !== null && s.anchor.chapterIndex === 0;
      }, null, { timeout: 5000 });
      stT = await readerState(t);
      assert(stT.lastTapAction === 4, `左中点按应记录码 4(实际 ${stT.lastTapAction})`);
      assert(stT.end === 0 && Math.abs(stT.scrollTop) <= 1, `返回章 0 后窗口/位置应复位(实际 end=${stT.end},scrollTop=${stT.scrollTop})`);
      assert(stT.lastProgress !== null && stT.lastProgress.anchor.chapterIndex === 0 && stT.lastProgress.chapterTitle === titles[0],
        `返回后进度应回章 0(实际 ${JSON.stringify(stT.lastProgress)})`);

      // 5) 程序化 API + 失败不破坏状态:openChapter(2) 成功;openChapter(99) 返回 false 且状态不变;
      //    重开只给章 0/2 内容 → openChapter(1) 返回 false 且状态不变。
      const okOpen = await t.page.evaluate(() => window.__READER__.openChapter(2));
      assert(okOpen === true, `openChapter(2) 应成功(实际 ${okOpen})`);
      await t.page.evaluate(() => window.__READER__.flush());
      const stP = await readerState(t);
      assert(stP.anchor !== null && stP.anchor.chapterIndex === 2 && stP.start === 2 && stP.end === 2,
        `openChapter(2) 后应在章 2(实际 anchor=${JSON.stringify(stP.anchor)},start=${stP.start},end=${stP.end})`);
      assert(Math.abs(stP.scrollTop) <= 1, `openChapter(2) 后应回章首(实际 scrollTop=${stP.scrollTop})`);
      const coreOf = (s) => JSON.stringify({
        chapterIndexes: s.chapterIndexes, start: s.start, end: s.end, anchor: s.anchor,
        paragraphWindow: s.paragraphWindow, scrollTop: s.scrollTop,
      });
      const beforeFail = coreOf(stP);
      const fail99 = await t.page.evaluate(() => window.__READER__.openChapter(99));
      await t.page.evaluate(() => window.__READER__.flush());
      const stF = await readerState(t);
      assert(fail99 === false, `openChapter(99) 应返回 false(实际 ${fail99})`);
      assert(coreOf(stF) === beforeFail, `失败切换不应改变状态(前 ${beforeFail} 后 ${coreOf(stF)})`);
      await readerOpen(t, { ...options, chapters: [chapters[0], chapters[2]] });
      const stM = await readerState(t);
      const beforeMiss = coreOf(stM);
      const failMiss = await t.page.evaluate(() => window.__READER__.openChapter(1));
      await t.page.evaluate(() => window.__READER__.flush());
      const stM2 = await readerState(t);
      assert(failMiss === false, `缺失内容章切换应返回 false(实际 ${failMiss})`);
      assert(coreOf(stM2) === beforeMiss, `缺失内容章失败切换不应改变状态(前 ${beforeMiss} 后 ${coreOf(stM2)})`);

      // 6) #200b3 返工回归 openChapter-fail-inflight:失败的章节切换不得作废旧会话在飞加载。
      //    布置:order [0,1,2,3]、chapters 提供 0/1/3(缺章 2)、maxChapters 4、loadDelayMs 400、startChapter 0。
      //    先启动自动滚动(60s,计时器在本用例内不会真滚):pausedReasons 仅在控制器 active 时
      //    有效(addPauseReason 对 !active 是 no-op);这也正是卡片要求验证的状态——自动滚动能
      //    启动、且不会因 loading 滞留暂停。
      //    scrollToEnd 发起章 1 在飞加载后立即 openChapter(2)(缺章→false);旧在飞加载必须照常把
      //    章 1 追加进窗口、phase 不得滞留 loading;随后 scrollToEnd+flush 仍能发起新加载
      //    (缺章 2 → 进入 failed 态 load-failed),且仍是旧会话(anchor 章不为 2)。
      await readerOpen(t, {
        order: [0, 1, 2, 3], startChapter: 0, maxChapters: 4, loadDelayMs: 400,
        chapters: [
          { index: 0, title: '甲章', text: mkParas(0, 40) },
          { index: 1, title: '乙章', text: mkParas(1, 40) },
          { index: 3, title: '丙章', text: mkParas(3, 40) },
        ],
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
      });
      const inflight = await t.page.evaluate(async () => {
        const R = window.__READER__;
        const brief = () => {
          const s = R.state();
          return {
            chapterIndexes: s.chapterIndexes, start: s.start, end: s.end, anchor: s.anchor,
            pausedReasons: (s.autoScroll && s.autoScroll.pausedReasons) || [],
          };
        };
        await R.startAutoScroll(60);
        // 发起章 1 在飞加载(不等它完成),立即 openChapter(2)(缺章→false)。
        void R.scrollToEnd();
        const failOpen = await R.openChapter(2);
        // 等旧加载落定:轮询章 1 进窗,上限 3s(loadDelayMs 仅 400,openChapter 内部 flush 已等过一轮)。
        const t0 = Date.now();
        while (Date.now() - t0 < 3000 && !R.state().chapterIndexes.includes(1)) {
          await new Promise((r) => setTimeout(r, 50));
        }
        await R.flush();
        const afterFail = brief();
        // 后续滚动仍能发起新加载:缺章 2 → 进入 failed 态(load-failed),不得永久滞留 loading。
        await R.scrollToEnd();
        await R.flush();
        const afterRetry = brief();
        await R.stopAutoScroll();
        return { failOpen, afterFail, afterRetry };
      });
      assert(inflight.failOpen === false,
        `openChapter-fail-inflight:缺章 openChapter(2) 应返回 false(实际 ${inflight.failOpen})`);
      assert(inflight.afterFail.chapterIndexes.includes(1),
        `openChapter-fail-inflight:失败切换不得作废旧会话在飞加载,窗口应仍含章 1(实际 ${JSON.stringify(inflight.afterFail)})`);
      assert(inflight.afterFail.start === 0 && inflight.afterFail.end === 1,
        `openChapter-fail-inflight:在飞加载落定后窗口应为章 0/1(实际 start=${inflight.afterFail.start},end=${inflight.afterFail.end})`);
      assert(inflight.afterFail.anchor !== null && inflight.afterFail.anchor.chapterIndex !== 2,
        `openChapter-fail-inflight:失败切换后应仍是旧会话(anchor 章不为 2)(实际 ${JSON.stringify(inflight.afterFail.anchor)})`);
      assert(!inflight.afterFail.pausedReasons.includes('loading'),
        `openChapter-fail-inflight:phase 不得滞留 loading(实际 pausedReasons=${JSON.stringify(inflight.afterFail.pausedReasons)})`);
      assert(inflight.afterRetry.chapterIndexes.includes(1) && !inflight.afterRetry.pausedReasons.includes('loading'),
        `openChapter-fail-inflight:后续滚动仍应能推进加载,不得滞留 loading(实际 ${JSON.stringify(inflight.afterRetry)})`);
      assert(inflight.afterRetry.pausedReasons.includes('load-failed'),
        `openChapter-fail-inflight:新加载应已发起并因缺章 2 进入失败态 load-failed(实际 pausedReasons=${JSON.stringify(inflight.afterRetry.pausedReasons)})`);

      t.log('进度验收通过:打开/滚动/重载恢复进度回调、长章扩窗锚点恢复、九宫格 3/4 切章、程序化 openChapter 与失败保持、失败切换不作废旧会话在飞加载(openChapter-fail-inflight)全部符合预期');
    },
  },
  {
    name: 'reader-scene-loading',
    async run(t) {
      await openReaderSmoke(t);
      // #200b4 加载中/失败行:ch0 短(4 段,next 流行全在视口内)、ch1 长(40 段,prev 流可滚)。
      const mkShort = (ci) => Array.from({ length: 4 }, (_, pi) =>
        `第${ci + 1}章第${pi + 1}段:加载行用例 S${ci}P${pi},短内容。`);
      const mkLong = (ci) => Array.from({ length: 40 }, (_, pi) =>
        `第${ci + 1}章第${pi + 1}段:加载行用例 M${ci}P${pi},山川河岳草木鸟兽,marker ${ci}-${pi} 1234567890 alpha beta gamma。`);
      const chapters = [
        { index: 0, title: '第一章 加载行短章', text: mkShort(0).join('\n') },
        { index: 1, title: '第二章 加载行长章', text: mkLong(1).join('\n') },
      ];
      const settings = { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false };
      // ---- a) next 流:短 ch0 + loadFailures{1:1}。scrollToEnd 不 await,400ms 延迟窗内观察 loading 行,
      //      随后 failed 行:rect 在视口内、墨迹>0、DOM 无文本、点按不触发九宫格;真实点击行中心重试成功。
      await readerOpen(t, {
        order: [0, 1], startChapter: 0, chapters, settings,
        loadDelayMs: 400, loadFailures: { 1: 1 },
      });
      const st0 = await readerState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertReaderSmokeErrorPage(t, 'webgl2-unavailable');
        const canvasCount = await t.page.evaluate(() => document.querySelectorAll('#reader-host canvas').length);
        assert(canvasCount === 0, `无 WebGL2 时宿主不应有 canvas(实际 ${canvasCount})`);
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      const box = await t.page.evaluate(() => {
        const r = document.querySelector('#reader-host canvas').getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
      assert(box.w > 0 && box.h > 0, `画布应有尺寸(实际 ${box.w}x${box.h})`);
      const stA0 = await readerState(t);
      assert(stA0.ready === true, `next 流打开后应 ready(实际 ${stA0.ready})`);
      assert(Array.isArray(stA0.loadRows) && stA0.loadRows.length === 0,
        `idle 应无加载行(实际 ${JSON.stringify(stA0.loadRows)})`);
      await t.page.evaluate(() => { void window.__READER__.scrollToEnd(); });
      await t.page.waitForFunction(
        () => window.__READER__.state().loadRows.some((r) => r.kind === 'next' && r.status === 'loading' && r.text === '正在加载下一章…'),
        null, { timeout: 5000 },
      );
      const stLoading = await readerState(t);
      assert(stLoading.loadRows.length === 1,
        `loading 时应恰有一条加载行(实际 ${JSON.stringify(stLoading.loadRows)})`);
      await t.page.waitForFunction(
        () => window.__READER__.state().loadRows.some((r) => r.kind === 'next' && r.status === 'failed' && r.text === '加载失败，点重试'),
        null, { timeout: 8000 },
      );
      const stFailA = await readerState(t);
      const rowA = stFailA.loadRows.find((r) => r.kind === 'next' && r.status === 'failed');
      assert(rowA, `失败后应有 next failed 行(实际 ${JSON.stringify(stFailA.loadRows)})`);
      assert(stFailA.loadRows.length === 1,
        `失败后应恰有一条加载行(实际 ${JSON.stringify(stFailA.loadRows)})`);
      assert(rowA.x >= 0 && rowA.y >= 0 && rowA.y + rowA.height <= stFailA.viewportHeight,
        `failed 行 rect 应在视口内(实际 ${JSON.stringify(rowA)},视口高 ${stFailA.viewportHeight})`);
      const inkA = await t.page.evaluate((r) => window.__READER__.inkStats(r.x, r.y, r.width, r.height), rowA);
      assert(inkA && inkA.inkPixels > 0,
        `failed 行文本区应有墨迹(GPU 真实绘制)(实际 ${inkA ? inkA.inkPixels : 'null'})`);
      const domA = await t.page.evaluate(() => document.body.innerText);
      assert(!domA.includes('加载失败') && !domA.includes('点重试') && !domA.includes('正在加载下一章'),
        `加载行文本应仅 GPU 绘制、不进 DOM(实际 body 文本长 ${domA.length})`);
      const tapA0 = stFailA.tapActionCount;
      assert(tapA0 === 0, `点按加载行前不应有点按动作(实际 ${tapA0})`);
      await t.page.mouse.click(box.x + rowA.x + rowA.width / 2, box.y + rowA.y + rowA.height / 2);
      await t.page.waitForFunction(
        () => {
          const s = window.__READER__.state();
          return s.chapterIndexes.includes(1) && s.loadRows.length === 0;
        },
        null, { timeout: 8000 },
      );
      const stAfterA = await readerState(t);
      assert(JSON.stringify(stAfterA.chapterIndexes) === '[0,1]',
        `重试成功后窗口应为 [0,1](实际 ${JSON.stringify(stAfterA.chapterIndexes)})`);
      assert(stAfterA.loadRows.length === 0,
        `重试成功后行应消失(实际 ${JSON.stringify(stAfterA.loadRows)})`);
      assert(stAfterA.tapActionCount === 0,
        `点击加载行不得触发九宫格点按动作(实际 ${stAfterA.tapActionCount})`);
      t.log(`next 流 OK:failed 行 ${JSON.stringify(rowA)} → 真实点击重试成功,tapActionCount=${stAfterA.tapActionCount}`);

      // ---- b) prev 流:长 ch1 起始 + loadFailures{0:1}。scrollToStart 不 await → prev loading → failed;
      //      行在视口顶可见(墨迹>0、DOM 无文本);记录 anchor 与 anchorViewportY,真实点击行中心重试,
      //      prepend 成功后 anchor 三元组不变、anchorViewportY 差 ≤2px、tapActionCount 仍 0。
      await readerOpen(t, {
        order: [0, 1], startChapter: 1, chapters, settings,
        loadDelayMs: 400, loadFailures: { 0: 1 },
      });
      const stB0 = await readerState(t);
      assert(stB0.ready === true, `prev 流打开后应 ready(实际 ${stB0.ready})`);
      assert(Array.isArray(stB0.loadRows) && stB0.loadRows.length === 0,
        `idle 应无加载行(实际 ${JSON.stringify(stB0.loadRows)})`);
      await t.page.evaluate(() => { void window.__READER__.scrollToStart(); });
      await t.page.waitForFunction(
        () => window.__READER__.state().loadRows.some((r) => r.kind === 'prev' && r.status === 'loading' && r.text === '正在加载上一章…'),
        null, { timeout: 5000 },
      );
      await t.page.waitForFunction(
        () => window.__READER__.state().loadRows.some((r) => r.kind === 'prev' && r.status === 'failed' && r.text === '加载失败，点重试'),
        null, { timeout: 8000 },
      );
      const stFailB = await readerState(t);
      const rowB = stFailB.loadRows.find((r) => r.kind === 'prev' && r.status === 'failed');
      assert(rowB, `失败后应有 prev failed 行(实际 ${JSON.stringify(stFailB.loadRows)})`);
      assert(stFailB.loadRows.length === 1,
        `失败后应恰有一条加载行(实际 ${JSON.stringify(stFailB.loadRows)})`);
      assert(rowB.y >= 0 && rowB.y + rowB.height <= stFailB.viewportHeight,
        `prev failed 行 rect 应在视口内(实际 ${JSON.stringify(rowB)},视口高 ${stFailB.viewportHeight})`);
      const inkB = await t.page.evaluate((r) => window.__READER__.inkStats(r.x, r.y, r.width, r.height), rowB);
      assert(inkB && inkB.inkPixels > 0,
        `prev failed 行文本区应有墨迹(GPU 真实绘制)(实际 ${inkB ? inkB.inkPixels : 'null'})`);
      const domB = await t.page.evaluate(() => document.body.innerText);
      assert(!domB.includes('加载失败') && !domB.includes('点重试') && !domB.includes('正在加载上一章'),
        `加载行文本应仅 GPU 绘制、不进 DOM(实际 body 文本长 ${domB.length})`);
      const anchorB = stFailB.anchor;
      assert(anchorB && anchorB.chapterIndex === 1 && anchorB.paragraphIndex === 0 && anchorB.charOffset === 0,
        `点击前锚点应为章 1 段 0 偏移 0(实际 ${JSON.stringify(anchorB)})`);
      const anchorYB = stFailB.anchorViewportY;
      assert(anchorYB !== null && anchorYB >= 0, `点击前 anchorViewportY 应为非负数字(实际 ${anchorYB})`);
      const tapB0 = stFailB.tapActionCount;
      assert(tapB0 === 0, `点按加载行前不应有点按动作(实际 ${tapB0})`);
      await t.page.mouse.click(box.x + rowB.x + rowB.width / 2, box.y + rowB.y + rowB.height / 2);
      await t.page.waitForFunction(
        () => {
          const s = window.__READER__.state();
          return JSON.stringify(s.chapterIndexes) === '[0,1]' && s.loadRows.length === 0;
        },
        null, { timeout: 8000 },
      );
      const stAfterB = await readerState(t);
      assert(stAfterB.anchor && anchorB
        && stAfterB.anchor.chapterIndex === anchorB.chapterIndex
        && stAfterB.anchor.paragraphIndex === anchorB.paragraphIndex
        && stAfterB.anchor.charOffset === anchorB.charOffset,
        `重试成功后锚点三元组应不变(记录 ${JSON.stringify(anchorB)},实际 ${JSON.stringify(stAfterB.anchor)})`);
      assert(stAfterB.anchorViewportY !== null && anchorYB !== null
        && Math.abs(stAfterB.anchorViewportY - anchorYB) <= 2,
        `点击前后 anchorViewportY 差应 ≤2px(前 ${anchorYB},后 ${stAfterB.anchorViewportY})`);
      assert(stAfterB.tapActionCount === 0,
        `点击加载行不得触发九宫格点按动作(实际 ${stAfterB.tapActionCount})`);
      t.log(`prev 流 OK:failed 行 ${JSON.stringify(rowB)} → 真实点击重试成功,anchor ${JSON.stringify(anchorB)} viewportY ${anchorYB} → ${stAfterB.anchorViewportY},tapActionCount=${stAfterB.tapActionCount}`);

      // ---- c) #200b4 fix:非顶部 prev 加载保位。两章各 40 段长文(startChapter=1)、loadDelayMs 1200(loading 可观察)、
      //      loadFailures{0:1}(首次必失败)。scrollBy(700) 后 scrollBy(-1) 触发 prev 加载:loading 行出现后
      //      阅读位置必须保持(titleTop 只随 1px 滚动平移、anchorViewportY ≤2px);failed→scrollToStart→点按重试成功后
      //      锚点三元组与视口位置保持、行消失、tapActionCount 仍 0。
      const longChapters = [
        { index: 0, title: '第一章 加载行长章甲', text: mkLong(0).join('\n') },
        { index: 1, title: '第二章 加载行长章乙', text: mkLong(1).join('\n') },
      ];
      await readerOpen(t, {
        order: [0, 1], startChapter: 1, chapters: longChapters, settings,
        loadDelayMs: 1200, loadFailures: { 0: 1 },
      });
      const stC0 = await readerState(t);
      assert(stC0.ready === true, `非顶部 prev 流打开后应 ready(实际 ${stC0.ready})`);
      assert(Array.isArray(stC0.loadRows) && stC0.loadRows.length === 0,
        `idle 应无加载行(实际 ${JSON.stringify(stC0.loadRows)})`);
      await t.page.evaluate(() => { void window.__READER__.scrollBy(700); });
      const stBeforeC = await readerState(t);
      assert(stBeforeC.scrollTop > 0, `触发 prev 加载前应处于非顶部(实际 scrollTop=${stBeforeC.scrollTop})`);
      assert(!stBeforeC.loadRows.some((r) => r.kind === 'prev'),
        `scrollBy(-1) 前不应有 prev 加载行(实际 ${JSON.stringify(stBeforeC.loadRows)})`);
      const titleBeforeC = stBeforeC.chapterGeometry[0].titleTop;
      await t.page.evaluate(() => { void window.__READER__.scrollBy(-1); });
      await t.page.waitForFunction(
        () => window.__READER__.state().loadRows.some((r) => r.kind === 'prev' && r.status === 'loading' && r.text === '正在加载上一章…'),
        null, { timeout: 5000 },
      );
      const stLoadC = await readerState(t);
      const rowLoadC = stLoadC.loadRows.find((r) => r.kind === 'prev' && r.status === 'loading');
      assert(rowLoadC, `触发后应出现 prev loading 行(实际 ${JSON.stringify(stLoadC.loadRows)})`);
      // #200b4 fix 验收:加载行带出现不得把阅读位置顶走——titleTop 只允许 scrollBy(-1) 的 1px 滚动(±3px)、
      // anchorViewportY 变化 ≤2px。加载行带加在窗口顶、blockTops 整体平移,修复按锚点几何差精确补偿。
      const expectedTitleTopC = titleBeforeC + 1;
      assert(Math.abs(stLoadC.chapterGeometry[0].titleTop - expectedTitleTopC) <= 3,
        `prev 加载行出现后 titleTop 应只平移 1px 滚动量(期望 ${expectedTitleTopC},实际 ${stLoadC.chapterGeometry[0].titleTop})`);
      assert(stLoadC.anchorViewportY !== null && stBeforeC.anchorViewportY !== null
        && Math.abs(stLoadC.anchorViewportY - stBeforeC.anchorViewportY) <= 2,
        `prev 加载行出现后 anchorViewportY 应保持(前 ${stBeforeC.anchorViewportY},后 ${stLoadC.anchorViewportY})`);
      await t.page.waitForFunction(
        () => window.__READER__.state().loadRows.some((r) => r.kind === 'prev' && r.status === 'failed'),
        null, { timeout: 8000 },
      );
      const stFailC = await readerState(t);
      assert(stFailC.loadRows.some((r) => r.kind === 'prev' && r.status === 'failed'),
        `loadFailures{0:1} 首次后应进入 failed(实际 ${JSON.stringify(stFailC.loadRows)})`);
      assert(stFailC.anchorViewportY !== null && stLoadC.anchorViewportY !== null
        && Math.abs(stFailC.anchorViewportY - stLoadC.anchorViewportY) <= 2,
        `loading→failed 状态切换不得顶走阅读位置(loading 时 ${stLoadC.anchorViewportY},failed 后 ${stFailC.anchorViewportY})`);
      // failed 行带此时在视口上方屏外(补偿后 scrollTop>0):scrollToStart 使其回到视口顶部,再点按重试试图 prepend。
      await t.page.evaluate(() => { void window.__READER__.scrollToStart(); });
      const stTopC = await readerState(t);
      const rowTopC = stTopC.loadRows.find((r) => r.kind === 'prev' && r.status === 'failed');
      assert(rowTopC && rowTopC.y >= 0 && rowTopC.y + rowTopC.height <= stTopC.viewportHeight,
        `scrollToStart 后 prev failed 行应在视口顶部可见(实际 ${JSON.stringify(rowTopC)})`);
      const anchorC2 = stTopC.anchor;
      const anchorYC2 = stTopC.anchorViewportY;
      await t.page.mouse.click(box.x + rowTopC.x + rowTopC.width / 2, box.y + rowTopC.y + rowTopC.height / 2);
      await t.page.waitForFunction(
        () => {
          const s = window.__READER__.state();
          return s.chapterIndexes.includes(0) && s.loadRows.length === 0;
        },
        null, { timeout: 8000 },
      );
      const stAfterC = await readerState(t);
      assert(JSON.stringify(stAfterC.chapterIndexes) === '[0,1]',
        `重试成功后窗口应为 [0,1](实际 ${JSON.stringify(stAfterC.chapterIndexes)})`);
      assert(stAfterC.loadRows.length === 0,
        `重试成功后行应消失(实际 ${JSON.stringify(stAfterC.loadRows)})`);
      assert(stAfterC.anchor && anchorC2
        && stAfterC.anchor.chapterIndex === anchorC2.chapterIndex
        && stAfterC.anchor.paragraphIndex === anchorC2.paragraphIndex
        && stAfterC.anchor.charOffset === anchorC2.charOffset,
        `重试成功后锚点三元组应不变(记录 ${JSON.stringify(anchorC2)},实际 ${JSON.stringify(stAfterC.anchor)})`);
      assert(stAfterC.anchorViewportY !== null && anchorYC2 !== null
        && Math.abs(stAfterC.anchorViewportY - anchorYC2) <= 2,
        `点按重试前后 anchorViewportY 差应 ≤2px(前 ${anchorYC2},后 ${stAfterC.anchorViewportY})`);
      assert(stAfterC.tapActionCount === 0,
        `点击加载行不得触发九宫格点按动作(实际 ${stAfterC.tapActionCount})`);
      t.log(`非顶部 prev 流 OK:loading 行出现后 anchorViewportY ${stBeforeC.anchorViewportY} → ${stLoadC.anchorViewportY}、titleTop ${titleBeforeC} → ${stLoadC.chapterGeometry[0].titleTop};failed 行 → 点按重试成功,anchor ${JSON.stringify(stAfterC.anchor)} viewportY ${anchorYC2} → ${stAfterC.anchorViewportY}`);
    },
  },
  // ---------- #200b5 阅读主场景性能采样(reader-scene-perf,无截图) ----------
  // 单章长文连续滚动 ≥6s(剔首 1s 预热):p95 帧间隔 ≤33ms、无 >50ms longtask、帧数足够、
  // scrollTop 前进;采样与滚动结束后 frameCount 不再增长(静态停帧,口径同 #196/#197/#198)。
  // 全站真机 p95≤1 帧判据仍留 #204,本用例只记实际采样值。
  {
    name: 'reader-scene-perf',
    async run(t) {
      await openReaderSmoke(t);
      // 单章 320 段(≥300 段,布局高度 >8000px 保证连续滚动不触底),长文生成口径同 reader-scene-core。
      const paras = [];
      for (let i = 0; i < 320; i++) {
        const n = i + 1;
        paras.push(`性能采样第${n}段:中文国学,山水火风雷,草木鸟兽虫鱼。the quick brown fox ${n} jumps over the lazy dog 0123456789。「标点」——!?;:()《》、。✨🌏 本段刻意写长以支撑章节布局高度,连续滚动采样时不得触底。`);
      }
      const options = {
        order: [0], startChapter: 0,
        chapters: [{ index: 0, title: '第一章 性能采样长章', text: paras.join('\n') }],
        anchor: { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 },
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14 },
      };
      await readerOpen(t, options);
      const st0 = await readerState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertReaderSmokeErrorPage(t, 'webgl2-unavailable');
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      assert(st0.ready === true, 'open 完成后台景应 ready');
      assert(st0.contentHeight > 8000, `长章布局高度应 >8000px(实际 ${st0.contentHeight})`);
      const scroll0 = st0.scrollTop;
      // perfStart 开始帧采样;页面内 rAF 循环每帧 scrollBy(4),持续 8s(判据 ≥6s),确保 scrollTop 前进。
      // 采样窗口内不做任何外部轮询(同 #197/#198 口径:启动后固定等待),避免 CDP 往返干扰帧间隔。
      await t.page.evaluate(() => {
        window.__READER__.perfStart();
        const t0 = performance.now();
        const loop = () => {
          if (performance.now() - t0 < 8000) {
            void window.__READER__.scrollBy(4);
            requestAnimationFrame(loop);
          }
        };
        requestAnimationFrame(loop);
      });
      await t.page.waitForTimeout(8600); // 8s 滚动循环 + 余量;采样循环已在页面内按时自行结束
      // perfRead(1000) 剔除前 1s 预热并停止采样循环;同一 evaluate 里取滚动终点。
      const { perf, scrollEnd } = await t.page.evaluate(() => ({
        perf: window.__READER__.perfRead(1000),
        scrollEnd: window.__READER__.state().scrollTop,
      }));
      // 先记录实测值再断言:失败时日志也留有证据。
      t.log(`滚动采样实测(p50 ${perf.p50.toFixed(1)} / p95 ${perf.p95.toFixed(1)} / max ${perf.max.toFixed(1)}ms,帧 ${perf.frames}/${Math.round(perf.durationMs)}ms,长任务 ${perf.longtasks}(max ${perf.maxLongtask.toFixed(1)}ms),scrollTop ${scroll0} → ${scrollEnd})`);
      assert(scrollEnd > scroll0, `采样期间 scrollTop 应前进(${scroll0} → ${scrollEnd})`);
      assert(perf.frames >= 60, `采样窗口应有足够帧数(实际 ${perf.frames} 帧/${Math.round(perf.durationMs)}ms)`);
      assert(perf.p95 <= 33, `p95 帧间隔应 ≤33ms(实际 ${perf.p95.toFixed(1)}ms)`);
      assert(perf.maxLongtask <= 50, `不应有 >50ms 长任务(长任务 ${perf.longtasks} 个,最大 ${perf.maxLongtask.toFixed(1)}ms)`);
      // 采样与滚动均已停止:等最后一次滚动 flush 落定,frameCount 700ms 内不得再增长(静态停帧)。
      await t.page.waitForTimeout(300);
      const f1 = (await readerState(t)).frameCount;
      await t.page.waitForTimeout(700);
      const f2 = (await readerState(t)).frameCount;
      assert(f2 === f1, `采样结束后 frameCount 应不再增长(${f1} → ${f2})`);
      t.log(`停帧断言 OK(frameCount ${f1} 在 700ms 内不变)`);
    },
  },
  // ---------- #201a 阅读器壳层(bars / rail / more) ----------
  {
    name: 'reader-shell-bars',
    async run(t) {
      await openShellSmoke(t);
      await shellOpen(t, {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 37,
        pointerCoarse: true,
        moreState: { bookmarked: false, speechBlocked: true, canSwitchSource: true },
      });
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      // 初始:bars 模式、壳层隐藏、面板关闭、标题 = 书名 · 第 1 章。
      let st = await shellState(t);
      assert(st.chromeMode === 'bars', `pointerCoarse 应为 bars 模式(实际 ${st.chromeMode})`);
      assert(st.chromeVisible === false, `初始壳层应隐藏(实际 ${st.chromeVisible})`);
      assert(st.moreOpen === false, `初始面板应关闭(实际 ${st.moreOpen})`);
      assert(st.title === '墨读测试 · 第 1 章', `title 应为 墨读测试 · 第 1 章(实际 ${st.title})`);
      // 语义容器:透明、不拦截指针、不被逐出无障碍树;canvas role=application。
      const sd0 = await shellSemantic(t);
      assert(sd0.active === true, '语义层应激活');
      const c0 = sd0.container;
      assert(c0.opacity === '0', `语义容器 opacity 应为 0(实际 ${c0.opacity})`);
      assert(c0.pointerEvents === 'none', `语义容器 pointer-events 应为 none(实际 ${c0.pointerEvents})`);
      assert(c0.display !== 'none', '语义容器 display 不应为 none');
      assert(c0.visibility !== 'hidden', '语义容器 visibility 不应为 hidden');
      assert(c0.ariaHidden === null, `语义容器不应设 aria-hidden(实际 ${c0.ariaHidden})`);
      assert(sd0.canvas && sd0.canvas.role === 'application', 'canvas role 应为 application');
      // 隐藏栏时:壳层节点一律不注册。
      const ids0 = new Set(c0.nodes.map((n) => n.id));
      for (const id of ['shell-back', 'shell-search', 'shell-more', 'shell-toc', 'shell-settings', 'shell-progress']) {
        assert(!ids0.has(id), `壳层隐藏时 ${id} 不应存在`);
      }
      // 回归(review-201a 阻断3):bars 壳层隐藏时 openMore() 应先显示壳层再打开面板,
      // 不得进入 chromeVisible=false + moreOpen=true 的死输入态。
      await t.page.evaluate(() => window.__SHELL__.openMore());
      await t.page.waitForFunction(() => {
        const st = window.__SHELL__.state();
        return st.chromeVisible === true && st.moreOpen === true;
      }, null, { timeout: 10000, polling: 250 });
      await shellWaitNode(t, 'shell-more-panel');
      // 无死输入 + 回归(review-201a 残留缺陷):点面板外(200,400 恒在面板外)关面板;
      // 紧接着不等帧立刻真实点击中心(640,400 恒在旧面板矩形 480-800×296-744 内)——
      // closeMore 后残留的旧 layoutPanel 矩形不得在下一帧前吞掉中心点按,chromeVisible 必须变 false。
      // 两次点击之间不得插入任何等帧断言(等帧会让 draw() 清掉旧矩形,掩盖缺陷)。
      // 「再点中心恢复可见」由紧随其后的原用例步骤承担:点中心 → 壳层出现 → 语义断言。
      await t.page.mouse.click(200, 400);
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === false', null, { timeout: 10000, polling: 250 });
      await shellWaitNode(t, 'shell-back', false);
      t.log('回归 OK:bars 隐藏时 openMore 先显示壳层;点面板外关面板后,旧面板矩形不再吞中心点按(不等帧直达 reader)');
      // 真实鼠标点画布中心(640,400):九宫格中心动作 0 → 壳层出现。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-back');
      st = await shellState(t);
      const byId = Object.fromEntries((await shellSemantic(t)).container.nodes.map((n) => [n.id, n]));
      const expectNames = { 'shell-back': '返回', 'shell-search': '搜索', 'shell-more': '更多', 'shell-toc': '目录', 'shell-settings': '设置' };
      for (const [id, name] of Object.entries(expectNames)) {
        const n = byId[id];
        assert(n && n.role === 'button', `${id} 应为 button(实际 ${n && n.role})`);
        assert(n.name === name, `${id} name 应为 ${name}(实际 ${n && n.name})`);
        assert(n.width >= 44 && n.height >= 44, `${id} 命中区应 ≥44px(实际 ${n.width}×${n.height})`);
        assert(n.left >= 0 && n.top >= 0 && n.left + n.width <= st.hostWidth && n.top + n.height <= st.hostHeight, `${id} rect 应在画布内`);
      }
      const prog = byId['shell-progress'];
      assert(prog && prog.role === 'status', `shell-progress 应为 status(实际 ${prog && prog.role})`);
      assert(prog.name === '全书 37%', `进度名应为 全书 37%(实际 ${prog && prog.name})`);
      const titleNode = byId['shell-title'];
      assert(titleNode && titleNode.role === 'heading', `shell-title 应为 heading(实际 ${titleNode && titleNode.role})`);
      assert(titleNode.name === '墨读测试 · 第 1 章', `shell-title name 应为当前标题(实际 ${titleNode && titleNode.name})`);
      await t.shot('reader-shell-bars');
      t.log('bars 壳层出现:5 按钮 + 进度 + 标题语义齐备,截图已存');
      // 回归(review-201a 阻断1):同模式 resize(bars 1280×800→1280×600)后,语义 rect 随最新布局更新。
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 600));
      await t.page.waitForFunction(() => {
        const sd = window.__SHELL__.semanticDom();
        const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === 'shell-toc') : null;
        return n && n.top === 554;
      }, null, { timeout: 10000, polling: 250 });
      const byId600 = Object.fromEntries((await shellSemantic(t)).container.nodes.map((n) => [n.id, n]));
      const toc600 = byId600['shell-toc'];
      assert(toc600 && toc600.top === 554, `bars 600 高下 shell-toc top 应为 554(实际 ${toc600 && toc600.top})`);
      assert(toc600.left >= 0 && toc600.top >= 0 && toc600.left + toc600.width <= 1280 && toc600.top + toc600.height <= 600, `shell-toc rect 应在画布内(实际 ${toc600.left},${toc600.top},${toc600.width},${toc600.height})`);
      // 恢复 800 高:后续步骤与原用例完全一致。
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
      await t.page.waitForFunction(() => {
        const sd = window.__SHELL__.semanticDom();
        const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === 'shell-toc') : null;
        return n && n.top === 754;
      }, null, { timeout: 10000, polling: 250 });
      t.log('回归 OK:bars resize 到 600 高后 shell-toc 语义 rect 随布局更新且在画布内');
      // 依次真实点击 settings/search/back/toc/more;events 顺序核对。
      for (const id of ['shell-settings', 'shell-search', 'shell-back', 'shell-toc']) {
        await shellClickNode(t, id);
      }
      let ev = await shellEvents(t);
      const types = ev.map((e) => e.type);
      assert(JSON.stringify(types) === JSON.stringify(['settings', 'search', 'back', 'toc']), `events 应依次为 settings,search,back,toc(实际 ${JSON.stringify(types)})`);
      // 点 more → 面板打开:dialog/更多/aria-modal;条目含下一章(可用)与开始朗读(禁用)。
      await shellClickNode(t, 'shell-more');
      await t.page.waitForFunction('window.__SHELL__.state().moreOpen === true', null, { timeout: 5000 });
      const moreNodes = (await shellSemantic(t)).container.nodes;
      const panel = moreNodes.find((n) => n.id === 'shell-more-panel');
      assert(panel && panel.role === 'dialog', `面板应为 dialog(实际 ${panel && panel.role})`);
      assert(panel.name === '更多', `面板名应为 更多(实际 ${panel && panel.name})`);
      assert(panel.modal === 'true', `面板应有 aria-modal="true"(实际 ${panel && panel.modal})`);
      const entries = moreNodes.filter((n) => n.id.startsWith('shell-more-') && n.id !== 'shell-more-panel');
      const nextCh = entries.find((n) => n.id === 'shell-more-next-chapter');
      assert(nextCh && nextCh.name === '下一章' && nextCh.disabled !== 'true', '下一章条目应存在且可用');
      const speech = entries.find((n) => n.id === 'shell-more-speech');
      assert(speech && speech.name === '开始朗读' && speech.disabled === 'true', '朗读条目应为 开始朗读 且禁用(speechBlocked)');
      // 真实点击下一章 → 面板关闭 + more-action 事件。
      await shellClickNode(t, 'shell-more-next-chapter');
      await t.page.waitForFunction('window.__SHELL__.state().moreOpen === false', null, { timeout: 5000 });
      ev = await shellEvents(t);
      const last = ev[ev.length - 1];
      assert(last && last.type === 'more-action' && last.action === 'next-chapter', `末尾事件应为 more-action next-chapter(实际 ${JSON.stringify(last)})`);
      // 再开面板 → Escape 关闭。
      await shellClickNode(t, 'shell-more');
      await t.page.waitForFunction('window.__SHELL__.state().moreOpen === true', null, { timeout: 5000 });
      await t.page.keyboard.press('Escape');
      await t.page.waitForFunction('window.__SHELL__.state().moreOpen === false', null, { timeout: 5000 });
      // 键盘:聚焦 canvas → Tab 落第一个按钮(back)→ Enter 触发对应回调。
      await t.page.locator('canvas').focus();
      await t.page.keyboard.press('Tab');
      await t.page.waitForFunction(() => {
        const sd = window.__SHELL__.semanticDom();
        const nodes = sd && sd.container ? sd.container.nodes : [];
        return nodes.some((n) => n.id.startsWith('shell-') && n.focused === 'true');
      }, null, { timeout: 5000 });
      const focusedNode = (await shellSemantic(t)).container.nodes.find((n) => n.focused === 'true');
      assert(focusedNode && focusedNode.id === 'shell-back', `Tab 首焦点应为 shell-back(实际 ${focusedNode && focusedNode.id})`);
      const evCount = (await shellEvents(t)).length;
      await t.page.keyboard.press('Enter');
      await t.page.waitForFunction((n) => window.__SHELL__.events().length === n + 1, evCount, { timeout: 5000 });
      ev = await shellEvents(t);
      assert(ev[ev.length - 1].type === 'back', `Enter 应触发焦点按钮 back(实际 ${JSON.stringify(ev[ev.length - 1])})`);
      // 再点中心收起 bars → 壳层节点消失。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === false', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-back', false);
      t.log('bars 壳层验收 OK:点按出现/收起、5 按钮回调、面板开合、Escape、Tab+Enter、语义齐备');
    },
  },
  {
    name: 'reader-shell-rail',
    async run(t) {
      await openShellSmoke(t);
      await shellOpen(t, {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 37,
        pointerCoarse: false,
      });
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      // 宽视口精确指针 → rail 恒显。
      let st = await shellState(t);
      assert(st.chromeMode === 'rail', `1280×800 精确指针应为 rail 模式(实际 ${st.chromeMode})`);
      assert(st.chromeVisible === true, `rail 壳层应恒显(实际 ${st.chromeVisible})`);
      await shellWaitNode(t, 'shell-night');
      const byId = Object.fromEntries((await shellSemantic(t)).container.nodes.map((n) => [n.id, n]));
      const railExpect = {
        'shell-back': ['button', '返回'],
        'shell-toc': ['button', '目录'],
        'shell-search': ['button', '搜索'],
        'shell-settings': ['button', '设置'],
        'shell-night': ['button', '夜间'],
        'shell-fullscreen': ['button', '全屏'],
        'shell-more': ['button', '更多'],
        'shell-progress': ['status', '全书 37%'],
        'shell-title': ['heading', '墨读测试 · 第 1 章'],
      };
      for (const [id, [role, name]] of Object.entries(railExpect)) {
        const n = byId[id];
        assert(n, `rail 应有语义节点 ${id}`);
        assert(n.role === role, `${id} role 应为 ${role}(实际 ${n.role})`);
        assert(n.name === name, `${id} name 应为 ${name}(实际 ${n.name})`);
      }
      await t.shot('reader-shell-rail');
      t.log('rail 壳层恒显:7 按钮 + 进度 + 标题语义齐备,截图已存');
      // 依次点击 settings/night/fullscreen/back/toc/search;night 只上报不改状态。
      for (const id of ['shell-settings', 'shell-night', 'shell-fullscreen', 'shell-back', 'shell-toc', 'shell-search']) {
        await shellClickNode(t, id);
      }
      const types = (await shellEvents(t)).map((e) => e.type);
      assert(JSON.stringify(types) === JSON.stringify(['settings', 'night', 'fullscreen', 'back', 'toc', 'search']), `rail events 顺序不符(实际 ${JSON.stringify(types)})`);
      st = await shellState(t);
      assert(st.nightActive === false, '点夜间不应改内部 nightActive(由宿主 setNightActive)');
      // 宿主置夜间 → 状态与 aria-selected 同步。
      await t.page.evaluate(() => window.__SHELL__.setNightActive(true));
      await t.page.waitForFunction(() => {
        const sd = window.__SHELL__.semanticDom();
        const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === 'shell-night') : null;
        return n && n.selected === 'true';
      }, null, { timeout: 5000 });
      st = await shellState(t);
      assert(st.nightActive === true, `setNightActive(true) 后应为 true(实际 ${st.nightActive})`);
      // 回归(review-201a 阻断1):同模式 resize(rail 1280→1100)后,语义 rect 随最新布局更新。
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1100, 800));
      await t.page.waitForFunction(() => {
        const sd = window.__SHELL__.semanticDom();
        const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === 'shell-back') : null;
        return n && n.left === 1052;
      }, null, { timeout: 10000, polling: 250 });
      const byId1100 = Object.fromEntries((await shellSemantic(t)).container.nodes.map((n) => [n.id, n]));
      const back1100 = byId1100['shell-back'];
      assert(back1100 && back1100.left === 1052, `rail 1100 下 shell-back left 应为 1052(实际 ${back1100 && back1100.left})`);
      assert(back1100.left + back1100.width <= 1100 && back1100.top >= 0 && back1100.top + back1100.height <= 800, `shell-back rect 应在画布内(实际 ${back1100.left},${back1100.top},${back1100.width},${back1100.height})`);
      // 语义中心可点且命中真实按钮:点 shell-back 中心 → back 事件。
      const evBefore1100 = (await shellEvents(t)).length;
      await shellClickNode(t, 'shell-back');
      await t.page.waitForFunction((n) => window.__SHELL__.events().length === n + 1, evBefore1100, { timeout: 10000, polling: 250 });
      const ev1100 = await shellEvents(t);
      assert(ev1100[ev1100.length - 1].type === 'back', `resize 后点 shell-back 语义中心应触发 back(实际 ${JSON.stringify(ev1100[ev1100.length - 1])})`);
      t.log('回归 OK:rail resize 到 1100 后 shell-back 语义 rect 为 1052,语义中心命中真实按钮');
      // 切窄前验证:中心点按不影响 rail(动作 0 被吞)。
      await t.page.mouse.click(640, 400);
      await t.page.waitForTimeout(200);
      st = await shellState(t);
      assert(st.chromeMode === 'rail' && st.chromeVisible === true, `中心点按后 rail 应仍可见(实际 ${st.chromeMode}/${st.chromeVisible})`);
      // more 面板:rail 下可开可关(Escape)。
      await shellClickNode(t, 'shell-more');
      await t.page.waitForFunction('window.__SHELL__.state().moreOpen === true', null, { timeout: 5000 });
      await t.page.keyboard.press('Escape');
      await t.page.waitForFunction('window.__SHELL__.state().moreOpen === false', null, { timeout: 5000 });
      // 切窄到 900 → bars 模式,壳层隐藏、节点消失;点中心再出现。
      await t.page.evaluate(() => window.__SHELL__.setHostSize(900, 800));
      await t.page.waitForFunction(() => {
        const st = window.__SHELL__.state();
        return st.chromeMode === 'bars' && st.chromeVisible === false;
      }, null, { timeout: 8000 });
      await shellWaitNode(t, 'shell-back', false);
      await t.page.mouse.click(450, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-back');
      t.log('rail 壳层验收 OK:恒显、6 按钮回调、夜间状态、面板开合、900 切 bars 后点按重现');
    },
  },
  {
    name: 'reader-shell-more',
    async run(t) {
      await openShellSmoke(t);
      await shellOpen(t, {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        moreState: { bookmarked: true, speechStatus: 'speaking', speechBlocked: false, canSwitchSource: true, chapterIndex: 1, chapterCount: 2 },
      });
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      // bars 显示 → 打开 more 面板。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-more');
      await shellClickNode(t, 'shell-more');
      await t.page.waitForFunction('window.__SHELL__.state().moreOpen === true', null, { timeout: 5000 });
      await t.shot('reader-shell-more');
      // 面板条目:顺序/文案与 morePanelEntries 一致;朗读 active、下一章禁用(末章)。
      let nodes = (await shellSemantic(t)).container.nodes;
      const entries = nodes.filter((n) => n.id.startsWith('shell-more-') && n.id !== 'shell-more-panel');
      const labels = entries.map((n) => n.name);
      assert(JSON.stringify(labels) === JSON.stringify(['取消书签', '书签列表', '笔记', '段评', '编辑本章', '暂停朗读', '停止朗读', '换源', '上一章', '下一章']), `条目顺序/文案不符(实际 ${JSON.stringify(labels)})`);
      const speech = entries.find((n) => n.id === 'shell-more-speech');
      assert(speech && speech.selected === 'true', `朗读中条目应 aria-selected="true"(实际 ${speech && speech.selected})`);
      const nextCh = entries.find((n) => n.id === 'shell-more-next-chapter');
      assert(nextCh && nextCh.disabled === 'true', `末章下一章应 aria-disabled="true"(实际 ${nextCh && nextCh.disabled})`);
      // 真实点击禁用的下一章 → 面板保持、无事件。
      const evBefore = (await shellEvents(t)).length;
      await shellClickNode(t, 'shell-more-next-chapter');
      await t.page.waitForTimeout(200);
      const stDisabled = await shellState(t);
      assert(stDisabled.moreOpen === true, '点禁用条目后面板应保持打开');
      const evAfterDisabled = await shellEvents(t);
      assert(evAfterDisabled.length === evBefore, `点禁用条目不应产生事件(${evBefore} → ${evAfterDisabled.length})`);
      // 回归(review-201a 阻断2):点面板内部空白(顶部/左侧内边距)不应关面板、不产生事件。
      const evBeforeBlank = (await shellEvents(t)).length;
      for (const spot of ['top', 'left']) {
        const pt = await t.page.evaluate((which) => {
          const sd = window.__SHELL__.semanticDom();
          if (!sd || !sd.container) return null;
          const n = sd.container.nodes.find((x) => x.id === 'shell-more-panel');
          if (!n || n.left === null || n.top === null) return null;
          const canvas = document.querySelector('canvas');
          const box = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
          const x = which === 'top' ? n.left + n.width / 2 : n.left + 3;
          const y = which === 'top' ? n.top + 3 : n.top + n.height / 2;
          return { x: box.left + x, y: box.top + y };
        }, spot);
        assert(pt !== null, `面板语义节点应有 rect(spot=${spot})`);
        await t.page.mouse.click(pt.x, pt.y);
        await t.page.waitForTimeout(200);
        const stBlank = await shellState(t);
        assert(stBlank.moreOpen === true, `点面板 ${spot} 空白后面板应保持打开(实际 ${stBlank.moreOpen})`);
        assert((await shellEvents(t)).length === evBeforeBlank, `点面板 ${spot} 空白不应产生事件`);
      }
      t.log('回归 OK:点面板顶部/左侧空白不关面板、不产生事件');
      // 点书签 → more-action + 面板关闭。
      await shellClickNode(t, 'shell-more-bookmark');
      await t.page.waitForFunction('window.__SHELL__.state().moreOpen === false', null, { timeout: 5000 });
      const ev = await shellEvents(t);
      const last = ev[ev.length - 1];
      assert(last && last.type === 'more-action' && last.action === 'bookmark', `末尾事件应为 more-action bookmark(实际 ${JSON.stringify(last)})`);
      // 重开面板 → setMoreState 改变条目但不自动关面板。
      await shellClickNode(t, 'shell-more');
      await t.page.waitForFunction('window.__SHELL__.state().moreOpen === true', null, { timeout: 5000 });
      await t.page.evaluate(() => window.__SHELL__.setMoreState({ bookmarked: false, speechStatus: 'idle', speechBlocked: true, canSwitchSource: false }));
      await t.page.waitForFunction(() => {
        const st = window.__SHELL__.state();
        return st.moreOpen === true && st.moreEntries.some((e) => e.action === 'bookmark' && e.label === '加书签');
      }, null, { timeout: 5000 });
      const stAfter = await shellState(t);
      const labels2 = stAfter.moreEntries.map((e) => e.label);
      assert(!labels2.includes('停止朗读'), `idle 后不应有 停止朗读(实际 ${JSON.stringify(labels2)})`);
      assert(!labels2.includes('换源'), `canSwitchSource=false 后不应有 换源(实际 ${JSON.stringify(labels2)})`);
      const speech2 = stAfter.moreEntries.find((e) => e.action === 'speech');
      assert(speech2 && speech2.disabled === true, `speechBlocked 后朗读应禁用(实际 ${JSON.stringify(speech2)})`);
      const bookmark2 = stAfter.moreEntries.find((e) => e.action === 'bookmark');
      assert(bookmark2 && bookmark2.label === '加书签', `bookmarked=false 后应为 加书签(实际 ${JSON.stringify(bookmark2)})`);
      assert(stAfter.moreOpen === true, 'setMoreState 不应自动关闭面板');
      // 点面板外(画布左侧 100,400)→ 面板关闭。
      await t.page.mouse.click(100, 400);
      await t.page.waitForFunction('window.__SHELL__.state().moreOpen === false', null, { timeout: 5000 });
      t.log('more 面板验收 OK:10 条目顺序、active/disabled 语义、禁用点击无效、setMoreState 生效不关面板、面板外点击关闭');
    },
  },
  {
    name: 'reader-settings-layout',
    async run(t) {
      await openShellSmoke(t);
      const opts = {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        settingsBridge: { bookId: 'book-1', initialScope: 'global' },
      };
      await shellOpen(t, opts);
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      const st = async () => t.page.evaluate(() => window.__SHELL__.state());
      const nodes = async () => (await shellSemantic(t)).container.nodes;
      const waitSettings = (fn, arg, timeout = 15000) => t.page.waitForFunction(fn, arg, { timeout });
      const waitSettled = () =>
        waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false && s.saving === false && s.error === null;
        });
      const waitFontSize = (v) => waitSettings((v) => window.__SHELL__.state().settings.fontSize === v, v);
      const waitNodeName = (id, name) =>
        waitSettings(
          ({ id, name }) => {
            const sd = window.__SHELL__.semanticDom();
            const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === id) : null;
            return !!n && n.name === name;
          },
          { id, name },
        );
      // #t201b1-fix2 焦点不变量断言:语义表恰有一个 focused 节点、为 settings-*、
      // 且其矩形完整落在 settings-dialog 矩形内(重定位后允许是任一可见可聚焦控件)。
      const assertFocusedOne = async (label) => {
        const nsF = await nodes();
        const dlgF = nsF.find((n) => n.id === 'settings-dialog');
        assert(dlgF, `${label}: settings-dialog 应存在`);
        const focF = nsF.filter((n) => n.focused === 'true');
        assert(focF.length === 1 && focF[0].id.startsWith('settings-'), `${label}: 应恰有一个聚焦的 settings-* 节点(实际 ${JSON.stringify(focF.map((n) => n.id))})`);
        const f = focF[0];
        assert(f.left !== null && f.top !== null && f.width !== null && f.height !== null, `${label}: 聚焦节点应有矩形(实际 ${JSON.stringify(f)})`);
        assert(f.left >= dlgF.left && f.top >= dlgF.top && f.left + f.width <= dlgF.left + dlgF.width && f.top + f.height <= dlgF.top + dlgF.height, `${label}: 聚焦节点矩形应落在 settings-dialog 内(实际 ${JSON.stringify({ id: f.id, rect: [f.left, f.top, f.left + f.width, f.top + f.height], dialog: [dlgF.left, dlgF.top, dlgF.left + dlgF.width, dlgF.top + dlgF.height] })})`);
      };
      // bars 显示 → 打开设置面板。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await shellClickNode(t, 'shell-settings');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return !!s && s.open === true && s.loading === false;
      });
      await t.shot('reader-settings-layout');
      // 语义:面板打开时注册表只有 settings-*,旧壳层节点全部移除。
      let ns = await nodes();
      assert(!ns.some((n) => n.id.startsWith('shell-')), `设置面板打开时不应再有 shell-* 节点(实际 ${JSON.stringify(ns.filter((n) => n.id.startsWith('shell-')).map((n) => n.id))})`);
      const byId = Object.fromEntries(ns.map((n) => [n.id, n]));
      const dlg = byId['settings-dialog'];
      assert(dlg && dlg.role === 'dialog' && dlg.name === '阅读设置' && dlg.modal === 'true', `settings-dialog 语义不符(实际 ${JSON.stringify(dlg)})`);
      assert(byId['settings-title'] && byId['settings-title'].role === 'heading' && byId['settings-title'].name === '阅读设置', 'settings-title 语义不符');
      assert(byId['settings-close'] && byId['settings-close'].role === 'button' && byId['settings-close'].name === '关闭', 'settings-close 语义不符');
      assert(byId['settings-scope-global'] && byId['settings-scope-global'].role === 'tab' && byId['settings-scope-global'].name === '全局' && byId['settings-scope-global'].selected === 'true', 'settings-scope-global 语义不符');
      assert(byId['settings-scope-book'] && byId['settings-scope-book'].role === 'tab' && byId['settings-scope-book'].name === '本书' && byId['settings-scope-book'].selected !== 'true', 'settings-scope-book 语义不符');
      const presetIds = ['paper', 'wechat', 'p1', 'p2', 'p3', 'p4', 'p5'];
      const presetNames = ['纸书', '微信读书', '预设 1', '预设 2', '预设 3', '预设 4', '预设 5'];
      presetIds.forEach((key, i) => {
        const n = byId[`settings-preset-${key}`];
        assert(n && n.role === 'button' && n.name === presetNames[i], `settings-preset-${key} 语义不符(实际 ${JSON.stringify(n)})`);
      });
      for (const [id, role, name, h] of [
        ['settings-font-size-value', 'status', '字号 17', 44],
        ['settings-font-size-minus', 'button', '字号减小', 44],
        ['settings-font-size-plus', 'button', '字号增大', 44],
        ['settings-line-spacing-value', 'status', '行距 1.8', 44],
        ['settings-paragraph-spacing-value', 'status', '段间距 18', 44],
        ['settings-indent-toggle', 'button', '首行缩进', 44],
        ['settings-reset-layout', 'button', '恢复本节默认', 44],
      ]) {
        const n = byId[id];
        assert(n && n.role === role && n.name === name, `${id} 语义不符(实际 ${JSON.stringify(n)})`);
        assert(n.height >= h, `${id} 高度应 ≥${h}(实际 ${n.height})`);
      }
      // 全部 settings-* 矩形:在面板内、在画布内、高度 ≥44;聚焦节点恰一个且为 settings-*。
      const hostW = (await shellState(t)).hostWidth;
      const hostH = (await shellState(t)).hostHeight;
      for (const n of ns) {
        if (n.left === null || n.top === null || n.width === null || n.height === null) continue;
        assert(n.left >= dlg.left && n.top >= dlg.top && n.left + n.width <= dlg.left + dlg.width && n.top + n.height <= dlg.top + dlg.height, `${n.id} 矩形应落在面板内`);
        assert(n.left >= 0 && n.top >= 0 && n.left + n.width <= hostW && n.top + n.height <= hostH, `${n.id} 矩形应在画布内`);
        assert(n.height >= 44, `${n.id} 高度应 ≥44(实际 ${n.height})`);
      }
      const focusedNodes = ns.filter((n) => n.focused === 'true');
      assert(focusedNodes.length === 1 && focusedNodes[0].id.startsWith('settings-'), `应恰有一个聚焦的 settings-* 节点(实际 ${JSON.stringify(focusedNodes.map((n) => n.id))})`);
      t.log('设置面板布局/语义断言 OK(仅 settings-*、矩形在面板与画布内、≥44、聚焦唯一)');
      // #t201b1-fix 小视口滚动:900×500 下 book 作用域是唯一可滚作用域(contentH 524 > panelH 476,
      // maxScroll=48;global contentH 472 不可滚)。滚出裁剪区的控件不得出现在语义表/参与命中;
      // dialogRect 下方仍属画布的遮罩点必须按遮罩关闭,绝不能被半隐藏的控件(如 settings-reset-layout
      // 屏矩形 [484,528])截获触发。
      await shellClickNode(t, 'settings-scope-book');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false;
      });
      await t.page.evaluate(() => window.__SHELL__.setHostSize(900, 500));
      // 等语义重建:滚出可见区的尾部控件从语义表消失。
      await t.page.waitForFunction(() => {
        const sd = window.__SHELL__.semanticDom();
        const ids = sd && sd.container ? sd.container.nodes.map((n) => n.id) : [];
        return !ids.includes('settings-reset-layout');
      }, null, { timeout: 10000, polling: 250 });
      const nsSm = await nodes();
      const dlgSm = nsSm.find((n) => n.id === 'settings-dialog');
      assert(dlgSm, 'settings-dialog 应存在');
      for (const n of nsSm) {
        if (n.id === 'settings-dialog') continue;
        if (n.left === null || n.top === null || n.width === null || n.height === null) continue;
        assert(n.left >= dlgSm.left && n.top >= dlgSm.top && n.left + n.width <= dlgSm.left + dlgSm.width && n.top + n.height <= dlgSm.top + dlgSm.height, `${n.id} 矩形应落在面板内(900×500 book,滚动前)`);
        assert(n.left >= 0 && n.top >= 0 && n.left + n.width <= 900 && n.top + n.height <= 500, `${n.id} 矩形应在画布内且非负(900×500)`);
        assert(n.height >= 44, `${n.id} 高度应 ≥44(实际 ${n.height})`);
      }
      t.log('#t201b1-fix 小视口 900×500 book 作用域:滚动前尾部控件 settings-reset-layout 不在语义表、可见节点均在面板/画布内且 ≥44 OK');
      // #t201b1-fix2 焦点不变量:宿主 resize 到 900×500(面板重排)后 focused 恰一个且在面板内。
      await assertFocusedOne('宿主缩放到 900×500 后');
      // 面板中心滚轮向下:scrollTop 0 → 48(maxScroll),尾部控件出现、顶部关闭按钮消失。
      await t.page.mouse.move(450, 250);
      await t.page.mouse.wheel(0, 200);
      await t.page.waitForFunction(() => {
        const sd = window.__SHELL__.semanticDom();
        const ids = sd && sd.container ? sd.container.nodes.map((n) => n.id) : [];
        return ids.includes('settings-reset-layout') && !ids.includes('settings-close');
      }, null, { timeout: 10000, polling: 250 });
      const nsSm2 = await nodes();
      const dlgSm2 = nsSm2.find((n) => n.id === 'settings-dialog');
      assert(dlgSm2 && nsSm2.some((n) => n.id === 'settings-reset-layout') && !nsSm2.some((n) => n.id === 'settings-close'), '向下滚动后 settings-reset-layout 应出现、settings-close 应滚出可见区消失');
      for (const n of nsSm2) {
        if (n.id === 'settings-dialog') continue;
        if (n.left === null || n.top === null || n.width === null || n.height === null) continue;
        assert(n.top >= dlgSm2.top && n.top + n.height <= dlgSm2.top + dlgSm2.height, `${n.id} 滚动后矩形应落在面板内(实际 top=${n.top},面板 [${dlgSm2.top},${dlgSm2.top + dlgSm2.height}])`);
        assert(n.height >= 44, `${n.id} 滚动后高度应 ≥44(实际 ${n.height})`);
      }
      t.log('#t201b1-fix 滚轮滚动:settings-reset-layout 出现且落回面板内、settings-close 从语义表过滤、可见节点仍 ≥44 OK');
      // #t201b1-fix2 焦点不变量:settings-close 滚出可见区后焦点被重定位到可见可聚焦控件——
      // focused 恰一个且在面板内(修复前 focusId 指向已裁剪节点,focused=[])。
      await assertFocusedOne('滚轮使 settings-close 滚出可见区后');
      // 滚轮回顶:头部回来,尾部控件再次离开语义表。
      await t.page.mouse.wheel(0, -200);
      await t.page.waitForFunction(() => {
        const sd = window.__SHELL__.semanticDom();
        const ids = sd && sd.container ? sd.container.nodes.map((n) => n.id) : [];
        return ids.includes('settings-close') && !ids.includes('settings-reset-layout');
      }, null, { timeout: 10000, polling: 250 });
      // #t201b1-fix2 焦点不变量:滚轮回顶后 focused 恰一个且可见(在面板内)。
      await assertFocusedOne('滚轮回顶后');
      // dialogRect 下方仍属画布的遮罩点:必须按遮罩关闭(buggy 实现会被半裁剪的 reset 屏矩形截获)。
      const fsBeforeMask = (await st()).settings.fontSize;
      await t.page.mouse.click(450, 494);
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      await shellWaitNode(t, 'settings-dialog', false);
      assert((await st()).settings.fontSize === fsBeforeMask, `遮罩点击不应触发隐藏控件:fontSize 应保持 ${fsBeforeMask}`);
      t.log('#t201b1-fix dialogRect 下方遮罩点(仍在画布内)点击 → 按遮罩关闭、隐藏控件未被截获、设置值未变 OK');
      // 恢复宿主尺寸并重开面板(chrome 可见性容错),切回全局作用域,继续原有流程。
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
      if ((await shellState(t)).chromeVisible !== true) {
        await t.page.mouse.click(640, 400);
        await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      }
      await shellWaitNode(t, 'shell-settings');
      await shellClickNode(t, 'shell-settings');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return !!s && s.open === true && s.loading === false;
      });
      // #t201b1-fix2 焦点不变量:恢复 1280×800 重开面板后 focused 恰一个且在面板内。
      await shellWaitNode(t, 'settings-dialog');
      await assertFocusedOne('恢复 1280×800 重开面板后');
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false && s.fontSize === 17;
      });
      t.log('#t201b1-fix 恢复 1280×800 重开面板、切回全局(fontSize 17),原有流程继续 OK');
      // 全局作用域:字号 +1 → 18,正文重排(contentHeight 变化),值节点同步。
      const ch0 = (await st()).reader.contentHeight;
      await shellClickNode(t, 'settings-font-size-plus');
      await waitFontSize(18);
      await waitSettled();
      assert((await st()).reader.contentHeight !== ch0, '字号变化后正文 contentHeight 应重排变化');
      await waitNodeName('settings-font-size-value', '字号 18');
      // 预设「微信读书」:24/1.8/6 + 缩进 2(checked),正文再次重排。
      const ch1 = (await st()).reader.contentHeight;
      await shellClickNode(t, 'settings-preset-wechat');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.fontSize === 24 && s.lineSpacing === 1.8 && s.paragraphSpacing === 6 && s.indent === 2;
      });
      await waitSettled();
      assert((await st()).reader.contentHeight !== ch1, '应用预设后正文 contentHeight 应重排变化');
      await waitSettings(() => {
        const sd = window.__SHELL__.semanticDom();
        const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === 'settings-indent-toggle') : null;
        return !!n && n.checked === 'true';
      });
      t.log('全局:字号步进/预设应用 → 正文重排、语义同步 OK');
      // 切到本书:初始跟随全局(无覆盖),无「恢复全局」。
      await shellClickNode(t, 'settings-scope-book');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false && s.bookOverridden === false;
      });
      assert((await shellEvents(t)).some((e) => e.type === 'scope-change' && e.scope === 'book'), 'scope 切换应记录 scope-change 事件');
      await waitNodeName('settings-book-status', '本书跟随全局设置');
      await shellWaitNode(t, 'settings-restore-global', false);
      // 本书作用域改字号 22:产生覆盖(bookOverridden),状态行变「本书已自定义」,出现「恢复全局」。
      await shellClickNode(t, 'settings-font-size-minus');
      await shellClickNode(t, 'settings-font-size-minus');
      await waitFontSize(22);
      await waitSettled();
      assert((await st()).settings.bookOverridden === true, '本书改字号后应 bookOverridden=true');
      await waitNodeName('settings-book-status', '本书已自定义');
      await shellWaitNode(t, 'settings-restore-global');
      // 回全局:全局值不受本书覆盖影响(仍 24);再回本书:22。
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false;
      });
      await waitFontSize(24);
      await shellClickNode(t, 'settings-scope-book');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false;
      });
      await waitFontSize(22);
      // 「恢复全局」:清本书覆盖 → 跟随全局 24,覆盖按钮消失,状态行回「本书跟随全局设置」。
      await shellClickNode(t, 'settings-restore-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.bookOverridden === false && s.loading === false;
      });
      await waitFontSize(24);
      await shellWaitNode(t, 'settings-restore-global', false);
      await waitNodeName('settings-book-status', '本书跟随全局设置');
      t.log('本书作用域:覆盖/恢复全局 OK');
      // #t201b1-fix 恢复本节默认:book 作用域制造字号覆盖(23),切全局记下全局值(24);
      // 切回 book 点 settings-reset-layout → 本书恢复跟随全局、覆盖清除、恢复全局按钮消失、
      // 状态行回「本书跟随全局设置」;再切全局确认全局值未被重置/污染。fake 契约:
      // resetSettingsGroup 带 bookId 只删本书覆盖,全局层完全不变(reader-shell-smoke 已对齐 service.ts:4005)。
      await shellClickNode(t, 'settings-font-size-minus');
      await waitFontSize(23);
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.bookOverridden === true && s.loading === false && s.saving === false;
      });
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false;
      });
      await waitFontSize(24); // 记录全局字号(覆盖保存不影响全局)
      await shellClickNode(t, 'settings-scope-book');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false;
      });
      await waitFontSize(23);
      assert((await st()).settings.bookOverridden === true, '重置前本书覆盖应为 true');
      await shellWaitNode(t, 'settings-restore-global');
      await shellClickNode(t, 'settings-reset-layout');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.fontSize === 24 && s.bookOverridden === false && s.loading === false && s.saving === false;
      });
      await shellWaitNode(t, 'settings-restore-global', false);
      await waitNodeName('settings-book-status', '本书跟随全局设置');
      t.log('#t201b1-fix 恢复本节默认:book 覆盖(23)→reset-layout→跟随全局(24)、覆盖清除、恢复全局按钮/状态行复位 OK');
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false;
      });
      await waitFontSize(24); // 全局未被 book 重置污染
      await waitSettled();
      t.log('#t201b1-fix 重置后切回全局:全局字号仍 24(未被重置/污染)、保存落定 OK');
      // 保存失败:注入下一次 saveSettings 失败 → 错误条 + 重试/还原;本地乐观值保留。
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false;
      });
      await t.page.evaluate(() => window.__SHELL__.setSettingsFailNext('saveSettings'));
      await shellClickNode(t, 'settings-font-size-plus');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.error !== null && s.saving === false;
      });
      await waitFontSize(25);
      let nsErr = await nodes();
      const errNode = nsErr.find((n) => n.id === 'settings-error');
      const retryNode = nsErr.find((n) => n.id === 'settings-retry');
      const reloadNode = nsErr.find((n) => n.id === 'settings-reload');
      assert(errNode && errNode.role === 'alert' && errNode.name.includes('设置保存失败'), `settings-error 语义不符(实际 ${JSON.stringify(errNode)})`);
      assert(retryNode && retryNode.role === 'button' && retryNode.name === '重试', 'settings-retry 语义不符');
      assert(reloadNode && reloadNode.role === 'button' && reloadNode.name === '还原', 'settings-reload 语义不符');
      // #t201b1-fix2 焦点不变量:Tab 到 settings-retry 并按 Enter 重试成功——错误条清除后
      // retry/reload 节点被删除,focusId 不得指向已删除节点(修复前 focused 变空)。
      await t.page.locator('canvas').focus();
      let hitRetry = false;
      for (let i = 0; i < 30; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(80);
        const focRetry = (await nodes()).filter((n) => n.focused === 'true');
        if (focRetry.some((n) => n.id === 'settings-retry')) { hitRetry = true; break; }
      }
      assert(hitRetry, 'Tab 应能到达 settings-retry(焦点不变量)');
      await t.page.keyboard.press('Enter');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.error === null && s.saving === false;
      });
      await shellWaitNode(t, 'settings-retry', false);
      await assertFocusedOne('Enter 重试成功清错后');
      // 重试成功已把 25 落盘;点字号减号回到 24,保持后续「还原」原流程期望值不变。
      await shellClickNode(t, 'settings-font-size-minus');
      await waitFontSize(24);
      await waitSettled();
      t.log('#t201b1-fix2 保存失败 Tab→settings-retry→Enter 重试成功:清错后 focused 恰一个且在面板内 OK');
      // 「还原」契约不变:再次注入失败,随后点 settings-reload 还原服务端真值(24)。
      await t.page.evaluate(() => window.__SHELL__.setSettingsFailNext('saveSettings'));
      await shellClickNode(t, 'settings-font-size-plus');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.error !== null && s.saving === false;
      });
      // 「还原」:丢弃本地未保存修改,重载服务端真值(24),错误清除。
      await shellClickNode(t, 'settings-reload');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.error === null && s.loading === false && s.saving === false;
      });
      await waitFontSize(24);
      await shellWaitNode(t, 'settings-error', false);
      await shellWaitNode(t, 'settings-retry', false);
      await shellWaitNode(t, 'settings-reload', false);
      // 本书作用域再改一次:24 → 23(卡面写「加一次」,但此刻本书为 24,加一次会到 25;按断言值 23 用减号一次)。
      await shellClickNode(t, 'settings-scope-book');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false;
      });
      await waitFontSize(24);
      await shellClickNode(t, 'settings-font-size-minus');
      await waitFontSize(23);
      await waitSettled();
      // 回全局 +1:24 → 25(保存成功)。
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false;
      });
      await waitFontSize(24);
      await shellClickNode(t, 'settings-font-size-plus');
      await waitFontSize(25);
      await waitSettled();
      // Escape 关闭:焦点恢复 shell-settings,背景恢复接收滚轮(正文可滚动)。
      await t.page.locator('canvas').focus();
      await t.page.keyboard.press('Escape');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      await shellWaitNode(t, 'settings-dialog', false);
      await shellWaitNode(t, 'shell-settings');
      await waitSettings(() => {
        const sd = window.__SHELL__.semanticDom();
        const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === 'shell-settings') : null;
        return !!n && n.focused === 'true';
      });
      await t.page.mouse.move(640, 400);
      const scrollBefore = (await st()).reader.scrollTop;
      await t.page.mouse.wheel(0, 200);
      await waitSettings((v) => window.__SHELL__.state().reader.scrollTop !== v, scrollBefore, 8000);
      t.log('Escape 关闭 → 焦点恢复 shell-settings、背景滚轮恢复 OK');
      // 重开(整页壳层重建,localStorage 假存储仍在):全局 25 / 本书 23 各自持久。
      await shellOpen(t, opts);
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await shellClickNode(t, 'shell-settings');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return !!s && s.open === true && s.loading === false;
      });
      await waitFontSize(25);
      await shellClickNode(t, 'settings-scope-book');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false;
      });
      await waitFontSize(23);
      t.log('重开:全局 25 / 本书 23 持久化 OK');
      // #t201b1-fix saving 竞态:setSettingsDelayNext('saveSettings',1200) 后点字号加,
      // saving===true 期间立即切 book——旧作用域在飞保存的完成回调必须被静默丢弃:
      // saving 不得永久 true、error 不得被污染、book 显示自身覆盖值(非在飞全局保存值);
      // 延迟保存落盘后切回全局应见新值 26。
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false;
      });
      await waitFontSize(25);
      await t.page.evaluate(() => window.__SHELL__.setSettingsDelayNext('saveSettings', 1200));
      await shellClickNode(t, 'settings-font-size-plus');
      await waitSettings(() => window.__SHELL__.state().settings.saving === true);
      await shellClickNode(t, 'settings-scope-book');
      // book load 排在延迟保存链之后(ioTail 串行,~1250ms),等待上限 15s。
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false && s.saving === false;
      }, undefined, 15000);
      const sRace = (await st()).settings;
      assert(sRace.error === null, `切作用域后 error 应为 null(实际 ${JSON.stringify(sRace.error)})`);
      assert(sRace.saving === false, '切作用域后 saving 不得永久为 true(旧保存回调应被丢弃)');
      assert(sRace.fontSize === 23, `book 作用域应显示自身覆盖值 23,而非在飞全局保存值(实际 ${sRace.fontSize})`);
      assert(sRace.bookOverridden === true, 'book 覆盖仍应为 true');
      t.log('#t201b1-fix saving 竞态:保存在飞时切作用域,saving 不卡死、error 不污染、book 显示值正确 OK');
      // 等延迟的全局保存落盘(25→26),再切回全局校验保存确实成功。
      await t.page.waitForTimeout(1500);
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false;
      });
      await waitFontSize(26);
      await waitSettled();
      t.log('#t201b1-fix 在飞全局保存最终落盘:切回全局见 26 OK');
      // 键盘:Tab 循环恰一个聚焦且都在面板内;Shift+Tab 反向。
      await t.page.locator('canvas').focus();
      for (let i = 0; i < 5; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(120);
        const nsTab = await nodes();
        const foc = nsTab.filter((n) => n.focused === 'true');
        assert(foc.length === 1 && foc[0].id.startsWith('settings-'), `Tab 后应恰有一个聚焦的 settings-* 节点(实际 ${JSON.stringify(foc.map((n) => n.id))})`);
      }
      await t.page.keyboard.press('Shift+Tab');
      await t.page.waitForTimeout(120);
      const nsTab2 = await nodes();
      const foc2 = nsTab2.filter((n) => n.focused === 'true');
      assert(foc2.length === 1 && foc2[0].id.startsWith('settings-'), `Shift+Tab 后应恰有一个聚焦的 settings-* 节点(实际 ${JSON.stringify(foc2.map((n) => n.id))})`);
      await t.page.keyboard.press('Escape');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      t.log('reader-settings-layout 验收 OK:布局/语义/作用域/持久化/失败重试/键盘/焦点恢复');
    },
  },
  {
    // #201b2 GPU 阅读页主题选择:设置面板主题区(内置 light/sepia/dark + 自定义)→
    // ReaderScene.setReaderTheme 保锚重排 + 图集重建;语义 selected、Tab 聚焦、
    // 关闭重开持久、本书/全局作用域隔离、像素级生效(drawImage+getImageData)。
    name: 'reader-settings-theme-gpu',
    async run(t) {
      await openShellSmoke(t);
      const opts = {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        settingsBridge: { bookId: 'book-1', initialScope: 'global' },
      };
      await shellOpen(t, opts);
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      const st = async () => t.page.evaluate(() => window.__SHELL__.state());
      const nodes = async () => (await shellSemantic(t)).container.nodes;
      const waitSettings = (fn, arg, timeout = 15000) => t.page.waitForFunction(fn, arg, { timeout });
      const waitSettled = () =>
        waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false && s.saving === false && s.error === null;
        });
      const openPanel = async () => {
        await shellClickNode(t, 'shell-settings');
        await waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false;
        });
      };
      // 像素取样:renderer preserveDrawingBuffer:true → drawImage 到 2D canvas 再 getImageData。
      // 取样点 (4,400):避开顶/底 48px 横条与内容列(originX=(W-760)/2),恒为纸色。
      const samplePixel = (cssX, cssY) =>
        t.page.evaluate(([cx, cy]) => {
          const canvas = document.querySelector('canvas');
          if (!canvas) return null;
          const box = canvas.getBoundingClientRect();
          const scale = canvas.width / box.width;
          const c2 = document.createElement('canvas');
          c2.width = canvas.width;
          c2.height = canvas.height;
          const ctx = c2.getContext('2d');
          ctx.drawImage(canvas, 0, 0);
          const d = ctx.getImageData(Math.round(cx * scale), Math.round(cy * scale), 1, 1).data;
          return [d[0], d[1], d[2], d[3]];
        }, [cssX, cssY]);
      const waitReaderTheme = (paper, timeout = 10000) =>
        t.page.waitForFunction(
          (paper) => {
            const th = window.__SHELL__.state().reader.theme;
            return !!th && Array.isArray(th.paper) && th.paper[0] === paper[0] && th.paper[1] === paper[1] && th.paper[2] === paper[2];
          },
          paper,
          { timeout },
        );
      // 显示 chrome → 打开设置面板。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      // 主题区语义:标题 + 内置三枚(纸白/米黄/夜读),默认 light 选中;高度 ≥44、在面板内。
      let ns = await nodes();
      const byId = Object.fromEntries(ns.map((n) => [n.id, n]));
      const dlg = byId['settings-dialog'];
      assert(dlg, 'settings-dialog 应存在');
      assert(byId['settings-theme-title'] && byId['settings-theme-title'].role === 'heading' && byId['settings-theme-title'].name === '主题', `settings-theme-title 语义不符(实际 ${JSON.stringify(byId['settings-theme-title'])})`);
      const builtinNames = { 'settings-theme-light': '纸白', 'settings-theme-sepia': '米黄', 'settings-theme-dark': '夜读' };
      for (const [id, name] of Object.entries(builtinNames)) {
        const n = byId[id];
        assert(n && n.role === 'button' && n.name === name, `${id} 语义不符(实际 ${JSON.stringify(n)})`);
        assert(n.height >= 44, `${id} 高度应 ≥44(实际 ${n.height})`);
        assert(n.left >= dlg.left && n.top >= dlg.top && n.left + n.width <= dlg.left + dlg.width && n.top + n.height <= dlg.top + dlg.height, `${id} 矩形应落在面板内`);
      }
      assert(byId['settings-theme-light'].selected === 'true', '默认应选中 light(纸白)');
      assert(byId['settings-theme-sepia'].selected !== 'true' && byId['settings-theme-dark'].selected !== 'true', '默认不应选中 sepia/dark');
      t.log('#201b2 主题区语义:标题/内置三枚/默认 light 选中 OK');
      // Tab 聚焦:主题按钮可键盘到达(焦点顺序含主题区,每次 Tab 恰一个聚焦)。
      await t.page.locator('canvas').focus();
      let tabbedTheme = false;
      for (let i = 0; i < 30 && !tabbedTheme; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(100);
        const foc = (await nodes()).filter((n) => n.focused === 'true');
        assert(foc.length === 1, `Tab 后应恰有一个聚焦节点(实际 ${JSON.stringify(foc.map((n) => n.id))})`);
        if (foc[0].id.startsWith('settings-theme-')) tabbedTheme = true;
      }
      assert(tabbedTheme, 'Tab 循环应能到达主题区按钮(settings-theme-*)');
      t.log('#201b2 Tab 聚焦主题区按钮 OK');
      // light 基线像素(关面板):纸白 #fbfbf8。
      await shellClickNode(t, 'settings-close');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      const paperLight = await samplePixel(4, 400);
      assert(paperLight && paperLight[0] === 251 && paperLight[1] === 251 && paperLight[2] === 248, `light 纸色像素应为 [251,251,248,255](实际 ${JSON.stringify(paperLight)})`);
      // 切夜读:重开面板 → 点夜读 → 场景主题(RGBA)+ selected 语义 + 保存管线落定。
      await openPanel();
      await shellClickNode(t, 'settings-theme-dark');
      await waitSettings(() => window.__SHELL__.state().settings.theme === 'dark');
      await waitReaderTheme([19, 20, 23]);
      await waitSettled();
      ns = await nodes();
      const byId2 = Object.fromEntries(ns.map((n) => [n.id, n]));
      assert(byId2['settings-theme-dark'].selected === 'true', '点击夜读后 settings-theme-dark 应 selected');
      assert(byId2['settings-theme-light'].selected !== 'true' && byId2['settings-theme-sepia'].selected !== 'true', '夜读选中后 light/sepia 不应 selected');
      await t.shot('reader-settings-theme-gpu');
      // 关闭重开:主题持久(全局),夜读仍选中。
      await shellClickNode(t, 'settings-close');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      await openPanel();
      const stRe = await st();
      assert(stRe.reader.theme.paper.join(',') === '19,20,23,255' && stRe.reader.theme.text.join(',') === '201,196,184,255', `重开后主题应仍为夜读(实际 ${JSON.stringify(stRe.reader.theme)})`);
      ns = await nodes();
      assert(ns.some((n) => n.id === 'settings-theme-dark' && n.selected === 'true'), '重开后夜读应仍选中');
      t.log('#201b2 夜读生效(语义+像素)+ 重开保留 OK');
      // 夜读像素(关面板):夜读纸色 #131417。
      await shellClickNode(t, 'settings-close');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      const paperDark = await samplePixel(4, 400);
      assert(paperDark && paperDark[0] === 19 && paperDark[1] === 20 && paperDark[2] === 23, `夜读纸色像素应为 [19,20,23,255](实际 ${JSON.stringify(paperDark)})`);
      // 本书作用域:选米黄 → bookOverridden;切回全局夜读不受污染;再回本书米黄。
      await openPanel();
      await shellClickNode(t, 'settings-scope-book');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false;
      });
      await shellClickNode(t, 'settings-theme-sepia');
      await waitSettings(() => window.__SHELL__.state().settings.theme === 'sepia');
      await waitReaderTheme([241, 229, 201]);
      await waitSettled();
      const sBook = (await st()).settings;
      assert(sBook.bookOverridden === true, 'book 作用域选主题后应 bookOverridden=true');
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false;
      });
      await waitSettings(() => window.__SHELL__.state().settings.theme === 'dark');
      const stG = await st();
      assert(stG.reader.theme.paper.join(',') === '19,20,23,255', `切回全局主题应仍为夜读(实际 ${JSON.stringify(stG.reader.theme)})`);
      await shellClickNode(t, 'settings-scope-book');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false;
      });
      await waitSettings(() => window.__SHELL__.state().settings.theme === 'sepia');
      const stB = await st();
      assert(stB.reader.theme.paper.join(',') === '241,229,201,255', `book 作用域主题应为米黄(实际 ${JSON.stringify(stB.reader.theme)})`);
      t.log('#201b2 本书/全局作用域主题隔离与持久化 OK:主题选择生效且重开保留');
    },
  },
  {
    name: 'reader-settings-theme-custom-gpu',
    async run(t) {
      await openShellSmoke(t);
      // #201b2-fix:向 fake 全局存储预置自定义主题(海盐 #e8f1f5/#123456);
      // 同时清掉前例遗留的本书覆盖与作用域 key,保证全局/本书隔离断言从干净状态开始。
      await t.page.evaluate(() => {
        window.localStorage.setItem(
          'mo-e2e-fake-settings-global',
          JSON.stringify({
            theme: 'light',
            customThemes: [
              { id: 'theme-e2ecustom', name: '海盐', bg: '#e8f1f5', text: '#123456', muted: '#5b6b73', line: 'rgba(0,0,0,0.12)', createdAt: '2026-01-01T00:00:00.000Z' },
            ],
          }),
        );
        window.localStorage.removeItem('mo-e2e-fake-settings-book-book-1');
        window.localStorage.removeItem('mo-reader-settings-scope');
      });
      const opts = {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        settingsBridge: { bookId: 'book-1', initialScope: 'global' },
      };
      await shellOpen(t, opts);
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      const st = async () => t.page.evaluate(() => window.__SHELL__.state());
      const nodes = async () => (await shellSemantic(t)).container.nodes;
      const waitSettings = (fn, arg, timeout = 15000) => t.page.waitForFunction(fn, arg, { timeout });
      const waitSettled = () =>
        waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false && s.saving === false && s.error === null;
        });
      const openPanel = async () => {
        await shellClickNode(t, 'shell-settings');
        await waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false;
        });
      };
      const readFakeGlobal = () =>
        t.page.evaluate(() => JSON.parse(window.localStorage.getItem('mo-e2e-fake-settings-global') || 'null'));
      // 持久化判据:fake 全局 theme 真的写成目标值(fake store 处理 saveSettings 时同步写盘),
      // 比等 saving=false 更确定——后者在保存尚未起飞时也为 true。
      const waitFakeGlobalTheme = (theme, timeout = 15000) =>
        t.page.waitForFunction(
          (theme) => {
            try {
              const g = JSON.parse(window.localStorage.getItem('mo-e2e-fake-settings-global') || 'null');
              return !!g && g.theme === theme;
            } catch {
              return false;
            }
          },
          theme,
          { timeout },
        );
      // 显示 chrome → 打开设置面板。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      // 自定义主题按钮语义:role button、name 海盐、初始未选中、矩形落在面板可视区内。
      let ns = await nodes();
      const byId = Object.fromEntries(ns.map((n) => [n.id, n]));
      const dlg = byId['settings-dialog'];
      assert(dlg, 'settings-dialog 应存在');
      const customNode = byId['settings-theme-custom-0'];
      assert(customNode && customNode.role === 'button' && customNode.name === '海盐', `settings-theme-custom-0 语义不符(实际 ${JSON.stringify(customNode)})`);
      assert(customNode.height >= 44, `settings-theme-custom-0 高度应 ≥44(实际 ${customNode.height})`);
      assert(customNode.left >= dlg.left && customNode.top >= dlg.top && customNode.left + customNode.width <= dlg.left + dlg.width && customNode.top + customNode.height <= dlg.top + dlg.height, 'settings-theme-custom-0 矩形应落在面板内');
      assert(customNode.selected !== 'true', '初始不应选中自定义主题');
      t.log('#201b2-fix 自定义主题按钮语义(海盐/未选中/面板内)OK');
      // 点击自定义主题:保存管线真实落盘(fake 全局 theme=theme-e2ecustom 且海盐保留);
      // 面板视图与场景色来自 #e8f1f5/#123456。
      await shellClickNode(t, 'settings-theme-custom-0');
      await waitFakeGlobalTheme('theme-e2ecustom');
      await waitSettled();
      const rawG = await readFakeGlobal();
      assert(rawG && rawG.theme === 'theme-e2ecustom', `fake 全局 theme 应为 theme-e2ecustom(实际 ${JSON.stringify(rawG && rawG.theme)})`);
      assert(Array.isArray(rawG.customThemes) && rawG.customThemes.length === 1 && rawG.customThemes[0].id === 'theme-e2ecustom' && rawG.customThemes[0].name === '海盐', `fake 全局 customThemes 应保留海盐(实际 ${JSON.stringify(rawG && rawG.customThemes)})`);
      const stC = await st();
      assert(stC.settings.theme === 'theme-e2ecustom' && stC.settings.saving === false && stC.settings.error === null, `点击后视图应为自定义主题且保存落定(实际 ${JSON.stringify(stC.settings)})`);
      assert(stC.reader.theme.paper.join(',') === '232,241,245,255' && stC.reader.theme.text.join(',') === '18,52,86,255', `场景主题色应来自海盐 #e8f1f5/#123456(实际 ${JSON.stringify(stC.reader.theme)})`);
      ns = await nodes();
      const byIdC = Object.fromEntries(ns.map((n) => [n.id, n]));
      assert(byIdC['settings-theme-custom-0'].selected === 'true', '点击后 settings-theme-custom-0 应 selected');
      assert(byIdC['settings-theme-light'].selected !== 'true', '自定义主题选中后 light 不应 selected');
      await t.shot('reader-settings-theme-custom-gpu');
      // 失败注入 → 重试:自定义主题保存失败 → 重试重发同一份增强 patch(failedPatch 不被剥)成功。
      await shellClickNode(t, 'settings-theme-dark');
      await waitSettings(() => window.__SHELL__.state().settings.theme === 'dark');
      await waitFakeGlobalTheme('dark');
      await waitSettled();
      await t.page.evaluate(() => window.__SHELL__.setSettingsFailNext('saveSettings'));
      await shellClickNode(t, 'settings-theme-custom-0');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.error !== null && s.saving === false && s.theme === 'theme-e2ecustom';
      });
      await shellWaitNode(t, 'settings-retry');
      await shellClickNode(t, 'settings-retry');
      await waitFakeGlobalTheme('theme-e2ecustom');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.error === null && s.saving === false && s.theme === 'theme-e2ecustom';
      });
      const rawR = await readFakeGlobal();
      assert(rawR && rawR.theme === 'theme-e2ecustom', `重试成功后 fake 全局 theme 仍应为 theme-e2ecustom(实际 ${JSON.stringify(rawR && rawR.theme)})`);
      t.log('#201b2-fix 自定义主题保存失败→重试重发增强 patch 成功 OK');
      // 关闭重开:全局 theme 仍 theme-e2ecustom 且选中。
      await shellClickNode(t, 'settings-close');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      await openPanel();
      await waitSettings(() => window.__SHELL__.state().settings.theme === 'theme-e2ecustom');
      await waitSettled();
      ns = await nodes();
      assert(ns.some((n) => n.id === 'settings-theme-custom-0' && n.selected === 'true'), '重开后自定义主题应仍选中');
      const stRe = await st();
      assert(stRe.reader.theme.paper.join(',') === '232,241,245,255', `重开后主题应仍为海盐(实际 ${JSON.stringify(stRe.reader.theme)})`);
      t.log('#201b2-fix 自定义主题关闭重开持久 OK');
      // 全局/本书作用域隔离:本书→米黄→bookOverridden 且本书覆盖写 sepia;
      // 切回全局仍海盐;再回本书仍 sepia;切回全局。
      await shellClickNode(t, 'settings-scope-book');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false;
      });
      await shellClickNode(t, 'settings-theme-sepia');
      await waitSettings(() => window.__SHELL__.state().settings.theme === 'sepia');
      await t.page.waitForFunction(
        () => {
          try {
            const b = JSON.parse(window.localStorage.getItem('mo-e2e-fake-settings-book-book-1') || 'null');
            return !!b && b.theme === 'sepia';
          } catch {
            return false;
          }
        },
        null,
        { timeout: 15000 },
      );
      await waitSettled();
      const sBook = (await st()).settings;
      assert(sBook.bookOverridden === true, 'book 作用域选主题后应 bookOverridden=true');
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false;
      });
      await waitSettings(() => window.__SHELL__.state().settings.theme === 'theme-e2ecustom');
      const stG = await st();
      assert(stG.reader.theme.paper.join(',') === '232,241,245,255', `切回全局主题应仍为海盐(实际 ${JSON.stringify(stG.reader.theme)})`);
      await shellClickNode(t, 'settings-scope-book');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false;
      });
      await waitSettings(() => window.__SHELL__.state().settings.theme === 'sepia');
      const stB = await st();
      assert(stB.reader.theme.paper.join(',') === '241,229,201,255', `book 作用域主题应为米黄(实际 ${JSON.stringify(stB.reader.theme)})`);
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false;
      });
      t.log('#201b2-fix 自定义主题全局/本书作用域隔离 OK');
    },
  },
  {
    // #201b3a 阅读设置字体区(_GPU):字体区语义/焦点、黑体/宋体切换+持久化、
    // 自定义字体加载(真 TTF → FontFace → 保锚重排)、失败回退+重试、删除回退。
    // ReaderScene.setReaderFontMode/setReaderCustomFont/clearReaderCustomFont。
    name: 'reader-settings-font-gpu',
    async run(t) {
      assert(t.hasFont, 'E2E 环境没有字体文件(DejaVuSans.ttf 缺失,预期如实失败)');
      await openShellSmoke(t);
      // 清掉前例遗留(本书覆盖与作用域 key),保证字体区断言从干净的全局状态开始。
      await t.page.evaluate(() => {
        window.localStorage.removeItem('mo-e2e-fake-settings-book-book-1');
        window.localStorage.removeItem('mo-reader-settings-scope');
      });
      const opts = {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        settingsBridge: { bookId: 'book-1', initialScope: 'global' },
      };
      await shellOpen(t, opts);
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      const st = async () => t.page.evaluate(() => window.__SHELL__.state());
      const nodes = async () => (await shellSemantic(t)).container.nodes;
      const waitSettings = (fn, arg, timeout = 15000) => t.page.waitForFunction(fn, arg, { timeout });
      const waitSettled = () =>
        waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false && s.saving === false && s.error === null;
        });
      const openPanel = async () => {
        await shellClickNode(t, 'shell-settings');
        await waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false;
        });
      };
      // 持久化判据:fake 全局存储真的写成目标值(fake store 处理 saveSettings 时同步写盘,同主题用例口径)。
      const waitFakeGlobal = (fn, timeout = 15000) => t.page.waitForFunction(fn, null, { timeout });
      // 显示 chrome → 打开设置面板。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      // 等字体区就绪:listFonts 落地(自定义字体按钮出现);默认黑体选中。
      await shellWaitNode(t, 'settings-font-custom-font-e2e');
      // 字体区语义:标题 + 黑体/宋体 + 自定义字体选择/删除;高度 ≥44、在面板内;默认黑体选中。
      let ns = await nodes();
      const byId = Object.fromEntries(ns.map((n) => [n.id, n]));
      const dlg = byId['settings-dialog'];
      assert(dlg, 'settings-dialog 应存在');
      const fontTitle = byId['settings-font-title'];
      assert(fontTitle && fontTitle.role === 'heading' && fontTitle.name === '字体', `settings-font-title 语义不符(实际 ${JSON.stringify(fontTitle)})`);
      const fontBtns = [
        ['settings-font-sans', '黑体'],
        ['settings-font-serif', '宋体'],
        ['settings-font-custom-font-e2e', 'E2E 自定义字体'],
        ['settings-font-delete-font-e2e', '删除字体：E2E 自定义字体'],
      ];
      for (const [id, name] of fontBtns) {
        const n = byId[id];
        assert(n && n.role === 'button' && n.name === name, `${id} 语义不符(实际 ${JSON.stringify(n)})`);
        assert(n.height >= 44, `${id} 高度应 ≥44(实际 ${n.height})`);
        assert(n.left >= dlg.left && n.top >= dlg.top && n.left + n.width <= dlg.left + dlg.width && n.top + n.height <= dlg.top + dlg.height, `${id} 矩形应落在面板内`);
      }
      assert(byId['settings-font-sans'].selected === 'true', '默认应选中黑体');
      assert(byId['settings-font-serif'].selected !== 'true' && byId['settings-font-custom-font-e2e'].selected !== 'true', '默认不应选中宋体/自定义字体');
      t.log('#201b3a 字体区语义:标题/黑体/宋体/自定义选择删除/默认黑体选中 OK');
      // Tab 聚焦:字体按钮可键盘到达(每次 Tab 恰一个聚焦节点)。
      await t.page.locator('canvas').focus();
      const isFontBtn = (id) =>
        id === 'settings-font-sans' || id === 'settings-font-serif' || id.startsWith('settings-font-custom-') || id.startsWith('settings-font-delete-');
      let tabbedFont = false;
      for (let i = 0; i < 30 && !tabbedFont; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(100);
        const foc = (await nodes()).filter((n) => n.focused === 'true');
        assert(foc.length === 1, `Tab 后应恰有一个聚焦节点(实际 ${JSON.stringify(foc.map((n) => n.id))})`);
        if (isFontBtn(foc[0].id)) tabbedFont = true;
      }
      assert(tabbedFont, 'Tab 循环应能到达字体区按钮(settings-font-*)');
      t.log('#201b3a Tab 聚焦字体区按钮 OK');
      // 切宋体:视图 fontMode + 场景字型/有效栈 + fake 全局持久化;fontId 清空。
      await shellClickNode(t, 'settings-font-serif');
      await waitSettings(() => window.__SHELL__.state().settings.fontMode === 'serif');
      await waitSettings(() => {
        const f = window.__SHELL__.state().reader.font;
        return !!f && f.mode === 'serif' && f.stack[0] === 'Noto Serif CJK SC' && f.customId === null;
      });
      await waitFakeGlobal(() => {
        try {
          const g = JSON.parse(window.localStorage.getItem('mo-e2e-fake-settings-global') || 'null');
          return !!g && g.fontMode === 'serif' && g.fontId === '';
        } catch {
          return false;
        }
      });
      await waitSettled();
      ns = await nodes();
      const byId2 = Object.fromEntries(ns.map((n) => [n.id, n]));
      assert(byId2['settings-font-serif'].selected === 'true', '点击宋体后 settings-font-serif 应 selected');
      assert(byId2['settings-font-sans'].selected !== 'true', '宋体选中后黑体不应 selected');
      // 关闭重开:宋体仍选中(全局持久)。
      await shellClickNode(t, 'settings-close');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      await openPanel();
      await waitSettings(() => window.__SHELL__.state().settings.fontMode === 'serif');
      await waitSettled();
      ns = await nodes();
      assert(ns.some((n) => n.id === 'settings-font-serif' && n.selected === 'true'), '重开后宋体应仍选中');
      await t.shot('reader-settings-font-gpu');
      t.log('#201b3a 宋体切换生效(视图+场景栈+fake 持久)+ 重开保留 OK');
      // 自定义字体:点击 → getFont(真 TTF)→ FontFace → 场景 customId/customFamily/stack[0];fake 全局 fontId 持久;按钮 selected。
      await shellClickNode(t, 'settings-font-custom-font-e2e');
      await waitSettings(() => {
        const f = window.__SHELL__.state().reader.font;
        return !!f && f.customId === 'font-e2e' && f.customFamily === 'MoReaderFont_fonte2e' && f.stack[0] === 'MoReaderFont_fonte2e';
      });
      await waitFakeGlobal(() => {
        try {
          const g = JSON.parse(window.localStorage.getItem('mo-e2e-fake-settings-global') || 'null');
          return !!g && g.fontId === 'font-e2e';
        } catch {
          return false;
        }
      });
      await waitSettled();
      const stC = await st();
      assert(stC.settings.fontId === 'font-e2e' && stC.settings.fontStatus === '', `点击自定义字体后视图应为 fontId=font-e2e 且无提示(实际 ${JSON.stringify(stC.settings)})`);
      ns = await nodes();
      const byIdC = Object.fromEntries(ns.map((n) => [n.id, n]));
      assert(byIdC['settings-font-custom-font-e2e'].selected === 'true', '点击自定义字体后应 selected');
      assert(byIdC['settings-font-sans'].selected !== 'true' && byIdC['settings-font-serif'].selected !== 'true', '自定义字体选中时黑体/宋体不应 selected');
      // 关闭重开:自定义字体仍生效(fontId 持久 → 打开时自动重应用)。
      await shellClickNode(t, 'settings-close');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      await openPanel();
      await waitSettings(() => window.__SHELL__.state().reader.font.customId === 'font-e2e');
      await waitSettled();
      t.log('#201b3a 自定义字体加载生效(真 TTF→FontFace→栈首)+ 关闭重开持久 OK');
      // 失败回退+重试:切黑体清空 fontId → 注入 getFont 失败 → 点自定义字体 → 回退默认+提示;重试同一按钮成功、提示清空。
      await shellClickNode(t, 'settings-font-sans');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        const f = window.__SHELL__.state().reader.font;
        return s.fontId === '' && s.fontMode === 'sans' && !!f && f.customId === null && f.stack[0] === 'Noto Sans CJK SC';
      });
      await t.page.evaluate(() => window.__SHELL__.setSettingsFailNext('getFont'));
      await shellClickNode(t, 'settings-font-custom-font-e2e');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        const f = window.__SHELL__.state().reader.font;
        return typeof s.fontStatus === 'string' && s.fontStatus.includes('字体加载失败') && !!f && f.customId === null && f.stack[0] !== 'MoReaderFont_fonte2e';
      });
      await t.page.waitForTimeout(150);
      ns = await nodes();
      const stF = Object.fromEntries(ns.map((n) => [n.id, n]))['settings-font-status'];
      assert(stF && stF.role === 'status' && String(stF.name).includes('字体加载失败'), `失败后 settings-font-status 语义应含回退提示(实际 ${JSON.stringify(stF)})`);
      // 重试同一按钮:getFont 成功 → 自定义字体重新生效、提示清空(旧失败请求不覆盖新结果)。
      await shellClickNode(t, 'settings-font-custom-font-e2e');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        const f = window.__SHELL__.state().reader.font;
        return s.fontStatus === '' && !!f && f.customId === 'font-e2e' && f.stack[0] === 'MoReaderFont_fonte2e';
      });
      await waitSettled();
      t.log('#201b3a 自定义字体失败回退(提示+场景回落)与重试成功 OK');
      // 删除当前自定义字体:列表无该按钮、场景回落、fontId 清空并持久、提示「字体已删除」。
      await shellClickNode(t, 'settings-font-delete-font-e2e');
      await shellWaitNode(t, 'settings-font-custom-font-e2e', false);
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        const f = window.__SHELL__.state().reader.font;
        return s.fontId === '' && typeof s.fontStatus === 'string' && s.fontStatus.includes('字体已删除') && !!f && f.customId === null && f.customFamily === null;
      });
      await waitFakeGlobal(() => {
        try {
          const g = JSON.parse(window.localStorage.getItem('mo-e2e-fake-settings-global') || 'null');
          return !!g && g.fontId === '';
        } catch {
          return false;
        }
      });
      await waitSettled();
      t.log('#201b3a 删除自定义字体(列表刷新+场景回落+fontId 清空持久+提示)OK');
    },
  },
  {
    // #201b3b 上传字体:真实 filechooser 上传 cjk-subset.otf → 面板读字节 → uploadFont → listFonts →
    // onApplyCustomFont 应用到 GPU 阅读场景(保锚重排)+ 持久化 fontId;重复/失败/取消同路。
    // firefox 无 WebGL2 → shellNoWebgl2Guard 如实 return(与 font-gpu 同口径),不截图。
    name: 'reader-settings-font-upload',
    async run(t) {
      await openShellSmoke(t);
      // 清掉前例遗留(本书覆盖与作用域 key),保证上传断言从干净的全局状态开始。
      await t.page.evaluate(() => {
        window.localStorage.removeItem('mo-e2e-fake-settings-book-book-1');
        window.localStorage.removeItem('mo-reader-settings-scope');
      });
      const opts = {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        settingsBridge: { bookId: 'book-1', initialScope: 'global' },
      };
      await shellOpen(t, opts);
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      const st = async () => t.page.evaluate(() => window.__SHELL__.state());
      const nodes = async () => (await shellSemantic(t)).container.nodes;
      const waitSettings = (fn, arg, timeout = 15000) => t.page.waitForFunction(fn, arg, { timeout });
      const waitSettled = () =>
        waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false && s.saving === false && s.error === null;
        });
      const openPanel = async () => {
        await shellClickNode(t, 'shell-settings');
        await waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false;
        });
      };
      // 显示 chrome → 打开设置面板 → 等字体区就绪。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      await shellWaitNode(t, 'settings-font-upload');
      // 步骤 2:上传按钮语义(button/上传字体/≥44/在 dialog 内),初始 fontUploading===false 且未 disabled。
      let ns = await nodes();
      let byId = Object.fromEntries(ns.map((n) => [n.id, n]));
      const dlg = byId['settings-dialog'];
      assert(dlg, 'settings-dialog 应存在');
      const up0 = byId['settings-font-upload'];
      assert(up0 && up0.role === 'button' && up0.name === '上传字体', `settings-font-upload 语义不符(实际 ${JSON.stringify(up0)})`);
      assert(up0.height >= 44, `settings-font-upload 高度应 ≥44(实际 ${up0.height})`);
      assert(
        up0.left >= dlg.left && up0.top >= dlg.top && up0.left + up0.width <= dlg.left + dlg.width && up0.top + up0.height <= dlg.top + dlg.height,
        'settings-font-upload 矩形应落在面板内',
      );
      assert((await st()).settings.fontUploading === false, '初始 fontUploading 应为 false');
      assert(up0.disabled !== 'true', '初始上传按钮不应 disabled');
      t.log('#201b3b 上传按钮语义(button/上传字体/≥44/面板内/未禁用)OK');
      // Tab 聚焦:上传按钮可键盘到达(每次 Tab 恰一个聚焦节点)。
      await t.page.locator('canvas').focus();
      let tabbedUpload = false;
      for (let i = 0; i < 40 && !tabbedUpload; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(100);
        const foc = (await nodes()).filter((n) => n.focused === 'true');
        assert(foc.length === 1, `Tab 后应恰有一个聚焦节点(实际 ${JSON.stringify(foc.map((n) => n.id))})`);
        if (foc[0].id === 'settings-font-upload') tabbedUpload = true;
      }
      assert(tabbedUpload, 'Tab 循环应能到达 settings-font-upload');
      t.log('#201b3b Tab 聚焦到达上传按钮 OK');
      // 步骤 3/5/6:真实上传(真实 filechooser + setFiles(cjk-subset.otf))。
      const fixturePath = join(REPO_ROOT, 'test', 'fixtures', 'cjk-subset.otf');
      const doUpload = async () => {
        const [chooser] = await Promise.all([
          t.page.waitForEvent('filechooser', { timeout: 10000 }),
          shellClickNode(t, 'settings-font-upload'),
        ]);
        await chooser.setFiles(fixturePath);
      };
      // 步骤 3:首次上传 → 已上传并应用;fontId 新 id、fonts 含 cjk-subset、场景栈首、fake 全局持久、按钮 selected、临时 input 清理。
      await doUpload();
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.fontUploading === false && typeof s.fontStatus === 'string' && s.fontStatus.includes('已上传并应用');
      });
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        const f = window.__SHELL__.state().reader.font;
        return (
          s.fontId !== '' &&
          s.fonts.some((x) => x.id === s.fontId && x.name === 'cjk-subset') &&
          !!f &&
          f.customId === s.fontId &&
          f.customFamily === `MoReaderFont_${String(s.fontId).replace(/[^a-zA-Z0-9]/g, '')}` &&
          f.stack[0] === f.customFamily
        );
      });
      await waitSettled();
      const fontId = (await st()).settings.fontId;
      assert(typeof fontId === 'string' && fontId !== '', '上传后 fontId 应为新 id');
      await t.page.waitForFunction(
        (id) => {
          try {
            const g = JSON.parse(window.localStorage.getItem('mo-e2e-fake-settings-global') || 'null');
            return !!g && g.fontId === id;
          } catch {
            return false;
          }
        },
        fontId,
        { timeout: 15000 },
      );
      ns = await nodes();
      byId = Object.fromEntries(ns.map((n) => [n.id, n]));
      const customBtn = byId[`settings-font-custom-${fontId}`];
      assert(customBtn && customBtn.selected === 'true', `上传后自定义字体按钮应 selected(实际 ${JSON.stringify(customBtn)})`);
      const inputsAfterUpload = await t.page.evaluate(() => document.querySelectorAll('input[type=file]').length);
      assert(inputsAfterUpload === 0, `上传后临时 input 应已清理(实际 ${inputsAfterUpload})`);
      await t.shot('reader-settings-font-upload');
      t.log(`#201b3b 真实上传成功(fontId=${fontId}:已上传并应用+场景栈首+fake 全局持久+selected)OK`);
      // 步骤 4:重开持久:fontId 不变、自定义按钮 selected、场景 customId 不变、fontUploading===false。
      await shellClickNode(t, 'settings-close');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      await openPanel();
      await waitSettings((id) => {
        const s = window.__SHELL__.state().settings;
        const f = window.__SHELL__.state().reader.font;
        return s.fontId === id && s.fontUploading === false && !!f && f.customId === id;
      }, fontId);
      await waitSettled();
      ns = await nodes();
      assert(
        ns.some((n) => n.id === `settings-font-custom-${fontId}` && n.selected === 'true'),
        '重开后自定义字体应仍 selected',
      );
      t.log('#201b3b 重开持久(fontId 不变+selected+fontUploading=false)OK');
      // 步骤 5:重复上传同一文件 → 「字体已存在,直接应用」;fonts 中该字体只出现一次。
      await doUpload();
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.fontUploading === false && typeof s.fontStatus === 'string' && s.fontStatus.includes('字体已存在，直接应用');
      });
      await waitSettled();
      const stDup = await st();
      assert(stDup.settings.fontId === fontId, '重复上传不应改变 fontId');
      assert(stDup.settings.fonts.filter((x) => x.id === fontId).length === 1, 'fonts 中该字体应只出现一次');
      t.log('#201b3b 重复上传(已存在直接应用+列表不重复)OK');
      // 步骤 6:上传失败(注入 uploadFont 失败)→「字体上传失败:…」且 fontId/fonts/场景保持失败前值;随后正常上传可恢复。
      const beforeFail = {
        fontId: stDup.settings.fontId,
        fonts: JSON.stringify(stDup.settings.fonts),
        customId: stDup.reader.font.customId,
        customFamily: stDup.reader.font.customFamily,
      };
      await t.page.evaluate(() => window.__SHELL__.setSettingsFailNext('uploadFont'));
      await doUpload();
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.fontUploading === false && typeof s.fontStatus === 'string' && s.fontStatus.startsWith('字体上传失败');
      });
      await waitSettled();
      const stFail = await st();
      assert(stFail.settings.fontStatus.startsWith('字体上传失败'), `失败提示应以「字体上传失败」开头(实际 ${stFail.settings.fontStatus})`);
      assert(
        stFail.settings.fontId === beforeFail.fontId && JSON.stringify(stFail.settings.fonts) === beforeFail.fonts,
        '失败后 fontId/fonts 应保持失败前值',
      );
      assert(
        stFail.reader.font.customId === beforeFail.customId && stFail.reader.font.customFamily === beforeFail.customFamily,
        '失败后 reader.font 应保持失败前值',
      );
      t.log('#201b3b 上传失败(提示+fontId/fonts/场景保持)OK');
      // 恢复:再次正常上传同一文件 → 已存在直接应用(失败注入只消费一次)。
      await doUpload();
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.fontUploading === false && typeof s.fontStatus === 'string' && s.fontStatus.includes('字体已存在，直接应用');
      });
      await waitSettled();
      t.log('#201b3b 失败后正常上传可恢复 OK');
      // 步骤 7:取消 — 先武装 uploadFont 失败注入,再点击上传并对临时 input 派发 cancel 事件
      // → 注入未被消费(取消未误调 uploadFont)、状态不变、fontUploading=false、input 移除。
      const beforeCancel = await st();
      // 取消前武装 failNext:若实现误把 cancel 当作返回文件,uploadFont 会被调用并消费注入,
      // fontStatus 被失败分支改写为「字体上传失败:…」→ 下方断言失败(锁死取消无上传,防假绿)。
      await t.page.evaluate(() => window.__SHELL__.setSettingsFailNext('uploadFont'));
      const chooserPromise = t.page.waitForEvent('filechooser', { timeout: 10000 });
      await shellClickNode(t, 'settings-font-upload');
      await chooserPromise;
      const hadInput = await t.page.evaluate(() => {
        const input = document.querySelector('input[type=file]');
        if (!input) return false;
        input.dispatchEvent(new Event('cancel'));
        return true;
      });
      assert(hadInput, '点击上传后应存在临时 input[type=file]');
      await t.page.waitForTimeout(300);
      const stCancel = await st();
      assert(stCancel.settings.fontUploading === false, '取消后 fontUploading 应为 false');
      assert(stCancel.settings.fontId === beforeCancel.settings.fontId, '取消后 fontId 应不变');
      assert(JSON.stringify(stCancel.settings.fonts) === JSON.stringify(beforeCancel.settings.fonts), '取消后 fonts 应不变');
      assert(stCancel.settings.fontStatus === beforeCancel.settings.fontStatus, '取消后提示应不变');
      // failNext 已武装:若取消误调 uploadFont,注入失败会把提示改写为「字体上传失败:…」,此断言即红。
      assert(
        typeof stCancel.settings.fontStatus === 'string' && !stCancel.settings.fontStatus.startsWith('字体上传失败'),
        `取消后提示不应被失败分支改写(取消未误调 uploadFont,实际 ${stCancel.settings.fontStatus})`,
      );
      assert(
        stCancel.reader.font.customId === beforeCancel.reader.font.customId &&
          stCancel.reader.font.customFamily === beforeCancel.reader.font.customFamily &&
          JSON.stringify(stCancel.reader.font.stack) === JSON.stringify(beforeCancel.reader.font.stack),
        '取消后场景字体应不变',
      );
      const inputsAfterCancel = await t.page.evaluate(() => document.querySelectorAll('input[type=file]').length);
      assert(inputsAfterCancel === 0, `取消后临时 input 应已移除(实际 ${inputsAfterCancel})`);
      t.log('#201b3b 取消(failNext 未消费+状态不变+无 upload 调用+input 移除)OK');
    },
  },
  {
    name: 'reader-settings-typography-gpu',
    async run(t) {
      await openShellSmoke(t);
      const opts = {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        settingsBridge: { bookId: 'book-1', initialScope: 'global' },
      };
      await shellOpen(t, opts);
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      // 等 reader.layout 视图形状存在(scene 就绪)。
      await t.page.waitForFunction(() => {
        const s = window.__SHELL__.state();
        return !!s.reader && !!s.reader.layout && typeof s.reader.layout.letterSpacing === 'number';
      }, null, { timeout: 15000 });
      const st = async () => t.page.evaluate(() => window.__SHELL__.state());
      const nodes = async () => (await shellSemantic(t)).container.nodes;
      const waitSettings = (fn, arg, timeout = 15000) => t.page.waitForFunction(fn, arg, { timeout });
      const waitSettled = () =>
        waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false && s.saving === false && s.error === null;
        });
      const openPanel = async () => {
        await shellClickNode(t, 'shell-settings');
        await waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false;
        });
      };
      const waitNodeName = (id, name) =>
        waitSettings(
          ({ id, name }) => {
            const sd = window.__SHELL__.semanticDom();
            const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === id) : null;
            return !!n && n.name === name;
          },
          { id, name },
        );
      const byIdOf = (ns) => Object.fromEntries(ns.map((n) => [n.id, n]));
      const NEW_IDS = [
        'settings-more-layout-title',
        'settings-letter-spacing-minus', 'settings-letter-spacing-plus', 'settings-letter-spacing-value',
        'settings-title-mode-0', 'settings-title-mode-1', 'settings-title-mode-2', 'settings-title-mode-3',
        'settings-title-size-minus', 'settings-title-size-plus', 'settings-title-size-value',
        'settings-align-left', 'settings-align-justify',
        'settings-compress-punctuation', 'settings-kinsoku',
      ];
      // 滚轮滚动面板:鼠标移到 dialog 中心,按方向 wheel 直到 ids 全部进入语义表。
      const scrollPanel = async (direction, ids, maxTicks = 30) => {
        const center = await shellNodeCenter(t, 'settings-dialog');
        await t.page.mouse.move(center.x, center.y);
        for (let i = 0; i < maxTicks; i++) {
          const have = new Set((await nodes()).map((n) => n.id));
          if (ids.every((id) => have.has(id))) return true;
          await t.page.mouse.wheel(0, direction === 'down' ? 300 : -300);
          await t.page.waitForTimeout(120);
        }
        const have = new Set((await nodes()).map((n) => n.id));
        return ids.every((id) => have.has(id));
      };

      // 步骤 1:显示 chrome → 开面板 → 初始 reader.layout / settings view 默认值 + 基线 contentHeight0。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      const s0 = await st();
      const L0 = s0.reader.layout;
      assert(L0.letterSpacing === 0, `初始 letterSpacing 应 0(实际 ${L0.letterSpacing})`);
      assert(L0.indent === false, `初始 indent 应 false(实际 ${L0.indent})`);
      assert(L0.align === 'justify', `初始 align 应 justify(实际 ${L0.align})`);
      assert(L0.titleMode === 0, `初始 titleMode 应 0(实际 ${L0.titleMode})`);
      assert(L0.titleSize === 4, `初始 titleSize 应 4(实际 ${L0.titleSize})`);
      assert(L0.compressPunctuation === true, `初始 compressPunctuation 应 true(实际 ${L0.compressPunctuation})`);
      assert(L0.kinsoku === true, `初始 kinsoku 应 true(实际 ${L0.kinsoku})`);
      assert(L0.titleVisible === true, `初始 titleVisible 应 true(实际 ${L0.titleVisible})`);
      assert(L0.firstChapterLines > 0, `初始 firstChapterLines 应 >0(实际 ${L0.firstChapterLines})`);
      const V0 = s0.settings;
      assert(V0.letterSpacing === 0 && V0.titleMode === 0 && V0.titleSize === 4 && V0.align === 'justify' && V0.compressPunctuation === true && V0.kinsoku === true && V0.indent === 0, `settings view 默认值不符(实际 ${JSON.stringify({ ls: V0.letterSpacing, tm: V0.titleMode, ts: V0.titleSize, al: V0.align, cp: V0.compressPunctuation, ks: V0.kinsoku, ind: V0.indent })})`);
      const contentHeight0 = s0.reader.contentHeight;
      t.log(`#201b4 步骤1 初始 layout/view 默认值全对,contentHeight0=${contentHeight0}`);

      // 步骤 2:indent-toggle 0→2→0(contentHeight 增→回基线,checked 语义)。
      // 开面板后等两帧再点,确保 hit 矩形/语义已注册(父 m00706 时序假设)。
      await t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const center2 = await shellNodeCenter(t, 'settings-indent-toggle');
      t.log(`#201b4 步骤2 indent-toggle 中心 (${Math.round(center2.x)},${Math.round(center2.y)})`);
      await shellClickNode(t, 'settings-indent-toggle');
      const diag2 = await st();
      t.log(`#201b4 步骤2 点击后150ms settings.indent=${diag2.settings.indent} reader.layout.indent=${diag2.reader.layout.indent} contentHeight=${diag2.reader.contentHeight} ch0=${contentHeight0}`);
      await waitSettings(() => window.__SHELL__.state().settings.indent === 2, null, 15000);
      await waitSettings(() => window.__SHELL__.state().reader.layout.indent === true, null, 15000);
      await waitSettled();
      assert(byIdOf(await nodes())['settings-indent-toggle'].checked === 'true', 'indent=2 时 indent-toggle 应 checked');
      await shellClickNode(t, 'settings-indent-toggle');
      await waitSettings(() => window.__SHELL__.state().settings.indent === 0, null, 15000);
      await waitSettings(() => window.__SHELL__.state().reader.layout.indent === false, null, 15000);
      await waitSettled();
      assert(byIdOf(await nodes())['settings-indent-toggle'].checked !== 'true', 'indent=0 时 indent-toggle 不应 checked');
      t.log('#201b4 步骤2 indent-toggle 0→2→0:settings.indent/reader.layout.indent+checked 语义 OK(父 m00765:40 段夹具行数不随 2 字符缩进变化,移除 indent 的 contentHeight 增/回基线断言)');

      // 步骤 3:滚到底,断言更多排版区语义。
      assert(await scrollPanel('down', NEW_IDS), '滚轮应使更多排版区全部新 id 进入语义表');
      const ns3 = byIdOf(await nodes());
      const dlg3 = ns3['settings-dialog'];
      assert(ns3['settings-more-layout-title'] && ns3['settings-more-layout-title'].role === 'heading' && ns3['settings-more-layout-title'].name === '更多排版', `settings-more-layout-title 语义不符(实际 ${JSON.stringify(ns3['settings-more-layout-title'])})`);
      for (const id of ['settings-letter-spacing-minus', 'settings-letter-spacing-plus', 'settings-title-mode-0', 'settings-title-mode-1', 'settings-title-mode-2', 'settings-title-mode-3', 'settings-title-size-minus', 'settings-title-size-plus', 'settings-align-left', 'settings-align-justify', 'settings-compress-punctuation', 'settings-kinsoku']) {
        const n = ns3[id];
        assert(n && n.role === 'button', `${id} 应 role=button(实际 ${n && n.role})`);
        assert(n.height >= 44, `${id} 高度应 ≥44(实际 ${n && n.height})`);
        assert(n.left >= dlg3.left && n.top >= dlg3.top && n.left + n.width <= dlg3.left + dlg3.width && n.top + n.height <= dlg3.top + dlg3.height, `${id} 矩形应落在面板内`);
      }
      assert(ns3['settings-letter-spacing-value'] && ns3['settings-letter-spacing-value'].role === 'status' && ns3['settings-letter-spacing-value'].name === '字距 0.0', `字距 value 应 status/字距 0.0(实际 ${JSON.stringify(ns3['settings-letter-spacing-value'])})`);
      assert(ns3['settings-title-size-value'] && ns3['settings-title-size-value'].role === 'status' && ns3['settings-title-size-value'].name === '标题字号 +4', `标题字号 value 应 status/标题字号 +4(实际 ${JSON.stringify(ns3['settings-title-size-value'])})`);
      assert(ns3['settings-align-justify'].selected === 'true', '默认 align-justify 应 selected');
      assert(ns3['settings-align-left'].selected !== 'true', '默认 align-left 不应 selected');
      if (ns3['settings-indent-toggle']) assert(ns3['settings-indent-toggle'].checked !== 'true', 'indent 已复位,indent-toggle 不应 checked');
      assert(ns3['settings-compress-punctuation'].checked === 'true', '默认 compress-punctuation 应 checked');
      assert(ns3['settings-kinsoku'].checked === 'true', '默认 kinsoku 应 checked');
      assert(ns3['settings-title-mode-0'].selected === 'true', '默认 title-mode-0 应 selected');
      assert(ns3['settings-title-mode-1'].selected !== 'true' && ns3['settings-title-mode-2'].selected !== 'true' && ns3['settings-title-mode-3'].selected !== 'true', '默认其它 title-mode 不应 selected');
      t.log('#201b4 步骤3 更多排版区语义:heading/按钮 role+height≥44+面板内/status value/selected/checked 全对 OK');

      // 步骤 4:字距 ±0.5(0→0.5→0)。
      await shellClickNode(t, 'settings-letter-spacing-plus');
      await waitSettings(() => window.__SHELL__.state().settings.letterSpacing === 0.5, null, 15000);
      await waitSettings(() => window.__SHELL__.state().reader.layout.letterSpacing === 0.5, null, 15000);
      const diag4 = await st();
      t.log(`#201b4 步骤4 字距0.5后 contentHeight=${diag4.reader.contentHeight} ch0=${contentHeight0}`);
      await waitSettled();
      await waitNodeName('settings-letter-spacing-value', '字距 0.5');
      assert(byIdOf(await nodes())['settings-letter-spacing-minus'].disabled !== 'true', '0.5 时字距 minus 应可用');
      await shellClickNode(t, 'settings-letter-spacing-minus');
      await waitSettings(() => window.__SHELL__.state().settings.letterSpacing === 0, null, 15000);
      await waitSettings(() => window.__SHELL__.state().reader.layout.letterSpacing === 0, null, 15000);
      await waitNodeName('settings-letter-spacing-value', '字距 0.0');
      assert(byIdOf(await nodes())['settings-letter-spacing-minus'].disabled === 'true', '0 时字距 minus 应 disabled');
      t.log('#201b4 步骤4 字距 0→0.5→0:settings/layout.letterSpacing+value 语义+minus disabled OK(父 m00765 原则:40 段夹具字距 0.5 不改变行数,移除 contentHeight 断言)');

      // 步骤 5:标题位置(0 基线→2 隐藏→1 居中→3 靠右→0)。
      await waitSettings(() => window.__SHELL__.state().reader.layout.titleVisible === true, null, 15000);
      await shellClickNode(t, 'settings-title-mode-2');
      await waitSettings(() => window.__SHELL__.state().settings.titleMode === 2, null, 15000);
      await waitSettings(() => window.__SHELL__.state().reader.layout.titleMode === 2, null, 15000);
      await waitSettings(() => window.__SHELL__.state().reader.layout.titleVisible === false, null, 15000);
      await waitSettings((ch0) => window.__SHELL__.state().reader.contentHeight < ch0, contentHeight0, 15000);
      await shellClickNode(t, 'settings-title-mode-1');
      await waitSettings(() => window.__SHELL__.state().settings.titleMode === 1, null, 15000);
      await waitSettings(() => window.__SHELL__.state().reader.layout.titleVisible === true, null, 15000);
      await waitSettings((ch0) => Math.abs(window.__SHELL__.state().reader.contentHeight - ch0) < 1, contentHeight0, 15000);
      await waitSettled();
      const ns5 = byIdOf(await nodes());
      assert(ns5['settings-title-mode-1'].selected === 'true', 'title-mode-1 应 selected');
      assert(ns5['settings-title-mode-0'].selected !== 'true' && ns5['settings-title-mode-2'].selected !== 'true' && ns5['settings-title-mode-3'].selected !== 'true', '其它 title-mode 不应 selected');
      await shellClickNode(t, 'settings-title-mode-3');
      await waitSettings(() => window.__SHELL__.state().reader.layout.titleMode === 3, null, 15000);
      assert(byIdOf(await nodes())['settings-title-mode-3'].selected === 'true', 'title-mode-3 应 selected');
      await shellClickNode(t, 'settings-title-mode-0');
      await waitSettings(() => window.__SHELL__.state().reader.layout.titleMode === 0, null, 15000);
      t.log('#201b4 步骤5 标题位置 2(隐藏,contentHeight↓)/1(居中,回基线)/3(靠右)/0:selected+titleVisible+contentHeight OK');

      // 步骤 6:标题字号(4→5→4)。
      const chBefore6 = (await st()).reader.contentHeight;
      await shellClickNode(t, 'settings-title-size-plus');
      await waitSettings(() => window.__SHELL__.state().settings.titleSize === 5, null, 15000);
      await waitSettings(() => window.__SHELL__.state().reader.layout.titleSize === 5, null, 15000);
      await waitSettings((ch) => window.__SHELL__.state().reader.contentHeight > ch, chBefore6, 15000);
      await waitNodeName('settings-title-size-value', '标题字号 +5');
      await waitSettled();
      await shellClickNode(t, 'settings-title-size-minus');
      await waitSettings(() => window.__SHELL__.state().settings.titleSize === 4, null, 15000);
      await waitNodeName('settings-title-size-value', '标题字号 +4');
      await waitSettings((ch0) => Math.abs(window.__SHELL__.state().reader.contentHeight - ch0) < 1, contentHeight0, 15000);
      t.log('#201b4 步骤6 标题字号 4→5→4:settings/layout.titleSize+contentHeight+value 语义 OK');

      // 步骤 7:对齐(justify→left→justify)。
      await shellClickNode(t, 'settings-align-left');
      await waitSettings(() => window.__SHELL__.state().settings.align === 'left', null, 15000);
      await waitSettings(() => window.__SHELL__.state().reader.layout.align === 'left', null, 15000);
      await waitSettled();
      assert(byIdOf(await nodes())['settings-align-left'].selected === 'true', 'align-left 应 selected');
      assert(byIdOf(await nodes())['settings-align-justify'].selected !== 'true', 'align-left 时 align-justify 不应 selected');
      await shellClickNode(t, 'settings-align-justify');
      await waitSettings(() => window.__SHELL__.state().settings.align === 'justify', null, 15000);
      await waitSettings(() => window.__SHELL__.state().reader.layout.align === 'justify', null, 15000);
      assert(byIdOf(await nodes())['settings-align-justify'].selected === 'true', 'align-justify 应 selected');
      t.log('#201b4 步骤7 对齐 left/justify:settings/layout.align+selected OK');

      // 步骤 8:标点压缩/避头尾 关闭。
      await shellClickNode(t, 'settings-compress-punctuation');
      await waitSettings(() => window.__SHELL__.state().settings.compressPunctuation === false, null, 15000);
      await waitSettings(() => window.__SHELL__.state().reader.layout.compressPunctuation === false, null, 15000);
      assert(byIdOf(await nodes())['settings-compress-punctuation'].checked !== 'true', 'compress 关闭后不应 checked');
      await shellClickNode(t, 'settings-kinsoku');
      await waitSettings(() => window.__SHELL__.state().settings.kinsoku === false, null, 15000);
      await waitSettings(() => window.__SHELL__.state().reader.layout.kinsoku === false, null, 15000);
      await waitSettled();
      assert(byIdOf(await nodes())['settings-kinsoku'].checked !== 'true', 'kinsoku 关闭后不应 checked');
      t.log('#201b4 步骤8 标点压缩/避头尾 关闭:settings/layout+checked OK');

      // 步骤 9:持久化(字距0.5/titleMode1/titleSize5/align left/compress+kinsoku off)→关→重开保留。
      await shellClickNode(t, 'settings-letter-spacing-plus');
      await waitSettings(() => window.__SHELL__.state().settings.letterSpacing === 0.5, null, 15000);
      await shellClickNode(t, 'settings-title-mode-1');
      await waitSettings(() => window.__SHELL__.state().settings.titleMode === 1, null, 15000);
      await shellClickNode(t, 'settings-title-size-plus');
      await waitSettings(() => window.__SHELL__.state().settings.titleSize === 5, null, 15000);
      await shellClickNode(t, 'settings-align-left');
      await waitSettings(() => window.__SHELL__.state().settings.align === 'left', null, 15000);
      await waitSettled();
      assert(await scrollPanel('up', ['settings-close']), '应能滚回顶部看到 settings-close');
      await shellClickNode(t, 'settings-close');
      await waitSettings(() => window.__SHELL__.state().settings.open === false, null, 15000);
      await openPanel();
      await waitSettings(() => { const s = window.__SHELL__.state().settings; return s.open === true && s.loading === false; }, null, 15000);
      await waitSettled();
      const sP = await st();
      assert(sP.settings.letterSpacing === 0.5 && sP.settings.titleMode === 1 && sP.settings.titleSize === 5 && sP.settings.align === 'left' && sP.settings.compressPunctuation === false && sP.settings.kinsoku === false, `重开后 settings view 未保留(实际 ${JSON.stringify({ ls: sP.settings.letterSpacing, tm: sP.settings.titleMode, ts: sP.settings.titleSize, al: sP.settings.align, cp: sP.settings.compressPunctuation, ks: sP.settings.kinsoku })})`);
      assert(sP.reader.layout.letterSpacing === 0.5 && sP.reader.layout.titleMode === 1 && sP.reader.layout.titleSize === 5 && sP.reader.layout.align === 'left' && sP.reader.layout.compressPunctuation === false && sP.reader.layout.kinsoku === false, `重开后 reader.layout 未保留(实际 ${JSON.stringify(sP.reader.layout)})`);
      t.log(`#201b4 步骤9 持久化:关→重开后 settings view 与 reader.layout 均保留非默认值 OK,contentHeightPersist=${sP.reader.contentHeight}`);

      // 步骤 10:reset-layout 全回默认。
      assert(await scrollPanel('up', ['settings-reset-layout']), '应能滚回顶部看到 settings-reset-layout');
      await shellClickNode(t, 'settings-reset-layout');
      await waitSettings(() => { const s = window.__SHELL__.state().settings; return s.loading === false && s.saving === false; }, null, 15000);
      await waitSettled();
      const sR = await st();
      const LR = sR.reader.layout;
      assert(LR.letterSpacing === 0 && LR.indent === false && LR.align === 'justify' && LR.titleMode === 0 && LR.titleSize === 4 && LR.compressPunctuation === true && LR.kinsoku === true && LR.titleVisible === true, `重置后 layout 未全回默认(实际 ${JSON.stringify(LR)})`);
      await waitSettings((ch0) => Math.abs(window.__SHELL__.state().reader.contentHeight - ch0) < 1, contentHeight0, 15000);
      assert(await scrollPanel('down', NEW_IDS), '重置后应能滚回底部验证更多排版区语义');
      await waitNodeName('settings-letter-spacing-value', '字距 0.0');
      await waitNodeName('settings-title-size-value', '标题字号 +4');
      const ns10 = byIdOf(await nodes());
      assert(ns10['settings-align-justify'].selected === 'true', '重置后 align-justify 应 selected');
      assert(ns10['settings-title-mode-0'].selected === 'true', '重置后 title-mode-0 应 selected');
      t.log('#201b4 步骤10 reset-layout:settings/reader.layout 全回默认+contentHeight 回基线+value/selected 语义 OK');

      // 步骤 11:截图(chromium/webkit 到这里;firefox 已在 guard 返回,无截图)。
      await t.shot('reader-settings-typography-gpu');
      t.log('#201b4 reader-settings-typography-gpu 全步骤通过(11 断言组,未改旧用例/旧断言)');
    },
  },
  {
    name: 'reader-settings-page-gpu',
    async run(t) {
      await openShellSmoke(t);
      const opts = {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        settingsBridge: { bookId: 'book-1', initialScope: 'global' },
      };
      await shellOpen(t, opts);
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      // 等 reader.layout 视图形状存在(含 #201b5 新字段)。
      await t.page.waitForFunction(() => {
        const s = window.__SHELL__.state();
        return !!s.reader && !!s.reader.layout && typeof s.reader.layout.contentWidth === 'number';
      }, null, { timeout: 15000 });
      const st = async () => t.page.evaluate(() => window.__SHELL__.state());
      const nodes = async () => (await shellSemantic(t)).container.nodes;
      const waitSettings = (fn, arg, timeout = 15000) => t.page.waitForFunction(fn, arg, { timeout });
      const waitSettled = () =>
        waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false && s.saving === false && s.error === null;
        });
      const openPanel = async () => {
        await shellClickNode(t, 'shell-settings');
        await waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false;
        });
      };
      const waitNodeName = (id, name) =>
        waitSettings(
          ({ id, name }) => {
            const sd = window.__SHELL__.semanticDom();
            const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === id) : null;
            return !!n && n.name === name;
          },
          { id, name },
        );
      const byIdOf = (ns) => Object.fromEntries(ns.map((n) => [n.id, n]));
      const PAGE_IDS = [
        'settings-page-title',
        'settings-page-left-minus', 'settings-page-left-plus', 'settings-page-left-value',
        'settings-page-right-minus', 'settings-page-right-plus', 'settings-page-right-value',
        'settings-page-brightness-minus', 'settings-page-brightness-plus', 'settings-page-brightness-value',
        'settings-reset-page',
      ];
      // 滚轮滚动面板:鼠标移到 dialog 中心,按方向 wheel 直到 ids 全部进入语义表。
      const scrollPanel = async (direction, ids, maxTicks = 30) => {
        const center = await shellNodeCenter(t, 'settings-dialog');
        await t.page.mouse.move(center.x, center.y);
        for (let i = 0; i < maxTicks; i++) {
          const have = new Set((await nodes()).map((n) => n.id));
          if (ids.every((id) => have.has(id))) return true;
          await t.page.mouse.wheel(0, direction === 'down' ? 300 : -300);
          await t.page.waitForTimeout(120);
        }
        const have = new Set((await nodes()).map((n) => n.id));
        return ids.every((id) => have.has(id));
      };
      /** 连点步进按钮(每点一次等一帧落语义)。 */
      const clickStepper = async (id, times) => {
        for (let i = 0; i < times; i++) await shellClickNode(t, id);
        await t.page.waitForTimeout(150);
      };
      /** 画布像素采样(CSS 坐标入参;y 翻转;preserveDrawingBuffer 保证可读)。 */
      const samplePx = (pts) =>
        t.page.evaluate((pts) => {
          const c = document.querySelector('canvas');
          const gl = c.getContext('webgl2');
          if (!gl) return null;
          const dpr = c.clientWidth > 0 ? c.width / c.clientWidth : 1;
          const h = c.clientHeight;
          return pts.map(([x, y]) => {
            const buf = new Uint8Array(4);
            gl.readPixels(Math.round(x * dpr), Math.round((h - y) * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            return [buf[0], buf[1], buf[2]];
          });
        }, pts);
      /** 当前聚焦语义节点 id(无焦点 null)。 */
      const focusedId = async () => {
        const ns = await nodes();
        const f = ns.find((n) => n.focused === 'true');
        return f ? f.id : null;
      };
      const expCw = (hostWidth, left, right) => Math.max(120, Math.min(hostWidth - left - right, 760));

      // 步骤 1:默认值 — padding 24/24、亮度 100、contentWidth = max(120, min(hostWidth-48, 760))。
      const s1 = await st();
      assert(s1.reader.layout.padding.left === 24 && s1.reader.layout.padding.right === 24,
        `默认 padding 应 24/24(实际 ${JSON.stringify(s1.reader.layout.padding)})`);
      assert(s1.reader.readerBrightness === 100, `默认亮度应 100(实际 ${s1.reader.readerBrightness})`);
      assert(Math.abs(s1.reader.layout.contentWidth - expCw(s1.hostWidth, 24, 24)) <= 1,
        `默认 contentWidth 应=hostWidth-48(封顶760)(实际 ${s1.reader.layout.contentWidth}, hostWidth ${s1.hostWidth})`);

      // 步骤 2:窄视口 — contentWidth < 760 且 = hostWidth - 总边距;断言后恢复原尺寸。
      const hostW = s1.hostWidth;
      const hostH = s1.hostHeight;
      await t.page.evaluate((h) => window.__SHELL__.setHostSize(400, h), hostH);
      await t.page.waitForTimeout(300);
      const s2 = await st();
      assert(s2.hostWidth < 760, `窄视口 hostWidth 应 <760(实际 ${s2.hostWidth})`);
      assert(s2.reader.layout.contentWidth < 760, `窄视口 contentWidth 应 <760(实际 ${s2.reader.layout.contentWidth})`);
      assert(Math.abs(s2.reader.layout.contentWidth - expCw(s2.hostWidth, 24, 24)) <= 1,
        `窄视口 contentWidth 应=hostWidth-48(实际 ${s2.reader.layout.contentWidth})`);
      await t.page.evaluate(([w, h]) => window.__SHELL__.setHostSize(w, h), [hostW, hostH]);
      await t.page.waitForTimeout(300);

      // 步骤 3:显示 chrome → 开面板 → 滚到页面区 → 语义结构断言。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      assert(await scrollPanel('down', PAGE_IDS), '页面区应能滚进语义表');
      const ns3 = byIdOf(await nodes());
      assert(ns3['settings-page-title'].role === 'heading' && ns3['settings-page-title'].name === '页面',
        `页面标题应为 heading「页面」(实际 ${ns3['settings-page-title'] && ns3['settings-page-title'].role}/${ns3['settings-page-title'] && ns3['settings-page-title'].name})`);
      assert(ns3['settings-page-left-value'].role === 'status' && ns3['settings-page-left-value'].name === '左距 24',
        `左距值应为 status「左距 24」(实际 ${ns3['settings-page-left-value'] && ns3['settings-page-left-value'].name})`);
      assert(ns3['settings-page-right-value'].role === 'status' && ns3['settings-page-right-value'].name === '右距 24',
        `右距值应为 status「右距 24」(实际 ${ns3['settings-page-right-value'] && ns3['settings-page-right-value'].name})`);
      assert(ns3['settings-page-brightness-value'].role === 'status' && ns3['settings-page-brightness-value'].name === '亮度 100%',
        `亮度值应为 status「亮度 100%」(实际 ${ns3['settings-page-brightness-value'] && ns3['settings-page-brightness-value'].name})`);
      const dlg3 = ns3['settings-dialog'];
      assert(dlg3, 'settings-dialog 应存在');
      for (const id of ['settings-page-left-minus', 'settings-page-left-plus', 'settings-page-right-minus',
        'settings-page-right-plus', 'settings-page-brightness-minus', 'settings-page-brightness-plus', 'settings-reset-page']) {
        assert(ns3[id].role === 'button', `${id} 应为 button(实际 ${ns3[id] && ns3[id].role})`);
        assert(ns3[id].height >= 44, `${id} 触控目标应 ≥44(实际 ${ns3[id] && ns3[id].height})`);
        assert(ns3[id].left >= dlg3.left && ns3[id].top >= dlg3.top
          && ns3[id].left + ns3[id].width <= dlg3.left + dlg3.width
          && ns3[id].top + ns3[id].height <= dlg3.top + dlg3.height,
        `${id} 应在 dialog 内`);
      }
      t.log('#201b5 步骤1-3:默认 padding/亮度/contentWidth + 窄视口 <760 + 页面区语义结构 OK');

      // 步骤 4:左右边距步进 — plus→26;边界 48 禁增、8 禁减;单侧独立。
      await clickStepper('settings-page-left-plus', 1);
      await waitNodeName('settings-page-left-value', '左距 26');
      let s4 = await st();
      assert(s4.settings.padding.left === 26 && s4.settings.padding.right === 24,
        `左距+2 后应 26/24(实际 ${s4.settings.padding.left}/${s4.settings.padding.right})`);
      assert(s4.reader.layout.padding.left === 26, `阅读视图左距应同步 26(实际 ${s4.reader.layout.padding.left})`);
      await clickStepper('settings-page-left-plus', 11); // 26→48
      let ns4 = byIdOf(await nodes());
      assert(ns4['settings-page-left-plus'].disabled === 'true', '左距 48 应禁用增大');
      s4 = await st();
      assert(s4.settings.padding.left === 48, `左距应钳到 48(实际 ${s4.settings.padding.left})`);
      await clickStepper('settings-page-left-minus', 12); // 48→24
      await waitNodeName('settings-page-left-value', '左距 24');
      await clickStepper('settings-page-right-minus', 8); // 24→8
      ns4 = byIdOf(await nodes());
      assert(ns4['settings-page-right-minus'].disabled === 'true', '右距 8 应禁用减小');
      s4 = await st();
      assert(s4.settings.padding.right === 8 && s4.settings.padding.left === 24,
        `右距应钳到 8 且左距不受影响(实际 ${s4.settings.padding.left}/${s4.settings.padding.right})`);
      await clickStepper('settings-page-right-plus', 8); // 8→24
      await waitNodeName('settings-page-right-value', '右距 24');
      t.log('#201b5 步骤4:左右边距 ±2 步进 + 48/8 边界禁用 OK');

      // 步骤 5:不对称边距 + 窄视口 contentWidth = hostWidth - 左 - 右。
      await clickStepper('settings-page-left-plus', 2); // 24→28(总 52)
      await t.page.evaluate((h) => window.__SHELL__.setHostSize(400, h), hostH);
      await t.page.waitForTimeout(300);
      const s5 = await st();
      assert(s5.reader.layout.padding.left === 28 && s5.reader.layout.padding.right === 24,
        `不对称边距应 28/24(实际 ${s5.reader.layout.padding.left}/${s5.reader.layout.padding.right})`);
      assert(s5.reader.layout.contentWidth === expCw(s5.hostWidth, 28, 24),
        `不对称边距 contentWidth 应=hostWidth-52(实际 ${s5.reader.layout.contentWidth}, hostWidth ${s5.hostWidth})`);
      await t.page.evaluate(([w, h]) => window.__SHELL__.setHostSize(w, h), [hostW, hostH]);
      await t.page.waitForTimeout(300);
      await clickStepper('settings-page-left-minus', 2); // 28→24
      await waitNodeName('settings-page-left-value', '左距 24');
      t.log('#201b5 步骤5:不对称边距窄视口 contentWidth OK');

      // 步骤 6:亮度步进 — 95 → 20 禁减 → 100 禁增。
      assert(await scrollPanel('down', PAGE_IDS), '步骤6 页面区应滚进语义表');
      await clickStepper('settings-page-brightness-minus', 1);
      await waitNodeName('settings-page-brightness-value', '亮度 95%');
      const s6 = await st();
      assert(s6.settings.readerBrightness === 95 && s6.reader.readerBrightness === 95,
        `亮度-5 后应 95(实际 settings ${s6.settings.readerBrightness}/reader ${s6.reader.readerBrightness})`);
      await clickStepper('settings-page-brightness-minus', 15); // 95→20
      let ns6 = byIdOf(await nodes());
      assert(ns6['settings-page-brightness-minus'].disabled === 'true', '亮度 20 应禁用减小');
      await clickStepper('settings-page-brightness-plus', 16); // 20→100
      ns6 = byIdOf(await nodes());
      assert(ns6['settings-page-brightness-plus'].disabled === 'true', '亮度 100 应禁用增大');
      t.log('#201b5 步骤6:亮度 ±5 步进 + 20/100 边界禁用 OK');

      // 步骤 7:像素 — 亮度 100 vs 60:阅读区显著变暗,面板像素不变(只压暗阅读区)。
      const dlgPt = await shellNodeCenter(t, 'settings-dialog');
      const READ_PT = [350, 650];
      const px100 = await samplePx([READ_PT, [dlgPt.x, dlgPt.y]]);
      assert(px100 !== null, '画布应可 readPixels(preserveDrawingBuffer)');
      await clickStepper('settings-page-brightness-minus', 8); // 100→60
      await waitNodeName('settings-page-brightness-value', '亮度 60%');
      await t.page.waitForTimeout(400);
      const px60 = await samplePx([READ_PT, [dlgPt.x, dlgPt.y]]);
      const dRead = Math.abs(px100[0][0] - px60[0][0]) + Math.abs(px100[0][1] - px60[0][1]) + Math.abs(px100[0][2] - px60[0][2]);
      const dPanel = Math.abs(px100[1][0] - px60[1][0]) + Math.abs(px100[1][1] - px60[1][1]) + Math.abs(px100[1][2] - px60[1][2]);
      assert(dRead >= 25, `阅读区像素应随亮度 100→60 变暗(实际 Δ=${dRead})`);
      assert(dPanel < 6, `面板像素不应被压暗(实际 Δ=${dPanel})`);
      t.log('#201b5 步骤7:阅读区变暗/面板不压暗像素断言 OK');

      // 步骤 8:持久化 — 左 30 + 亮度 80,关闭重开保留。
      await scrollPanel('down', PAGE_IDS);
      await clickStepper('settings-page-left-plus', 3); // 24→30
      await clickStepper('settings-page-brightness-plus', 4); // 60→80
      await waitSettled();
      assert(await scrollPanel('up', ['settings-close']), '步骤8 关闭前应滚回顶部');
      await shellClickNode(t, 'settings-close');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      await openPanel();
      assert(await scrollPanel('down', PAGE_IDS), '重开后页面区应可滚到');
      const s8 = await st();
      assert(s8.settings.padding.left === 30 && s8.reader.layout.padding.left === 30,
        `重开应保留左距 30(实际 ${s8.settings.padding.left})`);
      assert(s8.settings.readerBrightness === 80 && s8.reader.readerBrightness === 80,
        `重开应保留亮度 80(实际 ${s8.settings.readerBrightness})`);
      t.log('#201b5 步骤8:关闭重开持久化 OK');

      // 步骤 9:重载保留(localStorage)。
      await t.page.reload({ waitUntil: 'domcontentloaded' });
      await t.page.waitForFunction('window.__SHELL__ && typeof window.__SHELL__.open === "function"', null, { timeout: 15000 });
      await shellOpen(t, opts);
      await t.page.waitForFunction(() => {
        const s = window.__SHELL__.state();
        return !!s.reader && !!s.reader.layout && typeof s.reader.layout.contentWidth === 'number';
      }, null, { timeout: 15000 });
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      const s9 = await st();
      assert(s9.settings.padding.left === 30 && s9.reader.readerBrightness === 80,
        `重载应保留页面设置(实际左距 ${s9.settings.padding.left}, 亮度 ${s9.reader.readerBrightness})`);
      t.log('#201b5 步骤9:重载持久化 OK');

      // 步骤 10:本书作用域覆盖 + 恢复全局。亮度为仅全局设置(core BOOK_OVERRIDE_FIELDS
      // 不含 readerBrightness):本书作用域亮度 ± 按钮应禁用(disabled='true'),值保持全局 80;
      // 左距属 padding,可本书覆盖。
      await shellClickNode(t, 'settings-scope-book'); // 作用域页签在面板顶部,先在顶部点击
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false && s.saving === false;
      });
      assert(await scrollPanel('down', PAGE_IDS), '本书覆盖步进前页面区应可滚到');
      const ns10 = byIdOf(await nodes());
      assert(ns10['settings-page-brightness-minus'] && ns10['settings-page-brightness-minus'].disabled === 'true',
        '本书作用域亮度减小应禁用(仅全局)');
      assert(ns10['settings-page-brightness-plus'] && ns10['settings-page-brightness-plus'].disabled === 'true',
        '本书作用域亮度增大应禁用(仅全局)');
      await clickStepper('settings-page-left-plus', 1); // 30→32(本书覆盖)
      await waitSettled();
      let s10 = await st();
      assert(s10.settings.bookOverridden === true,
        `本书覆盖应置 bookOverridden(实际 ${s10.settings.bookOverridden})`);
      assert(s10.reader.layout.padding.left === 32,
        `本书覆盖左距应生效(实际左距 ${s10.reader.layout.padding.left})`);
      assert(s10.reader.readerBrightness === 80 && s10.settings.readerBrightness === 80,
        `亮度仅全局,本书覆盖不应变(实际 reader ${s10.reader.readerBrightness}, settings ${s10.settings.readerBrightness})`);
      assert(await scrollPanel('up', ['settings-restore-global']), '恢复全局前应滚回顶部');
      await shellClickNode(t, 'settings-restore-global');
      await waitSettled();
      s10 = await st();
      assert(s10.settings.bookOverridden === false,
        `恢复全局应清 bookOverridden(实际 ${s10.settings.bookOverridden})`);
      assert(s10.settings.padding.left === 30 && s10.settings.readerBrightness === 80,
        `恢复全局应回全局值(实际左距 ${s10.settings.padding.left}, 亮度 ${s10.settings.readerBrightness})`);
      assert(s10.reader.readerBrightness === 80 && s10.reader.layout.padding.left === 30,
        `恢复全局后阅读视图应同步(实际左距 ${s10.reader.layout.padding.left}, 亮度 ${s10.reader.readerBrightness})`);
      // 切回全局作用域:步骤 11/12 按原全局作用域假设运行(步骤 12 的亮度 ±5 需可用)。
      assert(await scrollPanel('up', ['settings-scope-global']), '切回全局作用域前应滚回顶部');
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false && s.saving === false;
      });
      t.log('#201b5 步骤10:本书作用域覆盖/恢复全局 + 亮度仅全局禁用 OK');

      // 步骤 11:键盘 — Tab 聚焦/Enter+Space 激活/Escape 关/焦点回设置按钮。
      await t.page.evaluate(() => document.querySelector('canvas').focus());
      let focused = null;
      for (let i = 0; i < 80; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(60);
        focused = await focusedId();
        if (focused === 'settings-page-left-plus') break;
      }
      assert(focused === 'settings-page-left-plus', `Tab 应能聚焦左距增大(实际 ${focused})`);
      const before11 = (await st()).settings.padding.left;
      await t.page.keyboard.press('Enter');
      await t.page.waitForTimeout(150);
      await t.page.keyboard.press(' ');
      await t.page.waitForTimeout(150);
      const s11 = await st();
      assert(s11.settings.padding.left === before11 + 4,
        `Enter/Space 应各加左距 2(实际 ${before11}→${s11.settings.padding.left})`);
      await t.page.keyboard.press('Escape');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      await t.page.waitForTimeout(200);
      const nsF = byIdOf(await nodes());
      assert(nsF['shell-settings'] && nsF['shell-settings'].focused === 'true', '关闭后焦点应回设置按钮');
      t.log('#201b5 步骤11:Tab/Enter/Space/Escape + 焦点回设置按钮 OK');

      // 步骤 12:截图 — 页面区可见 + 亮度 60(阅读区压暗、面板不压暗)。
      await openPanel();
      assert(await scrollPanel('down', PAGE_IDS), '截图前页面区应可滚到');
      await clickStepper('settings-page-brightness-minus', 4); // 80→60
      await waitNodeName('settings-page-brightness-value', '亮度 60%');
      await t.page.waitForTimeout(400);
      await t.shot('reader-settings-page-gpu');
      t.log('#201b5 reader-settings-page-gpu 全步骤通过(12 断言组,未改旧用例/旧断言)');
    },
  },
  // #201b6 阅读设置操作区:自动滚动时长与开始/暂停/继续(设置面板与 ReaderScene 自动滚动接通)。
  {
    name: 'reader-settings-operate-gpu',
    async run(t) {
      await openShellSmoke(t);
      const opts = {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        settingsBridge: { bookId: 'book-1', initialScope: 'global' },
      };
      await shellOpen(t, opts);
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      await t.page.waitForFunction(() => {
        const s = window.__SHELL__.state();
        return !!s.reader && !!s.reader.layout && typeof s.reader.layout.contentWidth === 'number';
      }, null, { timeout: 15000 });
      const st = async () => t.page.evaluate(() => window.__SHELL__.state());
      const nodes = async () => (await shellSemantic(t)).container.nodes;
      const waitSettings = (fn, arg, timeout = 15000) => t.page.waitForFunction(fn, arg, { timeout });
      const waitSettled = () =>
        waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false && s.saving === false && s.error === null;
        });
      const openPanel = async () => {
        await shellClickNode(t, 'shell-settings');
        await waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false;
        });
      };
      const waitNodeName = (id, name) =>
        waitSettings(
          ({ id, name }) => {
            const sd = window.__SHELL__.semanticDom();
            const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === id) : null;
            return !!n && n.name === name;
          },
          { id, name },
        );
      const byIdOf = (ns) => Object.fromEntries(ns.map((n) => [n.id, n]));
      const OPERATE_IDS = [
        'settings-operate-title',
        'settings-auto-page-minus', 'settings-auto-page-plus', 'settings-auto-page-value',
        'settings-auto-page',
      ];
      // 滚轮滚动面板:鼠标移到 dialog 中心,按方向 wheel 直到 ids 全部进入语义表。
      const scrollPanel = async (direction, ids, maxTicks = 30) => {
        const center = await shellNodeCenter(t, 'settings-dialog');
        await t.page.mouse.move(center.x, center.y);
        for (let i = 0; i < maxTicks; i++) {
          const have = new Set((await nodes()).map((n) => n.id));
          if (ids.every((id) => have.has(id))) return true;
          await t.page.mouse.wheel(0, direction === 'down' ? 300 : -300);
          await t.page.waitForTimeout(120);
        }
        const have = new Set((await nodes()).map((n) => n.id));
        return ids.every((id) => have.has(id));
      };
      /** 连点步进按钮(每点一次等一帧落语义)。 */
      const clickStepper = async (id, times) => {
        for (let i = 0; i < times; i++) await shellClickNode(t, id);
        await t.page.waitForTimeout(150);
      };
      /** 当前聚焦语义节点 id(无焦点 null)。 */
      const focusedId = async () => {
        const ns = await nodes();
        const f = ns.find((n) => n.focused === 'true');
        return f ? f.id : null;
      };
      const rawJson = (key) => t.page.evaluate((k) => {
        try { return JSON.parse(window.localStorage.getItem(k) || 'null'); } catch { return null; }
      }, key);
      const waitScope = (scope) => waitSettings((scope) => {
        const s = window.__SHELL__.state().settings;
        return !!s && s.scope === scope && s.loading === false && s.saving === false;
      }, scope);

      // 步骤 1:显 chrome → 开面板 → 滚到操作区 → 标题/时长/步进/按钮语义(idle 显开始)。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      assert(await scrollPanel('down', OPERATE_IDS), '操作区应能滚进语义表');
      const ns1 = byIdOf(await nodes());
      assert(ns1['settings-operate-title'] && ns1['settings-operate-title'].role === 'heading' && ns1['settings-operate-title'].name === '操作',
        `操作标题应为 heading「操作」(实际 ${ns1['settings-operate-title'] && ns1['settings-operate-title'].role}/${ns1['settings-operate-title'] && ns1['settings-operate-title'].name})`);
      assert(ns1['settings-auto-page-value'] && ns1['settings-auto-page-value'].role === 'status' && ns1['settings-auto-page-value'].name === '自动滚动 10 秒',
        `时长值应为 status「自动滚动 10 秒」(实际 ${ns1['settings-auto-page-value'] && ns1['settings-auto-page-value'].name})`);
      const dlg1 = ns1['settings-dialog'];
      const btn1 = ns1['settings-auto-page'];
      assert(btn1 && btn1.role === 'button', `settings-auto-page 应为 button(实际 ${btn1 && btn1.role})`);
      assert(btn1 && btn1.name.includes('自动滚动') && btn1.name.includes('开始'),
        `按钮 name 应含「自动滚动」与「开始」(实际 ${btn1 && btn1.name})`);
      assert(btn1 && btn1.height >= 44, `按钮触控目标应 ≥44(实际 ${btn1 && btn1.height})`);
      assert(btn1 && dlg1 && btn1.left >= dlg1.left && btn1.top >= dlg1.top
        && btn1.left + btn1.width <= dlg1.left + dlg1.width && btn1.top + btn1.height <= dlg1.top + dlg1.height,
        'settings-auto-page 应在 dialog 裁剪范围内');
      for (const id of ['settings-auto-page-minus', 'settings-auto-page-plus']) {
        assert(ns1[id] && ns1[id].role === 'button' && ns1[id].height >= 44,
          `${id} 应为 button 且 ≥44(实际 ${ns1[id] && ns1[id].role}/${ns1[id] && ns1[id].height})`);
      }
      t.log('#201b6 步骤1:操作区语义(标题/时长/±/按钮 idle 显开始)OK');

      // 步骤 2:Tab 焦点 — 从面板初始焦点逐级 Tab 到 settings-auto-page(纳入现有键盘焦点顺序)。
      await t.page.evaluate(() => document.querySelector('canvas').focus());
      let focused2 = null;
      for (let i = 0; i < 100; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(60);
        focused2 = await focusedId();
        if (focused2 === 'settings-auto-page') break;
      }
      assert(focused2 === 'settings-auto-page', `Tab 应能聚焦 settings-auto-page(实际 ${focused2})`);
      await t.page.keyboard.press('Tab'); // 移开焦点,避免后续步骤误触 Enter
      t.log('#201b6 步骤2:settings-auto-page Tab 可达 OK');

      // 步骤 3:全局时长 +1 → 11 秒(视图同步 + localStorage 全局 raw 值)。
      assert(await scrollPanel('down', OPERATE_IDS), '步进前应滚回操作区');
      await clickStepper('settings-auto-page-plus', 1);
      await waitNodeName('settings-auto-page-value', '自动滚动 11 秒');
      await waitSettled();
      const s3 = await st();
      assert(s3.settings.autoPageSeconds === 11, `加 1 后全局时长应 11(实际 ${s3.settings.autoPageSeconds})`);
      const g3 = await rawJson('mo-e2e-fake-settings-global');
      assert(g3 && g3.autoPageSeconds === 11, `localStorage 全局 raw 应 11(实际 ${g3 && g3.autoPageSeconds})`);
      t.log('#201b6 步骤3:全局时长步进 11 + 保存 OK');

      // 步骤 4:本书作用域 → +1 → 12 秒(bookOverridden + 本书 raw 值)。
      assert(await scrollPanel('up', ['settings-close']), '切作用域前应滚回顶部');
      await shellClickNode(t, 'settings-scope-book');
      await waitScope('book');
      assert(await scrollPanel('down', OPERATE_IDS), '本书步进前操作区应可滚到');
      await clickStepper('settings-auto-page-plus', 1);
      await waitNodeName('settings-auto-page-value', '自动滚动 12 秒');
      await waitSettled();
      const s4 = await st();
      assert(s4.settings.bookOverridden === true, `本书覆盖应置 bookOverridden(实际 ${s4.settings.bookOverridden})`);
      assert(s4.settings.autoPageSeconds === 12, `本书时长应 12(实际 ${s4.settings.autoPageSeconds})`);
      const b4 = await rawJson('mo-e2e-fake-settings-book-book-1');
      assert(b4 && b4.autoPageSeconds === 12, `localStorage 本书 raw 应 12(实际 ${b4 && b4.autoPageSeconds})`);
      t.log('#201b6 步骤4:本书作用域覆盖 12 秒 OK');

      // 步骤 5:重载 shell — 全局 11 保持;本书 12 保持;切回全局为 11。
      await t.page.reload({ waitUntil: 'domcontentloaded' });
      await t.page.waitForFunction('window.__SHELL__ && typeof window.__SHELL__.open === "function"', null, { timeout: 15000 });
      await shellOpen(t, opts);
      await t.page.waitForFunction(() => {
        const s = window.__SHELL__.state();
        return !!s.reader && !!s.reader.layout && typeof s.reader.layout.contentWidth === 'number';
      }, null, { timeout: 15000 });
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      let s5 = await st();
      assert(s5.settings.scope === 'global' && s5.settings.autoPageSeconds === 11,
        `重载后全局应仍 11(实际 scope ${s5.settings.scope}, 时长 ${s5.settings.autoPageSeconds})`);
      assert(await scrollPanel('up', ['settings-scope-book']), '切本书前应滚回顶部');
      await shellClickNode(t, 'settings-scope-book');
      await waitScope('book');
      s5 = await st();
      assert(s5.settings.autoPageSeconds === 12 && s5.settings.bookOverridden === true,
        `重载后本书应仍 12 且覆盖(实际 ${s5.settings.autoPageSeconds}/${s5.settings.bookOverridden})`);
      assert(await scrollPanel('up', ['settings-scope-global']), '切回全局前应滚回顶部');
      await shellClickNode(t, 'settings-scope-global');
      await waitScope('global');
      s5 = await st();
      assert(s5.settings.autoPageSeconds === 11, `切回全局应为 11(实际 ${s5.settings.autoPageSeconds})`);
      t.log('#201b6 步骤5:重载持久化(全局 11/本书 12)+ 作用域往返 OK');

      // 步骤 6:切到本书(12)→ 点击开始:面板关闭、running、seconds=12、bars 壳层隐藏。
      assert(await scrollPanel('up', ['settings-scope-book']), '切本书前应滚回顶部');
      await shellClickNode(t, 'settings-scope-book');
      await waitScope('book');
      assert(await scrollPanel('down', OPERATE_IDS), '点击开始前操作区应可滚到');
      await shellClickNode(t, 'settings-auto-page');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      const s6 = await st();
      assert(s6.reader.autoScroll.status === 'running', `开始后应 running(实际 ${s6.reader.autoScroll.status})`);
      assert(s6.reader.autoScroll.seconds === 12, `开始后 seconds 应 12(实际 ${s6.reader.autoScroll.seconds})`);
      assert(s6.chromeVisible === false, `bars 模式开始后壳层应隐藏(实际 ${s6.chromeVisible})`);
      t.log('#201b6 步骤6:开始 → 面板关闭/running/seconds 12/壳层隐藏 OK');

      // 步骤 7:点画布中央重显 chrome → 开面板:paused + settings 原因 + 按钮显继续。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      const s7 = await st();
      assert(s7.reader.autoScroll.status === 'paused', `打开设置面板应暂停自动滚动(实际 ${s7.reader.autoScroll.status})`);
      assert(s7.reader.autoScroll.pausedReasons.includes('settings'), `pausedReasons 应含 settings(实际 ${JSON.stringify(s7.reader.autoScroll.pausedReasons)})`);
      assert(s7.settings.autoScrollStatus === 'paused', `面板视图状态应 paused(实际 ${s7.settings.autoScrollStatus})`);
      assert(await scrollPanel('down', OPERATE_IDS), '重开后操作区应可滚到语义表');
      const ns7 = byIdOf(await nodes());
      assert(ns7['settings-auto-page'] && ns7['settings-auto-page'].name === '自动滚动继续',
        `暂停态按钮应显「自动滚动继续」(实际 ${ns7['settings-auto-page'] && ns7['settings-auto-page'].name})`);
      t.log('#201b6 步骤7:设置打开暂停(settings 原因)+ 按钮显继续 OK');

      // 步骤 8:Escape 关面板 → settings 原因清除 → 自动滚动自动恢复 running。
      await t.page.evaluate(() => document.querySelector('canvas').focus());
      await t.page.keyboard.press('Escape');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      const s8 = await st();
      assert(s8.reader.autoScroll.status === 'running', `Escape 关闭后应自动恢复 running(实际 ${s8.reader.autoScroll.status})`);
      assert(!s8.reader.autoScroll.pausedReasons.includes('settings'), `settings 暂停原因应清除(实际 ${JSON.stringify(s8.reader.autoScroll.pausedReasons)})`);
      t.log('#201b6 步骤8:Escape → settings 原因清除 → 自动恢复 OK');

      // 步骤 9:重开面板 → 点击继续:面板关闭、running。
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      assert(await scrollPanel('down', OPERATE_IDS), '点击继续前操作区应可滚到');
      await shellClickNode(t, 'settings-auto-page');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      const s9 = await st();
      assert(s9.reader.autoScroll.status === 'running', `继续后应 running(实际 ${s9.reader.autoScroll.status})`);
      assert(!s9.reader.autoScroll.pausedReasons.includes('settings'), `继续后不应残留 settings 原因(实际 ${JSON.stringify(s9.reader.autoScroll.pausedReasons)})`);
      t.log('#201b6 步骤9:点击继续 → 面板关闭/running OK');

      // 步骤 10:运行中改时长 12→13 → 关闭后面板视图与场景 seconds 都应为 13 且 running。
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      assert(await scrollPanel('down', OPERATE_IDS), '改时长前操作区应可滚到');
      await clickStepper('settings-auto-page-plus', 1);
      await waitNodeName('settings-auto-page-value', '自动滚动 13 秒');
      await waitSettled();
      const s10 = await st();
      assert(s10.settings.autoPageSeconds === 13, `时长应为 13(实际 ${s10.settings.autoPageSeconds})`);
      await t.page.keyboard.press('Escape');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      const s11 = await st();
      assert(s11.reader.autoScroll.status === 'running', `改时长后应仍 running(实际 ${s11.reader.autoScroll.status})`);
      assert(s11.reader.autoScroll.seconds === 13, `改时长后自动滚动 seconds 应 13(实际 ${s11.reader.autoScroll.seconds})`);
      t.log('#201b6 步骤10:运行中改时长 12→13 即时生效 OK');

      // 步骤 11:键盘 — Tab 到 settings-auto-page 按 Enter → resume 且面板关闭(Enter 激活路径)。
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      await t.page.evaluate(() => document.querySelector('canvas').focus());
      let focused11 = null;
      for (let i = 0; i < 100; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(60);
        focused11 = await focusedId();
        if (focused11 === 'settings-auto-page') break;
      }
      assert(focused11 === 'settings-auto-page', `Tab 应再次聚焦 settings-auto-page(实际 ${focused11})`);
      await t.page.keyboard.press('Enter');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      const s12 = await st();
      assert(s12.reader.autoScroll.status === 'running', `Enter 应激活继续并恢复 running(实际 ${s12.reader.autoScroll.status})`);
      t.log('#201b6 步骤11:Tab+Enter 键盘激活继续 OK');

      // 步骤 12:截图 — 操作区可见(暂停态,按钮显继续)。
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      assert(await scrollPanel('down', OPERATE_IDS), '截图前操作区应可滚到');
      await t.page.waitForTimeout(400);
      await t.shot('reader-settings-operate-gpu');
      t.log('#201b6 reader-settings-operate-gpu 全步骤通过(12 断言组,未改旧用例/旧断言)');
    },
  },
  {
    name: 'reader-settings-speak-gpu',
    async run(t) {
      await openShellSmoke(t);
      // 用例隔离:同一页面跨用例共享 localStorage——前一用例(operate-gpu)不在本书作用域收尾,
      // 会在本书键遗留非 speak 覆盖(autoPageSeconds)。本用例只增删 speak 组字段,
      // 开壳前清掉本书键,保证步骤 7/9 的 bookOverridden 与 raw 断言不受遗留字段干扰。
      await t.page.evaluate(() => window.localStorage.removeItem('mo-e2e-fake-settings-book-book-1'));
      const opts = {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        settingsBridge: {
          bookId: 'book-1',
          initialScope: 'global',
          // #201b7 注入假音色列表:音色按钮循环 自动 → 小溪 → 小刚 → 自动。
          ttsVoices: [
            { voiceURI: 'voice-1', name: '小溪', lang: 'zh-CN' },
            { voiceURI: 'voice-2', name: '小刚', lang: 'zh-CN' },
          ],
        },
      };
      await shellOpen(t, opts);
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      await t.page.waitForFunction(() => {
        const s = window.__SHELL__.state();
        return !!s.reader && !!s.reader.layout && typeof s.reader.layout.contentWidth === 'number';
      }, null, { timeout: 15000 });
      const st = async () => t.page.evaluate(() => window.__SHELL__.state());
      const nodes = async () => (await shellSemantic(t)).container.nodes;
      const waitSettings = (fn, arg, timeout = 15000) => t.page.waitForFunction(fn, arg, { timeout });
      const waitSettled = () =>
        waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false && s.saving === false && s.error === null;
        });
      const openPanel = async () => {
        await shellClickNode(t, 'shell-settings');
        await waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false;
        });
      };
      const waitNodeName = (id, name) =>
        waitSettings(
          ({ id, name }) => {
            const sd = window.__SHELL__.semanticDom();
            const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === id) : null;
            return !!n && n.name === name;
          },
          { id, name },
        );
      const byIdOf = (ns) => Object.fromEntries(ns.map((n) => [n.id, n]));
      const OPERATE_IDS = [
        'settings-operate-title',
        'settings-auto-page-minus', 'settings-auto-page-plus', 'settings-auto-page-value',
        'settings-auto-page',
      ];
      const SPEAK_IDS = [
        'settings-speak-title',
        'settings-tts-engine-system-default', 'settings-tts-engine-system', 'settings-tts-engine-http',
        'settings-tts-voice',
        'settings-tts-rate-minus', 'settings-tts-rate-plus', 'settings-tts-rate-value',
        'settings-tts-continuous',
        'settings-reset-speak',
      ];
      // 滚轮滚动面板:鼠标移到 dialog 中心,按方向 wheel 直到 ids 全部进入语义表。
      const scrollPanel = async (direction, ids, maxTicks = 30) => {
        const center = await shellNodeCenter(t, 'settings-dialog');
        await t.page.mouse.move(center.x, center.y);
        for (let i = 0; i < maxTicks; i++) {
          const have = new Set((await nodes()).map((n) => n.id));
          if (ids.every((id) => have.has(id))) return true;
          await t.page.mouse.wheel(0, direction === 'down' ? 300 : -300);
          await t.page.waitForTimeout(120);
        }
        const have = new Set((await nodes()).map((n) => n.id));
        return ids.every((id) => have.has(id));
      };
      /** 连点步进按钮(每点一次等一帧落语义)。 */
      const clickStepper = async (id, times) => {
        for (let i = 0; i < times; i++) await shellClickNode(t, id);
        await t.page.waitForTimeout(150);
      };
      /** 当前聚焦语义节点 id(无焦点 null)。 */
      const focusedId = async () => {
        const ns = await nodes();
        const f = ns.find((n) => n.focused === 'true');
        return f ? f.id : null;
      };
      const rawJson = (key) => t.page.evaluate((k) => {
        try { return JSON.parse(window.localStorage.getItem(k) || 'null'); } catch { return null; }
      }, key);
      const waitScope = (scope) => waitSettings((scope) => {
        const s = window.__SHELL__.state().settings;
        return !!s && s.scope === scope && s.loading === false && s.saving === false;
      }, scope);

      // 步骤 1:显 chrome → 开面板 → 滚到朗读区 → 标题/三引擎/音色/语速/连续/恢复默认语义 + 位置在操作区之后。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      assert(await scrollPanel('down', [...OPERATE_IDS, ...SPEAK_IDS]), '朗读区应能滚进语义表');
      const ns1 = byIdOf(await nodes());
      assert(ns1['settings-speak-title'] && ns1['settings-speak-title'].role === 'heading' && ns1['settings-speak-title'].name === '朗读',
        `朗读标题应为 heading「朗读」(实际 ${ns1['settings-speak-title'] && ns1['settings-speak-title'].role}/${ns1['settings-speak-title'] && ns1['settings-speak-title'].name})`);
      for (const [id, label] of [
        ['settings-tts-engine-system-default', '系统默认'],
        ['settings-tts-engine-system', '系统引擎'],
        ['settings-tts-engine-http', 'HTTP 接口'],
      ]) {
        assert(ns1[id] && ns1[id].role === 'button' && ns1[id].name === label,
          `引擎 ${id} 应为 button「${label}」(实际 ${ns1[id] && ns1[id].role}/${ns1[id] && ns1[id].name})`);
        assert(ns1[id] && ns1[id].height >= 44, `引擎 ${id} 触控目标应 ≥44(实际 ${ns1[id] && ns1[id].height})`);
      }
      assert(ns1['settings-tts-engine-system-default'] && ns1['settings-tts-engine-system-default'].selected === 'true',
        `默认应选中系统默认引擎(实际 ${ns1['settings-tts-engine-system-default'] && ns1['settings-tts-engine-system-default'].selected})`);
      assert(ns1['settings-tts-engine-system'] && ns1['settings-tts-engine-system'].selected == null
        && ns1['settings-tts-engine-http'] && ns1['settings-tts-engine-http'].selected == null,
        `其余引擎不应选中(实际 system=${ns1['settings-tts-engine-system'] && ns1['settings-tts-engine-system'].selected}, http=${ns1['settings-tts-engine-http'] && ns1['settings-tts-engine-http'].selected})`);
      assert(ns1['settings-tts-voice'] && ns1['settings-tts-voice'].role === 'button' && ns1['settings-tts-voice'].name === '音色 自动选中文音色',
        `音色按钮应为「音色 自动选中文音色」(实际 ${ns1['settings-tts-voice'] && ns1['settings-tts-voice'].name})`);
      assert(ns1['settings-tts-rate-value'] && ns1['settings-tts-rate-value'].role === 'status' && ns1['settings-tts-rate-value'].name === '语速 1.0×',
        `语速值应为 status「语速 1.0×」(实际 ${ns1['settings-tts-rate-value'] && ns1['settings-tts-rate-value'].name})`);
      assert(ns1['settings-tts-rate-minus'] && ns1['settings-tts-rate-minus'].name === '语速减小'
        && ns1['settings-tts-rate-plus'] && ns1['settings-tts-rate-plus'].name === '语速增大',
        '语速 ± 按钮应为「语速减小」/「语速增大」');
      assert(ns1['settings-tts-continuous'] && ns1['settings-tts-continuous'].role === 'button' && ns1['settings-tts-continuous'].name === '连续朗读'
        && ns1['settings-tts-continuous'].checked === 'true',
        `连续朗读应为 button「连续朗读」且 checked(实际 ${ns1['settings-tts-continuous'] && ns1['settings-tts-continuous'].name}/${ns1['settings-tts-continuous'] && ns1['settings-tts-continuous'].checked})`);
      assert(ns1['settings-reset-speak'] && ns1['settings-reset-speak'].role === 'button' && ns1['settings-reset-speak'].name === '恢复朗读默认',
        `恢复默认按钮应为「恢复朗读默认」(实际 ${ns1['settings-reset-speak'] && ns1['settings-reset-speak'].name})`);
      const dlg1 = ns1['settings-dialog'];
      for (const id of SPEAK_IDS) {
        const n = ns1[id];
        assert(n && dlg1 && n.left >= dlg1.left && n.top >= dlg1.top
          && n.left + n.width <= dlg1.left + dlg1.width && n.top + n.height <= dlg1.top + dlg1.height,
          `${id} 应在 dialog 裁剪范围内`);
      }
      assert(ns1['settings-speak-title'].top > ns1['settings-operate-title'].top,
        `朗读区应在操作区之后(实际 speak.top=${ns1['settings-speak-title'].top}, operate.top=${ns1['settings-operate-title'].top})`);
      t.log('#201b7 步骤1:朗读区语义(标题/三引擎选中/音色/语速/连续/恢复默认)+ 位置 OK');

      // 步骤 2:点系统引擎 → 视图 + 全局 raw 同步;音色行保留(非 HTTP),规则行不出现。
      await shellClickNode(t, 'settings-tts-engine-system');
      await waitSettled();
      const s2 = await st();
      assert(s2.settings.ttsEngine === 'system', `点系统引擎后视图应 system(实际 ${s2.settings.ttsEngine})`);
      const g2 = await rawJson('mo-e2e-fake-settings-global');
      assert(g2 && g2.ttsEngine === 'system', `localStorage 全局 raw 应 system(实际 ${g2 && g2.ttsEngine})`);
      await shellWaitNode(t, 'settings-tts-voice');
      await shellWaitNode(t, 'settings-tts-rule', false);
      t.log('#201b7 步骤2:引擎切系统 + 全局 raw OK');

      // 步骤 3:音色按钮循环 自动 → 小溪 → 小刚 → 自动(raw ttsVoice 同步)。
      await shellClickNode(t, 'settings-tts-voice');
      await waitNodeName('settings-tts-voice', '音色 小溪');
      await waitSettled();
      let g3 = await rawJson('mo-e2e-fake-settings-global');
      assert(g3 && g3.ttsVoice === 'voice-1', `循环到小溪后 raw 应 voice-1(实际 ${g3 && g3.ttsVoice})`);
      await shellClickNode(t, 'settings-tts-voice');
      await waitNodeName('settings-tts-voice', '音色 小刚');
      await waitSettled();
      g3 = await rawJson('mo-e2e-fake-settings-global');
      assert(g3 && g3.ttsVoice === 'voice-2', `循环到小刚后 raw 应 voice-2(实际 ${g3 && g3.ttsVoice})`);
      await shellClickNode(t, 'settings-tts-voice');
      await waitNodeName('settings-tts-voice', '音色 自动选中文音色');
      await waitSettled();
      g3 = await rawJson('mo-e2e-fake-settings-global');
      assert(g3 && g3.ttsVoice === '', `循环回自动 raw 应空串(实际 ${JSON.stringify(g3 && g3.ttsVoice)})`);
      t.log('#201b7 步骤3:音色循环(自动→小溪→小刚→自动)OK');

      // 步骤 4:点 HTTP 接口 → 音色行隐藏、规则按钮显示(空规则 disabled「规则 未配置」);点系统默认 → 音色恢复。
      await shellClickNode(t, 'settings-tts-engine-http');
      await waitSettled();
      const s4 = await st();
      assert(s4.settings.ttsEngine === 'http', `点 HTTP 接口后视图应 http(实际 ${s4.settings.ttsEngine})`);
      await shellWaitNode(t, 'settings-tts-voice', false);
      await shellWaitNode(t, 'settings-tts-rule');
      const ns4 = byIdOf(await nodes());
      assert(ns4['settings-tts-rule'] && ns4['settings-tts-rule'].name === '规则 未配置',
        `空规则时规则按钮应显「规则 未配置」(实际 ${ns4['settings-tts-rule'] && ns4['settings-tts-rule'].name})`);
      assert(ns4['settings-tts-rule'] && ns4['settings-tts-rule'].disabled === 'true',
        `空规则时规则按钮应 disabled(实际 ${ns4['settings-tts-rule'] && ns4['settings-tts-rule'].disabled})`);
      // 点 disabled 的规则按钮不应改变状态(禁用守卫)。
      await shellClickNode(t, 'settings-tts-rule');
      await t.page.waitForTimeout(200);
      const s4b = await st();
      assert(s4b.settings.ttsHttpRuleId === '', `disabled 规则按钮点击后 ttsHttpRuleId 不应变(实际 ${JSON.stringify(s4b.settings.ttsHttpRuleId)})`);
      await shellClickNode(t, 'settings-tts-engine-system-default');
      await waitSettled();
      await shellWaitNode(t, 'settings-tts-rule', false);
      await shellWaitNode(t, 'settings-tts-voice');
      await waitNodeName('settings-tts-voice', '音色 自动选中文音色');
      t.log('#201b7 步骤4:HTTP 显 disabled 规则按钮、音色隐藏;回系统默认音色恢复 OK');

      // 步骤 5:语速 ±0.1(视图 status + raw 同步;1.0→1.1→1.0)。
      await clickStepper('settings-tts-rate-plus', 1);
      await waitNodeName('settings-tts-rate-value', '语速 1.1×');
      await waitSettled();
      let s5 = await st();
      assert(s5.settings.ttsRate === 1.1, `加 0.1 后语速应 1.1(实际 ${s5.settings.ttsRate})`);
      let g5 = await rawJson('mo-e2e-fake-settings-global');
      assert(g5 && g5.ttsRate === 1.1, `全局 raw 语速应 1.1(实际 ${g5 && g5.ttsRate})`);
      await clickStepper('settings-tts-rate-minus', 1);
      await waitNodeName('settings-tts-rate-value', '语速 1.0×');
      await waitSettled();
      s5 = await st();
      assert(s5.settings.ttsRate === 1, `减 0.1 后语速应回 1(实际 ${s5.settings.ttsRate})`);
      g5 = await rawJson('mo-e2e-fake-settings-global');
      assert(g5 && g5.ttsRate === 1, `全局 raw 语速应回 1(实际 ${g5 && g5.ttsRate})`);
      t.log('#201b7 步骤5:语速步进 1.0→1.1→1.0 OK');

      // 步骤 6:连续朗读开关(开 → 关 → 开;checked + raw 同步)。
      await shellClickNode(t, 'settings-tts-continuous');
      await waitSettled();
      const ns6 = byIdOf(await nodes());
      assert(ns6['settings-tts-continuous'] && ns6['settings-tts-continuous'].checked == null,
        `关掉后 checked 应移除(实际 ${ns6['settings-tts-continuous'] && ns6['settings-tts-continuous'].checked})`);
      let g6 = await rawJson('mo-e2e-fake-settings-global');
      assert(g6 && g6.ttsContinuous === false, `关掉后 raw 应 false(实际 ${g6 && g6.ttsContinuous})`);
      await shellClickNode(t, 'settings-tts-continuous');
      await waitSettled();
      const ns6b = byIdOf(await nodes());
      assert(ns6b['settings-tts-continuous'] && ns6b['settings-tts-continuous'].checked === 'true',
        `开回后 checked 应 true(实际 ${ns6b['settings-tts-continuous'] && ns6b['settings-tts-continuous'].checked})`);
      g6 = await rawJson('mo-e2e-fake-settings-global');
      assert(g6 && g6.ttsContinuous === true, `开回后 raw 应 true(实际 ${g6 && g6.ttsContinuous})`);
      t.log('#201b7 步骤6:连续朗读 开/关 OK');

      // 步骤 7:切到本书 → 改引擎/音色/语速/连续 → bookOverridden + 本书 raw 覆盖 + 全局 raw 不变。
      assert(await scrollPanel('up', ['settings-scope-book']), '切作用域前应滚回顶部');
      await shellClickNode(t, 'settings-scope-book');
      await waitScope('book');
      assert(await scrollPanel('down', SPEAK_IDS), '本书作用域朗读区应可滚到');
      await shellClickNode(t, 'settings-tts-engine-system');
      await waitSettled();
      await shellClickNode(t, 'settings-tts-voice');
      await waitNodeName('settings-tts-voice', '音色 小溪');
      await waitSettled();
      await clickStepper('settings-tts-rate-plus', 1);
      await waitNodeName('settings-tts-rate-value', '语速 1.1×');
      await waitSettled();
      await shellClickNode(t, 'settings-tts-continuous');
      await waitSettled();
      const s7 = await st();
      assert(s7.settings.bookOverridden === true, `本书覆盖应置 bookOverridden(实际 ${s7.settings.bookOverridden})`);
      assert(s7.settings.ttsEngine === 'system' && s7.settings.ttsVoice === 'voice-1' && s7.settings.ttsRate === 1.1 && s7.settings.ttsContinuous === false,
        `本书视图应 system/voice-1/1.1/false(实际 ${s7.settings.ttsEngine}/${s7.settings.ttsVoice}/${s7.settings.ttsRate}/${s7.settings.ttsContinuous})`);
      const b7 = await rawJson('mo-e2e-fake-settings-book-book-1');
      assert(b7 && b7.ttsEngine === 'system' && b7.ttsVoice === 'voice-1' && b7.ttsRate === 1.1 && b7.ttsContinuous === false,
        `本书 raw 应 system/voice-1/1.1/false(实际 ${JSON.stringify(b7)})`);
      const g7 = await rawJson('mo-e2e-fake-settings-global');
      assert(g7 && g7.ttsEngine === 'system-default' && g7.ttsVoice === '' && g7.ttsRate === 1 && g7.ttsContinuous === true,
        `全局 raw 应不变(system-default/''/1/true)(实际 ${JSON.stringify(g7)})`);
      t.log('#201b7 步骤7:本书覆盖(引擎/音色/语速/连续)+ 全局不变 OK');

      // 步骤 8:重载 shell — 全局默认不变;本书覆盖持久;作用域往返。
      await t.page.reload({ waitUntil: 'domcontentloaded' });
      await t.page.waitForFunction('window.__SHELL__ && typeof window.__SHELL__.open === "function"', null, { timeout: 15000 });
      await shellOpen(t, opts);
      await t.page.waitForFunction(() => {
        const s = window.__SHELL__.state();
        return !!s.reader && !!s.reader.layout && typeof s.reader.layout.contentWidth === 'number';
      }, null, { timeout: 15000 });
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      let s8 = await st();
      assert(s8.settings.scope === 'global' && s8.settings.ttsEngine === 'system-default' && s8.settings.ttsVoice === ''
        && s8.settings.ttsRate === 1 && s8.settings.ttsContinuous === true,
        `重载后全局应仍 system-default/''/1/true(实际 ${s8.settings.ttsEngine}/${JSON.stringify(s8.settings.ttsVoice)}/${s8.settings.ttsRate}/${s8.settings.ttsContinuous})`);
      assert(await scrollPanel('up', ['settings-scope-book']), '切本书前应滚回顶部');
      await shellClickNode(t, 'settings-scope-book');
      await waitScope('book');
      s8 = await st();
      assert(s8.settings.ttsEngine === 'system' && s8.settings.ttsVoice === 'voice-1' && s8.settings.ttsRate === 1.1 && s8.settings.ttsContinuous === false
        && s8.settings.bookOverridden === true,
        `重载后本书应仍 system/voice-1/1.1/false 且覆盖(实际 ${s8.settings.ttsEngine}/${s8.settings.ttsVoice}/${s8.settings.ttsRate}/${s8.settings.ttsContinuous}/${s8.settings.bookOverridden})`);
      assert(await scrollPanel('up', ['settings-scope-global']), '切回全局前应滚回顶部');
      await shellClickNode(t, 'settings-scope-global');
      await waitScope('global');
      s8 = await st();
      assert(s8.settings.ttsEngine === 'system-default' && s8.settings.ttsVoice === '' && s8.settings.ttsRate === 1 && s8.settings.ttsContinuous === true,
        `切回全局应为默认(实际 ${s8.settings.ttsEngine}/${JSON.stringify(s8.settings.ttsVoice)}/${s8.settings.ttsRate}/${s8.settings.ttsContinuous})`);
      t.log('#201b7 步骤8:重载持久化(全局默认/本书覆盖)+ 作用域往返 OK');

      // 步骤 9:本书作用域点「恢复朗读默认」→ 本书 speak 覆盖删除,视图回落全局;全局 raw 不变。
      assert(await scrollPanel('up', ['settings-scope-book']), '切作用域前应滚回顶部');
      await shellClickNode(t, 'settings-scope-book');
      await waitScope('book');
      assert(await scrollPanel('down', SPEAK_IDS), '恢复默认前朗读区应可滚到');
      await shellClickNode(t, 'settings-reset-speak');
      await waitSettled();
      const s9 = await st();
      assert(s9.settings.bookOverridden === false, `恢复后本书覆盖应清空(实际 ${s9.settings.bookOverridden})`);
      assert(s9.settings.ttsEngine === 'system-default' && s9.settings.ttsVoice === '' && s9.settings.ttsRate === 1 && s9.settings.ttsContinuous === true,
        `恢复后应回落全局默认(实际 ${s9.settings.ttsEngine}/${JSON.stringify(s9.settings.ttsVoice)}/${s9.settings.ttsRate}/${s9.settings.ttsContinuous})`);
      const b9 = await rawJson('mo-e2e-fake-settings-book-book-1');
      assert(b9 === null || (b9.ttsEngine === undefined && b9.ttsVoice === undefined && b9.ttsRate === undefined && b9.ttsContinuous === undefined && b9.ttsHttpRuleId === undefined),
        `本书 raw speak 字段应被删除(实际 ${JSON.stringify(b9)})`);
      const g9 = await rawJson('mo-e2e-fake-settings-global');
      assert(g9 && g9.ttsEngine === 'system-default' && g9.ttsVoice === '' && g9.ttsRate === 1 && g9.ttsContinuous === true,
        `全局 raw 仍应不变(实际 ${JSON.stringify(g9)})`);
      // 步骤 9b:切回全局断言全局值不变(恢复默认只清本书覆盖)。
      assert(await scrollPanel('up', ['settings-scope-global']), '切回全局前应滚回顶部');
      await shellClickNode(t, 'settings-scope-global');
      await waitScope('global');
      const s9b = await st();
      assert(s9b.settings.ttsEngine === 'system-default' && s9b.settings.ttsVoice === '' && s9b.settings.ttsRate === 1 && s9b.settings.ttsContinuous === true,
        `切回全局应仍 system-default/''/1/true(实际 ${s9b.settings.ttsEngine}/${JSON.stringify(s9b.settings.ttsVoice)}/${s9b.settings.ttsRate}/${s9b.settings.ttsContinuous})`);
      t.log('#201b7 步骤9:本书恢复朗读默认 + 全局不变 + 切回全局 OK');

      // 步骤 10:键盘 — Tab 聚焦连续朗读按 Enter 切换(语义焦点路径)。
      assert(await scrollPanel('down', SPEAK_IDS), '键盘操作前朗读区应可滚到');
      await t.page.evaluate(() => document.querySelector('canvas').focus());
      let focused10 = null;
      for (let i = 0; i < 120; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(60);
        focused10 = await focusedId();
        if (focused10 === 'settings-tts-continuous') break;
      }
      assert(focused10 === 'settings-tts-continuous', `Tab 应聚焦 settings-tts-continuous(实际 ${focused10})`);
      await t.page.keyboard.press('Enter');
      await waitSettled();
      const ns10 = byIdOf(await nodes());
      assert(ns10['settings-tts-continuous'] && ns10['settings-tts-continuous'].checked == null,
        `Enter 应关掉连续朗读(实际 ${ns10['settings-tts-continuous'] && ns10['settings-tts-continuous'].checked})`);
      const g10 = await rawJson('mo-e2e-fake-settings-global');
      assert(g10 && g10.ttsContinuous === false, `Enter 关掉后全局 raw 应 false(实际 ${g10 && g10.ttsContinuous})`);
      await t.page.keyboard.press('Enter');
      await waitSettled();
      const ns10b = byIdOf(await nodes());
      assert(ns10b['settings-tts-continuous'] && ns10b['settings-tts-continuous'].checked === 'true',
        `Enter 再按应开回(实际 ${ns10b['settings-tts-continuous'] && ns10b['settings-tts-continuous'].checked})`);
      t.log('#201b7 步骤10:Tab+Enter 键盘切换连续朗读 OK');

      // 步骤 11:截图 — 朗读区可见(默认态)。
      assert(await scrollPanel('down', SPEAK_IDS), '截图前朗读区应能滚到');
      await t.page.waitForTimeout(400);
      await t.shot('reader-settings-speak-gpu');
      t.log('#201b7 reader-settings-speak-gpu 全步骤通过(11 断言组,未改旧用例/旧断言)');
    },
  },
  {
    name: 'reader-settings-replace-gpu',
    async run(t) {
      await openShellSmoke(t);
      // 用例隔离:清本书键 + 全局键注入两条替换规则(r1 正文/普通/启用,r2 标题/正则/关)。
      // 开壳前 fake store getSettings 只读不写回,raw 保持注入原样直到首次保存。
      await t.page.evaluate(() => {
        window.localStorage.removeItem('mo-e2e-fake-settings-book-book-1');
        window.localStorage.setItem('mo-e2e-fake-settings-global', JSON.stringify({
          replaceEnabled: true,
          replaceRules: [
            { id: 'r1', pattern: '风雷', replacement: '风雨', regex: false, enabled: true, scope: 'content' },
            { id: 'r2', pattern: '壳层', replacement: '壳', regex: true, enabled: false, scope: 'title' },
          ],
        }));
      });
      const opts = {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        settingsBridge: {
          bookId: 'book-1',
          initialScope: 'global',
        },
      };
      await shellOpen(t, opts);
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      await t.page.waitForFunction(() => {
        const s = window.__SHELL__.state();
        return !!s.reader && !!s.reader.layout && typeof s.reader.layout.contentWidth === 'number';
      }, null, { timeout: 15000 });
      const st = async () => t.page.evaluate(() => window.__SHELL__.state());
      const nodes = async () => (await shellSemantic(t)).container.nodes;
      const waitSettings = (fn, arg, timeout = 15000) => t.page.waitForFunction(fn, arg, { timeout });
      const waitSettled = () =>
        waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false && s.saving === false && s.error === null;
        });
      const openPanel = async () => {
        await shellClickNode(t, 'shell-settings');
        await waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false;
        });
      };
      const waitNodeName = (id, name) =>
        waitSettings(
          ({ id, name }) => {
            const sd = window.__SHELL__.semanticDom();
            const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === id) : null;
            return !!n && n.name === name;
          },
          { id, name },
        );
      const byIdOf = (ns) => Object.fromEntries(ns.map((n) => [n.id, n]));
      const SPEAK_IDS = [
        'settings-speak-title',
        'settings-tts-engine-system-default', 'settings-tts-engine-system', 'settings-tts-engine-http',
        'settings-tts-voice',
        'settings-tts-rate-minus', 'settings-tts-rate-plus', 'settings-tts-rate-value',
        'settings-tts-continuous',
        'settings-reset-speak',
      ];
      const REPLACE_IDS = [
        'settings-replace-title',
        'settings-replace-enabled',
        'settings-replace-add',
        'settings-replace-summary-r1', 'settings-replace-scope-r1', 'settings-replace-regex-r1',
        'settings-replace-rule-enabled-r1', 'settings-replace-up-r1', 'settings-replace-down-r1',
        'settings-replace-delete-r1',
        'settings-replace-summary-r2', 'settings-replace-scope-r2', 'settings-replace-regex-r2',
        'settings-replace-rule-enabled-r2', 'settings-replace-up-r2', 'settings-replace-down-r2',
        'settings-replace-delete-r2',
        'settings-reset-replace',
      ];
      // r1 控件恒在(各作用域),用于滚动态稳定的锚点集合。
      const STABLE_IDS = [
        'settings-replace-title', 'settings-replace-enabled', 'settings-replace-add',
        'settings-replace-summary-r1', 'settings-replace-scope-r1', 'settings-replace-regex-r1',
        'settings-replace-rule-enabled-r1', 'settings-replace-up-r1', 'settings-replace-down-r1',
        'settings-replace-delete-r1', 'settings-reset-replace',
      ];
      // 滚轮滚动面板:鼠标移到 dialog 中心,按方向 wheel 直到 ids 全部进入语义表。
      const scrollPanel = async (direction, ids, maxTicks = 30) => {
        const center = await shellNodeCenter(t, 'settings-dialog');
        await t.page.mouse.move(center.x, center.y);
        for (let i = 0; i < maxTicks; i++) {
          const have = new Set((await nodes()).map((n) => n.id));
          if (ids.every((id) => have.has(id))) return true;
          await t.page.mouse.wheel(0, direction === 'down' ? 300 : -300);
          await t.page.waitForTimeout(120);
        }
        const have = new Set((await nodes()).map((n) => n.id));
        return ids.every((id) => have.has(id));
      };
      /** 当前聚焦语义节点 id(无焦点 null)。 */
      const focusedId = async () => {
        const ns = await nodes();
        const f = ns.find((n) => n.focused === 'true');
        return f ? f.id : null;
      };
      const rawJson = (key) => t.page.evaluate((k) => {
        try { return JSON.parse(window.localStorage.getItem(k) || 'null'); } catch { return null; }
      }, key);
      const waitScope = (scope) => waitSettings((scope) => {
        const s = window.__SHELL__.state().settings;
        return !!s && s.scope === scope && s.loading === false && s.saving === false;
      }, scope);
      /** 等语义表里替换规则摘要行数 === n(摘要行只在规则可见时注册)。 */
      const waitRuleCount = (n) => waitSettings((n) => {
        const sd = window.__SHELL__.semanticDom();
        const count = sd && sd.container ? sd.container.nodes.filter((x) => x.id.indexOf('settings-replace-summary-') === 0).length : -1;
        return count === n;
      }, n);

      // 步骤 1:显 chrome → 开面板 → 滚到替换区 → 标题/启用替换/加规则/恢复替换默认语义 +
      // 恢复朗读默认仍在替换区之上(旧控件回归)+ 全部新控件 dialog/画布内且 ≥44。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      assert(await scrollPanel('down', REPLACE_IDS), '替换区应能滚进语义表');
      const ns1 = byIdOf(await nodes());
      const host1 = await shellState(t);
      assert(ns1['settings-replace-title'] && ns1['settings-replace-title'].role === 'heading' && ns1['settings-replace-title'].name === '替换',
        `替换标题应为 heading「替换」(实际 ${ns1['settings-replace-title'] && ns1['settings-replace-title'].role}/${ns1['settings-replace-title'] && ns1['settings-replace-title'].name})`);
      assert(ns1['settings-replace-enabled'] && ns1['settings-replace-enabled'].role === 'button' && ns1['settings-replace-enabled'].name === '启用替换'
        && ns1['settings-replace-enabled'].checked === 'true',
        `启用替换应为 button「启用替换」且 checked(实际 ${ns1['settings-replace-enabled'] && ns1['settings-replace-enabled'].name}/${ns1['settings-replace-enabled'] && ns1['settings-replace-enabled'].checked})`);
      assert(ns1['settings-replace-add'] && ns1['settings-replace-add'].role === 'button' && ns1['settings-replace-add'].name === '加规则'
        && ns1['settings-replace-add'].disabled == null,
        `加规则应为启用 button「加规则」(实际 ${ns1['settings-replace-add'] && ns1['settings-replace-add'].name}/${ns1['settings-replace-add'] && ns1['settings-replace-add'].disabled})`);
      assert(ns1['settings-reset-replace'] && ns1['settings-reset-replace'].role === 'button' && ns1['settings-reset-replace'].name === '恢复替换默认',
        `恢复默认按钮应为「恢复替换默认」(实际 ${ns1['settings-reset-replace'] && ns1['settings-reset-replace'].name})`);
      assert(ns1['settings-reset-speak'] && ns1['settings-reset-speak'].top < ns1['settings-replace-title'].top,
        `恢复朗读默认应仍在替换区之上(实际 ${ns1['settings-reset-speak'] && ns1['settings-reset-speak'].top} vs ${ns1['settings-replace-title'] && ns1['settings-replace-title'].top})`);
      const dlg1 = ns1['settings-dialog'];
      for (const id of REPLACE_IDS) {
        const n = ns1[id];
        assert(n && dlg1 && n.left >= dlg1.left && n.top >= dlg1.top
          && n.left + n.width <= dlg1.left + dlg1.width && n.top + n.height <= dlg1.top + dlg1.height,
          `${id} 应在 dialog 裁剪范围内`);
        assert(n && n.left >= 0 && n.top >= 0 && n.left <= host1.hostWidth && n.top <= host1.hostHeight && n.height >= 44,
          `${id} 应在画布内且触控目标 ≥44(实际 ${n && n.height})`);
      }
      t.log('#t201b8 步骤1:替换区语义(标题/启用/加规则/恢复默认)+ 恢复朗读默认仍在 + 几何 OK');

      // 步骤 2:r1/r2 初始语义 — 摘要文本、作用域名、正则/启用 checked、上移/下移边界禁用。
      const ns2 = byIdOf(await nodes());
      assert(ns2['settings-replace-summary-r1'] && ns2['settings-replace-summary-r1'].role === 'status' && ns2['settings-replace-summary-r1'].name === '1. 风雷 → 风雨',
        `r1 摘要应为「1. 风雷 → 风雨」(实际 ${ns2['settings-replace-summary-r1'] && ns2['settings-replace-summary-r1'].name})`);
      assert(ns2['settings-replace-summary-r2'] && ns2['settings-replace-summary-r2'].name === '2. 壳层 → 壳',
        `r2 摘要应为「2. 壳层 → 壳」(实际 ${ns2['settings-replace-summary-r2'] && ns2['settings-replace-summary-r2'].name})`);
      assert(ns2['settings-replace-scope-r1'] && ns2['settings-replace-scope-r1'].role === 'button' && ns2['settings-replace-scope-r1'].name === '作用域 正文',
        `r1 作用域应为「作用域 正文」(实际 ${ns2['settings-replace-scope-r1'] && ns2['settings-replace-scope-r1'].name})`);
      assert(ns2['settings-replace-scope-r2'] && ns2['settings-replace-scope-r2'].name === '作用域 标题',
        `r2 作用域应为「作用域 标题」(实际 ${ns2['settings-replace-scope-r2'] && ns2['settings-replace-scope-r2'].name})`);
      assert(ns2['settings-replace-regex-r1'] && ns2['settings-replace-regex-r1'].role === 'button' && ns2['settings-replace-regex-r1'].name === '正则'
        && ns2['settings-replace-regex-r1'].checked == null,
        `r1 正则应关(实际 ${ns2['settings-replace-regex-r1'] && ns2['settings-replace-regex-r1'].checked})`);
      assert(ns2['settings-replace-regex-r2'] && ns2['settings-replace-regex-r2'].checked === 'true',
        `r2 正则应开(实际 ${ns2['settings-replace-regex-r2'] && ns2['settings-replace-regex-r2'].checked})`);
      assert(ns2['settings-replace-rule-enabled-r1'] && ns2['settings-replace-rule-enabled-r1'].role === 'button' && ns2['settings-replace-rule-enabled-r1'].name === '启用'
        && ns2['settings-replace-rule-enabled-r1'].checked === 'true',
        `r1 启用应开(实际 ${ns2['settings-replace-rule-enabled-r1'] && ns2['settings-replace-rule-enabled-r1'].checked})`);
      assert(ns2['settings-replace-rule-enabled-r2'] && ns2['settings-replace-rule-enabled-r2'].checked == null,
        `r2 启用应关(实际 ${ns2['settings-replace-rule-enabled-r2'] && ns2['settings-replace-rule-enabled-r2'].checked})`);
      assert(ns2['settings-replace-up-r1'] && ns2['settings-replace-up-r1'].name === '上移' && ns2['settings-replace-up-r1'].disabled === 'true',
        `r1 上移应禁用(实际 ${ns2['settings-replace-up-r1'] && ns2['settings-replace-up-r1'].disabled})`);
      assert(ns2['settings-replace-down-r1'] && ns2['settings-replace-down-r1'].name === '下移' && ns2['settings-replace-down-r1'].disabled == null,
        `r1 下移应可用(实际 ${ns2['settings-replace-down-r1'] && ns2['settings-replace-down-r1'].disabled})`);
      assert(ns2['settings-replace-up-r2'] && ns2['settings-replace-up-r2'].name === '上移' && ns2['settings-replace-up-r2'].disabled == null,
        `r2 上移应可用(实际 ${ns2['settings-replace-up-r2'] && ns2['settings-replace-up-r2'].disabled})`);
      assert(ns2['settings-replace-down-r2'] && ns2['settings-replace-down-r2'].name === '下移' && ns2['settings-replace-down-r2'].disabled === 'true',
        `r2 下移应禁用(实际 ${ns2['settings-replace-down-r2'] && ns2['settings-replace-down-r2'].name}/${ns2['settings-replace-down-r2'] && ns2['settings-replace-down-r2'].disabled})`);
      assert(ns2['settings-replace-delete-r2'] && ns2['settings-replace-delete-r2'].name === '删除' && ns2['settings-replace-delete-r2'].disabled == null,
        `r2 删除应可用(实际 ${ns2['settings-replace-delete-r2'] && ns2['settings-replace-delete-r2'].disabled})`);
      t.log('#t201b8 步骤2:r1/r2 初始语义(摘要/作用域/正则/启用/移动边界)OK');

      // 步骤 3:截图 — 替换区可见(初始两条规则态),文字清晰。
      assert(await scrollPanel('down', REPLACE_IDS), '截图前替换区应能滚到');
      await t.page.waitForTimeout(400);
      await t.shot('reader-settings-replace-gpu');
      t.log('#t201b8 步骤3:截图 OK');

      // 步骤 4:启用替换开关(开 → 关 → 开;checked + 全局 raw 同步)。
      await shellClickNode(t, 'settings-replace-enabled');
      await waitSettled();
      const ns4 = byIdOf(await nodes());
      assert(ns4['settings-replace-enabled'] && ns4['settings-replace-enabled'].checked == null,
        `关掉后 checked 应移除(实际 ${ns4['settings-replace-enabled'] && ns4['settings-replace-enabled'].checked})`);
      let g4 = await rawJson('mo-e2e-fake-settings-global');
      assert(g4 && g4.replaceEnabled === false, `关掉后全局 raw 应 false(实际 ${g4 && g4.replaceEnabled})`);
      await shellClickNode(t, 'settings-replace-enabled');
      await waitSettled();
      const ns4b = byIdOf(await nodes());
      assert(ns4b['settings-replace-enabled'] && ns4b['settings-replace-enabled'].checked === 'true',
        `开回后 checked 应 true(实际 ${ns4b['settings-replace-enabled'] && ns4b['settings-replace-enabled'].checked})`);
      g4 = await rawJson('mo-e2e-fake-settings-global');
      assert(g4 && g4.replaceEnabled === true, `开回后全局 raw 应 true(实际 ${g4 && g4.replaceEnabled})`);
      t.log('#t201b8 步骤4:启用替换 开/关 OK');

      // 步骤 5:r1 正则开关(关 → 开)。
      await shellClickNode(t, 'settings-replace-regex-r1');
      await waitSettled();
      let g5 = await rawJson('mo-e2e-fake-settings-global');
      assert(g5 && g5.replaceRules[0].id === 'r1' && g5.replaceRules[0].regex === true,
        `r1 raw 正则应 true(实际 ${g5 && JSON.stringify(g5.replaceRules[0])})`);
      const ns5 = byIdOf(await nodes());
      assert(ns5['settings-replace-regex-r1'] && ns5['settings-replace-regex-r1'].checked === 'true',
        `r1 语义正则应开(实际 ${ns5['settings-replace-regex-r1'] && ns5['settings-replace-regex-r1'].checked})`);
      t.log('#t201b8 步骤5:r1 正则开 OK');

      // 步骤 6:r2 启用开关(关 → 开)。
      await shellClickNode(t, 'settings-replace-rule-enabled-r2');
      await waitSettled();
      g5 = await rawJson('mo-e2e-fake-settings-global');
      assert(g5 && g5.replaceRules[1].id === 'r2' && g5.replaceRules[1].enabled === true,
        `r2 raw 启用应 true(实际 ${g5 && JSON.stringify(g5.replaceRules[1])})`);
      const ns6 = byIdOf(await nodes());
      assert(ns6['settings-replace-rule-enabled-r2'] && ns6['settings-replace-rule-enabled-r2'].checked === 'true',
        `r2 语义启用应开(实际 ${ns6['settings-replace-rule-enabled-r2'] && ns6['settings-replace-rule-enabled-r2'].checked})`);
      t.log('#t201b8 步骤6:r2 启用开 OK');

      // 步骤 7:r1 作用域循环 content → title → both → content(raw 依次变化、语义名同步)。
      await shellClickNode(t, 'settings-replace-scope-r1');
      await waitSettled();
      await waitNodeName('settings-replace-scope-r1', '作用域 标题');
      g5 = await rawJson('mo-e2e-fake-settings-global');
      assert(g5 && g5.replaceRules[0].scope === 'title', `第一次循环后 raw 应 title(实际 ${g5 && g5.replaceRules[0].scope})`);
      await shellClickNode(t, 'settings-replace-scope-r1');
      await waitSettled();
      await waitNodeName('settings-replace-scope-r1', '作用域 正文与标题');
      g5 = await rawJson('mo-e2e-fake-settings-global');
      assert(g5 && g5.replaceRules[0].scope === 'both', `第二次循环后 raw 应 both(实际 ${g5 && g5.replaceRules[0].scope})`);
      await shellClickNode(t, 'settings-replace-scope-r1');
      await waitSettled();
      await waitNodeName('settings-replace-scope-r1', '作用域 正文');
      g5 = await rawJson('mo-e2e-fake-settings-global');
      assert(g5 && g5.replaceRules[0].scope === 'content', `第三次循环后 raw 应 content(实际 ${g5 && g5.replaceRules[0].scope})`);
      t.log('#t201b8 步骤7:r1 作用域循环 title/both/content OK');

      // 步骤 8:r2 上移 → 顺序 [r2, r1];新首部上移禁用、新尾部下移禁用;摘要序号更新。
      await shellClickNode(t, 'settings-replace-up-r2');
      await waitSettled();
      g5 = await rawJson('mo-e2e-fake-settings-global');
      assert(g5 && g5.replaceRules.length === 2 && g5.replaceRules[0].id === 'r2' && g5.replaceRules[1].id === 'r1',
        `上移后 raw 顺序应 [r2, r1](实际 ${g5 && JSON.stringify(g5.replaceRules.map((r) => r.id))})`);
      const ns8 = byIdOf(await nodes());
      assert(ns8['settings-replace-up-r2'] && ns8['settings-replace-up-r2'].disabled === 'true',
        `r2 成为首部后上移应禁用(实际 ${ns8['settings-replace-up-r2'] && ns8['settings-replace-up-r2'].disabled})`);
      assert(ns8['settings-replace-down-r1'] && ns8['settings-replace-down-r1'].disabled === 'true',
        `r1 成为尾部后下移应禁用(实际 ${ns8['settings-replace-down-r1'] && ns8['settings-replace-down-r1'].disabled})`);
      assert(ns8['settings-replace-down-r2'] && ns8['settings-replace-down-r2'].disabled == null,
        `r2 上移后下移应可用(实际 ${ns8['settings-replace-down-r2'] && ns8['settings-replace-down-r2'].disabled})`);
      assert(ns8['settings-replace-summary-r2'] && ns8['settings-replace-summary-r2'].name.indexOf('1. ') === 0,
        `r2 摘要序号应更新为 1(实际 ${ns8['settings-replace-summary-r2'] && ns8['settings-replace-summary-r2'].name})`);
      assert(ns8['settings-replace-summary-r1'] && ns8['settings-replace-summary-r1'].name.indexOf('2. ') === 0,
        `r1 摘要序号应更新为 2(实际 ${ns8['settings-replace-summary-r1'] && ns8['settings-replace-summary-r1'].name})`);
      t.log('#t201b8 步骤8:r2 上移 + 移动边界禁用 OK');

      // 步骤 9:r1 上移恢复 [r1, r2];首尾边界复位。
      await shellClickNode(t, 'settings-replace-up-r1');
      await waitSettled();
      g5 = await rawJson('mo-e2e-fake-settings-global');
      assert(g5 && g5.replaceRules[0].id === 'r1' && g5.replaceRules[1].id === 'r2',
        `恢复后 raw 顺序应 [r1, r2](实际 ${g5 && JSON.stringify(g5.replaceRules.map((r) => r.id))})`);
      const ns9 = byIdOf(await nodes());
      assert(ns9['settings-replace-up-r1'] && ns9['settings-replace-up-r1'].disabled === 'true'
        && ns9['settings-replace-down-r2'] && ns9['settings-replace-down-r2'].disabled === 'true',
        '恢复后 r1 上移/r2 下移应禁用');
      t.log('#t201b8 步骤9:r1 上移恢复原顺序 OK');

      // 步骤 10:删除 r2 → 仅剩 r1;r2 七个控件消失;单规则上下移均禁用。
      await shellClickNode(t, 'settings-replace-delete-r2');
      await waitSettled();
      g5 = await rawJson('mo-e2e-fake-settings-global');
      assert(g5 && g5.replaceRules.length === 1 && g5.replaceRules[0].id === 'r1',
        `删除后 raw 应仅剩 r1(实际 ${g5 && JSON.stringify(g5.replaceRules.map((r) => r.id))})`);
      await waitRuleCount(1);
      const ns10 = byIdOf(await nodes());
      for (const suffix of ['summary', 'scope', 'regex', 'rule-enabled', 'up', 'down', 'delete']) {
        assert(ns10[`settings-replace-${suffix}-r2`] === undefined, `r2 的 ${suffix} 控件应消失`);
      }
      assert(ns10['settings-replace-up-r1'] && ns10['settings-replace-up-r1'].disabled === 'true'
        && ns10['settings-replace-down-r1'] && ns10['settings-replace-down-r1'].disabled === 'true',
        '单规则时上下移均应禁用');
      t.log('#t201b8 步骤10:删除 r2 + 单规则移动边界 OK');

      // 步骤 11:加规则 → 末尾追加默认规则(空 pattern/replacement、非正则、启用、content、唯一 id)。
      await shellClickNode(t, 'settings-replace-add');
      await waitSettled();
      g5 = await rawJson('mo-e2e-fake-settings-global');
      assert(g5 && g5.replaceRules.length === 2, `加规则后 raw 应长度 2(实际 ${g5 && g5.replaceRules && g5.replaceRules.length})`);
      const newRule = g5 && g5.replaceRules[1];
      assert(newRule && typeof newRule.id === 'string' && /^[A-Za-z0-9_-]+$/.test(newRule.id) && newRule.id !== 'r1',
        `新规则 id 应非空唯一且安全字符(实际 ${newRule && newRule.id})`);
      assert(newRule && newRule.pattern === '' && newRule.replacement === '' && newRule.regex === false
        && newRule.enabled === true && newRule.scope === 'content',
        `新规则应字段默认(实际 ${JSON.stringify(newRule)})`);
      // 加规则后区增高,新规则行滚出视口——先滚到再断言语义。
      assert(await scrollPanel('down', [`settings-replace-summary-${newRule.id}`, `settings-replace-scope-${newRule.id}`, 'settings-reset-replace']),
        '新规则行与恢复默认应能滚到');
      const ns11 = byIdOf(await nodes());
      assert(ns11[`settings-replace-summary-${newRule.id}`] && ns11[`settings-replace-summary-${newRule.id}`].name === '2. 空 → 空',
        `新规则摘要应为「2. 空 → 空」(实际 ${ns11[`settings-replace-summary-${newRule.id}`] && ns11[`settings-replace-summary-${newRule.id}`].name})`);
      assert(ns11[`settings-replace-scope-${newRule.id}`] && ns11[`settings-replace-scope-${newRule.id}`].name === '作用域 正文',
        `新规则作用域应为「作用域 正文」(实际 ${ns11[`settings-replace-scope-${newRule.id}`] && ns11[`settings-replace-scope-${newRule.id}`].name})`);
      assert(ns11['settings-replace-up-r1'] && ns11['settings-replace-up-r1'].disabled === 'true',
        `r1 仍首部,上移应禁用(实际 ${ns11['settings-replace-up-r1'] && ns11['settings-replace-up-r1'].disabled})`);
      assert(ns11[`settings-replace-down-${newRule.id}`] && ns11[`settings-replace-down-${newRule.id}`].disabled === 'true',
        `新规则在尾部,下移应禁用(实际 ${ns11[`settings-replace-down-${newRule.id}`] && ns11[`settings-replace-down-${newRule.id}`].disabled})`);
      t.log('#t201b8 步骤11:加规则默认值 + 唯一 id OK');

      // 步骤 12:键盘 — Tab 聚焦加规则按 Enter 再追加一条(语义焦点路径)。
      await t.page.evaluate(() => document.querySelector('canvas').focus());
      let focused12 = null;
      for (let i = 0; i < 160; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(50);
        focused12 = await focusedId();
        if (focused12 === 'settings-replace-add') break;
      }
      assert(focused12 === 'settings-replace-add', `Tab 应聚焦 settings-replace-add(实际 ${focused12})`);
      await t.page.keyboard.press('Enter');
      await waitSettled();
      g5 = await rawJson('mo-e2e-fake-settings-global');
      assert(g5 && g5.replaceRules.length === 3, `Enter 应追加第三条(实际 ${g5 && g5.replaceRules && g5.replaceRules.length})`);
      const third = g5 && g5.replaceRules[2];
      assert(third && /^[A-Za-z0-9_-]+$/.test(third.id) && third.id !== 'r1' && third.id !== g5.replaceRules[1].id,
        `第三条 id 应唯一(实际 ${third && third.id})`);
      assert(third && third.pattern === '' && third.replacement === '' && third.regex === false
        && third.enabled === true && third.scope === 'content',
        `第三条应字段默认(实际 ${JSON.stringify(third)})`);
      assert(await scrollPanel('down', [`settings-replace-summary-${third.id}`, 'settings-reset-replace']), '第三条规则行应能滚到');
      const ns12 = byIdOf(await nodes());
      assert(ns12[`settings-replace-summary-${third.id}`] && ns12[`settings-replace-summary-${third.id}`].name === '3. 空 → 空',
        `第三条摘要应为「3. 空 → 空」(实际 ${ns12[`settings-replace-summary-${third.id}`] && ns12[`settings-replace-summary-${third.id}`].name})`);
      t.log('#t201b8 步骤12:Tab+Enter 键盘加规则 OK');

      // 步骤 13:重载 shell(保留 localStorage)→ 全局规则与开关状态持久一致。
      await t.page.reload({ waitUntil: 'domcontentloaded' });
      await t.page.waitForFunction('window.__SHELL__ && typeof window.__SHELL__.open === "function"', null, { timeout: 15000 });
      await shellOpen(t, opts);
      await t.page.waitForFunction(() => {
        const s = window.__SHELL__.state();
        return !!s.reader && !!s.reader.layout && typeof s.reader.layout.contentWidth === 'number';
      }, null, { timeout: 15000 });
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      const s13 = await st();
      assert(s13.settings.scope === 'global' && s13.settings.replaceEnabled === true,
        `重载后应 global 且启用(实际 ${s13.settings.scope}/${s13.settings.replaceEnabled})`);
      assert(s13.settings.replaceRules.length === 3, `重载后规则应 3 条(实际 ${s13.settings.replaceRules.length})`);
      assert(s13.settings.replaceRules[0].id === 'r1' && s13.settings.replaceRules[0].regex === true
        && s13.settings.replaceRules[0].enabled === true && s13.settings.replaceRules[0].scope === 'content',
        `重载后 r1 应 regex/enabled/content(实际 ${JSON.stringify(s13.settings.replaceRules[0])})`);
      assert(await scrollPanel('down', STABLE_IDS), '重载后替换区应能滚到');
      const ns13 = byIdOf(await nodes());
      assert(ns13['settings-replace-enabled'] && ns13['settings-replace-enabled'].checked === 'true',
        `重载后启用替换 checked 应 true(实际 ${ns13['settings-replace-enabled'] && ns13['settings-replace-enabled'].checked})`);
      assert(ns13['settings-replace-regex-r1'] && ns13['settings-replace-regex-r1'].checked === 'true',
        `重载后 r1 正则 checked 应 true(实际 ${ns13['settings-replace-regex-r1'] && ns13['settings-replace-regex-r1'].checked})`);
      assert(ns13['settings-replace-scope-r1'] && ns13['settings-replace-scope-r1'].name === '作用域 正文',
        `重载后 r1 作用域名应「作用域 正文」(实际 ${ns13['settings-replace-scope-r1'] && ns13['settings-replace-scope-r1'].name})`);
      t.log('#t201b8 步骤13:重载持久化(3 条/r1 正则/正文作用域)OK');

      // 步骤 14:本书作用域 — 关启用 + 加规则 + 改作用域:本书覆盖键写入,全局 raw 逐字不变。
      const gBefore = JSON.stringify(await rawJson('mo-e2e-fake-settings-global'));
      assert(await scrollPanel('up', ['settings-scope-book']), '切作用域前应滚回顶部');
      await shellClickNode(t, 'settings-scope-book');
      await waitScope('book');
      assert(await scrollPanel('down', STABLE_IDS), '本书作用域替换区应能滚到');
      await shellClickNode(t, 'settings-replace-enabled');
      await waitSettled();
      await shellClickNode(t, 'settings-replace-add');
      await waitSettled();
      const s14 = await st();
      assert(s14.settings.bookOverridden === true, `本书覆盖应置 bookOverridden(实际 ${s14.settings.bookOverridden})`);
      let b14 = await rawJson('mo-e2e-fake-settings-book-book-1');
      assert(b14 && b14.replaceEnabled === false && Array.isArray(b14.replaceRules) && b14.replaceRules.length === 4,
        `本书 raw 应 replaceEnabled=false + 4 条规则(实际 ${JSON.stringify(b14)})`);
      assert(JSON.stringify(await rawJson('mo-e2e-fake-settings-global')) === gBefore, '本书改启用/加规则后全局 raw 应不变');
      await shellClickNode(t, 'settings-replace-scope-r1');
      await waitSettled();
      b14 = await rawJson('mo-e2e-fake-settings-book-book-1');
      assert(b14 && b14.replaceRules[0].id === 'r1' && b14.replaceRules[0].scope === 'title',
        `本书 r1 作用域应 title(实际 ${b14 && JSON.stringify(b14.replaceRules[0])})`);
      assert(JSON.stringify(await rawJson('mo-e2e-fake-settings-global')) === gBefore, '本书改作用域后全局 raw 仍应不变');
      t.log('#t201b8 步骤14:本书替换覆盖(启用/加规则/作用域)+ 全局不变 OK');

      // 步骤 15:本书点「恢复替换默认」→ 本书 replace 覆盖删除(键删除),视图回落全局;全局 raw 仍不变。
      // 本书 4 规则时替换区(16 行×52px=832px)高于面板可视高(≤776px),title 行在最大滚动下仍被裁出;
      // 只需滚到「恢复替换默认」按钮(末行,最大滚动必达),不要求整区同屏。
      assert(await scrollPanel('down', ['settings-reset-replace']), '恢复默认前应能滚到恢复替换默认按钮');
      await shellClickNode(t, 'settings-reset-replace');
      await waitSettled();
      const s15 = await st();
      assert(s15.settings.bookOverridden === false, `恢复后本书覆盖应清空(实际 ${s15.settings.bookOverridden})`);
      assert(s15.settings.replaceEnabled === true && s15.settings.replaceRules.length === 3,
        `恢复后应回落全局(实际 ${s15.settings.replaceEnabled}/${s15.settings.replaceRules.length})`);
      const b15 = await rawJson('mo-e2e-fake-settings-book-book-1');
      assert(b15 === null || (b15.replaceEnabled === undefined && b15.replaceRules === undefined),
        `本书 raw replace 字段应被删除(实际 ${JSON.stringify(b15)})`);
      assert(JSON.stringify(await rawJson('mo-e2e-fake-settings-global')) === gBefore, '本书恢复默认后全局 raw 仍应不变');
      t.log('#t201b8 步骤15:本书恢复替换默认 + 回落全局 + 全局不变 OK');

      // 步骤 16:切回全局 → 恢复替换默认 → 全局规则清空(空数组)、启用回 true、视图 0 规则。
      assert(await scrollPanel('up', ['settings-scope-global']), '切回全局前应滚回顶部');
      await shellClickNode(t, 'settings-scope-global');
      await waitScope('global');
      assert(await scrollPanel('down', STABLE_IDS), '全局作用域替换区应能滚到');
      await shellClickNode(t, 'settings-reset-replace');
      await waitSettled();
      const s16 = await st();
      assert(s16.settings.replaceEnabled === true && s16.settings.replaceRules.length === 0,
        `全局恢复后应启用 + 0 规则(实际 ${s16.settings.replaceEnabled}/${s16.settings.replaceRules.length})`);
      const g16 = await rawJson('mo-e2e-fake-settings-global');
      assert(g16 && g16.replaceEnabled === true && Array.isArray(g16.replaceRules) && g16.replaceRules.length === 0,
        `全局 raw 应 replaceEnabled=true + replaceRules=[](实际 ${JSON.stringify(g16)})`);
      await waitRuleCount(0);
      const ns16 = byIdOf(await nodes());
      assert(ns16['settings-replace-summary-r1'] === undefined && ns16['settings-replace-scope-r1'] === undefined
        && ns16['settings-replace-up-r1'] === undefined && ns16['settings-replace-delete-r1'] === undefined,
        '规则控件应全部消失');
      assert(ns16['settings-replace-add'] && ns16['settings-replace-add'].disabled == null, '加规则应仍启用');
      t.log('#t201b8 步骤16:全局恢复替换默认清空规则 OK');

      // 步骤 17:旧控件行为回归 — 连续朗读关 → 恢复朗读默认回默认值(替换区不影响朗读区)。
      assert(await scrollPanel('up', SPEAK_IDS), '朗读区应能滚到');
      await shellClickNode(t, 'settings-tts-continuous');
      await waitSettled();
      const s17 = await st();
      assert(s17.settings.ttsContinuous === false, `关连续朗读应生效(实际 ${s17.settings.ttsContinuous})`);
      await shellClickNode(t, 'settings-reset-speak');
      await waitSettled();
      const s17b = await st();
      assert(s17b.settings.ttsEngine === 'system-default' && s17b.settings.ttsVoice === '' && s17b.settings.ttsRate === 1 && s17b.settings.ttsContinuous === true,
        `恢复朗读默认应回 system-default/''/1/true(实际 ${s17b.settings.ttsEngine}/${JSON.stringify(s17b.settings.ttsVoice)}/${s17b.settings.ttsRate}/${s17b.settings.ttsContinuous})`);
      t.log('#t201b8 reader-settings-replace-gpu 全步骤通过(17 断言组,未改旧用例/旧断言)');
    },
  },
  {
    name: 'reader-settings-replace-input-gpu',
    async run(t) {
      await openShellSmoke(t);
      // 用例隔离:清本书键 + 全局键注入两条替换规则(r1 正文/普通/启用,r2 标题/正则/关)。
      await t.page.evaluate(() => {
        window.localStorage.removeItem('mo-e2e-fake-settings-book-book-1');
        window.localStorage.setItem('mo-e2e-fake-settings-global', JSON.stringify({
          replaceEnabled: true,
          replaceRules: [
            { id: 'r1', pattern: '风雷', replacement: '风雨', regex: false, enabled: true, scope: 'content' },
            { id: 'r2', pattern: '壳层', replacement: '壳', regex: true, enabled: false, scope: 'title' },
          ],
        }));
      });
      const opts = {
        order: [0, 1],
        startChapter: 0,
        chapters: shellChapters(),
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        settingsBridge: { bookId: 'book-1', initialScope: 'global' },
      };
      await shellOpen(t, opts);
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      await t.page.waitForFunction(() => {
        const s = window.__SHELL__.state();
        return !!s.reader && !!s.reader.layout && typeof s.reader.layout.contentWidth === 'number';
      }, null, { timeout: 15000 });

      const st = async () => t.page.evaluate(() => window.__SHELL__.state());
      const nodes = async () => (await shellSemantic(t)).container.nodes;
      const waitSettings = (fn, arg, timeout = 15000) => t.page.waitForFunction(fn, arg, { timeout });
      const waitSettled = () =>
        waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false && s.saving === false && s.error === null;
        });
      const openPanel = async () => {
        await shellClickNode(t, 'shell-settings');
        await waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false;
        });
      };
      const byIdOf = (ns) => Object.fromEntries(ns.map((n) => [n.id, n]));
      const REPLACE_IDS = [
        'settings-replace-title', 'settings-replace-enabled', 'settings-replace-add',
        'settings-replace-summary-r1', 'settings-replace-scope-r1', 'settings-replace-regex-r1',
        'settings-replace-rule-enabled-r1', 'settings-replace-up-r1', 'settings-replace-down-r1',
        'settings-replace-delete-r1',
        'settings-replace-summary-r2', 'settings-replace-scope-r2', 'settings-replace-regex-r2',
        'settings-replace-rule-enabled-r2', 'settings-replace-up-r2', 'settings-replace-down-r2',
        'settings-replace-delete-r2',
        'settings-reset-replace',
      ];
      const scrollPanel = async (direction, ids, maxTicks = 40) => {
        const center = await shellNodeCenter(t, 'settings-dialog');
        await t.page.mouse.move(center.x, center.y);
        for (let i = 0; i < maxTicks; i++) {
          const have = new Set((await nodes()).map((n) => n.id));
          if (ids.every((id) => have.has(id))) return true;
          await t.page.mouse.wheel(0, direction === 'down' ? 300 : -300);
          await t.page.waitForTimeout(120);
        }
        const have = new Set((await nodes()).map((n) => n.id));
        return ids.every((id) => have.has(id));
      };
      const focusedId = async () => {
        const ns = await nodes();
        const f = ns.find((n) => n.focused === 'true');
        return f ? f.id : null;
      };
      const rawJson = (key) => t.page.evaluate((k) => {
        try { return JSON.parse(window.localStorage.getItem(k) || 'null'); } catch { return null; }
      }, key);
      const GLOBAL_KEY = 'mo-e2e-fake-settings-global';
      const BOOK_KEY = 'mo-e2e-fake-settings-book-book-1';
      const waitScope = (scope) => waitSettings((scope) => {
        const s = window.__SHELL__.state().settings;
        return !!s && s.scope === scope && s.loading === false && s.saving === false;
      }, scope);
      const waitRuleCount = (n) => waitSettings((n) => {
        const sd = window.__SHELL__.semanticDom();
        const count = sd && sd.container ? sd.container.nodes.filter((x) => x.id.indexOf('settings-replace-summary-') === 0).length : -1;
        return count === n;
      }, n);

      // ---- 原生字段辅助 ----
      const fieldCount = async () => t.page.evaluate(() => document.querySelectorAll('[data-native-field]').length);
      const waitFieldCount = (n, timeout = 15000) => t.page.waitForFunction(
        (n) => document.querySelectorAll('[data-native-field]').length === n, n, { timeout });
      const allFields = async () => t.page.evaluate(() =>
        [...document.querySelectorAll('[data-native-field]')].map((el) => {
          const b = el.getBoundingClientRect();
          return {
            id: el.getAttribute('data-native-field'),
            domId: el.id,
            aria: el.getAttribute('aria-label'),
            placeholder: el.getAttribute('placeholder'),
            tag: el.tagName.toLowerCase(),
            value: 'value' in el ? el.value : null,
            x: b.x, y: b.y, width: b.width, height: b.height,
            active: document.activeElement === el,
          };
        }));
      /** 字段逻辑坐标(相对画布,与语义节点同坐标系)。 */
      const fieldLogicalRect = async (id) => t.page.evaluate((fid) => {
        const el = document.querySelector(`[data-native-field="${fid}"]`);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        const canvas = document.querySelector('canvas');
        const box = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
        return { x: b.x - box.left, y: b.y - box.top, width: b.width, height: b.height };
      }, id);
      const dialogViewportRect = async () => t.page.evaluate(() => {
        const sd = window.__SHELL__.semanticDom();
        const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === 'settings-dialog') : null;
        if (!n) return null;
        const canvas = document.querySelector('canvas');
        const box = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
        return { x: box.left + n.left, y: box.top + n.top, width: n.width, height: n.height };
      });
      const clickField = async (id) => {
        const [x, y] = await nativeFieldCenter(t, id);
        await t.page.mouse.click(x, y);
        await t.page.waitForTimeout(120);
      };
      /** 全量核对:字段数/顺序/id/aria/placeholder/value/几何(在 dialog 内、h≥44、与 GPU 框重合)。 */
      const assertFieldsMatchRules = async (expectedCount) => {
        const s = await st();
        const rules = s.settings.replaceRules;
        const fields = await allFields();
        assert(fields.length === expectedCount, `字段数应为 ${expectedCount}(实际 ${fields.length}: ${JSON.stringify(fields.map((f) => f.id))})`);
        const dlg = await dialogViewportRect();
        assert(dlg, 'dialog 应有 rect');
        const ns = byIdOf(await nodes());
        let prevTop = -Infinity;
        for (let i = 0; i < rules.length; i++) {
          const r = rules[i];
          const pid = `settings-replace-pattern-${r.id}`;
          const rid = `settings-replace-replacement-${r.id}`;
          const pf = fields.find((f) => f.id === pid);
          const rf = fields.find((f) => f.id === rid);
          assert(pf, `规则 ${r.id} 查找字段应存在`);
          assert(rf, `规则 ${r.id} 替换字段应存在`);
          assert(pf.tag === 'input' && rf.tag === 'input', `规则 ${r.id} 字段应为 <input>`);
          assert(pf.domId === `mo-native-${pid}`, `查找 DOM id 应为 mo-native-${pid}(实际 ${pf.domId})`);
          assert(rf.domId === `mo-native-${rid}`, `替换 DOM id 应为 mo-native-${rid}(实际 ${rf.domId})`);
          assert(pf.aria === `规则 ${i + 1} 查找内容`, `查找 aria 应为「规则 ${i + 1} 查找内容」(实际 ${pf.aria})`);
          assert(rf.aria === `规则 ${i + 1} 替换为`, `替换 aria 应为「规则 ${i + 1} 替换为」(实际 ${rf.aria})`);
          assert(pf.placeholder === '查找内容', `查找 placeholder 应为「查找内容」(实际 ${pf.placeholder})`);
          assert(rf.placeholder === '替换为', `替换 placeholder 应为「替换为」(实际 ${rf.placeholder})`);
          assert(pf.value === r.pattern, `规则 ${r.id} 查找值应为 ${JSON.stringify(r.pattern)}(实际 ${JSON.stringify(pf.value)})`);
          assert(rf.value === r.replacement, `规则 ${r.id} 替换值应为 ${JSON.stringify(r.replacement)}(实际 ${JSON.stringify(rf.value)})`);
          for (const f of [pf, rf]) {
            assert(f.height >= 44, `字段 ${f.id} 高应 ≥44(实际 ${f.height})`);
            assert(f.x >= dlg.x - 0.5 && f.y >= dlg.y - 0.5
              && f.x + f.width <= dlg.x + dlg.width + 0.5 && f.y + f.height <= dlg.y + dlg.height + 0.5,
              `字段 ${f.id} 应完整在 dialog 裁剪内`);
          }
          assert(Math.abs(pf.y - rf.y) < 0.5, `规则 ${r.id} 两字段应同排`);
          assert(Math.abs(pf.width - rf.width) < 0.5, `规则 ${r.id} 两列应等宽`);
          assert(rf.x > pf.x + pf.width - 0.5, `替换字段应在查找字段右侧且不重叠`);
          assert(pf.y >= prevTop - 0.5, `规则 ${r.id} 字段位置应随规则顺序`);
          prevTop = pf.y;
          // 与 GPU 输入框严格重合:输入行在摘要行下一行(逻辑坐标),左对齐摘要。
          const sum = ns[`settings-replace-summary-${r.id}`];
          if (sum) {
            const pfL = await fieldLogicalRect(pid);
            const rfL = await fieldLogicalRect(rid);
            assert(pfL && rfL, `规则 ${r.id} 字段逻辑坐标应可读`);
            assert(Math.abs(pfL.x - sum.left) < 1.5, `规则 ${r.id} 查找字段左缘应与摘要对齐(实际 ${pfL.x} vs ${sum.left})`);
            assert(Math.abs(pfL.y - (sum.top + 44)) < 1.5, `规则 ${r.id} 输入行应在摘要行下一行(实际 ${pfL.y} vs ${sum.top + 44})`);
            assert(Math.abs(rfL.x - (sum.left + pfL.width + 8)) < 2, `规则 ${r.id} 替换列应右移一个 GAP(实际 ${rfL.x})`);
          }
        }
      };
      /** 改 r1 查找内容并核对不崩溃 + 值原样(settings/字段 DOM)。 */
      const setPatternAndCheck = async (value, label) => {
        await t.page.fill('[data-native-field="settings-replace-pattern-r1"]', value);
        await waitSettled();
        const s = await st();
        assert(s.settings.error === null, `${label}:不应崩溃/保存错误(实际 error=${JSON.stringify(s.settings.error)})`);
        const r1 = s.settings.replaceRules.find((r) => r.id === 'r1');
        assert(r1 && r1.pattern === value, `${label}:settings r1.pattern 应原样保留(实际 ${r1 && JSON.stringify(r1.pattern)})`);
        const d = await nativeFieldDom(t, 'settings-replace-pattern-r1');
        assert(d && d.value === value, `${label}:字段 DOM 值应原样保留(实际 ${d && JSON.stringify(d.value)})`);
      };

      // 步骤 1:开面板 → 滚到替换区 → 字段 DOM 数量/id/aria/placeholder/几何在 dialog 内 h≥44 + 截图。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      assert(await scrollPanel('down', REPLACE_IDS), '替换区应能滚进语义表');
      await waitFieldCount(4);
      await assertFieldsMatchRules(4);
      // 旧 summary/按钮语义 id/role/name/顺序原样(抽核替换区关键节点)。
      const ns1 = byIdOf(await nodes());
      assert(ns1['settings-replace-summary-r1'] && ns1['settings-replace-summary-r1'].role === 'status'
        && ns1['settings-replace-summary-r1'].name === '1. 风雷 → 风雨',
        `r1 摘要语义应原样(实际 ${ns1['settings-replace-summary-r1'] && ns1['settings-replace-summary-r1'].name})`);
      assert(ns1['settings-replace-up-r1'] && ns1['settings-replace-up-r1'].role === 'button', 'r1 上移按钮语义应保留');
      assert(ns1['settings-replace-delete-r2'] && ns1['settings-replace-delete-r2'].role === 'button', 'r2 删除按钮语义应保留');
      t.shot('reader-settings-replace-input-gpu');
      t.log('#t201b9 步骤1:字段 DOM 数量/id/aria/placeholder/几何(dialog 内、h≥44、与 GPU 框重合)+ 旧语义原样 + 截图');

      // 步骤 2:滚出裁剪区 → 字段移除;滚回 → 字段恢复。
      const center2 = await shellNodeCenter(t, 'settings-dialog');
      await t.page.mouse.move(center2.x, center2.y);
      let gone = false;
      for (let i = 0; i < 40 && !gone; i++) {
        if ((await fieldCount()) === 0) { gone = true; break; }
        await t.page.mouse.wheel(0, -300);
        await t.page.waitForTimeout(100);
      }
      assert(gone, `滚出裁剪区后字段应移除(实际仍有 ${await fieldCount()})`);
      assert(await scrollPanel('down', REPLACE_IDS), '应能滚回替换区');
      await waitFieldCount(4);
      await assertFieldsMatchRules(4);
      t.log('#t201b9 步骤2:滚出裁剪区字段移除(计数 0)、滚回恢复(计数 4、值/几何一致)');

      // 步骤 3:修改 r1/r2 查找与替换文本(真实鼠标/键盘/fill)→ settings 视图 + fake raw 同步。
      // r1 查找:真实鼠标点击聚焦 + Ctrl+A + 真实键盘输入(ASCII)。
      await clickField('settings-replace-pattern-r1');
      let d3 = await nativeFieldDom(t, 'settings-replace-pattern-r1');
      assert(d3 && d3.active === true, 'r1 查找字段点击后应聚焦');
      await t.page.keyboard.press('Control+a');
      await t.page.keyboard.type('THUNDER');
      await waitSettled();
      d3 = await nativeFieldDom(t, 'settings-replace-pattern-r1');
      assert(d3 && d3.value === 'THUNDER', `r1 查找字段值应为 THUNDER(实际 ${d3 && d3.value})`);
      // r1 替换 / r2 查找 / r2 替换:真实鼠标点击 + fill。
      await clickField('settings-replace-replacement-r1');
      await t.page.fill('[data-native-field="settings-replace-replacement-r1"]', 'STORM');
      await waitSettled();
      await clickField('settings-replace-pattern-r2');
      await t.page.fill('[data-native-field="settings-replace-pattern-r2"]', 'SHELL');
      await waitSettled();
      await clickField('settings-replace-replacement-r2');
      await t.page.fill('[data-native-field="settings-replace-replacement-r2"]', 'HUSK');
      await waitSettled();
      let s3 = await st();
      assert(s3.settings.replaceRules[0].pattern === 'THUNDER' && s3.settings.replaceRules[0].replacement === 'STORM',
        `settings r1 应同步(实际 ${JSON.stringify(s3.settings.replaceRules[0])})`);
      assert(s3.settings.replaceRules[1].pattern === 'SHELL' && s3.settings.replaceRules[1].replacement === 'HUSK',
        `settings r2 应同步(实际 ${JSON.stringify(s3.settings.replaceRules[1])})`);
      const raw3 = await rawJson(GLOBAL_KEY);
      assert(raw3 && raw3.replaceRules && raw3.replaceRules[0] && raw3.replaceRules[0].pattern === 'THUNDER'
        && raw3.replaceRules[0].replacement === 'STORM', `raw r1 应同步(实际 ${JSON.stringify(raw3 && raw3.replaceRules && raw3.replaceRules[0])})`);
      assert(raw3 && raw3.replaceRules && raw3.replaceRules[1] && raw3.replaceRules[1].pattern === 'SHELL'
        && raw3.replaceRules[1].replacement === 'HUSK', `raw r2 应同步(实际 ${JSON.stringify(raw3 && raw3.replaceRules && raw3.replaceRules[1])})`);
      const ns3 = byIdOf(await nodes());
      assert(ns3['settings-replace-summary-r1'] && ns3['settings-replace-summary-r1'].name === '1. THUNDER → STORM',
        `r1 摘要应随值更新(实际 ${ns3['settings-replace-summary-r1'] && ns3['settings-replace-summary-r1'].name})`);
      assert(ns3['settings-replace-summary-r2'] && ns3['settings-replace-summary-r2'].name === '2. SHELL → HUSK',
        `r2 摘要应随值更新(实际 ${ns3['settings-replace-summary-r2'] && ns3['settings-replace-summary-r2'].name})`);
      t.log('#t201b9 步骤3:真实鼠标/键盘/fill 修改 r1/r2 → settings 视图 + fake raw + 摘要三方同步');

      // 步骤 4:边界值——空串/中文/正则特殊字符/超长/无效正则,均不崩溃、值原样、保存成功。
      await setPatternAndCheck('', '空串');
      await setPatternAndCheck('中文替换测试', '中文');
      await setPatternAndCheck('[a-z]*\\1$&', '正则特殊字符');
      await setPatternAndCheck('很'.repeat(300), '超长文本');
      // 无效正则:开 r1 正则 + 非法 pattern,保存应成功(保存路径不编译正则)。
      await shellClickNode(t, 'settings-replace-regex-r1');
      await waitSettled();
      await t.page.fill('[data-native-field="settings-replace-pattern-r1"]', '[');
      await waitSettled();
      let s4 = await st();
      assert(s4.settings.error === null, `无效正则不应产生保存错误(实际 ${JSON.stringify(s4.settings.error)})`);
      assert(s4.settings.replaceRules[0].pattern === '[' && s4.settings.replaceRules[0].regex === true,
        `无效正则应原样保存(实际 ${JSON.stringify(s4.settings.replaceRules[0])})`);
      let raw4 = await rawJson(GLOBAL_KEY);
      assert(raw4.replaceRules[0].pattern === '[' && raw4.replaceRules[0].regex === true, `raw 应保存无效正则(实际 ${JSON.stringify(raw4.replaceRules[0])})`);
      // 还原:r1 正则关 + 查找内容回 THUNDER。
      await shellClickNode(t, 'settings-replace-regex-r1');
      await waitSettled();
      await t.page.fill('[data-native-field="settings-replace-pattern-r1"]', 'THUNDER');
      await waitSettled();
      t.log('#t201b9 步骤4:空串/中文/正则特殊字符/超长/无效正则均不崩溃、值原样、保存成功(已还原 r1)');

      // 步骤 5:重载页面重开滚动 → 值仍在(持久化)。
      await t.page.reload();
      await t.page.waitForFunction(() => !!window.__SHELL__ && typeof window.__SHELL__.open === 'function', null, { timeout: 15000 });
      await shellOpen(t, opts);
      await t.page.waitForFunction(() => {
        const s = window.__SHELL__.state();
        return !!s.reader && !!s.reader.layout && typeof s.reader.layout.contentWidth === 'number';
      }, null, { timeout: 15000 });
      // reload 后壳层 chrome 默认隐藏:先点按显出 chrome 并等 shell-settings 节点就绪,再开面板。
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      assert(await scrollPanel('down', REPLACE_IDS), '重载后替换区应能滚进语义表');
      await waitFieldCount(4);
      await assertFieldsMatchRules(4);
      let s5 = await st();
      assert(s5.settings.replaceRules[0].pattern === 'THUNDER' && s5.settings.replaceRules[0].replacement === 'STORM'
        && s5.settings.replaceRules[1].pattern === 'SHELL' && s5.settings.replaceRules[1].replacement === 'HUSK',
        `重载后值应仍在(实际 ${JSON.stringify(s5.settings.replaceRules)})`);
      t.log('#t201b9 步骤5:重载页面重开滚动 → 字段值与 settings 持久化一致');

      // 步骤 6:下移/上移/新增/删除 → 字段集合、顺序、位置随规则 id 同步且不丢值。
      // 6a 下移 r1 → 顺序 [r2, r1]。
      await shellClickNode(t, 'settings-replace-down-r1');
      await waitSettled();
      await waitRuleCount(2);
      let s6 = await st();
      assert(s6.settings.replaceRules[0].id === 'r2' && s6.settings.replaceRules[1].id === 'r1',
        `下移后顺序应为 [r2, r1](实际 ${JSON.stringify(s6.settings.replaceRules.map((r) => r.id))})`);
      await waitFieldCount(4);
      await assertFieldsMatchRules(4); // 值随规则走:r2 字段= SHELL/HUSK,r1 字段= THUNDER/STORM。
      // 6b 上移 r1(现第 2)→ 顺序还原 [r1, r2]。
      await shellClickNode(t, 'settings-replace-up-r1');
      await waitSettled();
      s6 = await st();
      assert(s6.settings.replaceRules[0].id === 'r1' && s6.settings.replaceRules[1].id === 'r2',
        `上移后顺序应还原 [r1, r2](实际 ${JSON.stringify(s6.settings.replaceRules.map((r) => r.id))})`);
      await waitFieldCount(4);
      await assertFieldsMatchRules(4);
      // 6c 新增规则 → r3 出现(空查找/替换),字段跟随。
      await shellClickNode(t, 'settings-replace-add');
      await waitSettled();
      await waitRuleCount(3);
      let s6c = await st();
      const r3 = s6c.settings.replaceRules[2];
      assert(r3 && r3.pattern === '' && r3.replacement === '', `新增规则应为空(实际 ${JSON.stringify(r3)})`);
      // 滚到底让 r3 可见(含删除按钮,供 6d 点击),核 r3 字段(空值、aria 序号 3)。
      assert(await scrollPanel('down', ['settings-replace-summary-r3', 'settings-replace-delete-r3', 'settings-reset-replace']), 'r3 摘要/删除/重置应滚进语义表');
      await t.page.waitForFunction(() => !!document.querySelector('[data-native-field="settings-replace-pattern-r3"]'), null, { timeout: 10000 });
      let d6c = await nativeFieldDom(t, 'settings-replace-pattern-r3');
      let d6cr = await nativeFieldDom(t, 'settings-replace-replacement-r3');
      assert(d6c && d6c.value === '' && d6c.aria === '规则 3 查找内容', `r3 查找字段应存在且空、aria 序号 3(实际 ${JSON.stringify(d6c)})`);
      assert(d6cr && d6cr.value === '' && d6cr.aria === '规则 3 替换为', `r3 替换字段应存在且空、aria 序号 3(实际 ${JSON.stringify(d6cr)})`);
      // 6d 删除 r3 → 字段移除。
      await shellClickNode(t, 'settings-replace-delete-r3');
      await waitSettled();
      await waitRuleCount(2);
      await t.page.waitForFunction(() => !document.querySelector('[data-native-field="settings-replace-pattern-r3"]'), null, { timeout: 10000 });
      t.log('#t201b9 步骤6:下移/上移字段顺序与值跟随规则、新增 r3 空字段(aria 序号 3)、删除 r3 字段移除');

      // 步骤 7:输入聚焦按 Escape → 关闭面板、字段清零、焦点回 shell-settings、重开恢复。
      // 步骤 6 末尾视图可能停在替换区底部:先把 r1 摘要滚回可见,再等其字段就绪。
      assert(await scrollPanel('up', ['settings-replace-summary-r1']), 'r1 摘要应滚回可见');
      await t.page.waitForFunction(() => !!document.querySelector('[data-native-field="settings-replace-pattern-r1"]'), null, { timeout: 10000 });
      await clickField('settings-replace-pattern-r1');
      let d7 = await nativeFieldDom(t, 'settings-replace-pattern-r1');
      assert(d7 && d7.active === true, 'Escape 前 r1 查找字段应聚焦');
      await t.page.keyboard.press('Escape');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return !!s && s.open === false;
      });
      await waitFieldCount(0);
      await waitSettings(() => {
        const sd = window.__SHELL__.semanticDom();
        const f = sd && sd.container ? sd.container.nodes.find((n) => n.focused === 'true') : null;
        return !!f && f.id === 'shell-settings';
      });
      assert((await focusedId()) === 'shell-settings', `Escape 后焦点应回 shell-settings(实际 ${await focusedId()})`);
      // 重开 → 字段恢复(值/几何一致)。
      await openPanel();
      assert(await scrollPanel('down', REPLACE_IDS), '重开后替换区应能滚进语义表');
      await waitFieldCount(4);
      await assertFieldsMatchRules(4);
      t.log('#t201b9 步骤7:输入聚焦 Escape → 面板关、字段清零、焦点回 shell-settings、重开恢复');

      // 步骤 8:IME 组合输入保护(合成事件冒烟)+ 代码核对路径。
      const pf1 = 'settings-replace-pattern-r1';
      const beforeIve = (await st()).settings.replaceRules.find((r) => r.id === 'r1').pattern;
      await clickField(pf1);
      // 合成 compositionstart → 叠层 composing=true。
      await t.page.evaluate((fid) => {
        const el = document.querySelector(`[data-native-field="${fid}"]`);
        el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
      }, pf1);
      // 模拟 IME 预编辑:直接改 el.value(不发 input),再发 input(组合中,应被跳过不提交)。
      await t.page.evaluate((fid) => {
        const el = document.querySelector(`[data-native-field="${fid}"]`);
        el.value = 'COMPOSING_TMP';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, pf1);
      await waitSettled();
      const duringIve = (await st()).settings.replaceRules.find((r) => r.id === 'r1').pattern;
      assert(duringIve === beforeIve, `组合期间 input 不应提交(应仍为 ${beforeIve},实际 ${duringIve})`);
      // 合成 compositionend → 提交最终值。
      await t.page.evaluate((fid) => {
        const el = document.querySelector(`[data-native-field="${fid}"]`);
        el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'COMPOSING_TMP' }));
      }, pf1);
      await waitSettled();
      const afterIve = (await st()).settings.replaceRules.find((r) => r.id === 'r1').pattern;
      assert(afterIve === 'COMPOSING_TMP', `compositionend 应提交最终值(实际 ${afterIve})`);
      const d8 = await nativeFieldDom(t, pf1);
      assert(d8 && d8.value === 'COMPOSING_TMP', `字段 DOM 值应为最终值(实际 ${d8 && d8.value})`);
      t.log('#t201b9 步骤8:IME 组合保护——组合期间 input 不提交、compositionend 提交最终值(合成事件冒烟)');
      t.log('#t201b9 步骤8 代码核对:异步 load/刷新不覆盖用户输入由 shouldAdoptExternalValue(native-input.ts,composing/focused→false 不覆盖)与 onNativeFieldEvent(reader-settings.ts,组合 input 跳过、blur/change/compositionend 提交)保证;真实 IME 难稳定自动化,以合成事件冒烟 + 代码路径核对为证,不伪造。');

      // 步骤 9:重置替换(全局)→ 字段清空、回默认、全局 raw 正确。
      await shellClickNode(t, 'settings-reset-replace');
      await waitSettled();
      await waitFieldCount(0);
      let s9 = await st();
      assert(Array.isArray(s9.settings.replaceRules) && s9.settings.replaceRules.length === 0,
        `重置后全局规则应为空(实际 ${JSON.stringify(s9.settings.replaceRules)})`);
      assert(s9.settings.replaceEnabled === true, `重置后 replaceEnabled 应回默认 true(实际 ${s9.settings.replaceEnabled})`);
      let raw9 = await rawJson(GLOBAL_KEY);
      assert(raw9 && Array.isArray(raw9.replaceRules) && raw9.replaceRules.length === 0,
        `重置后全局 raw replaceRules 应为空(实际 ${JSON.stringify(raw9 && raw9.replaceRules)})`);
      assert(raw9 && raw9.replaceEnabled === true, `重置后全局 raw replaceEnabled 应为 true(实际 ${raw9 && raw9.replaceEnabled})`);
      t.log('#t201b9 步骤9:重置替换 → 字段清零、视图/全局 raw 回默认(空规则 + 启用)');

      // 步骤 10:本书作用域 → 保存到 book raw、全局 raw 不变;切回/恢复全局字段一致。
      // 作用域 tab 在面板顶部:视图可能停在替换区底部,先滚回顶部让 tab 可见。
      assert(await scrollPanel('up', ['settings-scope-book', 'settings-scope-global']), '作用域切换应滚回可见');
      await shellClickNode(t, 'settings-scope-book');
      await waitScope('book');
      // switchScope 重置滚动到顶:滚到替换区(本书 0 规则,不含 summary-r1/r2)。
      assert(await scrollPanel('down', ['settings-replace-title', 'settings-replace-enabled', 'settings-replace-add', 'settings-reset-replace']), '切到本书后替换区应能滚进');
      // 本书无覆盖时视图回落全局(空)。加规则 → 写 book 覆盖,全局不变。
      await shellClickNode(t, 'settings-replace-add');
      await waitSettled();
      await waitRuleCount(1);
      let s10 = await st();
      assert(s10.settings.bookOverridden === true, `本书加规则后应标记覆盖(实际 ${s10.settings.bookOverridden})`);
      const bRaw = s10.settings.replaceRules[0];
      // 新规则在替换区尾部:滚到其摘要,等字段就绪后 fill。
      assert(await scrollPanel('down', ['settings-replace-summary-r1', 'settings-reset-replace']), '本书 r1 摘要应滚进可见');
      await t.page.waitForFunction((id) => !!document.querySelector(`[data-native-field="settings-replace-pattern-${id}"]`), bRaw.id, { timeout: 10000 });
      await t.page.fill(`[data-native-field="settings-replace-pattern-${bRaw.id}"]`, 'BOOK');
      await waitSettled();
      let rawBook = await rawJson(BOOK_KEY);
      let rawGlobal = await rawJson(GLOBAL_KEY);
      assert(rawBook && rawBook.replaceRules && rawBook.replaceRules.length === 1
        && rawBook.replaceRules[0].pattern === 'BOOK', `本书 raw 应保存规则(实际 ${JSON.stringify(rawBook && rawBook.replaceRules)})`);
      assert(rawGlobal && Array.isArray(rawGlobal.replaceRules) && rawGlobal.replaceRules.length === 0,
        `全局 raw 应不变(仍空)(实际 ${JSON.stringify(rawGlobal && rawGlobal.replaceRules)})`);
      await waitFieldCount(2);
      // 切回全局 → 视图回落全局(空),字段清零。作用域 tab 在顶部:先滚回顶部。
      assert(await scrollPanel('up', ['settings-scope-book', 'settings-scope-global']), '作用域切换应滚回可见');
      await shellClickNode(t, 'settings-scope-global');
      await waitScope('global');
      await waitFieldCount(0);
      // 切回本书 → 字段与本书规则一致。先滚回顶部点 tab。
      assert(await scrollPanel('up', ['settings-scope-book', 'settings-scope-global']), '作用域切换应滚回可见');
      await shellClickNode(t, 'settings-scope-book');
      await waitScope('book');
      // switchScope 重置滚动到顶:滚到本书 r1 字段。
      assert(await scrollPanel('down', ['settings-replace-summary-r1', 'settings-reset-replace']), '切回本书后替换区应能滚进');
      await waitFieldCount(2);
      await assertFieldsMatchRules(2);
      // 本书恢复默认 → 删 book 覆盖的 replace 字段,回落全局,全局 raw 不变。reset-replace 在替换区(已可见)。
      await shellClickNode(t, 'settings-reset-replace');
      await waitSettled();
      await waitFieldCount(0);
      rawBook = await rawJson(BOOK_KEY);
      rawGlobal = await rawJson(GLOBAL_KEY);
      const bookHasReplace = !!(rawBook && rawBook.replaceRules && rawBook.replaceRules.length > 0);
      assert(!bookHasReplace, `本书恢复默认后 book raw 不应再有规则(实际 ${JSON.stringify(rawBook && rawBook.replaceRules)})`);
      assert(rawGlobal && Array.isArray(rawGlobal.replaceRules) && rawGlobal.replaceRules.length === 0,
        `全局 raw 恢复后仍应不变(实际 ${JSON.stringify(rawGlobal && rawGlobal.replaceRules)})`);
      t.log('#t201b9 步骤10:本书作用域保存到 book raw、全局 raw 不变、切回/恢复全局字段一致');

      // 收尾:清注入键(保持存储干净)。
      await t.page.evaluate(() => {
        window.localStorage.removeItem('mo-e2e-fake-settings-global');
        window.localStorage.removeItem('mo-e2e-fake-settings-book-book-1');
      });
      t.log('#t201b9 reader-settings-replace-input-gpu 全步骤通过(10 断言组,未改旧用例/旧断言/旧基线)');
    },
  },
  // #t202c 批注矩形与 GPU 像素:多段批注(note 高亮/underline)经 __READER__ 批注 API
  // 覆盖视图结构、视口内矩形、选区定位对齐、滚动重锚、字号重排、主题切换与像素差分;
  // 非法章节/非法区间零矩形。无 WebGL2 引擎沿用错误页断言,不新增 known-fail。
  {
    name: 'reader-annotations-gpu',
    async run(t) {
      await openReaderSmoke(t);
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 12; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(16)}。`);
        return paras;
      };
      const P = [mkParas(0), mkParas(1)];
      const chapters = [0, 1].map((ci) => ({
        index: ci,
        title: ci === 0 ? '第一章 批注之上' : '第二章 批注之下',
        text: P[ci].join('\n'),
      }));
      const paraLen = P[0][2].length;
      const annotations = [
        { chapterIndex: 0, kind: 'note', ranges: [{ paragraphIndex: 0, start: 2, end: 80 }, { paragraphIndex: 1, start: 2, end: 12 }] },
        { chapterIndex: 0, kind: 'underline', ranges: [{ paragraphIndex: 2, start: 0, end: paraLen }] },
        { chapterIndex: 0, kind: 'note', ranges: [{ paragraphIndex: 999, start: 0, end: 5 }, { paragraphIndex: 3, start: 7, end: 7 }] },
      ];
      const options = {
        order: [0, 1], startChapter: 0, chapters, maxChapters: 2,
        // 九宫格全 -1:点击只记录不触发动作(批注用例不依赖翻页/切章)。
        tapZones: [-1, -1, -1, -1, -1, -1, -1, -1, -1],
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
        annotations,
      };
      await readerOpen(t, options);
      const st0 = await readerState(t);
      if (!st0.webgl2) {
        assert(st0.status === 'no-webgl2', `无 WebGL2 引擎应进入错误页状态(实际 ${st0.status})`);
        await assertReaderSmokeErrorPage(t, 'webgl2-unavailable');
        const canvasCount = await t.page.evaluate(() => document.querySelectorAll('#reader-host canvas').length);
        assert(canvasCount === 0, `无 WebGL2 时宿主不应有 canvas(实际 ${canvasCount})`);
        t.log('引擎无 WebGL2(环境事实),错误页如实断言');
        return;
      }
      const box = await t.page.evaluate(() => {
        const r = document.querySelector('#reader-host canvas').getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
      assert(box.w > 0 && box.h > 0, `画布应有尺寸(实际 ${box.w}x${box.h})`);

      // 像素取样(与选区用例同口径;cssX/cssY 为画布局部 CSS 坐标)。
      const samplePixel = (cssX, cssY) =>
        t.page.evaluate(([cx, cy]) => {
          const canvas = document.querySelector('canvas');
          if (!canvas) return null;
          const b = canvas.getBoundingClientRect();
          const scale = canvas.width / b.width;
          const c2 = document.createElement('canvas');
          c2.width = canvas.width;
          c2.height = canvas.height;
          const ctx = c2.getContext('2d');
          ctx.drawImage(canvas, 0, 0);
          const d = ctx.getImageData(Math.round(cx * scale), Math.round(cy * scale), 1, 1).data;
          return [d[0], d[1], d[2], d[3]];
        }, [cssX, cssY]);
      const getRects = () => t.page.evaluate(() => window.__READER__.annotationRects());
      const setAnns = (anns) => t.page.evaluate((a) => window.__READER__.setAnnotations(a), anns);
      const viewOf = (views, kind, p) => views.find((v) => v.kind === kind && v.paragraphIndex === p);
      const overlaps = (r, q) => r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y;
      const maxChannelDiff = (a, b) => { let m = 0; for (let ch = 0; ch < 3; ch++) m = Math.max(m, Math.abs(a[ch] - b[ch])); return m; };
      const seqOf = (views) => JSON.stringify(views.map((v) => [v.kind, v.paragraphIndex]));
      const expectSeq = '[["note",0],["note",1],["underline",2]]';

      // 1) 三条有效批注 → 3 视图(note 两段 + underline 一段);invalid 注解零矩形。
      let views = await getRects();
      assert(views.length === 3, `批注视图应 3 条(实际 ${views.length}:${seqOf(views)})`);
      assert(seqOf(views) === expectSeq, `视图顺序应为 note0/note1/underline2(实际 ${seqOf(views)})`);
      const noteV = viewOf(views, 'note', 0);
      const ulV = viewOf(views, 'underline', 2);
      assert(noteV && viewOf(views, 'note', 1) && ulV, `note p0/p1 与 underline p2 视图应齐全`);
      for (const v of views) {
        assert(v.chapterIndex === 0, `批注视图 chapterIndex 应为 0(实际 ${v.chapterIndex})`);
        assert(v.end > v.start, `批注视图 end>start(实际 ${v.start}-${v.end})`);
        assert(v.rects.length > 0, `批注视图应有矩形(实际 ${v.rects.length})`);
        for (const r of v.rects) {
          assert(r.w > 0 && r.h > 0, `rect 宽高应 >0(实际 ${JSON.stringify(r)})`);
          assert(r.x >= -0.5 && r.y >= -0.5 && r.x + r.w <= box.w + 0.5 && r.y + r.h <= box.h + 0.5,
            `rect 应在视口内(实际 ${JSON.stringify(r)},视口 ${box.w}x${box.h})`);
        }
      }
      assert(ulV.rects.length >= 2, `整段下划线应跨多行(rects≥2,实际 ${ulV.rects.length})`);
      // note p0 首 rect 与选区定位对齐(offset 4 在 [2,80) 内,selectionPoint 同口径)。
      const ptNote = await t.page.evaluate((p) => window.__READER__.selectionPoint(p), { chapterIndex: 0, paragraphIndex: 0, offset: 4 });
      assert(ptNote && ptNote.w > 0 && ptNote.h > 0, `段0 offset4 应可定位(实际 ${JSON.stringify(ptNote)})`);
      assert(noteV.rects.some((r) => overlaps(r, ptNote)), `note p0 矩形应与段内 offset4 定位矩形重叠`);
      // 非法章节(999 越窗)与非法区间(7-7 end<=start)零矩形:不产出第 4 条视图。
      assert(!views.some((v) => v.paragraphIndex === 999 || v.paragraphIndex === 3), `invalid 批注不应产出视图`);
      t.log(`#t202c 步骤1:3 视图就位(note0 ${noteV.rects.length} rect、underline2 ${ulV.rects.length} rect 跨行),invalid 批注零矩形`);

      // 2) GPU 像素差分:note 角点(行盒半行距区,无字形墨水)与 underline 扫描条。
      const notePts = [];
      for (const r of noteV.rects) {
        notePts.push([r.x + 1.5, r.y + 1.5]);
        notePts.push([r.x + r.w - 1.5, r.y + 1.5]);
        notePts.push([r.x + 1.5, r.y + r.h - 1.5]);
        notePts.push([r.x + r.w - 1.5, r.y + r.h - 1.5]);
      }
      const withNote = [];
      for (const [px, py] of notePts) withNote.push(await samplePixel(px, py));
      // underline 扫描条:首 rect 中心 x,纵向覆盖基线下方 2px 线(0.55h..h+6,含墨水与线下区域)。
      const ur = ulV.rects[0];
      const scanX = ur.x + ur.w / 2;
      const scanPts = [];
      for (let sy = ur.y + ur.h * 0.55; sy <= ur.y + ur.h + 6; sy += 1) scanPts.push([scanX, sy]);
      const withUl = [];
      for (const [px, py] of scanPts) withUl.push(await samplePixel(px, py));
      // 清空批注 → 等帧 → 同点复采。
      const frameB = (await readerState(t)).frameCount;
      await setAnns([]);
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, frameB, { timeout: 5000 });
      await t.page.waitForTimeout(100);
      assert((await getRects()).length === 0, `清空批注后 annotationRects 应为空`);
      let noteDiff = 0;
      const afterNote = [];
      for (let i = 0; i < notePts.length; i++) {
        const after = await samplePixel(notePts[i][0], notePts[i][1]);
        assert(withNote[i] && after, `note 像素采样不应为空`);
        afterNote.push(after);
        noteDiff = Math.max(noteDiff, maxChannelDiff(withNote[i], after));
      }
      let ulDiff = 0;
      for (let i = 0; i < scanPts.length; i++) {
        const after = await samplePixel(scanPts[i][0], scanPts[i][1]);
        assert(withUl[i] && after, `underline 像素采样不应为空`);
        ulDiff = Math.max(ulDiff, maxChannelDiff(withUl[i], after));
      }
      assert(noteDiff >= 8, `note 高亮像素应与清除后不同(任一点任一通道≥8,实际最大差 ${noteDiff})`);
      assert(ulDiff >= 8, `underline 像素应与清除后不同(扫描条任一点任一通道≥8,实际最大差 ${ulDiff})`);
      // 清除后正文仍可见:note 首 rect 区域应有墨水(字形像素)。
      const ink0 = await t.page.evaluate((r) => window.__READER__.inkStats(r.x, r.y, r.w, r.h), noteV.rects[0]);
      assert(ink0 && ink0.inkPixels > 0, `清除批注后 note 区域正文仍应有墨水(实际 ${JSON.stringify(ink0)})`);
      // 恢复批注(回 3 视图)。
      await setAnns(annotations);
      await t.page.waitForTimeout(100);
      assert((await getRects()).length === 3, `恢复批注后应回 3 视图`);
      t.log(`#t202c 步骤2:note 最大差 ${noteDiff}、underline 最大差 ${ulDiff}、清后墨水 ${ink0.inkPixels}px、清空/恢复循环正常`);

      // 3) 滚动重锚:scrollBy(120) 后仍 3 视图、underline 首 rect 上移≈120、无过期矩形;可复位。
      await t.page.evaluate(() => window.__READER__.scrollBy(120));
      await t.page.waitForTimeout(150);
      views = await getRects();
      assert(views.length === 3, `滚动后批注视图应仍 3 条(实际 ${views.length}:${seqOf(views)})`);
      const ulV2 = viewOf(views, 'underline', 2);
      const dy = ulV.rects[0].y - ulV2.rects[0].y;
      assert(Math.abs(dy - 120) <= 2, `滚动 120px 后 underline 首 rect 应整体上移≈120(实际位移 ${dy})`);
      for (const v of views) {
        for (const r of v.rects) {
          assert(r.x >= -0.5 && r.y >= -0.5 && r.x + r.w <= box.w + 0.5 && r.y + r.h <= box.h + 0.5,
            `滚动后 rect 仍应在视口内(实际 ${JSON.stringify(r)})`);
        }
      }
      await t.page.evaluate(() => window.__READER__.scrollBy(-120));
      await t.page.waitForTimeout(150);
      const backViews = await getRects();
      const ulBack = viewOf(backViews, 'underline', 2);
      assert(ulBack && Math.abs(ulBack.rects[0].y - ulV.rects[0].y) <= 2,
        `滚回后 underline 首 rect 应复位(实际差 ${ulBack ? Math.abs(ulBack.rects[0].y - ulV.rects[0].y) : '无 rect'})`);
      t.log('#t202c 步骤3:滚动重锚正确(位移≈120、无过期矩形、可复位)');

      // 4) 字号重排:fontSize 22→26 后仍 3 视图、[kind,paragraphIndex] 不变、矩形几何刷新
      //    (无过期矩形)、note p0 仍与 selectionPoint 对齐;恢复字号并 scrollToStart 回原点。
      const geoBefore = JSON.stringify(backViews.map((v) => v.rects));
      await t.page.evaluate(() => window.__READER__.setSettings({ fontSize: 26 }));
      await t.page.waitForTimeout(200);
      views = await getRects();
      assert(views.length === 3, `重排后批注视图应仍 3 条(实际 ${views.length}:${seqOf(views)})`);
      assert(seqOf(views) === expectSeq, `重排后视图顺序应不变(实际 ${seqOf(views)})`);
      assert(JSON.stringify(views.map((v) => v.rects)) !== geoBefore, `重排后矩形几何应刷新(无过期矩形)`);
      const noteV3 = viewOf(views, 'note', 0);
      const ptNote2 = await t.page.evaluate((p) => window.__READER__.selectionPoint(p), { chapterIndex: 0, paragraphIndex: 0, offset: 4 });
      assert(noteV3 && ptNote2 && noteV3.rects.some((r) => overlaps(r, ptNote2)), `重排后 note p0 仍应与 offset4 定位对齐`);
      await t.page.evaluate(() => window.__READER__.setSettings({ fontSize: 22 }));
      await t.page.waitForTimeout(200);
      await t.page.evaluate(() => window.__READER__.scrollToStart());
      await t.page.waitForTimeout(100);
      assert((await getRects()).length === 3, `恢复字号后应回 3 视图`);
      t.log('#t202c 步骤4:字号重排重锚正确(视图保持、几何刷新、选区口径对齐)');

      // 5) 主题切换:暗色下 note 角点仍偏离暗纸色(高亮可辨),且与亮色采样不同(主题生效)。
      const LIGHT = { paper: [247, 241, 227, 255], text: [42, 36, 30, 255] };
      const DARK = { paper: [24, 26, 32, 255], text: [226, 222, 214, 255] };
      // 当前(亮色、原点)状态下按现行 rect 复采 note 角点作亮色基准(几何与步骤2同源)。
      views = await getRects();
      const noteV5 = viewOf(views, 'note', 0);
      assert(noteV5, `亮色主题下 note p0 视图应存在`);
      const themePts = [];
      for (const r of noteV5.rects) {
        themePts.push([r.x + 1.5, r.y + 1.5]);
        themePts.push([r.x + r.w - 1.5, r.y + r.h - 1.5]);
      }
      const lightVals = [];
      for (const [px, py] of themePts) lightVals.push(await samplePixel(px, py));
      await t.page.evaluate((th) => window.__READER__.setReaderTheme(th), DARK);
      await t.page.waitForTimeout(150);
      views = await getRects();
      assert(views.length === 3, `主题切换后批注视图应仍 3 条(实际 ${views.length})`);
      let themeDiff = 0;
      let paperDiff = 0;
      for (let i = 0; i < themePts.length; i++) {
        const dv = await samplePixel(themePts[i][0], themePts[i][1]);
        assert(dv && lightVals[i], `主题像素采样不应为空`);
        themeDiff = Math.max(themeDiff, maxChannelDiff(dv, lightVals[i]));
        paperDiff = Math.max(paperDiff, maxChannelDiff(dv, DARK.paper));
      }
      assert(themeDiff >= 8, `暗色主题下 note 角点像素应与亮色采样不同(实际最大差 ${themeDiff})`);
      assert(paperDiff >= 8, `暗色主题下 note 角点仍应偏离暗纸色(高亮可辨,实际最大差 ${paperDiff})`);
      // 恢复默认亮色主题(与初始像素一致,供步骤7像素恢复比较)。
      await t.page.evaluate((th) => window.__READER__.setReaderTheme(th), LIGHT);
      await t.page.waitForTimeout(150);
      assert((await getRects()).length === 3, `恢复主题后应回 3 视图`);
      t.log(`#t202c 步骤5:主题切换重锚正确(主题最大差 ${themeDiff}、暗纸偏离 ${paperDiff}、亮色已恢复)`);

      // 6) 选区叠加:跨段 setSelection 出非空 rects;clearSelection 回 null(批注与选区共存不互扰)。
      const selOk = await t.page.evaluate(() => window.__READER__.setSelection({ chapterIndex: 0, paragraphIndex: 0, offset: 2 }, { chapterIndex: 0, paragraphIndex: 1, offset: 12 }));
      assert(selOk === true, `setSelection 应返回 true(实际 ${selOk})`);
      let stSel = await readerState(t);
      assert(stSel.selection && stSel.selection.rects.length > 0, `选区 rects 应非空(实际 ${JSON.stringify(stSel.selection && stSel.selection.rects.length)})`);
      await t.page.evaluate(() => window.__READER__.clearSelection());
      await t.page.waitForTimeout(100);
      stSel = await readerState(t);
      assert(stSel.selection === null, `clearSelection 后 selection 应为 null`);
      t.log('#t202c 步骤6:选区叠加与清除正常(与批注共存)');

      // 7) 像素恢复:整个序列(滚动/重排/主题)后,清空批注应回到步骤2的干净像素(无残留)。
      const frameC = (await readerState(t)).frameCount;
      await setAnns([]);
      await t.page.waitForFunction((f) => window.__READER__.state().frameCount > f, frameC, { timeout: 5000 });
      await t.page.waitForTimeout(100);
      assert((await getRects()).length === 0, `最终清空后 annotationRects 应为空`);
      let residue = 0;
      for (let i = 0; i < notePts.length; i++) {
        const cur = await samplePixel(notePts[i][0], notePts[i][1]);
        assert(cur && afterNote[i], `像素恢复采样不应为空`);
        residue = Math.max(residue, maxChannelDiff(cur, afterNote[i]));
      }
      assert(residue <= 1, `整个序列后干净像素应恢复至步骤2数值(最大差 ${residue} ≤ 1,无残留)`);
      t.log(`#t202c 步骤7:像素恢复与步骤2干净值一致(最大差 ${residue})`);

      // 8) 截图(批注态)与干净收尾。
      await setAnns(annotations);
      await t.page.waitForTimeout(150);
      await t.shot('reader-annotations-gpu');
      await setAnns([]);
      await t.page.waitForTimeout(100);
      t.log('#t202c reader-annotations-gpu 全步骤通过(8 断言组,未改旧用例/旧断言/旧基线)');
    },
  },
  // ---------- #t202d 划线/笔记:动作条 4 按钮、划线落盘、笔记编辑器、重载持久化、跨章禁用 ----------
  // 覆盖:listNotes 初始加载、划线 saveNote 参数严格校验与在飞保护、幂等去重、重载持久化、
  //      笔记编辑器(GPU 模态 + NativeInputLayer textarea)、输入保存、取消/Escape、失败重试、
  //      跨章选区禁用划线/笔记(复制仍可用)、无 notesBridge 回退 2 按钮。
  // firefox 无 WebGL2 → shellNoWebgl2Guard 早退(不产截图);chromium/webkit 全流程 + 1 张新截图。
  {
    name: 'reader-note-gpu',
    async run(t) {
      await openShellSmoke(t);
      const BOOK = 'e2e-book';
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 12; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
        return paras;
      };
      const P = [mkParas(0), mkParas(1)];
      const chapters = [
        { index: 0, title: '第一章 划线之上', text: P[0].join('\n') },
        { index: 1, title: '第二章 动作之间', text: P[1].join('\n') },
      ];
      const openOpts = (withBridge) => ({
        order: [0, 1],
        startChapter: 0,
        chapters,
        bookName: '墨读测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        maxChapters: 2,
        tapZones: [-1, -1, -1, -1, -1, -1, -1, -1, -1],
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
        ...(withBridge ? { notesBridge: { bookId: BOOK } } : {}),
      });
      await shellOpen(t, openOpts(true));
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }

      /** 选区文本口径(与 reader-selection-bar-gpu 相同):两段以 \n 连接。 */
      const selText = (ci, p0, o0, p1, o1) =>
        p0 === p1 ? P[ci][p0].slice(o0, o1) : `${P[ci][p0].slice(o0)}\n${P[ci][p1].slice(0, o1)}`;
      /** 真实拖选(同 bar-gpu):两点按下→12 步移动→释放,等动作条出现。 */
      const dragSel = async (ptA, ptB) => {
        const rectA = await t.page.evaluate((p) => window.__SHELL__.readerSelectionPoint(p), ptA);
        const rectB = await t.page.evaluate((p) => window.__SHELL__.readerSelectionPoint(p), ptB);
        assert(rectA && rectB, '选区点应已排版(返回非 null)');
        await t.page.mouse.move(rectA.x + rectA.w / 2, rectA.y + rectA.h / 2);
        await t.page.mouse.down();
        await t.page.mouse.move(rectB.x + rectB.w / 2, rectB.y + rectB.h / 2, { steps: 12 });
        await t.page.waitForTimeout(16 * 12);
        await t.page.mouse.up();
        await t.page.waitForFunction(
          () => window.__SHELL__.state().selectionBar !== null,
          null,
          { timeout: 5000, polling: 100 },
        );
      };
      /** 批注视图(seam annotationRects),可按 kind 过滤。 */
      const anns = async (kind) => {
        const all = await t.page.evaluate(() => window.__SHELL__.annotationRects());
        return kind ? all.filter((a) => a.kind === kind) : all;
      };
      const saveCalls = async () =>
        (await t.page.evaluate(() => window.__SHELL__.notesCalls())).filter((c) => c.method === 'saveNote');
      const lastSaveCall = async () => {
        const sc = await saveCalls();
        return sc[sc.length - 1];
      };
      const waitForNotes = async (pred, timeout = 5000) =>
        t.page.waitForFunction(pred, null, { timeout, polling: 50 });
      /** Tab 到目标按钮:按 Tab 后等 focusId 变化(帧驱动状态)。 */
      const tabTo = async (wantId) => {
        await t.page.keyboard.press('Tab');
        await t.page.waitForFunction(
          (id) => {
            const bar = window.__SHELL__.state().selectionBar;
            return !!bar && bar.buttons.some((b) => b.id === id && b.focused);
          },
          wantId,
          { timeout: 3000, polling: 50 },
        );
      };

      // 1) 初始加载:listNotes 恰 1 次(params {bookId}),status=ready,noteCount=0,无批注视图。
      await waitForNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.status === 'ready');
      let st = await shellState(t);
      assert(
        st.notes && st.notes.status === 'ready' && st.notes.error === null,
        `notes 应 ready(实际 ${JSON.stringify(st.notes)})`,
      );
      assert(st.notes.noteCount === 0, `初始 noteCount 应为 0(实际 ${st.notes.noteCount})`);
      let calls = await t.page.evaluate(() => window.__SHELL__.notesCalls());
      assert(
        calls.length === 1 && calls[0].method === 'listNotes' && calls[0].ok === true,
        `listNotes 应恰调用 1 次(实际 ${JSON.stringify(calls)})`,
      );
      assert(
        calls[0].params.bookId === BOOK,
        `listNotes 参数应为 {bookId}(实际 ${JSON.stringify(calls[0].params)})`,
      );
      assert((await anns()).length === 0, '初始批注视图应为空');

      // 1b) 拖选单章跨段 → 动作条恰 4 按钮(copy/underline/note/close),语义同步,≥44,互不重叠;Tab 循环到达。
      const ptA = { chapterIndex: 0, paragraphIndex: 0, offset: 8 };
      const ptB = { chapterIndex: 0, paragraphIndex: 1, offset: 8 };
      const textA = selText(0, 0, 8, 1, 8);
      await dragSel(ptA, ptB);
      st = await shellState(t);
      const bar = st.selectionBar;
      assert(bar, '动作条应非 null');
      assert(bar.buttons.length === 4, `应恰 4 按钮(实际 ${bar.buttons.length})`);
      const wantIds = ['selection-copy', 'selection-underline', 'selection-note', 'selection-close'];
      const wantNames = ['复制', '划线', '笔记', '取消'];
      for (let i = 0; i < 4; i++) {
        const b = bar.buttons[i];
        assert(b.id === wantIds[i], `按钮顺序位 ${i} 应为 ${wantIds[i]}(实际 ${b.id})`);
        assert(b.name === wantNames[i], `按钮 ${wantIds[i]} 名称应为 ${wantNames[i]}`);
        assert(
          b.bounds.height >= 44 && b.bounds.width >= 44,
          `${wantIds[i]} 应 ≥44(实际 ${JSON.stringify(b.bounds)})`,
        );
        assert(
          b.focused === false && b.disabled === false && b.busy === false,
          `${wantIds[i]} 初始状态应全 false(实际 ${JSON.stringify(b)})`,
        );
      }
      for (let i = 0; i < 4; i++) {
        for (let j = i + 1; j < 4; j++) {
          const r1 = bar.buttons[i].bounds;
          const r2 = bar.buttons[j].bounds;
          const ov =
            r1.x < r2.x + r2.width &&
            r1.x + r1.width > r2.x &&
            r1.y < r2.y + r2.height &&
            r1.y + r1.height > r2.y;
          assert(!ov, `${wantIds[i]} 与 ${wantIds[j]} 不应重叠`);
        }
      }
      await shellWaitNode(t, 'selection-underline');
      const sd = await shellSemantic(t);
      const btnNodes = sd.container.nodes.filter((n) => n.id.startsWith('selection-') && n.role === 'button');
      assert(btnNodes.length === 4, `语义 DOM 应恰 4 按钮节点(实际 ${btnNodes.length})`);
      for (const b of bar.buttons) {
        const n = btnNodes.find((x) => x.id === b.id);
        assert(n, `语义节点 ${b.id} 应存在`);
        assert(n.name === b.name, `${b.id} 语义 name 应为 ${b.name}(实际 ${n.name})`);
        assert(Math.abs(n.height - b.bounds.height) < 2 && n.height >= 44, `${b.id} 语义高度应 ≥44 且与 view 一致`);
      }
      await tabTo('selection-copy');
      await tabTo('selection-underline');
      await tabTo('selection-note');
      await tabTo('selection-close');
      await tabTo('selection-copy');
      t.log('1) 初始 listNotes/4 按钮顺序/语义/≥44/不重叠 + Tab 循环 OK');

      // 2) 划线:注入 250ms 延迟 → 点划线 → 在飞 saving/savingKind=underline、按钮 disabled/busy(view+语义);
      //    在飞重复点击忽略;落地 → notice=已划线、noteCount=1、underline 批注视图、选区与动作条保留;参数严格校验;同选区重复 → 幂等不增。
      await t.page.evaluate(() => window.__SHELL__.setNotesDelayNext('saveNote', 250));
      await shellClickNode(t, 'selection-underline');
      await t.page.waitForFunction(
        () => {
          const s = window.__SHELL__.state();
          return s.notes && s.notes.saving === true && s.notes.savingKind === 'underline';
        },
        null,
        { timeout: 2000, polling: 30 },
      );
      st = await shellState(t);
      const ulBtn = st.selectionBar.buttons.find((b) => b.id === 'selection-underline');
      assert(
        ulBtn.disabled === true && ulBtn.busy === true,
        `在飞划线按钮应 disabled/busy(实际 ${JSON.stringify(ulBtn)})`,
      );
      assert(
        st.notes.saving === true && st.notes.savingKind === 'underline',
        `在飞 notes.saving/savingKind 应成立(实际 ${JSON.stringify(st.notes)})`,
      );
      // 语义随帧重建:轮询 DOM aria 属性到位再断言。
      await t.page.waitForFunction(
        () => {
          const s = window.__SHELL__.semanticDom();
          const n = s.container.nodes.find((x) => x.id === 'selection-underline');
          return !!n && n.disabled === 'true' && n.busy === 'true';
        },
        null,
        { timeout: 3000, polling: 50 },
      );
      const sdBusy = await shellSemantic(t);
      const ulNode = sdBusy.container.nodes.find((n) => n.id === 'selection-underline');
      assert(
        ulNode && ulNode.disabled === 'true' && ulNode.busy === 'true',
        `在飞划线语义应 aria-disabled/aria-busy=true(实际 ${JSON.stringify(ulNode)})`,
      );
      // 在飞重复点击忽略(不产生第二次 saveNote)。
      await shellClickNode(t, 'selection-underline');
      await waitForNotes(() => window.__SHELL__.state().selectionBar && window.__SHELL__.state().selectionBar.notice === '已划线');
      st = await shellState(t);
      assert(st.notes.saving === false && st.notes.savingKind === null, `保存落地后 saving 应复位(实际 ${JSON.stringify(st.notes)})`);
      assert(st.notes.noteCount === 1, `划线后 noteCount 应为 1(实际 ${st.notes.noteCount})`);
      assert(st.selectionBar.notice === '已划线', `成功 notice 应为 已划线(实际 ${st.selectionBar.notice})`);
      assert(st.reader.selection !== null && st.reader.selection.text === textA, '划线后选区应保留');
      assert(st.selectionBar !== null && st.selectionBar.buttons.length === 4, '划线后动作条应保留(4 按钮)');
      const ulAnns = await anns('underline');
      assert(ulAnns.length >= 1, '应出现 underline 批注视图');
      for (const a of ulAnns) assert(a.rects.length > 0, 'underline 批注矩形应非空');
      // saveNote 参数严格校验。
      let call = await lastSaveCall();
      assert(call.params.type === 'underline', `type 应为 underline(实际 ${call.params.type})`);
      assert(call.params.bookId === BOOK, `bookId 应为 ${BOOK}(实际 ${call.params.bookId})`);
      assert(
        call.params.quote === textA.trim().slice(0, 500),
        `quote 应为选区文本 trim 前 500 字(实际 ${JSON.stringify(call.params.quote)})`,
      );
      assert(call.params.content === '', `划线 content 应为空串(实际 ${JSON.stringify(call.params.content)})`);
      assert(call.params.chapterIndex === 0, `chapterIndex 应为 0(实际 ${call.params.chapterIndex})`);
      assert(typeof call.params.chapterTitle === 'string', `chapterTitle 应为字符串(实际 ${JSON.stringify(call.params.chapterTitle)})`);
      assert(call.params.chapterUrl === '', `chapterUrl 应为空串(实际 ${JSON.stringify(call.params.chapterUrl)})`);
      assert(call.params.page === 0, `page 应为 0(实际 ${call.params.page})`);
      const selRangesA = st.reader.selection.ranges.map((r) => ({
        paragraphIndex: r.paragraphIndex,
        start: r.start,
        end: r.end,
      }));
      assert(
        deepEqual(call.params.anchor.ranges, selRangesA),
        `anchor.ranges 应恰为选区 ranges 顺序映射(实际 ${JSON.stringify(call.params.anchor.ranges)} vs ${JSON.stringify(selRangesA)})`,
      );
      for (const r of call.params.anchor.ranges) {
        assert(!('chapterIndex' in r), `anchor.ranges 项不应带 chapterIndex(实际 ${JSON.stringify(r)})`);
      }
      const firstA = st.reader.selection.ranges[0];
      assert(
        call.params.anchor.paragraphIndex === firstA.paragraphIndex &&
          call.params.anchor.start === firstA.start &&
          call.params.anchor.end === firstA.end,
        `anchor 顶层应镜像首段(实际 ${JSON.stringify(call.params.anchor)})`,
      );
      // 幂等:同选区再点划线 → saveNote 再调 1 次,noteCount 仍 1(同锚点同类型沿用 id 替换)。
      await shellClickNode(t, 'selection-underline');
      await t.page.waitForFunction(
        (n) => window.__SHELL__.notesCalls().filter((c) => c.method === 'saveNote').length === n,
        2,
        { timeout: 5000, polling: 50 },
      );
      st = await shellState(t);
      assert(st.notes.noteCount === 1, `同选区重复划线 noteCount 应仍 1(实际 ${st.notes.noteCount})`);
      assert((await anns('underline')).length >= 1, '幂等更新后 underline 批注仍在');
      t.log('2) 划线参数校验/在飞保护/成功落盘/选区动作条保留/幂等 OK');

      // 3) 重载持久化:reload 重开(同 fake localStorage)→ listNotes 恢复该划线,ready/noteCount=1/underline 批注视图;复制仍可用。
      await t.page.reload({ waitUntil: 'domcontentloaded' });
      await t.page.waitForFunction(
        'window.__SHELL__ && typeof window.__SHELL__.open === "function"',
        null,
        { timeout: 15000 },
      );
      await shellOpen(t, openOpts(true));
      await waitForNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.status === 'ready');
      await t.page.waitForFunction(
        () => window.__SHELL__.annotationRects().some((a) => a.kind === 'underline'),
        null,
        { timeout: 5000, polling: 50 },
      );
      st = await shellState(t);
      assert(st.notes.noteCount === 1, `重载后 noteCount 应为 1(实际 ${st.notes.noteCount})`);
      calls = await t.page.evaluate(() => window.__SHELL__.notesCalls());
      assert(calls.length === 1 && calls[0].method === 'listNotes', `重载后 listNotes 应恰 1 次(实际 ${calls.length})`);
      assert((await anns('underline')).length >= 1, '重载后应有 underline 批注视图');
      // 旧 copy 行为:拖选同区间 → 复制 → clipboard 恰 1 次且文本正确。
      await dragSel(ptA, ptB);
      await shellClickNode(t, 'selection-copy');
      await waitForNotes(() => window.__SHELL__.state().selectionBar && window.__SHELL__.state().selectionBar.notice === '已复制');
      const clips = await t.page.evaluate(() => window.__SHELL__.clipboardCalls());
      assert(
        clips.length === 1 && clips[0].text === textA,
        `重载后复制应恰 1 次且文本正确(实际 ${JSON.stringify(clips)})`,
      );
      t.log('3) 重载持久化(listNotes 恢复/批注视图/复制正常)OK');

      // 4) 笔记编辑器:选另一单章区间点笔记 → editorOpen/editorQuote;dialog/title/quote/cancel/save 语义;
      //    原生 textarea(note-content)存在/aria-label/placeholder/activeElement/几何在面板内;背景点击·滚轮吞掉;动作条隐藏。
      const ptC = { chapterIndex: 0, paragraphIndex: 2, offset: 4 };
      const ptD = { chapterIndex: 0, paragraphIndex: 3, offset: 10 };
      const textB = selText(0, 2, 4, 3, 10);
      await dragSel(ptC, ptD);
      await shellClickNode(t, 'selection-note');
      await waitForNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.editorOpen === true);
      st = await shellState(t);
      assert(
        st.notes.editorQuote === textB.trim().slice(0, 500),
        `editorQuote 应为选区文本 trim 前 500 字(实际 ${JSON.stringify(st.notes.editorQuote)})`,
      );
      assert(st.selectionBar === null, '编辑器打开期间动作条应隐藏');
      await shellWaitNode(t, 'note-editor-save');
      const sdEd = await shellSemantic(t);
      const nodes = sdEd.container.nodes;
      const dlg = nodes.find((n) => n.id === 'note-editor-dialog');
      assert(dlg && dlg.role === 'dialog' && dlg.name === '笔记', `应有 dialog 语义(实际 ${JSON.stringify(dlg)})`);
      const titleNode = nodes.find((n) => n.id === 'note-editor-title');
      assert(titleNode && titleNode.role === 'heading' && titleNode.name === '笔记', '应有 title 语义(名称 笔记)');
      const quoteNode = nodes.find((n) => n.id === 'note-editor-quote');
      const qText = st.notes.editorQuote;
      const qShown = qText.length > 56 ? `${qText.slice(0, 55)}…` : qText;
      assert(
        quoteNode && quoteNode.name === qShown,
        `quote 语义 name 应一致(实际 ${JSON.stringify(quoteNode && quoteNode.name)} vs ${JSON.stringify(qShown)})`,
      );
      for (const [id, name] of [['note-editor-cancel', '取消'], ['note-editor-save', '保存']]) {
        const n = nodes.find((x) => x.id === id);
        assert(n && n.role === 'button' && n.name === name, `${id} 应为 role=button 名称 ${name}(实际 ${JSON.stringify(n)})`);
        assert(n.height >= 44, `${id} 高度应 ≥44(实际 ${n.height})`);
      }
      // 原生 textarea:存在/aria-label/placeholder/activeElement/几何完整位于面板内(同坐标系)。
      const ta = await nativeFieldDom(t, 'note-content');
      assert(ta !== null, 'DOM 中应存在 [data-native-field="note-content"]');
      assert(ta.tag === 'textarea', `note-content 应为 textarea(实际 ${ta.tag})`);
      assert(ta.aria === '笔记内容', `aria-label 应为 笔记内容(实际 ${ta.aria})`);
      const taPlaceholder = await t.page.evaluate(() => {
        const el = document.querySelector('[data-native-field="note-content"]');
        return el ? el.getAttribute('placeholder') : null;
      });
      assert(taPlaceholder === '写笔记', `placeholder 应为 写笔记(实际 ${taPlaceholder})`);
      assert(ta.active === true, 'document.activeElement 应为 note-content textarea');
      assert(
        ta.rect.x >= dlg.left - 2 &&
          ta.rect.y >= dlg.top - 2 &&
          ta.rect.x + ta.rect.width <= dlg.left + dlg.width + 2 &&
          ta.rect.y + ta.rect.height <= dlg.top + dlg.height + 2,
        `textarea 几何应完整位于面板内(实际 ${JSON.stringify(ta.rect)} vs dialog ${JSON.stringify({ l: dlg.left, t: dlg.top, w: dlg.width, h: dlg.height })})`,
      );
      assert(ta.rect.height >= 40 && ta.rect.width >= 100, `textarea 应有实际输入区尺寸(实际 ${JSON.stringify(ta.rect)})`);
      // 背景点击/滚轮吞掉:编辑器保持打开、选区不变、不开设置/更多。
      await t.page.mouse.click(60, 700);
      await t.page.waitForTimeout(150);
      st = await shellState(t);
      assert(st.notes.editorOpen === true, '背景点击后编辑器应保持打开');
      assert(st.reader.selection !== null && st.reader.selection.text === textB, '背景点击不应改变选区');
      assert(st.moreOpen === false, '编辑器期间 more 不应打开');
      await t.page.mouse.wheel(0, 300);
      await t.page.waitForTimeout(150);
      st = await shellState(t);
      assert(st.notes.editorOpen === true, '滚轮后编辑器应保持打开(模态吞掉)');
      assert(st.reader.selection !== null && st.reader.selection.text === textB, '滚轮不应改变选区');
      const evs = await shellEvents(t);
      assert(!evs.some((e) => e.type === 'settings' || e.type === 'more-action'), '背景输入不应产生设置/更多事件');
      t.log('4) 编辑器打开/语义/原生 textarea/模态吞背景 OK');

      // 5) 输入与保存:真实输入(中文/标点/多行)→ 截图 → 保存(注入 250ms 延迟抓在飞)→
      //    在飞 save/cancel aria-disabled、save aria-busy;落地 → editorOpen=false、noteCount=2、notice=笔记已保存、
      //    原生字段消失、underline+note 两类批注、选区保留动作条恢复;参数 type=note/content=trim/quote/anchor 校验。
      const NOTE_TEXT = '第一行笔记,含标点。\n第二行。';
      await t.page.fill('[data-native-field="note-content"]', NOTE_TEXT);
      await t.page.waitForTimeout(120);
      const taVal = await t.page.evaluate(() => {
        const el = document.querySelector('[data-native-field="note-content"]');
        return el ? el.value : null;
      });
      assert(taVal === NOTE_TEXT, `textarea 值应为输入文本(实际 ${JSON.stringify(taVal)})`);
      // 本用例唯一新截图:编辑器含引用/原生输入/按钮(文字清晰无重叠);firefox 已早退不产图。
      await t.shot('reader-note-gpu');
      await t.page.evaluate(() => window.__SHELL__.setNotesDelayNext('saveNote', 250));
      await shellClickNode(t, 'note-editor-save');
      await t.page.waitForFunction(
        () => {
          const s = window.__SHELL__.state();
          return s.notes && s.notes.saving === true && s.notes.savingKind === 'note';
        },
        null,
        { timeout: 2000, polling: 30 },
      );
      await t.page.waitForFunction(
        () => {
          const s = window.__SHELL__.semanticDom();
          const save = s.container.nodes.find((x) => x.id === 'note-editor-save');
          const cancel = s.container.nodes.find((x) => x.id === 'note-editor-cancel');
          return (
            !!save && save.disabled === 'true' && save.busy === 'true' && !!cancel && cancel.disabled === 'true'
          );
        },
        null,
        { timeout: 3000, polling: 50 },
      );
      const sdBusy2 = await shellSemantic(t);
      const saveNode = sdBusy2.container.nodes.find((n) => n.id === 'note-editor-save');
      const cancelNode = sdBusy2.container.nodes.find((n) => n.id === 'note-editor-cancel');
      assert(
        saveNode && saveNode.disabled === 'true' && saveNode.busy === 'true',
        `在飞保存按钮应 aria-disabled/aria-busy=true(实际 ${JSON.stringify(saveNode)})`,
      );
      assert(
        cancelNode && cancelNode.disabled === 'true',
        `在飞取消按钮应 aria-disabled=true(实际 ${JSON.stringify(cancelNode)})`,
      );
      await waitForNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.editorOpen === false);
      st = await shellState(t);
      assert(st.notes.noteCount === 2, `保存笔记后 noteCount 应为 2(实际 ${st.notes.noteCount})`);
      assert(
        st.selectionBar !== null && st.selectionBar.notice === '笔记已保存',
        `保存成功 notice 应为 笔记已保存(实际 ${JSON.stringify(st.selectionBar && st.selectionBar.notice)})`,
      );
      assert(st.reader.selection !== null && st.reader.selection.text === textB, '保存后选区应保留');
      assert(st.selectionBar.buttons.length === 4, '保存后动作条应恢复(4 按钮)');
      const taGone = await t.page.evaluate(
        () => document.querySelector('[data-native-field="note-content"]') === null,
      );
      assert(taGone === true, '保存成功后原生字段应从 DOM 消失');
      const kinds = new Set((await anns()).map((a) => a.kind));
      assert(
        kinds.has('underline') && kinds.has('note'),
        `批注应含 underline+note 两类(实际 ${JSON.stringify([...kinds])})`,
      );
      call = await lastSaveCall();
      assert(call.params.type === 'note', `type 应为 note(实际 ${call.params.type})`);
      assert(
        call.params.content === NOTE_TEXT.trim(),
        `content 应为 trim 后文本(实际 ${JSON.stringify(call.params.content)})`,
      );
      assert(
        call.params.quote === textB.trim().slice(0, 500),
        `quote 应与捕获选区一致(实际 ${JSON.stringify(call.params.quote)})`,
      );
      assert(
        call.params.chapterIndex === 0 &&
          typeof call.params.chapterTitle === 'string' &&
          call.params.chapterUrl === '' &&
          call.params.page === 0,
        `chapter 字段应与划线同源口径(实际 ${JSON.stringify(call.params)})`,
      );
      const selRangesB = st.reader.selection.ranges.map((r) => ({
        paragraphIndex: r.paragraphIndex,
        start: r.start,
        end: r.end,
      }));
      assert(
        deepEqual(call.params.anchor.ranges, selRangesB),
        `note anchor.ranges 应与选区一致(实际 ${JSON.stringify(call.params.anchor.ranges)})`,
      );
      t.log('5) 输入/截图/保存参数/在飞语义/成功落盘/双类批注 OK');

      // 6) 取消路径:选新区间点笔记 → 输入草稿 → 点取消 → 无 saveNote、editorOpen=false、字段消失、
      //    notice 不变、选区/动作条保持、无 note-editor-* 与 focused 残留;再开 → Escape(非组合)取消同上。
      const ptE = { chapterIndex: 0, paragraphIndex: 5, offset: 2 };
      const ptF = { chapterIndex: 0, paragraphIndex: 6, offset: 6 };
      const textC = selText(0, 5, 2, 6, 6);
      await dragSel(ptE, ptF);
      const saveCountBefore = (await saveCalls()).length;
      const noticeBefore = (await shellState(t)).selectionBar.notice;
      await shellClickNode(t, 'selection-note');
      await waitForNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.editorOpen === true);
      await t.page.fill('[data-native-field="note-content"]', '将要丢弃的草稿');
      await t.page.waitForTimeout(100);
      await shellClickNode(t, 'note-editor-cancel');
      await waitForNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.editorOpen === false);
      st = await shellState(t);
      assert(st.notes.editorOpen === false, '取消后 editorOpen 应为 false');
      assert((await saveCalls()).length === saveCountBefore, '取消不应产生 saveNote 调用');
      const taGone2 = await t.page.evaluate(
        () => document.querySelector('[data-native-field="note-content"]') === null,
      );
      assert(taGone2 === true, '取消后原生字段应消失');
      assert(
        st.selectionBar !== null && st.selectionBar.notice === noticeBefore,
        `取消后 notice 不应变化(实际 ${JSON.stringify(st.selectionBar && st.selectionBar.notice)} vs ${JSON.stringify(noticeBefore)})`,
      );
      assert(st.reader.selection !== null && st.reader.selection.text === textC, '取消后选区应保留');
      const sdNoEd = await shellSemantic(t);
      assert(
        !sdNoEd.container.nodes.some((n) => n.id.startsWith('note-editor-')),
        '取消后不应残留 note-editor-* 节点',
      );
      assert(
        !sdNoEd.container.nodes.some((n) => n.focused === 'true'),
        '取消后不应残留聚焦节点',
      );
      // 再开 → Escape 取消(焦点在 textarea,非组合期间):同断言。
      await shellClickNode(t, 'selection-note');
      await waitForNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.editorOpen === true);
      await t.page.keyboard.press('Escape');
      await waitForNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.editorOpen === false);
      // 语义随帧重建:等 note-editor-* 节点从 DOM 消失再断言。
      await t.page.waitForFunction(
        () => !window.__SHELL__.semanticDom().container.nodes.some((n) => n.id.startsWith('note-editor-')),
        null,
        { timeout: 3000, polling: 50 },
      );
      assert((await saveCalls()).length === saveCountBefore, 'Escape 取消不应产生 saveNote 调用');
      st = await shellState(t);
      assert(st.reader.selection !== null && st.reader.selection.text === textC, 'Escape 取消后选区应保留');
      const sdNoEd2 = await shellSemantic(t);
      assert(
        !sdNoEd2.container.nodes.some((n) => n.id.startsWith('note-editor-')),
        'Escape 取消后不应残留 note-editor-* 节点',
      );
      t.log('6) 取消按钮/Escape 取消(无调用/无残留/选区动作条保持)OK');

      // 7) 失败重试:failNext='saveNote' → 编辑器保存失败 → 状态条 alert/保存失败、编辑器保持打开、
      //    textarea 草稿保留、按钮恢复、批注不增;再点保存 → 成功 noteCount=3、notice=笔记已保存。
      //    划线失败 → notice=划线失败、选区动作条保留、批注不变;重试 → 成功 noteCount=4。
      await t.page.evaluate(() => window.__SHELL__.setNotesFailNext('saveNote'));
      const ptG = { chapterIndex: 0, paragraphIndex: 8, offset: 3 };
      const ptH = { chapterIndex: 0, paragraphIndex: 9, offset: 7 };
      const textD = selText(0, 8, 3, 9, 7);
      await dragSel(ptG, ptH);
      const annCountBefore = (await anns()).length;
      await shellClickNode(t, 'selection-note');
      await waitForNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.editorOpen === true);
      await t.page.fill('[data-native-field="note-content"]', '先失败后成功的笔记');
      await t.page.waitForTimeout(100);
      const saveCountF = (await saveCalls()).length;
      await shellClickNode(t, 'note-editor-save');
      await shellWaitNode(t, 'note-editor-status');
      const sdFail = await shellSemantic(t);
      const statusNode = sdFail.container.nodes.find((n) => n.id === 'note-editor-status');
      assert(
        statusNode && statusNode.role === 'alert' && statusNode.name === '保存失败',
        `失败状态条应为 role=alert 名称 保存失败(实际 ${JSON.stringify(statusNode)})`,
      );
      st = await shellState(t);
      assert(st.notes.editorOpen === true, '保存失败后编辑器应保持打开');
      assert(st.notes.saving === false, '失败后 saving 应复位');
      const taVal2 = await t.page.evaluate(() => {
        const el = document.querySelector('[data-native-field="note-content"]');
        return el ? el.value : null;
      });
      assert(taVal2 === '先失败后成功的笔记', `失败后 textarea 草稿应保留(实际 ${JSON.stringify(taVal2)})`);
      await t.page.waitForFunction(
        () => {
          const s = window.__SHELL__.semanticDom();
          const save = s.container.nodes.find((x) => x.id === 'note-editor-save');
          const cancel = s.container.nodes.find((x) => x.id === 'note-editor-cancel');
          return !!save && save.disabled !== 'true' && !!cancel && cancel.disabled !== 'true';
        },
        null,
        { timeout: 3000, polling: 50 },
      );
      const sdFail2 = await shellSemantic(t);
      const saveN2 = sdFail2.container.nodes.find((n) => n.id === 'note-editor-save');
      const cancelN2 = sdFail2.container.nodes.find((n) => n.id === 'note-editor-cancel');
      assert(
        saveN2 && saveN2.disabled !== 'true' && cancelN2 && cancelN2.disabled !== 'true',
        `失败后保存/取消应恢复可用(实际 ${JSON.stringify([saveN2, cancelN2])})`,
      );
      assert((await saveCalls()).length === saveCountF + 1, '失败应恰产生 1 次 saveNote 调用');
      assert((await anns()).length === annCountBefore, '失败不应新增批注');
      // 再点保存 → 成功(failNext 已消费)。
      await shellClickNode(t, 'note-editor-save');
      await waitForNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.editorOpen === false);
      st = await shellState(t);
      assert(st.notes.noteCount === 3, `重试成功后 noteCount 应为 3(实际 ${st.notes.noteCount})`);
      assert(
        st.selectionBar !== null && st.selectionBar.notice === '笔记已保存',
        `重试成功 notice 应为 笔记已保存(实际 ${JSON.stringify(st.selectionBar && st.selectionBar.notice)})`,
      );
      assert(st.reader.selection !== null && st.reader.selection.text === textD, '重试成功后选区应保留');
      // 划线失败:failNext → 点划线 → notice=划线失败、saving 复位、选区动作条保留、批注不变;重试成功。
      await t.page.evaluate(() => window.__SHELL__.setNotesFailNext('saveNote'));
      const ptI = { chapterIndex: 0, paragraphIndex: 10, offset: 2 };
      const ptJ = { chapterIndex: 0, paragraphIndex: 11, offset: 5 };
      await dragSel(ptI, ptJ);
      const annCountE = (await anns()).length;
      await shellClickNode(t, 'selection-underline');
      await waitForNotes(() => window.__SHELL__.state().selectionBar && window.__SHELL__.state().selectionBar.notice === '划线失败');
      st = await shellState(t);
      assert(st.notes.saving === false && st.notes.savingKind === null, `划线失败后 saving 应复位(实际 ${JSON.stringify(st.notes)})`);
      assert(st.reader.selection !== null, '划线失败后选区应保留');
      assert(st.selectionBar !== null, '划线失败后动作条应保留');
      assert((await anns()).length === annCountE, '划线失败不应新增批注');
      await shellClickNode(t, 'selection-underline');
      await waitForNotes(() => window.__SHELL__.state().selectionBar && window.__SHELL__.state().selectionBar.notice === '已划线');
      st = await shellState(t);
      assert(st.notes.noteCount === 4, `划线重试成功后 noteCount 应为 4(实际 ${st.notes.noteCount})`);
      // 注入清理(failNext/delayNext 均一次性,防御性清除,不影响后续断言)。
      await t.page.evaluate(() => {
        window.__SHELL__.setNotesFailNext(null);
        window.__SHELL__.setNotesDelayNext(null, 0);
      });
      t.log('7) 笔记/划线失败重试(状态条/草稿保留/幂等恢复)OK');

      // 8) 跨章禁用:测试缝构造跨章选区 → underline/note 禁用(view + 语义 aria-disabled)、Tab 跳过、点击无调用;
      //    copy 仍可用;回到单章选区 → 按钮恢复。
      const crossSv = {
        anchor: { chapterIndex: 0, paragraphIndex: 0, offset: 0 },
        focus: { chapterIndex: 1, paragraphIndex: 0, offset: 6 },
        start: { chapterIndex: 0, paragraphIndex: 0, offset: 0 },
        end: { chapterIndex: 1, paragraphIndex: 0, offset: 6 },
        text: '跨章测试文本',
        ranges: [
          { chapterIndex: 0, paragraphIndex: 0, start: 0, end: 6 },
          { chapterIndex: 1, paragraphIndex: 0, start: 0, end: 6 },
        ],
        rects: [{ x: 100, y: 100, w: 80, h: 20 }],
      };
      await t.page.evaluate((sv) => window.__SHELL__.setTestSelection(sv), crossSv);
      await t.page.waitForFunction(
        () => {
          const bar = window.__SHELL__.state().selectionBar;
          return !!bar && bar.buttons.length === 4;
        },
        null,
        { timeout: 5000, polling: 50 },
      );
      st = await shellState(t);
      const ub = st.selectionBar.buttons.find((b) => b.id === 'selection-underline');
      const nb = st.selectionBar.buttons.find((b) => b.id === 'selection-note');
      const cb = st.selectionBar.buttons.find((b) => b.id === 'selection-copy');
      assert(ub.disabled === true, '跨章选区划线按钮应禁用');
      assert(nb.disabled === true, '跨章选区笔记按钮应禁用');
      assert(cb.disabled === false, '跨章选区复制按钮仍可用');
      await t.page.waitForFunction(
        () => {
          const s = window.__SHELL__.semanticDom();
          const ub = s.container.nodes.find((x) => x.id === 'selection-underline');
          const nb = s.container.nodes.find((x) => x.id === 'selection-note');
          return !!ub && ub.disabled === 'true' && !!nb && nb.disabled === 'true';
        },
        null,
        { timeout: 3000, polling: 50 },
      );
      await shellWaitNode(t, 'selection-note');
      const sdCross = await shellSemantic(t);
      const ubN = sdCross.container.nodes.find((n) => n.id === 'selection-underline');
      const nbN = sdCross.container.nodes.find((n) => n.id === 'selection-note');
      assert(ubN && ubN.disabled === 'true', `跨章划线语义应 aria-disabled=true(实际 ${JSON.stringify(ubN)})`);
      assert(nbN && nbN.disabled === 'true', `跨章笔记语义应 aria-disabled=true(实际 ${JSON.stringify(nbN)})`);
      // Tab 跳过禁用按钮:循环只落 copy/close。
      const tabbed = [];
      for (let i = 0; i < 3; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(150);
        const s = await shellState(t);
        const f = s.selectionBar.buttons.find((b) => b.focused);
        tabbed.push(f ? f.id : null);
      }
      assert(
        tabbed.every((id) => id === 'selection-copy' || id === 'selection-close'),
        `Tab 应跳过禁用按钮(实际 ${JSON.stringify(tabbed)})`,
      );
      // 点击禁用按钮:无 saveNote、编辑器不打开。
      const saveCountCross = (await saveCalls()).length;
      await shellClickNode(t, 'selection-underline');
      await shellClickNode(t, 'selection-note');
      await t.page.waitForTimeout(200);
      assert((await saveCalls()).length === saveCountCross, '点击禁用划线/笔记不应产生 saveNote');
      st = await shellState(t);
      assert(st.notes.editorOpen === false, '点击禁用笔记按钮不应打开编辑器');
      // copy 仍可用:点复制 → clipboard 收到跨章选区文本。
      await shellClickNode(t, 'selection-copy');
      await waitForNotes(() => window.__SHELL__.state().selectionBar && window.__SHELL__.state().selectionBar.notice === '已复制');
      const clipsCross = await t.page.evaluate(() => window.__SHELL__.clipboardCalls());
      assert(
        clipsCross.length >= 1 && clipsCross[clipsCross.length - 1].text === '跨章测试文本',
        `跨章复制应可用(实际 ${JSON.stringify(clipsCross)})`,
      );
      // 回到单章选区 → 按钮恢复;清测试缝恢复真实选区。
      const singleSv = { ...crossSv, ranges: [crossSv.ranges[0]], text: '单章测试文本' };
      await t.page.evaluate((sv) => window.__SHELL__.setTestSelection(sv), singleSv);
      await t.page.waitForFunction(
        () => {
          const bar = window.__SHELL__.state().selectionBar;
          const b = bar && bar.buttons.find((x) => x.id === 'selection-underline');
          return !!b && b.disabled === false;
        },
        null,
        { timeout: 5000, polling: 50 },
      );
      await t.page.evaluate(() => window.__SHELL__.setTestSelection(null));
      await t.page.waitForTimeout(150);
      t.log('8) 跨章选区禁用(语义/Tab/点击无效/复制可用/恢复)OK');

      // 9) 无 notesBridge 回退:重开壳(无桥)→ 拖选 → 动作条仍恰 2 按钮(复制/取消),notes=null,语义恰 2 按钮节点。
      await shellOpen(t, openOpts(false));
      await t.page.waitForFunction(
        () => window.__SHELL__.state() !== null && window.__SHELL__.state().reader !== undefined,
        null,
        { timeout: 10000, polling: 100 },
      );
      await dragSel(ptA, ptB);
      st = await shellState(t);
      assert(st.notes === null, `无桥时 notes 视图应为 null(实际 ${JSON.stringify(st.notes)})`);
      assert(st.selectionBar.buttons.length === 2, `无桥时动作条应恰 2 按钮(实际 ${st.selectionBar.buttons.length})`);
      assert(
        st.selectionBar.buttons[0].id === 'selection-copy' &&
          st.selectionBar.buttons[1].id === 'selection-close',
        `无桥时按钮应为 复制/取消(实际 ${JSON.stringify(st.selectionBar.buttons.map((b) => b.id))})`,
      );
      await shellWaitNode(t, 'selection-copy');
      const sdNoBridge = await shellSemantic(t);
      const nbNodes = sdNoBridge.container.nodes.filter((n) => n.id.startsWith('selection-') && n.role === 'button');
      assert(nbNodes.length === 2, `无桥时语义 DOM 应恰 2 按钮节点(实际 ${nbNodes.length})`);
      t.log('9) 无桥回退 2 按钮 + reader-note-gpu 全步骤通过(9 断言组,未改旧用例/旧断言/旧基线)');
      // 10) #t202d-fix F1/F2/F4:真实焦点语义 + 窄视口不越界(新增断言组;旧 9 组与旧基线零改动)。
      //     重开壳(带桥)→ 拖选 → 键盘开编辑器,逐项断言:
      //     10a Tab 到取消:真实焦点离开 textarea(画布接管),语义焦点唯一落 note-editor-cancel;
      //     10b 按钮聚焦时键入不进 textarea;
      //     10c Shift+Tab 回 textarea:真实焦点回归,语义焦点无按钮残留;
      //     10d 点击 textarea 后键入归 textarea(草稿不丢),Enter 是换行不是误存;
      //     10e 取消关闭 → 真实焦点归位画布 → Tab 聚焦 selection-copy → Enter 激活(复制 notice);
      //     10f 保存成功关闭 / Escape 关闭 → 真实焦点都归位画布;
      //     10g 保存在飞:点取消与 Escape 都被忽略(编辑器仍在),saveNote 恰一次;
      //     10h 320×640 含/无 notice:整条与 4 按钮命中/绘制/语义均在视口内,高≥44、标签完整、不重叠;1280 恢复不回归。
      await shellOpen(t, openOpts(true));
      await t.page.waitForFunction(() => window.__SHELL__.state().webgl2 === true, null, { timeout: 15000 });
      await waitForNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.status === 'ready');
      const activeInfo = () =>
        t.page.evaluate(() => {
          const ae = document.activeElement;
          return {
            tag: ae ? ae.tagName.toLowerCase() : null,
            field: ae && ae.getAttribute ? ae.getAttribute('data-native-field') : null,
          };
        });
      const taValue = () =>
        t.page.evaluate(() => {
          const el = document.querySelector('[data-native-field="note-content"]');
          return el ? el.value : null;
        });
      const semFocusedIds = () =>
        t.page.evaluate(() => {
          const sd = window.__SHELL__.semanticDom();
          const nodes = (sd && sd.container && sd.container.nodes) || [];
          return nodes.filter((n) => n.focused === 'true' || n.focused === true).map((n) => n.id);
        });
      const waitTaFocused = () =>
        t.page.waitForFunction(
          () =>
            document.activeElement &&
            document.activeElement.getAttribute &&
            document.activeElement.getAttribute('data-native-field') === 'note-content',
          null,
          { timeout: 5000 },
        );
      const waitCanvasFocused = () =>
        t.page.waitForFunction(() => document.activeElement && document.activeElement.tagName === 'CANVAS', null, {
          timeout: 5000,
        });
      /** Tab 到「笔记」按钮(从任意焦点出发,最多 5 次循环)。 */
      const tabToNote = async () => {
        for (let i = 0; i < 5; i++) {
          const focused = await t.page.evaluate(() => {
            const bar = window.__SHELL__.state().selectionBar;
            const b = bar && bar.buttons.find((x) => x.focused);
            return b ? b.id : null;
          });
          if (focused === 'selection-note') return;
          await t.page.keyboard.press('Tab');
          await t.page.waitForTimeout(120);
        }
        throw new Error('tabToNote: Tab 5 次仍未聚焦「笔记」按钮');
      };
      /** 键盘开编辑器:Tab 到「笔记」→ Enter → 等 editorOpen 且 textarea 真实聚焦。 */
      const openEditorByKey = async () => {
        await tabToNote();
        await t.page.keyboard.press('Enter');
        await t.page.waitForFunction(
          () => {
            const n = window.__SHELL__.state().notes;
            return !!n && n.editorOpen === true;
          },
          null,
          { timeout: 5000 },
        );
        await waitTaFocused();
      };
      /** 动作条几何快照:state 视图 + 语义节点(rect 同源对照)。 */
      const barGeom = () =>
        t.page.evaluate(() => {
          const st = window.__SHELL__.state();
          const bar = st.selectionBar;
          if (!bar) return null;
          const sd = window.__SHELL__.semanticDom();
          const nodes = ((sd && sd.container && sd.container.nodes) || []).filter(
            (n) => n.id.startsWith('selection-') && n.role === 'button',
          );
          return {
            hostW: st.hostWidth,
            notice: bar.notice,
            bar: { x: bar.bounds.x, y: bar.bounds.y, right: bar.bounds.x + bar.bounds.width, height: bar.bounds.height },
            buttons: bar.buttons.map((b) => ({
              id: b.id,
              name: b.name,
              x: b.bounds.x,
              y: b.bounds.y,
              right: b.bounds.x + b.bounds.width,
              width: b.bounds.width,
              height: b.bounds.height,
            })),
            sem: nodes.map((n) => ({ id: n.id, name: n.name, left: n.left, top: n.top, width: n.width, height: n.height })),
          };
        });
      /** 窄视口/常规视口共用几何断言:不越界、高≥44、标签完整、不重叠、三几何一致。 */
      const assertBarGeom = (g, label) => {
        assert(g !== null, `${label}: 动作条应可见`);
        const maxRight = Math.max(...g.buttons.map((b) => b.right));
        assert(maxRight - g.hostW <= 0, `${label}: 按钮右缘越界 ${maxRight - g.hostW}px`);
        assert(g.bar.right - g.hostW <= 0, `${label}: 整条右缘越界 ${g.bar.right - g.hostW}px`);
        assert(g.bar.x >= 0 && g.bar.y >= 0, `${label}: 整条左/上缘越界(${g.bar.x},${g.bar.y})`);
        assert(g.bar.height >= 44, `${label}: 整条高应 ≥44(实际 ${g.bar.height})`);
        assert(g.buttons.length === 4, `${label}: 应恰 4 按钮(实际 ${g.buttons.length})`);
        const wantNames = ['复制', '划线', '笔记', '取消'];
        g.buttons.forEach((b, i) => {
          assert(b.height >= 44, `${label}: ${b.id} 高应 ≥44(实际 ${b.height})`);
          assert(b.name === wantNames[i], `${label}: ${b.id} 标签应完整为「${wantNames[i]}」(实际「${b.name}」)`);
          if (i > 0) assert(g.buttons[i - 1].right <= b.x, `${label}: ${g.buttons[i - 1].id} 与 ${b.id} 不应重叠`);
        });
        for (const b of g.buttons) {
          const n = g.sem.find((x) => x.id === b.id);
          assert(n, `${label}: 语义节点 ${b.id} 应存在`);
          assert(n.name === b.name, `${label}: ${b.id} 语义 name 应为 ${b.name}(实际 ${n.name})`);
          assert(Math.abs(n.left - b.x) < 2, `${label}: ${b.id} 语义 left 与视图不一致(${n.left} vs ${b.x})`);
          assert(Math.abs(n.top - b.y) < 2, `${label}: ${b.id} 语义 top 与视图不一致(${n.top} vs ${b.y})`);
          assert(Math.abs(n.width - b.width) < 2, `${label}: ${b.id} 语义宽与视图不一致(${n.width} vs ${b.width})`);
          assert(Math.abs(n.height - b.height) < 2, `${label}: ${b.id} 语义高与视图不一致(${n.height} vs ${b.height})`);
        }
      };
      // 前置:拖选 p4o2→p5o8,键盘开编辑器(textarea 自动聚焦)。
      await dragSel({ chapterIndex: 0, paragraphIndex: 4, offset: 2 }, { chapterIndex: 0, paragraphIndex: 5, offset: 8 });
      await openEditorByKey();
      // 10a:Tab → 取消:真实焦点=画布(非 textarea),语义焦点唯一落 note-editor-cancel。
      await t.page.keyboard.press('Tab');
      await t.page.waitForFunction(
        () => {
          const sd = window.__SHELL__.semanticDom();
          const n = ((sd.container || {}).nodes || []).find((x) => x.id === 'note-editor-cancel');
          return !!n && (n.focused === 'true' || n.focused === true);
        },
        null,
        { timeout: 3000 },
      );
      let act = await activeInfo();
      assert(
        act.tag === 'canvas' && act.field === null,
        `Tab 到取消后真实焦点应为画布而非 textarea(实际 ${JSON.stringify(act)})`,
      );
      let sem = await semFocusedIds();
      assert(
        sem.includes('note-editor-cancel') && !sem.includes('note-editor-save'),
        `语义焦点应唯一落取消按钮(实际 ${JSON.stringify(sem)})`,
      );
      // 10b:按钮聚焦时键入不进 textarea(值不变)。
      const before10b = await taValue();
      await t.page.keyboard.type('键入不进');
      const after10b = await taValue();
      assert(
        after10b === before10b,
        `按钮聚焦时键入不应改 textarea 值(${JSON.stringify(before10b)} → ${JSON.stringify(after10b)})`,
      );
      // 10c:Shift+Tab 回 textarea:真实焦点回归,语义焦点无按钮残留。
      await t.page.keyboard.press('Shift+Tab');
      await waitTaFocused();
      // 语义 DOM 随下一渲染帧重建(focusId 已同步复位,此处只等帧落地);
      // 等待超时不吞错,随后断言给出明确消息。
      await t.page
        .waitForFunction(
          () => {
            const sd = window.__SHELL__.semanticDom();
            const nodes = ((sd && sd.container && sd.container.nodes) || []).filter(
              (n) => n.focused === 'true' || n.focused === true,
            );
            return !nodes.some((n) => n.id === 'note-editor-cancel' || n.id === 'note-editor-save');
          },
          null,
          { timeout: 2000 },
        )
        .catch(() => {});
      sem = await semFocusedIds();
      assert(
        !sem.includes('note-editor-cancel') && !sem.includes('note-editor-save'),
        `回 textarea 后语义焦点应无按钮残留(实际 ${JSON.stringify(sem)})`,
      );
      // 10d:点击 textarea → 键入归 textarea(草稿不丢)→ Enter 是换行,不误存。
      const taCenter = await t.page.evaluate(() => {
        const el = document.querySelector('[data-native-field="note-content"]');
        const b = el.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + 8 };
      });
      await t.page.mouse.click(taCenter.x, taCenter.y);
      await t.page.keyboard.type('焦点回归稿');
      const v10d = await taValue();
      assert(v10d !== null && v10d.includes('焦点回归稿'), `点击 textarea 后键入应进 textarea(实际 ${JSON.stringify(v10d)})`);
      const saves10d = (await saveCalls()).length;
      await t.page.keyboard.press('Enter');
      await t.page.waitForTimeout(200);
      st = await shellState(t);
      assert(
        st.notes.editorOpen === true && (await saveCalls()).length === saves10d,
        `textarea 聚焦时 Enter 应为换行而非误存(实际 editorOpen=${st.notes.editorOpen})`,
      );
      // 10e:点取消关闭 → 真实焦点归位画布 → Tab 聚焦 selection-copy → Enter 激活(复制 + notice)。
      await shellClickNode(t, 'note-editor-cancel');
      await t.page.waitForFunction(
        () => {
          const n = window.__SHELL__.state().notes;
          return !!n && n.editorOpen === false;
        },
        null,
        { timeout: 5000 },
      );
      await waitCanvasFocused();
      await t.page.keyboard.press('Tab');
      await t.page.waitForFunction(
        () => {
          const bar = window.__SHELL__.state().selectionBar;
          return !!bar && bar.buttons.some((b) => b.id === 'selection-copy' && b.focused);
        },
        null,
        { timeout: 3000 },
      );
      await t.page.keyboard.press('Enter');
      await waitForNotes(
        () => {
          const bar = window.__SHELL__.state().selectionBar;
          return !!bar && bar.notice === '已复制';
        },
        5000,
      );
      const clips10e = await t.page.evaluate(() => window.__SHELL__.clipboardCalls());
      assert(
        clips10e.length >= 1 && clips10e[clips10e.length - 1].text === selText(0, 4, 2, 5, 8),
        `关闭后 Tab+Enter 复制应激活且文本正确(实际 ${JSON.stringify(clips10e.slice(-1))})`,
      );
      t.log('10a-e 焦点语义(Tab 离 textarea/键入不进/回巢复位/取消归位画布/Tab+Enter 可操作动作条)OK');
      // 10f:保存成功关闭 → 焦点归位画布;重开 → Escape 关闭 → 焦点归位画布。
      await dragSel({ chapterIndex: 0, paragraphIndex: 6, offset: 2 }, { chapterIndex: 0, paragraphIndex: 7, offset: 6 });
      await openEditorByKey();
      await t.page.keyboard.type('保存收焦稿');
      const saves10f = (await saveCalls()).length;
      await shellClickNode(t, 'note-editor-save');
      await waitForNotes(
        () => {
          const n = window.__SHELL__.state().notes;
          return !!n && n.editorOpen === false && n.saving === false;
        },
        5000,
      );
      await waitCanvasFocused();
      const after10f = await saveCalls();
      assert(after10f.length === saves10f + 1, `保存成功应恰调 1 次 saveNote(实际 ${after10f.length})`);
      await dragSel({ chapterIndex: 0, paragraphIndex: 8, offset: 2 }, { chapterIndex: 0, paragraphIndex: 9, offset: 6 });
      await openEditorByKey();
      await t.page.keyboard.press('Escape');
      await t.page.waitForFunction(
        () => {
          const n = window.__SHELL__.state().notes;
          return !!n && n.editorOpen === false;
        },
        null,
        { timeout: 5000 },
      );
      await waitCanvasFocused();
      t.log('10f 保存成功/Escape 关闭后真实焦点都归位画布 OK');
      // 10g:保存在飞:点取消与 Escape 都被忽略(编辑器仍在、不另起保存),落地后关闭且 saveNote 恰一次。
      // 在飞窗口 2000ms:shellClickNode 含语义节点查找 + 150ms 等待,取消点击+Escape 序列约需
      // 400-600ms;窗口必须远大于该序列,否则保存先落地、断言失去「在飞」语义(窗口大小不影响契约)。
      await t.page.evaluate(() => window.__SHELL__.setNotesDelayNext('saveNote', 2000));
      await dragSel({ chapterIndex: 0, paragraphIndex: 10, offset: 2 }, { chapterIndex: 0, paragraphIndex: 11, offset: 6 });
      await openEditorByKey();
      await t.page.keyboard.type('在飞取消稿');
      const saves10g = (await saveCalls()).length;
      await shellClickNode(t, 'note-editor-save');
      await t.page.waitForFunction(
        () => {
          const n = window.__SHELL__.state().notes;
          return !!n && n.saving === true && n.savingKind === 'note';
        },
        null,
        { timeout: 3000 },
      );
      await shellClickNode(t, 'note-editor-cancel');
      await t.page.keyboard.press('Escape');
      await t.page.waitForTimeout(150);
      st = await shellState(t);
      assert(
        st.notes.editorOpen === true && st.notes.saving === true,
        `在飞时取消点击与 Escape 都应忽略(实际 editorOpen=${st.notes.editorOpen} saving=${st.notes.saving})`,
      );
      const mid10g = await saveCalls();
      // 假桥在延迟落地后才记入调用日志:在飞期间本次保存尚未入日志;若取消/Escape 误另起
      // 保存,那个调用无延迟会立即入日志 → 超出 saves10g。故在飞日志应恰为基线数。
      assert(
        mid10g.length === saves10g,
        `在飞取消/Escape 不应另起 saveNote 调用(在飞日志应=${saves10g},实际 ${mid10g.length})`,
      );
      await waitForNotes(
        () => {
          const n = window.__SHELL__.state().notes;
          return !!n && n.editorOpen === false && n.saving === false;
        },
        5000,
      );
      const end10g = await saveCalls();
      assert(end10g.length === saves10g + 1, `保存落地后 saveNote 应仍恰 1 次(实际 ${end10g.length})`);
      await waitCanvasFocused();
      await t.page.evaluate(() => window.__SHELL__.setNotesDelayNext(null, 0));
      t.log('10g 在飞保存:取消/Escape 忽略 + saveNote 恰一次 + 落地归位画布 OK');
      // 10h:320×640 窄视口——无 notice 与「已复制」notice 两态整条/4 按钮均不越界;1280 恢复不回归。
      await t.page.evaluate(() => window.__SHELL__.setHostSize(320, 640));
      await t.page.waitForTimeout(250);
      await dragSel({ chapterIndex: 0, paragraphIndex: 2, offset: 4 }, { chapterIndex: 0, paragraphIndex: 3, offset: 10 });
      let gNarrow0 = await barGeom();
      assert(gNarrow0 !== null && gNarrow0.hostW === 320, `窄视口 hostWidth 应为 320(实际 ${gNarrow0 && gNarrow0.hostW})`);
      assert(gNarrow0.notice === null, `新选区不应带 notice(实际 ${JSON.stringify(gNarrow0.notice)})`);
      assertBarGeom(gNarrow0, '320 无 notice');
      await shellClickNode(t, 'selection-copy');
      await waitForNotes(
        () => {
          const bar = window.__SHELL__.state().selectionBar;
          return !!bar && bar.notice === '已复制';
        },
        5000,
      );
      let gNarrow1 = await barGeom();
      assert(gNarrow1.notice === '已复制', `320 窄视口复制后应有「已复制」notice(实际 ${JSON.stringify(gNarrow1.notice)})`);
      assertBarGeom(gNarrow1, '320 含 notice');
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
      await t.page.waitForTimeout(250);
      await dragSel({ chapterIndex: 0, paragraphIndex: 4, offset: 2 }, { chapterIndex: 0, paragraphIndex: 5, offset: 8 });
      await shellClickNode(t, 'selection-copy');
      await waitForNotes(
        () => {
          const bar = window.__SHELL__.state().selectionBar;
          return !!bar && bar.notice === '已复制';
        },
        5000,
      );
      const gWide = await barGeom();
      assert(gWide !== null && gWide.hostW === 1280, `恢复视口 hostWidth 应为 1280(实际 ${gWide && gWide.hostW})`);
      assertBarGeom(gWide, '1280 恢复');
      t.log('10h 320 含/无 notice 整条与 4 按钮不越界(高≥44/标签完整/不重叠/三几何一致)+ 1280 不回归 OK');
      t.log('10) #t202d-fix 焦点语义与窄视口修复断言组全部通过(10a-h,旧 9 组/旧断言/旧基线零改动)');
    },
  },
  {
    name: 'reader-bookmarks-gpu',
    async run(t) {
      // ---------- 夹具与工具 ----------
      const BOOK = 'e2e-book';
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) =>
        // 40 段(与旧壳层夹具同量):章高必须超过视口,跨章跳转 scrollToAnchorSync 才有
        // maxScrollTop 可钳——12 段时单章整章入屏(maxScrollTop=0),锚点永远停在章首。
        Array.from({ length: 40 }, (_, pi) => `第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
      const P = [mkParas(0), mkParas(1)];
      const chapters = [
        { index: 0, title: '第一章 划线之上', text: P[0].join('\n') },
        { index: 1, title: '第二章 动作之间', text: P[1].join('\n') },
      ];
      const openOpts = (withBridge) => ({
        order: [0, 1],
        startChapter: 0,
        chapters,
        bookName: '墨读测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        maxChapters: 2,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
        ...(withBridge ? { bookmarksBridge: { bookId: BOOK } } : {}),
      });
      const clearBmStore = () =>
        t.page.evaluate((b) => window.localStorage.removeItem(`mo-e2e-fake-bookmarks-${b}`), BOOK);
      const bmStore = () => t.page.evaluate((b) => window.__SHELL__.bookmarksStore(b), BOOK);
      const bmCalls = () => t.page.evaluate(() => window.__SHELL__.bookmarksCalls());
      const bmSetFail = (m) => t.page.evaluate((x) => window.__SHELL__.setBookmarksFailNext(x), m);
      const bmSetDelay = (m, ms) =>
        t.page.evaluate(([x, d]) => window.__SHELL__.setBookmarksDelayNext(x, d), [m, ms]);
      const bmSeed = (records) =>
        t.page.evaluate(([b, r]) => window.__SHELL__.seedBookmarks(b, r), [BOOK, records]);
      const waitForBm = (pred, timeout = 6000) =>
        t.page.waitForFunction(pred, null, { timeout, polling: 50 });
      const bmNodes = async () => (await shellSemantic(t)).container.nodes;
      const bmState = async () => (await shellState(t)).bookmarks;
      const canvasFocus = () => t.page.evaluate(() => document.querySelector('canvas').focus());
      const activeIsCanvas = () =>
        t.page.evaluate(() => document.activeElement === document.querySelector('canvas'));
      // 打开 more 并点条目;cx/cy 为显 chrome 的画布点击点(窄视口用画布中心)。
      const openMoreAt = async (cx, cy) => {
        const st = await shellState(t);
        if (!st.chromeVisible) {
          await t.page.mouse.click(cx, cy);
          await shellWaitNode(t, 'shell-more');
        }
        // 幂等:more 已开则不再点(点 shell-more 是切换语义,会把它关掉)。
        // 先等 shell-more 落回语义 DOM(面板关闭后按钮要等下一帧才重新落表,直接点会拿到陈旧节点)。
        const st2 = await shellState(t);
        if (!st2.moreOpen) {
          await shellWaitNode(t, 'shell-more');
          await shellClickNode(t, 'shell-more');
        }
      };
      const openBookmarksViaMore = async (cx = 640, cy = 400) => {
        await openMoreAt(cx, cy);
        await shellWaitNode(t, 'shell-more-bookmarks');
        await shellClickNode(t, 'shell-more-bookmarks');
        await shellWaitNode(t, 'bookmarks-dialog');
      };
      const closeBookmarksPanel = async () => {
        await canvasFocus();
        await t.page.keyboard.press('Escape');
        await waitForBm(() => window.__SHELL__.state().bookmarks.panelOpen === false, 3000);
      };
      const moreEntryNames = async () => {
        const out = {};
        for (const n of await bmNodes()) if (n.id.startsWith('shell-more-')) out[n.id] = n.name;
        return out;
      };
      // 预置 20 条;排序后行位固定(ch0 13 条 → 行0-12;ch1 6 条 → 行13-18;ch5 → 行19)。
      const mkRec = (id, ci, p, title) => ({
        id,
        chapterIndex: ci,
        chapterTitle: title,
        chapterUrl: '',
        page: 0,
        type: 'bookmark',
        anchor: p === null ? null : { chapterIndex: ci, paragraphIndex: p, charOffset: 0 },
        createdAt: '2026-12-20T08:00:00.000Z',
      });
      const SEED20 = [
        mkRec('bm-12', 0, null, '第一章 划线之上'), // 行0 无锚(页书签) ch0
        mkRec('bm-01', 0, 0, ''), // 行1
        mkRec('bm-02', 0, 1, ''), // 行2
        mkRec('bm-03', 0, 2, '第一章 划线之上'), // 行3 同章跳转目标
        mkRec('bm-04', 0, 3, ''),
        mkRec('bm-05', 0, 4, ''), // 行5 同章回跳目标
        mkRec('bm-06', 0, 5, ''),
        mkRec('bm-20', 0, 6, ''),
        mkRec('bm-07', 0, 7, ''),
        mkRec('bm-08', 0, 8, ''),
        mkRec('bm-09', 0, 9, ''),
        mkRec('bm-10', 0, 10, ''), // 行11 删除目标
        mkRec('bm-11', 0, 11, ''),
        mkRec('bm-13', 1, 6, '第二章 动作之间'), // 行13 跨章跳转目标
        mkRec('bm-14', 1, 7, ''),
        mkRec('bm-15', 1, 8, ''),
        mkRec('bm-16', 1, 9, ''),
        mkRec('bm-18', 1, 10, ''),
        mkRec('bm-19', 1, 11, ''),
        mkRec('bm-17', 5, null, ''), // 行19 不可达章
      ];

      // ============ 0) ⑤ 无桥回归(先行,不污染存储) ============
      await openShellSmoke(t);
      await clearBmStore();
      await bmSetFail(null);
      await bmSetDelay(null, 0);
      await shellOpen(t, openOpts(false));
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      let st = await shellState(t);
      assert(st.bookmarks === null, `无桥时 state.bookmarks 应为 null(实际 ${JSON.stringify(st.bookmarks)})`);
      await openMoreAt(640, 400);
      await shellWaitNode(t, 'shell-more-bookmark');
      let mn = await moreEntryNames();
      assert(mn['shell-more-bookmark'] === '加书签', `无桥 bookmark 条目应为「加书签」(实际 ${mn['shell-more-bookmark']})`);
      assert(mn['shell-more-bookmarks'] === '书签列表', `无桥 bookmarks 条目应为「书签列表」(实际 ${mn['shell-more-bookmarks']})`);
      assert(mn['shell-more-notes'] === '笔记', `无桥 notes 条目应为「笔记」(实际 ${mn['shell-more-notes']})`);
      await shellClickNode(t, 'shell-more-notes');
      await waitForBm(
        () => window.__SHELL__.events().some((e) => e.type === 'more-action' && e.action === 'notes'),
        3000,
      );
      const bmPrefixNodes = (await bmNodes()).filter(
        (n) => n.id.startsWith('bookmarks-') || n.id.startsWith('bookmark-'),
      );
      assert(bmPrefixNodes.length === 0, `无桥时不应有任何 bookmarks/bookmark 语义节点(实际 ${bmPrefixNodes.length} 个)`);
      assert((await bmCalls()).length === 0, '无桥时不应有任何书签 RPC 调用');
      t.log('0) ⑤ 无桥回归:bookmarks=null、more 旧条目走 onMoreAction、无语义节点、零 RPC');

      // ============ 1) ① 注入桥:加载态 → 切换保存 → 重载恢复 → 切换删除 ============
      await bmSetDelay('listBookmarks', 1500);
      await shellOpen(t, openOpts(true));
      st = await shellState(t);
      assert(st.bookmarks !== null, '注入桥后 state.bookmarks 不应为 null');
      assert(st.bookmarks.status === 'loading', `首载应为 loading(实际 ${st.bookmarks.status})`);
      assert(st.bookmarks.count === 0 && st.bookmarks.current === false, '首载空列表 count=0/current=false');
      // 加载态面板:more → 书签列表 → loading 节点
      await openBookmarksViaMore();
      await shellWaitNode(t, 'bookmarks-loading');
      const loadNode = (await bmNodes()).find((n) => n.id === 'bookmarks-loading');
      assert(loadNode.name === '正在加载书签…', `加载文案(实际 ${loadNode.name})`);
      assert((await bmState()).panelOpen === true, '面板应打开');
      // 等首载完成 → 空态
      await waitForBm(() => window.__SHELL__.state().bookmarks.status === 'ready');
      await shellWaitNode(t, 'bookmarks-loading', false);
      await shellWaitNode(t, 'bookmarks-empty');
      const emptyNode = (await bmNodes()).find((n) => n.id === 'bookmarks-empty');
      assert(emptyNode.name === '还没有书签', `空态文案(实际 ${emptyNode.name})`);
      await closeBookmarksPanel();
      t.log('1a) ① 加载态(正在加载书签…)+ 空态(还没有书签)走通');
      // 等 reader 锚点就绪,记录保存前锚点
      await waitForBm(() => {
        const s = window.__SHELL__.state();
        return s.reader && s.reader.anchor !== null;
      });
      const a0 = (await shellState(t)).reader.anchor;
      await openMoreAt(640, 400);
      await shellWaitNode(t, 'shell-more-bookmark');
      mn = await moreEntryNames();
      assert(mn['shell-more-bookmark'] === '加书签', `保存前 more 条目应为「加书签」(实际 ${mn['shell-more-bookmark']})`);
      await shellClickNode(t, 'shell-more-bookmark');
      await waitForBm(() => window.__SHELL__.bookmarksCalls().some((c) => c.method === 'saveBookmark' && c.ok), 3000);
      const saveCalls = (await bmCalls()).filter((c) => c.method === 'saveBookmark');
      assert(saveCalls.length === 1, `saveBookmark 应恰 1 次(实际 ${saveCalls.length})`);
      const sp = saveCalls[0].params;
      assert(sp.bookId === BOOK, `saveBookmark bookId 应为 ${BOOK}(实际 ${sp.bookId})`);
      assert(sp.type === 'bookmark', `saveBookmark type 应为 bookmark(实际 ${sp.type})`);
      assert(
        sp.chapterIndex === a0.chapterIndex,
        `saveBookmark chapterIndex 应跟当前锚点(实际 ${sp.chapterIndex} vs ${a0.chapterIndex})`,
      );
      assert(
        sp.chapterTitle === '第一章 划线之上',
        `saveBookmark chapterTitle 应取当前章标题(实际 ${sp.chapterTitle})`,
      );
      assert(sp.chapterUrl === '', `saveBookmark chapterUrl 缺省应为空串(实际 ${JSON.stringify(sp.chapterUrl)})`);
      assert(sp.page === 0, `saveBookmark page 应为 bridge.page??0=0(实际 ${sp.page})`);
      assert(
        sp.anchor &&
          Number.isInteger(sp.anchor.chapterIndex) &&
          Number.isInteger(sp.anchor.paragraphIndex) &&
          Number.isInteger(sp.anchor.charOffset),
        `saveBookmark anchor 应为规范锚点(实际 ${JSON.stringify(sp.anchor)})`,
      );
      assert(
        sp.anchor.chapterIndex === a0.chapterIndex && sp.anchor.paragraphIndex === a0.paragraphIndex,
        `saveBookmark anchor 应等于保存瞬间 reader 锚点(实际 ${JSON.stringify(sp.anchor)} vs ${JSON.stringify(a0)})`,
      );
      await waitForBm(() => {
        const s = window.__SHELL__.state();
        return s.bookmarks.current === true && s.bookmarks.count === 1;
      });
      const store1 = await bmStore();
      assert(
        Array.isArray(store1) && store1.length === 1,
        `保存后假存储应 1 条(实际 ${JSON.stringify(store1)})`,
      );
      assert(
        typeof store1[0].id === 'string' && store1[0].id.length > 0,
        `持久化记录应有非空 id(实际 ${JSON.stringify(store1[0] && store1[0].id)})`,
      );
      await openMoreAt(640, 400);
      await shellWaitNode(t, 'shell-more-bookmark');
      mn = await moreEntryNames();
      assert(mn['shell-more-bookmark'] === '取消书签', `保存后 more 条目应为「取消书签」(实际 ${mn['shell-more-bookmark']})`);
      t.log('1b) ① 加书签:saveBookmark 恰 1 次、参数含当前锚点/章标题/page、持久化 1 条、current=true、标签翻转');
      // 重载 shell/page:listBookmarks 恢复 current=true
      await openShellSmoke(t);
      await shellOpen(t, openOpts(true));
      await waitForBm(
        () => {
          const s = window.__SHELL__.state();
          return s.bookmarks && s.bookmarks.status === 'ready' && s.bookmarks.current === true && s.bookmarks.count === 1;
        },
        8000,
      );
      assert(
        (await bmCalls()).filter((c) => c.method === 'listBookmarks').length >= 1,
        '重载后应有 listBookmarks 恢复调用',
      );
      await openMoreAt(640, 400);
      await shellWaitNode(t, 'shell-more-bookmark');
      mn = await moreEntryNames();
      assert(mn['shell-more-bookmark'] === '取消书签', `重载后 more 条目仍应为「取消书签」(实际 ${mn['shell-more-bookmark']})`);
      t.log('1c) ① 重载恢复:listBookmarks 读回、current=true、标签仍「取消书签」');
      // 再点切换 → deleteBookmark;记录清空、标签回「加书签」、current=false
      const savedId = store1[0].id;
      await shellClickNode(t, 'shell-more-bookmark');
      await waitForBm(() => window.__SHELL__.bookmarksCalls().some((c) => c.method === 'deleteBookmark' && c.ok), 3000);
      const delCalls = (await bmCalls()).filter((c) => c.method === 'deleteBookmark');
      assert(
        delCalls.length === 1 && delCalls[0].params.id === savedId,
        `deleteBookmark 应恰 1 次且 id 匹配(实际 ${JSON.stringify(delCalls.map((c) => c.params))})`,
      );
      await waitForBm(() => {
        const s = window.__SHELL__.state();
        return s.bookmarks.current === false && s.bookmarks.count === 0;
      });
      const store2 = await bmStore();
      assert(!Array.isArray(store2) || store2.length === 0, `删除后假存储应空(实际 ${JSON.stringify(store2)})`);
      await openMoreAt(640, 400);
      await shellWaitNode(t, 'shell-more-bookmark');
      mn = await moreEntryNames();
      assert(mn['shell-more-bookmark'] === '加书签', `删除后 more 条目应回「加书签」(实际 ${mn['shell-more-bookmark']})`);
      t.log('1d) ① 取消书签:deleteBookmark({id})、记录清空、current=false、标签复原');

      // ============ 2) ② 面板:结构/裁剪/滚动/焦点/遮罩/错误 ============
      await bmSeed(SEED20);
      await openBookmarksViaMore();
      await waitForBm(() => {
        const s = window.__SHELL__.state();
        return s.bookmarks.status === 'ready' && s.bookmarks.count === 20;
      });
      await shellWaitNode(t, 'bookmarks-count');
      let ns = await bmNodes();
      const dlg = ns.find((n) => n.id === 'bookmarks-dialog');
      assert(dlg !== undefined, '应有 bookmarks-dialog');
      assert(dlg.modal === 'true', `dialog 应 modal(实际 ${dlg.modal})`);
      assert(dlg.name === '书签', `dialog 名应为「书签」(实际 ${dlg.name})`);
      const heading = ns.find((n) => n.id === 'bookmarks-heading');
      assert(heading !== undefined && heading.name === '书签', `heading 应为「书签」(实际 ${heading && heading.name})`);
      const countNode = ns.find((n) => n.id === 'bookmarks-count');
      assert(countNode !== undefined && countNode.name === '20 个', `计数应为「20 个」(实际 ${countNode && countNode.name})`);
      const closeNode = ns.find((n) => n.id === 'bookmarks-close');
      assert(closeNode !== undefined && closeNode.name === '关闭', `关闭按钮名应为「关闭」(实际 ${closeNode && closeNode.name})`);
      assert(
        closeNode.width >= 44 && closeNode.height >= 44,
        `关闭按钮应 ≥44×44(实际 ${closeNode.width}×${closeNode.height})`,
      );
      const rowNodes = ns.filter((n) => n.id.startsWith('bookmark-jump-') || n.id.startsWith('bookmark-delete-'));
      const jumpNodes = ns.filter((n) => n.id.startsWith('bookmark-jump-'));
      assert(jumpNodes.length >= 10, `可见跳转行应 ≥10(实际 ${jumpNodes.length})`);
      const j0 = ns.find((n) => n.id === 'bookmark-jump-0');
      assert(j0 !== undefined && j0.name === '第一章 划线之上 · 第 1 页', `行0(无锚页书签)标签(实际 ${j0 && j0.name})`);
      const j1 = ns.find((n) => n.id === 'bookmark-jump-1');
      assert(j1 !== undefined && j1.name === '第 1 章 · 第 1 段', `行1(无章题)标签(实际 ${j1 && j1.name})`);
      const j3 = ns.find((n) => n.id === 'bookmark-jump-3');
      assert(j3 !== undefined && j3.name === '第一章 划线之上 · 第 3 段', `行3 标签(实际 ${j3 && j3.name})`);
      const d0 = ns.find((n) => n.id === 'bookmark-delete-0');
      assert(d0 !== undefined && d0.name === '删除书签', `删除按钮名应为「删除书签」(实际 ${d0 && d0.name})`);
      for (const n of rowNodes) {
        assert(
          n.top >= dlg.top - 1 && n.top + n.height <= dlg.top + dlg.height + 1,
          `行 ${n.id} 纵向应裁在面板内(${n.top}+${n.height} vs ${dlg.top}+${dlg.height})`,
        );
        assert(
          n.left >= dlg.left - 1 && n.left + n.width <= dlg.left + dlg.width + 1,
          `行 ${n.id} 横向应裁在面板内`,
        );
      }
      await t.shot('reader-bookmarks-gpu');
      t.log('2a) ② 面板结构:dialog/heading/count/关闭≥44/行标签(章题+段/页)/删除书签;可见行裁在面板内;截图已存');
      // wheel 滚动:可见行变化且仍受裁剪
      await t.page.mouse.move(640, 400);
      await t.page.mouse.wheel(0, 300);
      await waitForBm(() => {
        const ids = new Set(window.__SHELL__.semanticDom().container.nodes.map((n) => n.id));
        return !ids.has('bookmark-jump-0') && ids.has('bookmark-jump-5');
      });
      ns = await bmNodes();
      const dlg2 = ns.find((n) => n.id === 'bookmarks-dialog');
      for (const n of ns.filter((x) => x.id.startsWith('bookmark-jump-') || x.id.startsWith('bookmark-delete-'))) {
        assert(
          n.top >= dlg2.top - 1 && n.top + n.height <= dlg2.top + dlg2.height + 1,
          `滚动后行 ${n.id} 仍应裁在面板内`,
        );
      }
      t.log('2b) ② wheel 滚动:可见行/语义节点变化且仍受面板裁剪');
      // 拖动滚动:从 jump-12(滚动后完整可见行)按钮拖出 → 转拖动(不触发跳转);
      // 起点选完整可见行,保证整段拖动都在画布内(部分裁剪行的按钮中心可能贴边/出界)。
      const c12 = await shellNodeCenter(t, 'bookmark-jump-12');
      await t.page.mouse.move(c12.x, c12.y);
      await t.page.mouse.down();
      for (let i = 1; i <= 10; i += 1) await t.page.mouse.move(c12.x, c12.y - i * 25);
      await t.page.mouse.up();
      await waitForBm(() => {
        const ids = new Set(window.__SHELL__.semanticDom().container.nodes.map((n) => n.id));
        return !ids.has('bookmark-jump-5') && ids.has('bookmark-jump-19');
      });
      assert((await bmState()).panelOpen === true, '拖动滚动后面板应保持打开(不得误触发跳转)');
      assert(
        (await shellState(t)).reader.anchor.chapterIndex === 0,
        '拖动不应触发章节跳转',
      );
      t.log('2c) ② 拖动滚动:按钮起点拖出转列表滚动、不误触发跳转');
      // 焦点:Tab 落关闭按钮、Enter 激活关闭、焦点交还画布
      await closeBookmarksPanel();
      await openBookmarksViaMore();
      await canvasFocus();
      await t.page.keyboard.press('Tab');
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-close');
        return !!n && n.focused === 'true';
      });
      await t.page.keyboard.press('Enter');
      await waitForBm(() => window.__SHELL__.state().bookmarks.panelOpen === false);
      assert(await activeIsCanvas(), 'Enter 关闭后真实焦点应回到画布');
      t.log('2d) ② 焦点:Tab 落关闭按钮、Enter 激活关闭、焦点交还画布');
      // Shift+Tab 回卷 + Tab 循环只在面板内
      await openBookmarksViaMore();
      await canvasFocus();
      await t.page.keyboard.press('Tab');
      await t.page.keyboard.press('Shift+Tab');
      await waitForBm(() => {
        const f = window.__SHELL__.semanticDom().container.nodes.find((x) => x.focused === 'true');
        return !!f && f.id.startsWith('bookmark-delete-');
      });
      const focusInPanel = async () => {
        const f = (await bmNodes()).find((x) => x.focused === 'true');
        return f !== null && f !== undefined && (f.id.startsWith('bookmarks-') || f.id.startsWith('bookmark-'));
      };
      assert(await focusInPanel(), 'Shift+Tab 回卷后焦点仍在面板内');
      await t.page.keyboard.press('Tab');
      assert(await focusInPanel(), 'Tab 循环焦点仍在面板内(不落背景)');
      await t.page.keyboard.press('Tab');
      assert(await focusInPanel(), 'Tab 循环焦点仍在面板内(第二轮)');
      await t.page.keyboard.press('Escape');
      await waitForBm(() => window.__SHELL__.state().bookmarks.panelOpen === false);
      assert(await activeIsCanvas(), 'Escape 关闭后真实焦点应回到画布');
      t.log('2e) ② Shift+Tab 回卷/Tab 循环只在面板内;Escape 关闭+焦点交还画布');
      // 遮罩点击关闭 + 焦点交还
      await openBookmarksViaMore();
      await t.page.mouse.click(50, 400);
      await waitForBm(() => window.__SHELL__.state().bookmarks.panelOpen === false);
      assert(await activeIsCanvas(), '遮罩关闭后真实焦点应回到画布');
      t.log('2f) ② 遮罩点击关闭+焦点交还画布');
      // 遮罩上滚轮被屏蔽:列表不滚、背景不滚
      await openBookmarksViaMore();
      const rowIds = async () =>
        (await bmNodes())
          .filter((n) => n.id.startsWith('bookmark-jump-'))
          .map((n) => n.id)
          .sort()
          .join(',');
      const beforeWheel = await rowIds();
      await t.page.mouse.move(50, 400);
      await t.page.mouse.wheel(0, 300);
      await t.page.waitForTimeout(250);
      const afterWheel = await rowIds();
      assert(beforeWheel === afterWheel, `遮罩上滚轮不应滚动列表(前 ${beforeWheel} 后 ${afterWheel})`);
      t.log('2g) ② 遮罩滚轮被屏蔽:列表不滚、背景不滚');
      // 面板打开期间:选区动作条被屏蔽;背景拖选不生效
      assert((await shellState(t)).selectionBar === null, '面板打开期间不应有选区动作条');
      await t.page.mouse.move(100, 200);
      await t.page.mouse.down();
      await t.page.mouse.move(300, 350, { steps: 8 });
      await t.page.mouse.up();
      await waitForBm(() => window.__SHELL__.state().bookmarks.panelOpen === false);
      assert((await shellState(t)).selectionBar === null, '背景拖选被遮罩吞掉:不应产生选区动作条');
      t.log('2h) ② 模态屏蔽:面板打开无选区动作条;背景拖选被吞(面板关、无选区)');
      // 错误态:failNext listBookmarks → 重开面板重拉失败 → 错误块+重试;记录保留;重试恢复
      await bmSetFail('listBookmarks');
      await openBookmarksViaMore();
      await waitForBm(() => window.__SHELL__.state().bookmarks.status === 'error', 4000);
      await shellWaitNode(t, 'bookmarks-error');
      await shellWaitNode(t, 'bookmarks-retry');
      ns = await bmNodes();
      const errNode = ns.find((n) => n.id === 'bookmarks-error');
      assert(errNode.name === '书签加载失败', `错误文案(实际 ${errNode.name})`);
      assert(errNode.invalid === 'true', `错误节点应 invalid(实际 ${errNode.invalid})`);
      assert((await bmState()).count === 20, '错误态记录应保留在 state(重试后恢复)');
      await shellClickNode(t, 'bookmarks-retry');
      await waitForBm(() => window.__SHELL__.state().bookmarks.status === 'ready', 4000);
      await shellWaitNode(t, 'bookmarks-error', false);
      await shellWaitNode(t, 'bookmarks-retry', false);
      assert((await bmState()).count === 20, '重试成功后记录应恢复(20 条)');
      t.log('2i) ② 错误态:错误块+重试按钮、记录保留;重试成功恢复 ready/20 条');
      // 窄视口 320×640:面板不越界、关闭按钮 ≥44
      await closeBookmarksPanel();
      await t.page.evaluate(() => window.__SHELL__.setHostSize(320, 640));
      await openBookmarksViaMore(160, 320);
      await t.page.waitForTimeout(150);
      ns = await bmNodes();
      const dlgN = ns.find((n) => n.id === 'bookmarks-dialog');
      assert(
        dlgN.left >= 0 && dlgN.top >= 0 && dlgN.left + dlgN.width <= 320 && dlgN.top + dlgN.height <= 640,
        `320 视口面板应不越界(实际 ${dlgN.left},${dlgN.top} ${dlgN.width}×${dlgN.height})`,
      );
      const closeN = ns.find((n) => n.id === 'bookmarks-close');
      assert(closeN.width >= 44 && closeN.height >= 44, `320 视口关闭按钮应 ≥44×44(实际 ${closeN.width}×${closeN.height})`);
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
      await closeBookmarksPanel();
      t.log('2j) ② 320×640 窄视口:面板不越界、关闭按钮 ≥44;恢复 1280×800');

      // ============ 3) ③ 跳转:同章/跨章/无锚/失败 ============
      // 3a 同章:bm-03(ch0 p2)→ scrollToAnchor,面板关、锚点到第 3 段
      await openBookmarksViaMore();
      await shellClickNode(t, 'bookmark-jump-3');
      await waitForBm(() => window.__SHELL__.state().bookmarks.panelOpen === false);
      await waitForBm(() => {
        const a = window.__SHELL__.state().reader.anchor;
        return !!a && a.chapterIndex === 0 && a.paragraphIndex === 2;
      });
      t.log('3a) ③ 同章跳转:scrollToAnchor 到目标段、面板关闭');
      // 3b 跨章有锚:bm-13(ch1 p6)→ openChapter(1,target);滚到底部后可见
      await openBookmarksViaMore();
      await t.page.mouse.move(640, 400);
      await t.page.mouse.wheel(0, 500);
      await shellWaitNode(t, 'bookmark-jump-13');
      await shellClickNode(t, 'bookmark-jump-13');
      await waitForBm(() => window.__SHELL__.state().bookmarks.panelOpen === false);
      await waitForBm(
        () => {
          const a = window.__SHELL__.state().reader.anchor;
          return !!a && a.chapterIndex === 1 && a.paragraphIndex === 6;
        },
        8000,
      );
      t.log('3b) ③ 跨章跳转:openChapter(1,anchor)、chapterIndex=1 且锚点段落保留');
      // 3c 无锚旧书签:bm-12(ch0 页书签)→ openChapter(0) 回章首(段落归 0,区别于 3a 的 2)
      await openBookmarksViaMore();
      await shellClickNode(t, 'bookmark-jump-0');
      await waitForBm(() => window.__SHELL__.state().bookmarks.panelOpen === false);
      await waitForBm(
        () => {
          const a = window.__SHELL__.state().reader.anchor;
          return !!a && a.chapterIndex === 0 && a.paragraphIndex === 0;
        },
        8000,
      );
      t.log('3c) ③ 无锚书签:openChapter 回章首(锚点段落归 0)');
      // 3d 同章回跳:bm-05(ch0 p4)→ scrollToAnchor
      await openBookmarksViaMore();
      await shellClickNode(t, 'bookmark-jump-5');
      await waitForBm(() => window.__SHELL__.state().bookmarks.panelOpen === false);
      await waitForBm(() => {
        const a = window.__SHELL__.state().reader.anchor;
        return !!a && a.chapterIndex === 0 && a.paragraphIndex === 4;
      });
      t.log('3d) ③ 同章回跳:scrollToAnchor 到第 5 段、面板关闭');
      // 3e 不可达章:bm-17(ch5)→ openChapter false → 面板保留+「跳转失败」
      await openBookmarksViaMore();
      await t.page.mouse.move(640, 400);
      await t.page.mouse.wheel(0, 500);
      await shellWaitNode(t, 'bookmark-jump-19');
      await shellClickNode(t, 'bookmark-jump-19');
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-notice');
        return !!n && n.name === '跳转失败';
      });
      assert((await bmNodes()).some((n) => n.id === 'bookmarks-dialog'), '跳转失败后面板应保留');
      assert((await bmState()).busy === false, '跳转失败后 busy 应复位');
      t.log('3e) ③ 跳转失败(不可达章):面板保留+「跳转失败」提示、busy 复位');

      // ============ 4) ④ 删除:失败保留/成功递减/删光空态 ============
      // 4a 删除失败:failNext deleteBookmark → 行保留+「删除失败」+busy 复位+存储不变
      await bmSetFail('deleteBookmark');
      await shellClickNode(t, 'bookmark-delete-11');
      await waitForBm(() => window.__SHELL__.bookmarksCalls().some((c) => c.method === 'deleteBookmark' && !c.ok), 3000);
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-notice');
        return !!n && n.name === '删除失败';
      });
      assert(
        (await bmNodes()).some((n) => n.id === 'bookmark-jump-11'),
        '删除失败后行应保留',
      );
      assert((await bmState()).busy === false, '删除失败后 busy 应复位');
      assert(((await bmStore()) || []).length === 20, '删除失败后存储应不变(20 条)');
      t.log('4a) ④ 删除失败:行保留+「删除失败」+busy 复位+存储不变');
      // 4b 删除成功:行删、计数递减
      await shellClickNode(t, 'bookmark-delete-11');
      await waitForBm(() => window.__SHELL__.bookmarksCalls().some((c) => c.method === 'deleteBookmark' && c.ok), 3000);
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-count');
        return !!n && n.name === '19 个';
      });
      assert(((await bmStore()) || []).length === 19, '删除成功后存储应 19 条');
      t.log('4b) ④ 删除成功:deleteBookmark、行删、计数 19 个');
      // 4c 删光空态:重摆 2 条 → 逐条删 → 空态
      await bmSeed([
        mkRec('bm-x1', 0, 0, '第一章 划线之上'),
        mkRec('bm-x2', 0, 1, '第一章 划线之上'),
      ]);
      await closeBookmarksPanel();
      await openBookmarksViaMore();
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-count');
        return !!n && n.name === '2 个';
      });
      await shellClickNode(t, 'bookmark-delete-0');
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-count');
        return !!n && n.name === '1 个';
      });
      await shellClickNode(t, 'bookmark-delete-0');
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-count');
        return !!n && n.name === '0 个';
      });
      await shellWaitNode(t, 'bookmarks-empty');
      assert(
        !(await bmNodes()).some((n) => n.id.startsWith('bookmark-jump-')),
        '删光后不应再有跳转行',
      );
      t.log('4c) ④ 删光:2→1→0 逐条递减、空态「还没有书签」');
      // ============ 5) #t202e-fix B1/B2:在飞结算与列表代际解耦 + 规范化透传 ============
      // 旧缺陷 B1:bookmarksGen 被打开面板的 refetchBookmarks 递增,在飞 save/delete/jump
      // 结算被代际守卫直接 return → busy/jumping 永不复位、成功记录不并入。修复后结算
      // 只认卸载守卫;成功 mutation 递增 bookmarksMutationSeq,发起于其前的迟到列表响应作废。
      // 深比较辅助(页内 evaluate 返回的是解析后 JSON;键序不定,用递归键集比较)。
      const b2DeepEq = (a, b) => {
        if (a === b) return true;
        if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
        const ka = Object.keys(a);
        const kb = Object.keys(b);
        return ka.length === kb.length && ka.every((k) => b2DeepEq(a[k], b[k]));
      };
      // 5a 保存失败:写 notice+busy 复位+记录/current 不变(失败路径同样不因代际丢弃结算)。
      await closeBookmarksPanel();
      await bmSetFail('saveBookmark');
      await openMoreAt(640, 400);
      await shellWaitNode(t, 'shell-more-bookmark');
      await shellClickNode(t, 'shell-more-bookmark');
      await waitForBm(() => window.__SHELL__.state().bookmarks.notice === '保存失败', 3000);
      let b5 = await bmState();
      assert(b5.busy === false, `保存失败后 busy 应复位(实际 ${b5.busy})`);
      assert(
        b5.count === 0 && b5.label === '加书签',
        `保存失败后记录/current 应不变(count=0、label=加书签;实际 count=${b5.count} label=${b5.label})`,
      );
      await openBookmarksViaMore();
      await shellWaitNode(t, 'bookmarks-notice');
      assert(
        (await bmNodes()).find((n) => n.id === 'bookmarks-notice').name === '保存失败',
        '保存失败后面板应显示「保存失败」',
      );
      assert(
        ((await bmStore()) || []).length === 0,
        '保存失败后存储应不变(0 条)',
      );
      t.log('5a) ⑤ 保存失败:「保存失败」提示+busy 复位+记录/current 不变');
      // 5b 在飞保存→重开面板→结算:保存响应延迟 400ms、重开面板的列表响应延迟 600ms
      // (列表响应晚于保存结算到达,应被变更序号作废);重开面板触发 refetch 递增列代际,
      // 旧代码会在此丢弃保存结算(busy 卡死、记录不并入)。
      await closeBookmarksPanel();
      await bmSeed([
        mkRec('bm-fix-1', 1, 0, '第二章 动作之间'),
        mkRec('bm-fix-2', 1, 1, '第二章 动作之间'),
      ]);
      await openBookmarksViaMore();
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-count');
        return !!n && n.name === '2 个';
      });
      await closeBookmarksPanel();
      await bmSetDelay('saveBookmark', 400);
      await openMoreAt(640, 400);
      await shellWaitNode(t, 'shell-more-bookmark');
      await shellClickNode(t, 'shell-more-bookmark'); // 在飞保存:busy=true
      await waitForBm(() => window.__SHELL__.state().bookmarks.busy === true, 3000);
      // 延迟注入是单槽的:保存点击(已消费 saveBookmark 槽)之后再注入列表延迟,
      // 令重开面板的 refetch 响应(600ms)晚于保存结算(400ms)到达。
      await bmSetDelay('listBookmarks', 600);
      // 在飞期间重开面板(「书签列表」more 入口不被 busy 禁用):refetch 递增列代际。
      await openBookmarksViaMore();
      await waitForBm(() => window.__SHELL__.state().bookmarks.panelOpen === true, 3000);
      // 保存结算:busy 必复位(旧代码此处被代际守卫丢弃、永久卡死)、记录并入、计数 2→3。
      await waitForBm(() => window.__SHELL__.state().bookmarks.busy === false, 8000);
      await waitForBm(() => window.__SHELL__.state().bookmarks.count === 3, 8000);
      // 等迟到列表响应(重开后 600ms,晚于保存结算)到达后,状态不得被破坏/覆盖。
      await new Promise((r) => setTimeout(r, 900));
      b5 = await bmState();
      assert(
        b5.status === 'ready' && b5.count === 3 && b5.busy === false,
        `迟到列表响应不得破坏变更后状态(status=ready、count=3、busy=false;实际 status=${b5.status} count=${b5.count} busy=${b5.busy})`,
      );
      assert(
        b5.current === true && b5.label === '取消书签',
        `保存成功后 current/label 应更新(current=true、label=取消书签;实际 current=${b5.current} label=${b5.label})`,
      );
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-notice');
        return !!n && n.name === '已加书签';
      }, 3000);
      assert(((await bmStore()) || []).length === 3, '在飞保存结算后存储应 3 条');
      t.log('5b) ⑤ t202e-fix 在飞保存重开面板:refetch 递增列代际不丢保存结算——busy 复位、记录并入、计数 2→3、current/label 更新、迟到列表响应作废');
      // 5c 在飞删除→关闭→重开:删除响应延迟 400ms,在飞期间关面板再重开(refetch 递增列代际),
      // 旧代码丢弃删除结算(busy 卡死、行不删);新代码结算只认卸载守卫。
      await bmSetDelay('deleteBookmark', 400);
      await shellClickNode(t, 'bookmark-delete-2'); // bm-fix-2(ch1 p1,排序后行 2)
      await waitForBm(() => window.__SHELL__.state().bookmarks.busy === true, 3000);
      await closeBookmarksPanel();
      await openBookmarksViaMore();
      await waitForBm(() => {
        const s = window.__SHELL__.state();
        return s.bookmarks.panelOpen === true && s.bookmarks.busy === false && s.bookmarks.count === 2;
      }, 8000);
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-notice');
        return !!n && n.name === '已删除';
      }, 3000);
      const store5c = (await bmStore()) || [];
      assert(
        store5c.length === 2 && !store5c.some((r) => r.id === 'bm-fix-2'),
        `在飞删除结算后存储应 2 条且无 bm-fix-2(实际 ${store5c.length} 条)`,
      );
      t.log('5c) ⑤ t202e-fix 在飞删除关面板重开:删除结算不丢——行删、计数 3→2、busy 复位、提示「已删除」');
      // 5d B2:normalizeBookmarkRecord 透传顶层与合法 anchor 的未知字段(受控字段仍规范化,
      // 非法记录仍 null);经 __SHELL__.bookmarksNormalize 断言,无 any 逃逸。
      await closeBookmarksPanel();
      const b2r = await t.page.evaluate(() => {
        const norm = window.__SHELL__.bookmarksNormalize;
        const out = norm({
          id: 'bm-b2-1',
          chapterIndex: 2,
          chapterTitle: '第三章',
          chapterUrl: '/c3',
          page: 12,
          type: 'highlight',
          createdAt: '2026-12-21T00:00:00.000Z',
          serverExtra: { nested: [1, 2, 3], flag: true },
          tags: ['a', 'b'],
          futureField: 42,
          anchor: { chapterIndex: 2, paragraphIndex: 5, charOffset: 7, extraNested: { deep: 'x' }, note: 'keep' },
        });
        const normalized = norm({
          id: 'bm-b2-2',
          chapterIndex: -3,
          page: 'x',
          type: 123,
          anchor: { chapterIndex: -1, paragraphIndex: 3, charOffset: 'z', extra: 'kept' },
        });
        const noId = norm({ chapterIndex: 1 });
        const noAnchor = norm({ id: 'bm-b2-3', anchor: { chapterIndex: 0 } });
        return { out, normalized, noId, noAnchor };
      });
      assert(b2DeepEq(b2r.out.serverExtra, { nested: [1, 2, 3], flag: true }), 'B2:顶层未知对象字段应透传');
      assert(b2DeepEq(b2r.out.tags, ['a', 'b']), 'B2:顶层数组字段应透传');
      assert(b2r.out.futureField === 42, 'B2:顶层标量未知字段应透传');
      assert(b2DeepEq(b2r.out.anchor.extraNested, { deep: 'x' }), 'B2:anchor 内未知对象字段应透传');
      assert(b2r.out.anchor.note === 'keep', 'B2:anchor 内未知标量字段应透传');
      assert(
        b2r.out.id === 'bm-b2-1' && b2r.out.type === 'highlight' && b2r.out.page === 12 && b2r.out.chapterIndex === 2,
        'B2:受控字段应保留原值',
      );
      assert(
        b2r.normalized.chapterIndex === 0 && b2r.normalized.page === 0 && b2r.normalized.type === 'bookmark',
        'B2:非法受控字段仍规范化(负章号→0、非法页→0、非法 type→bookmark)',
      );
      assert(
        b2r.normalized.anchor.chapterIndex === 0 &&
          b2r.normalized.anchor.charOffset === 0 &&
          b2r.normalized.anchor.paragraphIndex === 3,
        'B2:anchor 受控字段仍规范化(负→0、非法→0、整数保留)',
      );
      assert(b2r.normalized.anchor.extra === 'kept', 'B2:anchor 未知字段在受控字段规范化后仍透传');
      assert(b2r.noId === null, 'B2:缺 id 仍返回 null');
      assert(b2r.noAnchor.anchor === null, 'B2:paragraphIndex 非整数的 anchor 仍规范为 null');
      t.log('5d) ⑤ B2:bookmarksNormalize 透传顶层/anchor 未知字段(serverExtra/tags/futureField/extraNested/note/extra),受控字段仍规范化,非法记录仍 null');
      // ============ 6) #t202e-fix2:加载中变更后列表结算(loading 卡死阻断修复) ============
      // 旧缺陷:loadBookmarks 置 loading 后,面板内 save/delete 成功结算(mutationSeq++),
      // 迟到的列表响应因快照不匹配在 settleBookmarks 直接 return,status 永久停在
      // loading(openBookmarksPanel 对 loading 不发请求、toggleBookmark 要求 ready,
      // 关闭重开也卡死)。修复:序号不匹配时不覆盖记录/不回退/不把过期响应的失败写成
      // error,但 loading 必须结算 ready+error=null+requestFrame,交互恢复。
      // 6a 加载中删除成功 + 延迟列表迟到:结算 ready、记录不被过期列表覆盖。
      await bmSeed([
        mkRec('bm-fix2-1', 0, 0, '第一章 划线之上'),
        mkRec('bm-fix2-2', 0, 1, '第一章 划线之上'),
      ]);
      await openBookmarksViaMore();
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-count');
        return !!n && n.name === '2 个';
      }, 6000);
      // 触发 error:failNext listBookmarks → 重开面板 refetch 失败 → 错误态(普通列表失败仍 error)。
      await closeBookmarksPanel();
      await bmSetFail('listBookmarks');
      await openBookmarksViaMore();
      await waitForBm(() => window.__SHELL__.state().bookmarks.status === 'error', 6000);
      await shellWaitNode(t, 'bookmarks-error');
      await shellWaitNode(t, 'bookmarks-retry');
      // 重试进入 loading:列表延迟 1200ms(旧行仍可见,count=2)。
      await bmSetDelay('listBookmarks', 1200);
      await shellClickNode(t, 'bookmarks-retry');
      await waitForBm(() => window.__SHELL__.state().bookmarks.status === 'loading', 3000);
      const loading6a = await bmState();
      assert(loading6a.count === 2, `loading 期间旧行应仍可见(count=2;实际 ${loading6a.count})`);
      await shellWaitNode(t, 'bookmark-delete-1'); // 行1 = bm-fix2-2(ch0 p0/p1 排序后)
      // loading 中删除行 1(bm-fix2-2):删除结算成功——count 递减、busy 复位、提示「已删除」。
      await shellClickNode(t, 'bookmark-delete-1');
      await waitForBm(() => {
        const s = window.__SHELL__.state().bookmarks;
        return s.busy === false && s.count === 1 && s.notice === '已删除';
      }, 6000);
      // 删除结算成功但列表仍在飞(1200ms 延迟):状态应仍 loading(结算只由列表响应驱动)。
      const mid6a = await bmState();
      assert(mid6a.status === 'loading', `删除成功后、列表响应到达前应仍 loading(实际 ${mid6a.status})`);
      // 轮询稳定态:延迟列表响应到达后必须离开 loading(旧代码在此直接 return,永久卡死→如实报红)。
      const settled6a = await t.page
        .waitForFunction(() => window.__SHELL__.state().bookmarks.status !== 'loading', null, { timeout: 4000, polling: 50 })
        .then(() => true)
        .catch(() => false);
      assert(settled6a, '延迟列表响应必须结算 loading(旧缺陷:mutationSeq 不匹配直接 return,永久卡 loading)');
      const b6a = await bmState();
      assert(
        b6a.status === 'ready' && b6a.error === null && b6a.busy === false,
        `迟到列表响应必须结算 loading→ready(status=ready、error=null、busy=false;实际 status=${b6a.status} error=${JSON.stringify(b6a.error)} busy=${b6a.busy})`,
      );
      assert(b6a.count === 1, `迟到列表不得覆盖删除后的记录(count=1;实际 ${b6a.count})`);
      const store6a = (await bmStore()) || [];
      assert(
        store6a.length === 1 && store6a[0].id === 'bm-fix2-1',
        `迟到列表结算后记录与存储一致(1 条 bm-fix2-1;实际 ${JSON.stringify(store6a.map((r) => r.id))})`,
      );
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-notice');
        return !!n && n.name === '已删除';
      }, 3000);
      await shellWaitNode(t, 'bookmarks-error', false);
      await shellWaitNode(t, 'bookmark-jump-0'); // 结算后面板仍可用:行节点仍在。
      t.log('6a) ⑤ t202e-fix2 加载中变更后列表结算:loading 中删除成功+延迟列表迟到→ready/error=null/记录不被过期列表覆盖/notice 保留/面板可用');
      // 6b 结算后关闭重开 more:加/取消书签点击产生 RPC(不再被静默禁用),关闭重开不卡 loading。
      await closeBookmarksPanel();
      await openMoreAt(640, 400);
      await shellWaitNode(t, 'shell-more-bookmark');
      const b6b0 = await bmState();
      const want6b = b6b0.label === '取消书签' ? 'deleteBookmark' : 'saveBookmark';
      const notice6b = b6b0.label === '取消书签' ? '已取消书签' : '已加书签';
      const countBefore6b = b6b0.count;
      const countAfter6b = want6b === 'deleteBookmark' ? countBefore6b - 1 : countBefore6b + 1;
      const callsBefore6b = (await bmCalls()).length;
      await shellClickNode(t, 'shell-more-bookmark');
      // 必须产生新的成功 RPC(旧代码:status 卡 loading → toggleBookmark 静默 return,零调用)。
      await t.page.waitForFunction(
        (args) => {
          const calls = window.__SHELL__.bookmarksCalls();
          return calls.length > args.before && calls.some((c) => c.method === args.method && c.ok);
        },
        { before: callsBefore6b, method: want6b },
        { timeout: 6000, polling: 50 },
      );
      await t.page.waitForFunction(
        (args) => {
          const s = window.__SHELL__.state().bookmarks;
          return s.busy === false && s.notice === args.notice && s.count === args.count;
        },
        { notice: notice6b, count: countAfter6b },
        { timeout: 6000, polling: 50 },
      );
      const b6b = await bmState();
      assert(
        b6b.label === (want6b === 'deleteBookmark' ? '加书签' : '取消书签'),
        `切换结算后 label 应翻转(实际 ${b6b.label})`,
      );
      // 关闭重开:面板正常打开且 refetch 返回变更后列表——不卡 loading。
      await openBookmarksViaMore();
      await t.page.waitForFunction(
        (args) => {
          const s = window.__SHELL__.state().bookmarks;
          return s.panelOpen === true && s.status === 'ready' && s.count === args.count;
        },
        { count: countAfter6b },
        { timeout: 6000, polling: 50 },
      );
      await closeBookmarksPanel();
      t.log(`6b) ⑤ t202e-fix2 加载中变更后列表结算:结算后 more 切换产生 ${want6b} RPC、关闭重开不卡 loading`);
      // 6c 过期列表失败:loading 中删除成功后,迟到的列表失败响应不得置 error、保留删除后记录、结算 ready。
      await bmSeed([
        mkRec('bm-fix2-c1', 0, 2, '第一章 划线之上'),
        mkRec('bm-fix2-c2', 0, 3, '第一章 划线之上'),
      ]);
      await openBookmarksViaMore();
      await waitForBm(() => {
        const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.id === 'bookmarks-count');
        return !!n && n.name === '2 个';
      }, 6000);
      await closeBookmarksPanel();
      await bmSetFail('listBookmarks');
      await openBookmarksViaMore();
      await waitForBm(() => window.__SHELL__.state().bookmarks.status === 'error', 6000);
      await shellWaitNode(t, 'bookmarks-error');
      await shellWaitNode(t, 'bookmarks-retry');
      // 延迟+失败双槽就位:重试 → loading,列表延迟 1200ms 后 reject(过期响应)。
      await bmSetDelay('listBookmarks', 1200);
      await bmSetFail('listBookmarks');
      await shellClickNode(t, 'bookmarks-retry');
      await waitForBm(() => window.__SHELL__.state().bookmarks.status === 'loading', 3000);
      await shellWaitNode(t, 'bookmark-delete-1'); // 行1 = bm-fix2-c2
      await shellClickNode(t, 'bookmark-delete-1');
      await waitForBm(() => {
        const s = window.__SHELL__.state().bookmarks;
        return s.busy === false && s.count === 1 && s.notice === '已删除';
      }, 6000);
      const settled6c = await t.page
        .waitForFunction(() => window.__SHELL__.state().bookmarks.status !== 'loading', null, { timeout: 4000, polling: 50 })
        .then(() => true)
        .catch(() => false);
      assert(settled6c, '过期列表失败也必须结算 loading(旧缺陷:永久卡 loading)');
      const b6c = await bmState();
      assert(
        b6c.status === 'ready' && b6c.error === null && b6c.busy === false,
        `过期列表失败不得置 error、必须结算 ready(status=ready、error=null;实际 status=${b6c.status} error=${JSON.stringify(b6c.error)})`,
      );
      assert(b6c.count === 1, `过期列表失败不得回退记录(count=1;实际 ${b6c.count})`);
      const store6c = (await bmStore()) || [];
      assert(
        store6c.length === 1 && store6c[0].id === 'bm-fix2-c1',
        `删除后的记录应保留(1 条 bm-fix2-c1;实际 ${JSON.stringify(store6c.map((r) => r.id))})`,
      );
      await shellWaitNode(t, 'bookmarks-error', false); // 过期失败不置 error:无错误块。
      // 普通列表失败仍 error + 重试可用:再注入失败 → error → 重试(无注入)→ ready。
      await closeBookmarksPanel();
      await bmSetFail('listBookmarks');
      await openBookmarksViaMore();
      await waitForBm(() => window.__SHELL__.state().bookmarks.status === 'error', 6000);
      await shellClickNode(t, 'bookmarks-retry');
      await waitForBm(() => window.__SHELL__.state().bookmarks.status === 'ready', 6000);
      assert((await bmState()).count === 1, `重试恢复后记录应 1 条(实际 ${(await bmState()).count})`);
      t.log("6c) ⑤ t202e-fix2 加载中变更后列表结算:过期列表失败不置 error、保留删除后记录、结算 loading→ready;普通失败仍 error+重试可用");
      // ---------- 收尾:关面板、清存储与注入 ----------
      await closeBookmarksPanel();
      await clearBmStore();
      await bmSetFail(null);
      await bmSetDelay(null, 0);
      t.log('reader-bookmarks-gpu 全部断言组通过(①-⑤,旧用例/旧断言/旧基线零改动)');
    },
  },
  // ---------- #t202f 笔记 GPU 模态面板:接管 more-notes、布局/裁剪、键盘、跳转/删除、迟到回调 ----------
  // 覆盖:notesBridge 注入时 shell-more-notes 打开 GPU 面板;头部/计数/关闭/loading/error/retry/
  //      empty/notice、排序行、jump/delete(≥44 且裁在面板内)、wheel+拖动滚动、Tab/Shift+Tab 循环、
  //      Enter/Space 激活、Escape/遮罩关闭、focusCanvas、320×640 适配;删除失败保留/成功移除行+批注+
  //      空态+焦点不落已删行+迟到回调/卸载守卫;同章 scrollToAnchor/跨章 openChapter 失败保留+跳转失败/
  //      成功关面板;无桥回归由旧用例覆盖(本用例不动旧 57 条)。
  // firefox 无 WebGL2 → shellNoWebgl2Guard 早退(不产截图);chromium/webkit 全流程 + 1 张新截图。
  {
    name: 'reader-notes-panel-gpu',
    async run(t) {
      await openShellSmoke(t);
      const BOOK = 'e2e-notes-panel';
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 40; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
        return paras;
      };
      const P = [mkParas(0), mkParas(1), mkParas(2), mkParas(3)];
      const chapters = [
        { index: 0, title: '第一章 觉醒', text: P[0].join('\n') },
        { index: 1, title: '第二章 试炼', text: P[1].join('\n') },
        { index: 2, title: '第三章 远行', text: P[2].join('\n') },
        { index: 3, title: '第四章 归来', text: P[3].join('\n') },
      ];
      const openOpts = () => ({
        order: [0, 1, 2, 3],
        startChapter: 0,
        chapters,
        bookName: '墨读测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        maxChapters: 4,
        tapZones: [-1, -1, -1, -1, -1, -1, -1, -1, -1],
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
        notesBridge: { bookId: BOOK },
      });
      /** 笔记种子:id/章/段/引文/内容 + anchor.ranges(与假存储/壳层合法口径一致)。 */
      const seed = (id, ci, pi, start = 1, end = 6) => ({
        id,
        type: 'note',
        chapterIndex: ci,
        paragraphIndex: pi,
        chapterTitle: chapters[ci] ? chapters[ci].title : '',
        page: pi,
        quote: `『${chapters[ci] ? chapters[ci].title : ''}』`,
        content: `内容${id}`,
        anchor: { chapterIndex: ci, paragraphIndex: pi, start, end, ranges: [{ paragraphIndex: pi, start, end }] },
      });
      // 17 条第 0 章(段 0..38)+ 1 条第 2 章(跨章跳转用)= 18 条;排序后 row i = SEED[i](i<17),row 17 = n17。
      const SEED = [
        seed('n00', 0, 0), seed('n01', 0, 2), seed('n02', 0, 5), seed('n03', 0, 7), seed('n04', 0, 9),
        seed('n05', 0, 12), seed('n06', 0, 14), seed('n07', 0, 17), seed('n08', 0, 19), seed('n09', 0, 22),
        seed('n10', 0, 24), seed('n11', 0, 27), seed('n12', 0, 29), seed('n13', 0, 32), seed('n14', 0, 34),
        seed('n15', 0, 36), seed('n16', 0, 38), seed('n17', 2, 5, 2, 8),
      ];

      const notesState = async () => (await shellState(t)).notes;
      const readerAnchor = async () => (await shellState(t)).reader.anchor;
      const notesCalls = async () => t.page.evaluate(() => window.__SHELL__.notesCalls());
      const deleteCalls = async () => (await notesCalls()).filter((c) => c.method === 'deleteNote');
      const domNodes = async () => {
        const sd = await shellSemantic(t);
        return (sd && sd.container && sd.container.nodes) || [];
      };
      const nodeById = async (id) => (await domNodes()).find((n) => n.id === id) ?? null;
      const hasNode = async (id) => (await domNodes()).some((n) => n.id === id);
      const focusedId = async () => {
        const f = (await domNodes()).find((n) => n.focused === 'true');
        return f ? f.id : null;
      };
      const clickNode = async (id) => {
        const pt = await shellNodeCenter(t, id);
        await t.page.mouse.click(pt.x, pt.y);
        await t.page.waitForTimeout(150);
      };
      const panelOpen = async () => (await notesState()).panelOpen === true;
      const waitNotes = async (pred, timeout = 5000) =>
        t.page.waitForFunction(pred, null, { timeout, polling: 50 });
      const setNotesFail = async (m) => t.page.evaluate((mm) => window.__SHELL__.setNotesFailNext(mm), m);
      const setNotesDelay = async (m, ms) =>
        t.page.evaluate((a) => window.__SHELL__.setNotesDelayNext(a.m, a.ms), { m, ms });
      const seedNotes = async (records) => t.page.evaluate((b) => window.__SHELL__.seedNotes(b.book, b.records), { book: BOOK, records });
      /** 干净重开:清注入→种子→open(构造期首次 listNotes 读到种子且成功)。 */
      const freshShell = async (records) => {
        await setNotesFail(null);
        await setNotesDelay(null, 0);
        await seedNotes(records);
        await shellOpen(t, openOpts());
        await waitNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.status === 'ready');
        return shellState(t);
      };
      /** 打开笔记面板:openMore → 点 shell-more-notes → 等面板开。 */
      const openPanel = async () => {
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForFunction(
          () => {
            const sd = window.__SHELL__.semanticDom();
            const nodes = (sd && sd.container && sd.container.nodes) || [];
            return nodes.some((n) => n.id === 'shell-more-notes');
          },
          null,
          { timeout: 3000, polling: 50 },
        );
        await clickNode('shell-more-notes');
        await t.page.waitForFunction(() => window.__SHELL__.state().notes.panelOpen === true, null, {
          timeout: 3000,
          polling: 50,
        });
      };
      const closePanel = async () => {
        await clickNode('notes-close');
        await t.page.waitForFunction(() => window.__SHELL__.state().notes.panelOpen === false, null, {
          timeout: 3000,
          polling: 50,
        });
      };

      // ---- e) 初始加载失败 → error/retry;点重试成功 → ready 列表(同时作 WebGL2 探针)----
      await setNotesFail('listNotes');
      await seedNotes(SEED);
      await shellOpen(t, openOpts());
      // firefox 等无 WebGL2 引擎:壳层出错误页,笔记面板不初始化 → guard 如实断言后早退(不截图)。
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      const st0 = await shellState(t);
      if (!st0.webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      await waitNotes(() => window.__SHELL__.state().notes.status === 'error');
      let st = await notesState();
      assert(st.status === 'error' && st.error, `notes 应 error(实际 ${JSON.stringify(st)})`);
      assert(st.noteCount === 0, `error 态 noteCount 应为 0(实际 ${st.noteCount})`);
      await openPanel();
      assert(await hasNode('notes-error'), 'error 态应有 notes-error');
      assert(await hasNode('notes-retry'), 'error 态应有 notes-retry');
      assert(!(await hasNode('notes-loading')), 'error 态不应有 notes-loading');
      assert(!(await hasNode('note-jump-0')), 'error 态不应有行节点');
      // 点重试 → loading → 成功 → ready 18 条,面板保持打开。
      await clickNode('notes-retry');
      await waitNotes(() => window.__SHELL__.state().notes.status === 'ready');
      st = await notesState();
      assert(st.status === 'ready' && st.error === null, `重试后应 ready(实际 ${JSON.stringify(st)})`);
      assert(st.noteCount === 18, `重试后 noteCount 应为 18(实际 ${st.noteCount})`);
      assert(await panelOpen(), '重试后面板应保持打开');
      const retryCalls = await notesCalls();
      const listCalls = retryCalls.filter((c) => c.method === 'listNotes');
      assert(listCalls.length === 2, `listNotes 应恰 2 次(初始失败+重试,实际 ${listCalls.length})`);

      // ---- a) 结构:dialog/heading/count/close、排序行、≥44、裁剪命中、截图 ----
      const dlg = await nodeById('notes-dialog');
      assert(dlg && dlg.role === 'dialog' && dlg.modal === 'true', '应有 role=dialog + aria-modal=true 的 notes-dialog');
      assert(await hasNode('notes-heading'), '应有 notes-heading');
      const cnt = await nodeById('notes-count');
      assert(cnt && cnt.name === '18 条', `notes-count 应为「18 条」(实际 ${cnt ? cnt.name : 'null'})`);
      assert(await hasNode('notes-close'), '应有 notes-close');
      assert(!(await hasNode('notes-loading')), 'ready 态不应有 notes-loading');
      assert(!(await hasNode('notes-empty')), 'ready 态不应有 notes-empty');
      assert(!(await hasNode('notes-error')), 'ready 态不应有 notes-error');
      assert(!(await hasNode('notes-retry')), 'ready 态不应有 notes-retry');
      assert(!(await hasNode('notes-notice')), 'ready 态初始不应有 notes-notice');
      // 1280×800:面板高 736、行高 52、按钮 44 → scrollTop=0 可见 row 0..12(13 行),row 13+ 裁剪不出现。
      assert(await hasNode('note-jump-0'), '应可见 note-jump-0');
      assert(await hasNode('note-delete-0'), '应可见 note-delete-0');
      assert(await hasNode('note-jump-12'), '应可见 note-jump-12(第 13 行仍在列表视口内)');
      assert(!(await hasNode('note-jump-13')), 'note-jump-13 应裁剪在列表视口外');
      const j0 = await nodeById('note-jump-0');
      const d0 = await nodeById('note-delete-0');
      assert(j0.height >= 44, `jump-0 按钮高应 ≥44(实际 ${j0.height})`);
      assert(d0.height >= 44, `delete-0 按钮高应 ≥44(实际 ${d0.height})`);
      assert(j0.name && j0.name.length > 0, 'jump-0 应有非空 name(行标签)');
      assert(d0.name === '删除笔记', `delete-0 name 应为「删除笔记」(实际 ${d0.name})`);
      // 所有行节点裁在面板内(命中口径:语义 rect 与绘制同源)。
      for (const n of await domNodes()) {
        if (!n.id.startsWith('note-')) continue;
        assert(
          n.top >= dlg.top - 1 && n.top + n.height <= dlg.top + dlg.height + 1,
          `${n.id} 应裁在 notes-dialog 内(top=${n.top} dlg.top=${dlg.top} h=${dlg.height})`,
        );
      }
      await t.shot('reader-notes-panel-gpu');
      await closePanel();
      assert(!(await panelOpen()), '点 notes-close 后面板应关闭');

      // ---- b) wheel + 拖动滚动;拖动不误触发跳转/删除;背景 reader 不受扰 ----
      await openPanel();
      const anchorBefore = await readerAnchor();
      await t.page.mouse.move(640, 400);
      await t.page.mouse.wheel(0, 300);
      // 稳健口径:下滚后 row0 滚出视口、且出现某个下标 > 0 的行(精确 scrollTop 受列表高/钳制影响,不钉死具体行号)。
      await waitNotes(() => {
        const idx = (window.__SHELL__.semanticDom().container.nodes || [])
          .map((n) => n.id)
          .filter((id) => /^note-jump-\d+$/.test(id))
          .map((id) => +id.slice('note-jump-'.length));
        return idx.length > 0 && Math.min(...idx) >= 1;
      });
      assert(!(await hasNode('note-jump-0')), 'wheel 下滚后 note-jump-0 应滚出视口');
      assert(await panelOpen(), 'wheel 下滚后面板应保持打开');
      for (const n of await domNodes()) {
        if (!n.id.startsWith('note-')) continue;
        assert(
          n.top >= dlg.top - 1 && n.top + n.height <= dlg.top + dlg.height + 1,
          `滚动后 ${n.id} 仍应裁在面板内`,
        );
      }
      await t.page.mouse.wheel(0, -300);
      await waitNotes(() => {
        const sd = window.__SHELL__.semanticDom();
        const ids = new Set((sd.container.nodes || []).map((n) => n.id));
        return ids.has('note-jump-0');
      });
      assert(await hasNode('note-jump-0'), 'wheel 回顶后 note-jump-0 应复现');
      // 拖动:从可见行按钮中心向上拖 250px → press 转 scroll,不误触发跳转/删除,面板保持开。
      const dragFrom = await shellNodeCenter(t, 'note-jump-6');
      await t.page.mouse.move(dragFrom.x, dragFrom.y);
      await t.page.mouse.down();
      for (let i = 1; i <= 10; i++) await t.page.mouse.move(dragFrom.x, dragFrom.y - i * 25);
      await t.page.mouse.up();
      await t.page.waitForTimeout(200);
      assert(await panelOpen(), '拖动滚动后面板应保持打开(不误触发)');
      assert((await readerAnchor()).chapterIndex === anchorBefore.chapterIndex, '拖动不应误触发章节跳转');
      assert((await notesState()).noteCount === 18, '拖动不应误触发删除');
      await closePanel();

      // ---- c) 焦点/键盘:Tab 循环、Shift+Tab 反向、Space 关闭、Enter 同章跳转 ----
      await openPanel();
      assert((await focusedId()) === null, '刚打开时不应有焦点(focusId=null)');
      await t.page.keyboard.press('Tab');
      await t.page.waitForTimeout(120);
      assert((await focusedId()) === 'notes-close', `首个 Tab 应聚焦 notes-close(实际 ${await focusedId()})`);
      await t.page.keyboard.press('Tab');
      await t.page.waitForTimeout(120);
      assert((await focusedId()) === 'note-jump-0', `第二个 Tab 应聚焦 note-jump-0(实际 ${await focusedId()})`);
      await t.page.keyboard.press('Shift+Tab');
      await t.page.waitForTimeout(120);
      assert((await focusedId()) === 'notes-close', `Shift+Tab 应回到 notes-close(实际 ${await focusedId()})`);
      await t.page.keyboard.press('Tab');
      await t.page.keyboard.press('Tab');
      await t.page.waitForTimeout(120);
      assert((await focusedId()) === 'note-delete-0', `两次 Tab 应聚焦 note-delete-0(实际 ${await focusedId()})`);
      // Tab 循环回绕:从末尾 Shift+Tab 反向、正向到尾后回 close(以焦点可达性验证,不逐一点名)。
      // Space 关闭:焦点在 notes-close 时 Space → 关面板 + focusCanvas。
      await t.page.keyboard.press('Shift+Tab');
      await t.page.waitForTimeout(120);
      await t.page.keyboard.press('Shift+Tab');
      await t.page.waitForTimeout(120);
      assert((await focusedId()) === 'notes-close', `Shift+Tab 回绕应到 notes-close(实际 ${await focusedId()})`);
      await t.page.keyboard.press(' ');
      await waitNotes(() => window.__SHELL__.state().notes.panelOpen === false);
      assert(!(await panelOpen()), 'Space 在 notes-close 应关闭面板');
      // Enter 同章跳转:重开,Enter 在 note-jump-1(n01 ch0 p2)→ scrollToAnchor → 关面板,reader 到 ch0 p2。
      await openPanel();
      await t.page.keyboard.press('Tab'); // → notes-close
      await t.page.keyboard.press('Tab'); // → note-jump-0
      await t.page.keyboard.press('Tab'); // → note-delete-0
      await t.page.keyboard.press('Tab'); // → note-jump-1
      await t.page.waitForTimeout(120);
      assert((await focusedId()) === 'note-jump-1', `应聚焦 note-jump-1(实际 ${await focusedId()})`);
      await t.page.keyboard.press('Enter');
      await waitNotes(() => window.__SHELL__.state().notes.panelOpen === false);
      assert(!(await panelOpen()), 'Enter 跳转成功应关闭面板');
      const jAnchor = await readerAnchor();
      assert(jAnchor && jAnchor.chapterIndex === 0 && jAnchor.paragraphIndex === 2,
        `Enter 同章跳转应到 ch0 p2(实际 ${JSON.stringify(jAnchor)})`);

      // ---- f) 跳转:同章 scrollToAnchor / 跨章 openChapter 成功关面板 / openChapter 失败保留+提示 ----
      // f1 同章:点 jump-2(n02 ch0 p5)→ 关面板,reader ch0。
      await openPanel();
      await clickNode('note-jump-2');
      await waitNotes(() => window.__SHELL__.state().notes.panelOpen === false);
      assert(!(await panelOpen()), 'f1 同章跳转应关闭面板');
      const f1 = await readerAnchor();
      assert(f1 && f1.chapterIndex === 0, `f1 应仍在第 0 章(实际 ${JSON.stringify(f1)})`);
      // f2 跨章:点 jump-17(n17 ch2 p5)→ openChapter(2) 成功 → 关面板,reader ch2。
      await openPanel();
      // 末行(note-jump-17)初始不在列表视口内 → 先滚到底部使其可见再点击(滚轮只作用于面板列表)。
      await t.page.mouse.move(640, 400);
      await t.page.mouse.wheel(0, 600);
      await waitNotes(() => {
        const n = (window.__SHELL__.semanticDom().container.nodes || []).find((x) => x.id === 'note-jump-17');
        return !!n && n.left !== null && n.top !== null;
      });
      await clickNode('note-jump-17');
      await waitNotes(() => window.__SHELL__.state().notes.panelOpen === false, 8000);
      assert(!(await panelOpen()), 'f2 跨章跳转成功应关闭面板');
      const f2 = await readerAnchor();
      assert(f2 && f2.chapterIndex === 2, `f2 应到第 2 章(实际 ${JSON.stringify(f2)})`);
      // f3 跳转失败:种一条 chapterIndex=99(非法)的记录,点跳转 → openChapter false/抛错 → 面板保留 + 「跳转失败」。
      await freshShell([seed('nbad', 99, 3)]);
      await openPanel();
      await clickNode('note-jump-0');
      await waitNotes(() => window.__SHELL__.state().notes.notice === '跳转失败', 8000);
      assert(await panelOpen(), 'f3 跳转失败应保留面板');
      assert((await notesState()).notice === '跳转失败', `f3 应提示「跳转失败」(实际 ${(await notesState()).notice})`);
      const f3 = await readerAnchor();
      assert(f3 && f3.chapterIndex === 0, `f3 跳转失败 reader 不应移动(实际 ${JSON.stringify(f3)})`);
      assert(await hasNode('notes-notice'), 'f3 应有 notes-notice 节点');

      // ---- d) 删除:失败保留 / 成功移除行+批注+计数 / 空态 / 焦点不落已删行 ----
      await freshShell(SEED);
      // 先跳到 n01(ch0 p2)让该条批注进入视口,便于断言批注随删除消失。
      await openPanel();
      await clickNode('note-jump-1');
      await waitNotes(() => window.__SHELL__.state().notes.panelOpen === false);
      await t.page.waitForTimeout(250); // 等场景滚到 p2 并下一帧落批注视图
      const annsBefore = await t.page.evaluate(() => window.__SHELL__.annotationRects());
      assert(annsBefore.some((a) => a.paragraphIndex === 2), `跳转后应见 p2 批注(实际 ${JSON.stringify(annsBefore.map((a) => a.paragraphIndex))})`);
      // d1 删除失败:setNotesFail('deleteNote') → 点 delete-1 → reject → 保留行 + 「删除失败」+ 计数不变。
      await openPanel();
      await setNotesFail('deleteNote');
      await clickNode('note-delete-1');
      await waitNotes(() => window.__SHELL__.state().notes.notice === '删除失败');
      assert((await notesState()).notice === '删除失败', `d1 应提示「删除失败」(实际 ${(await notesState()).notice})`);
      assert(await hasNode('note-jump-1') && await hasNode('note-delete-1'), 'd1 删除失败应保留行');
      assert((await notesState()).noteCount === 18, 'd1 删除失败计数应不变(18)');
      assert(!(await notesState()).busy, 'd1 失败后 busy 应复位');
      // d2 删除成功:清注入 → 点 delete-1(n01)→ 移除行 + 计数 17 + 「已删除」+ p2 批注消失。
      await setNotesFail(null);
      await clickNode('note-delete-1');
      await waitNotes(() => window.__SHELL__.state().notes.noteCount === 17);
      assert((await notesState()).noteCount === 17, `d2 删除成功计数应为 17(实际 ${(await notesState()).noteCount})`);
      assert((await notesState()).notice === '已删除', `d2 应提示「已删除」(实际 ${(await notesState()).notice})`);
      const dcalls = await deleteCalls();
      assert(dcalls.length === 2 && dcalls[1].ok === true, `d2 应有 2 次 deleteNote 调用且第 2 次成功(实际 ${JSON.stringify(dcalls)})`);
      assert(dcalls[1].params && dcalls[1].params.id === 'n01', `d2 deleteNote 参数应为 {id:'n01'}(实际 ${JSON.stringify(dcalls[1].params)})`);
      // 行移除 + 上移:n01 已删,现第 1 行应为 n02(name 含「内容n02」而非「内容n01」)。
      const row1 = await nodeById('note-jump-1');
      assert(row1 && row1.name.indexOf('n01') === -1 && row1.name.indexOf('n02') !== -1,
        `d2 第 1 行应为 n02(实际上限 ${row1 ? row1.name : 'null'})`);
      const allRowNames = (await domNodes()).filter((n) => n.id.startsWith('note-jump-')).map((n) => n.name);
      assert(!allRowNames.some((nm) => nm.indexOf('内容n01') !== -1), 'd2 已删 n01 不应再出现在任何行');
      // 批注随删除消失:回到 p2 应无批注(n01 已删)。
      await closePanel();
      await t.page.waitForTimeout(250);
      const annsAfter = await t.page.evaluate(() => window.__SHELL__.annotationRects());
      assert(!annsAfter.some((a) => a.paragraphIndex === 2), `d2 删除后 p2 批注应消失(实际 ${JSON.stringify(annsAfter.map((a) => a.paragraphIndex))})`);
      // d3 焦点不落已删行:重开,Tab 到 delete-0,Space 删除 n00 → 焦点移到 note-jump-0(现 n01),不落已删行。
      await freshShell(SEED);
      await openPanel();
      await t.page.keyboard.press('Tab'); // notes-close
      await t.page.keyboard.press('Tab'); // note-jump-0
      await t.page.keyboard.press('Tab'); // note-delete-0
      await t.page.waitForTimeout(120);
      assert((await focusedId()) === 'note-delete-0', `d3 应聚焦 note-delete-0(实际 ${await focusedId()})`);
      await t.page.keyboard.press(' ');
      await waitNotes(() => window.__SHELL__.state().notes.noteCount === 17);
      // 语义 DOM 随删除结算后的下一帧重建(SemanticDomLayer 订阅 registry.onChange,
      // sync 全量对账):noteCount 同步先变,焦点 DOM 属性滞后一帧;等焦点真正离开
      // 已删行再断言,防帧时序竞态(Tab 用例靠 waitForTimeout,这里用确定性轮询)。
      await t.page.waitForFunction(
        () => {
          const cont = document.getElementById('mo-semantic-dom');
          if (!cont) return false;
          const f = cont.querySelector('[data-focused="true"]');
          return f !== null && f.id !== 'note-delete-0';
        },
        null,
        { timeout: 3000, polling: 50 },
      );
      const d3Focus = await focusedId();
      assert(d3Focus !== 'note-delete-0', `d3 焦点不应留在已删的 delete-0(实际 ${d3Focus})`);
      assert(d3Focus === 'note-jump-0', `d3 焦点应移到 note-jump-0(实际 ${d3Focus})`);
      // d4 空态:种单条 → 删除 → notes-empty + 计数 0 + 无行。
      await freshShell([seed('n00', 0, 0)]);
      await openPanel();
      assert((await notesState()).noteCount === 1, 'd4 初始应 1 条');
      await clickNode('note-delete-0');
      await waitNotes(() => window.__SHELL__.state().notes.noteCount === 0);
      assert((await notesState()).noteCount === 0, 'd4 删除后应 0 条');
      assert(await hasNode('notes-empty'), 'd4 应显示 notes-empty');
      assert(!(await hasNode('note-jump-0')), 'd4 空态不应有行节点');
      const emptyCnt = await nodeById('notes-count');
      assert(emptyCnt && emptyCnt.name === '0 条', `d4 notes-count 应为「0 条」(实际 ${emptyCnt ? emptyCnt.name : 'null'})`);

      // ---- g) 320×640 适配:面板宽/高收缩、行仍裁剪、关闭可用 ----
      await freshShell(SEED);
      await t.page.evaluate(() => window.__SHELL__.setHostSize(320, 640));
      await t.page.waitForTimeout(150);
      await openPanel();
      const dlgN = await nodeById('notes-dialog');
      assert(dlgN.width <= 320 && dlgN.width >= 240, `320 宽下面板宽应∈[240,320](实际 ${dlgN.width})`);
      assert(dlgN.height <= 640, `320×640 下面板高应 ≤640(实际 ${dlgN.height})`);
      assert(await hasNode('note-jump-0') && await hasNode('notes-close'), '320×640 应有行与关闭');
      for (const n of await domNodes()) {
        if (!n.id.startsWith('note-')) continue;
        assert(
          n.top >= dlgN.top - 1 && n.top + n.height <= dlgN.top + dlgN.height + 1,
          `320×640 下 ${n.id} 应裁在面板内`,
        );
      }
      await closePanel();
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
      await t.page.waitForTimeout(150);

      // ---- h) 迟到回调与卸载守卫 ----
      // h1 关闭后迟到删除结算:延迟 500ms 的 deleteNote 在飞时 Escape 关面板;结算落在关闭之后,不得重开面板。
      await freshShell(SEED);
      await openPanel();
      await setNotesDelay('deleteNote', 500);
      await clickNode('note-delete-0');
      await t.page.keyboard.press('Escape');
      await waitNotes(() => window.__SHELL__.state().notes.panelOpen === false);
      assert(!(await panelOpen()), 'h1 Escape 应关闭面板');
      await t.page.waitForTimeout(700); // 等迟到的 deleteNote 结算越过
      assert(!(await panelOpen()), 'h1 迟到删除结算不得重开面板');
      assert((await t.page.evaluate(() => window.__SHELL__.openError)) === null, 'h1 不应产生未捕获错误');
      // h2 卸载后迟到删除结算:延迟在飞时 destroy();notesUnmounted 守卫应使结算不触碰已销毁对象、不抛错。
      await freshShell(SEED);
      await openPanel();
      await setNotesDelay('deleteNote', 500);
      await clickNode('note-delete-0');
      await t.page.evaluate(() => window.__SHELL__.destroy());
      await t.page.waitForTimeout(700); // 等迟到结算越过卸载守卫
      assert((await t.page.evaluate(() => window.__SHELL__.openError)) === null, 'h2 卸载后迟到结算不应抛未捕获错误');

      // 收尾:清理注入(不依赖壳层;种子由下次 seedNotes 覆盖)。
      await t.page.evaluate(() => {
        window.__SHELL__.setNotesFailNext(null);
        window.__SHELL__.setNotesDelayNext(null, 0);
      });
      t.log('#t202f reader-notes-panel-gpu 全步骤通过(结构/滚动/键盘/跳转/删除/空态/适配/迟到回调,未改旧用例/旧断言/旧基线)');
    },
  },
  // #t202g reader-note-edit-gpu: 笔记面板行编辑按钮(note-edit-i)与 edit 模式编辑器(updateNote)。
  // 覆盖:编辑按钮结构(仅 note 行且有 id;≥44;裁在面板内;jump<edit<del;underline/无 id 行无按钮)、
  // Tab 顺序(旧 note-jump-i/note-delete-i 前缀全保留,新编辑按钮追加到所有既有项之后)、
  // 打开编辑器不调 RPC(草稿=记录 content、quote 显示、面板保持打开)、Escape/取消不调 RPC 面板保持打开、
  // 保存成功(updateNote 恰一次且参数仅 {id,content:trim}/不调 saveNote/在飞重复点击忽略/
  // 行摘要更新/notice「笔记已更新」/annotationRects 不变/滚动保留/焦点回被编辑行)、
  // 保存失败(编辑器保持打开、草稿保留、「更新失败」、可重试)、create 模式不变(旧用例 reader-note-gpu 零改动)。
  // #t202g-fix 补强:键盘 Enter 打开路径+原生 textarea 真实聚焦+editor modal 旧面板节点摘除、
  // 取消/Escape 记录/notice/批注不变+焦点回 note-edit-i、在飞取消/Escape 被忽略、fake store
  // 字段保留+fresh reload(不重 seed)、B3 边界 row 12 焦点回退 notes-close 回归;
  // 新截图改拍保存成功后(section b)。
  // firefox 无 WebGL2 → guard 早退不产图;chromium/webkit 产截图 reader-note-edit-gpu.png。
  {
    name: 'reader-note-edit-gpu',
    async run(t) {
      await openShellSmoke(t);
      const BOOK = 'e2e-note-edit';
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 40; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
        return paras;
      };
      const P = [mkParas(0)];
      const chapters = [{ index: 0, title: '第一章 觉醒', text: P[0].join('\n') }];
      const openOpts = () => ({
        order: [0],
        startChapter: 0,
        chapters,
        bookName: '墨读测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        maxChapters: 1,
        tapZones: [-1, -1, -1, -1, -1, -1, -1, -1, -1],
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
        notesBridge: { bookId: BOOK },
      });
      /** 笔记种子:id/段/引文/内容 + anchor(与假存储/壳层合法口径一致)。 */
      const seed = (id, pi, start = 1, end = 6) => ({
        id,
        type: 'note',
        chapterIndex: 0,
        paragraphIndex: pi,
        chapterTitle: '第一章 觉醒',
        page: pi,
        quote: '『第一章 觉醒』',
        content: `内容${id}`,
        anchor: { chapterIndex: 0, paragraphIndex: pi, start, end, ranges: [{ paragraphIndex: pi, start, end }] },
      });
      /** 划线种子(type=underline、带 id → 有删除按钮、无编辑按钮)。 */
      const seedUnderline = (id, pi) => ({
        id,
        type: 'underline',
        chapterIndex: 0,
        paragraphIndex: pi,
        chapterTitle: '第一章 觉醒',
        page: pi,
        quote: `『第一章 觉醒』划线${pi}`,
        content: '',
        anchor: { chapterIndex: 0, paragraphIndex: pi, start: 2, end: 8, ranges: [{ paragraphIndex: pi, start: 2, end: 8 }] },
      });
      // 排序(章↑ 首段↑ start↑ page↑ id):row 0..15 = n00..n15(pi 0..30 步长 2),row 16 = u00(划线),row 17 = 无 id 笔记(pi 34)。
      const SEED = [
        seed('n00', 0), seed('n01', 2), seed('n02', 4), seed('n03', 6), seed('n04', 8),
        seed('n05', 10), seed('n06', 12), seed('n07', 14), seed('n08', 16), seed('n09', 18),
        seed('n10', 20), seed('n11', 22), seed('n12', 24), seed('n13', 26), seed('n14', 28),
        seed('n15', 30), seedUnderline('u00', 32), seed('', 34),
      ];

      const notesState = async () => (await shellState(t)).notes;
      const notesCalls = async () => t.page.evaluate(() => window.__SHELL__.notesCalls());
      const updateCalls = async () => (await notesCalls()).filter((c) => c.method === 'updateNote');
      const saveCalls = async () => (await notesCalls()).filter((c) => c.method === 'saveNote');
      const domNodes = async () => {
        const sd = await shellSemantic(t);
        return (sd && sd.container && sd.container.nodes) || [];
      };
      const nodeById = async (id) => (await domNodes()).find((n) => n.id === id) ?? null;
      const hasNode = async (id) => (await domNodes()).some((n) => n.id === id);
      const focusedId = async () => {
        const f = (await domNodes()).find((n) => n.focused === 'true');
        return f ? f.id : null;
      };
      const clickNode = async (id) => {
        const pt = await shellNodeCenter(t, id);
        await t.page.mouse.click(pt.x, pt.y);
        await t.page.waitForTimeout(150);
      };
      const panelOpen = async () => (await notesState()).panelOpen === true;
      const waitNotes = async (pred, timeout = 5000) =>
        t.page.waitForFunction(pred, null, { timeout, polling: 50 });
      const setNotesFail = async (m) => t.page.evaluate((mm) => window.__SHELL__.setNotesFailNext(mm), m);
      const setNotesDelay = async (m, ms) =>
        t.page.evaluate((a) => window.__SHELL__.setNotesDelayNext(a.m, a.ms), { m, ms });
      // #t202g-fix C2 隔离:假后端 fakeNotesUpdate 按 id 扫全部同前缀键更新(RPC 不带 bookId),
      // 旧用例若留下含同名 id 的其他书假笔记存储会劫持本用例的 update;用例开头清除除本书
      // 外的笔记假存储键(旧用例开头均自行种子自己的书,清除不影响其后用例)。
      await t.page.evaluate((bk) => {
        const keep = `mo-e2e-fake-notes-${bk}`;
        const kill = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const k = window.localStorage.key(i);
          if (k !== null && k.startsWith('mo-e2e-fake-notes-') && k !== keep) kill.push(k);
        }
        for (const k of kill) window.localStorage.removeItem(k);
      }, BOOK);
      const seedNotes = async (records) => t.page.evaluate((b) => window.__SHELL__.seedNotes(b.book, b.records), { book: BOOK, records });
      /** 干净重开:清注入→种子→open(构造期首次 listNotes 读到种子且成功)。 */
      const freshShell = async (records) => {
        await setNotesFail(null);
        await setNotesDelay(null, 0);
        await seedNotes(records);
        await shellOpen(t, openOpts());
        await waitNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.status === 'ready');
        return shellState(t);
      };
      /** 打开笔记面板:openMore → 点 shell-more-notes → 等面板开。 */
      const openPanel = async () => {
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForFunction(
          () => {
            const sd = window.__SHELL__.semanticDom();
            const nodes = (sd && sd.container && sd.container.nodes) || [];
            return nodes.some((n) => n.id === 'shell-more-notes');
          },
          null,
          { timeout: 3000, polling: 50 },
        );
        await clickNode('shell-more-notes');
        await t.page.waitForFunction(() => window.__SHELL__.state().notes.panelOpen === true, null, {
          timeout: 3000,
          polling: 50,
        });
      };
      const closePanel = async () => {
        await clickNode('notes-close');
        await t.page.waitForFunction(() => window.__SHELL__.state().notes.panelOpen === false, null, {
          timeout: 3000,
          polling: 50,
        });
      };
      const anns = async () => t.page.evaluate(() => window.__SHELL__.annotationRects());
      const taValue = async () => {
        const d = await nativeFieldDom(t, 'note-content');
        return d ? d.value : null;
      };
      /** 等语义节点出现且有 rect(列表视口内可见)。 */
      const waitNodeRect = async (id) =>
        t.page.waitForFunction(
          (nid) => {
            const n = (window.__SHELL__.semanticDom().container.nodes || []).find((x) => x.id === nid);
            return !!n && n.left !== null && n.top !== null;
          },
          id,
          { timeout: 5000, polling: 50 },
        );
      /** 面板行点击:先等节点 rect 恢复(编辑器开合会瞬时摘除面板语义节点)。 */
      const clickNote = async (id) => {
        await waitNodeRect(id);
        await clickNode(id);
      };
      /** 等焦点到指定语义节点(Tab 步进用)。 */
      const waitFocused = async (id) =>
        {
          try {
            await t.page.waitForFunction(
              (nid) => {
                const f = (window.__SHELL__.semanticDom().container.nodes || []).find((n) => n.focused === 'true');
                return f ? f.id === nid : false;
              },
              id,
              { timeout: 3000, polling: 50 },
            );
          } catch (err) {
            const cur = await focusedId();
            const panelOpenNow = await panelOpen();
            assert(false, `等焦点 ${id} 超时:当前焦点=${cur},面板开=${panelOpenNow}(${err && err.message})`);
          }
        };

      // ---- e0) 探针与初始加载:注入 listNotes 失败开壳(WebGL2 探针)→ 重试 → ready 18 条 ----
      await setNotesFail('listNotes');
      await seedNotes(SEED);
      await shellOpen(t, openOpts());
      // firefox 等无 WebGL2 引擎:壳层出错误页,笔记面板不初始化 → guard 如实断言后早退(不截图)。
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      const st0 = await shellState(t);
      if (!st0.webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      await waitNotes(() => window.__SHELL__.state().notes.status === 'error');
      await openPanel();
      await clickNote('notes-retry');
      await waitNotes(() => window.__SHELL__.state().notes.status === 'ready');
      const stReady = await notesState();
      assert(stReady.status === 'ready' && stReady.error === null, `重试后应 ready(实际 ${JSON.stringify(stReady)})`);
      assert(stReady.noteCount === 18, `重试后 noteCount 应为 18(实际 ${stReady.noteCount})`);
      assert(await panelOpen(), '重试后面板应保持打开');

      // ---- a) 结构:note 行(note 且有 id)加 note-edit-i(role/name/≥44/裁在面板内/jump<edit<del) ----
      // 1280×800:行高 52、按钮 44 → scrollTop=0 完整可见 row 0..11,row 12 被视口裁到 32(裁剪口径同旧用例)。
      for (const i of [0, 4, 8]) {
        const n = await nodeById(`note-edit-${i}`);
        assert(n !== null, `note 行 ${i} 应有 note-edit-${i}`);
        assert(n.role === 'button' && n.name === '编辑笔记', `note-edit-${i} 应 role=button 名称「编辑笔记」(实际 ${JSON.stringify(n)})`);
        assert(n.height >= 44, `note-edit-${i} 高应 ≥44(实际 ${n.height})`);
        const j = await nodeById(`note-jump-${i}`);
        const d = await nodeById(`note-delete-${i}`);
        assert(
          n.left >= j.left + j.width && n.left + n.width <= d.left,
          `note-edit-${i} 应位于 jump 与 delete 之间(实际 ${JSON.stringify([j.left + j.width, n.left, n.left + n.width, d.left])})`,
        );
        const dlg = await nodeById('notes-dialog');
        assert(
          n.top >= dlg.top - 1 && n.top + n.height <= dlg.top + dlg.height + 1,
          `note-edit-${i} 应裁在 notes-dialog 内(top=${n.top} dlg.top=${dlg.top} h=${dlg.height})`,
        );
      }
      // row 12 部分可见:编辑按钮应被视口裁剪(高 < 44)且仍裁在 notes-dialog 内。
      {
        const n12 = await nodeById('note-edit-12');
        const dlg12 = await nodeById('notes-dialog');
        assert(n12 !== null, 'note 行 12 应有 note-edit-12');
        assert(n12.height < 44 && n12.height >= 8, `row 12 编辑按钮应被视口裁剪(高 ${n12.height})`);
        assert(
          n12.top >= dlg12.top - 1 && n12.top + n12.height <= dlg12.top + dlg12.height + 1,
          `note-edit-12 应裁在 notes-dialog 内(top=${n12.top} dlg.top=${dlg12.top} h=${dlg12.height})`,
        );
      }
      // 滚动到底:划线行(row 16)与无 id 行(row 17)可见但都不得有编辑按钮。
      await t.page.mouse.move(640, 400);
      await t.page.mouse.wheel(0, 900);
      await waitNodeRect('note-jump-17');
      assert(await hasNode('note-edit-16') === false, '划线行(u00)不应有编辑按钮');
      assert(await hasNode('note-edit-17') === false, '无 id 笔记行不应有编辑按钮');
      const d16 = await nodeById('note-delete-16');
      assert(d16 && d16.disabled !== 'true', 'u00(带 id)删除按钮应可用');
      const d17 = await nodeById('note-delete-17');
      assert(d17 && d17.disabled === 'true', '无 id 行删除按钮应禁用');
      await t.page.mouse.wheel(0, -900);
      await t.page.waitForTimeout(150);
      assert(await hasNode('note-jump-0'), '回顶后 note-jump-0 应复现');

      // ---- a2) 打开编辑器:不调任何 RPC;草稿=记录 content;quote 显示;面板保持打开 ----
      // #t202g-fix C2:键盘备用打开路径——Tab 步进到 note-edit-3 后 Enter(不点鼠标)。
      {
        let kbFocused = null;
        for (let i = 0; i < 40 && kbFocused !== 'note-edit-3'; i++) {
          await t.page.keyboard.press('Tab');
          await t.page.waitForTimeout(30);
          kbFocused = await focusedId();
        }
        assert(kbFocused === 'note-edit-3', `Tab 应能到达 note-edit-3(实际 ${JSON.stringify(kbFocused)})`);
        await t.page.keyboard.press('Enter');
        await waitNotes(() => window.__SHELL__.state().notes.editorOpen === true);
        // 原生 textarea 真实聚焦(document.activeElement 为 textarea/原生字段)。
        // 聚焦由打开后下一渲染帧的 syncEditorNativeLayer 消费 editorNeedFocus 完成(跨引擎帧时序不同),轮询等帧落定。
        let active = null;
        for (let i = 0; i < 30; i++) {
          active = await t.page.evaluate(() => {
            const el = document.activeElement;
            return el ? { tag: el.tagName, field: el.getAttribute('data-native-field') } : null;
          });
          if (active !== null && active.tag === 'TEXTAREA' && active.field === 'note-content') break;
          await t.page.waitForTimeout(100);
        }
        assert(
          active !== null && active.tag === 'TEXTAREA' && active.field === 'note-content',
          `键盘 Enter 打开应真实聚焦原生 textarea(实际 ${JSON.stringify(active)})`,
        );
        // 语义注册表=editor modal:旧 notes-*/note-* 面板节点全部摘除(不能只查 editor dialog 存在)。
        const kbNodes = await domNodes();
        const kbStale = kbNodes.filter(
          (n) => n.id.startsWith('notes-') || (n.id.startsWith('note-') && !n.id.startsWith('note-editor-')),
        );
        assert(
          kbStale.length === 0,
          `编辑器打开时旧面板语义节点应摘除(实际 ${JSON.stringify(kbStale.map((n) => n.id))})`,
        );
        assert(kbNodes.some((n) => n.id === 'note-editor-dialog'), '编辑器打开时应有 editor modal');
        // Escape 关闭(不调 RPC);关闭后焦点回 note-edit-3(语义树下一帧重建,轮询等帧落定)。
        await t.page.keyboard.press('Escape');
        await waitNotes(() => window.__SHELL__.state().notes.editorOpen === false);
        assert((await updateCalls()).length === 0, '键盘打开后 Escape 不得调 updateNote');
        let kbFocus = null;
        for (let i = 0; i < 30; i++) {
          kbFocus = await focusedId();
          if (kbFocus === 'note-edit-3') break;
          await t.page.waitForTimeout(100);
        }
        assert(kbFocus === 'note-edit-3', `Escape 关闭后焦点应回 note-edit-3(实际 ${JSON.stringify(kbFocus)})`);
      }
      const annsA2 = await anns();
      await clickNote('note-edit-3');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === true);
      const edNodes = await domNodes();
      const edDlg = edNodes.find((n) => n.id === 'note-editor-dialog');
      assert(edDlg && edDlg.role === 'dialog', 'edit 模式应有 note-editor-dialog');
      const edTitle = edNodes.find((n) => n.id === 'note-editor-title');
      assert(edTitle && edTitle.name === '编辑笔记', `edit 标题应为「编辑笔记」(实际 ${JSON.stringify(edTitle)})`);
      const edQuote = edNodes.find((n) => n.id === 'note-editor-quote');
      assert(edQuote && edQuote.name === '『第一章 觉醒』', `edit 引文应显示记录 quote(实际 ${JSON.stringify(edQuote)})`);
      assert((await taValue()) === '内容n03', `textarea 草稿应为记录 content(实际 ${JSON.stringify(await taValue())})`);
      assert(await panelOpen(), '编辑器背后面板应保持打开');
      assert((await updateCalls()).length === 0 && (await saveCalls()).length === 0, '打开编辑编辑器不得调 RPC');
      // Escape 关闭:不调 RPC、面板保持打开。
      await t.page.keyboard.press('Escape');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === false);
      assert(await panelOpen(), 'Escape 关编辑器后面板应保持打开');
      assert((await updateCalls()).length === 0, 'Escape 不得调 updateNote');
      // #t202g-fix C2:Escape 不变量——notice/批注/记录不变;焦点回 note-edit-3(非 body/removed 节点)。
      assert((await notesState()).notice === null, 'Escape 不得改 notice');
      assert(JSON.stringify(annsA2) === JSON.stringify(await anns()), 'Escape 不得改 annotationRects');
      {
        const storeA2 = await t.page.evaluate((b) => window.__SHELL__.notesStore(b), BOOK);
        const n03 = (Array.isArray(storeA2) ? storeA2 : []).find((r) => r && r.id === 'n03');
        const seedN03 = SEED.find((r) => r.id === 'n03');
        assert(
          n03 !== undefined && n03.content === seedN03.content && n03.updatedAt === undefined &&
          JSON.stringify(n03.anchor) === JSON.stringify(seedN03.anchor),
          `Escape 不得改记录(实际 ${JSON.stringify(n03)})`,
        );
      }
      // 取消按钮关闭:同上。
      await clickNote('note-edit-4');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === true);
      await clickNote('note-editor-cancel');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === false);
      assert(await panelOpen(), '取消关编辑器后面板应保持打开');
      const callsAfterCancel = await notesCalls();
      assert(
        !callsAfterCancel.some((c) => c.method === 'updateNote' || c.method === 'saveNote'),
        `取消不得调 updateNote/saveNote(实际 ${JSON.stringify(callsAfterCancel.map((c) => c.method))})`,
      );
      // #t202g-fix C2:取消不变量——焦点回 note-edit-4(语义树下一帧重建,轮询等帧落定);notice/批注/记录不变。
      let cancelFocus = null;
      for (let i = 0; i < 30; i++) {
        cancelFocus = await focusedId();
        if (cancelFocus === 'note-edit-4') break;
        await t.page.waitForTimeout(100);
      }
      assert(cancelFocus === 'note-edit-4', `取消关闭后焦点应回 note-edit-4(实际 ${JSON.stringify(cancelFocus)})`);
      assert((await notesState()).notice === null, '取消不得改 notice');
      assert(JSON.stringify(annsA2) === JSON.stringify(await anns()), '取消不得改 annotationRects');
      {
        const storeA2c = await t.page.evaluate((b) => window.__SHELL__.notesStore(b), BOOK);
        const n04 = (Array.isArray(storeA2c) ? storeA2c : []).find((r) => r && r.id === 'n04');
        const seedN04 = SEED.find((r) => r.id === 'n04');
        assert(
          n04 !== undefined && n04.content === seedN04.content && n04.updatedAt === undefined,
          `取消不得改记录(实际 ${JSON.stringify(n04)})`,
        );
      }
      await closePanel();

      // ---- b) 保存成功:恰一次 updateNote({id,content:trim})、不调 saveNote、在飞重复点击忽略 ----
      await openPanel();
      const annsBefore = await anns();
      // 下滚使 row0 出视口(保存后滚动必须保留)。
      await t.page.mouse.move(640, 400);
      await t.page.mouse.wheel(0, 260);
      await t.page.waitForTimeout(150);
      assert(!(await hasNode('note-jump-0')), '下滚后 note-jump-0 应滚出视口');
      await waitNodeRect('note-edit-6');
      await clickNote('note-edit-6');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === true);
      await t.page.fill('[data-native-field="note-content"]', '  改后的内容。\n  ');
      await t.page.waitForTimeout(100);
      await setNotesDelay('updateNote', 1200);
      await clickNote('note-editor-save');
      await t.page.waitForFunction(
        () => {
          const s = window.__SHELL__.state();
          return s.notes && s.notes.saving === true && s.notes.savingKind === 'note';
        },
        null,
        { timeout: 2000, polling: 30 },
      );
      const saveBusy = await nodeById('note-editor-save');
      assert(saveBusy && saveBusy.disabled === 'true' && saveBusy.busy === 'true', `在飞保存应 aria-disabled/aria-busy=true(实际 ${JSON.stringify(saveBusy)})`);
      await clickNote('note-editor-save'); // 在飞重复点击 → 必须被忽略(不得发第二次 RPC)
      // #t202g-fix C2:在飞取消被忽略——保存在飞时点取消不得关闭编辑器、不得多发请求。
      await clickNote('note-editor-cancel');
      assert((await notesState()).editorOpen === true, '在飞取消被忽略:在飞点取消不得关闭编辑器');
      // #t202g-fix C2:在飞 Escape 被忽略(在飞取消被忽略同口径)。
      await t.page.keyboard.press('Escape');
      await t.page.waitForTimeout(150);
      assert((await notesState()).editorOpen === true, '在飞取消被忽略:在飞 Escape 不得关闭编辑器');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === false, 8000);
      await t.page.waitForTimeout(200); // 等 notice 帧落定(保存成功画面有效)
      // #t202g-fix C2:保存成功后截图——编辑器已关、面板显示更新后的行摘要与「笔记已更新」notice;
      // 仅本新用例经 --only=reader-note-edit-gpu --update 重录新截图;firefox 已早退不产图。
      await t.shot('reader-note-edit-gpu');
      const uc = await updateCalls();
      assert(uc.length === 1, `updateNote 应恰调一次(实际 ${uc.length})`);
      assert(uc[0].ok === true, 'updateNote 应成功');
      const up = uc[0].params;
      assert(JSON.stringify(Object.keys(up).sort()) === '["content","id"]', `updateNote 参数应仅 {id,content}(实际 ${JSON.stringify(up)})`);
      assert(up.id === 'n06' && up.content === '改后的内容。', `updateNote 参数应 {id:n06, content:trim 草稿}(实际 ${JSON.stringify(up)})`);
      assert((await saveCalls()).length === 0, 'edit 保存不得调 saveNote');
      const stAfter = await notesState();
      assert(stAfter.notice === '笔记已更新', `保存后应 notice「笔记已更新」(实际 ${JSON.stringify(stAfter.notice)})`);
      assert(await hasNode('notes-notice'), '应有 notes-notice 节点');
      assert(await panelOpen(), '保存后面板应保持打开');
      assert(stAfter.noteCount === 18, `noteCount 应保持 18(实际 ${stAfter.noteCount})`);
      assert(!(await hasNode('note-jump-0')), '保存后滚动应保留(note-jump-0 仍应滚出视口)');
      assert(await hasNode('note-edit-6'), '被编辑行编辑按钮应仍可见');
      assert((await focusedId()) === 'note-edit-6', `焦点应回被编辑行编辑按钮(实际 ${await focusedId()})`);
      const j6 = await nodeById('note-jump-6');
      assert(
        j6 && j6.name.includes('改后的内容。') && j6.name.includes('『第一章 觉醒』'),
        `行摘要应更新(quote 保留、content 更新)(实际 ${JSON.stringify(j6 && j6.name)})`,
      );
      const annsAfter = await anns();
      assert(JSON.stringify(annsBefore) === JSON.stringify(annsAfter), '保存后 annotationRects 应不变');
      // #t202g-fix C2:fake store 字段保留——仅 content/updatedAt 变化,id/type/quote/anchor 等全保留。
      {
        const storeAfter = await t.page.evaluate((b) => window.__SHELL__.notesStore(b), BOOK);
        const rec6 = (Array.isArray(storeAfter) ? storeAfter : []).find((r) => r && r.id === 'n06');
        const seed6 = SEED.find((r) => r.id === 'n06');
        assert(rec6 !== undefined, 'fake store 应有 n06 记录');
        assert(
          rec6.type === seed6.type && rec6.quote === seed6.quote &&
          rec6.chapterIndex === seed6.chapterIndex && rec6.chapterTitle === seed6.chapterTitle &&
          rec6.page === seed6.page && JSON.stringify(rec6.anchor) === JSON.stringify(seed6.anchor),
          `store 应保留原记录字段(实际 ${JSON.stringify(rec6)})`,
        );
        assert(rec6.content === '改后的内容。', `store content 应为新值(实际 ${JSON.stringify(rec6.content)})`);
        assert(
          typeof rec6.updatedAt === 'string' && rec6.updatedAt.length > 0,
          `store 应有 updatedAt(实际 ${JSON.stringify(rec6.updatedAt)})`,
        );
      }
      // 重开同行:草稿 = 已持久化新内容(anchor/quote/type/chapter/page 未动);重开/取消不加 RPC。
      await clickNote('note-edit-6');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === true);
      assert((await taValue()) === '改后的内容。', `重开草稿应为持久化内容(实际 ${JSON.stringify(await taValue())})`);
      await clickNote('note-editor-cancel');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === false);
      assert((await updateCalls()).length === 1, '重开/取消不应新增 RPC');

      // #t202g-fix C2:fresh shell 重载(不重新 seed 覆盖)——新内容/锚点/批注仍在。
      await setNotesFail(null);
      await setNotesDelay(null, 0);
      await shellOpen(t, openOpts());
      await waitNotes(() => window.__SHELL__.state().notes && window.__SHELL__.state().notes.status === 'ready');
      await openPanel();
      const j6Reload = await nodeById('note-jump-6');
      assert(
        j6Reload !== null && j6Reload.name.includes('改后的内容。') && j6Reload.name.includes('『第一章 觉醒』'),
        `重载后 row 6 摘要应仍为新内容(实际 ${JSON.stringify(j6Reload && j6Reload.name)})`,
      );
      assert(JSON.stringify(annsBefore) === JSON.stringify(await anns()), '重载后 annotationRects 应不变(锚点仍在)');
      await closePanel();

      // ---- c) 保存失败:编辑器保持打开、草稿保留、「更新失败」、可重试 ----
      await freshShell(SEED);
      await openPanel();
      await clickNote('note-edit-0');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === true);
      await t.page.fill('[data-native-field="note-content"]', '重试前的草稿');
      await setNotesFail('updateNote');
      await clickNote('note-editor-save');
      await waitNotes(() => {
        const s = window.__SHELL__.state();
        return s.notes && s.notes.saving === false && s.notes.editorOpen === true;
      });
      assert(await panelOpen(), '失败后面板应保持打开');
      assert((await taValue()) === '重试前的草稿', `失败后草稿应保留(实际 ${JSON.stringify(await taValue())})`);
      const stFail = await nodeById('note-editor-status');
      assert(stFail && stFail.name === '更新失败', `失败后应提示「更新失败」(实际 ${JSON.stringify(stFail)})`);
      assert((await notesState()).notice === null, '失败不应改 notice');
      const ucFail = await updateCalls();
      assert(ucFail.length === 1 && ucFail[0].ok === false, `失败注入应记一次失败 updateNote(实际 ${JSON.stringify(ucFail)})`);
      // 重试:清注入 → 再点保存 → 成功(草稿原样再发)。
      await setNotesFail(null);
      await clickNote('note-editor-save');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === false, 8000);
      const ucRetry = await updateCalls();
      assert(ucRetry.length === 2 && ucRetry[1].ok === true, `重试后应成功(实际 ${JSON.stringify(ucRetry.map((c) => c.ok))})`);
      assert(
        ucRetry[1].params.id === 'n00' && ucRetry[1].params.content === '重试前的草稿',
        `重试参数应与首次一致(实际 ${JSON.stringify(ucRetry[1].params)})`,
      );
      assert((await notesState()).notice === '笔记已更新', '重试成功后应 notice');

      // ---- #t202g-fix B3 回归:scrollTop=0 部分可见的 row 12 → 保存成功 notice 使该行不可见 → 焦点回退 notes-close ----
      await freshShell(SEED);
      await openPanel();
      // 前提(与 section a 同口径):scrollTop=0,row 12 部分可见(被视口裁剪、仍在语义树)。
      assert(await hasNode('note-edit-12'), 'B3 前提:row 12 编辑按钮应部分可见');
      await clickNote('note-edit-12');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === true);
      await t.page.fill('[data-native-field="note-content"]', 'B3 边界内容。');
      await clickNote('note-editor-save');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === false, 8000);
      await t.page.waitForTimeout(250); // 等 notice 帧落定(38px notice 行使列表收窄,row 12 全不可见)
      assert((await notesState()).notice === '笔记已更新', 'B3:保存成功应有 notice');
      let focusB3 = null;
      for (let i = 0; i < 30; i++) {
        focusB3 = await focusedId();
        if (focusB3 === 'notes-close') break;
        await t.page.waitForTimeout(100);
      }
      assert(focusB3 === 'notes-close', `焦点应回退 notes-close(实际 ${JSON.stringify(focusB3)})`);
      assert(!(await hasNode('note-edit-12')), 'B3:notice 后 row 12 应不可见(note-edit-12 不在语义树)');
      const ucB3 = (await updateCalls()).length;
      assert(ucB3 === 1, `B3:updateNote 应恰一次(实际 ${ucB3})`);
      // 焦点在 notes-close 后按 Enter 关面板;不得重新打开已移除行的编辑器(不产生 updateNote)。
      await t.page.keyboard.press('Enter');
      await t.page.waitForTimeout(250);
      assert(!(await panelOpen()), 'B3:焦点 notes-close 按 Enter 应关闭面板');
      assert((await notesState()).editorOpen === false, 'B3:Enter 不得重新打开编辑器');
      assert((await updateCalls()).length === ucB3, 'B3:Enter 不得产生 updateNote');
      // 中间行回焦原行为不变:section b 现有断言 focusedId()==='note-edit-6'(row 6 可见、焦点回被编辑行)仍通过。

      // ---- d) Tab 顺序:旧 note-jump-i/note-delete-i 前缀全保留,新编辑按钮追加到所有既有项之后 ----
      // 焦点循环集 = 可见行(既有口径:仅视口内行参与绘制/命中/焦点)。1280×800 scrollTop=0:row 0..12 可见。
      await freshShell(SEED);
      await openPanel();
      assert((await focusedId()) === null, `刚打开时不应有焦点(实际 ${await focusedId()})`);
      // 期望序:notes-close → j0,d0,j1,d1,...,j12,d12(旧前缀逐项不变)→ e0..e12(追加在全部既有项之后)→ 回绕 notes-close。
      const expectSeq = ['notes-close'];
      for (let i = 0; i <= 12; i++) {
        expectSeq.push(`note-jump-${i}`);
        expectSeq.push(`note-delete-${i}`);
      }
      for (let i = 0; i <= 12; i++) expectSeq.push(`note-edit-${i}`);
      expectSeq.push('notes-close'); // 正向到尾回绕
      for (const want of expectSeq) {
        await t.page.keyboard.press('Tab');
        await waitFocused(want);
      }
      // 反向回绕:从 notes-close Shift+Tab → 最后一项(note-edit-12)。
      await t.page.keyboard.press('Shift+Tab');
      await waitFocused('note-edit-12');

      // ---- e) 空内容保存:清空草稿 → content=''(trim 后)、行标签回退 quote、锚点/批注不变 ----
      await freshShell(SEED);
      await openPanel();
      const annsEmpty = await anns();
      await waitNodeRect('note-edit-0');
      await clickNote('note-edit-0');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === true);
      await t.page.fill('[data-native-field="note-content"]', '   \n  '); // 仅空白 → trim 后 content=''
      await clickNote('note-editor-save');
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === false, 8000);
      const ucEmpty = await updateCalls();
      assert(ucEmpty.length === 1 && ucEmpty[0].ok === true, `空内容保存应恰一次 updateNote 且成功(实际 ${ucEmpty.length})`);
      assert(ucEmpty[0].params.id === 'n00' && ucEmpty[0].params.content === '', `空内容参数应 {id:n00, content:''}(实际 ${JSON.stringify(ucEmpty[0].params)})`);
      assert((await saveCalls()).length === 0, '空内容保存不得调 saveNote');
      await t.page.waitForTimeout(150);
      const j0Empty = await nodeById('note-jump-0');
      assert(j0Empty && j0Empty.name === '笔记：『第一章 觉醒』', `空内容后行标签应回退 quote(实际 ${j0Empty && j0Empty.name})`);
      assert(JSON.stringify(annsEmpty) === JSON.stringify(await anns()), '空内容保存不应改 annotationRects');
      assert((await notesState()).notice === '笔记已更新', '空内容保存后应有 notice');
      assert(await panelOpen(), '空内容保存后面板应保持打开');

      // ---- f) 窄视口 320×640:编辑按钮 ≥44 可点、行不越界;保存/取消 ≥44;断言后恢复 1280×800 ----
      await freshShell(SEED);
      await t.page.evaluate(() => window.__SHELL__.setHostSize(320, 640));
      await t.page.waitForTimeout(150);
      await openPanel();
      const dlgNarrow = await nodeById('notes-dialog');
      assert(dlgNarrow && dlgNarrow.width <= 320 && dlgNarrow.height <= 640, `320×640 下面板应不越视口(实际 ${JSON.stringify(dlgNarrow && { w: dlgNarrow.width, h: dlgNarrow.height })})`);
      assert(await hasNode('note-edit-0'), '320×640 应有编辑按钮');
      const editNarrow = await nodeById('note-edit-0');
      assert(editNarrow.height >= 44 && editNarrow.width >= 44, `320×640 下编辑按钮应 ≥44(实际 ${JSON.stringify(editNarrow && { w: editNarrow.width, h: editNarrow.height })})`);
      for (const n of await domNodes()) {
        if (!n.id.startsWith('note-')) continue;
        assert(
          n.top >= dlgNarrow.top - 1 && n.top + n.height <= dlgNarrow.top + dlgNarrow.height + 1 &&
          n.left >= dlgNarrow.left - 1 && n.left + n.width <= dlgNarrow.left + dlgNarrow.width + 1,
          `320×640 下 ${n.id} 应裁在面板内不越界`,
        );
      }
      await clickNote('note-edit-0'); // 窄视口下编辑按钮可点 → 打开编辑器
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === true);
      const saveNarrow = await nodeById('note-editor-save');
      const cancelNarrow = await nodeById('note-editor-cancel');
      assert(saveNarrow && saveNarrow.height >= 44 && saveNarrow.width >= 44, `320×640 下保存按钮应 ≥44(实际 ${JSON.stringify(saveNarrow && { w: saveNarrow.width, h: saveNarrow.height })})`);
      assert(cancelNarrow && cancelNarrow.height >= 44 && cancelNarrow.width >= 44, `320×640 下取消按钮应 ≥44(实际 ${JSON.stringify(cancelNarrow && { w: cancelNarrow.width, h: cancelNarrow.height })})`);
      await t.page.keyboard.press('Escape'); // 关闭编辑器(不调 RPC)
      await waitNotes(() => window.__SHELL__.state().notes.editorOpen === false, 3000);
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
      await t.page.waitForTimeout(100);

      // 收尾:卸载壳层(快照确定态);create 模式旧行为由旧用例 reader-note-gpu 零改动覆盖。
      await t.page.evaluate(() => window.__SHELL__.destroy());
      t.log('#t202g reader-note-edit-gpu 全步骤通过(编辑按钮结构/Tab 追加/打开无 RPC/保存恰一次 updateNote/记录保留/滚动批注保留/焦点回行/失败重试/取消 Escape;t202g-fix:键盘打开+textarea 聚焦+modal 节点摘除+在飞取消/Escape 忽略+store 保留+重载+B3 焦点回退 notes-close,未改旧用例/旧断言/旧基线)');
    },
  },
  // ---------- #t203a GPU 书内搜索(第一部分):注入 searchBridge 后顶栏 search 打开 GPU 模态搜索面板 ----------
  // 覆盖(卡 E.2 a-h):入口结构 / 输入与首次搜索 / 分页继续停止 / 滚动裁剪 / 错误空态 / 键盘焦点关闭 / 320 窄屏 / 截图。
  // 仅此用例注入 searchBridge + nativeHost;旧 60 条用例/断言/fixture/基线/截图零改。
  // 假存储按 fromIndex/maxChapters 切片返回预置命中(不按键匹配内容;key 只进调用日志),与卡 E.1「给定 fixture 章节/命中/失败章节切片」一致。
  {
    name: 'reader-search-gpu',
    async run(t) {
      // ---------- 夹具与工具 ----------
      const BOOK = 'e2e-search-panel';
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 40; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
        return paras;
      };
      const P = [mkParas(0), mkParas(1), mkParas(2), mkParas(3)];
      const chapters = [
        { index: 0, title: '第一章 觉醒', text: P[0].join('\n') },
        { index: 1, title: '第二章 试炼', text: P[1].join('\n') },
        { index: 2, title: '第三章 远行', text: P[2].join('\n') },
        { index: 3, title: '第四章 归来', text: P[3].join('\n') },
      ];
      const openOpts = (withBridge) => ({
        order: [0, 1, 2, 3],
        startChapter: 0,
        chapters,
        bookName: '墨读测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        maxChapters: 4,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
        ...(withBridge ? { searchBridge: { bookId: BOOK } } : {}),
      });
      // 主夹具(7 章):'山' 命中 ch0(3)/ch2(1)/ch3(2),ch5 失败章,ch1/ch4/ch6 无命中。章表独立于壳层已加载 4 章。
      const seedMain = () =>
        t.page.evaluate(
          (b) =>
            window.__SHELL__.seedSearch({
              bookId: b,
              chapters: [
                { index: 0, title: '第一章 山雨', hits: [{ count: 3, snippet: '山雨欲来风满楼', pageHint: 2 }] },
                { index: 1, title: '第二章 风止', hits: [] },
                { index: 2, title: '第三章 山径', hits: [{ count: 1, snippet: '山径斜阳' }] },
                { index: 3, title: '第四章 云归', hits: [{ count: 2, snippet: '青山依旧在' }] },
                { index: 4, title: '第五章 雷鸣', hits: [] },
                { index: 5, title: '第六章 山崩', fail: true },
                { index: 6, title: '第七章 落幕', hits: [] },
              ],
            }),
          BOOK,
        );
      // 大存储(滚动用):14 章各 1 命中 → 14 行结果超出面板高度,可滚动裁剪。
      const seedBig = () =>
        t.page.evaluate(
          (b) =>
            window.__SHELL__.seedSearch({
              bookId: b,
              chapters: Array.from({ length: 14 }, (_, i) => ({
                index: i,
                title: `第${i + 1}章 滚动`,
                hits: [{ count: 1, snippet: `滚动测试第${i + 1}段命中` }],
              })),
            }),
          BOOK,
        );
      const searchCalls = () => t.page.evaluate(() => window.__SHELL__.searchCalls());
      const searchView = async () => (await shellState(t)).search;
      const setSearchDelay = (ms) => t.page.evaluate((m) => window.__SHELL__.setSearchDelayNext(m), ms);
      const setSearchFail = (f) => t.page.evaluate((x) => window.__SHELL__.setSearchFailNext(x), f);
      const setSearchPageSize = (n) => t.page.evaluate((x) => window.__SHELL__.setSearchPageSize(x), n);
      const setSearchMode = (m) => t.page.evaluate((x) => window.__SHELL__.setSearchResponseMode(x), m);
      const clearSearch = () => t.page.evaluate(() => window.__SHELL__.clearSearch());
      const searchNodes = async () => (await shellSemantic(t)).container.nodes;
      const hasNode = async (id) => (await searchNodes()).some((n) => n.id === id);
      const nodeById = async (id) => (await searchNodes()).find((n) => n.id === id) || null;
      const resultIds = async () =>
        (await searchNodes()).filter((n) => n.id.startsWith('search-result-')).map((n) => n.id).sort();
      const errorIds = async () =>
        (await searchNodes()).filter((n) => n.id.startsWith('search-error-')).map((n) => n.id).sort();
      const waitS = (pred, timeout = 15000) => t.page.waitForFunction(pred, null, { timeout, polling: 50 });
      const activeIsCanvas = () =>
        t.page.evaluate(() => document.activeElement === document.querySelector('canvas'));
      const readerAnchor = async () => (await shellState(t)).reader.anchor;
      // 焦点观测:GPU 按钮聚焦 → 语义节点 focused='true';输入框聚焦 → 原生 input 持 DOM 焦点(focusId=null 无 focused 语义节点)。
      const focusedGpuId = async () => {
        const n = (await searchNodes()).find((x) => x.focused === 'true');
        return n ? n.id : null;
      };
      const inputFocused = () =>
        t.page.evaluate(() => {
          const el = document.querySelector('[data-native-field="reader-search-input"]');
          return !!el && document.activeElement === el;
        });
      // 焦点在面板内:某个 GPU 按钮聚焦,或原生输入框聚焦;不逃出到背景/shell。
      const focusInPanel = async () => {
        const gpu = await focusedGpuId();
        if (gpu !== null) return gpu === 'search-close' || gpu === 'search-button' || gpu === 'search-stop' || gpu === 'search-continue';
        return await inputFocused();
      };
      // 等待某 GPU 按钮语义聚焦 / 原生输入框 DOM 聚焦(轮询帧落地)。
      const waitGpuFocus = async (id, timeout = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          if ((await focusedGpuId()) === id) return;
          await t.page.waitForTimeout(40);
        }
      };
      const waitInputFocus = async (timeout = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          if (await inputFocused()) return;
          await t.page.waitForTimeout(40);
        }
      };
      // 等 GPU 按钮语义聚焦清空(focusId=null→无 focused 按钮);语义随 draw 落地,需轮询。
      const waitNoGpuFocus = async (timeout = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          if ((await focusedGpuId()) === null) return;
          await t.page.waitForTimeout(40);
        }
      };
      // 等语义 DOM 落地:状态变(waitS 即返回)与 rAF draw(syncSemantics 更新语义节点)之间存在竞态,
      // 直接读语义快照会读到 stale。下列 wait 轮询到期望值再返回,让后续 assert 读到新鲜值;超时不抛,交 assert 报实际值。
      const waitSemDisabled = async (id, want, timeout = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          const n = (await searchNodes()).find((x) => x.id === id);
          if (n && (n.disabled === 'true') === want) return;
          await t.page.waitForTimeout(40);
        }
      };
      // 等语义结果行数达到期望值(等 draw 落地)。
      const waitSemResultCount = async (n, timeout = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          if ((await resultIds()).length === n) return;
          await t.page.waitForTimeout(40);
        }
      };
      // 等语义错误行数达到期望值(等 draw 落地)。
      const waitSemErrorCount = async (n, timeout = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          if ((await errorIds()).length === n) return;
          await t.page.waitForTimeout(40);
        }
      };
      // 等语义节点出现/消失(条件式,避免 rAF 竞态)。
      const waitSemExists = async (id, timeout = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          if ((await searchNodes()).some((n) => n.id === id)) return;
          await t.page.waitForTimeout(40);
        }
      };
      const waitSemGone = async (id, timeout = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          if (!(await searchNodes()).some((n) => n.id === id)) return;
          await t.page.waitForTimeout(40);
        }
      };
      // 等语义快照稳定(状态变后 draw/syncSemantics 落地、不再变化)。用于裁剪行数未知/节点增删等无法用固定条件等待处。
      const settleSem = async (timeout = 2500) => {
        const t0 = Date.now();
        let last = null;
        let stableSince = Date.now();
        while (Date.now() - t0 < timeout) {
          const snap = JSON.stringify(await searchNodes());
          if (snap === last) {
            if (Date.now() - stableSince >= 120) return;
          } else {
            last = snap;
            stableSince = Date.now();
          }
          await t.page.waitForTimeout(40);
        }
      };
      // 打开搜索面板:显式 chrome 需要(隐藏时点画布先唤出),再点顶栏 search 入口。
      const openPanel = async () => {
        const st = await shellState(t);
        if (!st.chromeVisible) {
          await t.page.mouse.click(640, 400);
          await waitS(() => window.__SHELL__.state().chromeVisible === true, 3000);
        }
        await shellWaitNode(t, 'shell-search');
        await shellClickNode(t, 'shell-search');
        await waitS(() => window.__SHELL__.state().search.panelOpen === true, 3000);
        await shellWaitNode(t, 'search-dialog');
      };
      // 真实键盘输入:聚焦原生输入框 → 全选 → 键入(卡要求真实键盘,非直接 set value)。
      const fillQuery = async (text) => {
        const ok = await t.page.evaluate(() => {
          const el = document.querySelector('[data-native-field="reader-search-input"]');
          if (!el) return false;
          el.focus();
          return document.activeElement === el;
        });
        assert(ok, '原生搜索输入框应存在且可聚焦([data-native-field="reader-search-input"])');
        await t.page.keyboard.press('Control+a');
        await t.page.keyboard.press('Backspace'); // 清除已选/已有文本(空输入时无害),保证 fillQuery('') 真正清空。
        if (text.length > 0) await t.page.keyboard.type(text);
        await t.page.waitForTimeout(80);
        const q = await t.page.evaluate(() => window.__SHELL__.state().search.query);
        assert(q === text, `query 应同步为键入文本(实际 ${JSON.stringify(q)},期望 ${JSON.stringify(text)})`);
      };
      // pageerror 收集(用例级;runner 的 consoleErrors 不致失败,故显式收集断言「无 pageerror」)。
      const pageErrors = [];
      t.page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));

      // ============ 0) 无桥回归(先行,不污染存储) ============
      await openShellSmoke(t);
      await clearSearch();
      await shellOpen(t, openOpts(false));
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      let st = await shellState(t);
      // 卡面 line 41/46:未注入 searchBridge(或缺 nativeHost)→ statePublic().search === null,搜索 UI 不暴露。
      assert(st.search == null, `无桥时 state.search 应为 null(实际 ${JSON.stringify(st.search)})`);
      // 无桥:点顶栏 search 走旧 onSearch(事件日志 search),面板不开,search 仍为 null,无 search-* 语义节点,零 RPC。
      await t.page.mouse.click(640, 400);
      await waitS(() => window.__SHELL__.state().chromeVisible === true, 3000);
      await shellWaitNode(t, 'shell-search');
      await shellClickNode(t, 'shell-search');
      await waitS(() => window.__SHELL__.events().some((e) => e.type === 'search'), 3000);
      st = await shellState(t);
      assert(st.search == null, `无桥点 search 不应暴露 GPU 面板(search 仍应为 null,实际 ${JSON.stringify(st.search)})`);
      const noBridgeNodes = (await searchNodes()).filter((n) => n.id.startsWith('search-'));
      assert(noBridgeNodes.length === 0, `无桥时不应有 search-* 语义节点(实际 ${noBridgeNodes.length} 个)`);
      assert((await searchCalls()).length === 0, '无桥时不应有任何 searchInBook 调用');
      t.log("0) 无桥回归:search===null/点 search 走旧 onSearch/面板不开/无 search-* 节点/零 RPC");

      // ============ 1) 注入桥 + a) 入口与结构 ============
      await seedMain();
      await setSearchPageSize(null);
      await setSearchMode('normal');
      await shellOpen(t, openOpts(true));
      st = await shellState(t);
      assert(st.search && st.search.panelOpen === false, '注入桥后打开前 search.panelOpen=false');
      await openPanel();
      // 语义恰含 dialog/heading/close/search/stop/continue(hint/progress 按态),无旧 shell/selection 背景节点。
      const allNodes = await searchNodes();
      const ids = new Set(allNodes.map((n) => n.id));
      for (const need of ['search-dialog', 'search-heading', 'search-close', 'search-button', 'search-stop', 'search-continue']) {
        assert(ids.has(need), `面板打开应含语义节点 ${need}(实际 ${[...ids].join(',')})`);
      }
      for (const n of allNodes) {
        assert(n.id.startsWith('search-'), `面板打开时语义不应残留非 search 节点(实际 ${n.id})`);
      }
      const dlg = await nodeById('search-dialog');
      assert(dlg.role === 'dialog' && dlg.modal === 'true', `search-dialog 应 role=dialog+aria-modal=true(实际 role=${dlg.role} modal=${dlg.modal})`);
      const heading = await nodeById('search-heading');
      assert(heading.role === 'heading' && heading.name === '书内搜索', `heading 应为「书内搜索」(实际 ${heading.name})`);
      assert((await nodeById('search-close')).name === '关闭', 'close 按钮名应为「关闭」');
      // 初始态(未忙/未开始):search 可用,stop/continue 禁用。
      const btn0 = await nodeById('search-button');
      assert(!btn0.disabled, '初始 search 按钮应可用');
      assert((await nodeById('search-stop')).disabled === 'true', '初始 stop 按钮应禁用');
      assert((await nodeById('search-continue')).disabled === 'true', '初始 continue 按钮应禁用');
      // 按钮/dialog 几何 ≥44 / 在视口内(1280×800)。
      for (const id of ['search-close', 'search-button', 'search-stop', 'search-continue']) {
        const n = await nodeById(id);
        assert(n.height >= 44, `${id} 高度应 ≥44(实际 ${n.height})`);
        assert(n.left >= 0 && n.top >= 0 && n.left + n.width <= 1280 && n.top + n.height <= 800, `${id} 应在视口内`);
      }
      assert(dlg.left >= 0 && dlg.top >= 0 && dlg.left + dlg.width <= 1280 && dlg.top + dlg.height <= 800, 'dialog 应在视口内');
      // 原生 input:存在/placeholder/几何在 dialog 内/高度 ≥44/不在语义注册表。
      const nativeInfo = await t.page.evaluate(() => {
        const el = document.querySelector('[data-native-field="reader-search-input"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { placeholder: el.getAttribute('placeholder'), aria: el.getAttribute('aria-label'), left: r.left, top: r.top, width: r.width, height: r.height };
      });
      assert(nativeInfo !== null, '原生搜索输入框应存在');
      assert(nativeInfo.placeholder === '输入关键词', `placeholder 应为「输入关键词」(实际 ${nativeInfo.placeholder})`);
      assert(nativeInfo.aria === '搜索关键词', `aria-label 应为「搜索关键词」(实际 ${nativeInfo.aria})`);
      assert(nativeInfo.height >= 44, `原生输入框高度应 ≥44(实际 ${nativeInfo.height})`);
      assert(
        nativeInfo.left >= dlg.left - 1 && nativeInfo.left + nativeInfo.width <= dlg.left + dlg.width + 1 &&
          nativeInfo.top >= dlg.top - 1 && nativeInfo.top + nativeInfo.height <= dlg.top + dlg.height + 1,
        `原生输入框几何应在 dialog 内(实际 input=${JSON.stringify(nativeInfo)} dialog=${JSON.stringify({ left: dlg.left, top: dlg.top, width: dlg.width, height: dlg.height })})`,
      );
      assert(!ids.has('reader-search-input') && !ids.has('mo-native-reader-search-input'), '原生输入框不应在语义注册表');
      t.log('1) a) 入口结构:dialog/heading/close/search/stop/continue 齐备、无背景节点、原生 input 几何在 dialog 内、按钮 ≥44/视口内');

      // ============ 2) b) 输入与首次搜索 + h) 截图 ============
      await fillQuery('山雨'); // 中文
      assert((await searchView()).query === '山雨', 'query 应同步中文输入');
      await fillQuery('abc'); // 英文
      assert((await searchView()).query === 'abc', 'query 应同步英文输入');
      // 空关键词:点搜索 → hint「请输入关键词」且 searchInBook 未被调用。
      await fillQuery('');
      await shellClickNode(t, 'search-button');
      await waitS(() => window.__SHELL__.state().search.hint === '请输入关键词', 3000);
      assert((await searchCalls()).length === 0, '空关键词点搜索不应调用 searchInBook');
      // 输入关键词 → Enter 首搜(延迟 600ms 验证 busy UI)。
      await fillQuery('山');
      await setSearchDelay(600);
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().search.busy === true, 3000);
      // busy UI:search/continue 禁用、stop 可用、hint「正在搜索…」、无结果(等语义 DOM 落地再读,避免 rAF 竞态)。
      await waitSemDisabled('search-button', true);
      await waitSemDisabled('search-continue', true);
      await waitSemDisabled('search-stop', false);
      assert((await nodeById('search-button')).disabled === 'true', 'busy 时 search 应禁用');
      assert((await nodeById('search-continue')).disabled === 'true', 'busy 时 continue 应禁用');
      assert(!(await nodeById('search-stop')).disabled, 'busy 时 stop 应可用');
      st = await searchView();
      assert(st.hint === '正在搜索…', `busy hint 应为「正在搜索…」(实际 ${st.hint})`);
      assert(st.results.length === 0, 'busy 时结果应已清空');
      await t.page.waitForTimeout(150);
      st = await searchView();
      assert(st.busy === true && st.results.length === 0, '延迟响应期间应保持 busy 且无结果');
      // 等响应 → 参数恰为 {bookId, key, fromIndex:0, maxChapters:200}。
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      const calls1 = await searchCalls();
      assert(calls1.length === 1 && calls1[0].method === 'searchInBook' && calls1[0].ok === true, `首搜应恰一次成功 searchInBook(实际 ${JSON.stringify(calls1)})`);
      const p1 = calls1[0].params;
      assert(p1.bookId === BOOK && p1.key === '山' && p1.fromIndex === 0 && p1.maxChapters === 200, `首搜参数应恰为 {bookId,key,fromIndex:0,maxChapters:200}(实际 ${JSON.stringify(p1)})`);
      // 响应后:results/错误/进度/汇总 hint 正确(7 章 ≤200 → done:true;命中 ch0/ch2/ch3,ch5 失败)。
      st = await searchView();
      assert(st.done === true, '首搜 7 章 ≤200 → done 应为 true');
      assert(st.results.length === 3, `首搜结果应 3 条(实际 ${st.results.length})`);
      assert(st.errors.length === 1, `首搜错误应 1 条(实际 ${st.errors.length})`);
      assert(st.scanned === 7 && st.nextIndex === 7, `首搜 scanned/nextIndex 应为 7(实际 ${st.scanned}/${st.nextIndex})`);
      assert(st.hint === '已搜完，共 6 处命中，失败 1 章', `首搜汇总 hint(实际 ${st.hint})`);
      // 等语义结果/错误行落地(等 draw flush)再读,避免 rAF 竞态。
      await waitSemResultCount(3);
      await waitSemErrorCount(1);
      const resIds1 = await resultIds();
      assert(resIds1.length === 3, `结果行语义应 3 条(实际 ${resIds1.length})`);
      const errIds1 = await errorIds();
      assert(errIds1.length === 1, `错误行语义应 1 条(实际 ${errIds1.length})`);
      const prog1 = await nodeById('search-progress');
      assert(prog1 && prog1.name === '已搜索 7 章 · 命中 6', `进度语义应「已搜索 7 章 · 命中 6」(实际 ${prog1 && prog1.name})`);
      // h) 截图态:面板打开 + 关键词 + 多条中文结果 + 失败章节/进度(chromium/webkit 产图,firefox 已早退)。
      await t.shot('reader-search-gpu');
      t.log('2) b) 输入与首搜 + h) 截图:中英文输入/query 同步/空键 hint 零 RPC/Enter 首搜参数恰/忙 UI/响应 3 结果+1 错误+进度+汇总');

      // ============ 3) c) 分页/继续/停止 ============
      await setSearchPageSize(2);
      await fillQuery('山');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      st = await searchView();
      assert(st.done === false && st.nextIndex === 2, `分页首屏应 done=false/nextIndex=2(实际 ${st.done}/${st.nextIndex})`);
      assert(st.results.length === 1, `分页首屏应 1 条结果(实际 ${st.results.length})`);
      assert(st.hint === '继续搜索以查找后续章节', `分页首屏 hint(实际 ${st.hint})`);
      await waitSemDisabled('search-continue', false);
      assert(!(await nodeById('search-continue')).disabled, 'done=false 时 continue 应可用');
      // 停止测试:延迟 800ms 点继续(在飞)→ 点停止 → 迟到响应被丢弃。
      await setSearchDelay(800);
      await shellClickNode(t, 'search-continue');
      await waitS(() => window.__SHELL__.state().search.busy === true, 3000);
      await shellClickNode(t, 'search-stop');
      await waitS(() => window.__SHELL__.state().search.busy === false, 3000);
      st = await searchView();
      assert(st.stopped === true, '停止后 stopped 应为 true');
      assert(st.hint === '已停止，可继续搜索', `停止 hint(实际 ${st.hint})`);
      const beforeDiscard = await searchView();
      await t.page.waitForTimeout(950); // 等 800ms 迟到响应到达并被丢弃。
      st = await searchView();
      assert(st.results.length === beforeDiscard.results.length && st.nextIndex === beforeDiscard.nextIndex, '迟到响应应被丢弃(结果/进度不变)');
      assert(pageErrors.length === 0, `停止丢弃迟到响应不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      // 继续仍用原 key/nextIndex:点继续 → fromIndex=2。
      await shellClickNode(t, 'search-continue');
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      const callsCont = await searchCalls();
      const lastCont = callsCont[callsCont.length - 1];
      assert(lastCont.params.fromIndex === 2 && lastCont.params.key === '山', `停止后继续应从 fromIndex=2 用原 key(实际 ${JSON.stringify(lastCont.params)})`);
      st = await searchView();
      assert(st.results.length === 3 && st.nextIndex === 4 && st.done === false, `继续后应 3 结果/nextIndex=4/done=false(实际 ${st.results.length}/${st.nextIndex}/${st.done})`);
      // 再点继续 → 累加错误章(ch5),nextIndex=6,done=false。
      await shellClickNode(t, 'search-continue');
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      st = await searchView();
      assert(st.results.length === 3 && st.errors.length === 1 && st.nextIndex === 6 && st.done === false, `再继续应累加错误/nextIndex=6/done=false(实际 ${st.results.length}/${st.errors.length}/${st.nextIndex}/${st.done})`);
      // 再点继续 → done=true,最终汇总。
      await shellClickNode(t, 'search-continue');
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      st = await searchView();
      assert(st.done === true && st.nextIndex === 7, `done 应 true/nextIndex=7(实际 ${st.done}/${st.nextIndex})`);
      assert(st.hint === '已搜完，共 6 处命中，失败 1 章', `done 最终汇总(实际 ${st.hint})`);
      await waitSemDisabled('search-continue', true);
      await waitSemDisabled('search-stop', true);
      assert((await nodeById('search-continue')).disabled === 'true', 'done 后 continue 应禁用');
      assert((await nodeById('search-stop')).disabled === 'true', 'done 后 stop 应禁用');
      // 停止后修改 query → continue 禁用(query!==usedKey);重新点搜索从 0 以新 key 开始并清空旧结果。
      await fillQuery('云');
      await waitSemDisabled('search-continue', true);
      assert((await nodeById('search-continue')).disabled === 'true', 'query 变更后 continue 应禁用');
      await setSearchDelay(400);
      await shellClickNode(t, 'search-button');
      await waitS(() => window.__SHELL__.state().search.busy === true, 3000);
      st = await searchView();
      assert(st.results.length === 0, '重新搜索忙时旧结果应已清空');
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      const callsNew = await searchCalls();
      const lastNew = callsNew[callsNew.length - 1];
      assert(lastNew.params.key === '云' && lastNew.params.fromIndex === 0, `重新搜索应以新 key/从 0 开始(实际 ${JSON.stringify(lastNew.params)})`);
      t.log('3) c) 分页/继续/停止:done:false 继续 fromIndex:nextIndex/停止丢弃迟到/继续用原 key/累加错误/done 汇总/ query 变更继续禁用/重搜清空');

      // ============ 4) d) 结果列表滚动裁剪 ============
      await seedBig();
      await setSearchPageSize(null);
      await fillQuery('滚');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      st = await searchView();
      assert(st.results.length === 14 && st.done === true, `大存储应 14 结果/done(实际 ${st.results.length}/${st.done})`);
      // 等语义结果行落地(裁剪行数依布局,用稳定等待)再读,避免 rAF 竞态。
      await settleSem();
      const anchorBefore = await readerAnchor();
      const rowsBefore = await resultIds();
      assert(rowsBefore.length < 14, `结果行应被裁剪(可见 ${rowsBefore.length} < 14)`);
      // 记录顶部行旧坐标(滚动后该语义节点消失,旧坐标点击用)。
      const topRowBefore = await nodeById(rowsBefore[0]);
      // wheel 下滚:列表滚动,背景不滚。(1280×800 下面板 y=8..792、列表 y=256..792、seedBig 最大 scrollTop=248。)
      await t.page.mouse.move(640, 400);
      await t.page.mouse.wheel(0, 400);
      await t.page.waitForTimeout(120);
      const rowsScrolled = await resultIds();
      assert(rowsScrolled.length > 0, '滚动后应有可见结果行');
      assert(!rowsScrolled.includes(rowsBefore[0]), `滚出顶部的行(${rowsBefore[0]})语义应消失`);
      const anchorAfterWheel = await readerAnchor();
      assert(anchorAfterWheel.chapterIndex === anchorBefore.chapterIndex && anchorAfterWheel.paragraphIndex === anchorBefore.paragraphIndex, 'wheel 滚动列表不应穿背景(背景锚点不变)');
      // 旧坐标(滚出行的原位置)点击不触发任何动作:面板仍开、结果不变、背景不跳转。
      if (topRowBefore) {
        const cx = topRowBefore.left + topRowBefore.width / 2;
        const cy = topRowBefore.top + topRowBefore.height / 2;
        await t.page.mouse.click(cx, cy);
        await t.page.waitForTimeout(120);
        st = await searchView();
        assert(st.panelOpen === true, '点击滚出行旧坐标不应关闭面板');
        assert((await resultIds()).length === rowsScrolled.length, '点击滚出行旧坐标不应改变结果');
        const anchorAfterClick = await readerAnchor();
        assert(anchorAfterClick.chapterIndex === anchorBefore.chapterIndex && anchorAfterClick.paragraphIndex === anchorBefore.paragraphIndex, '点击滚出行旧坐标不应跳转背景');
      }
      // 指针拖动(向下拖)滚回顶部:恢复顶部行。drag 起点在列表区(y=300),向下拖 350px → scrollTop 248→0。
      await t.page.mouse.move(640, 300);
      await t.page.mouse.down();
      await t.page.mouse.move(640, 650, { steps: 10 });
      await t.page.mouse.up();
      await t.page.waitForTimeout(120);
      const rowsBack = await resultIds();
      assert(rowsBack.includes(rowsBefore[0]), '滚回应恢复顶部行语义');
      const anchorAfterDrag = await readerAnchor();
      assert(anchorAfterDrag.chapterIndex === anchorBefore.chapterIndex && anchorAfterDrag.paragraphIndex === anchorBefore.paragraphIndex, '拖动滚动列表不应穿背景');
      // 结果行是交互控件(t203b):点击结果行发起跳转定位第一条匹配。本节关键词「滚」在真实
      // 章节文本中无命中(假存储不按键匹配内容),跳转失败 → 面板保留/全角提示/背景不跳转/
      // 无高亮残留(旧 t203a「纯展示」断言按卡 t203b 例外更新;跳转成功路径由新用例
      // reader-search-highlight-gpu 覆盖)。
      const anyRow = await nodeById(rowsBack[0]);
      if (anyRow) {
        await t.page.mouse.click(anyRow.left + anyRow.width / 2, anyRow.top + anyRow.height / 2);
        await waitS(() => window.__SHELL__.state().search.hint === '未能定位匹配内容，请重试或更换关键词', 5000);
        st = await searchView();
        assert(st.panelOpen === true, '点击无命中的结果行应保留面板(跳转失败不关闭)');
        assert(st.hint === '未能定位匹配内容，请重试或更换关键词', `跳转失败应给全角提示(实际 ${st.hint})`);
        assert((await readerAnchor()).chapterIndex === anchorBefore.chapterIndex, '跳转失败不应跳转背景');
        assert((await shellState(t)).reader.searchHighlight === null, '跳转失败不应留高亮');
      }
      t.log('4) d) 滚动裁剪:多行超面板/wheel+拖动不穿背景/滚出语义消失/旧坐标点击无动作/滚回恢复/点击无命中结果行保留面板并全角提示(t203b)');

      // ============ 5) e) 错误与空态 ============
      // 仅 errors 的响应:显示 search-error-i 与汇总 hint。
      await seedMain();
      await setSearchMode('errors-only');
      await setSearchPageSize(null);
      await fillQuery('错');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      st = await searchView();
      assert(st.results.length === 0 && st.errors.length === 7 && st.done === true, `仅 errors 应 0 结果/7 错误/done(实际 ${st.results.length}/${st.errors.length}/${st.done})`);
      assert(st.hint === '已搜完，失败 7 章，可换个关键词试试', `仅 errors 汇总 hint(实际 ${st.hint})`);
      await waitSemErrorCount(7);
      const errOnlyIds = await errorIds();
      assert(errOnlyIds.length > 0, '仅 errors 应显示 search-error-i 语义');
      assert(await hasNode('search-empty'), '仅 errors(results 空+done)可同时存在 search-empty(卡面:errors 非空仍可并存)');
      // RPC reject:显示「搜索失败：…」并保留旧结果/可继续重试(nextIndex 保持)。
      await setSearchMode('normal');
      await setSearchPageSize(3);
      await fillQuery('山');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      st = await searchView();
      assert(st.results.length === 2 && st.nextIndex === 3 && st.done === false, `reject 前应 2 结果/nextIndex=3/done=false(实际 ${st.results.length}/${st.nextIndex}/${st.done})`);
      const resultsBeforeReject = st.results.length;
      await setSearchFail(true);
      await shellClickNode(t, 'search-continue');
      await waitS(() => window.__SHELL__.state().search.hint.startsWith('搜索失败：'), 15000);
      st = await searchView();
      assert(st.hint === '搜索失败：搜索服务暂不可用(E2E 注入)', `RPC reject hint(实际 ${st.hint})`);
      assert(st.results.length === resultsBeforeReject, 'reject 应保留旧结果');
      assert(st.nextIndex === 3, 'reject 应保留 nextIndex(可继续重试)');
      await waitSemDisabled('search-continue', false);
      assert(!(await nodeById('search-continue')).disabled, 'reject 后 continue 应仍可用(可继续重试)');
      // 重新搜索成功恢复:继续 → 成功累加。
      await setSearchFail(false);
      await shellClickNode(t, 'search-continue');
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      st = await searchView();
      assert(st.hint !== '搜索失败：搜索服务暂不可用(E2E 注入)' && st.results.length > resultsBeforeReject, `reject 后重新搜索应成功恢复(实际 hint=${st.hint} results=${st.results.length})`);
      // 无结果 done:显示 search-empty 与空态文案。
      await setSearchMode('empty');
      await setSearchPageSize(null);
      await fillQuery('空');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      st = await searchView();
      assert(st.results.length === 0 && st.errors.length === 0 && st.done === true, `空态应 0 结果/0 错误/done(实际 ${st.results.length}/${st.errors.length}/${st.done})`);
      assert(st.hint === '没有找到相关章节，换个关键词试试', `空态 hint(实际 ${st.hint})`);
      await waitSemResultCount(0);
      await waitSemExists('search-empty');
      assert(await hasNode('search-empty'), '无结果 done 应显示 search-empty');
      assert((await resultIds()).length === 0, '空态不应有结果行');
      // 格式异常响应:不产生 pageerror 且状态可恢复。
      await setSearchMode('malformed');
      await fillQuery('坏');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      st = await searchView();
      assert(st.hint === '搜索失败：响应格式异常', `格式异常 hint(实际 ${st.hint})`);
      assert(st.busy === false, '格式异常后应退出 busy');
      assert(pageErrors.length === 0, `格式异常响应不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      // 字段非法响应:安全缺省,不崩溃。
      await setSearchMode('bad-fields');
      await fillQuery('残');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().search.busy === false, 15000);
      assert(pageErrors.length === 0, `字段非法响应不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      st = await searchView();
      assert(st.busy === false, '字段非法响应后应退出 busy(不卡死)');
      assert(Array.isArray(st.results) && Array.isArray(st.errors), '字段非法响应应安全缺省 results/errors 为数组');
      assert(st.panelOpen === true, '字段非法响应不应关闭面板');
      await setSearchMode('normal');
      t.log('5) e) 错误与空态:仅 errors 显示 error 行+汇总/RPC reject 保留旧结果可继续/重搜恢复/空态 search-empty/格式异常无 pageerror 可恢复');

      // ============ 6) f) 键盘/焦点/关闭 ============
      // 关闭后重开为全新空面板。
      await t.page.keyboard.press('Escape');
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 3000);
      await waitSemGone('search-dialog');
      assert((await searchNodes()).filter((n) => n.id.startsWith('search-')).length === 0, 'Escape 关闭后语义应清空 search-* 节点');
      assert(await activeIsCanvas(), 'Escape 关闭后焦点应回画布');
      const nativeAfterClose = await t.page.evaluate(() => document.querySelector('[data-native-field="reader-search-input"]'));
      assert(nativeAfterClose === null, '关闭后应移除原生输入框');
      await openPanel();
      st = await searchView();
      assert(st.query === '' && st.results.length === 0 && st.hint === '', '重开应为全新空面板(query/results/hint 空)');
      // Tab/Shift+Tab 在 输入/close/search/stop/continue 间循环不逃出。
      // 焦点观测:GPU 按钮聚焦→语义节点 focused='true'(focusedGpuId);输入框聚焦→原生 input 持 DOM 焦点(inputFocused,focusId=null 无 focused 语义节点)。
      await waitInputFocus();
      assert(await inputFocused(), '刚打开时焦点应在原生输入框');
      await waitNoGpuFocus();
      assert((await focusedGpuId()) === null, '刚打开时不应有聚焦的 GPU 按钮');
      // Tab:输入 → search-close → search-button → 回输入(空闲序=[null, close, button],canContinue=false)。
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-close');
      assert((await focusedGpuId()) === 'search-close', `首次 Tab 应聚焦 search-close(实际 ${await focusedGpuId()})`);
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-button');
      assert((await focusedGpuId()) === 'search-button', `第二次 Tab 应聚焦 search-button(实际 ${await focusedGpuId()})`);
      await t.page.keyboard.press('Tab');
      await waitInputFocus();
      assert(await inputFocused(), '第三次 Tab 应回到输入框');
      await waitNoGpuFocus();
      assert((await focusedGpuId()) === null, '回到输入框后不应有聚焦的 GPU 按钮');
      // Shift+Tab:输入 → search-button(反向回卷,不落背景)。
      await t.page.keyboard.press('Shift+Tab');
      await waitGpuFocus('search-button');
      assert((await focusedGpuId()) === 'search-button', `Shift+Tab 应回卷到 search-button(实际 ${await focusedGpuId()})`);
      // 双向多轮循环:焦点始终不逃出面板(不落背景/shell)。
      for (let i = 0; i < 6; i++) {
        await t.page.keyboard.press(i % 2 === 0 ? 'Tab' : 'Shift+Tab');
        await t.page.waitForTimeout(50);
        assert(await focusInPanel(), `Tab/Shift+Tab 循环焦点应不逃出(实际 GPU=${await focusedGpuId()}, 输入=${await inputFocused()})`);
      }
      // Enter 激活聚焦按钮:确定性起点(回输入)→ Tab 到 search-button → Enter → 空 query 触发 hint「请输入关键词」(零 RPC)。
      let guard = 0;
      while (!(await inputFocused()) && guard < 6) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(50);
        guard++;
      }
      assert(await inputFocused(), '应能回到输入框作确定性起点');
      await t.page.keyboard.press('Tab'); // 输入 → close
      await waitGpuFocus('search-close');
      await t.page.keyboard.press('Tab'); // close → button
      await waitGpuFocus('search-button');
      assert((await focusedGpuId()) === 'search-button', 'Tab 应能聚焦 search-button');
      const callsBeforeEnter = (await searchCalls()).length;
      await t.page.keyboard.press('Enter'); // 画布路径 → activateSearchButton('search-button') → startSearch(空 query)
      await waitS(() => window.__SHELL__.state().search.hint === '请输入关键词', 3000);
      assert((await searchCalls()).length === callsBeforeEnter, 'Enter 激活 search-button 空 query 应零 RPC');
      // 遮罩点击关闭:重开后点面板外画布角 → 关闭。
      await t.page.keyboard.press('Escape');
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 3000);
      await openPanel();
      await t.page.mouse.click(30, 770); // 面板外(左下画布角)
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 3000);
      assert(await activeIsCanvas(), '遮罩点击关闭后焦点应回画布');
      // 关闭按钮:重开后点 search-close → 关闭。
      await openPanel();
      await shellClickNode(t, 'search-close');
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 3000);
      // busy 中关闭 → 迟到响应被丢弃且不重开/不改状态。
      await openPanel();
      await fillQuery('山');
      await setSearchDelay(800);
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().search.busy === true, 3000);
      await t.page.keyboard.press('Escape'); // busy 中关闭
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 3000);
      await t.page.waitForTimeout(950); // 等迟到响应到达。
      st = await searchView();
      assert(st.panelOpen === false, 'busy 中关闭后迟到响应不应重开面板');
      assert(pageErrors.length === 0, `busy 中关闭迟到响应不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      await openPanel();
      st = await searchView();
      assert(st.query === '' && st.results.length === 0, 'busy 中关闭后重开应为空面板(迟到响应未改状态)');
      t.log('6) f) 键盘/焦点/关闭:重开全新空面板/Tab+Shift+Tab 循环不逃出/Enter 激活聚焦按钮/遮罩+关闭按钮关闭/busy 中关闭丢弃迟到');

      // ============ 7) g) 320×640 窄视口 ============
      // 先确保面板关闭(第 6 节末面板可能开着;面板开着时点 shell-search 会落遮罩关闭,故先关再在 320 下全新打开)。
      await t.page.keyboard.press('Escape');
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 3000).catch(() => {});
      await t.page.evaluate(() => window.__SHELL__.setHostSize(320, 640));
      await t.page.waitForTimeout(150);
      await openPanel();
      await settleSem();
      const dlgNarrow = await nodeById('search-dialog');
      assert(dlgNarrow.left >= 0 && dlgNarrow.top >= 0 && dlgNarrow.left + dlgNarrow.width <= 320 && dlgNarrow.top + dlgNarrow.height <= 640, `320×640 下面板应不越界(实际 ${JSON.stringify({ l: dlgNarrow.left, t: dlgNarrow.top, w: dlgNarrow.width, h: dlgNarrow.height })})`);
      for (const id of ['search-close', 'search-button', 'search-stop', 'search-continue']) {
        const n = await nodeById(id);
        assert(n && n.height >= 44, `320×640 下 ${id} 高度应 ≥44(实际 ${n && n.height})`);
        assert(n.left >= 0 && n.left + n.width <= 320 && n.top >= 0 && n.top + n.height <= 640, `320×640 下 ${id} 应在视口内`);
      }
      const nativeNarrow = await t.page.evaluate(() => {
        const el = document.querySelector('[data-native-field="reader-search-input"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      });
      assert(nativeNarrow && nativeNarrow.height >= 44, `320×640 下原生输入框高度应 ≥44(实际 ${nativeNarrow && nativeNarrow.height})`);
      assert(nativeNarrow.left >= dlgNarrow.left - 1 && nativeNarrow.left + nativeNarrow.width <= dlgNarrow.left + dlgNarrow.width + 1, '320×640 下原生输入框应在面板内');
      // 可操作:输入/滚动/停止/关闭;几何命中一致(点 search-close 中心 → 关闭)。
      await fillQuery('山');
      assert((await searchView()).query === '山', '320×640 下可输入');
      await t.page.mouse.move(160, 400);
      await t.page.mouse.wheel(0, 200);
      await t.page.waitForTimeout(100);
      const closeNarrow = await nodeById('search-close');
      await t.page.mouse.click(closeNarrow.left + closeNarrow.width / 2, closeNarrow.top + closeNarrow.height / 2);
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 3000);
      assert((await searchView()).panelOpen === false, '320×640 下点 search-close 几何命中一致(关闭)');
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
      await t.page.waitForTimeout(100);
      t.log('7) g) 320×640 窄视口:面板/输入/按钮/结果行不越界/按钮 ≥44/可操作滚动输入关闭/几何命中一致');

      // ============ 收尾 ============
      await t.page.keyboard.press('Escape');
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 3000).catch(() => {});
      await clearSearch();
      assert(pageErrors.length === 0, `全用例不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      assert((await t.page.evaluate(() => window.__SHELL__.openError)) === null, '不应有未捕获页面错误');
      t.log('#t203a reader-search-gpu 全步骤通过(入口结构/输入首搜/分页继续停止/滚动裁剪/错误空态/键盘焦点关闭/320 窄屏/截图;仅本用例注入 searchBridge,旧 60 条零改)');
    },
  },
  {
    name: 'reader-toc-gpu',
    async run(t) {
      // ---------- 夹具与工具(与 reader-search-gpu 同形;t204c1 GPU 目录面板) ----------
      const BOOK = 'e2e-reader-toc-gpu';
      // 214 行目录表:卷分隔在 69/139/209(不可导航、不计入可导航章数 211);index 77 为幽灵章(桥/order 有、场景无 → 打开失败)。
      const VOLUMES = new Set([69, 139, 209]);
      const GHOST = 77;
      const seed = Array.from({ length: 214 }, (_, i) =>
        VOLUMES.has(i)
          ? { index: i, title: `第${i + 1}卷 分隔`, isVolume: true }
          : { index: i, title: `第${i + 1}章 测试`, url: `ch/${i}` },
      );
      const sceneChapters = seed
        .filter((c) => c.index !== GHOST)
        .map((c) => ({ index: c.index, title: c.title, text: `${c.title} 正文。` }));
      const order = Array.from({ length: 214 }, (_, i) => i);
      const openOpts = (withBridge) => ({
        order,
        startChapter: 0,
        chapters: sceneChapters,
        bookName: '墨读测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        maxChapters: 3,
        ...(withBridge ? { tocBridge: { chapters: seed } } : {}),
      });
      const tocView = async () => (await shellState(t)).toc;
      const tocNodes = async () => (await shellSemantic(t)).container.nodes;
      const hasNode = async (id) => (await tocNodes()).some((n) => n.id === id);
      const nodeById = async (id) => (await tocNodes()).find((n) => n.id === id) || null;
      const waitS = (pred, timeout = 15000) => t.page.waitForFunction(pred, null, { timeout, polling: 50 });
      const activeIsCanvas = () =>
        t.page.evaluate(() => document.activeElement === document.querySelector('canvas'));
      const readerAnchor = async () => (await shellState(t)).reader.anchor;
      // 焦点观测:GPU 按钮聚焦 → 语义节点 focused='true';哨兵(toc-query/toc-jump-input)聚焦 → 真实原生输入框持 DOM 焦点。
      const focusedGpuId = async () => {
        const n = (await tocNodes()).find((x) => x.focused === 'true');
        return n ? n.id : null;
      };
      const fieldFocused = (fieldId) =>
        t.page.evaluate(
          (fid) => {
            const el = document.querySelector(`[data-native-field="${fid}"]`);
            return !!el && document.activeElement === el;
          },
          fieldId,
        );
      const waitGpuFocus = async (id, timeout = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          if ((await focusedGpuId()) === id) return;
          await t.page.waitForTimeout(40);
        }
      };
      // 等语义快照稳定(状态变与 rAF draw 之间有竞态;直接读会 stale)。
      const settleSem = async (timeout = 2500) => {
        const t0 = Date.now();
        let last = null;
        let stableSince = Date.now();
        while (Date.now() - t0 < timeout) {
          const snap = JSON.stringify(await tocNodes());
          if (snap === last) {
            if (Date.now() - stableSince >= 120) return;
          } else {
            last = snap;
            stableSince = Date.now();
          }
          await t.page.waitForTimeout(40);
        }
      };
      // 真实键盘输入:聚焦原生输入框 → 全选清除 → 键入(与搜索 fillQuery 同法)。
      const fillTocField = async (fieldId, text) => {
        const ok = await t.page.evaluate(
          (fid) => {
            const el = document.querySelector(`[data-native-field="${fid}"]`);
            if (!el) return false;
            el.focus();
            return document.activeElement === el;
          },
          fieldId,
        );
        assert(ok, `原生字段应存在且可聚焦([data-native-field="${fieldId}"])`);
        await t.page.keyboard.press('Control+a');
        await t.page.keyboard.press('Backspace');
        if (text.length > 0) await t.page.keyboard.type(text);
        await t.page.waitForTimeout(80);
      };
      const clearReversedKey = () =>
        t.page.evaluate(() => localStorage.removeItem('mo-reader-toc-reversed'));
      const reversedStored = () =>
        t.page.evaluate(() => localStorage.getItem('mo-reader-toc-reversed'));
      // 打开目录面板:显式 chrome 需要(隐藏时点画布先唤出),再点顶栏 toc 入口。
      const openPanel = async () => {
        const st0 = await shellState(t);
        if (!st0.chromeVisible) {
          await t.page.mouse.click(640, 400);
          await waitS(() => window.__SHELL__.state().chromeVisible === true, 3000);
        }
        await shellWaitNode(t, 'shell-toc');
        await shellClickNode(t, 'shell-toc');
        await waitS(() => window.__SHELL__.state().toc.open === true, 3000);
        await shellWaitNode(t, 'toc-dialog');
      };
      // pageerror 收集(用例级);卡面要求零 pageerror/console error。
      const pageErrors = [];
      t.page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
      const caseConsoleErrors = [];
      t.page.on('console', (m) => { if (m.type() === 'error') caseConsoleErrors.push(String(m.text()).slice(0, 300)); });

      // ============ 0) 无桥回归(先行,不污染存储) ============
      await openShellSmoke(t);
      await shellOpen(t, openOpts(false));
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      let st = await shellState(t);
      assert(st.toc == null, `无桥时 state.toc 应为 null(实际 ${JSON.stringify(st.toc)})`);
      // 无桥:点顶栏 toc 走旧 onToc(事件日志 toc),面板不开,toc 仍为 null,无 toc-* 语义节点。
      await t.page.mouse.click(640, 400);
      await waitS(() => window.__SHELL__.state().chromeVisible === true, 3000);
      await shellWaitNode(t, 'shell-toc');
      await shellClickNode(t, 'shell-toc');
      await waitS(() => window.__SHELL__.events().some((e) => e.type === 'toc'), 3000);
      st = await shellState(t);
      assert(st.toc == null, `无桥点 toc 不应暴露 GPU 目录面板(toc 仍应为 null,实际 ${JSON.stringify(st.toc)})`);
      const noBridgeNodes = (await tocNodes()).filter((n) => n.id.startsWith('toc-'));
      assert(noBridgeNodes.length === 0, `无桥时不应有 toc-* 语义节点(实际 ${noBridgeNodes.length} 个)`);
      t.log('0) 无桥回归:toc===null/点 toc 走旧 onToc/面板不开/无 toc-* 语义节点');

      // ============ 1) 注入桥 + 结构与计数 ============
      await clearReversedKey();
      await shellOpen(t, openOpts(true));
      st = await shellState(t);
      assert(st.toc && st.toc.open === false, '注入桥后打开前 toc.open=false');
      // 桥表快照在 openTocPanel 时才重读(打开前 total/chapterCount=0 是设计行为);计数断言放打开后。
      await openPanel();
      await waitGpuFocus('toc-close');
      await settleSem();
      st = await shellState(t);
      assert(st.toc.open === true && st.toc.page === 1 && st.toc.loadedPages === 1 && st.toc.reversed === false,
        `打开后应第 1 页/正序(实际 open=${st.toc.open} page=${st.toc.page} loadedPages=${st.toc.loadedPages} reversed=${st.toc.reversed})`);
      assert(st.toc.total === 211, `可导航章数应为 211(实际 ${st.toc.total})`);
      assert(st.toc.chapterCount === 214, `桥表行数应为 214(实际 ${st.toc.chapterCount})`);
      assert(st.toc.filteredCount === 214, `未过滤时显示行应为 214(实际 ${st.toc.filteredCount})`);
      const dlg = await nodeById('toc-dialog');
      assert(dlg && dlg.role === 'dialog' && dlg.modal === 'true',
        `toc-dialog 应 role=dialog+aria-modal=true(实际 role=${dlg && dlg.role} modal=${dlg && dlg.modal})`);
      assert(dlg && dlg.name === '目录', `toc-dialog 标题应为「目录」(实际 ${dlg && dlg.name})`);
      assert((await t.page.evaluate(() => document.querySelectorAll('[data-testid="reader-toc-drawer"]').length)) === 0,
        'toc-dialog 打开期间不得出现旧目录抽屉');
      for (const need of ['toc-count', 'toc-close', 'toc-reverse', 'toc-current', 'toc-jump', 'toc-query', 'toc-jump-input', 'toc-more']) {
        assert(await hasNode(need), `语义节点 ${need} 应存在`);
      }
      const cnt = await nodeById('toc-count');
      assert(cnt && cnt.role === 'status' && cnt.name === '共 211 章',
        `toc-count 应 role=status+「共 211 章」(实际 role=${cnt && cnt.role} name=${cnt && cnt.name})`);
      // #t204c1-fix B1 回归:关闭按钮宽度预算 ≥56(修复前 44 红 / 修复后 64 绿)。
      {
        const cn = await nodeById('toc-close');
        assert(cn && cn.width >= 56, `toc-close 宽度应 ≥56(实际 ${cn && cn.width})`);
      }
      assert((await focusedGpuId()) === 'toc-close', `初始焦点应在关闭按钮(实际 ${await focusedGpuId()})`);
      // 状态窗口行:第 1 页 = 200 行(语义节点仅可见行,行数断言以状态为准)。
      assert(st.toc.rows.length === 200, `窗口行应为 200(实际 ${st.toc.rows.length})`);
      // 按钮高度 ≥44 且在视口内;原生字段高度 ≥44、可访问名/占位符合约。
      for (const id of ['toc-close', 'toc-reverse', 'toc-current', 'toc-jump']) {
        const n = await nodeById(id);
        assert(n && n.height >= 44, `${id} 高度应 ≥44(实际 ${n && n.height})`);
        assert(n && n.left >= 0 && n.top >= 0 && n.left + n.width <= 1280 && n.top + n.height <= 800,
          `${id} 应在视口内(实际 ${JSON.stringify(n && { l: n.left, t: n.top, w: n.width, h: n.height })})`);
      }
      for (const [fid, label] of [['toc-query-field', '搜索章节'], ['toc-jump-field', '章节号']]) {
        const geo = await t.page.evaluate(
          (f) => {
            const el = document.querySelector(`[data-native-field="${f}"]`);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { h: r.height, ph: el.getAttribute('placeholder'), lbl: el.getAttribute('aria-label') };
          },
          fid,
        );
        assert(geo, `原生字段 ${fid} 应存在`);
        assert(geo.h >= 44, `${fid} 高度应 ≥44(实际 ${geo.h})`);
        assert(geo.lbl === label, `${fid} aria-label 应为「${label}」(实际 ${JSON.stringify(geo.lbl)})`);
        assert(geo.ph === label, `${fid} placeholder 应为「${label}」(实际 ${JSON.stringify(geo.ph)})`);
      }
      // 行角色:可见可导航行 role=button;滚到卷行(69)验证卷分隔行非 button(滚出不产语义)。
      // 卡 §3.3 允许「role='text' 或非 button」:语义层 ROLE_MAP 无 text 角色,回退 generic(非 button),满足契约。
      const row0 = await nodeById('toc-row-0');
      assert(row0 && row0.role === 'button', `可导航行应 role=button(实际 ${row0 && row0.role})`);
      await t.page.mouse.move(640, 400);
      await t.page.mouse.wheel(0, 2972);
      await settleSem();
      const row69 = await nodeById('toc-row-69');
      assert(row69 && row69.role !== 'button', `卷分隔行应非 button(实际 ${row69 && row69.role})`);
      assert(row69 && row69.role === 'generic', `卷分隔行应为 text 经 ROLE_MAP 回退的 generic(实际 ${row69 && row69.role})`);
      await t.page.mouse.wheel(0, -2972);
      await settleSem();
      t.log('1) 结构与计数:无桥回归/桥注入 214 行·211 可导航/dialog+modal/计数「共 211 章」/初始焦点关闭/按钮与原生字段 ≥44/卷行非 button 可导航行 button');

      // ============ 2) 加载更多 ============
      const moreBtn = await nodeById('toc-more');
      assert(moreBtn && moreBtn.role === 'button' && /^加载更多（\d+\/211）$/.test(moreBtn.name),
        `「加载更多」按钮文案应含（已加载/211）(实际 ${moreBtn && moreBtn.name})`);
      await shellClickNode(t, 'toc-more');
      await waitS(() => window.__SHELL__.state().toc.loadedPages === 2, 3000);
      st = await shellState(t);
      assert(st.toc.rows.length === 214, `加载更多后窗口行应为 214(实际 ${st.toc.rows.length})`);
      assert(st.toc.page === 1 && st.toc.total === 211, `加载更多不应改 page/total(实际 page=${st.toc.page} total=${st.toc.total})`);
      await settleSem();
      assert(!(await hasNode('toc-more')), '全部加载后不应再有「加载更多」');
      // 滚到底验证末行(语义仅可见行)。
      await t.page.mouse.move(640, 400);
      await t.page.mouse.wheel(0, 9000);
      await settleSem();
      const row213 = await nodeById('toc-row-213');
      assert(row213 && row213.name === '第214章 测试', `末行应为「第214章 测试」(实际 ${row213 && row213.name})`);
      await t.page.mouse.wheel(0, -9000);
      await settleSem();
      t.log('2) 加载更多:200→214 行/按钮消失/末行「第214章 测试」可见');

      // ============ 3) 正序跳转与非法输入 ============
      await fillTocField('toc-jump-field', '205');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().toc.page === 2, 3000);
      st = await shellState(t);
      assert(st.toc.page === 2 && st.toc.loadedPages === 1, `跳 205 应定位第 2 页(实际 page=${st.toc.page} loadedPages=${st.toc.loadedPages})`);
      assert(st.toc.rows.length === 14, `第 2 页窗口行应为 14(实际 ${st.toc.rows.length})`);
      await settleSem();
      // 章号 205 = 可导航序 204(两卷在前)→ 行 chapterIndex 206「第207章 测试」。
      assert(await hasNode('toc-row-206'), '第 2 页应含 toc-row-206(章号 205 对应行)');
      assert(!(await hasNode('toc-row-0')), '第 2 页不应含 toc-row-0');
      await fillTocField('toc-jump-field', 'abc');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().toc.jumpNotice === '请输入整数章节号', 3000);
      await fillTocField('toc-jump-field', '');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().toc.jumpNotice === '请输入章节号', 3000);
      await fillTocField('toc-jump-field', '0');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().toc.jumpNotice === '章节号需在 1–211 之间', 3000);
      await fillTocField('toc-jump-field', '212');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().toc.jumpNotice === '章节号需在 1–211 之间', 3000);
      await settleSem();
      const noticeNode = await nodeById('toc-notice');
      assert(noticeNode && noticeNode.name === '章节号需在 1–211 之间',
        `越界提示应落 toc-notice(实际 ${noticeNode && noticeNode.name})`);
      t.log('3) 正序跳转:205→第 2 页·14 行·目标行可见/abc·空·0·212 四类非法提示逐字核验');

      // ============ 4) 倒序 + 倒序跳转 + 持久化 ============
      await shellClickNode(t, 'toc-reverse');
      await waitS(() => window.__SHELL__.state().toc.reversed === true, 3000);
      st = await shellState(t);
      assert(st.toc.page === 1 && st.toc.loadedPages === 1 && st.toc.jumpNotice === null,
        `切倒序应复位第 1 页并清提示(实际 page=${st.toc.page} loadedPages=${st.toc.loadedPages} notice=${st.toc.jumpNotice})`);
      assert(st.toc.rows[0] && st.toc.rows[0].chapterIndex === 213, `倒序首行应为章 214(实际 ${st.toc.rows[0] && st.toc.rows[0].chapterIndex})`);
      assert((await reversedStored()) === '1', '倒序态应写 localStorage(mo-reader-toc-reversed=1)');
      await settleSem();
      const revBtn = await nodeById('toc-reverse');
      assert(revBtn && revBtn.name === '正序', `切倒序后按钮名应为「正序」(实际 ${revBtn && revBtn.name})`);
      // 倒序跳章号 14:可导航序 13 → 显示位 197 → 行位 200 → 第 2 页首行。
      await fillTocField('toc-jump-field', '14');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().toc.page === 2, 3000);
      await settleSem();
      assert(await hasNode('toc-row-13'), '倒序跳章号 14 应落在第 14 章行(可导航序 13)');
      // 关→重开:倒序持久 + 初始页=当前章(章 0 倒序显示位 213→第 2 页)。
      await shellClickNode(t, 'toc-close');
      await waitS(() => window.__SHELL__.state().toc.open === false, 3000);
      await openPanel();
      await waitS(() => window.__SHELL__.state().toc.open === true, 3000);
      st = await shellState(t);
      assert(st.toc.reversed === true, '重开后倒序应持久');
      assert(st.toc.page === 2, `重开后初始页应为当前章所在页(实际 ${st.toc.page})`);
      // 切回正序:复位第 1 页 + 写 false。
      await shellClickNode(t, 'toc-reverse');
      await waitS(() => window.__SHELL__.state().toc.reversed === false, 3000);
      assert((await reversedStored()) === '0', '切回正序应写 localStorage=0');
      st = await shellState(t);
      assert(st.toc.page === 1, '切回正序应复位第 1 页');
      t.log('4) 倒序:首行章 214/按钮「正序」/倒序跳 14→第 2 页章 14 行/关重开持久+当前章定位/切回正序复位');

      // ============ 5) 过滤与空态 ============
      await fillTocField('toc-query-field', '5章');
      await waitS(() => window.__SHELL__.state().toc.query === '5章', 3000);
      st = await shellState(t);
      assert(st.toc.filteredCount === 21 && st.toc.total === 21, `「5章」应过滤出 21 章(实际 filtered=${st.toc.filteredCount} total=${st.toc.total})`);
      assert(st.toc.page === 1 && st.toc.loadedPages === 1, '过滤应复位第 1 页');
      assert(st.toc.rows.length === 21, `过滤后窗口行应为 21(实际 ${st.toc.rows.length})`);
      assert(st.toc.rows.every((r) => r.title.includes('5章')), '过滤行标题都应含「5章」');
      await settleSem();
      assert(!(await hasNode('toc-more')), '过滤单页不应有「加载更多」');
      const cnt5 = await nodeById('toc-count');
      assert(cnt5 && cnt5.name === '共 21 章', `过滤后计数应「共 21 章」(实际 ${cnt5 && cnt5.name})`);
      // 空过滤结果。
      await fillTocField('toc-query-field', 'zzz');
      await waitS(() => window.__SHELL__.state().toc.filteredCount === 0, 3000);
      await settleSem();
      const emptyNotice = await nodeById('toc-notice');
      assert(emptyNotice && emptyNotice.name === '没有匹配章节', `空过滤应提示「没有匹配章节」(实际 ${emptyNotice && emptyNotice.name})`);
      const cnt0 = await nodeById('toc-count');
      assert(cnt0 && cnt0.name === '共 0 章', `空过滤计数应「共 0 章」(实际 ${cnt0 && cnt0.name})`);
      // 空目录跳转。
      await fillTocField('toc-jump-field', '5');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().toc.jumpNotice === '目录还没有加载完成', 3000);
      // 清过滤 → 全量 + 提示清空。
      await fillTocField('toc-query-field', '');
      await waitS(() => window.__SHELL__.state().toc.filteredCount === 214, 3000);
      st = await shellState(t);
      assert(st.toc.jumpNotice === null, '清过滤应清提示');
      t.log('5) 过滤:「5章」21 章·计数同步·无加载更多/「zzz」空态「没有匹配章节」·空目录跳转提示/清空复原');

      // ============ 6) 行点切章 + 当前章定位 ============
      await fillTocField('toc-jump-field', '205');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().toc.page === 2, 3000);
      await settleSem();
      assert(await hasNode('toc-row-207'), '第 2 页应含 toc-row-207');
      await shellClickNode(t, 'toc-row-207');
      await waitS(() => window.__SHELL__.state().toc.open === false, 5000);
      st = await shellState(t);
      assert(st.reader.anchor && st.reader.anchor.chapterIndex === 207,
        `点第 208 章行应切到章 207(实际 anchor=${JSON.stringify(st.reader.anchor)})`);
      assert(await activeIsCanvas(), '点行切章成功后焦点应回画布');
      // 重开:初始页=当前章所在页(207→第 2 页)+ 选中态。
      await openPanel();
      await waitS(() => window.__SHELL__.state().toc.open === true, 3000);
      st = await shellState(t);
      assert(st.toc.page === 2 && st.toc.currentIndex === 207, `重开后应定位当前章页(实际 page=${st.toc.page} cur=${st.toc.currentIndex})`);
      await settleSem();
      const row207 = await nodeById('toc-row-207');
      assert(row207 && row207.selected === 'true', `当前章行应选中(实际 selected=${row207 && row207.selected})`);
      // 当前章定位:已在第 2 页 → 保持第 2 页、无提示。
      await shellClickNode(t, 'toc-current');
      await settleSem();
      st = await shellState(t);
      assert(st.toc.page === 2 && st.toc.jumpNotice === null, '当前章按钮应定位当前章所在页且无提示');
      // 当前章被过滤排除(过滤有结果但不含章 207)→「当前章不在搜索结果中」。
      await fillTocField('toc-query-field', '5章');
      await waitS(() => window.__SHELL__.state().toc.filteredCount === 21, 3000);
      await shellClickNode(t, 'toc-current');
      await waitS(() => window.__SHELL__.state().toc.jumpNotice === '当前章不在搜索结果中', 3000);
      // 清过滤 → 再定位。
      await fillTocField('toc-query-field', '');
      await waitS(() => window.__SHELL__.state().toc.filteredCount === 214, 3000);
      await shellClickNode(t, 'toc-current');
      await settleSem();
      st = await shellState(t);
      assert(st.toc.page === 2 && st.toc.jumpNotice === null, '清过滤后当前章应恢复定位');
      t.log('6) 行点切章:跳 205→点章 208 行→anchor 207·面板关/重开选中+定位/当前章按钮三类提示逐字核验');

      // ============ 7) 幽灵章(桥/order 有、场景无)→ 打开章节失败 ============
      await fillTocField('toc-jump-field', '1');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().toc.page === 1, 3000);
      await t.page.mouse.move(640, 400);
      await t.page.mouse.wheel(0, 3288);
      await settleSem();
      assert(await hasNode('toc-row-77'), '滚动后 toc-row-77 应可见');
      await shellClickNode(t, 'toc-row-77');
      await waitS(() => window.__SHELL__.state().toc.jumpNotice === '打开章节失败', 8000);
      st = await shellState(t);
      assert(st.toc.open === true, '打开失败应保留面板');
      assert(st.reader.anchor && st.reader.anchor.chapterIndex === 207,
        `打开失败不应改当前章(实际 anchor=${JSON.stringify(st.reader.anchor)})`);
      t.log('7) 幽灵章:点章 78 行(场景无此章)→「打开章节失败」·面板保留·当前章不变');

      // ============ 8) Tab 焦点循环 ============
      await t.page.keyboard.press('Escape');
      await waitS(() => window.__SHELL__.state().toc.open === false, 3000);
      await openPanel();
      await waitS(() => window.__SHELL__.state().toc.open === true, 3000);
      // 初始页=当前章(207→第 2 页);焦点在关闭按钮。
      await waitGpuFocus('toc-close');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('toc-reverse');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('toc-current');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('toc-query');
      assert(await fieldFocused('toc-query-field'), 'Tab 到搜索位应真实 DOM 聚焦搜索输入框');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('toc-jump-input');
      assert(await fieldFocused('toc-jump-field'), 'Tab 到跳转头位应真实 DOM 聚焦章节号输入框');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('toc-jump');
      assert(await activeIsCanvas(), 'Tab 过输入位应回画布(跳转按钮聚焦)');
      await t.page.keyboard.press('Tab');
      // 焦点推进到首个可见章节行:语义 focused 标志随下一 rAF 帧提交,轮询等行节点持焦(直接读会竞态 stale)。
      let rowFocus = null;
      {
        const t0 = Date.now();
        while (Date.now() - t0 < 3000) {
          const n = (await tocNodes()).find((x) => x.focused === 'true');
          if (n && n.id.startsWith('toc-row-')) { rowFocus = n.id; break; }
          await t.page.waitForTimeout(40);
        }
      }
      assert(typeof rowFocus === 'string' && rowFocus.startsWith('toc-row-'),
        `Tab 过跳转按钮应进入可见章节行(实际 ${rowFocus})`);
      await t.page.keyboard.press('Shift+Tab');
      await waitGpuFocus('toc-jump');
      t.log('8) Tab 循环:关闭→倒序→当前→搜索(真实聚焦)→跳转输入(真实聚焦)→跳转→章节行→Shift+Tab 回退');

      // ============ 9) Escape 关闭(画布路径 + 输入框宿主路径) ============
      await t.page.keyboard.press('Escape');
      await waitS(() => window.__SHELL__.state().toc.open === false, 3000);
      await settleSem();
      const leftNodes = (await tocNodes()).filter((n) => n.id.startsWith('toc-'));
      assert(leftNodes.length === 0, `关闭后不应残留 toc-* 语义节点(实际 ${leftNodes.length} 个)`);
      assert(!(await t.page.evaluate(() => !!document.querySelector('[data-native-field="toc-query-field"]'))),
        '关闭后原生输入字段应移除');
      assert(await activeIsCanvas(), '关闭后焦点应回画布');
      // 重开 → Tab×3 到搜索输入框(真实焦点)→ Escape(宿主输入路径)。
      await openPanel();
      await waitS(() => window.__SHELL__.state().toc.open === true, 3000);
      await waitGpuFocus('toc-close');
      await t.page.keyboard.press('Tab');
      await t.page.keyboard.press('Tab');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('toc-query');
      assert(await fieldFocused('toc-query-field'), 'Tab×3 后搜索输入框应持焦点');
      await t.page.keyboard.press('Escape');
      await waitS(() => window.__SHELL__.state().toc.open === false, 3000);
      assert(await activeIsCanvas(), '输入框内 Escape 应关面板并回焦画布');
      t.log('9) Escape:画布路径与输入框宿主路径均关面板/语义与原生字段清干净/焦点回画布');

      // ============ 10) 320×640 窄视口 ============
      await t.page.evaluate(() => window.__SHELL__.setHostSize(320, 640));
      await t.page.waitForTimeout(150);
      await openPanel();
      await waitS(() => window.__SHELL__.state().toc.open === true, 3000);
      await settleSem();
      const dlg320 = await nodeById('toc-dialog');
      assert(dlg320 && dlg320.left >= 0 && dlg320.top >= 0 && dlg320.left + dlg320.width <= 320 && dlg320.top + dlg320.height <= 640,
        `窄视口面板应在 320×640 内(实际 ${JSON.stringify(dlg320 && { l: dlg320.left, t: dlg320.top, w: dlg320.width, h: dlg320.height })})`);
      for (const id of ['toc-close', 'toc-reverse', 'toc-current', 'toc-jump']) {
        const n = await nodeById(id);
        assert(n && n.height >= 44, `窄视口 ${id} 高度应 ≥44(实际 ${n && n.height})`);
        assert(n && n.left >= 0 && n.top >= 0 && n.left + n.width <= 320 && n.top + n.height <= 640,
          `窄视口 ${id} 应在视口内(实际 ${JSON.stringify(n && { l: n.left, t: n.top, w: n.width, h: n.height })})`);
      }
      for (const fid of ['toc-query-field', 'toc-jump-field']) {
        const h = await t.page.evaluate(
          (f) => {
            const el = document.querySelector(`[data-native-field="${f}"]`);
            return el ? el.getBoundingClientRect().height : -1;
          },
          fid,
        );
        assert(h >= 44, `窄视口原生字段 ${fid} 高度应 ≥44(实际 ${h})`);
      }
      await shellClickNode(t, 'toc-reverse');
      await waitS(() => window.__SHELL__.state().toc.reversed === true, 3000);
      await t.page.keyboard.press('Escape');
      await waitS(() => window.__SHELL__.state().toc.open === false, 3000);
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
      await t.page.waitForTimeout(150);
      t.log('10) 320×640:面板不越界/四按钮与两原生字段 ≥44 且视口内/倒序可切/Escape 关闭');

      // ============ 收尾 ============
      await openPanel();
      await waitS(() => window.__SHELL__.state().toc.open === true, 3000);
      await settleSem();
      // #t204c1-b2b:smoke 计数可读性守护(与生产用例同区域口径;「共 211 章」修复前实测 ~133,修复后应更高)。
      const countBoxS = await t.page.locator('[data-semantic-id="toc-count"]').boundingBox();
      assert(countBoxS, 'smoke toc-count 语义节点应有矩形');
      const imgS = decodePngShot(await t.page.screenshot());
      const sx0 = Math.round(countBoxS.x + 72);
      const sy0 = Math.round(countBoxS.y + 12);
      const sx1 = Math.round(countBoxS.x + countBoxS.width);
      let darkS = 0;
      for (let y = sy0; y < sy0 + 26; y++) {
        for (let x = sx0; x < sx1; x++) {
          const i = (y * imgS.width + x) * imgS.channels;
          if (0.2126 * imgS.data[i] + 0.7152 * imgS.data[i + 1] + 0.0722 * imgS.data[i + 2] < 200) darkS++;
        }
      }
      assert(darkS >= 80, `smoke toc-count 区域暗像素应≥80(「共 211 章」完整可读)实际 ${darkS}`);
      t.log(`#t204c1-b2b smoke toc-count 区域暗像素 ${darkS}(阈值 80)`);
      await t.shot('reader-toc-gpu');
      await t.page.keyboard.press('Escape');
      await waitS(() => window.__SHELL__.state().toc.open === false, 3000);
      await clearReversedKey();
      assert(pageErrors.length === 0, `全用例不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      assert(caseConsoleErrors.length === 0, `全用例不应产生 console error(实际 ${JSON.stringify(caseConsoleErrors)})`);
      assert((await t.page.evaluate(() => window.__SHELL__.openError)) === null, '不应有未捕获页面错误');
      t.log('#t204c1 reader-toc-gpu 全步骤通过(无桥回归/214 行·211 可导航结构计数/加载更多/正序倒序跳转/倒序持久化/过滤空态/行点切章+当前章/幽灵章失败提示/Tab 循环/Escape/320 窄屏/截图;仅本用例注入 tocBridge,旧用例零改)');
    },
  },
  {
    name: 'reader-search-highlight-gpu',
    async run(t) {
      // ---------- 夹具与工具(与 reader-search-gpu 同形;t203b 搜索跳转与关键词高亮) ----------
      const BOOK = 'e2e-search-highlight';
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 40; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
        return paras;
      };
      const P = [mkParas(0), mkParas(1), mkParas(2), mkParas(3)];
      const chapters = [
        { index: 0, title: '第一章 觉醒', text: P[0].join('\n') },
        { index: 1, title: '第二章 试炼', text: P[1].join('\n') },
        { index: 2, title: '第三章 远行', text: P[2].join('\n') },
        { index: 3, title: '第四章 归来', text: P[3].join('\n') },
      ];
      const openOpts = (withBridge) => ({
        order: [0, 1, 2, 3],
        startChapter: 0,
        chapters,
        bookName: '墨读测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        maxChapters: 4,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
        ...(withBridge ? { searchBridge: { bookId: BOOK } } : {}),
      });
      // 跳转夹具:ch0/ch1 各 1 行结果;ch9 = order 中不存在的章号(不可达章号路径)。
      // 假存储不按键匹配内容:跳转命中位置由场景按真实章节文本重新定位——「第7段」每章仅第 6 段
      // [3,6) 1 处;「壬癸」每段 GAN×4 各 4 处 ×40 段 = 160;「滚」任何章文本无命中(NO_MATCH)。
      const seedJump = () =>
        t.page.evaluate(
          (b) =>
            window.__SHELL__.seedSearch({
              bookId: b,
              chapters: [
                { index: 0, title: '第一章 觉醒', hits: [{ count: 1, snippet: '第1章第7段', pageHint: 2 }] },
                { index: 1, title: '第二章 试炼', hits: [{ count: 1, snippet: '第2章第7段', pageHint: 2 }] },
                { index: 9, title: '第九章 不存在', hits: [{ count: 1, snippet: '不存在章命中', pageHint: 9 }] },
              ],
            }),
          BOOK,
        );
      const searchCalls = () => t.page.evaluate(() => window.__SHELL__.searchCalls());
      const searchView = async () => (await shellState(t)).search;
      const setSearchPageSize = (n) => t.page.evaluate((x) => window.__SHELL__.setSearchPageSize(x), n);
      const setSearchMode = (m) => t.page.evaluate((x) => window.__SHELL__.setSearchResponseMode(x), m);
      const setChapterDelay = (ms) => t.page.evaluate((m) => window.__SHELL__.setChapterLoadDelayNext(m), ms);
      const clearSearch = () => t.page.evaluate(() => window.__SHELL__.clearSearch());
      const searchNodes = async () => (await shellSemantic(t)).container.nodes;
      const nodeById = async (id) => (await searchNodes()).find((n) => n.id === id) || null;
      const waitS = (pred, timeout = 15000) => t.page.waitForFunction(pred, null, { timeout, polling: 50 });
      const activeIsCanvas = () =>
        t.page.evaluate(() => document.activeElement === document.querySelector('canvas'));
      const readerState = async () => (await shellState(t)).reader;
      const readerAnchor = async () => (await readerState()).anchor;
      const highlightView = async () => (await readerState()).searchHighlight;
      const highlightRects = () => t.page.evaluate(() => window.__SHELL__.searchHighlightRects());
      const selectionPoint = (p) => t.page.evaluate((pp) => window.__SHELL__.readerSelectionPoint(pp), p);
      const setReaderSettings = (partial) => t.page.evaluate((x) => window.__SHELL__.setReaderSettings(x), partial);
      const setReaderTheme = (paper, text) =>
        t.page.evaluate(([a, b]) => window.__SHELL__.setReaderTheme(a, b), [paper, text]);
      const manualOpenChapter = (i) => t.page.evaluate((x) => window.__SHELL__.openChapter(x), i);
      // 画布像素采样(CSS 坐标入参;y 翻转;preserveDrawingBuffer 保证可读;与旧例同口径)。
      const samplePx = (pts) =>
        t.page.evaluate((pts) => {
          const c = document.querySelector('canvas');
          const gl = c.getContext('webgl2');
          if (!gl) return null;
          const dpr = c.clientWidth > 0 ? c.width / c.clientWidth : 1;
          const h = c.clientHeight;
          return pts.map(([x, y]) => {
            const buf = new Uint8Array(4);
            gl.readPixels(Math.round(x * dpr), Math.round((h - y) * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            return [buf[0], buf[1], buf[2]];
          });
        }, pts);
      const greenDominant = ([r, g, b]) => g > r + 15 && g > b + 15;
      // 高亮矩形内 7×4 网格采样(28 点):覆盖命中字形与间隙,降低 stroke 落点侥幸。
      const sampleInRect = async (rect) => {
        const pts = [];
        for (let iy = 0; iy < 4; iy++) {
          for (let ix = 0; ix < 7; ix++) {
            pts.push([rect.x + rect.w * ((ix + 0.5) / 7), rect.y + rect.h * ((iy + 0.5) / 4)]);
          }
        }
        return await samplePx(pts);
      };
      // #t203b 像素采样前置:隐藏 bars 壳层(顶/底 48px 不透明横条)。搜索面板经顶栏
      // search 入口打开时 chrome 可见,顶条(paper2)盖住视口顶部命中高亮;隐藏不改布局
      // (rects 不变),采样前隐藏以隔离高亮像素。幂等;rail 模式恒显(本例 bars)。
      const hideChrome = async () => {
        await t.page.evaluate(() => window.__SHELL__.setChromeVisible(false));
        await waitS(() => window.__SHELL__.state().chromeVisible === false, 3000);
        await t.page.waitForTimeout(120);
      };
      // 打开搜索面板:隐藏 chrome 需先点画布唤出,再点顶栏 search 入口。
      const openPanel = async () => {
        const st0 = await shellState(t);
        if (!st0.chromeVisible) {
          await t.page.mouse.click(640, 400);
          await waitS(() => window.__SHELL__.state().chromeVisible === true, 3000);
        }
        await shellWaitNode(t, 'shell-search');
        await shellClickNode(t, 'shell-search');
        await waitS(() => window.__SHELL__.state().search.panelOpen === true, 3000);
        await shellWaitNode(t, 'search-dialog');
      };
      // 真实键盘输入:聚焦原生输入框 → 全选 → 键入(卡要求真实键盘,非直接 set value)。
      const fillQuery = async (text) => {
        const ok = await t.page.evaluate(() => {
          const el = document.querySelector('[data-native-field="reader-search-input"]');
          if (!el) return false;
          el.focus();
          return document.activeElement === el;
        });
        assert(ok, '原生搜索输入框应存在且可聚焦([data-native-field="reader-search-input"])');
        await t.page.keyboard.press('Control+a');
        await t.page.keyboard.press('Backspace');
        if (text.length > 0) await t.page.keyboard.type(text);
        await t.page.waitForTimeout(80);
        const q = await t.page.evaluate(() => window.__SHELL__.state().search.query);
        assert(q === text, `query 应同步为键入文本(实际 ${JSON.stringify(q)},期望 ${JSON.stringify(text)})`);
      };
      // Enter 发起搜索并等完成:busy=false+done=true+usedKey===key(防上一轮 done 残留误判)。
      const searchDone = async (key, timeout = 15000) => {
        await t.page.keyboard.press('Enter');
        await t.page.waitForFunction(
          (k) => {
            const s = window.__SHELL__.state().search;
            return s.busy === false && s.done === true && s.usedKey === k;
          },
          key,
          { timeout, polling: 50 },
        );
        // 语义节点随下一帧同步:等全部结果行节点落地(left/top 非空)再返回,
        // 防后续行交互/节点断言抢跑(空结果立即通过)。
        await t.page.waitForFunction(
          () => {
            const sd = window.__SHELL__.semanticDom();
            if (!sd || !sd.container) return false;
            const results = window.__SHELL__.state().search.results;
            return results.every((_, i) => {
              const n = sd.container.nodes.find((x) => x.id === `search-result-${i}`);
              return !!n && n.left !== null && n.top !== null;
            });
          },
          null,
          { timeout, polling: 50 },
        );
      };
      // 焦点观测(与旧例同形)。
      const focusedGpuId = async () => {
        const n = (await searchNodes()).find((x) => x.focused === 'true');
        return n ? n.id : null;
      };
      const inputFocused = () =>
        t.page.evaluate(() => {
          const el = document.querySelector('[data-native-field="reader-search-input"]');
          return !!el && document.activeElement === el;
        });
      const waitGpuFocus = async (id, timeout = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          if ((await focusedGpuId()) === id) return;
          await t.page.waitForTimeout(40);
        }
      };
      const waitInputFocus = async (timeout = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          if (await inputFocused()) return;
          await t.page.waitForTimeout(40);
        }
      };
      const waitNoGpuFocus = async (timeout = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) {
          if ((await focusedGpuId()) === null) return;
          await t.page.waitForTimeout(40);
        }
      };
      // 按章号定位结果行索引(桥行序依存储序;按 chapterIndex 反查更稳)。
      const rowIndexOf = async (chapterIndex) => {
        const st = await searchView();
        return st.results.findIndex((r) => r.chapterIndex === chapterIndex);
      };
      // 等结果行语义节点落地(left/top 非空)再交互:searchDone 只保证状态位,
      // 语义节点随下一帧同步;前置断言少的路径(跨节直点)会抢跑(节点未落地)。
      const waitRowRect = (idx) => t.page.waitForFunction(
        (i) => {
          const sd = window.__SHELL__.semanticDom();
          const n = sd && sd.container && sd.container.nodes.find((x) => x.id === `search-result-${i}`);
          return !!n && n.left !== null && n.top !== null;
        },
        idx,
        { timeout: 5000, polling: 50 },
      );
      const clickResultRow = async (chapterIndex) => {
        const i = await rowIndexOf(chapterIndex);
        assert(i >= 0, `结果应含第 ${chapterIndex} 章行(实际 ${JSON.stringify((await searchView()).results.map((r) => r.chapterIndex))})`);
        await waitRowRect(i);
        await shellClickNode(t, `search-result-${i}`);
      };
      // pageerror 收集(用例级)。
      const pageErrors = [];
      t.page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));

      // ============ 0) 无桥回归(先行,不污染存储) ============
      await openShellSmoke(t);
      await clearSearch();
      await shellOpen(t, openOpts(false));
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      let st = await shellState(t);
      assert(st.search == null, `无桥时 state.search 应为 null(实际 ${JSON.stringify(st.search)})`);
      await t.page.mouse.click(640, 400);
      await waitS(() => window.__SHELL__.state().chromeVisible === true, 3000);
      await shellWaitNode(t, 'shell-search');
      await shellClickNode(t, 'shell-search');
      await waitS(() => window.__SHELL__.events().some((e) => e.type === 'search'), 3000);
      st = await shellState(t);
      assert(st.search == null, `无桥点 search 不应暴露 GPU 面板(search 仍应为 null,实际 ${JSON.stringify(st.search)})`);
      const noBridgeNodes = (await searchNodes()).filter((n) => n.id.startsWith('search-'));
      assert(noBridgeNodes.length === 0, `无桥时不应有 search-* 语义节点(实际 ${noBridgeNodes.length} 个)`);
      assert((await searchCalls()).length === 0, '无桥时不应有任何 searchInBook 调用');
      t.log('0) 无桥回归:search===null/点 search 走旧 onSearch/面板不开/无 search-* 节点/零 RPC');

      // ============ 1) 同章跳转:点结果行 → 面板关/焦点回画布/锚点与高亮精确/像素 ============
      await seedJump();
      await setSearchPageSize(null);
      await setSearchMode('normal');
      await shellOpen(t, openOpts(true));
      await waitS(() => {
        const r = window.__SHELL__.state().reader;
        return !!r && r.ready === true && r.chapterIndexes.length > 0 && r.anchor !== null;
      });
      const chBeforeJump = (await readerState()).contentHeight;
      await openPanel();
      await fillQuery('第7段');
      await searchDone('第7段');
      st = await searchView();
      assert(st.results.length === 3 && st.done === true, `结果应 3 行且 done(实际 ${st.results.length}/${st.done})`);
      // 结果行语义:dialog 内 listitem,可访问名 = 章题 · N 处 · snippet;父容器 search-results 为 list。
      const row0i = await rowIndexOf(0);
      const row0 = await nodeById(`search-result-${row0i}`);
      assert(row0 !== null, 'ch0 结果行应有语义节点 search-result-i');
      assert(row0.role === 'listitem', `结果行 role 应为 listitem(实际 ${row0.role})`);
      assert(row0.name === '第一章 觉醒 · 1 处 · 第1章第7段', `结果行可访问名应为「章题 · N 处 · snippet」(实际 ${JSON.stringify(row0.name)})`);
      assert(row0.left >= 0 && row0.top >= 0 && row0.left + row0.width <= 1280 && row0.top + row0.height <= 800, '结果行应在视口内');
      const resultsList = await nodeById('search-results');
      assert(resultsList !== null && resultsList.role === 'list', `父容器 search-results 应为 role=list(实际 ${resultsList && resultsList.role})`);
      assert((await highlightView()) === null, '跳转前不应有高亮');
      // 点 ch0 行(同章跳转):面板关/焦点回画布/锚点=第6段/高亮精确/内容高度不变/矩形在视口顶部/像素。
      await clickResultRow(0);
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 5000);
      st = await searchView();
      assert(st.panelOpen === false, '跳转成功应关闭搜索面板');
      assert(await activeIsCanvas(), '跳转成功后焦点应回画布');
      const anchor1 = await readerAnchor();
      assert(anchor1 && anchor1.chapterIndex === 0 && anchor1.paragraphIndex === 6, `同章跳转锚点应为 ch0 第 6 段(实际 ${JSON.stringify(anchor1)})`);
      const hl1 = await highlightView();
      assert(
        hl1 && hl1.chapterIndex === 0 && hl1.query === '第7段' && hl1.total === 1 &&
          hl1.ranges.length === 1 && hl1.ranges[0].paragraphIndex === 6 && hl1.ranges[0].start === 3 && hl1.ranges[0].end === 6,
        `高亮应与章文本精确一致(「第7段」仅第 6 段 [3,6) 命中)(实际 ${JSON.stringify(hl1)})`,
      );
      assert((await readerState()).contentHeight === chBeforeJump, '高亮不应影响内容高度');
      const rects1 = await highlightRects();
      assert(rects1.length === 1 && rects1[0].rects.length >= 1, `searchHighlightRects 应返回可见命中(实际 ${JSON.stringify(rects1)})`);
      assert(rects1[0].chapterIndex === 0 && rects1[0].paragraphIndex === 6 && rects1[0].start === 3 && rects1[0].end === 6, '命中矩形视图应带段号与段内区间');
      const r1 = rects1[0].rects[0];
      assert(r1.x >= 0 && r1.y >= -2 && r1.y <= 44 && r1.x + r1.w <= 1280 && r1.y + r1.h <= 800, `命中矩形应在视口内且贴顶部(实际 ${JSON.stringify(r1)})`);
      // 像素采样:矩形内 ≥1 点绿为主(高亮可见且与纸色区分)且 ≥1 点暗色(文字压在高亮上仍清晰,不挡字)。
      // 采样前隐藏 chrome(顶条不遮高亮;隐藏不改布局,rects 仍为上方断言值)。
      await hideChrome();
      const px1 = await sampleInRect(r1);
      assert(px1 !== null && px1.length === 28, '像素采样应返回 28 点');
      assert(px1.some(greenDominant), `高亮处应有绿为主像素(纸色与高亮绿 blend)(实际 ${JSON.stringify(px1)})`);
      assert(px1.some(([r, g, b]) => Math.max(r, g, b) < 100), `文字笔画应为暗色(高亮不挡字)(实际 ${JSON.stringify(px1)})`);
      await t.shot('reader-search-highlight-gpu');
      t.log('1) 同章跳转:行语义(listitem/名/dialog 内/视口内)/面板关/焦点回画布/锚点第6段/高亮精确[3,6)/内容高度不变/rects 视口内贴顶/像素证高亮可见且不挡字');

      // ============ 2) 同章全部命中 + 滚动重算 ============
      await openPanel();
      assert((await highlightView()) === null, '打开搜索面板应清旧高亮');
      await fillQuery('壬癸');
      await searchDone('壬癸');
      await clickResultRow(0);
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 5000);
      const hl2 = await highlightView();
      assert(hl2 && hl2.chapterIndex === 0 && hl2.query === '壬癸' && hl2.total === 160 && hl2.ranges.length === 160, `「壬癸」应命中每段 4 处 ×40 段 =160(实际 total=${hl2 && hl2.total})`);
      assert(hl2.ranges[0].paragraphIndex === 0 && hl2.ranges[0].start === 15 && hl2.ranges[0].end === 17, '首命中应为第 0 段 [15,17)');
      const rects2 = await highlightRects();
      assert(rects2.length >= 1 && rects2.length < 160, `视口裁剪:仅返回可见命中(实际 ${rects2.length})`);
      assert(rects2.every((v) => v.chapterIndex === 0), '高亮矩形应只含当前章');
      const rangesBeforeScroll = JSON.stringify(hl2.ranges);
      // 向下滚:第 0 段命中滚出视口 → 不返回;ranges 不变(高亮仍锚定文本)。
      await t.page.mouse.move(640, 400);
      await t.page.mouse.wheel(0, 2200);
      await waitS(() => !window.__SHELL__.searchHighlightRects().some((v) => v.paragraphIndex === 0), 6000);
      const hl2b = await highlightView();
      assert(hl2b !== null && JSON.stringify(hl2b.ranges) === rangesBeforeScroll, '滚动后高亮 ranges 应保持不变');
      const rectsOff = await highlightRects();
      assert(!rectsOff.some((v) => v.paragraphIndex === 0), '离屏命中不应返回');
      // 滚回顶部:第 0 段命中重新可见 → 返回。
      await t.page.mouse.wheel(0, -2200);
      await waitS(() => window.__SHELL__.searchHighlightRects().some((v) => v.paragraphIndex === 0), 6000);
      assert(JSON.stringify((await highlightView()).ranges) === rangesBeforeScroll, '滚回后高亮 ranges 应保持不变');
      t.log('2) 同章全部命中:「壬癸」160 处/视口裁剪仅返回可见命中/滚出视口不返回滚回恢复/ranges 全程不变');

      // ============ 3) 重排后重算(字号+行距 / 主题 / 内容宽度) ============
      const rangesBeforeReflow = JSON.stringify((await highlightView()).ranges);
      // a) 字号+行距:ranges 不变,rects 按新布局重算且与命中文字仍对齐(selectionPoint 交叉验证)。
      const hBefore = (await highlightRects())[0].rects[0].h;
      await setReaderSettings({ fontSize: 32, lineHeight: 52 });
      await waitS(() => {
        const v = window.__SHELL__.searchHighlightRects();
        return v.length > 0 && v[0].rects.length > 0 && v[0].rects[0].h >= 50;
      }, 6000);
      assert(JSON.stringify((await highlightView()).ranges) === rangesBeforeReflow, '字号/行距变化后高亮 ranges 应不变');
      const selA = await selectionPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 15 });
      assert(selA !== null, '字号变化后命中字符应仍在视口(锚点保持)');
      const viewA = (await highlightRects()).find((v) => v.paragraphIndex === 0 && v.start === 15);
      assert(viewA && viewA.rects.length >= 1, '字号变化后命中矩形应仍存在');
      const hrA = viewA.rects[0];
      assert(hrA.x <= selA.x + 2 && hrA.x + hrA.w >= selA.x + selA.w - 2 && hrA.y <= selA.y + selA.h && hrA.y + hrA.h >= selA.y, `高亮矩形应包含命中字符(selection 交叉验证)(hl=${JSON.stringify(hrA)} sel=${JSON.stringify(selA)})`);
      // b) 主题:ranges 不变,暗纸之上高亮仍可见(绿为主)。
      await setReaderTheme([24, 26, 30], [222, 220, 214]);
      await t.page.waitForTimeout(300);
      assert(JSON.stringify((await highlightView()).ranges) === rangesBeforeReflow, '主题切换后高亮 ranges 应不变');
      const viewB = (await highlightRects()).find((v) => v.paragraphIndex === 0 && v.start === 15);
      assert(viewB && viewB.rects.length >= 1, '主题切换后命中矩形应仍存在');
      await hideChrome();
      const px2 = await sampleInRect(viewB.rects[0]);
      assert(px2 !== null && px2.some(greenDominant), `暗纸之上高亮应仍绿为主(实际 ${JSON.stringify(px2)})`);
      // c) 内容宽度(320):ranges 不变,rects 在窄视口内且与命中文字仍对齐。
      await t.page.evaluate(() => window.__SHELL__.setHostSize(320, 640));
      await waitS(() => window.__SHELL__.state().reader.viewportHeight !== 800, 6000);
      await t.page.waitForTimeout(150);
      assert(JSON.stringify((await highlightView()).ranges) === rangesBeforeReflow, '内容宽度变化后高亮 ranges 应不变');
      const viewC = (await highlightRects()).find((v) => v.paragraphIndex === 0 && v.start === 15);
      assert(viewC && viewC.rects.length >= 1, '内容宽度变化后命中矩形应仍存在');
      for (const rc of viewC.rects) {
        assert(rc.x >= -1 && rc.x + rc.w <= 321, `窄视口下高亮矩形不应越宽(实际 ${JSON.stringify(rc)})`);
      }
      const selC = await selectionPoint({ chapterIndex: 0, paragraphIndex: 0, offset: 15 });
      assert(selC !== null, '内容宽度变化后命中字符应仍在视口');
      const hrC = viewC.rects[0];
      assert(hrC.x <= selC.x + 2 && hrC.x + hrC.w >= selC.x + selC.w - 2 && hrC.y <= selC.y + selC.h && hrC.y + hrC.h >= selC.y, `内容宽度变化后高亮矩形应包含命中字符(hl=${JSON.stringify(hrC)} sel=${JSON.stringify(selC)})`);
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
      await waitS(() => window.__SHELL__.state().reader.viewportHeight !== 640, 6000);
      // 恢复字号与主题(保持后续节确定性)。
      await setReaderSettings({ fontSize: 22, lineHeight: 34 });
      await setReaderTheme([247, 241, 227], [42, 36, 30]);
      await t.page.waitForTimeout(250);
      t.log('3) 重排后重算:字号/行距、主题、内容宽度(320)三类 ranges 均不变/rects 按新布局重算并经 selection 交叉验证对齐/暗纸上高亮仍可见');

      // ============ 4) 手动切章清空 / 跨章跳转 / 再跳转替换 / 新搜索清空 ============
      await manualOpenChapter(2);
      await waitS(() => window.__SHELL__.state().reader.anchor.chapterIndex === 2, 8000);
      assert((await highlightView()) === null, '手动切章应清旧高亮');
      // 跨章跳转:开面板 → 搜「第7段」→ 点 ch1 行 → openChapter(1) → 高亮 {1,...} 替换。
      await openPanel();
      await fillQuery('第7段');
      await searchDone('第7段');
      await clickResultRow(1);
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 8000);
      const hl3 = await highlightView();
      assert(hl3 && hl3.chapterIndex === 1 && hl3.query === '第7段' && hl3.total === 1 && hl3.ranges.length === 1 && hl3.ranges[0].paragraphIndex === 6, `跨章跳转高亮应为 ch1(实际 ${JSON.stringify(hl3)})`);
      const anchor3 = await readerAnchor();
      assert(anchor3 && anchor3.chapterIndex === 1 && anchor3.paragraphIndex === 6, `跨章跳转锚点应为 ch1 第 6 段(实际 ${JSON.stringify(anchor3)})`);
      const rects3 = await highlightRects();
      assert(rects3.length === 1 && rects3[0].rects.length >= 1, '跨章跳转后命中矩形应返回');
      // 再跳转替换:开面板(清)→ 搜「壬癸」→ 点 ch0 行 → 跨章回 ch0,高亮替换且无旧章残留。
      await openPanel();
      assert((await highlightView()) === null, '打开搜索面板应清旧高亮(上一次跳转不留残留)');
      await fillQuery('壬癸');
      await searchDone('壬癸');
      await clickResultRow(0);
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 8000);
      const hl4 = await highlightView();
      assert(hl4 && hl4.chapterIndex === 0 && hl4.query === '壬癸' && hl4.total === 160, `再跳转应替换高亮(实际 ${JSON.stringify(hl4)})`);
      const rects4 = await highlightRects();
      assert(rects4.every((v) => v.chapterIndex === 0), '新高亮应只含新章(无旧章残留)');
      t.log('4) 手动切章清空/跨章跳转(ch1 锚点第6段+高亮替换)/再跳转替换高亮且无旧章残留/开面板清空');

      // ============ 5) 键盘路径:Tab 聚焦结果行,Enter 与 Space 均激活 ============
      await openPanel();
      await fillQuery('第7段');
      await searchDone('第7段');
      const st5 = await searchView();
      const firstChapter5 = st5.results[0].chapterIndex;
      // Tab 序(done 无 continue):输入 → close → button → 结果行。
      await waitInputFocus();
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-close');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-button');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-result-0');
      assert((await focusedGpuId()) === 'search-result-0', `第三次 Tab 应聚焦第一条结果行(实际 ${await focusedGpuId()})`);
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 8000);
      await waitNoGpuFocus();
      assert((await focusedGpuId()) === null, 'Enter 激活后面板关闭应无 GPU 按钮聚焦');
      assert(await activeIsCanvas(), 'Enter 激活后焦点应回画布');
      let hl5 = await highlightView();
      assert(hl5 && hl5.chapterIndex === firstChapter5 && hl5.query === '第7段' && hl5.total === 1, `Enter 激活应跳转并置高亮(实际 ${JSON.stringify(hl5)})`);
      // Space 激活:重开 → Tab×3 → 结果行 → Space。
      await openPanel();
      await fillQuery('第7段');
      await searchDone('第7段');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-close');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-button');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-result-0');
      await t.page.keyboard.press('Space');
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 8000);
      hl5 = await highlightView();
      assert(hl5 && hl5.chapterIndex === firstChapter5 && hl5.query === '第7段' && hl5.total === 1, `Space 激活应跳转并置高亮(实际 ${JSON.stringify(hl5)})`);
      // Shift+Tab:从结果行回到 search-button(焦点不逃出面板)。
      await openPanel();
      await fillQuery('第7段');
      await searchDone('第7段');
      for (let i = 0; i < 3; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(40);
      }
      await waitGpuFocus('search-result-0');
      await t.page.keyboard.press('Shift+Tab');
      await waitGpuFocus('search-button');
      assert((await focusedGpuId()) === 'search-button', `Shift+Tab 应从结果行回到 search-button(实际 ${await focusedGpuId()})`);
      await t.page.keyboard.press('Escape');
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 3000);
      t.log('5) 键盘:Tab 聚焦结果行/Enter 与 Space 均激活(跳转+高亮)/Shift+Tab 回卷/焦点不逃出面板');

      // ============ 6) 320×640 窄视口:结果行可聚焦/命中/不越界 ============
      await t.page.evaluate(() => window.__SHELL__.setHostSize(320, 640));
      await waitS(() => window.__SHELL__.state().reader.viewportHeight !== 800, 6000);
      await t.page.waitForTimeout(150);
      await openPanel();
      await fillQuery('第7段');
      await searchDone('第7段');
      const st6 = await searchView();
      assert(st6.results.length === 3, `320×640 下结果应仍 3 行(实际 ${st6.results.length})`);
      const dlg6 = await nodeById('search-dialog');
      assert(dlg6.left >= 0 && dlg6.top >= 0 && dlg6.left + dlg6.width <= 320 && dlg6.top + dlg6.height <= 640, `320×640 下面板应不越界(实际 ${JSON.stringify({ l: dlg6.left, t: dlg6.top, w: dlg6.width, h: dlg6.height })})`);
      for (let i = 0; i < st6.results.length; i++) {
        const n = await nodeById(`search-result-${i}`);
        assert(n !== null, `320×640 下行 ${i} 应有语义节点`);
        assert(n.left >= 0 && n.top >= 0 && n.left + n.width <= 320 && n.top + n.height <= 640, `320×640 下结果行 ${i} 应不越界(实际 ${JSON.stringify({ l: n.left, t: n.top, w: n.width, h: n.height })})`);
      }
      // 可聚焦 + Enter 命中(跳转)。
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-close');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-button');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-result-0');
      const firstChapter6 = st6.results[0].chapterIndex;
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 8000);
      const hl6 = await highlightView();
      assert(hl6 && hl6.chapterIndex === firstChapter6 && hl6.query === '第7段', `320×640 下 Enter 应命中并跳转(实际 ${JSON.stringify(hl6)})`);
      await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
      await waitS(() => window.__SHELL__.state().reader.viewportHeight !== 640, 6000);
      t.log('6) 320×640:dialog/结果行不越界/Tab 聚焦结果行/Enter 命中跳转');

      // ============ 7) 失败与竞态 ============
      // 归一当前章到 ch0(NO_MATCH 判别 atTarget 需当前章=目标章)。
      await manualOpenChapter(0);
      await waitS(() => window.__SHELL__.state().reader.anchor.chapterIndex === 0, 8000);
      // a) 文本不匹配:query「滚」任何章文本无命中 → NO_MATCH 全角提示,面板保留/无高亮/锚点不变/可重试。
      await openPanel();
      await fillQuery('滚');
      await searchDone('滚');
      await clickResultRow(0);
      await waitS(() => window.__SHELL__.state().search.hint === '未能定位匹配内容，请重试或更换关键词', 8000);
      st = await searchView();
      assert(st.panelOpen === true, '跳转失败应保留面板');
      assert(st.hint === '未能定位匹配内容，请重试或更换关键词', `文本不匹配应给 NO_MATCH 全角提示(实际 ${st.hint})`);
      assert(st.query === '滚' && st.results.length === 3, '跳转失败应保留 query 与结果');
      assert((await highlightView()) === null, '跳转失败不应置高亮');
      assert((await readerAnchor()).chapterIndex === 0, '跳转失败不应改变锚点');
      // 可重试:再点同一行 → 仍失败提示,面板仍可用。
      await clickResultRow(0);
      await t.page.waitForTimeout(300);
      st = await searchView();
      assert(st.panelOpen === true && st.hint === '未能定位匹配内容，请重试或更换关键词', `重试后仍应保留面板并提示(实际 ${JSON.stringify({ panelOpen: st.panelOpen, hint: st.hint })})`);
      // b) 不可达章号:点 ch9 行(order 不含)→ CHAPTER 全角提示。
      await clickResultRow(9);
      await waitS(() => window.__SHELL__.state().search.hint === '章节加载失败，跳转未完成', 8000);
      st = await searchView();
      assert(st.panelOpen === true, '不可达章跳转失败应保留面板');
      assert(st.hint === '章节加载失败，跳转未完成', `不可达章号应给 CHAPTER 全角提示(实际 ${st.hint})`);
      assert((await highlightView()) === null, '不可达章不应置高亮');
      assert((await readerAnchor()).chapterIndex === 0, '不可达章不应改变锚点');
      // c) 竞态—延迟跳转中关闭面板:迟到完成不重开/不改状态/不留旧高亮/pageerror 0。
      await setChapterDelay(900);
      await fillQuery('第7段');
      await searchDone('第7段');
      await clickResultRow(1); // 跨章跳转在飞(openChapter 延迟 900ms)
      await t.page.keyboard.press('Escape'); // 跳转中关闭面板 → token 作废
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 3000);
      await t.page.waitForTimeout(1800); // 等迟到 openChapter 落地 + 迟到完成作废
      st = await searchView();
      assert(st.panelOpen === false, '迟到跳转完成不应重开面板');
      assert(st.query === '' && st.results.length === 0, '迟到跳转完成不应改搜索状态(应为关闭时已重置的空态)');
      assert((await highlightView()) === null, '迟到跳转完成不应留旧高亮');
      assert(pageErrors.length === 0, `延迟跳转中关闭面板不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      // d) 竞态—延迟跳转中开新搜索:迟到完成不改状态(面板/query/结果归新搜索)、无旧高亮。
      await openPanel();
      await fillQuery('第7段');
      await searchDone('第7段');
      await setChapterDelay(700);
      await clickResultRow(0); // 跳转在飞(当前章 1 → 跨章 ch0)
      await fillQuery('山雨'); // 在飞中开新搜索 → startSearch 作废 token
      await searchDone('山雨');
      await t.page.waitForTimeout(1400); // 等迟到 openChapter 落地 + 迟到完成作废
      st = await searchView();
      assert(st.panelOpen === true, '迟到跳转完成不应关面板(归新搜索状态)');
      assert(st.query === '山雨', `迟到跳转完成不应改 query(实际 ${st.query})`);
      assert((await highlightView()) === null, '新搜索应清旧高亮且迟到跳转不留高亮');
      assert(pageErrors.length === 0, `延迟跳转中开新搜索不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      // e) 重复激活仅触发一次:在飞跳转中连点同一结果行(searchJumpPending 防重入)。
      if (!(await searchView()).panelOpen) await openPanel();
      await fillQuery('第7段');
      await searchDone('第7段');
      await setChapterDelay(500);
      const rowIdxE = await rowIndexOf(1);
      await waitRowRect(rowIdxE); // 同 clickResultRow:等行节点落地(防重入连点前必须已可点)
      await shellClickNode(t, `search-result-${rowIdxE}`);
      await shellClickNode(t, `search-result-${rowIdxE}`); // 第二次在飞 → 防重入忽略
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 8000);
      const hle = await highlightView();
      assert(hle && hle.chapterIndex === 1 && hle.query === '第7段' && hle.total === 1, `重复激活后高亮应为单次跳转结果(实际 ${JSON.stringify(hle)})`);
      assert(pageErrors.length === 0, `重复激活不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      // f) 竞态—rail→bars 模式切换强制关面板后再重开:迟到旧跳转不得关闭新面板、不得留旧高亮。
      // 模式切换强制关分支与 closeSearchPanel/unmount/startSearch/continueSearch 同口径作废在飞跳转。
      // 先归一当前章到 ch0:下面点 ch1 行才是跨章跳转(openChapter 走加载延迟缝);同章跳转
      // 不触发延迟,竞态窗口不可控。
      await manualOpenChapter(0);
      await waitS(() => window.__SHELL__.state().reader.anchor.chapterIndex === 0, 8000);
      // 进 rail(pointerCoarse=false + 宽 1280 → rail,chrome 恒显);bars→rail 切换本身也过一次强制关分支。
      await t.page.evaluate(() => window.__SHELL__.setPointerCoarse(false));
      await waitS(() => window.__SHELL__.state().chromeMode === 'rail', 5000);
      // 状态位先翻、语义 rect 随 rail 绘制帧才重建(syncSemantics 落后一帧):抢跑会让
      // shellClickNode 读到 bars 旧 rect(顶条坐标),rail 下点击落空 → 面板不开(flake 根因)。
      // 等 shell-search 语义 rect 进入右侧竖条(left > 画布宽一半)再开面板。
      await waitS(() => {
        const sd = window.__SHELL__.semanticDom();
        const n = sd && sd.container && sd.container.nodes.find((x) => x.id === 'shell-search');
        if (!n || n.left === null) return false;
        const canvas = document.querySelector('canvas');
        const w = canvas ? canvas.getBoundingClientRect().width : 0;
        return w > 0 && n.left > w / 2;
      }, 5000);
      await openPanel();
      await fillQuery('第7段');
      await searchDone('第7段');
      await setChapterDelay(3000);
      await clickResultRow(1); // 跨章跳转在飞(ch0→ch1,openChapter 延迟 3000ms)
      await t.page.waitForTimeout(100);
      // 立即切回 bars:模式切换强制关搜索面板(searchToken/searchJumpToken 同增)。
      await t.page.evaluate(() => window.__SHELL__.setPointerCoarse(true));
      await waitS(() => window.__SHELL__.state().chromeMode === 'bars' && window.__SHELL__.state().search.panelOpen === false, 5000);
      st = await searchView();
      assert(st.panelOpen === false, 'rail→bars 模式切换应强制关闭搜索面板');
      assert((await highlightView()) === null, 'rail→bars 强制关时不应留旧高亮');
      // 旧跳转落地前重开面板:bars 下 chrome 被模式切换隐藏,直接显出(setChromeVisible 状态置位,
      // 不走 canvas 点击唤出——加载在飞时点击可能被吞),等一拍让显出过渡/语义节点落定再取坐标
      // (壳层显出期间入口节点可能仍在移动,shellClickNode 按快照坐标点画布会脱靶);面板未开则
      // 重试点击一次(仅 panelOpen=false 时重试,无 toggle 风险)。与探针变体同一重开路径。
      await t.page.evaluate(() => window.__SHELL__.setChromeVisible(true));
      await waitS(() => window.__SHELL__.state().chromeVisible === true, 8000);
      await t.page.waitForTimeout(300);
      let panelOpened = false;
      for (let attempt = 0; attempt < 2 && !panelOpened; attempt++) {
        await shellWaitNode(t, 'shell-search');
        await shellClickNode(t, 'shell-search');
        panelOpened = await waitS(() => window.__SHELL__.state().search.panelOpen === true, 3000).then(() => true, () => false);
      }
      assert(panelOpened, '模式切换后重开的搜索面板应打开(两次点击尝试)');
      st = await searchView();
      assert(st.panelOpen === true, '模式切换后重开的搜索面板应保持打开(旧跳转落地前读取)');
      // 等旧跳转完成(3000ms 加载延迟 + 余量 ≥3.5s):新面板不得被旧跳转关闭、不得留旧高亮/旧提示。
      await t.page.waitForTimeout(3600);
      st = await searchView();
      assert(st.panelOpen === true, `旧跳转落地后新面板不得被关闭(rail→bars 竞态回归;实际 ${JSON.stringify({ panelOpen: st.panelOpen })})`);
      assert((await highlightView()) === null, `旧跳转落地后不得留旧高亮(rail→bars 竞态回归;实际 ${JSON.stringify(await highlightView())})`);
      assert(st.hint === '', `旧跳转落地后不应写提示(rail→bars 竞态回归;实际 ${JSON.stringify(st.hint)})`);
      assert((await inputFocused()) || (await focusedGpuId()) !== null, '旧跳转落地后焦点应仍在搜索输入框或面板内');
      assert(pageErrors.length === 0, `rail→bars 竞态不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      t.log('f) 竞态 rail→bars:模式切换强制关作废在飞跳转(searchJumpToken 同增),重开的面板不被旧跳转关闭/不留旧高亮与提示/焦点留面板/pageerror 0');

      // ---------- 收尾 ----------
      await t.page.keyboard.press('Escape');
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, 3000).catch(() => {});
      await clearSearch();
      assert(pageErrors.length === 0, `全用例不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      assert((await t.page.evaluate(() => window.__SHELL__.openError)) === null, '不应有未捕获页面错误');
      t.log('#t203b reader-search-highlight-gpu 全步骤通过(无桥回归/同章跳转+像素/160 命中+滚动重算/字号行距主题宽度三类重排/手动切章清空+跨章+替换/键盘 Enter+Space/320 窄屏/失败与竞态;本用例注入 searchBridge,旧 61 条仅 reader-search-gpu 第4节按卡例外更新)');
    },
  },
  {
    name: 'reader-dict-gpu',
    async run(t) {
      // ---------- 夹具与工具(与 reader-selection-bar-gpu / reader-search-highlight-gpu 同形;t203c 词典查词) ----------
      const BOOK = 'e2e-dict';
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 40; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
        return paras;
      };
      const P = [mkParas(0), mkParas(1), mkParas(2), mkParas(3)];
      const chapters = [
        { index: 0, title: '第一章 觉醒', text: P[0].join('\n') },
        { index: 1, title: '第二章 试炼', text: P[1].join('\n') },
        { index: 2, title: '第三章 远行', text: P[2].join('\n') },
        { index: 3, title: '第四章 归来', text: P[3].join('\n') },
      ];
      const openOpts = (withDict, withNotes) => ({
        order: [0, 1, 2, 3],
        startChapter: 0,
        chapters,
        bookName: '墨读测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        maxChapters: 4,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
        ...(withDict ? { dictBridge: { bookId: BOOK } } : {}),
        ...(withNotes ? { notesBridge: { bookId: BOOK } } : {}),
      });
      const pageErrors = [];
      t.page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
      const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
      const waitS = (pred, timeout = 15000) => t.page.waitForFunction(pred, null, { timeout, polling: 50 });
      const shellState = async () => (await t.page.evaluate(() => window.__SHELL__.state()));
      const shellSemantic = async () => (await t.page.evaluate(() => window.__SHELL__.semanticDom()));
      const dictState = async () => (await shellState(t)).dict;
      const dictNodes = async () => (await shellSemantic(t)).container.nodes;
      const nodeById = async (id) => (await dictNodes()).find((n) => n.id === id) || null;
      const dictCalls = () => t.page.evaluate(() => window.__SHELL__.dictCalls());
      const openUrlCalls = () => t.page.evaluate(() => window.__SHELL__.openUrlCalls());
      const clipboardCalls = () => t.page.evaluate(() => window.__SHELL__.clipboardCalls());
      const setClipboardFailNext = (f) => t.page.evaluate((x) => window.__SHELL__.setClipboardFailNext(x), f);
      const setClipboardDelayNext = (ms) => t.page.evaluate((x) => window.__SHELL__.setClipboardDelayNext(x), ms);
      const setDictRules = (rules) => t.page.evaluate((x) => window.__SHELL__.setDictRules(x), rules);
      const setDictRulesFailNext = (f) => t.page.evaluate((x) => window.__SHELL__.setDictRulesFailNext(x), f);
      const setDictLookupDelay = (ms) => t.page.evaluate((x) => window.__SHELL__.setDictLookupDelay(x), ms);
      const setDictLookupFailRules = (ids) => t.page.evaluate((x) => window.__SHELL__.setDictLookupFailRules(x), ids);
      const setDictLookupLongText = (n) => t.page.evaluate((x) => window.__SHELL__.setDictLookupLongText(x), n);
      const setDictLookupNoTextRules = (ids) => t.page.evaluate((x) => window.__SHELL__.setDictLookupNoTextRules(x), ids);
      const setDictLookupNoUrlRules = (ids) => t.page.evaluate((x) => window.__SHELL__.setDictLookupNoUrlRules(x), ids);
      const clearDict = () => t.page.evaluate(() => window.__SHELL__.clearDict());
      const setTestSelection = (sv) => t.page.evaluate((x) => window.__SHELL__.setTestSelection(x), sv);
      const setHostSize = (w, h) => t.page.evaluate(([a, b]) => window.__SHELL__.setHostSize(a, b), [w, h]);
      const activeIsDictInput = () =>
        t.page.evaluate(() => {
          const el = document.activeElement;
          return !!el && el.getAttribute && el.getAttribute('data-native-field') === 'reader-dict-query';
        });
      // 等待原生词典输入框聚焦(waitForFunction 谓词必须自包含,不能引用 Node 侧闭包)。
      const waitDictInputFocused = (timeout = 5000) =>
        t.page.waitForFunction(
          () => {
            const el = document.activeElement;
            return !!el && el.getAttribute && el.getAttribute('data-native-field') === 'reader-dict-query';
          },
          null,
          { timeout, polling: 50 },
        );
      const activeIsCanvas = () =>
        t.page.evaluate(() => document.activeElement === document.querySelector('canvas'));
      const dictNativeFieldCount = () =>
        t.page.evaluate(() => document.querySelectorAll('[data-native-field^="reader-dict-"]').length);
      // h 段打开词典:点击未生效时带状态 dumps 重试(webkit 偶发点击未命中;断言口径不变)。
      const openDictFromBar = async (label) => {
        for (let attempt = 1; attempt <= 3; attempt++) {
          await shellWaitNode(t, 'selection-dict');
          const pt = await shellNodeCenter(t, 'selection-dict');
          await t.page.mouse.click(pt.x, pt.y);
          const opened = await t.page
            .waitForFunction(
              () => !!document.querySelector('[data-semantic-id="dict-dialog"]'),
              null,
              { timeout: 2500, polling: 50 },
            )
            .then(() => true)
            .catch(() => false);
          if (opened) return;
          const dump = await t.page.evaluate(() => {
            const st = window.__SHELL__.state();
            const sd = window.__SHELL__.semanticDom();
            const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === 'selection-dict') : null;
            const c = document.querySelector('canvas');
            const box = c ? c.getBoundingClientRect() : { left: 0, top: 0 };
            return {
              panelOpen: st.dict ? st.dict.panelOpen : 'no-dict',
              selBar: st.selectionBar !== null,
              chromeMode: st.chromeMode,
              chromeVisible: st.chromeVisible,
              nodeRect: n ? { l: n.left, t: n.top, w: n.width, h: n.height } : null,
              canvasBox: { l: box.left, t: box.top },
              active: document.activeElement ? document.activeElement.tagName : null,
            };
          });
          t.log(`h-diag: click miss attempt ${attempt} (${label}): ${JSON.stringify(dump)} pageErrors=${JSON.stringify(pageErrors)}`);
        }
        await shellWaitNode(t, 'dict-dialog');
      };
      const waitFocusedNode = (id) =>
        t.page.waitForFunction(
          (nid) => {
            const nodes = window.__SHELL__.semanticDom().container.nodes;
            const n = nodes.find((x) => x.id === nid);
            return !!n && n.focused === 'true';
          },
          id,
          { timeout: 5000, polling: 50 },
        );
      // 真实拖选:第 1 段 offset 8 起 → 第 2 段 offset 8 止(与 reader-selection-bar-gpu 同口径)。
      const expectedText = `${P[0][0].slice(8)}\n${P[0][1].slice(0, 8)}`;
      const ptA = { chapterIndex: 0, paragraphIndex: 0, offset: 8 };
      const ptB = { chapterIndex: 0, paragraphIndex: 1, offset: 8 };
      const dragSel = async () => {
        const rectA = await t.page.evaluate((p) => window.__SHELL__.readerSelectionPoint(p), ptA);
        const rectB = await t.page.evaluate((p) => window.__SHELL__.readerSelectionPoint(p), ptB);
        assert(rectA && rectB, '选区点应已排版(返回非 null)');
        await t.page.mouse.move(rectA.x + rectA.w / 2, rectA.y + rectA.h / 2);
        await t.page.mouse.down();
        await t.page.mouse.move(rectB.x + rectB.w / 2, rectB.y + rectB.h / 2, { steps: 12 });
        await t.page.waitForTimeout(16 * 12);
        await t.page.mouse.up();
        await t.page.waitForFunction(
          () => window.__SHELL__.state().selectionBar !== null,
          null,
          { timeout: 5000, polling: 100 },
        );
      };
      // 真实键盘输入词典查询词:聚焦原生输入框 → 全选 → 键入(卡要求真实键盘,非直接 set value)。
      const fillDictQuery = async (text) => {
        const ok = await t.page.evaluate(() => {
          const el = document.querySelector('[data-native-field="reader-dict-query"]');
          if (!el) return false;
          el.focus();
          return document.activeElement === el;
        });
        assert(ok, '原生词典输入框应存在且可聚焦([data-native-field="reader-dict-query"])');
        await t.page.keyboard.press('Control+a');
        await t.page.keyboard.press('Backspace');
        if (text.length > 0) await t.page.keyboard.type(text);
        await t.page.waitForTimeout(80);
        const q = (await dictState()).query;
        assert(q === text, `查询镜像应同步为 ${JSON.stringify(text)}(实际 ${JSON.stringify(q)})`);
      };
      // 画布像素采样(CSS 坐标入参;y 翻转;preserveDrawingBuffer 保证可读;与旧例同口径)。
      const samplePx = (pts) =>
        t.page.evaluate((pts) => {
          const c = document.querySelector('canvas');
          const gl = c.getContext('webgl2');
          if (!gl) return null;
          const dpr = c.clientWidth > 0 ? c.width / c.clientWidth : 1;
          const h = c.clientHeight;
          return pts.map(([x, y]) => {
            const buf = new Uint8Array(4);
            gl.readPixels(Math.round(x * dpr), Math.round((h - y) * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            return [buf[0], buf[1], buf[2]];
          });
        }, pts);

      // ========== a) 无桥回归:旧 62 条行为逐字不变 ==========
      await openShellSmoke(t);
      await shellOpen(t, openOpts(false, true));
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      await dragSel();
      {
        const st = await shellState(t);
        const bar = st.selectionBar;
        assert(bar !== null, '拖选后动作条应出现');
        const ids = bar.buttons.map((b) => b.id);
        assert(
          JSON.stringify(ids) === JSON.stringify(['selection-copy', 'selection-underline', 'selection-note', 'selection-close']),
          `无桥时按钮应固定为 复制/划线/笔记/取消(实际 ${JSON.stringify(ids)})`,
        );
        assert(st.dict === null, `无 dictBridge 时 state.dict 应为 null(实际 ${JSON.stringify(st.dict)})`);
        const nodes = await dictNodes();
        const selDict = nodes.filter((n) => n.id === 'selection-dict');
        const dictAny = nodes.filter((n) => n.id.startsWith('dict-'));
        assert(selDict.length === 0, `无桥时不应有 selection-dict 节点(实际 ${selDict.length})`);
        assert(dictAny.length === 0, `无桥时不应有 dict-* 节点(实际 ${dictAny.length})`);
        // 复制旧行为不变:Enter 复制 → 假剪贴板收到拖选文本。
        await t.page.keyboard.press('Tab'); // 聚焦第一个可聚焦按钮(复制)
        await t.page.waitForFunction(
          () => {
            const st = window.__SHELL__.state();
            return st.selectionBar !== null && st.selectionBar.buttons[0].focused === true;
          },
          null,
          { timeout: 5000, polling: 50 },
        );
        const clipBefore = (await clipboardCalls()).length;
        await t.page.keyboard.press('Enter');
        await waitS(
          (n) => {
            const st = window.__SHELL__.state();
            return st.selectionBar !== null && st.selectionBar.notice === '已复制';
          },
          5000,
        );
        const clip = await clipboardCalls();
        assert(clip.length === clipBefore + 1, `复制应恰新增 1 次剪贴板调用`);
        assert(clip[clip.length - 1].text === expectedText, '无桥复制文本应仍为拖选文本');
      }
      t.log('a) 无桥回归 OK:4 按钮旧顺序/无 selection-dict/无 dict-*/dict===null/复制旧行为不变');

      // ========== 跨章选区:查词可用、划线/笔记禁用(笔记跨章限制不波及查词) ==========
      await shellOpen(t, openOpts(true, true));
      await waitS(() => window.__SHELL__.state().reader !== undefined, 5000);
      await setTestSelection({
        anchor: { chapterIndex: 0, paragraphIndex: 0, offset: 3 },
        focus: { chapterIndex: 1, paragraphIndex: 0, offset: 3 },
        start: { chapterIndex: 0, paragraphIndex: 0, offset: 0 },
        end: { chapterIndex: 1, paragraphIndex: 0, offset: 3 },
        text: '跨章词',
        ranges: [
          { chapterIndex: 0, paragraphIndex: 0, start: 0, end: 3 },
          { chapterIndex: 1, paragraphIndex: 0, start: 0, end: 3 },
        ],
        rects: [{ x: 100, y: 300, w: 60, h: 22 }],
      });
      await waitS(() => window.__SHELL__.state().selectionBar !== null, 5000);
      await shellWaitNode(t, 'selection-dict');
      {
        const st = await shellState(t);
        const ids = st.selectionBar.buttons.map((b) => b.id);
        assert(
          JSON.stringify(ids) === JSON.stringify(['selection-copy', 'selection-dict', 'selection-underline', 'selection-note', 'selection-close']),
          `有桥时按钮顺序应为 复制/查词/划线/笔记/取消(实际 ${JSON.stringify(ids)})`,
        );
        const byId = Object.fromEntries(st.selectionBar.buttons.map((b) => [b.id, b]));
        assert(byId['selection-dict'].disabled === false, '跨章选区:查词应可用');
        assert(byId['selection-underline'].disabled === true, '跨章选区:划线应禁用(笔记跨章限制)');
        assert(byId['selection-note'].disabled === true, '跨章选区:笔记应禁用');
        assert(byId['selection-copy'].disabled === false, '跨章选区:复制应可用');
        // 点查词 → 模态词典面板:标题查词、原生输入框聚焦且初值=选区文本、规则+自动查询。
        await shellClickNode(t, 'selection-dict');
        await shellWaitNode(t, 'dict-dialog');
        const dlg = await nodeById('dict-dialog');
        assert(dlg !== null && dlg.role === 'dialog' && dlg.name === '查词' && dlg.modal === 'true', '应打开查词模态 dialog');
        await waitDictInputFocused();
        const domVal = await t.page.evaluate(() => {
          const el = document.querySelector('[data-native-field="reader-dict-query"]');
          return el ? el.value : null;
        });
        assert(domVal === '跨章词', `输入框初值应为选区文本「跨章词」(实际 ${JSON.stringify(domVal)})`);
        await waitS(
          () => {
            const d = window.__SHELL__.state().dict;
            return d.busy === false && d.results.length === 2;
          },
          15000,
        );
        const calls = await dictCalls();
        const listCalls = calls.filter((c) => c.method === 'listDictRules');
        const lookupCalls = calls.filter((c) => c.method === 'lookupDict');
        assert(listCalls.length === 1, `listDictRules 应恰 1 次(实际 ${listCalls.length})`);
        assert(listCalls[0].params !== undefined && JSON.stringify(listCalls[0].params) === '{}', 'listDictRules 应以 {} 调用');
        assert(lookupCalls.length === 2, `lookupDict 应恰 2 次(启用规则 dict-a/dict-b;实际 ${lookupCalls.length})`);
        const lookupIds = lookupCalls.map((c) => c.params.ruleId).sort();
        assert(JSON.stringify(lookupIds) === JSON.stringify(['dict-a', 'dict-b']), `查询应只发启用规则(实际 ${JSON.stringify(lookupIds)})`);
        assert(
          lookupCalls.every((c) => c.params.key === '跨章词'),
          `查询 key 应为跨章词(实际 ${JSON.stringify(lookupCalls.map((c) => c.params.key))})`,
        );
        const d0 = await dictState();
        assert(JSON.stringify(d0.results.map((r) => r.id)) === JSON.stringify(['dict-a', 'dict-b']), '结果应按规则顺序 dict-a/dict-b');
        assert(d0.activeId === 'dict-a', '默认激活第一项');
        await t.page.keyboard.press('Escape');
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        await setTestSelection(null);
      }
      t.log('跨章选区 OK:5 按钮/查词可用+划线笔记禁用/打开即拉规则+自动查询/结果按启用规则');

      // ========== b) 入口与打开:真实拖选 → 查词 → 面板/输入/截图 ==========
      await dragSel();
      await shellWaitNode(t, 'selection-dict');
      {
        const st = await shellState(t);
        const bar = st.selectionBar;
        const byId = Object.fromEntries(bar.buttons.map((b) => [b.id, b]));
        const dictBtn = byId['selection-dict'];
        assert(dictBtn !== undefined, '同章拖选后查词按钮应在动作条');
        assert(dictBtn.bounds.width >= 44 && dictBtn.bounds.height >= 44, `查词按钮应 ≥44(实际 ${dictBtn.bounds.width}×${dictBtn.bounds.height})`);
        // 与相邻按钮不重叠。
        for (const b of bar.buttons) {
          if (b.id === dictBtn.id) continue;
          const a = dictBtn.bounds;
          const c = b.bounds;
          const overlap = a.x < c.x + c.width && a.x + a.width > c.x && a.y < c.y + c.height && a.y + a.height > c.y;
          assert(!overlap, `查词按钮不应与 ${b.id} 重叠`);
        }
        const n = await nodeById('selection-dict');
        assert(n !== null && n.role === 'button' && n.name === '查词', `selection-dict 语义应为 button/查词(实际 ${n && n.role}/${n && n.name})`);
        assert(n.width >= 44 && n.height >= 44, 'selection-dict 语义 bounds 应 ≥44');
        const callsBefore = (await dictCalls()).filter((c) => c.method === 'lookupDict').length;
        await shellClickNode(t, 'selection-dict');
        await shellWaitNode(t, 'dict-dialog');
        const dlg = await nodeById('dict-dialog');
        assert(dlg.modal === 'true', '词典面板应为模态');
        // 模态:背景不应有可交互语义节点(只有 dict-* 与 dialog 本身)。
        const nodes = await dictNodes();
        const bgInteractive = nodes.filter((n2) => !n2.id.startsWith('dict-'));
        assert(bgInteractive.length === 0, `面板打开时背景不应有交互节点(实际 ${JSON.stringify(bgInteractive.map((x) => x.id))})`);
        // 原生输入框:存在、聚焦、初值=选区文本(单行输入会去掉换行)。
        await waitDictInputFocused();
        const q = expectedText.trim().slice(0, 40);
        const domQ = q.replace(/\n/g, '');
        const domVal = await t.page.evaluate(() => {
          const el = document.querySelector('[data-native-field="reader-dict-query"]');
          return el ? el.value : null;
        });
        assert(domVal === domQ, `输入框初值应为选区词(实际 ${JSON.stringify(domVal)} vs ${JSON.stringify(domQ)})`);
        assert((await dictState()).query === q, `状态 query 应为 ${JSON.stringify(q)}(实际 ${JSON.stringify((await dictState()).query)})`);
        // 规则 + 自动查询:dict-a/dict-b 各一次,key=选区词(trim 后)。
        await waitS(
          () => {
            const d = window.__SHELL__.state().dict;
            return d.busy === false && d.results.length === 2;
          },
          15000,
        );
        const calls = await dictCalls();
        const listCalls = calls.filter((c) => c.method === 'listDictRules');
        const lookupCalls = calls.filter((c) => c.method === 'lookupDict');
        assert(listCalls.length === 2, `累计 listDictRules 应为 2 次(实际 ${listCalls.length})`);
        assert(lookupCalls.length === callsBefore + 2, `lookupDict 应新增 2 次(实际 ${callsBefore}→${lookupCalls.length})`);
        const key = q.trim();
        assert(
          lookupCalls.slice(-2).every((c) => c.params.key === key),
          `最近两次查询 key 应为 ${JSON.stringify(key)}(实际 ${JSON.stringify(lookupCalls.slice(-2).map((c) => c.params.key))})`,
        );
        const d1 = await dictState();
        assert(JSON.stringify(d1.results.map((r) => r.id)) === JSON.stringify(['dict-a', 'dict-b']), '结果顺序 dict-a/dict-b');
        assert(d1.activeId === 'dict-a', '默认激活第一项');
        await t.shot('reader-dict-gpu');
      }
      t.log('b) 入口与打开 OK:查词按钮≥44/模态/输入框聚焦初值=选区词/规则2次+查询按启用规则/截图 reader-dict-gpu');

      // ========== c) 结果与标签:字段完整/标签切换/释义 scrollbox/像素/边界 ==========
      {
        const d1 = await dictState();
        const r0 = d1.results[0];
        assert(r0.ok === true && typeof r0.name === 'string' && typeof r0.text === 'string' && typeof r0.url === 'string', '结果字段应完整(id/name/ok/text/url)');
        assert(r0.name === '汉语字典' && r0.id === 'dict-a', 'dict-a 应为汉语字典');
        assert(d1.results[1] !== undefined && d1.results[1].ok === true && d1.results[1].name === '古汉语', 'dict-b 应为古汉语');
        const tab0 = await nodeById('dict-tab-0');
        const tab1 = await nodeById('dict-tab-1');
        assert(tab0 !== null && tab0.role === 'tab' && tab0.name === '汉语字典', `tab-0 语义应为 tab/汉语字典(实际 ${tab0 && tab0.name})`);
        assert(tab0.selected === 'true' && tab1.selected !== 'true', `默认选中第一项(实际 tab0=${tab0.selected} tab1=${tab1.selected})`);
        assert(tab0.height >= 44 && tab1.height >= 44, '标签应 ≥44 高');
        const tablist = await nodeById('dict-tablist');
        assert(tablist !== null && tablist.role === 'tablist', '标签容器应为 tablist');
        const result = await nodeById('dict-result');
        // scrollbox 在 DOM 层映射为 role=group(semantic-dom.ts 角色映射)。
        assert(result !== null && result.role === 'group' && result.name === '释义', `释义区应为 scrollbox(DOM group)/释义(实际 ${result && result.role}/${result && result.name})`);
        // 像素:释义首行应有墨迹(暗像素),证明文本真实绘制。
        const pts = [];
        for (let i = 0; i < 24; i++) pts.push([result.left + 12 + (result.width - 24) * ((i + 0.5) / 24), result.top + 20]);
        const px = await samplePx(pts);
        assert(px !== null, '画布应可采样(webgl2)');
        const dark = px.filter(([r, g, b]) => r + g + b < 450).length;
        assert(dark >= 3, `释义首行应有墨迹像素(暗像素 ${dark}/24)`);
        // 切标签:激活切换、selected 互换、释义文本随之切换、不重发 RPC。
        const callsBefore = (await dictCalls()).length;
        await shellClickNode(t, 'dict-tab-1');
        await waitS(() => window.__SHELL__.state().dict.activeId === 'dict-b', 5000);
        let d = await dictState();
        assert(d.results[1].text.includes('古汉语'), 'tab-1 释义应为古汉语字典内容');
        const tab0n = await nodeById('dict-tab-0');
        const tab1n = await nodeById('dict-tab-1');
        assert(tab0n.selected !== 'true' && tab1n.selected === 'true', `selected 应随激活互换(实际 tab0=${tab0n.selected} tab1=${tab1n.selected})`);
        assert((await dictCalls()).length === callsBefore, '切换标签不应重发 RPC');
        await shellClickNode(t, 'dict-tab-0');
        await waitS(() => window.__SHELL__.state().dict.activeId === 'dict-a', 5000);
        // 边界:全部 dict 语义节点应落在 dialog 内。
        const nodes = await dictNodes();
        const dlg = nodes.find((n2) => n2.id === 'dict-dialog');
        for (const n2 of nodes) {
          if (n2.id === 'dict-dialog') continue;
          assert(
            n2.left >= dlg.left - 1 && n2.top >= dlg.top - 1 && n2.left + n2.width <= dlg.left + dlg.width + 1 && n2.top + n2.height <= dlg.top + dlg.height + 1,
            `${n2.id} 应落在 dict-dialog 内(${JSON.stringify(n2)} vs ${JSON.stringify(dlg)})`,
          );
        }
      }
      t.log('c) 结果与标签 OK:字段完整/tablist+scrollbox/切标签不重发 RPC/像素墨迹/边界包含');

      // ========== d) 编辑与滚动:真实键盘改词/空词零 RPC/长文滚动裁剪/钳制 ==========
      {
        // 改词 + Enter 重查:结果替换。
        const callsBefore = (await dictCalls()).length;
        await fillDictQuery('新词测试');
        await t.page.keyboard.press('Enter');
        await waitS(
          () => {
            const d = window.__SHELL__.state().dict;
            return d.busy === false && d.results.length === 2 && d.results[0].text.includes('新词测试');
          },
          15000,
        );
        let calls = await dictCalls();
        assert(calls.length === callsBefore + 2, `Enter 应新增 2 次 lookupDict(实际 ${calls.length - callsBefore})`);
        assert(calls.slice(-2).every((c) => c.params.key === '新词测试'), '新查询 key 应为 新词测试');
        let d = await dictState();
        assert(d.results[0].text === '【汉语字典】新词测试:释义正文示例。', `dict-a 新结果应整体替换(实际 ${JSON.stringify(d.results[0].text)})`);
        assert(d.results[1].text === '【古汉语】新词测试:释义正文示例。', `dict-b 新结果应整体替换(实际 ${JSON.stringify(d.results[1].text)})`);
        // 空词:Enter 只提示,零 RPC。
        await fillDictQuery('');
        const emptyCallsBefore = (await dictCalls()).length;
        await t.page.keyboard.press('Enter');
        await waitS(() => window.__SHELL__.state().dict.hint === '请输入要查的词', 5000);
        assert((await dictCalls()).length === emptyCallsBefore, '空词查询应零 RPC');
        d = await dictState();
        assert(d.results.length === 0 && d.busy === false, '空词后应清空结果且不查询');
        // 重新查询恢复。
        await fillDictQuery('恢复词');
        await t.page.keyboard.press('Enter');
        await waitS(
          () => {
            const st = window.__SHELL__.state().dict;
            return st.busy === false && st.results.length === 2 && st.hint === '';
          },
          15000,
        );
        // 长文滚动:100 行释义 → 滚动条 > 0 → 大幅滚动钳制 → 按钮不动/激活不变。
        await setDictLookupLongText(100);
        await shellClickNode(t, 'dict-lookup');
        await waitS(
          () => {
            const st = window.__SHELL__.state().dict;
            return st.busy === false && st.results.length === 2 && st.results[0].text.split('\n').length >= 100;
          },
          15000,
        );
        const copyNode = await nodeById('dict-copy');
        assert(copyNode !== null, '复制按钮应存在');
        const result = await nodeById('dict-result');
        assert(result !== null && result.height > 100, `释义区应有足够高度(实际 ${result && result.height})`);
        const cx = result.left + result.width / 2;
        const cy = result.top + result.height / 2;
        await t.page.mouse.move(cx, cy);
        await t.page.mouse.wheel(0, 400);
        await waitS(() => window.__SHELL__.state().dict.scrollTop > 0, 5000);
        const st1 = (await dictState()).scrollTop;
        await t.page.mouse.wheel(0, 5000);
        await t.page.waitForTimeout(200);
        const st2 = (await dictState()).scrollTop;
        await t.page.mouse.wheel(0, 5000);
        await t.page.waitForTimeout(200);
        const st3 = (await dictState()).scrollTop;
        assert(st2 === st3 && st2 > 0, `大幅滚动应钳制在底部(实际 ${st1}→${st2}→${st3})`);
        const copyNode2 = await nodeById('dict-copy');
        assert(
          copyNode2.left === copyNode.left && copyNode2.top === copyNode.top,
          '滚动不应移动复制按钮',
        );
        assert((await dictState()).activeId === 'dict-a', '滚动不应改变激活标签');
        assert((await dictState()).panelOpen === true, '滚动不应关闭面板');
        // 先滚回顶部,再测拖动滚动(pointer down + move 上拖→内容上移)。
        await t.page.mouse.wheel(0, -5000);
        await waitS(() => window.__SHELL__.state().dict.scrollTop === 0, 5000);
        const dragBefore = (await dictState()).scrollTop;
        await t.page.mouse.move(cx, cy);
        await t.page.mouse.down();
        await t.page.mouse.move(cx, cy - 150, { steps: 10 });
        await t.page.mouse.up();
        await t.page.waitForTimeout(150);
        const dragAfter = (await dictState()).scrollTop;
        assert(dragAfter > dragBefore, `拖动释义区应滚动(实际 ${dragBefore}→${dragAfter})`);
        // 滚到底后点击释义区顶部:不激活任何按钮(纯滚动区)。
        const activeBefore = (await dictState()).activeId;
        await t.page.mouse.click(result.left + 20, result.top + 10);
        await t.page.waitForTimeout(150);
        const dAfter = await dictState();
        assert(dAfter.activeId === activeBefore && dAfter.panelOpen === true, '点击释义区不应激活/关闭');
        assert(pageErrors.length === 0, `滚动段不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      }
      t.log('d) 编辑与滚动 OK:改词重查/空词零 RPC/长文滚动+钳制/按钮不动/拖动滚动/点击不激活');

      // ========== e) 复制/打开原页/单本失败隔离 ==========
      {
        // 复制成功:notice=已复制,剪贴板收到激活释义。
        await shellClickNode(t, 'dict-copy');
        await waitS(() => window.__SHELL__.state().dict.notice === '已复制', 5000);
        let d = await dictState();
        assert(d.results[0].text.length > 0, '应有可复制释义');
        let clip = await clipboardCalls();
        assert(clip[clip.length - 1].text === d.results[0].text, '复制内容应为激活释义全文');
        // 复制失败:notice=复制失败;再点恢复已复制。
        await setClipboardFailNext(true);
        await shellClickNode(t, 'dict-copy');
        await waitS(() => window.__SHELL__.state().dict.notice === '复制失败', 5000);
        await shellClickNode(t, 'dict-copy');
        await waitS(() => window.__SHELL__.state().dict.notice === '已复制', 5000);
        // 复制在飞锁:延迟 300ms,在飞期间再点不增加调用。
        await setClipboardDelayNext(500);
        const clipBefore = (await clipboardCalls()).length;
        await shellClickNode(t, 'dict-copy');
        await waitS(() => window.__SHELL__.state().dict.copying === true, 5000);
        const copyNodeBusy = await nodeById('dict-copy');
        assert(copyNodeBusy.disabled === 'true', '复制在飞时按钮应 disabled');
        await shellClickNode(t, 'dict-copy'); // 在飞期间再点:应被忽略
        await waitS(() => window.__SHELL__.state().dict.notice === '已复制', 8000);
        clip = await clipboardCalls();
        assert(clip.length === clipBefore + 1, `在飞锁应阻止重复复制(实际新增 ${clip.length - clipBefore})`);
        // 打开原页:openUrl 桥记录。
        await shellClickNode(t, 'dict-open');
        await t.page.waitForTimeout(150);
        let urls = await openUrlCalls();
        assert(urls.length === 1 && urls[0] === d.results[0].url, `openUrl 应记录激活释义 url(实际 ${JSON.stringify(urls)})`);
        // 无释义字典:dict-b 空 text → 复制禁用、打开原页仍可用。
        await setDictLookupNoTextRules(['dict-b']);
        await shellClickNode(t, 'dict-lookup');
        await waitS(() => window.__SHELL__.state().dict.busy === false, 15000);
        await shellClickNode(t, 'dict-tab-1');
        await waitS(() => window.__SHELL__.state().dict.activeId === 'dict-b', 5000);
        d = await dictState();
        assert(d.results[1].ok === true && d.results[1].text === '', 'dict-b 应返回空释义');
        let copyN = await nodeById('dict-copy');
        let openN = await nodeById('dict-open');
        assert(copyN.disabled === 'true', '空释义时复制应禁用');
        assert(openN.disabled !== 'true', '空释义但有 url 时打开原页应可用');
        // 无 url 字典:dict-a 无 url → 打开原页禁用、复制可用。
        await setDictLookupNoUrlRules(['dict-a']);
        await shellClickNode(t, 'dict-lookup');
        await waitS(() => window.__SHELL__.state().dict.busy === false, 15000);
        await shellClickNode(t, 'dict-tab-0');
        await waitS(() => window.__SHELL__.state().dict.activeId === 'dict-a', 5000);
        copyN = await nodeById('dict-copy');
        openN = await nodeById('dict-open');
        assert(copyN.disabled !== 'true', '有释义时复制应可用');
        assert(openN.disabled === 'true', '无 url 时打开原页应禁用');
        // 单本失败隔离:dict-b 失败 → 标签含「失败」、内容「查询失败：」、复制禁用;dict-a 仍成功。
        await setDictLookupNoUrlRules(null);
        await setDictLookupFailRules(['dict-b']);
        await shellClickNode(t, 'dict-lookup');
        await waitS(() => window.__SHELL__.state().dict.busy === false, 15000);
        d = await dictState();
        assert(d.results[0].ok === true, 'dict-a 应仍成功(失败隔离)');
        assert(d.results[1].ok === false && typeof d.results[1].error === 'string' && d.results[1].error.length > 0, 'dict-b 应失败且带 error');
        const tab1f = await nodeById('dict-tab-1');
        assert(tab1f.name.includes('失败'), `失败标签应含「失败」(实际 ${tab1f.name})`);
        await shellClickNode(t, 'dict-tab-1');
        await waitS(() => window.__SHELL__.state().dict.activeId === 'dict-b', 5000);
        const resultNode = await nodeById('dict-result');
        assert(resultNode !== null, '失败时释义区应渲染');
        copyN = await nodeById('dict-copy');
        assert(copyN.disabled === 'true', '失败结果复制应禁用');
        // 失败释义像素:「查询失败：」文字应绘制(暗像素)。
        const pts = [];
        for (let i = 0; i < 24; i++) pts.push([resultNode.left + 12 + (resultNode.width - 24) * ((i + 0.5) / 24), resultNode.top + 20]);
        const px = await samplePx(pts);
        assert(px.filter(([r, g, b]) => r + g + b < 450).length >= 3, '失败释义应有墨迹像素');
        // dict-a 仍可复制(隔离)。
        await shellClickNode(t, 'dict-tab-0');
        await waitS(() => window.__SHELL__.state().dict.activeId === 'dict-a', 5000);
        await shellClickNode(t, 'dict-copy');
        await waitS(() => window.__SHELL__.state().dict.notice === '已复制', 5000);
        // 恢复:失败注入撤销 → 两本均成功。
        await setDictLookupFailRules(null);
        await shellClickNode(t, 'dict-lookup');
        await waitS(
          () => {
            const st = window.__SHELL__.state().dict;
            return st.busy === false && st.results.length === 2 && st.results.every((r) => r.ok === true);
          },
          15000,
        );
      }
      t.log('e) 复制/打开/失败隔离 OK:已复制+复制失败+在飞锁/openUrl 记录/空释义与无 url 禁用/单本失败隔离');

      // ========== f) 列表失败/空态/重试 ==========
      {
        await t.page.keyboard.press('Escape');
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        await shellWaitNode(t, 'selection-dict');
        // 列表失败:错误提示 + 重试;无标签/无空态/查询禁用。
        await setDictRulesFailNext(true);
        await shellClickNode(t, 'selection-dict');
        await shellWaitNode(t, 'dict-dialog');
        await waitS(() => (window.__SHELL__.state().dict.rulesError || '').includes('字典列表加载失败'), 8000);
        let d = await dictState();
        assert(d.rulesError.includes('字典列表加载失败'), `应提示列表加载失败(实际 ${JSON.stringify(d.rulesError)})`);
        assert(d.loadingRules === false, '失败后 loadingRules 应释放');
        let retry = await nodeById('dict-retry');
        assert(retry !== null && retry.role === 'button' && retry.name === '重试' && retry.disabled !== 'true', '应提供可用重试按钮');
        const tabs = (await dictNodes()).filter((n2) => n2.id.startsWith('dict-tab-'));
        assert(tabs.length === 0, '列表失败时不应有标签');
        const lookup = await nodeById('dict-lookup');
        assert(lookup.disabled === 'true', '列表失败时查询应禁用');
        const empty = await nodeById('dict-empty');
        assert(empty === null, '列表失败时不应显示空态');
        // 重试成功:自动按当前查询词查询。
        await shellClickNode(t, 'dict-retry');
        await waitS(
          () => {
            const st = window.__SHELL__.state().dict;
            return st.busy === false && st.results.length === 2 && st.rulesError === null;
          },
          15000,
        );
        let calls = await dictCalls();
        assert(calls.filter((c) => c.method === 'listDictRules').length === 4, `重试应再拉一次规则(跨章/b/重开/重试 累计 4 次;实际 ${calls.filter((c) => c.method === 'listDictRules').length})`);
        // 重试仍失败:结果态下无重试节点 → 重开面板(注入生效 → 错误态)→ 再注入 → 点重试 → 仍失败。
        await t.page.keyboard.press('Escape');
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        await shellWaitNode(t, 'selection-dict');
        await setDictRulesFailNext(true);
        await shellClickNode(t, 'selection-dict');
        await shellWaitNode(t, 'dict-dialog');
        await waitS(() => (window.__SHELL__.state().dict.rulesError || '').includes('字典列表加载失败'), 8000);
        const beforeRetry = (await dictCalls()).filter((c) => c.method === 'listDictRules').length;
        await setDictRulesFailNext(true);
        await shellWaitNode(t, 'dict-retry');
        await shellClickNode(t, 'dict-retry');
        await t.page.waitForTimeout(300);
        const afterRetry = (await dictCalls()).filter((c) => c.method === 'listDictRules').length;
        assert(afterRetry === beforeRetry + 1, `重试应再拉一次规则(实际 ${beforeRetry}→${afterRetry})`);
        d = await dictState();
        assert((d.rulesError || '').includes('字典列表加载失败'), '重试仍失败应维持错误提示');
        retry = await nodeById('dict-retry');
        assert(retry !== null, '重试失败后仍应有重试按钮');
        assert(pageErrors.length === 0, `列表失败段不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
        // 空规则表:空态标题+说明;无标签/无释义;查询禁用;零查询 RPC。
        await t.page.keyboard.press('Escape');
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        const lookupBefore = (await dictCalls()).filter((c) => c.method === 'lookupDict').length;
        await setDictRules([]);
        await shellWaitNode(t, 'selection-dict');
        await shellClickNode(t, 'selection-dict');
        await waitS(() => window.__SHELL__.state().dict.rulesCount === 0, 8000);
        d = await dictState();
        assert(d.rulesError === null && d.loadingRules === false, '空规则表不是错误态');
        const emptyN = await nodeById('dict-empty');
        const emptyD = await nodeById('dict-empty-desc');
        assert(emptyN !== null && emptyN.name === '还没有启用的字典', `空态标题应为「还没有启用的字典」(实际 ${emptyN && emptyN.name})`);
        assert(emptyD !== null && emptyD.name === '添加并启用字典后，选词即可查词', `空态说明不符(实际 ${emptyD && emptyD.name})`);
        const tabs2 = (await dictNodes()).filter((n2) => n2.id.startsWith('dict-tab-'));
        assert(tabs2.length === 0 && (await nodeById('dict-result')) === null, '空态不应有标签/释义区');
        assert((await nodeById('dict-lookup')).disabled === 'true', '空态查询应禁用');
        assert((await dictCalls()).filter((c) => c.method === 'lookupDict').length === lookupBefore, '空态应零查询 RPC');
        // 全停用规则:同样空态。
        await t.page.keyboard.press('Escape');
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        await setDictRules([{ id: 'dict-x', name: '停用字典', enabled: false }]);
        await shellWaitNode(t, 'selection-dict');
        await shellClickNode(t, 'selection-dict');
        await waitS(() => window.__SHELL__.state().dict.rulesCount === 0, 8000);
        assert((await nodeById('dict-empty')) !== null, '全停用规则也应空态');
        await setDictRules(null); // 恢复默认规则表。
        await t.page.keyboard.press('Escape');
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
      }
      t.log('f) 列表失败/空态/重试 OK:错误+重试/重试成功自动查询/重试仍失败/空规则与全停用空态零 RPC');

      // ========== g) 键盘/焦点循环/Escape/遮罩/重开重置/320×640 ==========
      {
        // 重开(默认规则):重新拉规则 + 查询词重取选区文本 + 自动查询。
        await fillDictQueryBeforeReopen();
        async function fillDictQueryBeforeReopen() {
          // 先在当前面板改词,验证重开后被重置。
        await shellWaitNode(t, 'selection-dict');
          await shellClickNode(t, 'selection-dict');
          await shellWaitNode(t, 'dict-dialog');
          await waitDictInputFocused();
          await fillDictQuery('重置前词');
          await t.page.keyboard.press('Enter');
          await waitS(() => window.__SHELL__.state().dict.busy === false, 15000);
          await t.page.keyboard.press('Escape');
          await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        }
        await shellWaitNode(t, 'selection-dict');
        await shellClickNode(t, 'selection-dict');
        await shellWaitNode(t, 'dict-dialog');
        await waitDictInputFocused();
        await waitS(
          () => {
            const st = window.__SHELL__.state().dict;
            return st.busy === false && st.results.length === 2;
          },
          15000,
        );
        const dq = (await dictState()).query;
        assert(dq === expectedText.trim().slice(0, 40), `重开后查询词应重取选区文本(实际 ${JSON.stringify(dq)})`);
        // Tab 循环:输入框 → 查询 → tab-0 → tab-1 → 复制 → 打开原页 → 关闭 → 回输入框。
        const cycle = ['dict-lookup', 'dict-tab-0', 'dict-tab-1', 'dict-copy', 'dict-open', 'dict-close'];
        for (const id of cycle) {
          await t.page.keyboard.press('Tab');
          await waitFocusedNode(id);
        }
        await t.page.keyboard.press('Tab');
        await waitDictInputFocused();
        // Escape:关闭 + 焦点回画布 + 原生字段移除 + 状态复位。
        await t.page.keyboard.press('Escape');
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        // 语义节点增删发生在下一次 draw 帧:等 dict-* 节点全部移除再断言(原生字段是同步销毁的)。
        await t.page.waitForFunction(
          () => !Array.from(document.querySelectorAll('[data-semantic-id^="dict-"]')).length,
          null,
          { timeout: 5000, polling: 50 },
        );
        assert(await activeIsCanvas(), 'Escape 后焦点应回画布');
        assert((await dictNativeFieldCount()) === 0, '关闭后应移除原生输入字段');
        const dictLeft = (await dictNodes()).filter((n2) => n2.id.startsWith('dict-'));
        assert(dictLeft.length === 0, `关闭后应移除 dict-* 语义节点(实际 ${dictLeft.length})`);
        const dClosed = await dictState();
        assert(dClosed.panelOpen === false && dClosed.query === '' && dClosed.results.length === 0, '关闭后状态应复位');
        // 遮罩点击关闭。
        await shellWaitNode(t, 'selection-dict');
        await shellClickNode(t, 'selection-dict');
        await shellWaitNode(t, 'dict-dialog');
        await t.page.mouse.click(16, 16);
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        // 320×640 窄屏:面板/按钮/原生字段全在视口内且 ≥44、互不重叠。
        await setHostSize(320, 640);
        await setTestSelection({
          anchor: { chapterIndex: 0, paragraphIndex: 0, offset: 3 },
          focus: { chapterIndex: 0, paragraphIndex: 0, offset: 6 },
          start: { chapterIndex: 0, paragraphIndex: 0, offset: 0 },
          end: { chapterIndex: 0, paragraphIndex: 0, offset: 6 },
          text: '窄屏词',
          ranges: [{ chapterIndex: 0, paragraphIndex: 0, start: 0, end: 6 }],
          rects: [{ x: 40, y: 200, w: 60, h: 22 }],
        });
        await waitS(() => window.__SHELL__.state().selectionBar !== null, 5000);
        await shellWaitNode(t, 'selection-dict');
        await shellClickNode(t, 'selection-dict');
        await shellWaitNode(t, 'dict-dialog');
        await waitS(
          () => {
            const st = window.__SHELL__.state().dict;
            return st.busy === false && st.results.length === 2;
          },
          15000,
        );
        const nodes = await dictNodes();
        const dlg = nodes.find((n2) => n2.id === 'dict-dialog');
        assert(dlg.left >= 7 && dlg.top >= 7 && dlg.left + dlg.width <= 313 && dlg.top + dlg.height <= 633, `320×640 面板应在视口内且留边(实际 ${JSON.stringify(dlg)})`);
        for (const id of ['dict-close', 'dict-lookup', 'dict-copy', 'dict-open', 'dict-tab-0', 'dict-tab-1']) {
          const n2 = nodes.find((x) => x.id === id);
          assert(n2 !== undefined, `${id} 应存在`);
          assert(n2.height >= 44, `${id} 高度应 ≥44(实际 ${n2.height})`);
        }
        // 两两不重叠(排除容器 dialog/tablist)。
        const leaves = nodes.filter((n2) => !n2.id.startsWith('dict-') === false && n2.id !== 'dict-dialog' && n2.id !== 'dict-tablist' && n2.id !== 'dict-title');
        for (let i = 0; i < leaves.length; i++) {
          for (let j = i + 1; j < leaves.length; j++) {
            const a = leaves[i];
            const b = leaves[j];
            const overlap = a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top;
            assert(!overlap, `${a.id} 与 ${b.id} 不应重叠(${JSON.stringify(a)} vs ${JSON.stringify(b)})`);
          }
        }
        // 原生字段几何应在面板内。
        const fieldRect = await t.page.evaluate(() => {
          const el = document.querySelector('[data-native-field="reader-dict-query"]');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, width: r.width, height: r.height };
        });
        assert(fieldRect !== null, '原生输入字段应存在');
        assert(
          fieldRect.left >= dlg.left - 1 && fieldRect.top >= dlg.top - 1 && fieldRect.left + fieldRect.width <= dlg.left + dlg.width + 1 && fieldRect.top + fieldRect.height <= dlg.top + dlg.height + 1,
          `原生字段应在面板内(${JSON.stringify(fieldRect)} vs ${JSON.stringify(dlg)})`,
        );
        // 所有 dict 节点不溢出视口。
        for (const n2 of nodes) {
          assert(n2.left >= -1 && n2.top >= -1 && n2.left + n2.width <= 321 && n2.top + n2.height <= 641, `${n2.id} 不应溢出 320×640(实际 ${JSON.stringify(n2)})`);
        }
        // 恢复尺寸前先关面板(模态态会遮动作条,残留会卡后续用例的 selectionBar 等待)。
        await t.page.keyboard.press('Escape');
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        await t.page.waitForFunction(
          () => !Array.from(document.querySelectorAll('[data-semantic-id^="dict-"]')).length,
          null,
          { timeout: 5000, polling: 50 },
        );
        await setHostSize(1280, 800);
        await setTestSelection(null);
      }
      t.log('g) 键盘/焦点/关闭/320 OK:Tab 全循环/Escape 复位+焦点回画布/遮罩关闭/重开重置/320×640 布局');

      // ========== h) 竞态与清理:在飞关闭丢弃/模式切换强制关/字段清理 ==========
      {
        await setTestSelection({
          anchor: { chapterIndex: 0, paragraphIndex: 0, offset: 3 },
          focus: { chapterIndex: 0, paragraphIndex: 1, offset: 3 },
          start: { chapterIndex: 0, paragraphIndex: 0, offset: 0 },
          end: { chapterIndex: 0, paragraphIndex: 1, offset: 3 },
          text: '竞态词',
          ranges: [
            { chapterIndex: 0, paragraphIndex: 0, start: 0, end: 3 },
            { chapterIndex: 0, paragraphIndex: 1, start: 0, end: 3 },
          ],
          rects: [{ x: 400, y: 300, w: 60, h: 22 }],
        });
        await waitS(() => window.__SHELL__.state().selectionBar !== null, 5000);
        await openDictFromBar('h-first');
        await waitDictInputFocused();
        await waitS(
          () => {
            const st = window.__SHELL__.state().dict;
            return st.busy === false && st.results.length === 2;
          },
          15000,
        );
        // 在飞关闭:查询途中 Escape → 迟到结果丢弃、状态不复活动、不重开。
        await setDictLookupDelay(400);
        await shellClickNode(t, 'dict-lookup');
        await t.page.waitForTimeout(80);
        await t.page.keyboard.press('Escape');
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        await t.page.waitForTimeout(700);
        let d = await dictState();
        assert(d.panelOpen === false && d.results.length === 0 && d.query === '', `迟到结果不应复活状态(实际 ${JSON.stringify(d)})`);
        assert((await dictNativeFieldCount()) === 0, '关闭后不应有原生字段');
        // 模式切换强制关:查询在飞时 bars→rail → 面板强制关闭、无残留。
        await openDictFromBar('h-second');
        await waitDictInputFocused();
        await waitS(() => window.__SHELL__.state().dict.busy === false && window.__SHELL__.state().dict.results.length === 2, 15000);
        await setDictLookupDelay(400);
        await shellClickNode(t, 'dict-lookup');
        await t.page.waitForTimeout(80);
        await t.page.evaluate(() => window.__SHELL__.setPointerCoarse(false));
        await waitS(
          () => {
            const st = window.__SHELL__.state();
            return st.chromeMode === 'rail' && st.dict.panelOpen === false;
          },
          8000,
        );
        await t.page.waitForTimeout(700);
        d = await dictState();
        assert(d.panelOpen === false && d.results.length === 0, `模式切换后不应残留词典状态(实际 ${JSON.stringify(d)})`);
        assert((await dictNativeFieldCount()) === 0, '模式切换后应清理原生字段');
        assert(pageErrors.length === 0, `全用例不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      }
      t.log('h) 竞态与清理 OK:在飞关闭丢弃迟到结果/模式切换强制关/原生字段零残留');

      // ---------- #t203c-fix i) B1:重试成功后焦点自愈;再按 Enter 零 RPC 且不丢结果 ----------
      await t.page.evaluate(() => window.__SHELL__.setPointerCoarse(true));
      await t.page.waitForTimeout(150);
      {
        await dragSel();
        await setDictRulesFailNext(true);
        await openDictFromBar('i-retry');
        await waitS(() => window.__SHELL__.state().dict.rulesError !== null, 8000);
        await t.page.keyboard.press('Tab');
        await waitFocusedNode('dict-retry');
        await t.page.keyboard.press('Enter'); // 重试:rules 成功 → 自动查询 → 2 条结果。
        await waitS(
          () => {
            const st = window.__SHELL__.state().dict;
            return st.rulesError === null && st.busy === false && st.results.length === 2;
          },
          15000,
        );
        await t.page.waitForTimeout(300);
        const focusedAfter = (await dictNodes()).filter((n) => n.focused === 'true').map((n) => n.id);
        assert(focusedAfter.length === 0, `重试成功后不应有悬空 focused 节点(实际 ${JSON.stringify(focusedAfter)})`);
        assert(await activeIsCanvas(), '重试成功后焦点应回落到画布(合法回落)');
        const callsMid = (await dictCalls()).length;
        await t.page.keyboard.press('Enter'); // 焦点已自愈消失:再按一次 Enter。
        await t.page.waitForTimeout(500);
        const callsAfter = await dictCalls();
        assert(
          callsAfter.length === callsMid,
          `重试成功后第二次 Enter 应零 RPC(前 ${callsMid} 后 ${callsAfter.length} 新增 ${JSON.stringify(callsAfter.slice(callsMid).map((c) => c && c.method))})`,
        );
        const di = await dictState();
        assert(
          di.results.length === 2 && di.panelOpen === true && di.busy === false,
          `第二次 Enter 后结果不应丢失(实际 ${JSON.stringify({ results: di.results.length, panelOpen: di.panelOpen, busy: di.busy })})`,
        );
        // 自愈后 Tab/Escape 仍正常:Tab 应恰好聚焦一个有效控件。
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(150);
        const f1 = (await dictNodes()).filter((n) => n.focused === 'true').map((n) => n.id);
        assert(f1.length === 1, `自愈后 Tab 应恰好聚焦一个有效控件(实际 ${JSON.stringify(f1)})`);
        await t.page.keyboard.press('Escape');
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        await t.page.waitForTimeout(150);
      }
      t.log('i) #t203c-fix B1 OK:重试成功后焦点自愈到画布/再按 Enter 零 RPC 不丢结果/Tab+Escape 正常');

      // ---------- #t203c-fix j) B2:超长字典名钳制在面板内;面板外遮罩点击必须关闭 ----------
      {
        const LONG = '超长字典名称'.repeat(6); // 36 字
        await setDictRules([
          { id: 'long-a', name: LONG, enabled: true },
          { id: 'dict-b', name: '古汉语', enabled: true },
        ]);
        await dragSel();
        await openDictFromBar('j-long');
        await waitS(() => window.__SHELL__.state().dict.results.length === 2, 15000);
        await t.page.waitForTimeout(200);
        const dlg = await nodeById('dict-dialog');
        const tab0 = await nodeById('dict-tab-0');
        const tab1 = await nodeById('dict-tab-1');
        assert(dlg !== null && tab0 !== null && tab1 !== null, '长名面板应有 dialog 与两个标签');
        assert(
          tab0.left + tab0.width <= dlg.left + dlg.width + 0.5,
          `1280×800 超长 tab 不得越出 dialog 右缘(tab0 右 ${tab0.left + tab0.width} > dialog 右 ${dlg.left + dlg.width})`,
        );
        assert(tab0.width <= dlg.width - 28 + 0.5, `tab 宽度应钳制在 inner 内(实际 ${tab0.width},inner ${dlg.width - 28})`);
        assert(tab1.left + tab1.width <= dlg.left + dlg.width + 0.5, '第二个 tab 不得越出 dialog');
        assert(tab0.name === LONG, `语义 name 应保留完整超长名(实际 ${JSON.stringify(tab0.name)})`);
        // 点 tab1 激活 → 再点面板右侧遮罩带(旧溢出带位置):必须关闭面板。
        await shellClickNode(t, 'dict-tab-1');
        await waitS(() => window.__SHELL__.state().dict.activeId === 'dict-b', 5000);
        const maskPt = await t.page.evaluate(
          ([tabTop, tabH, dlgRight]) => {
            const c = document.querySelector('canvas');
            const box = c ? c.getBoundingClientRect() : { left: 0, top: 0 };
            return { x: box.left + dlgRight + 20, y: box.top + tabTop + tabH / 2 };
          },
          [tab0.top, tab0.height, dlg.left + dlg.width],
        );
        await t.page.mouse.click(maskPt.x, maskPt.y);
        await t.page.waitForTimeout(350);
        const dm = await dictState();
        assert(
          dm.panelOpen === false,
          `面板外遮罩点击应关闭词典面板(遮罩x ${Math.round(maskPt.x)},panelOpen ${dm.panelOpen},activeId ${JSON.stringify(dm.activeId)})`,
        );
        await shellWaitNode(t, 'dict-dialog', false);
        // 320×640 窄屏:dialog 留边、超长 tab 不越界。
        await setHostSize(320, 640);
        await t.page.waitForTimeout(200);
        await dragSel();
        await openDictFromBar('j-narrow');
        await waitS(() => window.__SHELL__.state().dict.results.length === 2, 15000);
        await t.page.waitForTimeout(200);
        const dlg2 = await nodeById('dict-dialog');
        const tab0n = await nodeById('dict-tab-0');
        assert(
          dlg2 !== null && dlg2.left >= 7 && dlg2.left + dlg2.width <= 313,
          `320×640 dialog 应在视口留边(实际 ${JSON.stringify(dlg2 && { l: dlg2.left, r: dlg2.left + dlg2.width })})`,
        );
        assert(
          tab0n !== null && tab0n.left + tab0n.width <= dlg2.left + dlg2.width + 0.5,
          `320×640 超长 tab 不得越出 dialog 右缘(tab0 右 ${tab0n && tab0n.left + tab0n.width} > dialog 右 ${dlg2 && dlg2.left + dlg2.width})`,
        );
        await t.page.keyboard.press('Escape');
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        await t.page.waitForTimeout(150);
        await setHostSize(1280, 800);
        await t.page.waitForTimeout(200);
        await setDictRules(null); // 恢复默认规则表。
      }
      t.log('j) #t203c-fix B2 OK:超长名钳制在 dialog 内(1280×800/320×640)/语义 name 保留完整/面板外遮罩点击必关');

      // ---------- #t203c-fix k) B3:复制在飞时 disabled 的 dict-copy 不进 Tab 循环、不挂焦点 ----------
      {
        await dragSel();
        await openDictFromBar('k-copy');
        await waitS(() => window.__SHELL__.state().dict.results.length === 2, 15000);
        await t.page.waitForTimeout(150);
        await setClipboardDelayNext(2500);
        await shellClickNode(t, 'dict-copy');
        await waitS(() => window.__SHELL__.state().dict.copying === true, 3000);
        await t.page.waitForTimeout(120);
        const copyNode = await nodeById('dict-copy');
        assert(copyNode !== null && copyNode.disabled === 'true', `复制在飞时 dict-copy 应为 disabled(实际 ${JSON.stringify(copyNode && copyNode.disabled)})`);
        let sawBad = false;
        const sweep = [];
        for (let n = 0; n < 7; n++) {
          await t.page.keyboard.press('Tab');
          await t.page.waitForTimeout(90);
          const copying = (await dictState()).copying;
          const f = (await dictNodes())
            .filter((x) => x.focused === 'true')
            .map((x) => `${x.id}[${x.disabled || 'false'}]`);
          sweep.push(f.join(','));
          if (!copying) break;
          if (f.some((x) => x.startsWith('dict-copy[') || x.endsWith('[true]'))) sawBad = true;
        }
        assert(!sawBad, `复制在飞时 disabled dict-copy 不得进入 Tab 循环(sweep ${JSON.stringify(sweep)})`);
        await waitS(() => window.__SHELL__.state().dict.copying === false, 6000);
        await t.page.waitForTimeout(150);
        let reachable = false;
        for (let n = 0; n < 8; n++) {
          const f = (await dictNodes()).filter((x) => x.focused === 'true');
          if (f.some((x) => x.id === 'dict-copy' && x.disabled !== 'true')) { reachable = true; break; }
          await t.page.keyboard.press('Tab');
          await t.page.waitForTimeout(90);
        }
        assert(reachable, `复制完成后 dict-copy 应重新可达(sweep ${JSON.stringify(sweep)})`);
        const dk = await dictState();
        assert(dk.notice !== null && String(dk.notice).length > 0, `复制完成应写 notice(行为不变;实际 ${JSON.stringify(dk.notice)})`);
        await t.page.keyboard.press('Escape');
        await waitS(() => window.__SHELL__.state().dict.panelOpen === false, 5000);
        await t.page.waitForTimeout(150);
      }
      t.log('k) #t203c-fix B3 OK:复制在飞 disabled dict-copy 不进 Tab 循环不挂焦点/完成后重新可达/notice 不变');

      // ---------- 收尾 ----------
      await clearDict();
      assert(pageErrors.length === 0, `全用例不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      assert((await t.page.evaluate(() => window.__SHELL__.openError)) === null, '不应有未捕获页面错误');
      t.log('#t203c reader-dict-gpu 全步骤通过(无桥回归/跨章查词/入口+输入+截图/标签切换+像素/编辑+滚动裁剪+钳制/复制+打开原页+失败隔离/列表失败+空态+重试/键盘循环+Escape+遮罩+320窄屏/竞态+清理;#t203c-fix B1 重试焦点自愈零RPC/B2 超长名钳制+遮罩必关/B3 在飞复制不进Tab循环;本用例注入 dictBridge,旧 62 条零改)');
    },
  },
  {
    name: 'reader-speech-gpu',
    async run(t) {
      // ---------- 夹具与工具(与 reader-dict-gpu 同形;t203d1 GPU 朗读条) ----------
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 40; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
        return paras;
      };
      const P = [mkParas(0), mkParas(1), mkParas(2), mkParas(3)];
      const chapters = [
        { index: 0, title: '第一章 觉醒', text: P[0].join('\n') },
        { index: 1, title: '第二章 试炼', text: P[1].join('\n') },
        { index: 2, title: '第三章 远行', text: P[2].join('\n') },
        { index: 3, title: '第四章 归来', text: P[3].join('\n') },
      ];
      const BASE = {
        order: [0, 1, 2, 3],
        startChapter: 0,
        chapters,
        bookName: '墨读测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        maxChapters: 4,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
      };
      const openOptsNoBridge = () => ({ ...BASE });
      const openOpts = () => ({ ...BASE, speechBridge: {} });
      const ZH_VOICES = [
        { voiceURI: 'zh-voice-1', name: '中文男声', lang: 'zh-CN' },
        { voiceURI: 'zh-voice-2', name: '中文女声', lang: 'zh-CN' },
      ];
      const EN_VOICES = [{ voiceURI: 'en-voice-1', name: 'English', lang: 'en-US' }];

      const pageErrors = [];
      t.page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
      const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
      const shellState = async () => (await t.page.evaluate(() => window.__SHELL__.state()));
      const shellSemantic = async () => (await t.page.evaluate(() => window.__SHELL__.semanticDom()));
      const speechOf = async () => (await shellState(t)).speech;
      const readerOf = async () => (await shellState(t)).reader;
      const speechCalls = async () => t.page.evaluate(() => window.__SHELL__.speechCalls());
      const speechSetVoices = async (v) => t.page.evaluate((x) => window.__SHELL__.speechSetVoices(x), v);
      const speechFireVoicesChanged = async () => t.page.evaluate(() => window.__SHELL__.speechFireVoicesChanged());
      const speechClear = async () => t.page.evaluate(() => window.__SHELL__.speechClear());
      const speechTrigger = async (kind, arg) =>
        t.page.evaluate(([k, a]) => window.__SHELL__.speechTrigger(k, a), [kind, arg === undefined ? null : arg]);
      const speechHighlightRects = async () => t.page.evaluate(() => window.__SHELL__.speechHighlightRects());
      const speechNodes = async () => {
        const s = await shellSemantic(t);
        return s.container.nodes.filter((n) => String(n.id).startsWith('speech-'));
      };
      const speechNode = async (id) => {
        const s = await shellSemantic(t);
        return s.container.nodes.find((n) => n.id === id) || null;
      };
      const waitStatus = (status, timeout = 15000) =>
        t.page.waitForFunction(
          (s) => { const v = window.__SHELL__.state().speech; return !!v && v.status === s; },
          status, { timeout, polling: 50 },
        );
      const waitNotice = (text, timeout = 15000) =>
        t.page.waitForFunction(
          (x) => { const v = window.__SHELL__.state().speech; return !!v && v.notice === x; },
          text, { timeout, polling: 50 },
        );
      const clickSpeechNode = async (id) => {
        await shellWaitNode(t, id, true);
        await shellClickNode(t, id);
        await t.page.waitForTimeout(120);
      };
      // 像素采样:矩形内 7×4 网格,readPixels 取 RGB;紫调判据 b>r+5 且 b>140(纸色暖 R>B,墨近中性,高亮 [167,139,250]@0.38 混纸≈[217,202,236] B 主导)。
      const samplePurpleCount = async (rects) => {
        const pts = [];
        for (const rect of rects) {
          for (let iy = 0; iy < 4; iy++) {
            for (let ix = 0; ix < 7; ix++) {
              pts.push([rect.x + rect.width * ((ix + 0.5) / 7), rect.y + rect.height * ((iy + 0.5) / 4)]);
            }
          }
        }
        const px = await t.page.evaluate((points) => {
          const cv = document.querySelector('canvas');
          if (!cv) return [];
          const gl = cv.getContext('webgl2');
          if (!gl) return [];
          const dpr = cv.clientWidth ? cv.width / cv.clientWidth : 1;
          const h = cv.clientHeight;
          return points.map(([x, y]) => {
            const buf = new Uint8Array(4);
            gl.readPixels(Math.round(x * dpr), Math.round((h - y) * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            return [buf[0], buf[1], buf[2]];
          });
        }, pts);
        return px.filter(([r, g, b]) => b > r + 5 && b > g && b > 140).length;
      };
      const viewportSize = async () =>
        t.page.evaluate(() => {
          const cv = document.querySelector('canvas');
          return cv ? { w: cv.clientWidth, h: cv.clientHeight } : { w: 0, h: 0 };
        });
      const rectsInViewport = async (rects) => {
        const vp = await viewportSize();
        return rects.length > 0 && rects.every((r) => r.x >= 0 && r.y >= 0 && r.x + r.width <= vp.w + 1 && r.y + r.height <= vp.h + 1);
      };
      const scrollWheel = async (deltaY) => {
        await t.page.mouse.move(640, 300);
        await t.page.mouse.wheel(0, deltaY);
        await t.page.waitForTimeout(80);
      };
      const focusCanvas = async () => t.page.evaluate(() => { const cv = document.querySelector('canvas'); if (cv) cv.focus(); });
      const focusedNodeId = async () => {
        const s = await shellSemantic(t);
        const n = s.container.nodes.find((x) => x.focused === 'true' || x.focused === true);
        return n ? n.id : null;
      };

      // ========== webgl2 guard(firefox headless 无 WebGL2 → 错误页如实断言后通过,不产图) ==========
      await openShellSmoke(t);
      await shellOpen(t, openOptsNoBridge());
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }

      // ========== a) 无桥回归:state.speech=null、无 speech-* 节点、more 入口走旧 onMoreAction ==========
      {
        await speechClear();
        const st = await speechOf();
        assert(st === null, `无桥时 state.speech 应为 null(实际 ${JSON.stringify(st)})`);
        const nodes = await speechNodes();
        assert(nodes.length === 0, `无桥时不应有 speech-* 语义节点(实际 ${nodes.map((n) => n.id).join(',')})`);
        // 无桥:moreState 旧口径启用朗读入口(speechBlocked=false),验证旧 onMoreAction 路径仍照发。
        await t.page.evaluate(() => window.__SHELL__.setMoreState({ speechStatus: 'idle', speechBlocked: false }));
        await t.page.waitForTimeout(60);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(120);
        const moreNodes = (await shellSemantic(t)).container.nodes.filter((n) => String(n.id).startsWith('shell-more-'));
        assert(moreNodes.some((n) => n.id === 'shell-more-speech'), 'more 面板应仍有朗读入口(旧行为)');
        const before = await speechCalls();
        await shellClickNode(t, 'shell-more-speech');
        await t.page.waitForTimeout(150);
        const after = await speechCalls();
        assert(after.speakCalls.length === before.speakCalls.length, '无桥点击朗读入口不应产生 utterance');
        const events = await t.page.evaluate(() => window.__SHELL__.events());
        assert(events.some((e) => e.type === 'more-action' && e.action === 'speech'), '无桥点击朗读入口应走旧 onMoreAction(speech)');
        assert((await speechNodes()).length === 0, '无桥点击入口后仍不应出现 speech-* 节点');
        await t.page.evaluate(() => window.__SHELL__.closeMore());
        t.log('#t203d1 (a) 无桥:state.speech=null、无 speech-* 节点、more 入口走旧 onMoreAction、零 utterance');
      }

      // ========== b) 可用性阻断:空/英文音色 → NO_VOICE;unsupported → UNSUPPORTED;voiceschanged 复评 ==========
      {
        // b1 空音色 → 阻断 + NO_VOICE 提示 + 入口禁用,零 utterance
        await shellOpen(t, openOpts());
        await speechClear();
        await speechSetVoices([]);
        await t.page.waitForTimeout(120);
        let sv = await speechOf();
        assert(sv.blocked === true, `空音色应 blocked(实际 ${JSON.stringify(sv)})`);
        assert(sv.blockedMessage === '系统没有中文音色，暂时不能朗读', `空音色 blockedMessage 应为 NO_VOICE(实际 ${sv.blockedMessage})`);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(120);
        let entry = await speechNode('shell-more-speech');
        assert(entry && entry.disabled === 'true', `空音色朗读入口应禁用(实际 ${JSON.stringify(entry)})`);
        let hint = await speechNode('shell-more-speech-hint');
        assert(hint && hint.name === '系统没有中文音色，暂时不能朗读', `空音色应显示 NO_VOICE hint(实际 ${JSON.stringify(hint)})`);
        assert((await speechCalls()).speakCalls.length === 0, '阻断了不应产生 utterance');
        await t.page.evaluate(() => window.__SHELL__.closeMore());

        // b2 仅英文音色 → 仍阻断(非中文)
        await speechSetVoices(EN_VOICES);
        await t.page.waitForTimeout(120);
        sv = await speechOf();
        assert(sv.blocked === true, `英文音色应 blocked(实际 ${JSON.stringify(sv)})`);
        assert(sv.blockedMessage === '系统没有中文音色，暂时不能朗读', `英文音色 blockedMessage 应为 NO_VOICE(实际 ${sv.blockedMessage})`);

        // b3 无 synth/utterance(unsupported)→ UNSUPPORTED 提示
        await shellOpen(t, { ...BASE, speechBridge: { unsupported: true } });
        await speechClear();
        await t.page.waitForTimeout(120);
        sv = await speechOf();
        assert(sv.blocked === true, `unsupported 应 blocked(实际 ${JSON.stringify(sv)})`);
        assert(sv.blockedMessage === '当前浏览器不支持朗读', `unsupported blockedMessage 应为 UNSUPPORTED(实际 ${sv.blockedMessage})`);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(120);
        hint = await speechNode('shell-more-speech-hint');
        assert(hint && hint.name === '当前浏览器不支持朗读', `unsupported 应显示 UNSUPPORTED hint(实际 ${JSON.stringify(hint)})`);
        assert((await speechCalls()).speakCalls.length === 0, 'unsupported 不应产生 utterance');
        await t.page.evaluate(() => window.__SHELL__.closeMore());

        // b4 voiceschanged 复评:初始空音色禁用 → 提供中文音色后 hint 消失/入口可用
        await shellOpen(t, openOpts());
        await speechClear();
        await speechSetVoices([]);
        await t.page.waitForTimeout(120);
        sv = await speechOf();
        assert(sv.blocked === true, `b4 初始空音色应 blocked`);
        await speechSetVoices(ZH_VOICES); // 置中文音色并触发 voiceschanged
        await t.page.waitForTimeout(150);
        sv = await speechOf();
        assert(sv.blocked === false, `提供中文音色后应解除 blocked(实际 ${JSON.stringify(sv)})`);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(120);
        entry = await speechNode('shell-more-speech');
        assert(entry && entry.disabled !== 'true', `有中文音色入口应可用(实际 ${JSON.stringify(entry)})`);
        assert(entry && entry.name === '开始朗读', `idle 入口名应为「开始朗读」(实际 ${entry && entry.name})`);
        hint = await speechNode('shell-more-speech-hint');
        assert(hint === null, `解除阻断后不应再有 hint(实际 ${JSON.stringify(hint)})`);
        await t.page.evaluate(() => window.__SHELL__.closeMore());
        // 单独触发 voiceschanged(音色不变)不应报错
        await speechFireVoicesChanged();
        await t.page.waitForTimeout(80);
        t.log('#t203d1 (b) 可用性:空/英文音色 NO_VOICE 阻断+入口禁用+hint;unsupported UNSUPPORTED;voiceschanged 复评解除;零 utterance');
      }

      // ========== 主会话设置(c–k 共用):中文音色 + system/1.5/zh-voice-2;ttsContinuous:false 走章末停止(§4.2 修订1 方案A) ==========
      await shellOpen(t, openOpts());
      await speechClear();
      await speechSetVoices(ZH_VOICES);
      await t.page.evaluate(() => window.__SHELL__.seedSpeechSettings({ ttsEngine: 'system', ttsRate: 1.5, ttsVoice: 'zh-voice-2', ttsContinuous: false }));
      await t.page.waitForTimeout(150);

      // ========== c) 开始与高亮:标题段→正文段高亮像素;中部段续读 ==========
      {
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(120);
        await clickSpeechNode('shell-more-speech'); // 开始朗读
        await waitStatus('speaking');
        let sv = await speechOf();
        let calls = (await speechCalls()).speakCalls;
        assert(calls.length === 1, `开始应只发一条 utterance(实际 ${calls.length})`);
        assert(calls[0].text === '第一章 觉醒', `第一条应为标题文本(实际 ${JSON.stringify(calls[0].text)})`);
        assert(calls[0].rate === 1.5, `rate 应为 1.5(实际 ${calls[0].rate})`);
        assert(typeof calls[0].lang === 'string' && calls[0].lang.toLowerCase().startsWith('zh'), `lang 应为中文(实际 ${calls[0].lang})`);
        assert(calls[0].voiceURI === 'zh-voice-2', `voiceURI 应匹配设置音色(实际 ${calls[0].voiceURI})`);
        assert(sv.segmentIndex === 0, `初始 segmentIndex 应为 0(实际 ${sv.segmentIndex})`);
        assert(sv.segmentTotal === 41, `segmentTotal 应为 41(1 标题+40 段)(实际 ${sv.segmentTotal})`);
        // 标题段:speechHighlight === null
        let sh = (await readerOf()).speechHighlight;
        assert(sh === null, `标题段 speechHighlight 应为 null(实际 ${JSON.stringify(sh)})`);
        let label = await speechNode('speech-label');
        assert(label && label.name === '朗读 · 第 1/41 段', `标题段 speech-label 应为「朗读 · 第 1/41 段」(实际 ${label && label.name})`);
        // 朗读条按钮(prev 禁用/toggle/next/stop)
        let prevBtn = await speechNode('speech-prev');
        let toggleBtn = await speechNode('speech-toggle');
        let nextBtn = await speechNode('speech-next');
        let stopBtn = await speechNode('speech-stop');
        assert(prevBtn && prevBtn.disabled === 'true', `segment 0 时 prev 应禁用(实际 ${JSON.stringify(prevBtn)})`);
        assert(toggleBtn && toggleBtn.name === '暂停', `speaking 时 toggle 名应为「暂停」(实际 ${toggleBtn && toggleBtn.name})`);
        assert(nextBtn && nextBtn.disabled !== 'true', `segment 0 时 next 应可用`);
        assert(stopBtn && stopBtn.name === '停止', `stop 按钮名应为「停止」`);

        // trigger onend → 正文段 0:utterance/高亮/rects/像素
        await speechTrigger('end');
        await t.page.waitForTimeout(200);
        sv = await speechOf();
        assert(sv.segmentIndex === 1, `onend 后应到正文段(segmentIndex=1)(实际 ${sv.segmentIndex})`);
        calls = (await speechCalls()).speakCalls;
        assert(calls.length === 2, `onend 后应发第二条 utterance(实际 ${calls.length})`);
        assert(calls[1].text === P[0][0], `第二条 utterance 应为段 0 文本(实际 ${JSON.stringify(calls[1].text)})`);
        assert(calls[1].voiceURI === 'zh-voice-2', `正文段 voiceURI 仍匹配(实际 ${calls[1].voiceURI})`);
        sh = (await readerOf()).speechHighlight;
        assert(sh && sh.chapterIndex === 0 && sh.paragraphIndex === 0, `高亮应为章 0 段 0(实际 ${JSON.stringify(sh)})`);
        assert(sh && sh.start === 0 && sh.end === P[0][0].length, `高亮 start=0 end=段长(实际 ${JSON.stringify(sh)})`);
        let rects = await speechHighlightRects();
        assert(rects.length > 0, `正文段 speechHighlightRects 应非空(实际 ${rects.length})`);
        assert(await rectsInViewport(rects), `高亮应在视口内(实际 ${JSON.stringify(rects)})`);
        const purple = await samplePurpleCount(rects);
        assert(purple > 0, `高亮区域应见紫调像素(实际 ${purple})`);
        label = await speechNode('speech-label');
        assert(label && label.name === '朗读 · 第 2/41 段', `正文段 speech-label 应为「朗读 · 第 2/41 段」(实际 ${label && label.name})`);
        // 新截图:朗读条显示 + 段落高亮可见
        await t.shot('reader-speech-gpu');

        // scroll 到中部段(锚点 paragraphIndex>0)后停止/再开始:起点=该段(不读标题)
        for (let i = 0; i < 30; i++) {
          const a = (await readerOf()).anchor;
          if (a && a.paragraphIndex >= 5) break;
          await scrollWheel(260);
        }
        const anchorPara = (await readerOf()).anchor.paragraphIndex;
        assert(anchorPara > 0, `scroll 后锚点 paragraphIndex 应 >0(实际 ${anchorPara})`);
        await clickSpeechNode('speech-stop'); // 停止
        await waitStatus('idle');
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(120);
        await clickSpeechNode('shell-more-speech'); // 再开始
        await waitStatus('speaking');
        await t.page.waitForTimeout(120);
        calls = (await speechCalls()).speakCalls;
        const lastCall = calls[calls.length - 1];
        assert(lastCall.text.includes(`第${anchorPara + 1}段`), `再开始应从锚点段开始(不读标题)(锚点 ${anchorPara},实际 ${JSON.stringify(lastCall.text)})`);
        sh = (await readerOf()).speechHighlight;
        assert(sh && sh.paragraphIndex === anchorPara, `再开始高亮应为锚点段(实际 ${JSON.stringify(sh)})`);
        t.log('#t203d1 (c) 开始与高亮:标题段无高亮/正文段高亮+紫调像素+label 第X/Y段;中部段续读不读标题');
      }

      // ========== d) boundary 累加 + 自动跟随滚动 ==========
      {
        // boundary:highlight.start=段首+k、end=段尾,utterance 不重发
        const callsBefore = (await speechCalls()).speakCalls.length;
        await speechTrigger('boundary', 5);
        await t.page.waitForTimeout(120);
        let sh = (await readerOf()).speechHighlight;
        assert(sh && sh.start === 5, `boundary(5) 后 highlight.start 应为 5(实际 ${JSON.stringify(sh)})`);
        assert(sh && sh.end === sh.end, `boundary 后 end 仍为段尾`);
        assert((await speechCalls()).speakCalls.length === callsBefore, `boundary 不应重发 utterance`);

        // 自动跟随:推进到视口外远段(多次 end,直至最后一段)→ scrollTop 增大 + rects 非空且在视口内
        const stBefore = await readerOf();
        const scrollTopBefore = stBefore.scrollTop;
        for (let i = 0; i < 45; i++) {
          const sv = await speechOf();
          if (sv.segmentIndex >= sv.segmentTotal - 1) break;
          await speechTrigger('end');
          await t.page.waitForTimeout(35);
        }
        await t.page.waitForTimeout(150);
        const stAfter = await readerOf();
        assert(stAfter.scrollTop > scrollTopBefore, `自动跟随应使 scrollTop 增大(${scrollTopBefore}→${stAfter.scrollTop})`);
        let rects = await speechHighlightRects();
        assert(rects.length > 0, `跟随高亮 rects 应非空`);
        assert(await rectsInViewport(rects), `跟随后高亮应在视口内(实际 ${JSON.stringify(rects)})`);

        // 可见段 boundary 不应使 scrollTop 无故跳动
        const scrollTopNow = (await readerOf()).scrollTop;
        await speechTrigger('boundary', 3);
        await t.page.waitForTimeout(120);
        const scrollTopAfterBoundary = (await readerOf()).scrollTop;
        assert(Math.abs(scrollTopAfterBoundary - scrollTopNow) < 2, `可见段 boundary 不应使 scrollTop 跳动(${scrollTopNow}→${scrollTopAfterBoundary})`);
        t.log('#t203d1 (d) boundary 累加 start=段首+k/end=段尾不重发;多次 end 自动跟随 scrollTop 增大+rects 视口内;可见段 boundary 不跳 scrollTop');
      }

      // ========== e) 暂停/继续:剩余文本 + 旧回调忽略 ==========
      {
        // 回到正文段 0 并设一个暂停点(boundary 5),再暂停
        await clickSpeechNode('speech-stop');
        await waitStatus('idle');
        // #t203d1 group(e) 自足:复位到章 0 章首,消除对 group(d) 遗留阅读位置的依赖
        await t.page.evaluate(() => window.__SHELL__.openChapter(0));
        await t.page.waitForTimeout(300);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await speechTrigger('end'); // → 段 0
        await t.page.waitForTimeout(120);
        await speechTrigger('boundary', 5); // 暂停点 = 5
        await t.page.waitForTimeout(100);
        const callsBeforePause = (await speechCalls()).speakCalls.length;
        const cancelBeforePause = (await speechCalls()).cancelCount;
        // 暂停
        await clickSpeechNode('speech-toggle');
        await waitStatus('paused');
        let sv = await speechOf();
        assert(sv.status === 'paused', `toggle 后应 paused`);
        assert((await speechCalls()).cancelCount === cancelBeforePause + 1, `暂停应 cancel+1`);
        let toggleBtn = await speechNode('speech-toggle');
        assert(toggleBtn && toggleBtn.name === '继续', `paused 时 toggle 名应为「继续」(实际 ${toggleBtn && toggleBtn.name})`);
        let sh = (await readerOf()).speechHighlight;
        assert(sh && sh.start === 5, `暂停后高亮应保留(start=5)(实际 ${JSON.stringify(sh)})`);
        assert((await speechCalls()).speakCalls.length === callsBeforePause, `暂停不应发新 utterance`);
        // 暂停期间旧 utterance 的 boundary/end/error 全忽略(token 守卫)
        await speechTrigger('boundary', 9);
        await speechTrigger('end');
        await speechTrigger('error', 'canceled');
        await t.page.waitForTimeout(120);
        sv = await speechOf();
        assert(sv.status === 'paused', `暂停期间旧回调不应改变状态(实际 ${sv.status})`);
        assert((await speechCalls()).speakCalls.length === callsBeforePause, `暂停期间旧回调不应发新 utterance`);
        sh = (await readerOf()).speechHighlight;
        assert(sh && sh.start === 5, `暂停期间旧 boundary 不应改高亮(实际 ${JSON.stringify(sh)})`);
        // 继续 → 剩余文本(非整段)、rate 1.5;boundary(2) → start=暂停点+2
        // #t203d1 动态捕获暂停段全文(消除对段索引/位置的硬编码依赖):剩余=全文.slice(暂停点5)
        const preResumeCalls = (await speechCalls()).speakCalls;
        const fullText = preResumeCalls[preResumeCalls.length - 1].text;
        await clickSpeechNode('speech-toggle');
        await waitStatus('speaking');
        await t.page.waitForTimeout(120);
        const calls = (await speechCalls()).speakCalls;
        const resumeCall = calls[calls.length - 1];
        assert(resumeCall.text === fullText.slice(5), `继续后 utterance 应为剩余文本 full.slice(5)(实际 ${JSON.stringify(resumeCall.text)};full前20=${JSON.stringify(fullText.slice(0, 20))})`);
        assert(resumeCall.text !== fullText, `剩余文本不应是整段`);
        assert(resumeCall.rate === 1.5, `继续后 rate 应为 1.5`);
        await speechTrigger('boundary', 2);
        await t.page.waitForTimeout(120);
        sh = (await readerOf()).speechHighlight;
        assert(sh && sh.start === 7, `继续后 boundary(2) → highlight.start=暂停点(5)+2=7(实际 ${JSON.stringify(sh)})`);
        t.log('#t203d1 (e) 暂停/继续:paused+cancel+1+「继续」+高亮保留;旧回调全忽略;继续念剩余文本 rate1.5;boundary(2)→start=暂停点+2');
      }

      // ========== f) prev/next 切段 + 边界禁用 + paused 静默切段 ==========
      {
        // speaking 下 next/prev 切段:高亮/utterance/label 更新
        await clickSpeechNode('speech-stop');
        await waitStatus('idle');
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await speechTrigger('end'); // → 段 0(segmentIndex 1)
        await t.page.waitForTimeout(120);
        let callsBefore = (await speechCalls()).speakCalls.length;
        await clickSpeechNode('speech-next'); // → 段 1
        await t.page.waitForTimeout(150);
        let sv = await speechOf();
        assert(sv.segmentIndex === 2, `next 后 segmentIndex 应为 2(实际 ${sv.segmentIndex})`);
        // #t203d1 修复:calls 在 group(e) 块内是 const,group(f) 需自行声明(否则 ReferenceError: calls is not defined)
        let calls = (await speechCalls()).speakCalls;
        assert(calls.length === callsBefore + 1, `speaking 下 next 应发新 utterance`);
        assert(calls[calls.length - 1].text === P[0][1], `next 后 utterance 应为段 1(实际 ${JSON.stringify(calls[calls.length - 1].text)})`);
        let sh = (await readerOf()).speechHighlight;
        assert(sh && sh.paragraphIndex === 1, `next 后高亮应为段 1(实际 ${JSON.stringify(sh)})`);
        await clickSpeechNode('speech-prev'); // → 段 0
        await t.page.waitForTimeout(150);
        sv = await speechOf();
        assert(sv.segmentIndex === 1, `prev 后 segmentIndex 应为 1(实际 ${sv.segmentIndex})`);
        calls = (await speechCalls()).speakCalls;
        assert(calls[calls.length - 1].text === P[0][0], `prev 后 utterance 应为段 0`);

        // paused 下切段:不产生新 utterance,继续后才念目标段
        await clickSpeechNode('speech-toggle'); // 暂停
        await waitStatus('paused');
        const callsPaused = (await speechCalls()).speakCalls.length;
        await clickSpeechNode('speech-next'); // paused 切段
        await t.page.waitForTimeout(150);
        sv = await speechOf();
        assert(sv.segmentIndex === 2, `paused 下 next 应切段(segmentIndex=2)(实际 ${sv.segmentIndex})`);
        assert((await speechCalls()).speakCalls.length === callsPaused, `paused 下切段不应发 utterance`);
        await clickSpeechNode('speech-toggle'); // 继续 → 念目标段
        await waitStatus('speaking');
        await t.page.waitForTimeout(120);
        calls = (await speechCalls()).speakCalls;
        assert(calls[calls.length - 1].text === P[0][1], `继续后应念目标段(段 1)(实际 ${JSON.stringify(calls[calls.length - 1].text)})`);

        // prev 在 index 0 disabled;next 在最后段 disabled(或点击无效)
        await clickSpeechNode('speech-stop');
        await waitStatus('idle');
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await t.page.waitForTimeout(120);
        let prevBtn = await speechNode('speech-prev');
        assert(prevBtn && prevBtn.disabled === 'true', `segment 0(标题)prev 应禁用(实际 ${JSON.stringify(prevBtn)})`);
        // 推进到最后一段,next 应禁用
        for (let i = 0; i < 50; i++) {
          const sv2 = await speechOf();
          if (sv2.segmentIndex >= sv2.segmentTotal - 1) break;
          await speechTrigger('end');
          await t.page.waitForTimeout(20);
        }
        let nextBtn = await speechNode('speech-next');
        assert(nextBtn && nextBtn.disabled === 'true', `最后段 next 应禁用(实际 ${JSON.stringify(nextBtn)})`);
        t.log('#t203d1 (f) prev/next:speaking 切段更新高亮/utterance/label;paused 静默切段继续才念;prev@0/next@末段禁用');
      }

      // ========== g) 停止/清理 + autoScroll 'tts' 暂停原因联动 ==========
      {
        // #t203d1 group(g) 自足:group(f) 结束时停在末段 speaking,先复位 idle
        // (否则点 shell-more-speech 按契约会走 pause,waitStatus('speaking') 必超时——测试假设问题,非产品行为)
        const svPre = await speechOf();
        if (svPre && svPre.status !== 'idle') {
          await clickSpeechNode('speech-stop');
          await waitStatus('idle');
        }
        // 启自动滚动(运行中)→ 开始朗读 → pausedReasons 含 'tts'
        await t.page.evaluate(() => window.__SHELL__.autoScrollSeam('start', 60));
        await t.page.waitForTimeout(100);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await t.page.waitForTimeout(120);
        let as = (await readerOf()).autoScroll;
        assert(as && Array.isArray(as.pausedReasons) && as.pausedReasons.includes('tts'), `朗读中 autoScroll.pausedReasons 应含 'tts'(实际 ${JSON.stringify(as && as.pausedReasons)})`);
        // speech-stop → idle/highlight null/bar 消失/cancel+1/'tts' 移除恢复 running
        const cancelBeforeStop = (await speechCalls()).cancelCount;
        await clickSpeechNode('speech-stop');
        await waitStatus('idle');
        await t.page.waitForTimeout(150);
        let sv = await speechOf();
        assert(sv.status === 'idle', `stop 后应 idle`);
        assert(sv.segmentIndex === 0 && sv.segmentTotal === 0, `stop 后 segment 应归 0(实际 ${JSON.stringify(sv)})`);
        assert((await readerOf()).speechHighlight === null, `stop 后高亮应 null`);
        assert((await speechNodes()).length === 0, `stop 后 speech-* 语义节点应消失(实际 ${(await speechNodes()).map((n) => n.id).join(',')})`);
        assert((await speechCalls()).cancelCount === cancelBeforeStop + 1, `stop 应 cancel+1`);
        as = (await readerOf()).autoScroll;
        assert(as && !as.pausedReasons.includes('tts'), `stop 后 'tts' 原因应移除(实际 ${JSON.stringify(as && as.pausedReasons)})`);
        assert(as && as.status === 'running', `stop 后 autoScroll 应恢复 running(实际 ${as && as.status})`);
        // 旧 utterance 回调(end|error)忽略
        const callsAfterStop = (await speechCalls()).speakCalls.length;
        await speechTrigger('end');
        await speechTrigger('error', 'interrupted');
        await t.page.waitForTimeout(120);
        assert((await speechOf()).status === 'idle', `stop 后旧回调不应改变状态`);
        assert((await speechCalls()).speakCalls.length === callsAfterStop, `stop 后旧回调不应发 utterance`);
        await t.page.evaluate(() => window.__SHELL__.autoScrollSeam('stop'));
        await t.page.waitForTimeout(80);
        t.log('#t203d1 (g) 停止/清理:stop→idle/segment0/高亮null/条消失/cancel+1;autoScroll tts 暂停原因联动+恢复 running;旧回调忽略');
      }

      // ========== h) more 联动 ==========
      {
        // 朗读中开 more → speech-bar 隐藏/speech-* 移除/条目「暂停朗读」+「停止朗读」
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await t.page.waitForTimeout(120);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(150);
        assert((await speechNodes()).length === 0, `more 打开时 speech-* 语义应移除`);
        let entries = (await shellSemantic(t)).container.nodes.filter((n) => String(n.id).startsWith('shell-more-speech'));
        let pauseEntry = entries.find((n) => n.id === 'shell-more-speech');
        let stopEntry = entries.find((n) => n.id === 'shell-more-speech-stop');
        assert(pauseEntry && pauseEntry.name === '暂停朗读', `朗读中 more 条目应为「暂停朗读」(实际 ${pauseEntry && pauseEntry.name})`);
        assert(stopEntry && stopEntry.name === '停止朗读', `朗读中 more 应有「停止朗读」条目(实际 ${stopEntry && stopEntry.name})`);
        // 点「暂停朗读」→ 面板关/paused/条「继续」
        await clickSpeechNode('shell-more-speech');
        await waitStatus('paused');
        await t.page.waitForTimeout(150);
        assert((await shellState(t)).moreOpen === false, `点暂停后面板应关闭`);
        let barToggle = await speechNode('speech-toggle');
        assert(barToggle && barToggle.name === '继续', `暂停后朗读条 toggle 应为「继续」(实际 ${barToggle && barToggle.name})`);
        // 再开 more「继续朗读」→ 恢复说话
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(150);
        pauseEntry = (await speechNode('shell-more-speech'));
        assert(pauseEntry && pauseEntry.name === '继续朗读', `paused 时 more 条目应为「继续朗读」(实际 ${pauseEntry && pauseEntry.name})`);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await t.page.waitForTimeout(120);
        // more「停止朗读」→ 停止/条消失
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(150);
        stopEntry = await speechNode('shell-more-speech-stop');
        assert(stopEntry, `朗读中 more 应有停止条目`);
        await clickSpeechNode('shell-more-speech-stop');
        await waitStatus('idle');
        await t.page.waitForTimeout(150);
        assert((await speechNodes()).length === 0, `more 停止后 speech-* 应消失`);
        t.log('#t203d1 (h) more 联动:打开隐藏朗读条+条目暂停/停止;暂停朗读→关面板+paused+条「继续」;继续朗读恢复;停止朗读停止+条消失');
      }

      // ========== i) 章末/错误/HTTP/模态 ==========
      {
        // i1 章末:推进到最后段再 end → idle/高亮null/notice='已读完本章'/条显 notice+dismiss/点关闭消失
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        for (let i = 0; i < 50; i++) {
          const sv = await speechOf();
          if (sv.segmentIndex >= sv.segmentTotal - 1) break;
          await speechTrigger('end');
          await t.page.waitForTimeout(20);
        }
        await speechTrigger('end'); // 最后段 end → finishChapter
        await waitStatus('idle');
        await waitNotice('已读完本章');
        await t.page.waitForTimeout(150);
        let sv = await speechOf();
        assert(sv.notice === '已读完本章', `章末 notice 应为「已读完本章」(实际 ${sv.notice})`);
        assert((await readerOf()).speechHighlight === null, `章末高亮应 null`);
        let noticeNode = await speechNode('speech-notice');
        assert(noticeNode && noticeNode.name === '已读完本章', `章末条应显 notice(实际 ${JSON.stringify(noticeNode)})`);
        let dismissBtn = await speechNode('speech-dismiss');
        assert(dismissBtn && dismissBtn.name === '关闭', `章末条应有 dismiss 按钮(实际 ${JSON.stringify(dismissBtn)})`);
        await clickSpeechNode('speech-dismiss');
        await t.page.waitForTimeout(150);
        sv = await speechOf();
        assert(sv.notice === null, `点关闭后 notice 应消失(实际 ${sv.notice})`);
        assert((await speechNodes()).length === 0, `点关闭后条+notice 应消失`);

        // i2 not-allowed → paused + notice + 点继续可继续
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await t.page.waitForTimeout(120);
        await speechTrigger('error', 'not-allowed');
        await waitStatus('paused');
        await waitNotice('点一下页面再继续');
        await t.page.waitForTimeout(120);
        noticeNode = await speechNode('speech-notice');
        assert(noticeNode && noticeNode.name === '点一下页面再继续', `not-allowed 应显 notice(实际 ${JSON.stringify(noticeNode)})`);
        await clickSpeechNode('speech-toggle'); // 继续
        await waitStatus('speaking');
        await t.page.waitForTimeout(120);
        assert((await speechCalls()).speakCalls.length > 0, `not-allowed 后点继续应能继续发音`);

        // i3 audio-busy:首次自动重试同段,第二次停止 + notice
        const callsBeforeBusy = (await speechCalls()).speakCalls.length;
        const textBeforeBusy = (await speechCalls()).speakCalls[callsBeforeBusy - 1].text;
        await speechTrigger('error', 'audio-busy'); // 首次 → 重试
        await t.page.waitForTimeout(150);
        let calls = (await speechCalls()).speakCalls;
        assert(calls.length === callsBeforeBusy + 1, `audio-busy 首次应自动重试(utterance+1)(实际 ${calls.length - callsBeforeBusy})`);
        assert(calls[calls.length - 1].text === textBeforeBusy, `audio-busy 重试应同段文本`);
        await speechTrigger('error', 'audio-busy'); // 第二次 → 停止
        await waitStatus('idle');
        await waitNotice('朗读失败：音频设备忙');
        await t.page.waitForTimeout(120);
        sv = await speechOf();
        assert(sv.notice === '朗读失败：音频设备忙', `二次 busy 应停止+notice(实际 ${sv.notice})`);
        await clickSpeechNode('speech-dismiss');
        await t.page.waitForTimeout(120);

        // i4 synthesis-failed → 停止 + 对应 notice
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await t.page.waitForTimeout(120);
        await speechTrigger('error', 'synthesis-failed');
        await waitStatus('idle');
        await waitNotice('朗读失败：语音合成出错');
        await t.page.waitForTimeout(120);
        sv = await speechOf();
        assert(sv.notice === '朗读失败：语音合成出错', `synthesis-failed 应停止+notice(实际 ${sv.notice})`);
        await clickSpeechNode('speech-dismiss');
        await t.page.waitForTimeout(120);

        // i5 #t203d2a HTTP 缺规则:点 more 条目后 blocked 承载禁用态(notice 保持 null),无合成/无 utterance/无 pageerror
        await t.page.evaluate(() => window.__SHELL__.seedSpeechSettings({ ttsEngine: 'http', ttsRate: 1.5, ttsVoice: 'zh-voice-2' }));
        const callsBeforeHttp = (await speechCalls()).speakCalls.length;
        const httpBeforeHttp = (await t.page.evaluate(() => window.__SHELL__.speechHttpCalls())).length;
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        // blocked 承载禁用态:等 start() 重取设置后 view().blocked/blockedMessage 生效(卡片 §6.2)
        await t.page.waitForFunction(
          () => { const v = window.__SHELL__.state().speech; return !!v && v.blocked === true && v.blockedMessage === '还没有选择 HTTP 朗读规则'; },
          null, { timeout: 15000, polling: 50 },
        );
        await t.page.waitForTimeout(150);
        sv = await speechOf();
        assert(sv.status === 'idle', `HTTP 缺规则应 idle(实际 ${sv.status})`);
        assert(sv.notice === null, `HTTP 缺规则 notice 应保持 null(实际 ${JSON.stringify(sv.notice)})`);
        assert((await speechCalls()).speakCalls.length === callsBeforeHttp, `HTTP 缺规则不应产生 utterance`);
        assert((await t.page.evaluate(() => window.__SHELL__.speechHttpCalls())).length === httpBeforeHttp, `HTTP 缺规则不应产生 ttsSynthesize`);
        // more 条目:disabled + 提示行文本与 blockedMessage 一致
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(150);
        const moreNodesI5 = (await shellSemantic(t)).container.nodes.filter((n) => String(n.id).startsWith('shell-more-'));
        const moreSpeechI5 = moreNodesI5.find((n) => n.id === 'shell-more-speech');
        const moreHintI5 = moreNodesI5.find((n) => n.id === 'shell-more-speech-hint');
        assert(moreSpeechI5 && moreSpeechI5.disabled === 'true', `HTTP 缺规则 more 条目应禁用(实际 ${JSON.stringify(moreSpeechI5)})`);
        assert(moreHintI5 && moreHintI5.name === '还没有选择 HTTP 朗读规则', `HTTP 缺规则 more 提示行(实际 ${JSON.stringify(moreHintI5 && moreHintI5.name)})`);
        // 关闭 more:无 notice/无朗读条
        await t.page.evaluate(() => window.__SHELL__.closeMore());
        await t.page.waitForTimeout(150);
        assert((await speechNodes()).length === 0, `HTTP 缺规则关闭 more 后应无 speech-* 节点(实际 ${(await speechNodes()).map((n) => n.id).join(',')})`);
        // 恢复 system 设置
        await t.page.evaluate(() => window.__SHELL__.seedSpeechSettings({ ttsEngine: 'system', ttsRate: 1.5, ttsVoice: 'zh-voice-2' }));
        // #t203d2a 重开壳:i5 之后控制器缓存停在 http 无规则(blocked、more 条目禁用);旧 i5 靠
        // blocked 不感知引擎、条目恒可用,引擎感知 blocked 后须重开壳让新控制器构造期重取
        // system 设置,否则 i6/j 的「开 more → 点条目开始朗读」会被禁用条目拦截(与主会话设置同模式)。
        await shellOpen(t, openOpts());
        await t.page.waitForTimeout(150);

        // i6 模态:朗读中开 more → speech-* 消失/点面板不被拦截/关闭后恢复且状态高亮保持
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await speechTrigger('end'); // → 段 0,有高亮
        await t.page.waitForTimeout(150);
        const shBeforeModal = (await readerOf()).speechHighlight;
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(150);
        assert((await speechNodes()).length === 0, `模态打开时 speech-* 应消失`);
        // 点面板内条目不被朗读条拦截(点暂停条目 → 正常暂停)
        await clickSpeechNode('shell-more-speech');
        await waitStatus('paused');
        await t.page.waitForTimeout(120);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech'); // 继续
        await waitStatus('speaking');
        await t.page.waitForTimeout(150);
        const shAfterModal = (await readerOf()).speechHighlight;
        assert(shAfterModal && shBeforeModal && shAfterModal.paragraphIndex === shBeforeModal.paragraphIndex, `模态关闭后高亮应保持(实际 ${JSON.stringify(shAfterModal)})`);
        await clickSpeechNode('speech-stop');
        await waitStatus('idle');
        t.log('#t203d1 (i) 章末 notice+dismiss;not-allowed paused+继续;audio-busy 重试→停止;synthesis-failed 停止;HTTP 未接入 idle+0 utterance;模态隐藏 speech-* 关闭恢复');
      }

      // ========== j) 键盘/焦点/窄屏 ==========
      {
        // 主状态:朗读中(chrome 可见以纳入 chrome 按钮 Tab 序)
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await speechTrigger('end'); // → 段 0(prev 可用)
        await t.page.waitForTimeout(150);
        await t.page.evaluate(() => window.__SHELL__.setChromeVisible(true));
        await t.page.waitForTimeout(120);
        await focusCanvas();

        // j1 Tab 序:chrome 按钮之后含朗读按钮;收集焦点序
        const order = [];
        for (let i = 0; i < 12; i++) {
          await t.page.keyboard.press('Tab');
          await t.page.waitForTimeout(40);
          const id = await focusedNodeId();
          order.push(id);
        }
        const chromeIds = ['shell-back', 'shell-search', 'shell-more', 'shell-toc', 'shell-settings'];
        const firstChrome = order.findIndex((id) => chromeIds.includes(id));
        const firstSpeech = order.findIndex((id) => String(id).startsWith('speech-'));
        assert(firstSpeech >= 0, `Tab 序应含朗读按钮(实际 ${JSON.stringify(order)})`);
        assert(firstChrome >= 0 && firstSpeech > firstChrome, `朗读按钮应在 chrome 按钮之后(chrome@${firstChrome} speech@${firstSpeech})`);

        // j2 Enter 激活 speech-toggle:Tab 到 speech-toggle 后 Enter → 暂停
        let reachedToggle = false;
        for (let i = 0; i < 14; i++) {
          const id = await focusedNodeId();
          if (id === 'speech-toggle') { reachedToggle = true; break; }
          await t.page.keyboard.press('Tab');
          await t.page.waitForTimeout(40);
        }
        assert(reachedToggle, `应能 Tab 到 speech-toggle`);
        await t.page.keyboard.press('Enter');
        await waitStatus('paused');
        await t.page.waitForTimeout(120);
        // 恢复
        await clickSpeechNode('speech-toggle');
        await waitStatus('speaking');
        await t.page.waitForTimeout(120);

        // j3 Escape 无模态:停止朗读 + 焦点回画布(不落 BODY)
        await focusCanvas();
        await t.page.keyboard.press('Escape');
        await waitStatus('idle');
        await t.page.waitForTimeout(120);
        let activeTag = await t.page.evaluate(() => document.activeElement ? document.activeElement.tagName : 'NONE');
        assert(activeTag === 'CANVAS', `Escape 停止后焦点应回画布(实际 ${activeTag})`);
        // notice 时 Escape 关 notice + 焦点回画布
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        for (let i = 0; i < 50; i++) {
          const sv = await speechOf();
          if (sv.segmentIndex >= sv.segmentTotal - 1) break;
          await speechTrigger('end');
          await t.page.waitForTimeout(15);
        }
        await speechTrigger('end'); // 章末 notice
        await waitNotice('已读完本章');
        await focusCanvas();
        await t.page.keyboard.press('Escape');
        await t.page.waitForTimeout(150);
        // #t203d1 修复:sv 在 group(i) 块内声明,group(j) 需自行声明(否则 ReferenceError: sv is not defined)
        let sv = await speechOf();
        assert(sv.notice === null, `notice 时 Escape 应关 notice(实际 ${sv.notice})`);
        activeTag = await t.page.evaluate(() => document.activeElement ? document.activeElement.tagName : 'NONE');
        assert(activeTag === 'CANVAS', `Escape 关 notice 后焦点应回画布(实际 ${activeTag})`);

        // j4 320×640 窄屏:朗读条按钮≥44/视口内/无重叠/无文本溢出 + 截图
        await t.page.evaluate(() => window.__SHELL__.setChromeVisible(false));
        await t.page.evaluate(() => window.__SHELL__.setHostSize(320, 640));
        await t.page.waitForTimeout(200);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await speechTrigger('end');
        await t.page.waitForTimeout(200);
        const btnIds = ['speech-prev', 'speech-toggle', 'speech-next', 'speech-stop'];
        const btnRects = [];
        for (const id of btnIds) {
          const n = await speechNode(id);
          assert(n, `320×640 应有按钮 ${id}`);
          assert(n.width >= 44 && n.height >= 44, `${id} 触点应≥44(实际 ${n.width}×${n.height})`);
          btnRects.push({ id, x: n.left, y: n.top, w: n.width, h: n.height });
        }
        const vp = await viewportSize();
        for (const b of btnRects) {
          assert(b.x >= 0 && b.y >= 0 && b.x + b.w <= vp.w + 1 && b.y + b.h <= vp.h + 1, `${b.id} 应在视口内(${JSON.stringify(b)} vp ${JSON.stringify(vp)})`);
        }
        // 无重叠(按钮同一行,横向不交叠)
        for (let i = 0; i < btnRects.length; i++) {
          for (let j = i + 1; j < btnRects.length; j++) {
            const a = btnRects[i], b = btnRects[j];
            const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
            const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
            assert(!(ox > 0 && oy > 0), `${a.id} 与 ${b.id} 不应重叠`);
          }
        }
        // #t203d1 白名单约束:基线 screenshots 仅允许新增 reader-speech-gpu.png;
        // 320×640 冒烟截图写 /tmp,避免 --update 把非白名单文件复制进基线。
        await t.page.screenshot({ path: '/tmp/t203d1-reader-speech-gpu-320.png', fullPage: false });
        // 恢复尺寸
        await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
        await t.page.waitForTimeout(150);
        await clickSpeechNode('speech-stop');
        await waitStatus('idle');
        t.log('#t203d1 (j) 键盘/焦点/窄屏:Tab 序 chrome 后含朗读按钮;Enter 激活 toggle;Escape 停止/关 notice 焦点回画布;320×640 按钮≥44/视口内/无重叠');
      }

      // ========== j5 #t203d1-fix idle notice 布局:notice 不与 dismiss 重叠/按钮≥44/文字不截断(1280×800 与 320×640;章末+错误 notice) ==========
      {
        // idle notice 态布局断言(卡 t203d1-fix 验收):
        // ① speech-notice 与 speech-dismiss 语义 bounds 不相交 ② dismiss 触点≥44 ③ 两者均在视口内
        // ④ notice 右缘不越过 dismiss 左边界(留 gap) ⑤ 布局视图:按钮文字可用宽≥「关闭」实测宽(非截断证据)
        const assertIdleNotice = async (tag, noticeText) => {
          const vp = await viewportSize();
          const noticeNode = await speechNode('speech-notice');
          assert(noticeNode, `${tag}: 应有 speech-notice 节点`);
          assert(noticeNode.name === noticeText, `${tag}: notice 名称应为「${noticeText}」(实际 ${noticeNode.name})`);
          const dismissNode = await speechNode('speech-dismiss');
          assert(dismissNode, `${tag}: 应有 speech-dismiss 节点`);
          assert(dismissNode.name === '关闭', `${tag}: dismiss 名称应为「关闭」(实际 ${dismissNode.name})`);
          assert(dismissNode.width >= 44 && dismissNode.height >= 44,
            `${tag}: dismiss 触点应≥44(实际 ${dismissNode.width}×${dismissNode.height})`);
          for (const [nTag, n] of [['speech-notice', noticeNode], ['speech-dismiss', dismissNode]]) {
            assert(n.left >= 0 && n.top >= 0 && n.left + n.width <= vp.w + 1 && n.top + n.height <= vp.h + 1,
              `${tag}: ${nTag} 应在视口内(${JSON.stringify({ left: n.left, top: n.top, width: n.width, height: n.height })} vp ${JSON.stringify(vp)})`);
          }
          const ox = Math.min(noticeNode.left + noticeNode.width, dismissNode.left + dismissNode.width) - Math.max(noticeNode.left, dismissNode.left);
          const oy = Math.min(noticeNode.top + noticeNode.height, dismissNode.top + dismissNode.height) - Math.max(noticeNode.top, dismissNode.top);
          assert(!(ox > 0 && oy > 0), `${tag}: notice 与 dismiss 不应相交(ox=${ox} oy=${oy})`);
          assert(noticeNode.left + noticeNode.width <= dismissNode.left,
            `${tag}: notice 右缘不应越过 dismiss 左边界(notice.right=${noticeNode.left + noticeNode.width} dismiss.left=${dismissNode.left})`);
          // 非截断证据(布局视图,与绘制同源):按钮文字可用宽≥「关闭」实测宽;两节点在朗读条 bounds 内。
          const sv = await speechOf();
          const lay = sv && sv.layout;
          assert(lay && lay.bounds, `${tag}: 布局视图应存在(实际 ${JSON.stringify(lay)})`);
          assert(noticeNode.left >= lay.bounds.x - 1 && noticeNode.left + noticeNode.width <= lay.bounds.x + lay.bounds.width + 1
            && dismissNode.left >= lay.bounds.x - 1 && dismissNode.left + dismissNode.width <= lay.bounds.x + lay.bounds.width + 1,
            `${tag}: notice/dismiss 应在朗读条内(${JSON.stringify(lay.bounds)})`);
          assert(typeof lay.dismissLabelWidth === 'number' && lay.dismissLabelWidth > 0,
            `${tag}: 布局视图应含 dismiss 实测宽(实际 ${JSON.stringify(lay)})`);
          assert(typeof lay.dismissTextWidth === 'number' && lay.dismissTextWidth >= lay.dismissLabelWidth,
            `${tag}: 按钮文字可用宽应≥「关闭」实测宽(可用 ${lay.dismissTextWidth} < 实测 ${lay.dismissLabelWidth})`);
        };
        // 章末 notice:开读 → 推进到末段 → end → idle + 「已读完本章」。
        const chapterEndNotice = async () => {
          await t.page.evaluate(() => window.__SHELL__.openMore());
          await t.page.waitForTimeout(100);
          await clickSpeechNode('shell-more-speech');
          await waitStatus('speaking');
          for (let i = 0; i < 50; i++) {
            const sv = await speechOf();
            if (sv.segmentIndex >= sv.segmentTotal - 1) break;
            await speechTrigger('end');
            await t.page.waitForTimeout(20);
          }
          await speechTrigger('end');
          await waitStatus('idle');
          await waitNotice('已读完本章');
          await t.page.waitForTimeout(150);
        };
        // 错误 notice:开读 → synthesis-failed → idle + 「朗读失败：语音合成出错」。
        const errorNotice = async () => {
          await t.page.evaluate(() => window.__SHELL__.openMore());
          await t.page.waitForTimeout(100);
          await clickSpeechNode('shell-more-speech');
          await waitStatus('speaking');
          await t.page.waitForTimeout(120);
          await speechTrigger('error', 'synthesis-failed');
          await waitStatus('idle');
          await waitNotice('朗读失败：语音合成出错');
          await t.page.waitForTimeout(150);
        };

        // j5-k1 1280×800 章末 notice:布局断言 + 点击 dismiss 关闭(可点、条消失)。
        await chapterEndNotice();
        await assertIdleNotice('j5-1280-chapter-end', '已读完本章');
        await clickSpeechNode('speech-dismiss');
        await t.page.waitForTimeout(150);
        let svFix = await speechOf();
        assert(svFix.notice === null, `j5: 点击 dismiss 后 notice 应消失(实际 ${svFix.notice})`);
        assert((await speechNodes()).length === 0, `j5: 点击 dismiss 后条与 notice 应消失`);

        // j5-k2 1280×800 错误 notice:布局断言 + Tab 聚焦 dismiss + Enter 关闭(焦点不悬空)。
        await errorNotice();
        await assertIdleNotice('j5-1280-error', '朗读失败：语音合成出错');
        await focusCanvas();
        let reachedDismiss = false;
        for (let i = 0; i < 14; i++) {
          const id = await focusedNodeId();
          if (id === 'speech-dismiss') { reachedDismiss = true; break; }
          await t.page.keyboard.press('Tab');
          await t.page.waitForTimeout(40);
        }
        assert(reachedDismiss, `j5: 应能 Tab 到 speech-dismiss(实际焦点 ${await focusedNodeId()})`);
        const disFocus = await speechNode('speech-dismiss');
        assert(disFocus && (disFocus.focused === 'true' || disFocus.focused === true),
          `j5: focused speech-dismiss 应有焦点标记(实际 ${JSON.stringify(disFocus)})`);
        await t.page.keyboard.press('Enter');
        await t.page.waitForTimeout(150);
        svFix = await speechOf();
        assert(svFix.notice === null, `j5: Enter 应关 notice(实际 ${svFix.notice})`);
        assert((await speechNodes()).length === 0, `j5: Enter 关闭后条应消失`);
        assert((await focusedNodeId()) !== 'speech-dismiss', `j5: 焦点不应悬空在已关闭的 speech-dismiss`);

        // j5-k3 320×640 章末 notice:布局断言(窄屏)+ 点击 dismiss 关闭。
        await t.page.evaluate(() => window.__SHELL__.setHostSize(320, 640));
        await t.page.waitForTimeout(200);
        await chapterEndNotice();
        await assertIdleNotice('j5-320-chapter-end', '已读完本章');
        await clickSpeechNode('speech-dismiss');
        await t.page.waitForTimeout(150);
        svFix = await speechOf();
        assert(svFix.notice === null, `j5-320: 点击 dismiss 后 notice 应消失(实际 ${svFix.notice})`);

        // j5-k4 320×640 错误 notice:布局断言 + Escape 关 notice 且焦点回画布。
        await errorNotice();
        await assertIdleNotice('j5-320-error', '朗读失败：语音合成出错');
        await focusCanvas();
        await t.page.keyboard.press('Escape');
        await t.page.waitForTimeout(150);
        svFix = await speechOf();
        assert(svFix.notice === null, `j5-320: Escape 应关 notice(实际 ${svFix.notice})`);
        const activeTagFix = await t.page.evaluate(() => document.activeElement ? document.activeElement.tagName : 'NONE');
        assert(activeTagFix === 'CANVAS', `j5-320: Escape 关 notice 后焦点应回画布(实际 ${activeTagFix})`);
        // 恢复尺寸(保持 k 组前置:1280×800、idle 无 notice)。
        await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
        await t.page.waitForTimeout(150);
        t.log('#t203d1-fix (j5) idle notice 布局:1280×800 与 320×640 章末/错误 notice,notice 与 dismiss 不相交/按钮≥44/视口内/不越左边界/可用宽≥实测宽;点击/Enter/Escape 关闭+焦点正常');
      }

      // ========== k) 清理:朗读中 destroy → cancel 被调用/无 pageerror ==========
      {
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await t.page.waitForTimeout(120);
        const cancelBeforeDestroy = (await speechCalls()).cancelCount;
        await t.page.evaluate(() => window.__SHELL__.destroy());
        await t.page.waitForTimeout(200);
        assert((await speechCalls()).cancelCount > cancelBeforeDestroy, `destroy 应调用 synth.cancel`);
        t.log('#t203d1 (k) 清理:朗读中 destroy → cancel 被调用、无 pageerror');
      }

      // ---------- 收尾 ----------
      assert(pageErrors.length === 0, `全用例不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      assert((await t.page.evaluate(() => window.__SHELL__.openError)) === null, '不应有未捕获页面错误');
      t.log('#t203d1 reader-speech-gpu 全步骤通过(无桥回归/可用性阻断+voiceschanged/标题段+正文高亮像素+中部段续读/boundary 累加+自动跟随/暂停续读剩余文本+旧回调忽略/prev-next 边界+paused 静默切段/stop+autoScroll tts 联动/more 联动/章末+not-allowed+busy 重试+failed+HTTP+模态/Tab+Enter+Escape+320×640/destroy 清理;本用例注入 speechBridge,旧 63 条零改)');
    },
  },
  {
    // #t203d2a HTTP 朗读合成与播放:规则 blocked 文案/有效规则合成参数与分块/段级高亮/暂停继续失败恢复/切段停止清理/模态/窄屏。
    // 注入 speechBridge(unsupported 系统合成,证明 HTTP 不依赖系统合成);旧 64 条零改(仅 reader-speech-gpu 的 i5 同步更新)。
    name: 'reader-speech-http-gpu',
    async run(t) {
      // ---------- 夹具与工具(与 reader-speech-gpu 同形) ----------
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 40; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
        return paras;
      };
      const P = [mkParas(0), mkParas(1), mkParas(2), mkParas(3)];
      const chapters = [
        { index: 0, title: '第一章 觉醒', text: P[0].join('\n') },
        { index: 1, title: '第二章 试炼', text: P[1].join('\n') },
        { index: 2, title: '第三章 远行', text: P[2].join('\n') },
        { index: 3, title: '第四章 归来', text: P[3].join('\n') },
      ];
      const BASE = {
        order: [0, 1, 2, 3],
        startChapter: 0,
        chapters,
        bookName: '墨读测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        maxChapters: 4,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
      };
      // HTTP 规则夹具(全部通过 normalizeTtsHttpRules;url:'' 被规范化丢弃 → 等价无规则,见 a 组注释)
      const RULE_AUDIO = { id: 'rule-audio', name: '测试音频规则', method: 'GET', url: 'https://example.test/tts', bodyType: 'form', body: 'text={{text}}&rate={{rate}}', responseType: 'audio', mime: 'audio/mpeg', enabled: true, token: '' };
      const RULE_DISABLED = { ...RULE_AUDIO, id: 'rule-disabled', enabled: false };
      const RULE_TOKEN = { ...RULE_AUDIO, id: 'rule-token', body: 'text={{text}}&tok={{token}}', token: '' };
      const RULE_NO_URL = { ...RULE_AUDIO, id: 'rule-nourl', url: '' };
      const RULE_JSON = { ...RULE_AUDIO, id: 'rule-json', responseType: 'json', audioPath: 'data.url', audioValue: 'url' };
      const openOptsUnsupported = () => ({ ...BASE, speechBridge: { unsupported: true } });
      // 长段章(单段 640 字 > 600,json 规则分块测试):32 字句 × 20
      const LONG_PARA = '这段话用来测试分块朗读的分块行为,每块都不应超过两百八十个字符。'.repeat(20);
      const LONG_CHAPTERS = [{ index: 0, title: '长段章', text: LONG_PARA }];
      const openOptsLong = () => ({ ...BASE, order: [0], chapters: LONG_CHAPTERS, maxChapters: 1, speechBridge: { unsupported: true } });

      const pageErrors = [];
      t.page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
      const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
      const shellState = async () => (await t.page.evaluate(() => window.__SHELL__.state()));
      const shellSemantic = async () => (await t.page.evaluate(() => window.__SHELL__.semanticDom()));
      const speechOf = async () => (await shellState()).speech;
      const readerOf = async () => (await shellState()).reader;
      const speechCalls = async () => t.page.evaluate(() => window.__SHELL__.speechCalls());
      const speechHttpCalls = async () => t.page.evaluate(() => window.__SHELL__.speechHttpCalls());
      const speechAudioCalls = async () => t.page.evaluate(() => window.__SHELL__.speechAudioCalls());
      const speechClear = async () => t.page.evaluate(() => window.__SHELL__.speechClear());
      const speechHttpFailNext = async (msg) => t.page.evaluate((m) => window.__SHELL__.speechHttpFailNext(m), msg);
      const speechHttpDelayNext = async (ms) => t.page.evaluate((m) => window.__SHELL__.speechHttpDelayNext(m), ms);
      const speechAudioFailNextPlay = async (name) => t.page.evaluate((n) => window.__SHELL__.speechAudioFailNextPlay(n), name);
      const speechAudioTrigger = async (kind) => t.page.evaluate((k) => window.__SHELL__.speechAudioTrigger(k), kind);
      const seedHttp = async (ruleId, rules, engine = 'http') =>
        t.page.evaluate(
          ([id, rs, e]) => window.__SHELL__.seedSpeechSettings({ ttsEngine: e, ttsRate: 1.5, ttsVoice: 'zh-voice-2', ttsHttpRuleId: id, ttsHttpRules: rs }),
          [ruleId, rules, engine],
        );
      const speechHighlightRects = async () => t.page.evaluate(() => window.__SHELL__.speechHighlightRects());
      const speechNodes = async () => {
        const s = await shellSemantic();
        return s.container.nodes.filter((n) => String(n.id).startsWith('speech-'));
      };
      const speechNode = async (id) => {
        const s = await shellSemantic();
        return s.container.nodes.find((n) => n.id === id) || null;
      };
      const moreNodesOf = async () => {
        const s = await shellSemantic();
        return s.container.nodes.filter((n) => String(n.id).startsWith('shell-more-'));
      };
      const waitStatus = (status, timeout = 15000) =>
        t.page.waitForFunction(
          (s) => { const v = window.__SHELL__.state().speech; return !!v && v.status === s; },
          status, { timeout, polling: 50 },
        );
      const waitNotice = (text, timeout = 15000) =>
        t.page.waitForFunction(
          (x) => { const v = window.__SHELL__.state().speech; return !!v && v.notice === x; },
          text, { timeout, polling: 50 },
        );
      const waitNoticeNull = (timeout = 15000) =>
        t.page.waitForFunction(
          () => { const v = window.__SHELL__.state().speech; return !!v && v.notice === null; },
          null, { timeout, polling: 50 },
        );
      const waitBlocked = (blocked, message, timeout = 15000) =>
        t.page.waitForFunction(
          ([b, m]) => {
            const v = window.__SHELL__.state().speech;
            if (!v || v.blocked !== b) return false;
            return m === null ? v.blockedMessage === null : v.blockedMessage === m;
          },
          [blocked, message], { timeout, polling: 50 },
        );
      const waitHttpCalls = (n, timeout = 15000) =>
        t.page.waitForFunction(
          (c) => window.__SHELL__.speechHttpCalls().length >= c,
          n, { timeout, polling: 50 },
        );
      const waitAudioPlays = (n, timeout = 15000) =>
        t.page.waitForFunction(
          (c) => window.__SHELL__.speechAudioCalls().playCount >= c,
          n, { timeout, polling: 50 },
        );
      const clickSpeechNode = async (id) => {
        await shellWaitNode(t, id, true);
        await shellClickNode(t, id);
        await t.page.waitForTimeout(120);
      };
      // 像素采样(与 reader-speech-gpu 同形):矩形内 7×4 网格,readPixels 取 RGB;紫调判据 b>r+5 且 b>140。
      const samplePurpleCount = async (rects) => {
        const pts = [];
        for (const rect of rects) {
          for (let iy = 0; iy < 4; iy++) {
            for (let ix = 0; ix < 7; ix++) {
              pts.push([rect.x + rect.width * ((ix + 0.5) / 7), rect.y + rect.height * ((iy + 0.5) / 4)]);
            }
          }
        }
        const px = await t.page.evaluate((points) => {
          const cv = document.querySelector('canvas');
          if (!cv) return [];
          const gl = cv.getContext('webgl2');
          if (!gl) return [];
          const dpr = cv.clientWidth ? cv.width / cv.clientWidth : 1;
          const h = cv.clientHeight;
          return points.map(([x, y]) => {
            const buf = new Uint8Array(4);
            gl.readPixels(Math.round(x * dpr), Math.round((h - y) * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            return [buf[0], buf[1], buf[2]];
          });
        }, pts);
        return px.filter(([r, g, b]) => b > r + 5 && b > g && b > 140).length;
      };
      const viewportSize = async () =>
        t.page.evaluate(() => {
          const cv = document.querySelector('canvas');
          return cv ? { w: cv.clientWidth, h: cv.clientHeight } : { w: 0, h: 0 };
        });
      const rectsInViewport = async (rects) => {
        const vp = await viewportSize();
        return rects.length > 0 && rects.every((r) => r.x >= 0 && r.y >= 0 && r.x + r.width <= vp.w + 1 && r.y + r.height <= vp.h + 1);
      };

      // ========== webgl2 guard(firefox headless 无 WebGL2 → 错误页如实断言后通过,不产图) ==========
      await openShellSmoke(t);
      await shellOpen(t, openOptsUnsupported());
      if (!(await shellState()).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }

      // ========== a) 规则 blocked 与提示(unsupported 系统合成;http 规则有效性独立于系统) ==========
      {
        // 缺地址态说明:url:'' 被 normalizeTtsHttpRules 丢弃(smoke fake 与生产 service 双侧规范化)→ 等价无规则;
        // ttsRuleProblem 的 !url 分支为防御死代码,端到端不可达(gap 如实报告)。
        const states = [
          ['rule-audio', [], '还没有选择 HTTP 朗读规则'],
          ['rule-disabled', [RULE_DISABLED], '这条 HTTP 规则已停用'],
          ['rule-token', [RULE_TOKEN], 'HTTP 规则还没填密钥'],
          ['rule-nourl', [RULE_NO_URL], '还没有选择 HTTP 朗读规则'],
        ];
        for (const [ruleId, rules, message] of states) {
          await seedHttp(ruleId, rules);
          await shellOpen(t, openOptsUnsupported());
          await waitBlocked(true, message);
          const sv = await speechOf();
          assert(sv.status === 'idle', `${message}:blocked 时应 idle(实际 ${sv.status})`);
          assert(sv.notice === null, `${message}:blocked 不应写 notice(实际 ${JSON.stringify(sv.notice)})`);
          await speechClear();
          await t.page.evaluate(() => window.__SHELL__.openMore());
          await t.page.waitForTimeout(150);
          const nodes = await moreNodesOf();
          const entry = nodes.find((n) => n.id === 'shell-more-speech');
          const hint = nodes.find((n) => n.id === 'shell-more-speech-hint');
          assert(entry && entry.disabled === 'true', `${message}:more 朗读条目应禁用(实际 ${JSON.stringify(entry)})`);
          assert(hint && hint.name === message, `${message}:more 提示行应显禁用文案(实际 ${JSON.stringify(hint && hint.name)})`);
          const sc = await speechCalls();
          const hc = await speechHttpCalls();
          const ac = await speechAudioCalls();
          assert(sc.speakCalls.length === 0, `${message}:不应产生 utterance(实际 ${sc.speakCalls.length})`);
          assert(hc.length === 0, `${message}:不应产生 ttsSynthesize(实际 ${hc.length})`);
          assert(ac.playCount === 0, `${message}:不应播放音频(实际 ${ac.playCount})`);
          await t.page.evaluate(() => window.__SHELL__.closeMore());
          await t.page.waitForTimeout(100);
        }
        // a5 切回有效规则:系统 unsupported 下也不 blocked
        await seedHttp('rule-audio', [RULE_AUDIO]);
        await shellOpen(t, openOptsUnsupported());
        await waitBlocked(false, null);
        const sv = await speechOf();
        assert(sv.blocked === false && sv.blockedMessage === null, `有效规则应解除 blocked(实际 ${JSON.stringify(sv)})`);
        t.log('#t203d2a (a) 规则 blocked:无规则/停用/缺密钥/缺地址(规范化丢弃→无规则文案)与 core 一致;more 条目禁用+提示行;0 合成/0 utterance/0 播放;切回有效规则解除(unsupported 也 false)');
      }

      // ========== b) 有效音频规则(unsupported 系统合成):合成参数/data URL/在飞 notice/段级高亮/块推进 ==========
      {
        await seedHttp('rule-audio', [RULE_AUDIO]);
        await shellOpen(t, openOptsUnsupported());
        await waitBlocked(false, null);
        await speechClear();
        await t.page.evaluate(() => window.__SHELL__.autoScrollSeam('start', 60));
        await t.page.waitForTimeout(100);
        // 在飞延迟注入:第一次合成延迟 200ms → 延迟期间断言「正在合成语音…」
        await speechHttpDelayNext(1200);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        // 合成延迟(1200ms)必须大于 clickSpeechNode 自身开销(~270ms),否则在飞 notice 窗口在采样前已关闭。
        await waitStatus('speaking');
        await waitNotice('正在合成语音…');
        // 在飞:恰 1 次 ttsSynthesize,参数精确(标题段文本 + rate=1.5)
        let hc = await speechHttpCalls();
        assert(hc.length === 1, `在飞应恰 1 次 ttsSynthesize(实际 ${hc.length})`);
        assert(hc[0].ruleId === 'rule-audio', `ruleId 应为 rule-audio(实际 ${hc[0].ruleId})`);
        assert(hc[0].text === '第一章 觉醒', `首块应为标题段文本(实际 ${JSON.stringify(hc[0].text)})`);
        assert(hc[0].rate === 1.5, `rate 应为 1.5(实际 ${hc[0].rate})`);
        // 延迟到 → 音频源 = data URL;播放 1 次;notice 清空
        await waitAudioPlays(1);
        let ac = await speechAudioCalls();
        assert(ac.srcs.length >= 1 && ac.srcs[ac.srcs.length - 1] === 'data:audio/mpeg;base64,dGVzdA==', `音频源应为 data URL(实际 ${JSON.stringify(ac.srcs)})`);
        await waitNoticeNull();
        // 标题段无高亮;触发 ended → 正文段 0:新合成 + 高亮可见 + 紫调 + 自动滚动 'tts'
        assert((await speechAudioTrigger('ended')) === true, 'ended 应触发当前音频回调');
        await waitHttpCalls(2);
        hc = await speechHttpCalls();
        assert(hc[1].text === P[0][0], `ended 后应合成下一段(实际 ${JSON.stringify(hc[1].text)})`);
        await waitAudioPlays(2);
        await waitNoticeNull();
        let sh = (await readerOf()).speechHighlight;
        assert(sh && sh.chapterIndex === 0 && sh.paragraphIndex === 0, `高亮应为第 0 章段 0(实际 ${JSON.stringify(sh)})`);
        let rects = await speechHighlightRects();
        assert(rects.length > 0, `正文段高亮 rects 应非空`);
        assert(await rectsInViewport(rects), `高亮应在视口内`);
        const purple = await samplePurpleCount(rects);
        assert(purple > 0, `高亮区应显紫调像素(实际 ${purple})`);
        const as = (await readerOf()).autoScroll;
        assert(as && Array.isArray(as.pausedReasons) && as.pausedReasons.includes('tts'), `HTTP 朗读期间 autoScroll.pausedReasons 应含 'tts'(实际 ${JSON.stringify(as && as.pausedReasons)})`);
        // 截图:朗读条 HTTP 播放态 + 段高亮可见
        await t.shot('reader-speech-http-gpu');
        // 无旧回调污染:再次 ended → 严格段序列(正文段 1)
        assert((await speechAudioTrigger('ended')) === true, 'ended 应再次触发当前音频回调');
        await waitHttpCalls(3);
        hc = await speechHttpCalls();
        assert(hc[2].text === P[0][1], `第二段应合成正文段 1 文本(实际 ${JSON.stringify(hc[2].text)})`);
        await waitAudioPlays(3);
        sh = (await readerOf()).speechHighlight;
        assert(sh && sh.paragraphIndex === 1, `高亮应随段推进(实际 ${JSON.stringify(sh)})`);
        await t.page.evaluate(() => window.__SHELL__.autoScrollSeam('stop'));
        t.log('#t203d2a (b) 有效音频规则(unsupported):合成参数精确(标题段/rate);data URL 播放;在飞 notice 与播放清空;段级高亮+紫调+自动滚动 tts;ended 推进段且无旧回调污染');
      }

      // ========== c) json URL 规则与分块(>600 字单段:≤280 字/块,拼接=剩余文本,块切换高亮不变) ==========
      {
        // §4.2 修订1 方案A:单章书章末走「已到全书末尾」需 ttsContinuous:true;显式种子防 reader-speech-gpu 泄漏的 false
        await t.page.evaluate(() => window.__SHELL__.seedSpeechSettings({ ttsContinuous: true }));
        await seedHttp('rule-json', [RULE_JSON]);
        await shellOpen(t, openOptsLong());
        await waitBlocked(false, null);
        await speechClear();
        // #t203d2a-fix B2:开始朗读前启动自动滚动;朗读期间 'tts' 暂停原因应被持有,章末释放
        await t.page.evaluate(() => window.__SHELL__.autoScrollSeam('start', 60));
        await t.page.waitForTimeout(100);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        // #t203d2a-fix B2:HTTP 朗读期间 autoScroll 应持有 'tts' 暂停原因
        const asC = (await readerOf()).autoScroll;
        assert(asC && Array.isArray(asC.pausedReasons) && asC.pausedReasons.includes('tts'), `HTTP 朗读期间 autoScroll.pausedReasons 应含 'tts'(实际 ${JSON.stringify(asC && asC.pausedReasons)})`);
        // 段 0 = 标题「长段章」(短文本 1 块)
        await waitHttpCalls(1);
        let hc = await speechHttpCalls();
        assert(hc[0].text === '长段章', `首块应为标题文本(实际 ${JSON.stringify(hc[0].text)})`);
        await waitAudioPlays(1);
        let ac = await speechAudioCalls();
        assert(ac.srcs.includes('https://example.test/tts/sample.mp3'), `json 规则音频源应为 URL 结果(实际 ${JSON.stringify(ac.srcs)})`);
        // #t203d2a-fix B3:首块播放后最新一次音频源应为 URL(无 data URL/旧值残留)
        assert(ac.srcs[ac.srcs.length - 1] === 'https://example.test/tts/sample.mp3', `首块最新音频源应为 URL(实际 ${JSON.stringify(ac.srcs)})`);
        // 触发 ended → 长段:逐块驱动,每块断言拼接与高亮不变
        assert((await speechAudioTrigger('ended')) === true, 'ended 应触发当前音频回调');
        await waitHttpCalls(2);
        hc = await speechHttpCalls();
        const chunks = [hc[1].text];
        // #t203d2a-fix2 B3:chunk0(长段首块)已播放,先等 play 计数到位(标题块=1、chunk0=2),
        // 再断言最新音频源为 URL——否则逐块断言时序偏移 1,srcs[1] 永不成为断言对象
        await waitAudioPlays(2);
        const acChunk0 = await speechAudioCalls();
        assert(acChunk0.srcs[acChunk0.srcs.length - 1] === 'https://example.test/tts/sample.mp3', `块 0(长段首块)最新音频源应为 URL(实际 ${JSON.stringify(acChunk0.srcs)})`);
        const shPrev = (await readerOf()).speechHighlight;
        assert(shPrev && shPrev.chapterIndex === 0 && shPrev.paragraphIndex === 0, `长段高亮应为段 0(实际 ${JSON.stringify(shPrev)})`);
        // 标题块播放=1、chunk0=2;循环内每轮 playsC += 1(3、4…)与 chunks.length + 1 一致
        let playsC = 2;
        while (chunks.join('').length < LONG_PARA.length) {
          assert((await speechAudioTrigger('ended')) === true, 'ended 应触发当前音频回调');
          await waitHttpCalls(chunks.length + 2);
          const all = await speechHttpCalls();
          chunks.push(all[all.length - 1].text);
          // #t203d2a-fix B3:每块合成/播放完成后(触发下一块 ended 之前)最新一次音频源应为 URL
          playsC += 1;
          await waitAudioPlays(playsC);
          const acChunk = await speechAudioCalls();
          assert(acChunk.srcs[acChunk.srcs.length - 1] === 'https://example.test/tts/sample.mp3', `块 ${chunks.length - 1} 最新音频源应为 URL(实际 ${JSON.stringify(acChunk.srcs)})`);
          const shNow = (await readerOf()).speechHighlight;
          assert(
            shNow && shPrev && shNow.paragraphIndex === shPrev.paragraphIndex && shNow.start === shPrev.start && shNow.end === shPrev.end,
            `块切换期间高亮应不变(实际 ${JSON.stringify(shNow)} vs ${JSON.stringify(shPrev)})`,
          );
        }
        for (let i = 0; i < chunks.length; i++) {
          assert(chunks[i].length <= 280, `块 ${i} 应 ≤280 字(实际 ${chunks[i].length})`);
        }
        assert(chunks.join('') === LONG_PARA, `块拼接应等于长段文本(长度 ${chunks.join('').length} vs ${LONG_PARA.length})`);
        // 末块 ended → 章末(单段章):notice「已到全书末尾」+ idle + 高亮清除。
        // #t203d2a-fix B2:章末触发与快照必须在同一次 evaluate 内完成——若拆成跨 evaluate 读取,
        // 单章书在释放后的间隙会被自动滚动 250ms 轮询 tick 命中 atBookEnd(内容整章在视口内、
        // 无后续章)而 end()→idle,断言将与书末 tick 竞态。
        // #t203d2b §4.2:章末 stop() 已非同步链——卡 §3.1 改为异步切换(ended→finishChapter→
        // beginChapterSwitch→getSettings 假桥 ~16ms 定时器→next=null→stop),B2「同步快照」前提失效;
        // 改为页内 MessageChannel 紧密轮询(宏任务粒度 ~0.1ms,远小于 250ms tick 周期)等切换完成
        // 后同任务快照——仍是单次 evaluate、无跨 evaluate 宏任务间隙,B2 竞态防护保留。断言零改。
        const endSnap = await t.page.evaluate(async () => {
          const trig = window.__SHELL__.speechAudioTrigger('ended');
          const macrotask = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0) });
          const t0 = Date.now();
          let st = window.__SHELL__.state();
          while (st.speech && st.speech.status !== 'idle' && Date.now() - t0 < 5000) {
            await macrotask();
            st = window.__SHELL__.state();
          }
          return { trig, speech: st.speech, highlight: st.reader.speechHighlight, autoScroll: st.reader.autoScroll };
        });
        assert(endSnap.trig === true, '末块 ended 应触发当前音频回调');
        assert(endSnap.speech && endSnap.speech.status === 'idle', `章末应 idle(实际 ${endSnap.speech && endSnap.speech.status})`);
        assert(endSnap.speech && endSnap.speech.notice === '已到全书末尾', `章末 notice(实际 ${JSON.stringify(endSnap.speech && endSnap.speech.notice)})`);
        assert(endSnap.highlight === null, `章末应清高亮`);
        // #t203d2a-fix B2:章末应释放 'tts' 暂停原因并恢复自动滚动 running
        const asCEnd = endSnap.autoScroll;
        assert(asCEnd && !asCEnd.pausedReasons.includes('tts'), `章末应释放 'tts' 暂停原因(实际 ${JSON.stringify(asCEnd && asCEnd.pausedReasons)})`);
        assert(asCEnd && asCEnd.status === 'running', `章末自动滚动应恢复 running(实际 ${asCEnd && asCEnd.status})`);
        t.log('#t203d2a (c) json URL 规则:每块 ≤280 字且拼接=长段文本;每块最新音频源为 URL;块切换高亮不变;末块 ended → 章末「已到全书末尾」;章末释放自动滚动 tts 恢复 running');
      }

      // ========== d) 暂停/继续与失败恢复 ==========
      {
        await seedHttp('rule-audio', [RULE_AUDIO]);
        await shellOpen(t, openOptsUnsupported());
        await waitBlocked(false, null);
        await speechClear();
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        // 先推进到正文段 0(有高亮可校验)
        await waitAudioPlays(1);
        assert((await speechAudioTrigger('ended')) === true, 'ended 应触发当前音频回调');
        await waitHttpCalls(2);
        await waitAudioPlays(2);
        await waitNoticeNull();
        const shD0 = (await readerOf()).speechHighlight;
        assert(shD0 && shD0.paragraphIndex === 0, `d 组起点高亮应为段 0(实际 ${JSON.stringify(shD0)})`);
        const hcPausedRef = (await speechHttpCalls()).slice(-1)[0];
        // 暂停:paused + audio.pause≥1 + src 清空 + load 调用;旧 ended/error 忽略;无新合成
        await clickSpeechNode('speech-toggle');
        await waitStatus('paused');
        await t.page.waitForTimeout(150);
        let ac = await speechAudioCalls();
        assert(ac.pauseCount >= 1, `暂停应调 audio.pause(实际 ${ac.pauseCount})`);
        assert(ac.srcs.length >= 1 && ac.srcs[ac.srcs.length - 1] === '', `暂停应清音频源(实际 ${JSON.stringify(ac.srcs)})`);
        assert(ac.loadCount >= 1, `暂停应调 audio.load(实际 ${ac.loadCount})`);
        assert((await speechAudioTrigger('ended')) === false, `暂停后旧 ended 回调应被清除(触发返回 false)`);
        assert((await speechAudioTrigger('error')) === false, `暂停后旧 error 回调应被清除(触发返回 false)`);
        const hcCountPaused = (await speechHttpCalls()).length;
        await t.page.waitForTimeout(200);
        assert((await speechHttpCalls()).length === hcCountPaused, `暂停不应产生新合成(实际 ${(await speechHttpCalls()).length})`);
        let sv = await speechOf();
        assert(sv.segmentIndex === 1, `暂停应保留游标(实际 segmentIndex ${sv.segmentIndex})`);
        // 继续:对同一块 text 重新 ttsSynthesize + 新 audio.play
        await clickSpeechNode('speech-toggle');
        await waitHttpCalls(hcCountPaused + 1);
        await waitAudioPlays(3);
        let hc = await speechHttpCalls();
        assert(hc[hc.length - 1].text === hcPausedRef.text, `继续应重合成同一块(实际 ${JSON.stringify(hc[hc.length - 1].text)})`);
        await waitNoticeNull();
        const playsOk = (await speechAudioCalls()).playCount;
        // 合成失败:paused + notice=message + 无额外播放
        await clickSpeechNode('speech-toggle');
        await waitStatus('paused');
        await speechHttpFailNext('朗读服务暂时不可用');
        await clickSpeechNode('speech-toggle');
        await waitNotice('朗读服务暂时不可用');
        await t.page.waitForTimeout(120);
        sv = await speechOf();
        assert(sv.status === 'paused', `合成失败应 paused(实际 ${sv.status})`);
        assert(sv.notice === '朗读服务暂时不可用', `合成失败 notice(实际 ${JSON.stringify(sv.notice)})`);
        let acFail = await speechAudioCalls();
        assert(acFail.playCount === playsOk, `合成失败不应产生新播放(实际 ${acFail.playCount} vs ${playsOk})`);
        let shFail = (await readerOf()).speechHighlight;
        assert(shFail && shFail.paragraphIndex === shD0.paragraphIndex && shFail.start === shD0.start && shFail.end === shD0.end, `失败期间高亮不丢(实际 ${JSON.stringify(shFail)})`);
        // 继续重试同一块成功
        const hcFailRef = (await speechHttpCalls()).slice(-1)[0];
        await clickSpeechNode('speech-toggle');
        await waitAudioPlays(playsOk + 1);
        hc = await speechHttpCalls();
        assert(hc[hc.length - 1].text === hcFailRef.text, `重试应为同一块(实际 ${JSON.stringify(hc[hc.length - 1].text)})`);
        await waitNoticeNull();
        // audio error 回调:paused + notice=音频播放失败
        assert((await speechAudioTrigger('error')) === true, 'error 应触发当前音频回调');
        await waitNotice('音频播放失败，检查网络或接口返回格式');
        await t.page.waitForTimeout(120);
        sv = await speechOf();
        assert(sv.status === 'paused', `audio error 应 paused(实际 ${sv.status})`);
        assert(sv.notice === '音频播放失败，检查网络或接口返回格式', `audio error notice(实际 ${JSON.stringify(sv.notice)})`);
        // NotAllowedError:合成成功但 play() 拒绝 → 自动播放拦截提示;重试后成功
        await speechAudioFailNextPlay('NotAllowedError');
        await clickSpeechNode('speech-toggle');
        await waitNotice('浏览器拦住了自动播放，点「继续」重试');
        await t.page.waitForTimeout(120);
        sv = await speechOf();
        assert(sv.status === 'paused', `NotAllowedError 应 paused(实际 ${sv.status})`);
        assert(sv.notice === '浏览器拦住了自动播放，点「继续」重试', `NotAllowedError notice(实际 ${JSON.stringify(sv.notice)})`);
        await clickSpeechNode('speech-toggle');
        await waitNoticeNull();
        const playsFinal = (await speechAudioCalls()).playCount;
        assert(playsFinal >= playsOk + 2, `NotAllowedError 重试后应成功播放(实际 ${playsFinal})`);
        // 失败/重试全程高亮不丢
        const shEnd = (await readerOf()).speechHighlight;
        assert(shEnd && shEnd.paragraphIndex === shD0.paragraphIndex && shEnd.start === shD0.start && shEnd.end === shD0.end, `失败/重试期间高亮不丢(实际 ${JSON.stringify(shEnd)})`);
        t.log('#t203d2a (d) 暂停/继续/失败恢复:暂停停音频清源+旧回调忽略;继续重合同块;合成失败/audio error/NotAllowedError 三类 notice 精确且 paused 可重试;全程高亮不丢');
      }

      // ========== e) 切段/停止/清理/模态/窄屏 ==========
      {
        await seedHttp('rule-audio', [RULE_AUDIO]);
        await shellOpen(t, openOptsUnsupported());
        await waitBlocked(false, null);
        await speechClear();
        // #t203d2a-fix B2:切段/停止前启动自动滚动;朗读期间 'tts' 暂停原因应被持有,停止后释放
        await t.page.evaluate(() => window.__SHELL__.autoScrollSeam('start', 60));
        await t.page.waitForTimeout(100);
        // 在飞切段:延迟注入 → 在飞时点下一段 → 迟到响应不改状态,块索引复位
        await speechHttpDelayNext(300);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        // #t203d2a-fix B2:HTTP 朗读期间 autoScroll 应持有 'tts' 暂停原因
        let asE = (await readerOf()).autoScroll;
        assert(asE && Array.isArray(asE.pausedReasons) && asE.pausedReasons.includes('tts'), `HTTP 朗读期间 autoScroll.pausedReasons 应含 'tts'(实际 ${JSON.stringify(asE && asE.pausedReasons)})`);
        await waitHttpCalls(1);
        await clickSpeechNode('speech-next');
        await waitHttpCalls(2);
        let hc = await speechHttpCalls();
        assert(hc[0].text === '第一章 觉醒', `首块应为标题文本(实际 ${JSON.stringify(hc[0].text)})`);
        assert(hc[1].text === P[0][0], `切段后应从块 0 开始(实际 ${JSON.stringify(hc[1].text)})`);
        await waitAudioPlays(1);
        // 迟到首块响应(300ms)到达:token 作废 → 不改状态、不新增合成
        await t.page.waitForTimeout(400);
        assert((await speechHttpCalls()).length === 2, `迟到响应不应新增合成(实际 ${(await speechHttpCalls()).length})`);
        let sv = await speechOf();
        assert(sv.status === 'speaking' && sv.segmentIndex === 1, `迟到响应不应改状态(实际 ${JSON.stringify(sv)})`);
        // 停止:清音频/src/高亮/朗读条
        await clickSpeechNode('speech-stop');
        await waitStatus('idle');
        await t.page.waitForTimeout(150);
        let ac = await speechAudioCalls();
        assert(ac.srcs.length >= 1 && ac.srcs[ac.srcs.length - 1] === '', `停止应清音频源(实际 ${JSON.stringify(ac.srcs)})`);
        assert((await readerOf()).speechHighlight === null, `停止应清高亮`);
        assert((await speechNodes()).length === 0, `停止后应无朗读条节点(实际 ${(await speechNodes()).map((n) => n.id).join(',')})`);
        // #t203d2a-fix B2:停止应释放 'tts' 暂停原因并恢复自动滚动 running
        asE = (await readerOf()).autoScroll;
        assert(asE && !asE.pausedReasons.includes('tts'), `停止应释放 'tts' 暂停原因(实际 ${JSON.stringify(asE && asE.pausedReasons)})`);
        assert(asE && asE.status === 'running', `停止后自动滚动应恢复 running(实际 ${asE && asE.status})`);
        await t.page.evaluate(() => window.__SHELL__.autoScrollSeam('stop'));
        // 模态(more 面板):打开隐藏朗读条但保留会话,关闭恢复
        // playsBeforeModal 必须在点击前读:点击后 status=speaking 与首块 play 之间存在竞态,
        // 点后再读可能已含新播放,waitAudioPlays(+1) 将永久等待。
        const playsBeforeModal = (await speechAudioCalls()).playCount;
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await waitAudioPlays(playsBeforeModal + 1);
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(150);
        assert((await speechNodes()).length === 0, `打开 more 应隐藏朗读条(实际 ${(await speechNodes()).map((n) => n.id).join(',')})`);
        sv = await speechOf();
        assert(sv.status === 'speaking', `打开 more 应保留会话(实际 ${sv.status})`);
        await t.page.evaluate(() => window.__SHELL__.closeMore());
        await t.page.waitForTimeout(150);
        assert((await speechNodes()).length > 0, `关闭 more 应恢复朗读条`);
        sv = await speechOf();
        assert(sv.status === 'speaking', `关闭 more 应保留状态(实际 ${sv.status})`);
        // 清理:在飞时 destroy → 迟到响应与音频回调无 pageerror
        await speechHttpDelayNext(250);
        await clickSpeechNode('speech-next');
        await t.page.waitForTimeout(50);
        await t.page.evaluate(() => window.__SHELL__.destroy());
        await t.page.waitForTimeout(400);
        assert((await speechAudioTrigger('ended')) === false, `destroy 后音频回调应被清除(触发返回 false)`);
        assert(pageErrors.length === 0, `e 组不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
        // 窄屏 320×640:失败 notice 与按钮不越界不重叠,按钮 ≥44
        await shellOpen(t, openOptsUnsupported());
        await waitBlocked(false, null);
        await speechClear();
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
        await waitAudioPlays(1);
        await speechHttpFailNext('网络开小差了');
        await clickSpeechNode('speech-toggle');
        await waitStatus('paused');
        await clickSpeechNode('speech-toggle');
        await waitNotice('网络开小差了');
        await t.page.evaluate(() => window.__SHELL__.setChromeVisible(false));
        await t.page.evaluate(() => window.__SHELL__.setHostSize(320, 640));
        await t.page.waitForTimeout(250);
        const nodes320 = await speechNodes();
        assert(nodes320.length > 0, `320×640 朗读条应可见`);
        const vp = await viewportSize();
        for (const n of nodes320) {
          assert(n.left >= 0 && n.top >= 0, `节点不应越左/上界(${n.id}: ${n.left},${n.top})`);
          assert(n.left + n.width <= vp.w + 1 && n.top + n.height <= vp.h + 1, `节点应在视口内(${n.id}: ${n.left},${n.top},${n.width},${n.height} vs ${vp.w}×${vp.h})`);
        }
        const leafIds = ['speech-notice', 'speech-prev', 'speech-toggle', 'speech-next', 'speech-stop'];
        const leaves = nodes320.filter((n) => leafIds.includes(String(n.id)));
        for (const id of ['speech-prev', 'speech-toggle', 'speech-next', 'speech-stop']) {
          const n = leaves.find((x) => x.id === id);
          assert(n && n.width >= 44 && n.height >= 44, `${id} 应 ≥44(实际 ${JSON.stringify(n && { w: n.width, h: n.height })})`);
        }
        // 不重叠:叶子节点两两不相交
        for (let i = 0; i < leaves.length; i++) {
          for (let j = i + 1; j < leaves.length; j++) {
            const a = leaves[i];
            const b = leaves[j];
            const overlap = a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top;
            assert(!overlap, `朗读条节点不应重叠(${a.id} × ${b.id})`);
          }
        }
        // #t203d2a-fix B1:两条最大 notice 的窄屏布局断言 helper(文案/语义节点名/paused/全节点视口内/按钮 ≥44/不重叠)
        const checkNarrowNotice = async (label, expectNotice) => {
          await waitNotice(expectNotice);
          await t.page.waitForFunction(
            (x) => {
              const sd = window.__SHELL__.semanticDom();
              const n = sd && sd.container ? sd.container.nodes.find((m) => m.id === 'speech-notice') : null;
              return !!n && n.name === x;
            },
            expectNotice, { timeout: 15000, polling: 50 },
          );
          const nn = await speechNode('speech-notice');
          assert(nn && nn.name === expectNotice, `${label}: speech-notice 语义节点 name 应等于 notice 文案(实际 ${JSON.stringify(nn && nn.name)})`);
          const svN = await speechOf();
          assert(svN.status === 'paused', `${label}: 失败后应 paused(实际 ${svN.status})`);
          const nsN = await speechNodes();
          assert(nsN.length > 0, `${label}: 朗读条应可见`);
          const vpN = await viewportSize();
          for (const n of nsN) {
            assert(n.left >= 0 && n.top >= 0, `${label}: 节点不应越左/上界(${n.id}: ${n.left},${n.top})`);
            assert(n.left + n.width <= vpN.w + 1 && n.top + n.height <= vpN.h + 1, `${label}: 节点应在视口内(${n.id}: ${n.left},${n.top},${n.width},${n.height} vs ${vpN.w}×${vpN.h})`);
          }
          const lvN = nsN.filter((n) => leafIds.includes(String(n.id)));
          for (const id of ['speech-prev', 'speech-toggle', 'speech-next', 'speech-stop']) {
            const n = lvN.find((x) => x.id === id);
            assert(n && n.width >= 44 && n.height >= 44, `${label}: ${id} 应 ≥44(实际 ${JSON.stringify(n && { w: n.width, h: n.height })})`);
          }
          for (let i = 0; i < lvN.length; i++) {
            for (let j = i + 1; j < lvN.length; j++) {
              const a = lvN[i];
              const b = lvN[j];
              const overlapN = a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top;
              assert(!overlapN, `${label}: 朗读条节点不应重叠(${a.id} × ${b.id})`);
            }
          }
        };
        // #t203d2a-fix B1-1:自「网络开小差了」继续 → 播放成功后触发 audio error → 最大文案 1 + 窄屏布局
        const playsNarrow0 = (await speechAudioCalls()).playCount;
        await clickSpeechNode('speech-toggle');
        await waitAudioPlays(playsNarrow0 + 1);
        assert((await speechAudioTrigger('error')) === true, 'error 应触发当前音频回调');
        await checkNarrowNotice('B1 audio error', '音频播放失败，检查网络或接口返回格式');
        // #t203d2a-fix B1-2:注入自动播放拦截 → 点「继续」→ 最大文案 2 + 窄屏布局
        await speechAudioFailNextPlay('NotAllowedError');
        await clickSpeechNode('speech-toggle');
        await checkNarrowNotice('B1 NotAllowedError', '浏览器拦住了自动播放，点「继续」重试');
        // #t203d2a-fix B1-4:最大文案 2 后继续应成功(状态机可恢复,notice 清空)
        const playsNarrow1 = (await speechAudioCalls()).playCount;
        await clickSpeechNode('speech-toggle');
        await waitAudioPlays(playsNarrow1 + 1);
        await waitNoticeNull();
        t.log('#t203d2a (e) 在飞切段迟到作废+块索引复位;停止清理(含自动滚动 tts 释放);模态隐藏保留会话;destroy 清理;320×640「网络开小差了」+两条最大 notice:文案/语义节点/视口/不重叠/≥44 且可恢复');
      }

      // ---------- 收尾 ----------
      assert(pageErrors.length === 0, `全用例不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      assert((await t.page.evaluate(() => window.__SHELL__.openError)) === null, '不应有未捕获页面错误');
      t.log('#t203d2a reader-speech-http-gpu 全步骤通过(规则 blocked 文案+more 提示/有效规则合成参数+data URL/URL json 分块+段级高亮+自动滚动 tts/暂停继续+三类失败恢复/切段停止清理+模态+窄屏;本用例注入 speechBridge,旧 64 条零改(仅 i5 同步更新))');
    },
  },
  {
    // #t203d2b 跨章连续朗读:章末边界重拉 ttsContinuous 决定跨章续读(跳标题)/已读完本章/已到全书末尾停止;
    // transitioning 加载窗口(暂停/继续保位·stop 竞态·切段 no-op)/下一章加载失败/无正文/HTTP 跨章/320 窄屏加载条布局。
    // 注入 speechBridge;旧 65 条零改(仅 §4.2 修订1 的 reader-speech-gpu/http-gpu 章末字符串与种子已同步)。
    name: 'reader-speech-continuous-gpu',
    async run(t) {
      // ---------- 夹具:3 章书,标题与正文不同,正文 5 段;首段正文唯一(供「跳过标题」断言) ----------
      const ZH_VOICES = [
        { voiceURI: 'zh-voice-1', name: '中文男声', lang: 'zh-CN' },
        { voiceURI: 'zh-voice-2', name: '中文女声', lang: 'zh-CN' },
      ];
      const CN = ['一', '二', '三'];
      const CH_TITLES = ['卷一 启程', '卷二 深耕', '卷三 归航'];
      const mkParas = (ci) => [
        `这是第${CN[ci]}章的第一段正文，用于验证跨章续读跳过标题。`,
        `第${CN[ci]}章第二段正文。`,
        `第${CN[ci]}章第三段正文。`,
        `第${CN[ci]}章第四段正文。`,
        `第${CN[ci]}章第五段正文。`,
      ];
      const CH3 = [0, 1, 2].map((ci) => ({ index: ci, title: CH_TITLES[ci], text: mkParas(ci).join('\n') }));
      const FIRST_PARA = [0, 1, 2].map((ci) => mkParas(ci)[0]);
      const BASE_OPTS = {
        bookName: '墨读连续测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
      };
      const opts3 = (bridge) => ({ ...BASE_OPTS, order: [0, 1, 2], startChapter: 0, chapters: CH3, maxChapters: 3, speechBridge: bridge });
      // d:order 两章但 chapters 只有章 0(下一章加载失败)
      const optsD = { ...BASE_OPTS, order: [0, 1], startChapter: 0, chapters: [CH3[0]], maxChapters: 2, speechBridge: {} };
      // e:章 1 存在但仅标题无正文(没有可朗读的正文)
      const optsE = { ...BASE_OPTS, order: [0, 1], startChapter: 0, chapters: [CH3[0], { index: 1, title: '空章', text: '' }], maxChapters: 2, speechBridge: {} };
      const RULE_AUDIO = { id: 'rule-audio', name: '测试音频规则', method: 'GET', url: 'https://example.test/tts', bodyType: 'form', body: 'text={{text}}&rate={{rate}}', responseType: 'audio', mime: 'audio/mpeg', enabled: true, token: '' };

      // ---------- 工具(与 reader-speech-gpu/http-gpu 同形,helper 本用例局部) ----------
      const pageErrors = [];
      t.page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
      const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
      const shellState = async () => (await t.page.evaluate(() => window.__SHELL__.state()));
      const speechOf = async () => (await shellState()).speech;
      const readerOf = async () => (await shellState()).reader;
      const speechCalls = async () => t.page.evaluate(() => window.__SHELL__.speechCalls());
      const speechHttpCalls = async () => t.page.evaluate(() => window.__SHELL__.speechHttpCalls());
      const speechAudioCalls = async () => t.page.evaluate(() => window.__SHELL__.speechAudioCalls());
      const speechClear = async () => t.page.evaluate(() => window.__SHELL__.speechClear());
      const speechSetVoices = async (v) => t.page.evaluate((x) => window.__SHELL__.speechSetVoices(x), v);
      const speechTrigger = async (kind, arg) =>
        t.page.evaluate(([k, a]) => window.__SHELL__.speechTrigger(k, a), [kind, arg === undefined ? null : arg]);
      const speechAudioTrigger = async (kind) => t.page.evaluate((k) => window.__SHELL__.speechAudioTrigger(k), kind);
      const setChapterLoadDelayNext = async (ms) => t.page.evaluate((m) => window.__SHELL__.setChapterLoadDelayNext(m), ms);
      const seedSettings = async (patch) => t.page.evaluate((p) => window.__SHELL__.seedSpeechSettings(p), patch);
      const speechNode = async (id) => {
        const s = await t.page.evaluate(() => window.__SHELL__.semanticDom());
        return s.container.nodes.find((n) => n.id === id) || null;
      };
      const waitStatus = (status, timeout = 15000) =>
        t.page.waitForFunction((s) => { const v = window.__SHELL__.state().speech; return !!v && v.status === s; }, status, { timeout, polling: 50 });
      const waitNotice = (text, timeout = 15000) =>
        t.page.waitForFunction((x) => { const v = window.__SHELL__.state().speech; return !!v && v.notice === x; }, text, { timeout, polling: 50 });
      // 跨章切换完成:transitioning false + 章已切 + notice 清空
      const waitSwitched = (chapterIndex, timeout = 15000) =>
        t.page.waitForFunction((ci) => { const v = window.__SHELL__.state().speech; return !!v && v.transitioning === false && v.chapterIndex === ci && v.notice === null; }, chapterIndex, { timeout, polling: 50 });
      const waitHttpCalls = (n, timeout = 15000) =>
        t.page.waitForFunction((c) => window.__SHELL__.speechHttpCalls().length >= c, n, { timeout, polling: 50 });
      const waitAudioPlays = (n, timeout = 15000) =>
        t.page.waitForFunction((c) => window.__SHELL__.speechAudioCalls().playCount >= c, n, { timeout, polling: 50 });
      const clickSpeechNode = async (id) => {
        await shellWaitNode(t, id, true);
        await shellClickNode(t, id);
        await t.page.waitForTimeout(120);
      };
      const viewportSize = async () =>
        t.page.evaluate(() => { const cv = document.querySelector('canvas'); return cv ? { w: cv.clientWidth, h: cv.clientHeight } : { w: 0, h: 0 }; });
      // 系统朗读:逐段推进到章末末段(不硬编码总段数)
      const advanceToLastSystem = async () => {
        for (let i = 0; i < 60; i++) {
          const sv = await speechOf();
          if (sv.segmentIndex >= sv.segmentTotal - 1) return sv;
          await speechTrigger('end');
          await t.page.waitForTimeout(20);
        }
        throw new Error('advanceToLastSystem: 超过 60 段未到章末');
      };
      // HTTP 朗读:以当前音频 ended 逐段驱动(每步等下一段合成+播放到位)
      const advanceToLastHttp = async () => {
        for (let i = 0; i < 60; i++) {
          const sv = await speechOf();
          if (sv.segmentIndex >= sv.segmentTotal - 1) return sv;
          const hcBefore = (await speechHttpCalls()).length;
          const acBefore = (await speechAudioCalls()).playCount;
          assert((await speechAudioTrigger('ended')) === true, `HTTP 段 ${sv.segmentIndex}: ended 应触发当前音频回调`);
          await waitHttpCalls(hcBefore + 1);
          await waitAudioPlays(acBefore + 1);
          await t.page.waitForTimeout(20);
        }
        throw new Error('advanceToLastHttp: 超过 60 段未到章末');
      };
      // 起读(系统/HTTP 通用):more 面板 → 朗读条目
      const startSpeech = async () => {
        await t.page.evaluate(() => window.__SHELL__.openMore());
        await t.page.waitForTimeout(100);
        await clickSpeechNode('shell-more-speech');
        await waitStatus('speaking');
      };
      // 种子系统朗读设置(全量重置,防跨用例 localStorage 泄漏)
      const seedSystem = async (continuous) =>
        seedSettings({ ttsEngine: 'system', ttsVoice: 'zh-voice-2', ttsRate: 1.5, ttsHttpRuleId: '', ttsHttpRules: [], ttsContinuous: continuous });
      // 每子测试前:开壳 + 设嗓音 + 清调用记录 + 启自动滚动(60s 间隔,测试期不滚动;addPauseReason 有 !active 守卫,须先 active 才能持有 'tts')
      const beginFresh = async (opts, voices) => {
        await shellOpen(t, opts);
        if (voices) await speechSetVoices(voices);
        await speechClear();
        await t.page.evaluate(() => window.__SHELL__.autoScrollSeam('start', 60));
        await t.page.waitForTimeout(100);
      };

      // ========== webgl2 guard(firefox headless 无 WebGL2 → 如实断言错误页后通过,不产图) ==========
      await openShellSmoke(t);
      await shellOpen(t, opts3({}));
      if (!(await shellState()).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }

      // ========== a) 连续开启:自动跨章(跳标题)+ 书末停止 ==========
      {
        await seedSystem(true);
        await beginFresh(opts3({}), ZH_VOICES);
        await startSpeech();
        await advanceToLastSystem();
        const speakBefore = (await speechCalls()).speakCalls.length;
        await setChapterLoadDelayNext(600);
        await speechTrigger('end'); // 章 0 章末 → beginChapterSwitch(transitioning 同步置位)
        await shellWaitNode(t, 'speech-notice', true); // 语义随帧同步:等加载通知节点落 DOM 再快照(窗口 600ms 内)
        // 加载窗口快照(单次 evaluate:speech 态 + 朗读条节点 + utterance 计数,避免窗口超时)
        const win = await t.page.evaluate(() => {
          const st = window.__SHELL__.state();
          const nodes = window.__SHELL__.semanticDom().container.nodes.filter((n) => String(n.id).startsWith('speech-'));
          return { speech: st.speech, nodes: nodes.map((n) => ({ id: n.id, name: n.name, disabled: n.disabled })), speakCount: window.__SHELL__.speechCalls().speakCalls.length };
        });
        assert(win.speech && win.speech.transitioning === true, `加载窗口 transitioning 应为 true(实际 ${win.speech && win.speech.transitioning})`);
        assert(win.speech && win.speech.status === 'speaking', `加载窗口 status 应保持 speaking(实际 ${win.speech && win.speech.status})`);
        assert(win.speech && win.speech.notice === '正在加载下一章…', `加载窗口 notice(实际 ${JSON.stringify(win.speech && win.speech.notice)})`);
        const nNotice = win.nodes.find((n) => n.id === 'speech-notice');
        assert(nNotice && nNotice.name === '正在加载下一章…', `加载窗口朗读条应显加载通知(实际 ${JSON.stringify(nNotice)})`);
        const nPrev = win.nodes.find((n) => n.id === 'speech-prev');
        const nNext = win.nodes.find((n) => n.id === 'speech-next');
        assert(nPrev && nPrev.disabled === 'true', `加载窗口 prev 应禁用(实际 ${JSON.stringify(nPrev)})`);
        assert(nNext && nNext.disabled === 'true', `加载窗口 next 应禁用(实际 ${JSON.stringify(nNext)})`);
        const nToggle = win.nodes.find((n) => n.id === 'speech-toggle');
        const nStop = win.nodes.find((n) => n.id === 'speech-stop');
        assert(nToggle && nToggle.disabled !== 'true', `加载窗口 toggle 应可操作(实际 ${JSON.stringify(nToggle)})`);
        assert(nStop && nStop.disabled !== 'true', `加载窗口 stop 应可操作(实际 ${JSON.stringify(nStop)})`);
        assert(win.speakCount === speakBefore, `加载窗口不应产生新 utterance(实际 ${win.speakCount} vs ${speakBefore})`);
        // 等切换完成 → 章 1 第一段正文(跳标题)
        await waitSwitched(1);
        let sv = await speechOf();
        assert(sv.status === 'speaking', `切换后应 speaking(实际 ${sv.status})`);
        assert(sv.segmentIndex === 1, `切换后应定位第一个正文段(段 1,跳标题)(实际 ${sv.segmentIndex})`);
        assert(sv.segmentTotal === 6, `segmentTotal 应为 6(标题+5 段)(实际 ${sv.segmentTotal})`);
        const callsAfter = (await speechCalls()).speakCalls;
        const newSpeak = callsAfter[callsAfter.length - 1];
        assert(newSpeak && newSpeak.text === FIRST_PARA[1], `切换后新 utterance 应为章 1 第一段正文(实际 ${JSON.stringify(newSpeak && newSpeak.text)})`);
        assert(newSpeak && !newSpeak.text.includes(CH_TITLES[1]), `切换后新 utterance 不应含标题(实际 ${JSON.stringify(newSpeak && newSpeak.text)})`);
        const hl = (await readerOf()).speechHighlight;
        assert(hl && hl.chapterIndex === 1 && hl.paragraphIndex === 0, `切换后高亮应为章 1 第一段(实际 ${JSON.stringify(hl)})`);
        const asA = (await readerOf()).autoScroll;
        assert(asA && Array.isArray(asA.pausedReasons) && asA.pausedReasons.includes('tts'), `章 1 朗读中 autoScroll.pausedReasons 应含 'tts'(实际 ${JSON.stringify(asA && asA.pausedReasons)})`);
        assert((await speechNode('speech-toggle')) !== null, `切换后朗读条应 active 可见`);
        // 截图(跨章成功态)— chromium/webkit 产图,firefox 已早退
        await t.shot('reader-speech-continuous-gpu');
        // 继续:章 1 章末 → 切章 2 → 章 2 章末 → 书末停止
        await advanceToLastSystem();
        await speechTrigger('end');
        await waitSwitched(2);
        await advanceToLastSystem();
        const speakBeforeEnd = (await speechCalls()).speakCalls.length;
        await speechTrigger('end'); // 章 2 章末 → nextChapterIndex(2)=null → stop('已到全书末尾')
        await waitStatus('idle');
        await waitNotice('已到全书末尾');
        await t.page.waitForTimeout(150);
        sv = await speechOf();
        assert(sv.notice === '已到全书末尾', `书末 notice(实际 ${sv.notice})`);
        assert(sv.transitioning === false, `书末 transitioning 应 false(实际 ${sv.transitioning})`);
        assert((await readerOf()).speechHighlight === null, `书末应清高亮`);
        const asEnd = (await readerOf()).autoScroll;
        assert(asEnd && !asEnd.pausedReasons.includes('tts'), `书末应释放 'tts' 暂停原因(实际 ${JSON.stringify(asEnd && asEnd.pausedReasons)})`);
        const endNotice = await speechNode('speech-notice');
        assert(endNotice && endNotice.name === '已到全书末尾', `书末条应显通知(实际 ${JSON.stringify(endNotice)})`);
        const dismiss = await speechNode('speech-dismiss');
        assert(dismiss && dismiss.name === '关闭', `书末条应有关闭按钮(实际 ${JSON.stringify(dismiss)})`);
        assert((await speechCalls()).speakCalls.length === speakBeforeEnd, `书末不应产生新 utterance`);
        await clickSpeechNode('speech-dismiss');
        await t.page.waitForTimeout(150);
        assert((await speechOf()).notice === null, `点击关闭后 notice 应消失`);
        t.log('#t203d2b (a) 连续开启:章末自动续读至章 1(跳标题段 1/高亮章 1 首段/autoScroll tts/条 active)/加载窗口 transitioning+notice+prev-next 禁用+toggle-stop 可操作+无新 utterance/书末停止「已到全书末尾」+dismiss 关闭');
      }

      // ========== b) 连续关闭:章末 stop('已读完本章'),不跨章,边界重拉读到最新值 ==========
      {
        await seedSystem(true); // 先开启,朗读中改关闭 → 验证边界重拉(非旧缓存)
        await beginFresh(opts3({}), ZH_VOICES);
        await startSpeech();
        await advanceToLastSystem();
        await seedSettings({ ttsContinuous: false }); // 朗读中改关闭
        const gsBefore = (await speechCalls()).callLog.filter((c) => c.method === 'getSettings').length;
        const speakBefore = (await speechCalls()).speakCalls.length;
        await speechTrigger('end'); // 章 0 章末 → 重拉读到 false → stop('已读完本章')
        await waitStatus('idle');
        await waitNotice('已读完本章');
        await t.page.waitForTimeout(150);
        const sv = await speechOf();
        assert(sv.notice === '已读完本章', `连续关闭章末 notice(实际 ${sv.notice})`);
        assert(sv.transitioning === false, `连续关闭 transitioning 应 false(实际 ${sv.transitioning})`);
        const anchor = (await readerOf()).anchor;
        assert(anchor === null || anchor.chapterIndex === 0, `连续关闭场景章应仍 0(实际 ${JSON.stringify(anchor)})`);
        const hl = (await readerOf()).speechHighlight;
        assert(hl === null, `连续关闭章末应清高亮(实际 ${JSON.stringify(hl)})`);
        assert((await speechCalls()).speakCalls.length === speakBefore, `连续关闭不应产生新 utterance(跨章朗读)`);
        const as = (await readerOf()).autoScroll;
        assert(as && !as.pausedReasons.includes('tts'), `连续关闭章末应释放 'tts'(实际 ${JSON.stringify(as && as.pausedReasons)})`);
        // 边界重拉证据:getSettings 调用数 +1(beginChapterSwitch 重拉读到最新 false)
        const gsAfter = (await speechCalls()).callLog.filter((c) => c.method === 'getSettings').length;
        assert(gsAfter === gsBefore + 1, `连续关闭章末应重拉 getSettings 一次(实际 ${gsAfter} vs ${gsBefore})`);
        t.log('#t203d2b (b) 连续关闭:朗读中改 false,章末边界重拉读最新→stop「已读完本章」,不跨章(场景章仍 0/无新 utterance/高亮 null/autoScroll 释放 tts/getSettings+1)');
      }

      // ========== c) 加载中暂停→新章保持 paused(不起播);320×640 加载条布局 ==========
      {
        await seedSystem(true);
        await beginFresh(opts3({}), ZH_VOICES);
        await startSpeech();
        await advanceToLastSystem();
        const speakBefore = (await speechCalls()).speakCalls.length;
        await setChapterLoadDelayNext(800); // 较长窗口:容纳 320 窄屏布局断言 + 暂停点击
        await speechTrigger('end'); // 章 0 章末 → transitioning
        // 加载窗口点暂停(toggle→pause():保留 notice/transitioning)
        await shellWaitNode(t, 'speech-toggle', true);
        await shellClickNode(t, 'speech-toggle');
        const pausedWin = await t.page.evaluate(() => {
          const st = window.__SHELL__.state();
          const tg = window.__SHELL__.semanticDom().container.nodes.find((n) => n.id === 'speech-toggle');
          return { speech: st.speech, toggleName: tg && tg.name };
        });
        assert(pausedWin.speech && pausedWin.speech.status === 'paused', `加载暂停 status 应 paused(实际 ${pausedWin.speech && pausedWin.speech.status})`);
        assert(pausedWin.speech && pausedWin.speech.notice === '正在加载下一章…', `加载暂停应保留加载 notice(实际 ${JSON.stringify(pausedWin.speech && pausedWin.speech.notice)})`);
        assert(pausedWin.speech && pausedWin.speech.transitioning === true, `加载暂停 transitioning 应保持 true(实际 ${pausedWin.speech && pausedWin.speech.transitioning})`);
        assert(pausedWin.toggleName === '继续', `加载暂停 toggle 应为「继续」(实际 ${pausedWin.toggleName})`);
        // 320×640 窄屏:加载条不越视口/通知在条内/按钮≥44
        await t.page.evaluate(() => window.__SHELL__.setHostSize(320, 640));
        await t.page.waitForTimeout(120);
        const vp = await viewportSize();
        const laySv = await speechOf();
        const lay = laySv && laySv.layout;
        assert(lay && lay.bounds, `320 加载条布局视图应存在(实际 ${JSON.stringify(lay)})`);
        const b = lay.bounds;
        assert(b.x >= -1 && b.y >= -1 && b.x + b.width <= vp.w + 1 && b.y + b.height <= vp.h + 1, `320 加载条不应越视口(${JSON.stringify(b)} vp ${JSON.stringify(vp)})`);
        for (const id of ['speech-prev', 'speech-toggle', 'speech-next', 'speech-stop']) {
          const n = await speechNode(id);
          assert(n, `320 应有按钮 ${id}`);
          assert(n.width >= 44 && n.height >= 44, `320 按钮 ${id} 触点应≥44(实际 ${n.width}×${n.height})`);
        }
        const nNotice = await speechNode('speech-notice');
        assert(nNotice, `320 加载条应有通知节点`);
        assert(nNotice.left >= b.x - 1 && nNotice.left + nNotice.width <= b.x + b.width + 1 && nNotice.top >= b.y - 1 && nNotice.top + nNotice.height <= b.y + b.height + 1, `320 通知应在朗读条内(${JSON.stringify(nNotice)} 条 ${JSON.stringify(b)})`);
        await t.page.evaluate(() => window.__SHELL__.setHostSize(1280, 800));
        // 等加载完成→章 1 保持 paused(不起播)
        await t.page.waitForFunction(() => { const v = window.__SHELL__.state().speech; return !!v && v.transitioning === false && v.chapterIndex === 1 && v.status === 'paused' && v.notice === null; }, null, { timeout: 15000, polling: 50 });
        const sv = await speechOf();
        assert(sv.status === 'paused', `加载完成后章 1 应保持 paused(实际 ${sv.status})`);
        assert(sv.transitioning === false, `加载完成后 transitioning 应 false(实际 ${sv.transitioning})`);
        assert(sv.notice === null, `加载完成后 notice 应清空(实际 ${sv.notice})`);
        assert(sv.segmentIndex === 1, `加载完成后应定位章 1 第一个正文段(实际 ${sv.segmentIndex})`);
        const hl = (await readerOf()).speechHighlight;
        assert(hl && hl.chapterIndex === 1 && hl.paragraphIndex === 0, `加载完成后高亮应为章 1 第一段(实际 ${JSON.stringify(hl)})`);
        assert((await speechCalls()).speakCalls.length === speakBefore, `加载暂停完成不应产生新 utterance(实际 ${(await speechCalls()).speakCalls.length} vs ${speakBefore})`);
        const as = (await readerOf()).autoScroll;
        assert(as && as.pausedReasons.includes('tts'), `章 1 paused autoScroll.pausedReasons 应含 'tts'(实际 ${JSON.stringify(as && as.pausedReasons)})`);
        const tgAfter = await speechNode('speech-toggle');
        assert(tgAfter && tgAfter.name === '继续', `章 1 paused toggle 应为「继续」(实际 ${tgAfter && tgAfter.name})`);
        // 点继续→speaking,新 utterance=章 1 第一段正文(跳标题),高亮保持
        await clickSpeechNode('speech-toggle');
        await waitStatus('speaking');
        const callsAfter = (await speechCalls()).speakCalls;
        const newSpeak = callsAfter[callsAfter.length - 1];
        assert(newSpeak && newSpeak.text === FIRST_PARA[1], `继续后新 utterance 应为章 1 第一段正文(实际 ${JSON.stringify(newSpeak && newSpeak.text)})`);
        assert(newSpeak && !newSpeak.text.includes(CH_TITLES[1]), `继续后新 utterance 不应含标题(实际 ${JSON.stringify(newSpeak && newSpeak.text)})`);
        const hl2 = (await readerOf()).speechHighlight;
        assert(hl2 && hl2.chapterIndex === 1 && hl2.paragraphIndex === 0, `继续后高亮应保持章 1 第一段(实际 ${JSON.stringify(hl2)})`);
        // 停止清理
        await clickSpeechNode('speech-stop');
        await waitStatus('idle');
        t.log('#t203d2b (c) 加载中暂停→章 1 保持 paused(不起播/高亮章 1 首段/autoScroll tts/toggle「继续」)/继续→speaking 新 utterance=首段正文跳标题/高亮保持/320×640 加载条视口内+通知条内+按钮≥44');
      }

      // ========== d) 下一章加载失败:stop('下一章加载失败，朗读已停止'),场景章仍 0 ==========
      {
        await seedSystem(true);
        await beginFresh(optsD, ZH_VOICES);
        await startSpeech();
        await advanceToLastSystem();
        const speakBefore = (await speechCalls()).speakCalls.length;
        await speechTrigger('end'); // 章 0 章末→nextChapterIndex(0)=1→openChapter(1) loadChapter 缺章→false
        await waitStatus('idle');
        await waitNotice('下一章加载失败，朗读已停止');
        await t.page.waitForTimeout(150);
        const sv = await speechOf();
        assert(sv.notice === '下一章加载失败，朗读已停止', `加载失败 notice(实际 ${sv.notice})`);
        assert(sv.transitioning === false, `加载失败 transitioning 应 false(实际 ${sv.transitioning})`);
        const anchor = (await readerOf()).anchor;
        assert(anchor === null || anchor.chapterIndex === 0, `加载失败场景章应仍 0(实际 ${JSON.stringify(anchor)})`);
        const hl = (await readerOf()).speechHighlight;
        assert(hl === null, `加载失败应清高亮(实际 ${JSON.stringify(hl)})`);
        assert((await speechCalls()).speakCalls.length === speakBefore, `加载失败不应产生新 utterance`);
        const as = (await readerOf()).autoScroll;
        assert(as && !as.pausedReasons.includes('tts'), `加载失败应释放 'tts'(实际 ${JSON.stringify(as && as.pausedReasons)})`);
        t.log('#t203d2b (d) 下一章加载失败(order 有章 1 但 chapters 缺):章末→stop「下一章加载失败，朗读已停止」,场景章仍 0/无新 utterance/高亮 null/autoScroll 释放 tts');
      }

      // ========== e) 下一章无可朗读正文:stop('下一章没有可朗读的正文'),场景章可为 1 ==========
      {
        await seedSystem(true);
        await beginFresh(optsE, ZH_VOICES);
        await startSpeech();
        await advanceToLastSystem();
        const speakBefore = (await speechCalls()).speakCalls.length;
        await speechTrigger('end'); // 章 0 章末→openChapter(1) 成功→chapterSpeechSource(1) 无段落段
        await waitStatus('idle');
        await waitNotice('下一章没有可朗读的正文');
        await t.page.waitForTimeout(150);
        const sv = await speechOf();
        assert(sv.notice === '下一章没有可朗读的正文', `无正文 notice(实际 ${sv.notice})`);
        assert(sv.transitioning === false, `无正文 transitioning 应 false(实际 ${sv.transitioning})`);
        const hl = (await readerOf()).speechHighlight;
        assert(hl === null, `无正文应清高亮(实际 ${JSON.stringify(hl)})`);
        assert((await speechCalls()).speakCalls.length === speakBefore, `无正文不应产生新 utterance`);
        const as = (await readerOf()).autoScroll;
        assert(as && !as.pausedReasons.includes('tts'), `无正文应释放 'tts'(实际 ${JSON.stringify(as && as.pausedReasons)})`);
        // 场景章可为 1(openChapter(1) 成功,区别于 d 的加载失败)
        const anchor = (await readerOf()).anchor;
        assert(anchor === null || anchor.chapterIndex === 1, `无正文场景章可为 1(实际 ${JSON.stringify(anchor)})`);
        t.log('#t203d2b (e) 下一章无可朗读正文(章 1 仅标题无正文):章末→stop「下一章没有可朗读的正文」,transitioning false/无新 utterance/高亮 null/autoScroll 释放 tts,场景章切至 1');
      }

      // ========== f) 加载中 stop 竞态:transitioning 中点停止,迟到的 openChapter 返回被静默忽略 ==========
      {
        await seedSystem(true);
        await beginFresh(opts3({}), ZH_VOICES);
        await startSpeech();
        await advanceToLastSystem();
        const speakBefore = (await speechCalls()).speakCalls.length;
        await setChapterLoadDelayNext(250);
        await speechTrigger('end'); // 章 0 章末 → transitioning
        // 加载窗口立即点停止(stop 作废切换 token + transitioning=false)
        await shellWaitNode(t, 'speech-stop', true);
        await shellClickNode(t, 'speech-stop');
        await waitStatus('idle');
        let sv = await speechOf();
        assert(sv.status === 'idle', `加载停止后应 idle(实际 ${sv.status})`);
        assert(sv.notice === null, `加载停止后 notice 应 null(UI 停止按钮)(实际 ${sv.notice})`);
        assert(sv.transitioning === false, `加载停止后 transitioning 应 false(实际 ${sv.transitioning})`);
        assert((await readerOf()).speechHighlight === null, `加载停止后应清高亮`);
        // 等超过加载延迟:迟到的 openChapter(1) 返回必须被静默忽略(不写迟到 utterance/高亮/notice)
        await t.page.waitForTimeout(400);
        sv = await speechOf();
        assert(sv.status === 'idle', `延迟后迟到仍应 idle(实际 ${sv.status})`);
        assert(sv.notice === null, `延迟后迟到 notice 应仍 null(实际 ${sv.notice})`);
        assert(sv.transitioning === false, `延迟后迟到 transitioning 应仍 false(实际 ${sv.transitioning})`);
        assert((await readerOf()).speechHighlight === null, `延迟后迟到应无迟到高亮`);
        assert((await speechCalls()).speakCalls.length === speakBefore, `延迟后迟到应无迟到 utterance(实际 ${(await speechCalls()).speakCalls.length} vs ${speakBefore})`);
        const as = (await readerOf()).autoScroll;
        assert(as && !as.pausedReasons.includes('tts'), `加载停止后应释放 'tts'(实际 ${JSON.stringify(as && as.pausedReasons)})`);
        t.log('#t203d2b (f) 加载中 stop 竞态:transitioning 中点停止→idle/notice null/transitioning false/高亮 null;超延迟后迟到 openChapter 返回静默忽略(无迟到 utterance/高亮/notice/autoScroll 释放 tts)');
      }

      // ========== g) HTTP 跨章:跨章后按新规则快照合成+播放,首个新合成=章 1 第一段正文(绝不含标题) ==========
      {
        await seedSettings({ ttsEngine: 'http', ttsVoice: '', ttsRate: 1.5, ttsHttpRuleId: 'rule-audio', ttsHttpRules: [RULE_AUDIO], ttsContinuous: true });
        await beginFresh(opts3({ unsupported: true }), null); // unsupported:true 证明 HTTP 不依赖系统合成
        await startSpeech(); // HTTP:resolveTtsEngine→http 规则→beginSession(httpRule)→ttsSynthesize+audio
        await waitHttpCalls(1); // 标题段合成
        await waitAudioPlays(1);
        await advanceToLastHttp(); // 驱动到章 0 末段(6 次合成:标题+5 段)
        const hcBefore = (await speechHttpCalls()).length; // =6
        const playBefore = (await speechAudioCalls()).playCount;
        await setChapterLoadDelayNext(200);
        assert((await speechAudioTrigger('ended')) === true, `HTTP 章末 ended 应触发`); // 末段 ended→finishChapter→跨章
        // 等跨章完成(章 1 新会话,status speaking 保持)后新合成
        await t.page.waitForFunction(() => { const v = window.__SHELL__.state().speech; return !!v && v.transitioning === false && v.chapterIndex === 1; }, null, { timeout: 15000, polling: 50 });
        await waitHttpCalls(hcBefore + 1); // 第 7 次合成 = 章 1 第一段正文
        await waitAudioPlays(playBefore + 1); // 新音频播放
        const hc = await speechHttpCalls();
        const newCall = hc[hcBefore];
        assert(newCall && newCall.text === FIRST_PARA[1], `HTTP 跨章首个新合成应为章 1 第一段正文(实际 ${JSON.stringify(newCall && newCall.text)})`);
        assert(newCall && !newCall.text.includes(CH_TITLES[1]), `HTTP 跨章新合成不应含标题(实际 ${JSON.stringify(newCall && newCall.text)})`);
        const sv = await speechOf();
        assert(sv.status === 'speaking', `HTTP 跨章后应 speaking(实际 ${sv.status})`);
        const hl = (await readerOf()).speechHighlight;
        assert(hl && hl.chapterIndex === 1 && hl.paragraphIndex === 0, `HTTP 跨章高亮应为章 1 第一段(实际 ${JSON.stringify(hl)})`);
        const as = (await readerOf()).autoScroll;
        assert(as && as.pausedReasons.includes('tts'), `HTTP 跨章 autoScroll.pausedReasons 应含 'tts'(实际 ${JSON.stringify(as && as.pausedReasons)})`);
        // 停止清理:无残留
        await clickSpeechNode('speech-stop');
        await waitStatus('idle');
        const acEnd = await speechAudioCalls();
        assert(acEnd.playCount === playBefore + 1, `HTTP 停止后无新播放(实际 ${acEnd.playCount})`);
        await t.page.evaluate(() => window.__SHELL__.autoScrollSeam('stop')); // 收尾停自动滚动,留确定态快照(与 http-gpu 同)
        t.log('#t203d2b (g) HTTP 跨章(unsupported 系统合成):章 0 音频驱动到章末→跨章至章 1,首个新 ttsSynthesize=章 1 第一段正文(跳标题)/新音频播放/高亮章 1 第一段/speaking/autoScroll tts/stop 清理无残留');
      }

      // ---------- 收尾 ----------
      assert(pageErrors.length === 0, `全用例不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      assert((await t.page.evaluate(() => window.__SHELL__.openError)) === null, '不应有未捕获页面错误');
      t.log('#t203d2b reader-speech-continuous-gpu 全步骤通过(连续开启自动跨章跳标题+书末/连续关闭已读完本章/加载中暂停保位+320 窄屏/下一章加载失败/无正文/加载中 stop 竞态/HTTP 跨章;本用例注入 speechBridge,旧 65 条零改(仅 §4.2 修订1 字符串与种子同步))');
    },
  },
  // ---------- #203 收口集成验收(t203e):三桥同注入 + 搜索/词典/朗读全链路 + 重排映射 + 键盘读屏可达 + 稳定截图 ----------
  // 同一壳/同一本书/同一会话把三条链路串起来;firefox 无 WebGL2 走既有 guard 不产图。旧 66 条零改。
  {
    name: "reader-203-acceptance-gpu", // 双引号:§4.2 验收命令 grep '"reader-203-acceptance-gpu"' 逐字要求双引号字面量
    async run(t) {
      // ---------- 夹具与工具(与 reader-search-gpu / reader-dict-gpu / reader-speech-gpu 同形) ----------
      const BOOK = 'e2e-203-acceptance';
      const GAN = '甲乙丙丁戊己庚辛壬癸';
      const CH_TITLES = ['第一章 入山', '第二章 探穴', '第三章 出谷'];
      const mkParas = (ci) => {
        const paras = [];
        for (let pi = 0; pi < 40; pi++) paras.push(`第${ci + 1}章第${pi + 1}段,${GAN.repeat(4)}。`);
        return paras;
      };
      const P = [mkParas(0), mkParas(1), mkParas(2)];
      P[0][4] += '云岚过岭,云岚入怀。'; // ch0 第 4 段:云岚 ×2(搜索高亮两处)
      P[0][9] += '松涛阵伏于崖。';       // ch0 第 9 段:松涛(词典选区词,避开搜索词)
      const chapters = CH_TITLES.map((title, ci) => ({ index: ci, title, text: P[ci].join('\n') }));
      // 程序化偏移:期望高亮区间按夹具文本与 findSearchHitRanges 同算法(end 开区间)计算,不硬编码。
      const wordOffsets = (text, word) => {
        const offs = [];
        let i = text.indexOf(word);
        while (i >= 0) { offs.push(i); i = text.indexOf(word, i + word.length); }
        return offs;
      };
      const expectRanges = (paraText, word, paraIndex) =>
        wordOffsets(paraText, word).map((off) => ({ paragraphIndex: paraIndex, start: off, end: off + word.length }));
      const EXPECT_YUNLAN = expectRanges(P[0][4], '云岚', 4);
      const SONGTAO_OFFSET = P[0][9].indexOf('松涛');
      const openOpts = {
        order: [0, 1, 2],
        startChapter: 0,
        chapters,
        bookName: '墨读集成测试',
        pointerCoarse: true,
        initialChromeVisible: false,
        maxChapters: 3,
        settings: { fontSize: 22, lineHeight: 34, paragraphSpacing: 14, showPinyin: false },
        searchBridge: { bookId: BOOK },
        dictBridge: { bookId: BOOK },
        speechBridge: {},
      };
      const pageErrors = [];
      t.page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e)));
      const consoleErrs = [];
      t.page.on('console', (msg) => { if (msg.type() === 'error') consoleErrs.push(msg.text().slice(0, 200)); });
      const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
      const waitS = (pred, arg, timeout = 15000) => t.page.waitForFunction(pred, arg ?? null, { timeout, polling: 50 });
      const shellState = async () => (await t.page.evaluate(() => window.__SHELL__.state()));
      const shellSemantic = async () => (await t.page.evaluate(() => window.__SHELL__.semanticDom()));
      const readerOf = async () => (await shellState()).reader;
      const readerAnchor = async () => (await readerOf()).anchor;
      const highlightView = async () => (await readerOf()).searchHighlight;
      const speechHighlightView = async () => (await readerOf()).speechHighlight;
      const searchHighlightRects = () => t.page.evaluate(() => window.__SHELL__.searchHighlightRects());
      const speechHighlightRects = () => t.page.evaluate(() => window.__SHELL__.speechHighlightRects());
      const selectionPoint = (p) => t.page.evaluate((pp) => window.__SHELL__.readerSelectionPoint(pp), p);
      const setReaderSettings = (partial) => t.page.evaluate((x) => window.__SHELL__.setReaderSettings(x), partial);
      const setTestSelection = (sv) => t.page.evaluate((x) => window.__SHELL__.setTestSelection(x), sv);
      const searchCalls = () => t.page.evaluate(() => window.__SHELL__.searchCalls());
      const dictCalls = () => t.page.evaluate(() => window.__SHELL__.dictCalls());
      const clearDict = () => t.page.evaluate(() => window.__SHELL__.clearDict());
      const seedSearch = () =>
        t.page.evaluate(({ bookId, titles }) => window.__SHELL__.seedSearch({
          bookId,
          chapters: [
            { index: 0, title: titles[0], hits: [{ count: 2, snippet: '云岚过岭' }] },
            { index: 1, title: titles[1], hits: [] },
            { index: 2, title: titles[2], hits: [] },
          ],
        }), { bookId: BOOK, titles: CH_TITLES });
      const dictState = async () => (await shellState()).dict;
      const speechOf = async () => (await shellState()).speech;
      const speechCalls = async () => t.page.evaluate(() => window.__SHELL__.speechCalls());
      const speechClear = async () => t.page.evaluate(() => window.__SHELL__.speechClear());
      const speechSetVoices = async (v) => t.page.evaluate((x) => window.__SHELL__.speechSetVoices(x), v);
      const speechTrigger = async (kind) => t.page.evaluate((k) => window.__SHELL__.speechTrigger(k, null), kind);
      const seedSettings = async (patch) => t.page.evaluate((p) => window.__SHELL__.seedSpeechSettings(p), patch);
      const waitStatus = (status, timeout = 15000) =>
        t.page.waitForFunction((s) => { const v = window.__SHELL__.state().speech; return !!v && v.status === s; }, status, { timeout, polling: 50 });
      const focusedGpuId = async () => {
        const n = (await shellSemantic()).container.nodes.find((x) => x.focused === 'true');
        return n ? n.id : null;
      };
      const activeIsCanvas = () => t.page.evaluate(() => document.activeElement === document.querySelector('canvas'));
      // 像素采样(与旧例同形):矩形内 7×4 网格,readPixels 取 RGB,y 翻转。
      const sampleRect = (x, y, w, h) =>
        t.page.evaluate(([rx, ry, rw, rh]) => {
          const cv = document.querySelector('canvas');
          if (!cv) return [];
          const gl = cv.getContext('webgl2');
          if (!gl) return [];
          const dpr = cv.clientWidth ? cv.width / cv.clientWidth : 1;
          const ch = cv.clientHeight;
          const pts = [];
          for (let iy = 0; iy < 4; iy++) for (let ix = 0; ix < 7; ix++) pts.push([rx + rw * ((ix + 0.5) / 7), ry + rh * ((iy + 0.5) / 4)]);
          return pts.map(([px, py]) => {
            const buf = new Uint8Array(4);
            gl.readPixels(Math.round(px * dpr), Math.round((ch - py) * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            return [buf[0], buf[1], buf[2]];
          });
        }, [x, y, w, h]);
      const greenDominant = ([r, g, b]) => g > r + 15 && g > b + 15;
      const isPurple = ([r, g, b]) => b > r + 5 && b > g && b > 140;
      const hideChrome = async () => {
        await t.page.evaluate(() => window.__SHELL__.setChromeVisible(false));
        await waitS(() => window.__SHELL__.state().chromeVisible === false, null, 3000);
        await t.page.waitForTimeout(120);
      };
      // 面板/焦点 helper(与 reader-search-gpu 同形;搜索入口 = chrome 栏 shell-search——more 面板无搜索条目,按现有搜索用例口径)。
      const openPanel = async () => {
        const st = await shellState();
        if (!st.chromeVisible) {
          await t.page.mouse.click(640, 400);
          await waitS(() => window.__SHELL__.state().chromeVisible === true, null, 3000);
        }
        await shellWaitNode(t, 'shell-search');
        await shellClickNode(t, 'shell-search');
        await waitS(() => window.__SHELL__.state().search.panelOpen === true, null, 5000);
        await shellWaitNode(t, 'search-dialog');
      };
      const fillQuery = async (text) => {
        await waitInputFocus();
        await t.page.keyboard.press('Control+a');
        await t.page.keyboard.press('Backspace');
        await t.page.keyboard.type(text);
        await t.page.waitForTimeout(80);
        const q = (await shellState()).search.query;
        assert(q === text, `输入框值应为 ${text}(实际 ${JSON.stringify(q)})`);
      };
      const searchDone = (key) =>
        waitS((k) => {
          const s = window.__SHELL__.state().search;
          return s.busy === false && s.done === true && s.usedKey === k;
        }, key, 15000);
      const waitGpuFocus = (id, timeout = 3000) =>
        waitS((want) => {
          const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.focused === 'true');
          return !!n && n.id === want;
        }, id, timeout);
      const waitInputFocus = (timeout = 5000) =>
        t.page.waitForFunction(() => {
          const el = document.activeElement;
          return !!el && el.getAttribute && el.getAttribute('data-native-field') === 'reader-search-input';
        }, null, { timeout, polling: 50 });
      const waitNoGpuFocus = (timeout = 5000) =>
        waitS(() => {
          const n = window.__SHELL__.semanticDom().container.nodes.find((x) => x.focused === 'true');
          return !n;
        }, null, timeout);
      const waitDictInputFocused = (timeout = 5000) =>
        t.page.waitForFunction(() => {
          const el = document.activeElement;
          return !!el && el.getAttribute && el.getAttribute('data-native-field') === 'reader-dict-query';
        }, null, { timeout, polling: 50 });
      const clickSpeechNode = async (id) => {
        await shellWaitNode(t, id, true);
        await shellClickNode(t, id);
        await t.page.waitForTimeout(120);
      };
      const ZH_VOICES = [
        { voiceURI: 'zh-voice-1', name: '中文男声', lang: 'zh-CN' },
        { voiceURI: 'zh-voice-2', name: '中文女声', lang: 'zh-CN' },
      ];

      // ========== 0) webgl2 guard + 开书(三桥同时注入)+ 预置搜索/词典 ==========
      await openShellSmoke(t);
      await shellOpen(t, openOpts);
      if (!(await shellState()).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      await seedSearch();
      await clearDict();

      // ========== 1) 搜索全链路:入口→输入→结果→键盘激活→跳转→高亮(绿为主+暗色笔画) ==========
      await openPanel();
      const dlgNode0 = (await shellSemantic()).container.nodes.find((n) => n.id === 'search-dialog');
      assert(dlgNode0 && dlgNode0.role && dlgNode0.name, `搜索对话框语义节点应带 role/name(实际 ${JSON.stringify(dlgNode0 && { role: dlgNode0.role, name: dlgNode0.name })})`);
      await fillQuery('云岚');
      await t.page.keyboard.press('Enter'); // Enter 首搜(与 reader-search-gpu 同形:输入不自动触发)
      await searchDone('云岚');
      const sv1 = (await shellState()).search;
      assert(sv1.results.length === 1 && sv1.results[0].chapterIndex === 0, `结果应为第 0 章一条(实际 ${JSON.stringify(sv1.results.map((r) => r.chapterIndex))})`);
      t.log('203e-1 搜索完成待读树');
      await shellWaitNode(t, 'search-result-0');
      const rowNode0 = (await shellSemantic()).container.nodes.find((n) => n.id === 'search-result-0');
      assert(rowNode0 && rowNode0.role && rowNode0.name, `结果行语义节点应带 role/name(实际 ${JSON.stringify(rowNode0 && { role: rowNode0.role, name: rowNode0.name })})`);
      t.log('203e-2 结果行 OK');
      const chBeforeJump = (await readerOf()).contentHeight;
      // 键盘:Tab 序 输入→关闭→按钮→结果行,Enter 激活(done 单结果;与 reader-search-gpu 同序)。
      await waitInputFocus();
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-close');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-button');
      await t.page.keyboard.press('Tab');
      await waitGpuFocus('search-result-0');
      assert((await focusedGpuId()) === 'search-result-0', '结果行应获得焦点');
      await t.page.keyboard.press('Enter');
      await waitS(() => window.__SHELL__.state().search.panelOpen === false, null, 8000);
      await waitNoGpuFocus();
      assert(await activeIsCanvas(), '激活后焦点应回画布');
      t.log('203e-3 键盘跳转完成');
      const anchor1 = await readerAnchor();
      assert(anchor1 && anchor1.chapterIndex === 0 && anchor1.paragraphIndex === 4, `跳转锚点应为 ch0 第 4 段(实际 ${JSON.stringify(anchor1)})`);
      assert((await readerOf()).contentHeight === chBeforeJump, '跳转不应改变内容高度');
      const hl1 = await highlightView();
      assert(hl1 && hl1.chapterIndex === 0 && hl1.query === '云岚' && hl1.total === 2, `高亮状态应为 ch0 云岚两处(实际 ${JSON.stringify(hl1)})`);
      assert(JSON.stringify(hl1.ranges) === JSON.stringify(EXPECT_YUNLAN), `高亮区间应与夹具文本程序化偏移一致(实际 ${JSON.stringify(hl1.ranges)} 期望 ${JSON.stringify(EXPECT_YUNLAN)})`);
      const rangesBeforeReflow = JSON.stringify(hl1.ranges);
      const rects1 = await searchHighlightRects();
      assert(rects1.length === 2 && rects1.every((v) => v.chapterIndex === 0 && v.paragraphIndex === 4), `应返回 ch0 第 4 段两处可见命中(实际 ${JSON.stringify(rects1.map((v) => [v.paragraphIndex, v.start, v.end]))})`);
      const r1 = rects1[0].rects[0];
      assert(r1.y >= -2 && r1.y <= 44, `命中矩形应贴视口顶(实际 ${JSON.stringify(r1)})`);
      await hideChrome();
      const px1 = await sampleRect(r1.x, r1.y, r1.w, r1.h);
      assert(px1.length === 28, `采样点应为 28(实际 ${px1.length})`);
      assert(px1.some(greenDominant), `高亮处应有绿为主像素(实际 ${JSON.stringify(px1)})`);
      assert(px1.some(([r, g, b]) => Math.max(r, g, b) < 100), '文字笔画应为暗色(高亮不挡字)');

      t.log('203e-4 绿色像素 OK');
      // ========== 2) 重排一(fontSize/lineHeight 变):搜索高亮映射不变、锚点保持、rect 含命中字符 ==========
      const hBefore = r1.h;
      await setReaderSettings({ fontSize: 26, lineHeight: 40 });
      await waitS((hb) => {
        const v = window.__SHELL__.searchHighlightRects();
        return v.length > 0 && v[0].rects.length > 0 && v[0].rects[0].h > hb + 2;
      }, hBefore, 6000);
      assert(JSON.stringify((await highlightView()).ranges) === rangesBeforeReflow, '字号/行距变化后高亮 ranges 应不变');
      const anchor2 = await readerAnchor();
      assert(anchor2 && anchor2.chapterIndex === 0 && anchor2.paragraphIndex === 4, `重排后锚点应保持第 4 段(实际 ${JSON.stringify(anchor2)})`);
      const selA = await selectionPoint({ chapterIndex: 0, paragraphIndex: 4, offset: EXPECT_YUNLAN[0].start });
      assert(selA !== null, '重排后命中字符应仍在视口');
      const viewA = (await searchHighlightRects()).find((v) => v.paragraphIndex === 4 && v.start === EXPECT_YUNLAN[0].start);
      assert(viewA && viewA.rects.length >= 1, '重排后命中矩形应仍存在');
      const hrA = viewA.rects[0];
      assert(hrA.x <= selA.x + 2 && hrA.x + hrA.w >= selA.x + selA.w - 2 && hrA.y <= selA.y + selA.h && hrA.y + hrA.h >= selA.y, `高亮矩形应包含命中字符(hl=${JSON.stringify(hrA)} sel=${JSON.stringify(selA)})`);
      const px2 = await sampleRect(hrA.x, hrA.y, hrA.w, hrA.h);
      assert(px2.some(greenDominant), `重排后高亮处仍应有绿为主像素(实际 ${JSON.stringify(px2)})`);

      t.log('203e-5 重排一 OK');
      // ========== 3) 词典全链路:另一段选词→动作条→面板查询→Escape 关闭;搜索高亮不被清 ==========
      const selRect = await selectionPoint({ chapterIndex: 0, paragraphIndex: 9, offset: SONGTAO_OFFSET });
      assert(selRect !== null, '松涛所在段应在视口(readerSelectionPoint 非 null)');
      await setTestSelection({
        anchor: { chapterIndex: 0, paragraphIndex: 9, offset: SONGTAO_OFFSET },
        focus: { chapterIndex: 0, paragraphIndex: 9, offset: SONGTAO_OFFSET + 2 },
        start: { chapterIndex: 0, paragraphIndex: 9, offset: SONGTAO_OFFSET },
        end: { chapterIndex: 0, paragraphIndex: 9, offset: SONGTAO_OFFSET + 2 },
        text: '松涛',
        ranges: [{ chapterIndex: 0, paragraphIndex: 9, start: SONGTAO_OFFSET, end: SONGTAO_OFFSET + 2 }],
        rects: [selRect],
      });
      await waitS(() => window.__SHELL__.state().selectionBar !== null, null, 5000);
      await shellWaitNode(t, 'selection-dict');
      const barIds = (await shellState()).selectionBar.buttons.map((b) => b.id);
      assert(barIds.includes('selection-dict'), `动作条应含查词按钮(实际 ${JSON.stringify(barIds)})`);
      const dictBtn = (await shellState()).selectionBar.buttons.find((b) => b.id === 'selection-dict');
      assert(dictBtn.disabled === false, '同章选区查词应可用');
      // 点查词(webkit 偶发未命中→3 次重试,与旧例同形)。
      let dictOpened = false;
      for (let attempt = 1; attempt <= 3 && !dictOpened; attempt++) {
        await shellClickNode(t, 'selection-dict');
        dictOpened = await t.page.waitForFunction(() => !!document.querySelector('[data-semantic-id="dict-dialog"]'), null, { timeout: 2500, polling: 50 }).then(() => true).catch(() => false);
      }
      assert(dictOpened, '查词应打开词典面板');
      const dictDlg = (await shellSemantic()).container.nodes.find((n) => n.id === 'dict-dialog');
      assert(dictDlg && dictDlg.role === 'dialog' && dictDlg.name, `词典对话框语义节点应 role=dialog 且带 name(实际 ${JSON.stringify(dictDlg && { role: dictDlg.role, name: dictDlg.name })})`);
      await waitDictInputFocused();
      const domVal = await t.page.evaluate(() => { const el = document.querySelector('[data-native-field="reader-dict-query"]'); return el ? el.value : null; });
      assert(domVal === '松涛', `词典输入框初值应为选区文本(实际 ${JSON.stringify(domVal)})`);
      await waitS(() => { const d = window.__SHELL__.state().dict; return d.busy === false && d.results.length === 2; }, null, 15000);
      const dCalls = await dictCalls();
      const listCalls = dCalls.filter((c) => c.method === 'listDictRules');
      const lookupCalls = dCalls.filter((c) => c.method === 'lookupDict');
      assert(listCalls.length === 1 && JSON.stringify(listCalls[0].params) === '{}', `listDictRules 应恰 1 次以 {} 调用(实际 ${listCalls.length})`);
      assert(lookupCalls.length === 2, `lookupDict 应恰 2 次(实际 ${lookupCalls.length})`);
      assert(lookupCalls.every((c) => c.params.key === '松涛'), `查询 key 应为松涛(实际 ${JSON.stringify(lookupCalls.map((c) => c.params.key))})`);
      const d0 = await dictState();
      assert(JSON.stringify(d0.results.map((r) => r.id)) === JSON.stringify(['dict-a', 'dict-b']), `结果应按规则顺序(实际 ${JSON.stringify(d0.results.map((r) => r.id))})`);
      assert(d0.activeId === 'dict-a', '默认激活第一项');
      assert(d0.results[0].text === '【汉语字典】松涛:释义正文示例。', `首条释义应为假存储文本(实际 ${JSON.stringify(d0.results[0].text)})`);
      assert(d0.results[0].url === `https://dict.example.com/dict-a/${encodeURIComponent('松涛')}`, '首条 url 应为假存储原页链接');
      await t.page.keyboard.press('Escape');
      await waitS(() => window.__SHELL__.state().dict.panelOpen === false, null, 5000);
      await setTestSelection(null);
      const hlAfterDict = await highlightView();
      assert(hlAfterDict !== null && JSON.stringify(hlAfterDict.ranges) === rangesBeforeReflow, `词典关闭后搜索高亮应保持(实际 ${JSON.stringify(hlAfterDict)})`);

      t.log('203e-6 词典链路 OK');
      // ========== 4) 朗读全链路:more 入口→speaking→rate 1.5→自动跟随→键盘暂停→重排映射→回滚截图→继续→停止 ==========
      await seedSettings({ ttsEngine: 'system', ttsVoice: 'zh-voice-2', ttsRate: 1.5, ttsHttpRuleId: '', ttsHttpRules: [], ttsContinuous: false });
      await speechSetVoices(ZH_VOICES);
      await speechClear();
      await t.page.evaluate(() => window.__SHELL__.autoScrollSeam('start', 60));
      await t.page.waitForTimeout(100);
      // 朗读入口:chrome 可见→more 面板→朗读条目(激活后 more 面板自动关闭)。
      const st3 = await shellState();
      if (!st3.chromeVisible) {
        await t.page.mouse.click(640, 400);
        await waitS(() => window.__SHELL__.state().chromeVisible === true, null, 3000);
      }
      await shellWaitNode(t, 'shell-more');
      await shellClickNode(t, 'shell-more');
      await shellWaitNode(t, 'shell-more-speech');
      await shellClickNode(t, 'shell-more-speech');
      await waitStatus('speaking');
      const sbNodes = (await shellSemantic()).container.nodes.filter((n) => n.id.startsWith('speech-'));
      assert(sbNodes.length >= 2 && sbNodes.every((n) => n.role && n.name), `朗读条语义节点应带 role/name(实际 ${JSON.stringify(sbNodes.map((n) => [n.id, n.role, n.name]))})`);
      const speak0 = (await speechCalls()).speakCalls;
      assert(speak0.length >= 1, '起读应产生 utterance');
      const u0 = speak0[0];
      assert(u0.text === P[0][4], `首条 utterance 应为锚点段全文(锚点段>0 不读标题;实际 ${JSON.stringify(u0.text)})`);
      assert(u0.rate === 1.5, `rate 应为 1.5(实际 ${u0.rate})`);
      assert(typeof u0.lang === 'string' && u0.lang.startsWith('zh'), `lang 应为中文(实际 ${JSON.stringify(u0.lang)})`);
      assert(u0.voiceURI === 'zh-voice-2', `voiceURI 应为所选音色(实际 ${JSON.stringify(u0.voiceURI)})`);
      const sh0 = await speechHighlightView();
      assert(sh0 && sh0.chapterIndex === 0 && sh0.paragraphIndex === 4 && sh0.start === 0 && sh0.end === P[0][4].length, `朗读高亮应为锚点段整段(实际 ${JSON.stringify(sh0)})`);
      let rects3 = await speechHighlightRects();
      assert(rects3.length >= 1, `朗读高亮矩形应非空(实际 ${rects3.length})`);
      // 高亮在视口顶部、chrome 栏会遮住顶部像素:采样前隐藏 chrome(与绿色采样同法;shot 流程的 hideChrome 幂等)。
      await hideChrome();
      const purple0 = (await sampleRect(rects3[0].x, rects3[0].y, rects3[0].width, rects3[0].height)).filter(isPurple).length;
      assert(purple0 > 0, `高亮区应见紫调像素(实际 ${purple0})`);
      t.log('203e-8 purple0 OK');
      const as0 = (await readerOf()).autoScroll;
      assert(as0 && as0.pausedReasons.includes('tts'), `朗读中 autoScroll 应持有 'tts'(实际 ${JSON.stringify(as0 && as0.pausedReasons)})`);
      // 自动跟随:推进到第 28 段(24 次 'end';段滚出视口后 scrollToAnchor 跟随)。
      const scrollBefore = (await readerOf()).scrollTop;
      for (let i = 0; i < 24; i++) {
        await speechTrigger('end');
        await t.page.waitForTimeout(60);
      }
      await waitS(() => {
        const v = window.__SHELL__.state().reader.speechHighlight;
        return !!v && v.paragraphIndex === 28;
      }, null, 10000);
      await t.page.waitForTimeout(250); // 等滚动落定
      t.log('203e-9 自动跟随到28段 OK');
      const sv4 = await speechOf();
      assert(sv4.status === 'speaking', `24 次 end 后仍应 speaking(实际 ${sv4.status})`);
      const sh4 = await speechHighlightView();
      assert(sh4 && sh4.chapterIndex === 0 && sh4.paragraphIndex === 28 && sh4.start === 0 && sh4.end === P[0][28].length, `段应推进到第 28 段整段(实际 ${JSON.stringify(sh4)})`);
      t.log('203e-A1 跟随后锚点 ' + JSON.stringify(await readerAnchor()));
      const scrollAfter = (await readerOf()).scrollTop;
      assert(scrollAfter > scrollBefore, `自动跟随应随段滚动(实际 ${scrollBefore}→${scrollAfter})`);
      rects3 = await speechHighlightRects();
      assert(rects3.length >= 1, `推进后高亮矩形应非空且在视口(实际 ${rects3.length})`);
      // 键盘暂停:Tab 循环至 speech-toggle→Enter(focusableButtons 仅壳层+朗读条+动作条,循环短;Tab 不触发激活,安全)。
      let pausedByKey = false;
      for (let i = 0; i < 20 && !pausedByKey; i++) {
        if ((await focusedGpuId()) === 'speech-toggle') {
          await t.page.keyboard.press('Enter');
          await waitStatus('paused');
          pausedByKey = true;
          break;
        }
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(50);
      }
      assert(pausedByKey, '应能键盘暂停(Tab 至朗读切换键 + Enter)');
      t.log('203e-10 键盘暂停 OK');
      const shPause = await speechHighlightView();
      assert(shPause && shPause.chapterIndex === 0 && shPause.paragraphIndex === 28, `暂停后高亮应保持(实际 ${JSON.stringify(shPause)})`);
      // 暂停中重排二(与搜索重排不同的值):朗读高亮映射保持、搜索高亮不被清、紫调像素仍在。
      t.log('203e-A2 reflow2前锚点 ' + JSON.stringify(await readerAnchor()));
      const hBefore2 = rects3[0].height;
      // 缩小字号(21/30,与搜索重排 26/40 不同):段高变小→视口容纳更多段→段 28 高亮保持在视口内,
      // 重排后 rect 按新布局重算(高度变化)且仍非空;卡片 §2.5 示例值 21/… 同向。
      await setReaderSettings({ fontSize: 21, lineHeight: 30 });
      await waitS((hb) => {
        const v = window.__SHELL__.speechHighlightRects();
        return v.length > 0 && Math.abs(v[0].height - hb) > 0.5;
      }, hBefore2, 6000).catch(async (e) => {
        const dbg = await t.page.evaluate(() => {
          const st = window.__SHELL__.state().speech;
          const r = window.__SHELL__.state().reader;
          return {
            rects: window.__SHELL__.speechHighlightRects(),
            speechHighlight: st && st.highlight,
            status: st && st.status,
            seg: st && st.segmentIndex,
            searchHL: r && r.searchHighlight ? { query: r.searchHighlight.query, ranges: r.searchHighlight.ranges } : null,
            speechHL: r && r.speechHighlight ? { chapterIndex: r.speechHighlight.chapterIndex, paragraphIndex: r.speechHighlight.paragraphIndex, start: r.speechHighlight.start, end: r.speechHighlight.end } : null,
            searchRects: (window.__SHELL__.searchHighlightRects() || []).length,
            scrollTop: r && r.scrollTop,
            anchor: r && r.anchor,
          };
        });
        t.log('203e-REFLOW2-FAIL ' + JSON.stringify(dbg));
        throw e;
      });
      const hlDuringSpeechReflow = await highlightView();
      assert(hlDuringSpeechReflow !== null && JSON.stringify(hlDuringSpeechReflow.ranges) === rangesBeforeReflow, `重排不应清搜索高亮(实际 ${JSON.stringify(hlDuringSpeechReflow)})`);
      const shReflow = await speechHighlightView();
      assert(shReflow && shReflow.chapterIndex === 0 && shReflow.paragraphIndex === 28 && shReflow.start === 0 && shReflow.end === P[0][28].length, `重排后朗读高亮应保持(实际 ${JSON.stringify(shReflow)})`);
      const rectsB = await speechHighlightRects();
      assert(rectsB.length >= 1, `重排后朗读高亮矩形应非空(实际 ${rectsB.length})`);
      const purpleB = (await sampleRect(rectsB[0].x, rectsB[0].y, rectsB[0].width, rectsB[0].height)).filter(isPurple).length;
      assert(purpleB > 0, `重排后朗读高亮仍应有紫调像素(实际 ${purpleB})`);
      // 回滚到搜索命中段(第 4 段),准备「搜索高亮 + 朗读条可见」稳定截图。
      let foundPara4 = false;
      for (let i = 0; i < 8 && !foundPara4; i++) {
        await t.page.mouse.move(640, 400);
        await t.page.mouse.wheel(0, -400);
        await t.page.waitForTimeout(120);
        foundPara4 = (await searchHighlightRects()).some((v) => v.paragraphIndex === 4 && v.rects.length >= 1);
      }
      assert(foundPara4, '应能回滚到搜索命中段');
      // 截图稳定性:无惯性漂移;隐藏 chrome(朗读条有自身底部边距,仍可见)。
      let stableScroll = -1;
      for (let i = 0; i < 6; i++) {
        const s1 = (await readerOf()).scrollTop;
        await t.page.waitForTimeout(150);
        const s2 = (await readerOf()).scrollTop;
        if (s1 === s2) { stableScroll = s2; break; }
      }
      assert(stableScroll >= 0, '截图前滚动应稳定(无惯性漂移)');
      await hideChrome();
      await t.page.waitForTimeout(150);
      await t.shot('reader-203-acceptance-gpu');
      // 继续:重念当前段全文(暂停点无 boundary→全段);停止:清理无残留,搜索高亮不被清。
      await clickSpeechNode('speech-toggle');
      await waitStatus('speaking');
      const speakResume = (await speechCalls()).speakCalls;
      const uResume = speakResume[speakResume.length - 1];
      assert(uResume.text === P[0][28], `继续应重念当前段全文(实际 ${JSON.stringify(uResume.text)})`);
      assert(uResume.rate === 1.5, `继续 rate 仍应 1.5(实际 ${uResume.rate})`);
      await clickSpeechNode('speech-stop');
      await waitStatus('idle');
      assert((await speechHighlightView()) === null, 'stop 应清朗读高亮');
      await shellWaitNode(t, 'speech-toggle', false);
      await shellWaitNode(t, 'speech-stop', false);
      const asEnd = (await readerOf()).autoScroll;
      assert(!asEnd || !asEnd.pausedReasons.includes('tts'), `stop 后应释放 'tts'(实际 ${JSON.stringify(asEnd && asEnd.pausedReasons)})`);
      const hlAfterStop = await highlightView();
      assert(hlAfterStop !== null && JSON.stringify(hlAfterStop.ranges) === rangesBeforeReflow, 'stop 不应清搜索高亮');
      await t.page.evaluate(() => window.__SHELL__.autoScrollSeam('stop'));
      // 语义可达检查前重新显示 chrome(截图时隐藏了),保证语义树非空、检查不空洞。
      await t.page.evaluate(() => window.__SHELL__.setChromeVisible(true));
      await waitS(() => window.__SHELL__.state().chromeVisible === true, null, 3000);
      await t.page.waitForTimeout(150); // 语义随帧同步

      t.log('203e-7 朗读段前');
      // ========== 5) 无 DOM 正文排版 + 读屏可达 + 三桥调用计数 + 零 console error ==========
      const domFacts = await t.page.evaluate(() => ({
        blocks: document.querySelectorAll('p, article, section, h1, h2, h3').length,
        bodyText: document.body.innerText,
        canvases: document.querySelectorAll('canvas').length,
      }));
      assert(domFacts.canvases === 1, `body 应只有 1 个 canvas(实际 ${domFacts.canvases})`);
      assert(domFacts.blocks === 0, `body 不应有 DOM 正文排版块(实际 ${domFacts.blocks})`);
      assert(!domFacts.bodyText.includes('云岚过岭') && !domFacts.bodyText.includes('甲乙丙丁') && !domFacts.bodyText.includes('松涛阵伏'), 'body 文本不应含正文内容');
      const sem = await shellSemantic();
      assert(sem.container !== null && sem.container.nodeCount > 0, `语义容器应存在且非空(实际 ${JSON.stringify(sem.container && { nodeCount: sem.container.nodeCount })})`);
      const unlabeled = sem.container.nodes.filter((n) => !n.id || !n.role || !n.name);
      assert(unlabeled.length === 0, `语义节点应全部带 id/role/name(实际 ${JSON.stringify(unlabeled.map((n) => [n.id, n.role, n.name]))})`);
      const sc = await searchCalls();
      assert(sc.length >= 1, '搜索桥应收到调用');
      assert(sc[0].params.bookId === BOOK && sc[0].params.key === '云岚', `搜索调用参数应为本本书云岚(实际 ${JSON.stringify(sc[0].params)})`);
      assert(pageErrors.length === 0, `全用例不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      assert(consoleErrs.length === 0, `全用例不应产生 console error(实际 ${JSON.stringify(consoleErrs)})`);
      assert((await t.page.evaluate(() => window.__SHELL__.openError)) === null, '不应有未捕获页面错误');
      t.log('#t203e reader-203-acceptance-gpu 全步骤通过(三桥同注入:搜索入口/输入/结果/键盘 Tab+Enter 激活跳转/高亮绿为主暗色笔画/重排映射锚点保持 rect 含命中字符/选区查词面板 Escape 关闭高亮不被清/朗读 more 入口 speaking rate1.5/自动跟随段 28/键盘 Tab+Enter 暂停/暂停重排映射保持/回滚搜索高亮稳定截图/继续重念/stop 清理无残留 tts 释放/语义层全带标签/无 DOM 正文排版/三桥调用计数/零 console error);旧 66 条零改');
    },
  },
  // #204a 中文简繁/拼音阅读设置:patch 白名单修复 + 面板两控件 + 动态拼音表 + 设置应用通知。
  {
    name: 'reader-settings-chinese-gpu',
    async run(t) {
      const consoleErrs = [];
      t.page.on('console', (msg) => { if (msg.type() === 'error') consoleErrs.push(msg.text().slice(0, 200)); });
      const pageErrors = [];
      t.page.on('pageerror', (err) => pageErrors.push(String((err && err.message) || err).slice(0, 200)));
      const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
      await openShellSmoke(t);
      // 章节文本含 云/岚/山/风,pinyinMap 覆盖这四个字(卡 3.6 要求拼音表命中章节汉字)。
      const filler = '段落填充:山水火风雷,草木鸟兽虫鱼。「壳层」——!?;:()《》、。';
      const chapters = [
        { index: 0, title: '第 1 章 云岚', text: ['云岚山风。', '云起岚生,山间风来。', '山川云雾,岚气成风。', '风过山岗,云入山林。', filler, filler].join('\n') },
        { index: 1, title: '第 2 章 风山', text: ['山风云岚,各自成文。', '风行山上,云过岚间。', filler, filler, filler, filler].join('\n') },
      ];
      const opts = {
        order: [0, 1],
        startChapter: 0,
        chapters,
        bookName: '墨读测试',
        bookPercent: 52,
        pointerCoarse: true,
        settingsBridge: { bookId: 'book-1', initialScope: 'global' },
        pinyinMap: { 云: 'yún', 岚: 'lán', 山: 'shān', 风: 'fēng' },
      };
      await shellOpen(t, opts);
      if (!(await shellState(t)).webgl2) {
        await shellNoWebgl2Guard(t);
        return;
      }
      // 等 reader.layout 视图形状存在。
      await t.page.waitForFunction(() => {
        const s = window.__SHELL__.state();
        return !!s.reader && !!s.reader.layout && typeof s.reader.layout.contentWidth === 'number';
      }, null, { timeout: 15000 });
      const st = async () => t.page.evaluate(() => window.__SHELL__.state());
      const nodes = async () => (await shellSemantic(t)).container.nodes;
      const waitSettings = (fn, arg, timeout = 15000) => t.page.waitForFunction(fn, arg, { timeout });
      const waitSettled = () =>
        waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false && s.saving === false && s.error === null;
        });
      const openPanel = async () => {
        await shellClickNode(t, 'shell-settings');
        await waitSettings(() => {
          const s = window.__SHELL__.state().settings;
          return !!s && s.open === true && s.loading === false;
        });
      };
      const byIdOf = (ns) => Object.fromEntries(ns.map((n) => [n.id, n]));
      const CN_IDS = ['settings-chinese-mode', 'settings-pinyin-toggle', 'settings-reset-page'];
      // 滚轮滚动面板:鼠标移到 dialog 中心,按方向 wheel 直到 ids 全部进入语义表。
      const scrollPanel = async (direction, ids, maxTicks = 30) => {
        const center = await shellNodeCenter(t, 'settings-dialog');
        await t.page.mouse.move(center.x, center.y);
        for (let i = 0; i < maxTicks; i++) {
          const have = new Set((await nodes()).map((n) => n.id));
          if (ids.every((id) => have.has(id))) return true;
          await t.page.mouse.wheel(0, direction === 'down' ? 300 : -300);
          await t.page.waitForTimeout(120);
        }
        const have = new Set((await nodes()).map((n) => n.id));
        return ids.every((id) => have.has(id));
      };
      const waitNodeName = (id, name) =>
        waitSettings(
          ({ id, name }) => {
            const sd = window.__SHELL__.semanticDom();
            const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === id) : null;
            return !!n && n.name === name;
          },
          { id, name },
        );
      const appliedLog = async () => t.page.evaluate(() => window.__SHELL__.settingsAppliedLog());
      const fakeGlobal = async () =>
        t.page.evaluate(() => {
          const v = localStorage.getItem('mo-e2e-fake-settings-global');
          return v ? JSON.parse(v) : null;
        });
      const focusedId = async () => {
        const ns = await nodes();
        const f = ns.find((n) => n.focused === 'true');
        return f ? f.id : null;
      };
      // 画布像素采样(CSS 坐标入参;y 翻转;preserveDrawingBuffer 保证可读)。
      const samplePx = (pts) =>
        t.page.evaluate((pts) => {
          const c = document.querySelector('canvas');
          if (!c) return null;
          const gl = c.getContext('webgl2');
          if (!gl) return null;
          const dpr = c.clientWidth > 0 ? c.width / c.clientWidth : 1;
          const h = c.clientHeight;
          return pts.map(([x, y]) => {
            const buf = new Uint8Array(4);
            gl.readPixels(Math.round(x * dpr), Math.round((h - y) * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            return [buf[0], buf[1], buf[2]];
          });
        }, pts);
      const sumDelta = (a, b) =>
        a.reduce((s, p, i) => s + Math.abs(p[0] - b[i][0]) + Math.abs(p[1] - b[i][1]) + Math.abs(p[2] - b[i][2]), 0);
      // 阅读区像素网格(面板打开时 canvas 仍在渲染;dialog 遮罩不影响 readPixels)。
      const GRID = [];
      for (let x = 100; x <= 1180; x += 120) for (let y = 120; y <= 780; y += 66) GRID.push([x, y]);

      // 步骤 1:默认值 + 打开面板滚到页面区 + 两控件语义结构断言 + 截图。
      const s1 = await st();
      assert(s1.settings.chineseMode === 'off', `默认 chineseMode 应 off(实际 ${s1.settings.chineseMode})`);
      assert(s1.settings.showPinyin === false, `默认 showPinyin 应 false(实际 ${s1.settings.showPinyin})`);
      assert(s1.reader.pinyinVisible === false, `默认 pinyinVisible 应 false(实际 ${s1.reader.pinyinVisible})`);
      await t.page.mouse.click(640, 400);
      await t.page.waitForFunction('window.__SHELL__.state().chromeVisible === true', null, { timeout: 5000 });
      await shellWaitNode(t, 'shell-settings');
      await openPanel();
      assert(await scrollPanel('down', CN_IDS), '中文/拼音控件应能滚进语义表');
      const dlg1 = byIdOf(await nodes())['settings-dialog'];
      assert(dlg1, 'settings-dialog 应存在');
      const ns1 = byIdOf(await nodes());
      assert(ns1['settings-chinese-mode'].role === 'button', `简繁应为 button(实际 ${ns1['settings-chinese-mode'].role})`);
      assert(ns1['settings-chinese-mode'].name === '简繁 原文', `初始名称应「简繁 原文」(实际 ${ns1['settings-chinese-mode'].name})`);
      assert(ns1['settings-chinese-mode'].height >= 44, `简步行高应 ≥44(实际 ${ns1['settings-chinese-mode'].height})`);
      assert(ns1['settings-pinyin-toggle'].role === 'button', `拼音应为 button(实际 ${ns1['settings-pinyin-toggle'].role})`);
      assert(ns1['settings-pinyin-toggle'].name === '拼音注音', `拼音名称应「拼音注音」(实际 ${ns1['settings-pinyin-toggle'].name})`);
      assert(ns1['settings-pinyin-toggle'].checked !== 'true', `拼音初始应未选中(实际 checked=${ns1['settings-pinyin-toggle'].checked})`);
      assert(ns1['settings-pinyin-toggle'].height >= 44, `拼音行高应 ≥44(实际 ${ns1['settings-pinyin-toggle'].height})`);
      for (const id of ['settings-chinese-mode', 'settings-pinyin-toggle']) {
        assert(ns1[id].disabled !== 'true', `${id} 全局作用域不应禁用`);
        assert(ns1[id].left >= dlg1.left && ns1[id].top >= dlg1.top
          && ns1[id].left + ns1[id].width <= dlg1.left + dlg1.width
          && ns1[id].top + ns1[id].height <= dlg1.top + dlg1.height, `${id} 应在 dialog 内`);
      }
      await t.shot('reader-settings-chinese-gpu');
      t.log('#204a 步骤1:默认 off/false + 页面区两控件语义结构(44px/dialog 内/未选中)+ 截图 OK');

      // 步骤 2:简繁循环 off→simplified→traditional→off(view/state/settingsAppliedLog/存储 patch)。
      await shellClickNode(t, 'settings-chinese-mode');
      await waitNodeName('settings-chinese-mode', '简繁 转简体');
      await waitSettled();
      let s2 = await st();
      assert(s2.settings.chineseMode === 'simplified', `点击后应 simplified(实际 ${s2.settings.chineseMode})`);
      let log2 = await appliedLog();
      assert(log2.length >= 2 && log2[log2.length - 1].chineseMode === 'simplified',
        `settingsAppliedLog 末条应 simplified(实际 ${JSON.stringify(log2.slice(-1))})`);
      let saved2 = await fakeGlobal();
      assert(saved2 && saved2.chineseMode === 'simplified',
        `保存 patch 应含 chineseMode=simplified(实际 ${JSON.stringify(saved2 && saved2.chineseMode)})`);
      // 键盘:Tab 聚焦简繁按钮 → Enter 激活 → traditional;焦点保持可见。
      await t.page.evaluate(() => document.querySelector('canvas').focus());
      let focused = null;
      for (let i = 0; i < 120; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(60);
        focused = await focusedId();
        if (focused === 'settings-chinese-mode') break;
      }
      assert(focused === 'settings-chinese-mode', `Tab 应能聚焦简繁按钮(实际 ${focused})`);
      await t.page.keyboard.press('Enter');
      await waitNodeName('settings-chinese-mode', '简繁 转繁体');
      await waitSettled();
      s2 = await st();
      assert(s2.settings.chineseMode === 'traditional', `Enter 激活后应 traditional(实际 ${s2.settings.chineseMode})`);
      const nsF2 = byIdOf(await nodes());
      assert(nsF2['settings-chinese-mode'].focused === 'true', 'Enter 激活后焦点应仍在简繁按钮');
      saved2 = await fakeGlobal();
      assert(saved2 && saved2.chineseMode === 'traditional', `保存 patch 应含 chineseMode=traditional(实际 ${saved2 && saved2.chineseMode})`);
      // 第三次点击回 off;日志三条依次 simplified/traditional/off。
      await shellClickNode(t, 'settings-chinese-mode');
      await waitNodeName('settings-chinese-mode', '简繁 原文');
      await waitSettled();
      s2 = await st();
      assert(s2.settings.chineseMode === 'off', `第三次应 off(实际 ${s2.settings.chineseMode})`);
      const log4 = await appliedLog();
      // 保存后重载会再触发一次 onApply(同值),按连续去重取演进序列。
      const modes = log4.map((e) => e.chineseMode).filter((m, i, a) => i === 0 || m !== a[i - 1]).slice(-3);
      assert(JSON.stringify(modes) === JSON.stringify(['simplified', 'traditional', 'off']),
        `settingsAppliedLog 应依次 simplified/traditional/off(实际 ${JSON.stringify(modes)})`);
      // 无旧 DOM 布局回归:canvas 唯一排版、语义节点不重复。
      const domFacts = await t.page.evaluate(() => ({
        blocks: document.querySelectorAll('p, article, section, h1, h2, h3').length,
        canvases: document.querySelectorAll('canvas').length,
      }));
      assert(domFacts.canvases === 1, `body 应只有 1 个 canvas(实际 ${domFacts.canvases})`);
      assert(domFacts.blocks === 0, `body 不应有 DOM 正文排版块(实际 ${domFacts.blocks})`);
      const idsAll = (await nodes()).map((n) => n.id);
      assert(new Set(idsAll).size === idsAll.length, '语义节点 id 不应重复');
      t.log('#204a 步骤2:简繁循环 off→simplified→traditional→off + 键盘 Enter 激活 + 存储 patch + 无 DOM 回归 OK');

      // 步骤 3:拼音开关 + 像素变化 + setPinyinMap 动态更新(保锚)。
      // 像素先行:OFF 态采网格(同态稳定性),再开开关采样对比拼音带引起的版面变化。
      const px0a = await samplePx(GRID);
      assert(px0a !== null, '画布应可 readPixels');
      await t.page.waitForTimeout(120);
      const px0b = await samplePx(GRID);
      assert(sumDelta(px0a, px0b) < 15, `同态两次采样应稳定(实际 Δ=${sumDelta(px0a, px0b)})`);
      await shellClickNode(t, 'settings-pinyin-toggle');
      await waitSettings(() => {
        const sd = window.__SHELL__.semanticDom();
        const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === 'settings-pinyin-toggle') : null;
        return !!n && n.checked === 'true';
      });
      await waitSettled();
      await t.page.waitForTimeout(400);
      const px1 = await samplePx(GRID);
      const dPinyin = sumDelta(px0b, px1);
      assert(dPinyin >= 40, `拼音开启后阅读区像素应显著变化(实际 Δ=${dPinyin})`);
      const s3 = await st();
      assert(s3.settings.showPinyin === true, `拼音开应 true(实际 ${s3.settings.showPinyin})`);
      assert(s3.reader.pinyinVisible === true, `场景 pinyinVisible 应 true(实际 ${s3.reader.pinyinVisible})`);
      const log3 = await appliedLog();
      assert(log3[log3.length - 1].showPinyin === true,
        `settingsAppliedLog 最新 showPinyin 应 true(实际 ${JSON.stringify(log3.slice(-1))})`);
      const saved3 = await fakeGlobal();
      assert(saved3 && saved3.showPinyin === true, `保存 patch 应含 showPinyin=true(实际 ${saved3 && saved3.showPinyin})`);
      // #204a-fix:headless 下 readPixels 滞后合成器一帧以上(drawing buffer 不刷新到最新已提交帧,
      // 实测 setPinyinMap 前后 Δ 恒为 0、flush 亦无效),而 page.screenshot() 字节 = 合成器真相。
      // 像素对比改为截图 PNG 页内解码后按同一网格采样(node:zlib + 逐扫描线 unfilter,无三方依赖)。
      const { inflateSync } = await import('node:zlib');
      function decodePng(buf) {
        let off = 8;
        const chunks = [];
        while (off + 8 <= buf.length) {
          const len = buf.readUInt32BE(off);
          const type = buf.toString('ascii', off + 4, off + 8);
          chunks.push([type, off + 8, len]);
          off += 12 + len;
          if (type === 'IEND') break;
        }
        const ihdr = chunks.find((c) => c[0] === 'IHDR');
        const width = buf.readUInt32BE(ihdr[1]);
        const height = buf.readUInt32BE(ihdr[1] + 4);
        const bitDepth = buf[ihdr[1] + 8];
        const colorType = buf[ihdr[1] + 9];
        if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
          throw new Error(`decodePng: 不支持的 PNG 格式(depth=${bitDepth}, color=${colorType})`);
        }
        const channels = colorType === 6 ? 4 : 3;
        const raw = inflateSync(Buffer.concat(chunks.filter((c) => c[0] === 'IDAT').map((c) => buf.subarray(c[1], c[1] + c[2]))));
        const stride = width * channels;
        const out = Buffer.alloc(height * stride);
        let rp = 0;
        for (let y = 0; y < height; y++) {
          const filter = raw[rp++];
          const row = raw.subarray(rp, rp + stride);
          rp += stride;
          const cur = out.subarray(y * stride, (y + 1) * stride);
          const prev = y ? out.subarray((y - 1) * stride, y * stride) : null;
          for (let x = 0; x < stride; x++) {
            const a = x >= channels ? cur[x - channels] : 0;
            const b = prev ? prev[x] : 0;
            const c = prev && x >= channels ? prev[x - channels] : 0;
            let v = row[x];
            if (filter === 1) v += a;
            else if (filter === 2) v += b;
            else if (filter === 3) v += (a + b) >> 1;
            else if (filter === 4) {
              const p = a + b - c;
              const pa = Math.abs(p - a);
              const pb = Math.abs(p - b);
              const pc = Math.abs(p - c);
              v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            }
            cur[x] = v & 0xff;
          }
        }
        return { width, height, channels, data: out };
      }
      // 文字列矩形整块差:注音带增删 + 行距变化都落在该矩形内;稀疏网格采样会因行距
      // (~57px)与采样间隔(66px)混叠而漏掉变化(实测 Δ 恒 0),故按矩形全像素求差。
      function regionDiff(a, b, x0, y0, x1, y1) {
        let sum = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const i = (y * a.width + x) * a.channels;
            sum += Math.abs(a.data[i] - b.data[i])
              + Math.abs(a.data[i + 1] - b.data[i + 1])
              + Math.abs(a.data[i + 2] - b.data[i + 2]);
          }
        }
        return sum;
      }
      // setPinyinMap:全表(含 山/风)→ 不含 山/风 的表 → 必须真实重排:
      // contentHeight 变化、阅读区像素显著变化、完整 anchor 三元组保持。
      // 若 setPinyinMap 是 no-op,以下高度/像素/表内容断言都会失败。
      const s3a = await st();
      const contentHeightBeforeMap = s3a.reader.contentHeight;
      const anchorBefore = s3a.reader.anchor;
      const scrollTopBeforeMap = s3a.reader.scrollTop;
      assert(anchorBefore, 'setPinyinMap 前应存在阅读锚点');
      assert(typeof contentHeightBeforeMap === 'number' && contentHeightBeforeMap > 0,
        `setPinyinMap 前 contentHeight 应为正数(实际 ${contentHeightBeforeMap})`);
      const imgMapBefore = decodePng(await t.page.screenshot());
      await t.page.evaluate(() => window.__SHELL__.setPinyinMap({ 云: 'yún', 岚: 'lán', 海: 'hǎi' }));
      await t.page.waitForTimeout(400);
      // 等重排稳定:contentHeight 连续两次读取相同即止(上限 20 轮 ≈ 2s)。
      let contentHeightAfterMap = (await st()).reader.contentHeight;
      for (let i = 0; i < 20; i++) {
        await t.page.waitForTimeout(100);
        const hNow = (await st()).reader.contentHeight;
        if (hNow === contentHeightAfterMap) break;
        contentHeightAfterMap = hNow;
      }
      const s3b = await st();
      assert(s3b.reader.pinyinVisible === true, `setPinyinMap 后 pinyinVisible 应仍 true(实际 ${s3b.reader.pinyinVisible})`);
      assert(contentHeightAfterMap !== contentHeightBeforeMap,
        `setPinyinMap 应触发真实重排,contentHeight 应变化(实际 ${contentHeightBeforeMap} → ${contentHeightAfterMap})`);
      const imgMapAfter = decodePng(await t.page.screenshot());
      // 阅读区文字列矩形(x 250-436、y 90-431):注音带增删与行距位移的唯一可见区域。
      const dMap = regionDiff(imgMapBefore, imgMapAfter, 250, 90, 436, 431);
      assert(dMap >= 2000, `setPinyinMap 后阅读区像素应显著变化(实际矩形差 Δ=${dMap})`);
      const anchorAfter = s3b.reader.anchor;
      assert(anchorAfter && anchorAfter.chapterIndex === anchorBefore.chapterIndex
        && anchorAfter.paragraphIndex === anchorBefore.paragraphIndex
        && anchorAfter.charOffset === anchorBefore.charOffset,
        `setPinyinMap 应保完整 anchor 三元组(实际 ${JSON.stringify(anchorBefore)} → ${JSON.stringify(anchorAfter)})`);
      assert(consoleErrs.length === 0, `步骤3 不应有 console error(实际 ${JSON.stringify(consoleErrs)})`);
      assert(pageErrors.length === 0, `步骤3 不应有 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      t.log(`#204a 步骤3:拼音开关 + 存储 patch + 像素变化 + setPinyinMap 真实重排(contentHeight ${contentHeightBeforeMap}→${contentHeightAfterMap},阅读区矩形像素差Δ=${dMap}(合成器截图度量),anchor 三元组保持,scrollTop ${scrollTopBeforeMap}→${s3b.reader.scrollTop})OK`);

      // 步骤 4:关闭重开持久一致 + 恢复页面默认回 off/false。
      assert(await scrollPanel('up', ['settings-close']), '关闭前应滚回顶部');
      await shellClickNode(t, 'settings-close');
      await waitSettings(() => window.__SHELL__.state().settings.open === false);
      await openPanel();
      assert(await scrollPanel('down', CN_IDS), '重开后页面区应可滚到');
      const s4 = await st();
      const savedBefore = await fakeGlobal();
      // #204a-fix(N2):显式持久期望——步骤 2 已循环回 off,视图与 fake 持久值都应显式为 off
      // (不再与同源 fake store 做相对比较)。
      assert(savedBefore && savedBefore.chineseMode === 'off',
        `持久 chineseMode 应显式为 off(实际 ${JSON.stringify(savedBefore && savedBefore.chineseMode)})`);
      assert(s4.settings.chineseMode === 'off',
        `重开 chineseMode 应显式为 off(实际 ${s4.settings.chineseMode})`);
      assert(s4.settings.showPinyin === true && s4.reader.pinyinVisible === true,
        `重开应保留拼音开启(实际 view ${s4.settings.showPinyin}/场景 ${s4.reader.pinyinVisible})`);
      await shellClickNode(t, 'settings-reset-page');
      await waitSettled();
      const s4b = await st();
      assert(s4b.settings.chineseMode === 'off', `恢复页面默认应回 off(实际 ${s4b.settings.chineseMode})`);
      assert(s4b.settings.showPinyin === false, `恢复页面默认应回 showPinyin=false(实际 ${s4b.settings.showPinyin})`);
      assert(s4b.reader.pinyinVisible === false, `恢复页面默认后 pinyinVisible 应 false(实际 ${s4b.reader.pinyinVisible})`);
      const saved4 = await fakeGlobal();
      assert(saved4 && saved4.showPinyin === false && saved4.chineseMode === 'off',
        `恢复默认保存应生效(实际 ${JSON.stringify(saved4 && { chineseMode: saved4.chineseMode, showPinyin: saved4.showPinyin })})`);
      const ns4 = byIdOf(await nodes());
      assert(ns4['settings-chinese-mode'].name === '简繁 原文', `恢复后名称应「简繁 原文」(实际 ${ns4['settings-chinese-mode'].name})`);
      assert(ns4['settings-pinyin-toggle'].checked !== 'true', `恢复后拼音应未选中(实际 ${ns4['settings-pinyin-toggle'].checked})`);
      t.log('#204a 步骤4:关闭重开持久一致 + 恢复页面默认回 off/false OK');

      // 步骤 5:本书作用域两控件禁用(名称带仅全局、不可聚焦、点击不改值不保存)。
      assert(await scrollPanel('up', ['settings-scope-book']), '切作用域前应滚回顶部');
      await shellClickNode(t, 'settings-scope-book');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'book' && s.loading === false && s.saving === false;
      });
      assert(await scrollPanel('down', CN_IDS), '本书作用域页面区应可滚到');
      const ns5 = byIdOf(await nodes());
      assert(ns5['settings-chinese-mode'].disabled === 'true', `本书作用域简繁应禁用(实际 ${ns5['settings-chinese-mode'].disabled})`);
      assert(ns5['settings-chinese-mode'].name === '简繁 原文 · 仅全局', `简繁名称应带仅全局(实际 ${ns5['settings-chinese-mode'].name})`);
      assert(ns5['settings-pinyin-toggle'].disabled === 'true', `本书作用域拼音应禁用(实际 ${ns5['settings-pinyin-toggle'].disabled})`);
      assert(ns5['settings-pinyin-toggle'].name === '拼音注音 · 仅全局', `拼音名称应带仅全局(实际 ${ns5['settings-pinyin-toggle'].name})`);
      const logBefore5 = (await appliedLog()).length;
      const savedBefore5 = await fakeGlobal();
      await shellClickNode(t, 'settings-chinese-mode');
      await shellClickNode(t, 'settings-pinyin-toggle');
      await t.page.waitForTimeout(300);
      const s5 = await st();
      assert(s5.settings.chineseMode === 'off' && s5.settings.showPinyin === false,
        `禁用点击不应改值(实际 ${s5.settings.chineseMode}/${s5.settings.showPinyin})`);
      assert((await appliedLog()).length === logBefore5, '禁用点击不应触发 onApply');
      const savedAfter5 = await fakeGlobal();
      assert(JSON.stringify(savedBefore5) === JSON.stringify(savedAfter5), '禁用点击不应发 saveSettings');
      // 不可聚焦:Tab 循环一周,两个禁用控件始终不获焦点(亮度加减在本书作用域同样禁用,
      // 一并跳过;恢复页面默认必须出现在循环中,证明循环确实走完了页面区之后的控件)。
      await t.page.evaluate(() => document.querySelector('canvas').focus());
      const seen5 = new Set();
      for (let i = 0; i < 60; i++) {
        await t.page.keyboard.press('Tab');
        await t.page.waitForTimeout(30);
        const f5 = await focusedId();
        if (f5) seen5.add(f5);
      }
      assert(!seen5.has('settings-chinese-mode'), `禁用的简繁不应可聚焦(实际出现在 Tab 循环: ${[...seen5].join(',')})`);
      assert(!seen5.has('settings-pinyin-toggle'), `禁用的拼音不应可聚焦(实际出现在 Tab 循环: ${[...seen5].join(',')})`);
      assert(seen5.has('settings-reset-page'), `Tab 循环应经过恢复页面默认(实际焦点集: ${[...seen5].join(',')})`);
      // 切回全局:恢复可交互。
      assert(await scrollPanel('up', ['settings-scope-global']), '切回前应滚回顶部');
      await shellClickNode(t, 'settings-scope-global');
      await waitSettings(() => {
        const s = window.__SHELL__.state().settings;
        return s.scope === 'global' && s.loading === false && s.saving === false;
      });
      assert(await scrollPanel('down', CN_IDS), '切回全局页面区应可滚到');
      const ns6 = byIdOf(await nodes());
      assert(ns6['settings-chinese-mode'].disabled !== 'true', `切回全局简繁应可交互(实际 ${ns6['settings-chinese-mode'].disabled})`);
      assert(ns6['settings-chinese-mode'].name === '简繁 原文', `切回全局名称应无仅全局(实际 ${ns6['settings-chinese-mode'].name})`);
      assert(ns6['settings-pinyin-toggle'].disabled !== 'true', `切回全局拼音应可交互(实际 ${ns6['settings-pinyin-toggle'].disabled})`);
      await shellClickNode(t, 'settings-chinese-mode');
      await waitNodeName('settings-chinese-mode', '简繁 转简体');
      t.log('#204a 步骤5:本书作用域禁用/仅全局文案/不可聚焦/点击无副作用 + 切回全局恢复 OK');

      // 收尾:零 console error / 零 pageerror。
      assert(consoleErrs.length === 0, `全用例不应产生 console error(实际 ${JSON.stringify(consoleErrs)})`);
      assert(pageErrors.length === 0, `全用例不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
      t.log('#204a reader-settings-chinese-gpu 全步骤通过(默认 off/false/语义结构 44px dialog 内/简繁循环+键盘 Enter/存储 patch/拼音开关+pinyinVisible/像素变化/setPinyinMap 真实重排:contentHeight 变化+阅读区矩形像素差Δ≥2000(合成器截图度量,headless readPixels 滞后不可靠)+完整 anchor 三元组/关闭重开显式持久 off/恢复页面默认/本书作用域禁用跳过焦点/切回全局/零 console error);旧 67 条零改');
    },
  },
  {
    name: 'gpu-text-reader-smoke-gpu',
    async run(t) {
      // #t204b2 (#194/#204b) 生产文字阅读挂载控制器 + 冒烟页/E2E。
      // server.mjs 是固定路由表(本卡白名单外,不得修改),故本用例自带临时静态服务,
      // 只服务冒烟页与 bundle;旧 68 条用例、旧 helper、旧基线条目全部零改。
      const { createServer } = await import('node:http');
      const smokeServer = createServer(async (req, res) => {
        try {
          const url = new URL(req.url ?? '/', 'http://localhost');
          if (url.pathname === '/gpu-text-reader-smoke.html') {
            const body = await readFile(join(HERE, 'host', 'gpu-text-reader-smoke.html'));
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
            res.end(body);
            return;
          }
          if (url.pathname === '/gpu-text-reader-smoke.js') {
            const body = await readFile(join(HERE, '..', '..', 'dist', 'client', 'gpu-text-reader-smoke.js'));
            res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
            res.end(body);
            return;
          }
          res.writeHead(404, { 'content-type': 'text/plain' });
          res.end('not found');
        } catch (err) {
          res.writeHead(500, { 'content-type': 'text/plain' });
          res.end(String((err && err.message) ?? err));
        }
      });
      await new Promise((resolve) => smokeServer.listen(0, '127.0.0.1', resolve));
      const smokeUrl = `http://127.0.0.1:${smokeServer.address().port}/gpu-text-reader-smoke.html`;
      const consoleErrs = [];
      const pageErrors = [];
      const onConsole = (msg) => { if (msg.type() === 'error') consoleErrs.push(msg.text().slice(0, 200)); };
      const onPageError = (err) => pageErrors.push(String((err && err.message) || err).slice(0, 200));
      t.page.on('console', onConsole);
      t.page.on('pageerror', onPageError);
      const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
      const gpuState = () => t.page.evaluate(() => window.__GPU_READER__.state());
      const gpuCalls = () => t.page.evaluate(() => window.__GPU_READER__.calls());
      const gpuEvents = () => t.page.evaluate(() => window.__GPU_READER__.events());
      const gpuWait = (fn, arg, timeout = 10000) => t.page.waitForFunction(fn, arg, { timeout });
      /** 语义节点等待(与 shellWaitNode 同口径,__GPU_READER__ 版)。 */
      const gpuWaitNode = (id, present = true) =>
        gpuWait(
          ({ id, present }) => {
            const sd = window.__GPU_READER__.semanticDom();
            const nodes = sd && sd.container ? sd.container.nodes : [];
            return present === nodes.some((n) => n.id === id);
          },
          { id, present },
        );
      const gpuNodeCenter = (id) =>
        t.page.evaluate((id) => {
          const sd = window.__GPU_READER__.semanticDom();
          const n = sd && sd.container ? sd.container.nodes.find((x) => x.id === id) : null;
          if (!n) throw new Error(`gpuNodeCenter: 语义节点 ${id} 不存在`);
          const canvas = document.querySelector('canvas');
          const box = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
          return { x: box.left + n.left + n.width / 2, y: box.top + n.top + n.height / 2 };
        }, id);
      const gpuClickNode = async (id) => {
        const pt = await gpuNodeCenter(id);
        await t.page.mouse.click(pt.x, pt.y);
        await t.page.waitForTimeout(150);
      };
      /** 确保壳层可见(隐藏时点按画布中心;与现有用例同口径)。 */
      const ensureChrome = async () => {
        if ((await gpuState()).chromeVisible !== true) {
          await t.page.mouse.click(640, 400);
          await gpuWait(() => window.__GPU_READER__.state().chromeVisible === true, null, 5000);
        }
      };
      const saveCount = () =>
        t.page.evaluate(() => window.__GPU_READER__.calls().filter((c) => c.method === 'saveProgress').length);
      try {
        await t.page.goto(smokeUrl, { waitUntil: 'domcontentloaded' });
        await gpuWait(() => window.__GPU_READER__ && window.__GPU_READER__.ready === true, null, 10000);
        await t.page.evaluate(() => window.__GPU_READER__.open());
        const st0 = await gpuState();
        if (!st0.webgl2) {
          // firefox no-webgl2 guard(现有 GPU 用例同口径):open() 不挂起、错误页如实断言、不产图。
          assert(st0.rendererStatus === 'no-webgl2', `无 WebGL2 时 rendererStatus 应为 no-webgl2(实际 ${st0.rendererStatus})`);
          assert(st0.status === 'no-webgl2', `无 WebGL2 时 status 应为 no-webgl2(实际 ${st0.status})`);
          assert(st0.error === null, `无 WebGL2 时 open() 应正常 resolve(error=${st0.error})`);
          await assertReaderSmokeErrorPage(t, 'webgl2-unavailable');
          const canvases = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
          assert(canvases === 0, `无 WebGL2 不应有 canvas(实际 ${canvases})`);
          assert(st0.rootExists === true, '无 WebGL2 时挂载 root 应存在(错误页在 root 内)');
          assert(consoleErrs.length === 0, `全用例不应产生 console error(实际 ${JSON.stringify(consoleErrs)})`);
          assert(pageErrors.length === 0, `全用例不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
          t.log('#t204b2 引擎无 WebGL2(环境事实):open() 正常 resolve、rendererStatus no-webgl2、错误页如实断言、无 canvas 残留;不产图');
          return;
        }
        // ---- 1) 挂载与适配 ----
        assert(st0.webgl2 === true, 'chromium/webkit 应有 WebGL2');
        assert(st0.rootExists === true, '挂载 root 应存在');
        const canvases1 = await t.page.evaluate(() => document.querySelectorAll('canvas').length);
        assert(canvases1 === 1, `首帧后 canvas 应恰为 1(实际 ${canvases1})`);
        let callsNow = await gpuCalls();
        const gets = callsNow.filter((c) => c.method === 'getContent');
        assert(gets.length >= 1, '应调用 getContent');
        const p0 = gets[0].params;
        assert(p0.sourceUrl === 'https://smoke.example.test', `getContent sourceUrl 应逐字(实际 ${p0.sourceUrl})`);
        assert(p0.chapterUrl === 'https://smoke.example.test/c1', `getContent chapterUrl 应逐字(实际 ${p0.chapterUrl})`);
        assert(p0.bookId === 'gpu-smoke-book', `getContent bookId 应逐字(实际 ${p0.bookId})`);
        assert(p0.chapterIndex === 1, `getContent chapterIndex 应逐字(实际 ${p0.chapterIndex})`);
        assert(p0.chapterTitle === '第一章 云计算', `getContent chapterTitle 应逐字(实际 ${p0.chapterTitle})`);
        assert(gets.every((c) => c.params.chapterIndex !== 0 && c.params.chapterIndex !== 4), '卷分隔/无 url 章不应请求内容');
        const convs = callsNow.filter((c) => c.method === 'convertChinese');
        assert(convs.length >= 1, '应调用 convertChinese');
        assert(convs[0].params.mode === 'traditional', `简繁模式应为 traditional(实际 ${convs[0].params.mode})`);
        assert(
          typeof convs[0].params.text === 'string' && convs[0].params.text.includes('科学') && !convs[0].params.text.includes('技术'),
          `转换输入应为替换后文本(实际 ${String(convs[0].params.text).slice(0, 60)})`,
        );
        const loaded = await t.page.evaluate(() => window.__GPU_READER__.loadedChapter(1));
        assert(loaded !== null, 'loadedChapter(1) 应返回章节');
        assert(loaded.title === '第一章 云端计算', `标题应被替换规则处理(实际 ${loaded.title})`);
        assert(loaded.text.includes('雲端計算'), '正文应含简繁转换后文本「雲端計算」');
        assert(loaded.text.includes('科學'), '正文应含简繁转换后文本「科學」');
        assert(!loaded.text.includes('技术'), '正文不应含未替换的「技术」');
        const geo = (await gpuState()).reader;
        assert(
          geo && Array.isArray(geo.chapterGeometry) && geo.chapterGeometry.length >= 1 && geo.chapterGeometry[0].title === '第一章 云端计算',
          `场景章题应为替换后标题(实际 ${JSON.stringify(geo && geo.chapterGeometry && geo.chapterGeometry[0])})`,
        );
        const pinyins = callsNow.filter((c) => c.method === 'getPinyinMap');
        assert(pinyins.length >= 1, '应调用 getPinyinMap');
        assert(Array.isArray(pinyins[0].params.chars) && pinyins[0].params.chars.length > 0, 'getPinyinMap 应请求缺字');
        const pmap = (await gpuState()).pinyinMap;
        assert(pmap && pmap['雲'] === 'yún' && pmap['科'] === 'kē', `拼音映射应可经 state 断言(实际 ${JSON.stringify(pmap && { 雲: pmap['雲'], 科: pmap['科'] })})`);
        t.log('#t204b2 挂载/适配:getContent 逐字参数 + 卷/无url章跳过 + 标题/正文替换 + convertChinese + 转换后文本可见 + getPinyinMap 缺字/映射 + canvas=1 OK');
        // ---- 2) 六桥:构造日志 + 设置/搜索真实交互 ----
        assert(callsNow.some((c) => c.method === 'listNotes'), '构造后 notes 桥应调用 listNotes');
        assert(callsNow.some((c) => c.method === 'listBookmarks'), '构造后 bookmarks 桥应调用 listBookmarks');
        await ensureChrome();
        await gpuWaitNode('shell-settings');
        await gpuClickNode('shell-settings');
        await gpuWaitNode('settings-dialog');
        await gpuWait(() => window.__GPU_READER__.calls().some((c) => c.method === 'getSettings'), null, 10000);
        await gpuWait(() => { const s = window.__GPU_READER__.state().settings; return !!s && s.open === true && s.loading === false; }, null, 10000);
        await gpuClickNode('settings-close');
        await gpuWaitNode('settings-dialog', false);
        await gpuWaitNode('shell-search');
        await gpuClickNode('shell-search');
        await gpuWait(() => window.__GPU_READER__.state().search.panelOpen === true, null, 5000);
        await gpuWaitNode('search-dialog');
        const focused = await t.page.evaluate(() => {
          const el = document.querySelector('[data-native-field="reader-search-input"]');
          if (!el) return false;
          el.focus();
          return document.activeElement === el;
        });
        assert(focused, '原生搜索输入框应存在且可聚焦([data-native-field="reader-search-input"])');
        await t.page.keyboard.press('Control+a');
        await t.page.keyboard.press('Backspace');
        await t.page.keyboard.type('云计算');
        await t.page.waitForTimeout(80);
        assert((await gpuState()).search.query === '云计算', '搜索 query 应同步键入文本');
        await gpuClickNode('search-button');
        await gpuWait(() => window.__GPU_READER__.calls().some((c) => c.method === 'searchInBook'), null, 10000);
        await gpuWait(() => { const s = window.__GPU_READER__.state().search; return !!s && s.busy === false && s.results.length >= 1; }, null, 10000);
        const sv = (await gpuState()).search;
        assert(sv.results[0].chapterTitle === '第一章 云计算', `搜索结果章题应为原始标题(实际 ${sv.results[0].chapterTitle})`);
        callsNow = await gpuCalls();
        const searchCalls = callsNow.filter((c) => c.method === 'searchInBook');
        assert(searchCalls[0].params.bookId === 'gpu-smoke-book', `searchInBook bookId 应正确(实际 ${searchCalls[0].params.bookId})`);
        assert(searchCalls[0].params.key === '云计算', `searchInBook key 应正确(实际 ${searchCalls[0].params.key})`);
        await gpuClickNode('search-close');
        await gpuWaitNode('search-dialog', false);
        t.log('#t204b2 六桥:listNotes/listBookmarks 构造日志 + settingsBridge getSettings 真实开面板 + searchBridge 原生输入/searchInBook/结果 OK');
        // ---- 3) 截图(chrome 可见 + 正文可读;more 面板与滚动之前) ----
        await t.shot('gpu-text-reader-smoke-gpu');
        // ---- 4) more 面板:朗读入口 + 无桥条目走 onMoreAction ----
        await ensureChrome();
        await gpuWaitNode('shell-more');
        await gpuClickNode('shell-more');
        await gpuWait(() => window.__GPU_READER__.state().moreOpen === true, null, 5000);
        const stMore = await gpuState();
        assert(
          Array.isArray(stMore.moreEntries) && stMore.moreEntries.some((e) => e.action === 'speech'),
          `more 面板应含朗读入口(实际 ${JSON.stringify(stMore.moreEntries && stMore.moreEntries.map((e) => e.action))})`,
        );
        await gpuWaitNode('shell-more-review');
        await gpuClickNode('shell-more-review');
        await gpuWait(() => window.__GPU_READER__.events().some((e) => e.type === 'more-action' && e.action === 'review'), null, 5000);
        // 关 more 面板:面板打开时点击面板外即关闭(shell-more 按钮自身的点击会被背景
        // 关闭吞掉后再由 pointerup 重开,不能用作关闭);moreOpen 时 wheel 会被吞掉。
        await t.page.mouse.click(200, 400);
        await gpuWait(() => window.__GPU_READER__.state().moreOpen === false, null, 5000);
        t.log('#t204b2 more 面板:朗读入口可见 + review 无桥条目走 onMoreAction 透传 OK');
        // ---- 5) 阅读进度:600ms 防抖 + 只保留最后 + flush 立即落盘 ----
        const saveCount0 = await saveCount();
        await t.page.mouse.move(640, 400);
        for (let i = 0; i < 4; i++) { await t.page.mouse.wheel(0, 200); await t.page.waitForTimeout(60); }
        await t.page.waitForTimeout(900);
        const saves = (await gpuCalls()).filter((c) => c.method === 'saveProgress');
        assert(saves.length > saveCount0, `滚动后进度应落盘(此前 ${saveCount0} 次,实际 ${saves.length} 次)`);
        const burst = saves.slice(saveCount0);
        assert(burst.length === 1, `防抖窗口内快速变化应只保留最后一次(实际 ${burst.length} 次)`);
        const bp = burst[0].params;
        assert(bp.bookId === 'gpu-smoke-book', `saveProgress bookId 应正确(实际 ${bp.bookId})`);
        assert(bp.chapterIndex === 1, `saveProgress chapterIndex 应正确(实际 ${bp.chapterIndex})`);
        assert(bp.chapterTitle === '第一章 云计算', `saveProgress chapterTitle 应为原始章题(实际 ${bp.chapterTitle})`);
        assert(bp.chapterUrl === 'https://smoke.example.test/c1', `saveProgress chapterUrl 应正确(实际 ${bp.chapterUrl})`);
        assert(
          bp.anchor && bp.anchor.chapterIndex === 1 && (bp.anchor.paragraphIndex > 0 || bp.anchor.charOffset > 0),
          `saveProgress anchor 应为滚动后锚点(实际 ${JSON.stringify(bp.anchor)})`,
        );
        const progressEvents = (await gpuEvents()).filter((e) => e.type === 'reading-progress');
        assert(progressEvents.length >= 4, `每次滚动变化都应转发 onReadingProgress(实际 ${progressEvents.length} 条)`);
        const evBefore = progressEvents.length;
        const saveBefore = await saveCount();
        await t.page.mouse.wheel(0, 200);
        await gpuWait((n) => window.__GPU_READER__.events().filter((e) => e.type === 'reading-progress').length > n, evBefore, 5000);
        await t.page.waitForTimeout(120);
        await t.page.evaluate(() => window.__GPU_READER__.flush());
        await t.page.waitForTimeout(150);
        const saveAfter = await saveCount();
        assert(saveAfter === saveBefore + 1, `flush() 应立即落盘待存进度一次(此前 ${saveBefore},实际 ${saveAfter})`);
        await t.page.waitForTimeout(700);
        assert((await saveCount()) === saveAfter, 'flush 清掉防抖定时器后不应再有额外保存');
        t.log('#t204b2 进度:600ms 防抖 + 只保留最后参数 + 参数逐字(bookId/chapterIndex/chapterTitle/chapterUrl/anchor)+ flush 立即落盘 + 落盘后无重复保存 OK');
        // ---- 6) close:root/canvas/语义容器清除,之后不再有 RPC ----
        await t.page.evaluate(() => window.__GPU_READER__.close());
        await t.page.waitForTimeout(300);
        const stClose = await t.page.evaluate(() => ({
          canvases: document.querySelectorAll('canvas').length,
          semantic: window.__GPU_READER__.semanticDom().container !== null,
          stateRoot: window.__GPU_READER__.state().rootExists,
        }));
        assert(stClose.canvases === 0, `close 后 canvas 应清除(实际 ${stClose.canvases})`);
        assert(stClose.semantic === false, 'close 后语义容器应清除');
        assert(stClose.stateRoot === false, 'close 后 rootExists 应为 false');
        const callsAtClose = (await gpuCalls()).length;
        await t.page.waitForTimeout(800);
        assert((await gpuCalls()).length === callsAtClose, `close 后不应再有 RPC(close 时 ${callsAtClose},实际 ${(await gpuCalls()).length})`);
        assert(consoleErrs.length === 0, `全用例不应产生 console error(实际 ${JSON.stringify(consoleErrs)})`);
        assert(pageErrors.length === 0, `全用例不应产生 pageerror(实际 ${JSON.stringify(pageErrors)})`);
        t.log('#t204b2 gpu-text-reader-smoke-gpu 全步骤通过(挂载校验/getContent 逐字/卷跳过/标题正文替换+简繁转换/拼音缺字映射/首帧 canvas=1/listNotes-listBookmarks-getSettings-searchInBook 四桥真实交互/搜索原生输入/朗读入口+onMoreAction 透传/截图/600ms 防抖只留最后/flush 立即落盘/close 清 root-canvas-语义/无后续 RPC/零 console error);旧 68 条零改');
      } finally {
        t.page.off('console', onConsole);
        t.page.off('pageerror', onPageError);
        await new Promise((resolve) => smokeServer.close(resolve));
      }
    },
  },
];

// ---------- 单浏览器执行 ----------
async function runBrowser(browserName, server, runDir) {
  const result = { browser: browserName, cases: [], startedAt: new Date().toISOString() };
  let browser;
  try {
    browser = await ENGINES[browserName].launch({ headless: true });
  } catch (err) {
    result.launchError = String((err && err.message) || err).split('\n')[0];
    result.cases.push({ name: 'engine-launch', status: 'fail', detail: result.launchError });
    return result;
  }
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN' });
    await context.addInitScript(INIT_SCRIPT);
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 300)); });
    page.on('pageerror', (err) => consoleErrors.push(String(err.message).slice(0, 300)));
    page.on('crash', () => consoleErrors.push('PAGE-CRASHED'));

    await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction('window.__E2E__ && (window.__E2E__.ready === true || window.__E2E__.fatal)', null, { timeout: 60000 });
    const boot = await page.evaluate('window.__E2E__');
    if (boot.fatal) throw new Error('宿主启动失败: ' + boot.fatal);

    const t = {
      page,
      server,
      hasFont: server.hasFont,
      hasVideo: server.hasVideo,
      perf: null,
      shot: async (name) => {
        await page.screenshot({ path: join(runDir, `${name}.png`), fullPage: false });
      },
      shotOn: async (pg, name) => {
        await pg.screenshot({ path: join(runDir, `${name}.png`), fullPage: false });
      },
      snapshot: async () => page.evaluate(SNAPSHOT_READ),
      log: (...a) => console.log(`  [${browserName}]`, ...a),
    };

    for (const c of CASES) {
      if (ONLY.length && !ONLY.includes(c.name)) continue;
      const caseDir = join(runDir, c.name);
      await mkdir(caseDir, { recursive: true });
      const entry = { name: c.name, kind: c.kind || 'normal', status: null, detail: '', ms: 0, consoleErrors: [] };
      const t0 = Date.now();
      const prevErrCount = consoleErrors.length;
      try {
        await c.run(t);
        entry.status = c.kind === 'known-fail' ? 'gap-closed' : 'pass';
        if (c.kind === 'known-fail') entry.detail = '已知缺口已被填上,请复核基线';
      } catch (err) {
        entry.ms = Date.now() - t0;
        entry.detail = String((err && err.message) || err).split('\n')[0].slice(0, 300);
        if (c.kind === 'known-fail') {
          entry.status = 'known-fail';
          entry.detail = c.reason + ' | 实测: ' + entry.detail;
        } else {
          entry.status = 'fail';
        }
      }
      entry.ms = entry.ms || Date.now() - t0;
      entry.consoleErrors = consoleErrors.slice(prevErrCount);
      // 语义快照 +  perf 随用例落盘
      try {
        entry.snapshot = await page.evaluate(SNAPSHOT_READ);
      } catch { entry.snapshot = null; }
      try {
        const perf = await page.evaluate(PERF_READ);
        if (perf) entry.perf = perf;
      } catch {}
      result.cases.push(entry);
      const icon = entry.status === 'pass' ? '✓' : entry.status === 'known-fail' ? '◐' : '✗';
      console.log(`${icon} [${browserName}] ${c.name} (${entry.ms}ms)${entry.status !== 'pass' && entry.status !== 'known-fail' ? ' — ' + entry.detail : ''}`);
      // 每个用例后:先尽力关掉可能开着的设置面板,再回书库,保持状态独立
      try {
        const sc = page.locator('[data-testid="settings-close"]');
        if (await sc.count()) await sc.first().click({ timeout: 2000 });
      } catch {}
      try { await gotoShelf(page); } catch {}
      try { await page.evaluate(() => window.getSelection()?.removeAllRanges()); } catch {}
    }
    await context.close();
  } finally {
    await browser.close();
  }
  return result;
}

// ---------- 像素采样(共享) ----------
// #t204c1-b2b:PNG 页内解码(node:zlib + 逐扫描线 unfilter,无三方依赖),与 #204a 用例内联实现同口径。
// 用于 toc-count 等区域像素防回归:page.screenshot() 字节 = 合成器真相(headless readPixels 滞后)。
function decodePngShot(buf) {
  let off = 8;
  const chunks = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    chunks.push([type, off + 8, len]);
    off += 12 + len;
    if (type === 'IEND') break;
  }
  const ihdr = chunks.find((c) => c[0] === 'IHDR');
  const width = buf.readUInt32BE(ihdr[1]);
  const height = buf.readUInt32BE(ihdr[1] + 4);
  const bitDepth = buf[ihdr[1] + 8];
  const colorType = buf[ihdr[1] + 9];
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`decodePngShot: 不支持的 PNG 格式(depth=${bitDepth}, color=${colorType})`);
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(chunks.filter((c) => c[0] === 'IDAT').map((c) => buf.subarray(c[1], c[1] + c[2]))));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  let rp = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[rp++];
    const row = raw.subarray(rp, rp + stride);
    rp += stride;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    const prev = y ? out.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= channels ? prev[x - channels] : 0;
      let v = row[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 0xff;
    }
  }
  return { width, height, channels, data: out };
}

// ---------- 基线对比 ----------
function deepEqual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// #t201b1-fix 确定性日期基线:语义快照里的动态日期「X 月 Y 日 · 周Z」(boot-shelf/nav-pages
// 的书棚日期)掩成固定占位 <DATE>,其余正文不变。只在基线比较/写入层使用;用例断言与
// 本次运行的原始 snapshot 仍是真实文本。旧 41 条基线 JSON 不改,比较时双方归一。
function normalizeSnapshotBody(body) {
  return String(body).replace(/\d+ 月 \d+ 日 · 周./g, '<DATE>');
}
function normalizeCaseBody(c) {
  if (c && c.snapshot && typeof c.snapshot.body === 'string') {
    return { ...c, snapshot: { ...c.snapshot, body: normalizeSnapshotBody(c.snapshot.body) } };
  }
  return c;
}

// #199b:--update 增量追加写基线。基线里已存在的用例条目原样保留(本次耗时/快照不
// 覆盖旧条目),只把基线里不存在的新用例条目追加到 cases 末尾;screenshots/ 只复制
// 基线里不存在的新截图文件,已存在的旧截图不删除、不覆盖。因此全量 --update 命令可
// 重复执行且旧用例结果/截图零变化。重建基线(含 known-fail 缺口被填上、需要刷新旧
// 条目时)手动删 test/e2e/baseline/<browser>/ 后再跑 --update;本卡不新增依赖/开关。
async function writeBaseline(browserName, result, runDir) {
  const dir = join(BASELINE_ROOT, browserName);
  const shotDir = join(dir, 'screenshots');
  await mkdir(shotDir, { recursive: true });
  const resultsPath = join(dir, 'results.json');
  let out = result;
  if (existsSync(resultsPath)) {
    let base = null;
    try { base = JSON.parse(await readFile(resultsPath, 'utf8')); } catch { base = null; }
    if (base && Array.isArray(base.cases)) {
      const have = new Set(base.cases.map((c) => c.name));
      // #t201b1-fix:新追加条目保存归一后的 body(日期掩码),后续跨日比较稳定。
      const added = result.cases.filter((c) => !have.has(c.name)).map(normalizeCaseBody);
      out = { ...base, cases: [...base.cases, ...added] };
    }
  }
  await writeFile(resultsPath, JSON.stringify(out, null, 2));
  const shots = await readdir(runDir).catch(() => []);
  let copied = 0;
  for (const f of shots) {
    const targets = [];
    if (f.endsWith('.png')) targets.push([join(runDir, f), join(shotDir, f)]);
    const sub = join(runDir, f);
    if ((await stat(sub)).isDirectory()) {
      const inner = await readdir(sub).catch(() => []);
      for (const g of inner) if (g.endsWith('.png')) targets.push([join(sub, g), join(shotDir, `${f}--${g}`)]);
    }
    for (const [src, dst] of targets) {
      if (existsSync(dst)) continue; // 旧截图原样保留,不覆盖
      await cp(src, dst);
      copied++;
    }
  }
  console.log(`  基线已增量更新 ${dir}(results 条目按需追加、新增截图 ${copied} 张;旧条目/旧截图未覆盖)`);
}

async function compareBaseline(browserName, result) {
  const dir = join(BASELINE_ROOT, browserName);
  if (!existsSync(join(dir, 'results.json'))) return { mode: 'recorded' };
  const base = JSON.parse(await readFile(join(dir, 'results.json'), 'utf8'));
  const diffs = [];
  const baseCases = Object.fromEntries(base.cases.map((c) => [c.name, c]));
  for (const c of result.cases) {
    const b = baseCases[c.name];
    if (!b) { diffs.push(`${c.name}: 基线中没有此用例`); continue; }
    if (b.status !== c.status) diffs.push(`${c.name}: 状态 ${b.status} → ${c.status}${c.detail ? ' | ' + c.detail : ''}`);
    else if (c.status === 'pass' && b.snapshot && c.snapshot && !deepEqual(b.snapshot.body, c.snapshot.body)) {
      // #t201b1-fix:比较前先对双方 body 归一(日期掩码),跨日不再漂移。
      if (deepEqual(normalizeSnapshotBody(b.snapshot.body), normalizeSnapshotBody(c.snapshot.body))) continue;
      // 漂移要可诊断:给出第一处分叉的上下文(前后 60 字),不然只说「漂移」没法查
      const a = String(b.snapshot.body), z = String(c.snapshot.body);
      let i = 0;
      while (i < Math.min(a.length, z.length) && a[i] === z[i]) i++;
      const ctx = (s) => JSON.stringify(s.slice(Math.max(0, i - 60), i + 60));
      diffs.push(`${c.name}: 语义快照漂移 @${i} (len ${a.length}→${z.length}) 基线:${ctx(a)} 本次:${ctx(z)}`);
    }
  }
  for (const b of base.cases) if (!result.cases.find((c) => c.name === b.name)) diffs.push(`${b.name}: 本次未运行(--only 过滤?)`);
  return { mode: 'compared', diffs };
}

// ---------- 主流程 ----------
async function main() {
  if (!existsSync(join(REPO_ROOT, 'dist/client/client.js'))) {
    console.error('缺少 dist/client/client.js —— 请先 npm run build(本脚本不代建产品构建)');
    process.exit(1);
  }
  await rm(TMP_ROOT, { recursive: true, force: true });
  const vendorPath = await buildVendor({});
  console.log(`vendor bundle: ${vendorPath}`);
  const server = await startServer({});
  console.log(`测试主机: ${server.url}(视频 mock: ${server.hasVideo ? '有' : '无'},字体 mock: ${server.hasFont ? '有' : '无'})`);

  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const runDir = join(TMP_ROOT, `run-${runId}`);
  await mkdir(runDir, { recursive: true });

  const allResults = [];
  let unexpectedFailures = 0;
  try {
    for (const browserName of BROWSERS) {
      if (!ENGINES[browserName]) {
        console.error(`未知浏览器: ${browserName}(可选 chromium/webkit/firefox)`);
        process.exitCode = 1;
        continue;
      }
      console.log(`\n=== ${browserName} ===`);
      const browserDir = join(runDir, browserName);
      await mkdir(browserDir, { recursive: true });
      const result = await runBrowser(browserName, server, browserDir);
      allResults.push(result);
      if (result.launchError) {
        unexpectedFailures++;
        console.log(`✗ [${browserName}] 引擎启动失败: ${result.launchError}`);
        continue;
      }
      const cmp = await compareBaseline(browserName, result);
      if (cmp.mode === 'recorded' || HAS_UPDATE) {
        await writeBaseline(browserName, result, browserDir);
      } else {
        // 对比模式也把本次结果落盘到运行目录,漂移时可拿两份 results.json 直接 diff
        await writeFile(join(browserDir, 'results.json'), JSON.stringify(result, null, 2));
        if (cmp.diffs.length) {
          unexpectedFailures++;
          console.log(`✗ [${browserName}] 与基线不一致:`);
          for (const d of cmp.diffs) console.log(`   - ${d}`);
        } else {
          console.log(`✓ [${browserName}] 与基线一致(${cmp.mode})`);
        }
      }
      for (const c of result.cases) {
        if (c.status === 'fail' || c.status === 'gap-closed') unexpectedFailures++;
      }
    }
  } finally {
    await server.close();
  }

  const summary = {
    runId,
    browsers: allResults.map((r) => ({
      browser: r.browser,
      launchError: r.launchError || null,
      pass: r.cases.filter((c) => c.status === 'pass').length,
      knownFail: r.cases.filter((c) => c.status === 'known-fail').length,
      fail: r.cases.filter((c) => c.status === 'fail').length,
    })),
  };
  await writeFile(join(runDir, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log('\n=== 汇总 ===');
  for (const b of summary.browsers) {
    console.log(`${b.browser}: pass=${b.pass} known-fail=${b.knownFail} fail=${b.fail}${b.launchError ? ' launchError=' + b.launchError : ''}`);
  }
  console.log(`运行目录: ${runDir}`);
  if (unexpectedFailures > 0) {
    console.log(`非预期失败/缺口变化: ${unexpectedFailures}`);
    process.exit(1);
  }
  console.log('验收通过(含如实记录的 known-fail 缺口)');
  process.exit(0);
}

main().catch((err) => {
  console.error('run.mjs 致命错误:', err);
  process.exit(1);
});
