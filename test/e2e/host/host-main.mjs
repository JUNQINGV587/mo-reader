// #195 宿主主体:物化插件 → 构造 mock ctx(slots/layout/remote/$mount) → apply → React 渲染槽位。
// 这一步复刻 DSH 宿主对 @local/mo-reader 的全部契约面:
//   inject: ['slots','layout','remote']、remote.$mount(contribution) → unmount、
//   ctx.inject(services, cb) → 子 ctx、slots.register/inject 槽位协议。
import { createMockHost } from './mock-data.mjs';

function fatal(err) {
  const el = document.getElementById('fatal');
  if (el) {
    el.hidden = false;
    el.textContent = 'E2E host fatal: ' + String((err && err.stack) || err);
  }
  window.__E2E__ = { ready: false, fatal: String((err && err.stack) || err) };
}

async function boot() {
  const consoleErrors = [];
  window.addEventListener('error', (e) => consoleErrors.push(String(e.message)));

  // 1) 物化插件(client.js 已注册工厂;这里首次 import 触发 factory 执行)。
  const plugin = await window.__ModuleLoader__.import('@local/mo-reader');
  if (!plugin || typeof plugin.apply !== 'function') {
    throw new Error('plugin contract broken: no apply()');
  }

  // 2) mock 后端(按 contribution 动态建 remote.reader)。
  let fontData = null;
  try {
    const r = await fetch('/host/font-data.json');
    fontData = await r.json();
  } catch { /* 无字体则如实缺 */ }
  let hasVideo = false;
  try {
    const r = await fetch('/media/clip.webm', { method: 'HEAD' });
    hasVideo = r.ok;
  } catch { /* 无视频则如实缺 */ }
  const mock = createMockHost({ hasFont: Boolean(fontData), hasVideo });

  // 3) React 槽位渲染(vendor.mjs 已备好 react/react-dom/client)。
  const { createElement } = window.__MO_VENDOR__.react;
  const { createRoot } = window.__MO_VENDOR__.reactDomClient;
  const mainRoot = document.getElementById('main-root');
  const sidebarRoot = document.getElementById('sidebar-root');
  const registrations = [];
  const roots = new Map();
  let rendered = { main: false, sidebar: false };

  const renderSlot = (slotName) => {
    for (const reg of registrations) {
      if (reg.slot !== slotName) continue;
      const host = slotName === 'main' ? mainRoot : sidebarRoot;
      if (!host) continue;
      if (slotName === 'main') {
        if (rendered.main) continue;
        rendered.main = true;
        const root = createRoot(host);
        roots.set('main', root);
        root.render(createElement(reg.component));
      } else if (slotName === 'sidebar.panellist' && !rendered.sidebar) {
        rendered.sidebar = true;
        const root = createRoot(host);
        roots.set('sidebar', root);
        root.render(
          createElement(
            'div',
            { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '12px 0' } },
            ...registrations
              .filter((r) => r.slot === 'sidebar.panellist')
              .map((r, i) =>
                createElement('div', { key: i, 'data-testid': `sidebar-panel-${r.desc.id || i}`, title: r.desc.label || '', style: { writingMode: 'vertical-rl', fontSize: 12 } }, r.desc.label || ''),
              ),
          ),
        );
      }
    }
  };

  const slots = {
    register(desc, component) {
      registrations.push({ slot: desc.name, desc, component });
      renderSlot(desc.name);
      return { dispose() {} };
    },
    inject(_name, cb) {
      cb();
      return { dispose() {} };
    },
    provideRoot() {
      return { dispose() {} };
    },
  };

  // 4) mock ctx:插件 apply(ctx) 用 inject:['slots','layout','remote']。
  const layout = {};
  const remote = {
    $mount: async (contribution) => {
      mock.mount(contribution);
      return async () => {}; // unmount
    },
  };
  const ctx = {
    slots,
    layout,
    remote,
    inject: async (_services, cb) => {
      const child = { slots, layout, remote: mock.childRemote() };
      return cb(child);
    },
  };

  // 5) 应用插件(与 DSH 生产同一条路径:apply → $mount → slots.register)。
  const dispose = await plugin.apply(ctx);

  window.__E2E__ = {
    ready: true,
    consoleErrors,
    mock,
    dispose,
    moduleLoader: window.__ModuleLoader__,
    version: 'e2e-host-1',
  };

  // 6) 等书架首屏渲染出来(种子书出现),宿主就绪信号给 runner。
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const text = document.body.innerText || '';
    if (text.includes('三体') && text.includes('漫画·测试')) break;
    await new Promise((r) => setTimeout(r, 200));
  }
}

boot().catch(fatal);