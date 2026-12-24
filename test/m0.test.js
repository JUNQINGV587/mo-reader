import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'

const require = createRequire(import.meta.url)

/** 轮询直到 predicate 返回真值,并返回该值;超时抛出带说明的错误(用于等异步 GPU 壳挂载/视图切换完成)。 */
async function waitFor(predicate, what, timeoutMs = 8000, intervalMs = 20) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = predicate()
    if (value) return value
    if (Date.now() >= deadline) throw new Error(`waitFor 超时(${timeoutMs}ms): ${what}`)
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
}

test('SSRF 守卫：私网、协议与凭据', async () => {
  const { assertPublicHttpUrl, isPrivateAddress, parseHttpUrl, UnsafeUrlError } = await import('../dist/core/net/guard.js')

  const privateAddresses = [
    '127.0.0.1',
    '10.1.2.3',
    '172.20.0.1',
    '192.168.1.1',
    '169.254.1.1',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    'ff02::1',
  ]
  for (const address of privateAddresses) assert.equal(isPrivateAddress(address), true, address)

  for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateAddress(address), false, address)
  }

  for (const raw of [
    'file:///etc/passwd',
    'ftp://example.com/x',
    'http://127.0.0.1/',
    'http://localhost:3000/',
    'http://[::1]/',
    'http://user:pass@example.com/',
  ]) {
    assert.throws(() => parseHttpUrl(raw), UnsafeUrlError, raw)
  }

  const url = parseHttpUrl('https://example.com/search?q=墨读')
  assert.equal(url.hostname, 'example.com')
  assert.equal(url.searchParams.get('q'), '墨读')

  // 公网 IPv6 字面量不应被误当成域名去做 DNS 解析。
  const ipv6 = await assertPublicHttpUrl('http://[2606:4700:4700::1111]/')
  assert.equal(ipv6.hostname, '[2606:4700:4700::1111]')
})

test('server：storage 域与 Remote 契约', async () => {
  const { ReaderDomain } = await import('../dist/server/storage.js')
  assert.equal(ReaderDomain.name, 'mo_reader')
  for (const name of [
    'books',
    'chapters',
    'sources',
    'groups',
    'notes',
    'bookmarks',
    'read_records',
    'jobs',
    'subscriptions',
  ]) {
    assert.ok(ReaderDomain.tables[name], name)
  }

  const mod = await import('../dist/server/index.js')
  assert.equal(typeof mod.default, 'function')
  assert.ok(mod.default.inject.includes('storageDomain'))
  assert.ok(mod.REMOTE_METHODS.includes('state'))
  assert.ok(mod.REMOTE_METHODS.includes('searchBooks'))
})

test('client：bundle 可加载并注册 main 与 sidebar', async () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://localhost/' })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  for (const key of [
    'HTMLElement',
    'Element',
    'Node',
    'MutationObserver',
    'SVGElement',
    'DocumentFragment',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ]) {
    if (!(key in globalThis)) {
      Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true })
    }
  }
  // #t205b: JSDOM 不实现 requestAnimationFrame/cancelAnimationFrame(上面的循环拷到的是 undefined)。
  // GPU 应用壳挂载流程(gpu-app-shell 的 twoFrames、FrameScheduler)依赖 rAF;没有 polyfill 时
  // mountGpuAppShell 在 twoFrames 处 reject,homeNoWebgl2 永不置位,「进入书库」入口不会渲染。
  // 这里补 setTimeout 版 polyfill,让无 WebGL2 的错误页 + DOM 入口链路在 JSDOM 里走完整。
  if (typeof globalThis.requestAnimationFrame !== 'function') {
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      value: (callback) => setTimeout(() => callback(Date.now()), 16),
      configurable: true,
    })
  }
  if (typeof globalThis.cancelAnimationFrame !== 'function') {
    Object.defineProperty(globalThis, 'cancelAnimationFrame', {
      value: (handle) => clearTimeout(handle),
      configurable: true,
    })
  }
  // #t205b: JSDOM 无布局引擎,不实现 Element.prototype.scrollIntoView;切到书库视图时
  // App 的 scrollActiveNav 会调它(Vue 会接住并 console.error,留下噪音堆栈)。补 no-op,
  // 真实浏览器里该方法天然存在,测试环境对齐即可。
  if (typeof dom.window.Element.prototype.scrollIntoView !== 'function') {
    dom.window.Element.prototype.scrollIntoView = function scrollIntoView() {}
  }

  let entry = null
  dom.window.__ModuleLoader__ = {
    load(loaded) {
      entry = loaded
    },
  }

  const code = await readFile(new URL('../dist/client/client.js', import.meta.url), 'utf8')
  assert.match(code, /__ModuleLoader__/)
  new Function(code)()

  assert.ok(entry)
  assert.equal(entry.id, '@local/mo-reader')

  const plugin = entry.factory(require)
  assert.equal(typeof plugin.apply, 'function')
  assert.ok(plugin.inject.includes('slots'))

  const registered = []
  let mounts = 0
  const reader = {
    state: async () => ({ ok: true, version: 'test', methods: [] }),
    listSources: async () => ({
      sources: [{ bookSourceUrl: 'https://example.com', bookSourceName: '示例源', enabled: true }],
    }),
    listBooks: async () => ({ books: [] }),
    listBookGroups: async () => ({ groups: [] }),
    listSourceGroups: async () => ({ groups: [] }),
    getSettings: async () => ({ settings: { fontSize: 24, lineSpacing: 1.8 } }),
  }
  const ctx = {
    remote: {
      $mount: async () => {
        mounts += 1
        return async () => {}
      },
    },
    inject(_deps, fn) {
      const inner = {
        remote: { reader },
        layout: {},
        slots: {
          inject(_name, cb) {
            cb()
          },
          register(options, component) {
            registered.push({ options, component })
            return { dispose: async () => {} }
          },
        },
      }
      fn(inner)
      return { dispose: async () => {} }
    },
  }

  const dispose = await plugin.apply(ctx)
  assert.equal(mounts, 1)
  assert.equal(registered.length, 2)
  assert.deepEqual(registered[0].options, { name: 'main', key: 'reader' })
  assert.equal(registered[1].options.name, 'sidebar.panellist')
  assert.equal(registered[1].options.id, 'reader')
  assert.equal(typeof registered[0].component, 'function')

  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const doc = dom.window.document
  const root = createRoot(host)
  try {
    // #t205b: 默认落地 GPU 首页。React 19 的 act 把提交/被动效果推迟到 act resolve 时才统一
    // flush(回调内等待多久都不提交),所以挂载等待必须放在 act 外:act resolve 后错误页已在
    // DOM(JSDOM 无 WebGL2 → 共享错误页是唯一可见视图,ADR-0002 严格支持面),「进入书库」
    // 入口则等 GPU 壳挂载流程(twoFrames)完成后由 Vue 补渲染。
    await act(async () => {
      root.render(createElement(registered[0].component))
    })
    await waitFor(
      () => doc.querySelector('[data-testid="render-error-page"]'),
      'GPU 首页无 WebGL2 错误页应挂载',
    )
    const errPage = doc.querySelector('[data-testid="render-error-page"]')
    assert.ok(errPage, '无 WebGL2 时首页应渲染共享错误页')
    assert.equal(errPage.getAttribute('data-render-error'), 'webgl2-unavailable', '错误页原因应为 webgl2-unavailable')
    assert.equal(errPage.getAttribute('role'), 'alert', '错误页应以 role=alert 宣告')
    const text = doc.body.textContent ?? ''
    assert.match(text, /渲染不可用/, '错误页应含标题「渲染不可用」')
    assert.match(text, /当前浏览器不支持 WebGL2,渲染器无法启动。/, '错误页应含 WebGL2 不可用文案')
    // 旧首页/书库 DOM 不再渲染:旧书库工具条、旧导航、旧壳顶栏/旧壳容器全部缺席。
    assert.equal(doc.querySelector('.mo-shelf-tool-btn'), null, '首页不渲染旧书库工具条')
    assert.equal(doc.querySelectorAll('.mo-nav button').length, 0, '首页不渲染旧导航')
    assert.equal(doc.querySelector('[data-testid="nav-shelf"]'), null, '首页不渲染旧书库导航')
    assert.equal(doc.querySelector('.mo-head'), null, '首页不渲染旧壳顶栏')
    assert.equal(doc.querySelector('.mo-shell'), null, '首页不渲染旧壳容器')
    // 「进入书库」入口存在;点击切换到旧书库(错误页与入口随首页宿主移除)。
    const btn = await waitFor(
      () => doc.querySelector('[data-testid="home-error-shelf"]'),
      '「进入书库」入口应渲染(等 GPU 壳挂载流程完成)',
    )
    assert.equal((btn.textContent ?? '').trim(), '进入书库', '入口按钮文案应为「进入书库」')
    // 视图切换纯 Vue 侧(navTo→watch(view)→旧壳渲染),无 React 更新,不需要 act 包裹。
    btn.click()
    // #t206e:书库路由挂 GPU 场景(jsdom 无 WebGL2,壳渲染不了,但路由宿主 DOM 可见);
    // 旧书库 DOM 已删——断言书库路由隐藏导入 inputs 出现 + 旧书库导航不出现(等价路由切换断言)。
    await waitFor(() => doc.querySelector('[data-testid="shelf-import-input"]'), '进入书库后书库路由隐藏导入 inputs 应出现')
    assert.equal(doc.querySelector('[data-testid="nav-shelf"]'), null, '进入书库后不应出现旧书库导航(旧 DOM 已删)')
    assert.equal(doc.querySelector('[data-testid="render-error-page"]'), null, '离开首页后错误页随首页宿主移除')
    assert.equal(doc.querySelector('[data-testid="home-error-shelf"]'), null, '离开首页后「进入书库」入口移除')
  } finally {
    // #t205b: 无论断言是否通过都清理 React root 与插件——Vue 卸载会清空全部定时器/监听,
    // node --test 才能快速退出(此前断言抛出后未 unmount,pending 句柄吊住测试进程)。
    try {
      await act(async () => root.unmount())
    } catch { /* 清理失败不掩盖原始断言错误 */ }
    try {
      await dispose()
    } catch { /* 清理失败不掩盖原始断言错误 */ }
  }
})
