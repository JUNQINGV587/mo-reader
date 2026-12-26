import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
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

// ---- #194 #215 t215c：音视频已切 GPU 宿主（mountGpuAudioReader / mountGpuVideoReader），
// 旧 DOM 组件（AudioReader.vue / VideoReader.vue / MediaControls.vue）删除，符号与类名清零。

test('#t215c 旧音视频 DOM 组件文件已删除', () => {
  for (const f of ['AudioReader.vue', 'VideoReader.vue', 'MediaControls.vue']) {
    assert.ok(
      !existsSync(fileURLToPath(new URL(`../src/web/reader/${f}`, import.meta.url))),
      `src/web/reader/${f} 应已删除`,
    )
  }
})

test('#t215c App.vue 不再 import/渲染旧音视频组件', () => {
  // 只禁活引用（import 语句与组件标签）；溯源注释提及旧文件名允许（与 t212a/t213c/t214c 注释风格一致）。
  assert.doesNotMatch(APP_VUE_SOURCE, /import\s+\w+\s+from\s+['"][^'"]*AudioReader\.vue['"]/)
  assert.doesNotMatch(APP_VUE_SOURCE, /import\s+\w+\s+from\s+['"][^'"]*VideoReader\.vue['"]/)
  assert.doesNotMatch(APP_VUE_SOURCE, /import\s+\w+\s+from\s+['"][^'"]*MediaControls\.vue['"]/)
  assert.doesNotMatch(TEMPLATE, /<AudioReader[\s/>]/)
  assert.doesNotMatch(TEMPLATE, /<VideoReader[\s/>]/)
  assert.doesNotMatch(TEMPLATE, /<MediaControls[\s/>]/)
})

test('#t215c App.vue 有两个 GPU 音视频宿主（分支条件不含 gpu）', () => {
  for (const [kind, testid, refName] of [
    ['audio', 'gpu-audio-host', 'gpuAudioHost'],
    ['video', 'gpu-video-host', 'gpuVideoHost'],
  ]) {
    assert.match(
      TEMPLATE,
      new RegExp(
        `v-else-if="readerKind === '${kind}'"[^>]*ref="${refName}"[^>]*data-testid="${testid}"`,
      ),
      `应有 GPU ${kind} 宿主（v-else-if="readerKind === '${kind}'" + ref="${refName}" + data-testid="${testid}"）`,
    )
  }
})

test('#t215c App.vue 引入 GPU 音视频控制器并有挂载 watch', () => {
  assert.match(APP_VUE_SOURCE, /import \{ mountGpuAudioReader \} from '\.\.\/reader\/gpu-audio-reader'/)
  assert.match(APP_VUE_SOURCE, /import \{ mountGpuVideoReader \} from '\.\.\/reader\/gpu-video-reader'/)
  assert.match(APP_VUE_SOURCE, /const gpuAudioActive = computed/)
  assert.match(APP_VUE_SOURCE, /const gpuVideoActive = computed/)
})

test('#t215c hls.js 仅被两个 GPU 控制器 import（web 侧）', () => {
  const webRoot = fileURLToPath(new URL('../src/web', import.meta.url))
  const hits = []
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name)
      if (ent.isDirectory()) walk(p)
      else if (/\.(ts|vue)$/.test(ent.name)) {
        if (/from\s+['"]hls\.js['"]/.test(readFileSync(p, 'utf8'))) hits.push(p)
      }
    }
  }
  walk(webRoot)
  const rel = hits.map((p) => relative(webRoot, p).split(/[\\/]/).join('/')).sort()
  assert.deepEqual(rel, ['reader/gpu-audio-reader.ts', 'reader/gpu-video-reader.ts'])
})

test('#t215c App.vue 无旧音视频组件类名残留', () => {
  for (const cls of ['mo-audio', 'mo-video', 'mo-controls']) {
    assert.doesNotMatch(TEMPLATE, new RegExp(`class="${cls}[" ]`))
    assert.doesNotMatch(STYLES, new RegExp(`\\.${cls}[-\\s{.,:]`))
  }
})
