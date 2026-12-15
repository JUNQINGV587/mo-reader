#!/usr/bin/env node
// #195 真实浏览器验收脚本(旧 DOM 基线)。
//
// 做什么:
//   1. 起测试主机(静态服务 + mock 后端),用真实浏览器加载插件构建产物 dist/client/client.js
//      ——走与 DSH 生产完全一致的 __ModuleLoader__ 注册/物化路径;
//   2. 驱动用户操作(导航/开书/开章/选词/复制/调设置),断言可见语义层、选区、复制、交互;
//   3. 每个用例截图 + 语义快照;Performance API 采样帧时间与长任务;
//   4. 首次运行(或 --update)把结果写入 test/e2e/baseline/<browser>/;之后运行做对比,
//      语义快照漂移或状态变化即失败——验收可重复;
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

// ---------- 用例 ----------
// kind: 'normal' 必须通过; 'known-fail' 断言当前如实缺口——失败=缺口仍在(记录),
//         通过=缺口已被填上(gap-closed,同样让运行失败,提醒复核基线)。
const CASES = [
  {
    name: 'boot-shelf',
    async run(t) {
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
    name: 'reader-text',
    async run(t) {
      await openBookFromShelf(t.page, '三体');
      await openFirstChapter(t.page);
      const host = t.page.locator('.mo-scroll-host, .mo-canvas-host');
      assert(await host.count(), '阅读页应渲染 ScrollReader/CanvasReader 宿主');
      const snap = await t.snapshot();
      assertIncludes(snap.body, '黑暗森林', '正文应包含种子段落「黑暗森林」');
      assertIncludes(snap.body, '🚀', '正文应渲染 emoji 🚀');
      await t.shot('reader-text');
    },
  },
  {
    name: 'reader-select-copy',
    async run(t) {
      await openBookFromShelf(t.page, '三体');
      await openFirstChapter(t.page);
      // 用鼠标拖选正文里的一段
      const box = await t.page.evaluate(() => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
        while (walker.nextNode()) {
          const el = walker.currentNode;
          if ((el.textContent || '').includes('黑暗森林') && el.children.length === 0) {
            const r = el.getBoundingClientRect();
            if (r.width > 40 && r.height > 8) return { x: r.x, y: r.y, w: r.width, h: r.height };
          }
        }
        return null;
      });
      assert(box, '找不到可拖选的正文元素');
      // 对角拖选(左上→右下):整段跨行选区。WebKit 对多行元素「中线水平拖」的caret映射
      // 与 Chromium 不同,中线可能落在行间隙而只选到行尾片段;对角拖选三家引擎都覆盖全段。
      await t.page.mouse.move(box.x + 4, box.y + 4);
      await t.page.mouse.down();
      await t.page.mouse.move(box.x + box.w - 6, box.y + box.h - 4, { steps: 10 });
      await t.page.mouse.up();
      await t.page.waitForTimeout(400);
      const selText = await t.page.evaluate(() => String(window.getSelection() || ''));
      assert(selText.trim().length > 0, `拖选后选区应为非空(实际:「${selText}」)`);
      const markBar = t.page.locator('[data-testid="mark-bar"]');
      assert(await markBar.count(), '选词后应出现动作条 mark-bar');
      await t.shot('reader-select');
      await t.page.locator('[data-testid="mark-copy"]').click();
      await t.page.waitForTimeout(300);
      const copied = await t.page.evaluate(() => window.__COPIED__);
      assert(copied.length > 0, '点击「复制」后应写入剪贴板(桩)');
      assertIncludes(copied.join('\n'), '黑暗森林', '复制内容应包含选中的「黑暗森林」');
      t.log(`复制内容: ${copied.join(' | ').slice(0, 60)}`);
    },
  },
  {
    name: 'reader-settings-typography',
    async run(t) {
      await openBookFromShelf(t.page, '三体');
      await openFirstChapter(t.page);
      await openSettingsSheet(t.page);
      const hostSel = '.mo-scroll-host';
      const before = await cssVar(t.page, hostSel, '--mo-font-size');
      // 字号 17 → 32
      await setSlider(t.page, '字号', 32);
      const fs = await cssVar(t.page, hostSel, '--mo-font-size');
      assert(fs === '32px', `字号变量应为 32px(实际 ${fs},改前 ${before})`);
      const para = await computedOf(t.page, '黑暗森林', ['font-size', 'line-height']);
      assert(para, '找不到正文段落元素');
      assert(parseFloat(para['font-size']) === 32, `段落计算字号应为 32px(实际 ${para['font-size']})`);
      // 行距 → 2.4
      await setSlider(t.page, '行距', 2.4);
      const lh = await cssVar(t.page, hostSel, '--mo-line-height');
      assert(lh && Math.abs(parseFloat(lh) - 32 * 2.4) <= 2, `行距变量应≈${(32 * 2.4).toFixed(1)}px(实际 ${lh})`);
      // 限宽(左距)24 → 44:落在 .mo-scroll-content 的内联 padding-left(ScrollReader contentStyle)
      await setSlider(t.page, '左距', 44);
      const contentPad = await t.page.evaluate(() => {
        const el = document.querySelector('.mo-scroll-content');
        return el ? getComputedStyle(el).paddingLeft : null;
      });
      assert(contentPad && parseFloat(contentPad) >= 40, `左距应生效(.mo-scroll-content padding-left 实际 ${contentPad})`);
      // 字型 serif
      await t.page.locator('[data-testid="font-mode-serif"]').click();
      await t.page.waitForTimeout(300);
      const serif = await computedOf(t.page, '黑暗森林', ['font-family']);
      // 字体栈末尾保留 sans 回退,判「栈里出现衬线字面」而非「不含 Noto Sans SC」
      assert(serif && /Noto Serif SC|Songti SC|SimSun|serif/i.test(serif['font-family']), `serif 字型应切换字体栈(实际 ${serif && serif['font-family']})`);
      await t.shot('reader-typography');
      await closeSettingsSheet(t.page);
    },
  },
  {
    name: 'reader-settings-theme',
    async run(t) {
      await openBookFromShelf(t.page, '三体');
      await openFirstChapter(t.page);
      await openSettingsSheet(t.page);
      const bgOf = () => t.page.evaluate(() => {
        const host = document.querySelector('.mo-reader, .mo-reader-canvas, .mo-scroll-host');
        let el = host;
        while (el && el !== document.body) {
          const bg = getComputedStyle(el).backgroundColor;
          if (bg && bg !== 'rgba(0, 0, 0, 0)') return bg;
          el = el.parentElement;
        }
        return getComputedStyle(document.body).backgroundColor;
      });
      const light = await bgOf();
      // 米黄主题
      const sepiaBtn = t.page.locator('.mo-settings-sheet button', { hasText: '米黄' }).first();
      assert(await sepiaBtn.count(), '设置面板应有「米黄」主题按钮');
      await sepiaBtn.click();
      await t.page.waitForTimeout(400);
      const sepia = await bgOf();
      assert(sepia !== light, `米黄主题应改变背景(${light} → ${sepia})`);
      await t.shot('reader-theme-sepia');
      // 纸书预设(纸书外观)。注意:预设配色只覆盖纸白主题,米黄/夜读优先不被预设改写
      // (App.vue readerThemeColors 注释),所以先切回「纸白」再套预设。
      const whiteBtn = t.page.locator('.mo-settings-sheet button', { hasText: '纸白' }).first();
      assert(await whiteBtn.count(), '设置面板应有「纸白」主题按钮');
      await whiteBtn.click();
      await t.page.waitForTimeout(300);
      const paperBtn = t.page.locator('.mo-settings-sheet button', { hasText: '纸书' }).first();
      assert(await paperBtn.count(), '设置面板应有「纸书」预设');
      await paperBtn.click();
      await t.page.waitForTimeout(400);
      const paperBg = await bgOf();
      assert(/rgb\(251,\s*251,\s*248\)/.test(paperBg), `纸书预设背景应为 #fbfbf8(实际 ${paperBg})`);
      const fs = await cssVar(t.page, '.mo-scroll-host', '--mo-font-size');
      assert(fs === '17px', `纸书预设字号应为 17px(实际 ${fs})`);
      await t.shot('reader-theme-paper');
      await closeSettingsSheet(t.page);
    },
  },
  {
    name: 'reader-pinyin',
    async run(t) {
      await openBookFromShelf(t.page, '三体');
      await openFirstChapter(t.page);
      await openSettingsSheet(t.page);
      await t.page.locator('[data-testid="show-pinyin"]').check();
      await t.page.waitForTimeout(800);
      const rt = await t.page.evaluate(() =>
        [...document.querySelectorAll('.mo-pinyin rt, ruby rt')].map((e) => e.textContent).slice(0, 40),
      );
      assert(rt.length >= 3, `拼音注音应渲染 ruby rt(实际 ${rt.length} 个)`);
      assertIncludes(rt.join(','), 'hēi', '注音应包含「黑→hēi」');
      await t.shot('reader-pinyin');
      await closeSettingsSheet(t.page);
      // 注意:不要在 closeSettingsSheet 之后再对面板内元素做 locator 操作——
      // 面板是 v-if=settingsOpen,关闭即移出 DOM,locator 会干等 30s 超时。
    },
  },
  {
    name: 'reader-custom-font',
    async run(t) {
      assert(t.hasFont, 'mock 环境没有字体文件(预期如实失败)');
      await openBookFromShelf(t.page, '三体');
      await openFirstChapter(t.page);
      await openSettingsSheet(t.page);
      const sel = t.page.locator('[data-testid="font-select"]');
      assert(await sel.count(), '设置面板应有字体选择 font-select');
      const options = await sel.locator('option').allTextContents();
      assertIncludes(options.join(','), 'E2E 自定义字体', `字体下拉应列出自定义字体(实际 ${options})`);
      await sel.selectOption({ label: 'E2E 自定义字体' });
      await t.page.waitForTimeout(1200); // FontFace 加载
      const fam = await computedOf(t.page, '黑暗森林', ['font-family']);
      assert(fam && /MoReaderFont/i.test(fam['font-family']), `自定义字体应生效(实际 ${fam && fam['font-family']})`);
      await t.shot('reader-custom-font');
      await closeSettingsSheet(t.page);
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
    kind: 'known-fail',
    reason: '#184 之后文本阅读统一为 DOM(ScrollReader),当前构建没有 WebGL2 渲染路径;本用例断言 WebGL2 canvas 存在,如实失败以记录旧 DOM 现状。',
    async run(t) {
      await openBookFromShelf(t.page, '三体');
      await openFirstChapter(t.page);
      const gl2 = await t.page.evaluate(() => {
        const host = document.querySelector('.mo-reader-host, .mo-reader, main');
        if (!host) return { canvases: 0, webgl2: 0 };
        const canvases = [...host.querySelectorAll('canvas')];
        let webgl2 = 0;
        for (const c of canvases) {
          try { if (c.getContext('webgl2')) webgl2++; } catch {}
        }
        return { canvases: canvases.length, webgl2 };
      });
      assert(gl2.webgl2 > 0, `当前构建无 WebGL2 渲染(旧 DOM 现状):canvas=${gl2.canvases}, webgl2=${gl2.webgl2}`);
    },
  },
  {
    name: 'perf-sample',
    async run(t) {
      await openBookFromShelf(t.page, '三体');
      await openFirstChapter(t.page);
      // 滚动采样:驱动 .mo-scroll-scroller 连续滚动
      const scroller = t.page.locator('.mo-scroll-scroller').first();
      assert(await scroller.count(), '阅读页应有滚动容器 .mo-scroll-scroller');
      for (let i = 0; i < 10; i++) {
        await t.page.mouse.wheel(0, 320);
        await t.page.waitForTimeout(120);
      }
      await t.page.waitForTimeout(600);
      const perf = await t.page.evaluate(PERF_READ);
      assert(perf && perf.frameCount > 10, `Performance 采样应记录到帧(实际 ${perf && perf.frameCount})`);
      t.perf = perf;
      t.log(`帧数=${perf.frameCount} 平均帧时=${perf.avgFrameMs}ms p95=${perf.p95FrameMs}ms 长任务=${perf.longTaskCount} 最长=${perf.maxLongTaskMs}ms`);
      await t.shot('perf-sample');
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
      hasFont: server.hasFont,
      hasVideo: server.hasVideo,
      perf: null,
      shot: async (name) => {
        await page.screenshot({ path: join(runDir, `${name}.png`), fullPage: false });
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

// ---------- 基线对比 ----------
function deepEqual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

async function writeBaseline(browserName, result, runDir) {
  const dir = join(BASELINE_ROOT, browserName);
  await rm(dir, { recursive: true, force: true });
  await mkdir(join(dir, 'screenshots'), { recursive: true });
  await writeFile(join(dir, 'results.json'), JSON.stringify(result, null, 2));
  const shots = await readdir(runDir).catch(() => []);
  for (const f of shots) {
    if (f.endsWith('.png')) await cp(join(runDir, f), join(dir, 'screenshots', f));
    const sub = join(runDir, f);
    if ((await stat(sub)).isDirectory()) {
      const inner = await readdir(sub).catch(() => []);
      for (const g of inner) if (g.endsWith('.png')) await cp(join(sub, g), join(dir, 'screenshots', `${f}--${g}`));
    }
  }
  console.log(`  基线已写入 ${dir}(results.json + screenshots)`);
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