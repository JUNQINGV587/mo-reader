import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// #194 #212 t212a 第二期收口静态验收：
// 旧应用壳（旧头/旧导航/旧页面容器）死 DOM、死符号与死 CSS 已删除；
// App.vue 容器层只剩 GPU 壳宿主（9 壳路由）+ 阅读区（mo-shell）+ 弹层/隐藏输入。
// 纯文本断言：期望值取自删除后的契约，非自算。
const APP_VUE_SOURCE = readFileSync(
  fileURLToPath(new URL('../src/web/app/App.vue', import.meta.url)),
  'utf8',
)
const styleAt = APP_VUE_SOURCE.indexOf('<style')
assert.notEqual(styleAt, -1, 'App.vue 应有 style 区')
const TEMPLATE = APP_VUE_SOURCE.slice(0, styleAt)
const STYLES = APP_VUE_SOURCE.slice(styleAt)

test('#t212a App.vue:旧头/旧导航 DOM 与死符号已删', () => {
  // 旧头（mo-head/mo-brand/mo-head-side/mo-head-search/mo-status/mo-version/refresh）
  assert.doesNotMatch(TEMPLATE, /<header class="mo-head"/)
  assert.doesNotMatch(TEMPLATE, /class="mo-head-side"/)
  assert.doesNotMatch(TEMPLATE, /class="mo-brand"/)
  // 旧导航（mo-nav，含 aria-label 与 4 个 nav-* 按钮）
  assert.doesNotMatch(TEMPLATE, /class="mo-nav"/)
  assert.doesNotMatch(TEMPLATE, /aria-label="主要页面"/)
  // 只服务旧头/旧导航的死符号
  assert.doesNotMatch(APP_VUE_SOURCE, /PAGE_TITLES/)
  assert.doesNotMatch(APP_VUE_SOURCE, /pageTitle/)
  assert.doesNotMatch(APP_VUE_SOURCE, /brandLabel/)
  assert.doesNotMatch(APP_VUE_SOURCE, /scrollActiveNav/)
  assert.doesNotMatch(APP_VUE_SOURCE, /navOn\(/)
})

test('#t212a App.vue:mo-shell 仅 reader 渲染', () => {
  // 9 壳路由由 GPU 宿主接管后，旧壳容器只剩阅读页一个宿主。
  const shellCond = TEMPLATE.match(/<div v-if="([^"]*)" class="mo-shell"/)
  assert.ok(shellCond, 'mo-shell 容器应存在')
  assert.equal(shellCond[1], "view === 'reader'")
})

test('#t212a App.vue:9 壳路由只挂 GPU 壳宿主', () => {
  assert.match(
    TEMPLATE,
    /v-if="view === 'home' \|\| view === 'shelf' \|\| view === 'detail' \|\| view === 'search' \|\| view === 'explore' \|\| view === 'sources' \|\| view === 'rss' \|\| view === 'profile' \|\| view === 'storage'"/,
  )
})

test('#t212a App.vue:无「旧 DOM 默认、GPU 可选」的 gpu 开关', () => {
  // 模板内所有含 gpu 的 v-if/v-else-if 条件只允许两种：
  // ① GPU 文字阅读宿主 v-if="gpuTextActive"；② 阅读区旧 chrome 的降级门控 …!gpuTextActive。
  const gpuConds = [...TEMPLATE.matchAll(/v-(?:if|else-if)="([^"]*gpu[^"]*)"/g)].map((m) => m[1])
  assert.ok(gpuConds.includes('gpuTextActive'), 'GPU 文字阅读宿主应存在')
  for (const c of gpuConds) {
    assert.ok(
      c === 'gpuTextActive' || c.endsWith('!gpuTextActive'),
      `出现越界 gpu 开关: v-if="${c}"`,
    )
  }
})

test('#t212a App.vue:旧页面容器已删', () => {
  // 旧 pane/home/shelf/detail/profile/sources 容器类不得再出现在模板里
  // （mo-home-error-shelf 是活的 WebGL2 降级按钮，class="mo-home-error-shelf" 不匹配 class="mo-home"）。
  for (const cls of ['mo-pane', 'mo-home', 'mo-shelf', 'mo-detail-pane', 'mo-profile', 'mo-sources']) {
    assert.doesNotMatch(
      TEMPLATE,
      new RegExp(`class="${cls}[" ]`),
      `模板仍残留旧容器 class="${cls}"`,
    )
  }
})

test('#t212a App.vue:只服务旧头/旧导航的死 CSS 已删', () => {
  assert.doesNotMatch(STYLES, /\.mo-head/)
  assert.doesNotMatch(STYLES, /\.mo-nav/)
  assert.doesNotMatch(STYLES, /\.mo-brand/)
  assert.doesNotMatch(STYLES, /\.mo-status/)
  assert.doesNotMatch(STYLES, /\.mo-version/)
  assert.doesNotMatch(STYLES, /--mo-head-h/)
})

test('#t212a App.vue:活的降级按钮 CSS 保留', () => {
  // home-error-shelf 按钮（view==='home'|'detail' 且 homeNoWebgl2）仍依赖该规则。
  assert.match(STYLES, /\.mo-home-error-shelf/)
  assert.match(TEMPLATE, /data-testid="home-error-shelf"/)
})
