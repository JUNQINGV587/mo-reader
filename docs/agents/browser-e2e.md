# 浏览器 E2E 验收(#195 真实浏览器验收缝与旧版基线;#196 共享 WebGL2 渲染器验收缝;#197 文字排版/命中/重排引擎验收缝;#198 控件库验收缝;#199b 原生输入叠层验收缝;#200b5 阅读主场景性能验收缝)

## 这是什么

`test/e2e/` 用 Playwright 在**真实浏览器**(Chromium / WebKit / Firefox)里加载插件的
**构建产物** `dist/client/client.js`,复现 DSH 生产加载路径,驱动用户操作并断言可见结果;
首次运行生成基线,之后运行与基线对比——验收脚本可重复产生基线结果。

```bash
npm run test:e2e                # 三个浏览器全跑(需先 npm run build)
node test/e2e/run.mjs --browsers=chromium          # 只跑一个引擎
node test/e2e/run.mjs --only=reader-select-copy    # 只跑指定用例
node test/e2e/run.mjs --update                     # 增量追加基线(旧条目/旧截图不覆盖)
PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs  # 浏览器不在默认缓存位置时
```

退出码:0 = 全部通过或如实记录;1 = 出现非预期失败或基线漂移。

## 测试主机(test/e2e/host/)

不起 DSH 服务端。`server.mjs` 是一个本地静态服务,复刻插件在 DSH 里的加载缝:

- `index.html` 提供两个挂载槽(`#main-root` / `#sidebar-root`)并注入
  `window.__ModuleLoader__`(`host-boot.js`)——与 DSH 生产完全一致的
  `load(desc)` 注册 / `import(id)` 物化语义;
- `/client.js` 直接服务 `dist/client/client.js`(构建产物原样,不重打包);
  它外部的 `react` / `react-dom` / `react-dom/client` / `zod` 由 `vendor.mjs`
  用 esbuild 从仓库 node_modules 打成 `window.__MO_VENDOR__`;
- `/host/host-main.mjs` 复刻 DSH 的注入流程:物化 `@local/mo-reader` →
  校验 `plugin.apply` → 构造 slots / layout / remote(远程方法全部由
  `mock-data.mjs` 的内存实现应答,并记录每次调用)→ `plugin.apply(ctx)` →
  挂载主组件与 sidebar 面板;
- `/media/` 提供种子素材:3 张生成的 PNG(漫画)、WAV(音频,生成);
  WebM 视频用 Chromium 自己的 `recordVideo` 录一段 2s canvas 动画生成
  (环境里的 ffmpeg 是 Playwright 极简构建——只有 vp9 编码、无解码器、无 lavfi,
  无法命令行合成;录不出来时视频用例如实失败,不伪造素材);
- 字体:仓库环境存在的 DejaVuSans.ttf 作为「自定义字体」mock 数据源;
  `test/fixtures/cjk-subset.otf`(68 个 BMP 码位的 CJK 子集)经 `/fonts/cjk-subset.otf`
  服务,供 #197 `text-custom-font` 用例走 FontFace 加载。

种子数据(书库《三体》3 章文本 / 漫画·测试 / 有声·测试 / 视频·测试 / PDF·本地、
书源、订阅源、设置、存储用量、getPinyinMap 注音表、about 信息)见
`test/e2e/host/mock-data.mjs`;mock 只实现验收面需要的契约,不做真实后端。

## 用例与断言面(32 个)

| 用例 | 断言 |
| --- | --- |
| boot-shelf | 加载后书库出现种子书、侧栏注册「墨读」面板 |
| nav-pages | 发现/订阅/我的/书源/存储 页面可导航、语义正确 |
| detail-toc | 书籍详情显示作者/章节数 |
| reader-text | 文本阅读器渲染正文(含 emoji) |
| reader-select-copy | 鼠标拖选产生非空选区 → 出现 mark-bar → 点复制写入剪贴板桩,内容含选中文本 |
| reader-settings-typography | 字号/行距/左距滑块改变 `--mo-*` 变量与计算样式;字型 serif 切换字体栈 |
| reader-settings-theme | 米黄主题改变背景;「纸书」预设背景=#fbfbf8、字号=17px |
| reader-pinyin | 勾选拼音注音后渲染 `ruby rt`,注音含「黑→hēi」 |
| reader-custom-font | 字体下拉列出自定义字体,选择后 FontFace 生效(环境无字体文件时如实失败) |
| reader-comic | 漫画阅读器渲染 `<img>` 且加载完成 |
| reader-audio | 音频阅读器渲染 `<audio>`,src 指向 mock 音频;播放尝试结果如实记录 |
| reader-video | 视频阅读器渲染 `<video>`(环境无 ffmpeg 生成 mp4 时如实失败) |
| reader-pdf-original | **known-fail**:当前构建无本地 PDF 可加载,原版 PDF 路径不启用 |
| webgl2-render-path | **known-fail**:断言 WebGL2 canvas 存在;#184 后统一 DOM 渲染,如实失败记录旧 DOM 现状 |
| perf-sample | Performance API 采样帧时间/长任务,随用例落盘 |
| renderer-single-canvas | #196:全页唯一 canvas、单 WebGL2 上下文(generation=1、切换场景上下文对象同一);宿主改尺寸 backing 随 dpr |
| renderer-scenes-input | #196:shapes 场景图元 readPixels 精确取色(红/蓝/黄);点击/移动/滚轮/键盘到达场景且坐标映射正确;texture 场景纹理上传、缓存复用不重传、场景卸载重挂计数 |
| renderer-no-webgl2 | #196:独立页面把 getContext('webgl2') 桩成 null → 错误页(data-render-error=webgl2-unavailable)、无画布、不排帧、无回退 |
| renderer-context-loss | #196:WEBGL_lose_context 注入丢失 → 恢复 → 资源重建+纹理重传+回到当前场景;再丢失不恢复 → 超时 → 错误页(context-lost-unrecoverable) |
| renderer-static-no-redraw | #196:静态场景帧数稳定后 rAF 自停;requestFrame 恰重画一帧再自停;pulse 动画期连续排帧、结束后自停;dt 样本合理 |
| text-multilang | #197:简繁中文/拉丁/数字/标点/emoji/拼音同场,missingGlyphs=0、行/字形/拼音数据合理、画布有真实墨迹像素(网格采样) |
| text-custom-font | #197:FontFace 加载 /fonts/cjk-subset.otf → 字体族注册生效、document.fonts.check 覆盖样张、字形归属计数 >0、子集外字符回退字体栈无缺字、有像素 |
| text-theme | #197:昼/夜两主题纸色字色切换 + 字号/行高/段距/限宽变更后几何更新正确(版心宽、行数变化、同点像素随配置变化) |
| text-scroll-perf | #197:300 段长文连续滚动 ≥5s(剔首 1s 预热),p95 帧间隔 ≤33ms、无 >50ms longtask,记录实际采样值;停止后 rAF 自停不回归 |
| controls-gallery | #198:唯一画布 + 控件墨迹像素;语义集合角色/状态/边界齐全;Tab 焦点 + 焦点环、Enter/Space 激活弹 toast、弹窗开合(modal 语义)、页签切换 selected 同步、toast alert 语义、列表拖动偏移增大 |
| controls-scroll-perf | #198:滚轮滚动偏移增大;≥5s 指针拖动采样 p95 帧间隔 ≤33ms、无 >50ms longtask;滚动期间布局次数不增长、可见项窗口化受限;停止后停帧不回归 |
| controls-theme-image | #198:封面/大图 loaded、坏地址 error 占位;纹理缓存 entries≤30(复用不重传);图片非纸色、角像素=主题纸色;light→sepia→dark 无旧主题残留 |
| semantic-dom-layer | #199a:语义容器 opacity:0/pointer-events:none(非 display/visibility/aria-hidden)、canvas role=application;registry↔DOM 节点一一对应(增/改/删、无重复);角色映射(button/tab/tablist/list/listitem/grid/gridcell/alert/img)与 ARIA 状态(disabled/selected/busy/invalid/modal);节点几何对齐语义矩形 ≤1px;不拦截 canvas 指针(elementFromPoint 仍 canvas)、角像素=纸色(不改截图);列表滚动窗口化 DOM 随 registry 增删;弹窗开/关节点同步 + aria-activedescendant 随焦点;toast 出现/过期清除;无 WebGL2 引擎走错误页且无语义节点残留 |
| semantic-keyboard-arrows | #199a:Tab 落首个可用按钮;方向键每步与几何 oracle(rect 中心最近候选)精确一致;禁用按钮永不被聚焦;无候选保持不动;Enter 开弹窗焦点入弹窗、四方向游走不越出弹窗、Esc 恢复原焦点且 dlg 节点清除;Space 激活/Tab 顺序无回归;data-focused 与 aria-activedescendant 同焦点同步;无 WebGL2 引擎走错误页且无语义节点残留 |
| native-input-layer | #199b:controls-smoke 默认 0 原生字段;开启后真实 input/textarea/select 叠层——字段数/几何(±1.5px)/data-native-field/aria-label/宿主容器内且语义容器外/不进语义集合;真实键入中文+选区(focus/input 事件、selectionStart/End);textarea 换行与 select 事件(setSelectionRange);selectOption 改值 + change 事件 + 三选项标签;Tab 焦点序;nativeFocus 可编程聚焦 + blur/focus 事件;关闭→0 字段 + 叠层移除;重开恢复默认值;无 WebGL2 引擎走错误页分支且无原生字段 |
| native-ime-clipboard | #199b:chromium 走 CDP IME 真实组合(imeSetComposition→compositionstart/update 带 data、composing=true;insertText 提交→compositionend、最终值);webkit 走 keyboard.insertText 真实输入 + 合成 CompositionEvent 序列(start/update/end 事件 data/composing 断言);copy 事件携带选区文本、paste 事件携带 clipboardData 文本且不 preventDefault;真实剪贴板往返(chromium grantPermissions + Ctrl+C/Ctrl+V,不可用时如实记录不判失败);无 WebGL2 引擎走错误页分支 |
| reader-scene-perf | #200b5:单章 320 段长文(布局高度 >8000px 不触底)ready 后 perfStart 采样,页面内 rAF 循环每帧 scrollBy(4) 连续 ≥6s(剔首 1s 预热);断言帧数 ≥60、p95 帧间隔 ≤33ms、无 >50ms longtask、scrollTop 前进;采样与滚动结束后 frameCount 700ms 内不再增长;实际采样值记入用例日志与基线;无 WebGL2 引擎走既有 reader 错误页 guard 如实通过;无截图 |

## 共享 WebGL2 渲染器验收缝(#196)

渲染底座在 `src/web/render/**`(术语见 `src/web/render/GLOSSARY.md`,架构见
`docs/adr/0002-webgl2-only-rendering.md`):单画布、单 WebGL2 上下文,场景在其中切换;
基础图元/纹理缓存/rAF 时间差调度(静态不重绘)/输入分发/DPI/上下文丢失恢复/错误页。
**产品页面与阅读器未迁移**(仍为 DOM 路径),本卡只加底座与最小验收场景。

- 验收场景页:`test/e2e/host/render-smoke.html` 加载 `dist/client/render-smoke.js`
  (`npm run build:smoke`:esbuild 独立打包 `src/web/render/smoke.ts`,不进产品包;
  已链入 `npm run build`)。页面暴露 `window.__SMOKE__` 测试 API:
  `state()/switchScene()/samplePixel()/inputLog()/dtSamples()/setHostSize()/
  pulse()/requestFrame()/loseContext()/restoreContext()/contextIsStable()`。
- 三引擎行为(如实):chromium/webkit 真实渲染——图元用 `readPixels` 取精确颜色断言;
  本容器 headless **firefox 拿不到任何 WebGL**(环境事实,连 WebGL1 都是 null),
  5 个用例走严格支持面分支:断言 `no-webgl2` 状态 + 错误页 + 无画布 + 不排帧,不隐藏。
- no-webgl2 验证方式:独立新页面 `addInitScript` 把 `HTMLCanvasElement.prototype.getContext`
  对 `'webgl2'` 桩成 null(先于页面脚本生效),三引擎同一路径;断言错误页是唯一可见视图、
  `data-render-error="webgl2-unavailable"`、canvas 数 0、frameCount 0。
- context-loss 验证方式:`WEBGL_lose_context` 扩展注入丢失(smoke 设
  `contextLossTimeoutMs:1200`);第一段 lose→restore:断言状态 ready、contextGeneration 递增、
  纹理 uploads 递增(懒重传)、绿条与纹理 texel 重画、画布数仍 1;第二段 lose 不 restore:
  断言进入 `unrecoverable` + 错误页 `data-render-error="context-lost-unrecoverable"`。
  firefox 无 WebGL2,丢失/恢复路径不可发生,断言错误页如实。
- 纯模块单测:`test/render-core.test.js`(mat3 矩阵/投影、客户坐标映射、FrameScheduler
  假时钟驱动:合并排帧/静态自停/动画续排/dt 钳制)——node 24 类型剥离直引 .ts,不需浏览器。

## 文字排版/命中/重排引擎验收缝(#197)

排版核心在 `src/core/reader/text-layout.ts`(纯函数、无 DOM,字体度量/整形注入),
浏览器侧在 `src/web/render/text-*.ts`(字体管理/字形图集/文字场景):可见文字只经
WebGL2 纹理 quad 绘制,Canvas2D 仅离屏测量/光栅化,不做 DOM 排版、不做可见回退。

- 验收场景页:`test/e2e/host/text-smoke.html` 加载 `dist/client/text-smoke.js`
  (`npm run build:text`:esbuild 独立打包 `src/web/render/text-smoke.ts`,不进产品包;
  已链入 `npm run build`;同脚本另打 `src/web/render/text-atlas.ts` →
  `dist/test/text-atlas.js` 供 `test/text-render.test.js` 在 node 下测纯函数)。
  页面暴露 `window.__TEXTSMOKE__` 测试 API:`state()/loadCustomFont()/fontsCheck()/
  applyConfig()/setTheme()/loadLongText()/startScroll()/stopScroll()/perf.start()/
  perf.read()/samplePixel()/requestFrame()/setHostSize()/destroy()`。
- 字形图集:shelf 打包(1024 宽,超高/装不下 → 2048 重打,再不行抛错走渲染器错误页),
  源是脱离 DOM 的离屏 canvas,经共享 TextureCache 上传(上下文丢失后按代懒重传,源不丢);
  字色烧进图集,主题切换 = 重建图集。
- 缺字策略:按字体栈光栅化后与 U+FFFF 哨兵逐像素比对(同字号同栈、墨迹盒一致才比),
  `state().missingGlyphs/missingClusters` 可检测;可见 quad 仍是栈回退的 notdef 盒,不静默空白。
- 自定义字体:FontFace 注册成功才入字体栈(`[自定义, Noto Sans CJK SC, Noto Color Emoji,
  DejaVu Sans, sans-serif]`);归属经 `document.fonts.check` 逐簇判定(测试注入固定样张字)。
- 三引擎行为(如实):chromium/webkit 真实渲染;headless firefox 无 WebGL2(环境事实,
  同 #196),4 个 text-* 用例走严格支持面分支:断言 `no-webgl2` 状态 + 错误页,不新增 known-fail。
- 性能判据:`text-scroll-perf` 断言 p95 帧间隔 ≤33ms、无 >50ms longtask,实际采样值记入
  用例日志与基线(全站真机 p95≤1 帧判据留 #204);静态停帧口径与 #196 相同(停止后自停)。
- 纯模块单测:`test/text-layout.test.js`(断行/避头尾/标点压缩/emoji 簇/拼音/命中/选区/
  句段/重锚/越界)与 `test/text-render.test.js`(packShelf/glyphKey/buildTextQuads 顶点几何)
  ——node --test 直引 dist 编译产物,无 jsdom/Canvas 依赖。

## 控件库验收缝(#198)

控件库在 `src/web/render/ui-*.ts`(纯 canvas 绘制控件,无 DOM/Canvas2D 可见回退):
按钮/页签/列表/网格/弹窗/提示(toast)/加载/空/错误占位、图标、图片等比 cover 裁切与
TextureCache 复用、主题令牌(light/sepia/dark,唯一颜色来源,沿用 App.vue 的 --mo-* 令牌)、
虚拟化滚动容器(滚轮惯性/拖动 1:1/橡皮筋/弹簧回位)、画布内键盘焦点模型(Tab 顺序/模态焦点栈)。
语义树只写 SemanticRegistry(`ui-semantic.ts`)供 #199 与验收消费;#199 的 DOM 语义层/原生输入/IME 不在本卡。

- 验收场景页:`test/e2e/host/controls-smoke.html` 加载 `dist/client/controls-smoke.js`
  (`npm run build:controls`:esbuild 独立打包 `src/web/render/controls-smoke.ts`,不进产品包;
  已链入 `npm run build`)。页面暴露 `window.__CONTROLS__` 测试 API:`state()/semantic()/rects()/
  semanticDom()/preloadImages()/samplePixel()/setTheme()/inkStats()/perf.start()/perf.read()`。
- mock 素材(server.mjs 新增):`cover-large.png`(1200×1600,等比 cover 裁切 + 大图纹理上传)、
  `broken.png`(非法 PNG 字节 → 解码失败 → 错误占位,不伪造成功)。
- 三引擎行为(如实):chromium/webkit 真实渲染;headless **firefox 拿不到任何 WebGL**(环境事实,
  同 #196/#197),3 个 controls-* 用例走严格支持面分支:断言 `no-webgl2` 状态 + 错误页 + 无画布,
  不新增 known-fail。
- 用例计数(2026-12-19,#198 收尾后):三引擎各跑同一套 27 用例,均 `pass=25 known-fail=2 fail=0`
  (known-fail = reader-pdf-original、webgl2-render-path,如实缺口)。controls-scroll-perf 实际采样:
  chromium p50 22.3 / p95 27.5 / max 30.2ms(258 帧,0 长任务),webkit p50 16.0 / p95 17.0 / max 22.0ms(292 帧,0 长任务)。
- 渲染底座扩展(同卡增量,均改既有文件):`RenderScene.onInputPrevent`(画布内 Tab 焦点不带出画布)、
  `RenderInputEvent.keydown.shiftKey`、text-atlas 按「字号|颜色」分组打图集、texture-cache 图片解码路径。
- 纯模块单测:`test/controls-*.test.js` 7 个文件(焦点模型/命中测试 44px tap/cover 裁切与图片相位/
  滚动物理/语义注册表/主题令牌/语义窗口化同步回归),node --test 直引 .ts,无 jsdom/Canvas 依赖。
  其中 controls-window-sync 覆盖 controls-scroll-perf 长任务的两项修复:SemanticRegistry.batch
  (每帧窗口写入合并为至多一次通知)与增量窗口同步(只移除离开窗口的条目)。

## 语义 DOM 层与方向键验收缝(#199a)

不可见 DOM 语义层在 `src/web/render/semantic-dom.ts`:订阅 `SemanticRegistry.onChange`,
把 registry 节点逐一镜像成真实 DOM 节点(容器 `#mo-semantic-dom` + 每节点
`data-semantic-id`/DOM id = SemanticNode.id),读屏与 role/aria 查询可触达 canvas 内控件语义。

- 不可见性硬约束:容器与节点 `opacity:0` + `pointer-events:none`;**绝不**用
  `display:none`/`visibility:hidden`/`aria-hidden`(会逐出无障碍树);不拦截 canvas 指针事件、
  不改变截图像素(`semantic-dom-layer` 用 elementFromPoint + 角像素断言)。
- 同步:增/改/删与 registry 一致(列表/网格窗口化滚动进出、弹窗开关、toast 过期都不留陈旧节点);
  节点几何 left/top/width/height 与 SemanticRect 一一对齐(约 1px);无边界的节点(toast)不定位。
- 角色映射:button/tablist/tab/list/listitem/grid 同名,griditem→gridcell,image/icon→img,
  dialog/alert/status 同名,heading 同名,scrollbox→group。状态映射:disabled→aria-disabled、
  selected→aria-selected、expanded→aria-expanded、checked→aria-checked、busy→aria-busy、
  error→aria-invalid、modal→aria-modal;focused 不是 ARIA 状态,落 `data-focused`。
- canvas 侧:`role="application"` + `aria-label`;聚焦时 `aria-activedescendant` 指向当前焦点
  节点 id,无焦点移除。生命周期:随场景 mount 创建、unmount 销毁;无 WebGL2 错误页路径下
  场景从不激活 → 语义层从不创建,天然无残留。
- 方向键空间导航(`ui-focus.ts navigateFocus` + `ui-controls.ts` keydown):按语义 rect 中心
  在方向半平面内找 `primary + |perpendicular|` 最小候选,跳过 disabled/不可聚焦项;
  无候选保持不动;弹窗打开时焦点环只剩弹窗项 → 不越出弹窗。Tab 顺序/焦点环/focused 状态/
  DOM data-focused/aria-activedescendant 五处同步;Enter/Space/Esc 既有行为不回归。
- 测试查询口:`window.__CONTROLS__.semanticDom()` 直接读真实 DOM(容器计算样式/节点属性/
  canvas aria),`null` 容器 = 层未创建;几何 oracle 在 `run.mjs` 测试侧独立复算最近候选。
- 纯模块单测:`test/controls-arrow-nav.test.js`(方向键导航 9 例 + 语义层同步 4 例,
  node --test 直引 .ts,无 jsdom/Canvas 依赖)。
- 用例计数(2026-12-19,#199a 收尾后):三引擎各跑同一套 29 用例,均 `pass=27 known-fail=2 fail=0`
  (known-fail 仍为 reader-pdf-original、webgl2-render-path);firefox 无 WebGL2 →
  两个 semantic-* 用例走错误页分支(断言错误页 + 无语义节点残留),chromium/webkit 走完整语义断言。
- 原生输入框/文本域/下拉/IME/选区/复制粘贴留待下一卡(t199b),本卡不实现(见下节)。

## 原生输入叠层与 IME 验收缝(#199b)

原生输入叠层在 `src/web/render/native-input.ts`(`NativeInputLayer`):真实
`<input>/<textarea>/<select>` 元素 absolute 叠在画布上,只承担原生输入/IME/选区/剪贴板,
正文仍全部由 WebGL2 绘制。字段几何 = 宿主坐标系 CSS px;样式全部来自 UiTokens
(纸色/墨色/描边/圆角/字号/44px 触控基准),不硬编码主题色;任何事件都不 preventDefault
(浏览器原生 IME 候选窗、光标、选区、粘贴默认行为全部保留);字段不进 SemanticRegistry
(避免语义层复制 ghost 节点)。

- 包装元素 `[data-native-input-layer]`(pointer-events:none),每字段
  `data-native-field=<id>`、稳定 DOM id(`nativeFieldDomId` 消毒 + `mo-native-` 前缀)、
  `aria-label` = 字段 name;字段 pointer-events:auto。
- 事件记录(`NativeFieldEventRecord`):fieldId/type/value/selectionStart/selectionEnd/
  composing/data(copy/cut 为选区文本,paste 为 clipboardData text/plain);类型覆盖
  input/change/focus/blur/select/compositionstart/update/end/copy/cut/paste;
  环形日志(缺省 200 条)。
- 组合输入保护(`shouldAdoptExternalValue`):composing 期间绝不外部覆盖;聚焦期间不覆盖
  (保光标/选区);值相同不写。compositionend 后提交最终值。
- 验收场景:复用 `controls-smoke.html`(`window.__CONTROLS__` 新增
  `setNativeDemo(enabled)/nativeFields()/nativeEvents()/nativeFocus(id)`;
  默认关闭 = 0 原生字段,产品面零影响;开启 = 3 个演示字段:input「书名输入」/
  textarea「备注输入」/select「主题选择」light/sepia/dark)。
- IME 验证(如实按引擎能力):chromium 走 CDP `Input.imeSetComposition`/`Input.insertText`
  真实组合( compositionstart/update data、composing、insertText 替换组合文本);
  webkit 走 `keyboard.insertText`(需真实 click 聚焦)+ 同 evaluate 内合成
  CompositionEvent 序列断言事件 data/composing;两引擎都断言事件序列与最终值,不伪造。
- 剪贴板验证:合成 ClipboardEvent(带 DataTransfer)断言 copy/paste 事件 data 与
  `defaultPrevented=false`;chromium 真实往返经 `context.grantPermissions`
  (clipboard-read/write)+ Ctrl+C/Ctrl+V + `navigator.clipboard.readText()`,
  环境不允许时如实记录不判失败(webkit 剪贴板权限 headless 下不稳定)。
- 三引擎行为(如实):chromium/webkit 真实叠层;headless **firefox 无 WebGL2**(环境事实,
  同 #196–#199a),两个 native-* 用例走错误页分支:断言错误页 + 0 原生字段 + 叠层不存在。
- 纯模块单测:`test/native-input.test.js`(DOM id 消毒/触控基准高度/选区规整/
  外部值采纳策略/选项键/字段差分/令牌样式,node --test + resolve hook 直引 .ts,
  无 jsdom/Canvas 依赖)。
- 用例计数(2026-12-19,#199b 收尾后):三引擎各跑同一套 31 用例,均 `pass=29 known-fail=2 fail=0`
  (known-fail 仍为 reader-pdf-original、webgl2-render-path);旧 27 用例结果与截图零变化。

## 阅读主场景性能验收缝(#200b5)

阅读主场景(ReaderScene,`src/web/render/reader-scene.ts`,#200a–b4 已落地)的性能 E2E
是用例 `reader-scene-perf`:单章 320 段长文(order 单章、startChapter、无加载延迟,
布局高度 >8000px 保证连续滚动不触底),ready 后开始采样。

- 采样方法:`src/web/render/reader-smoke.ts` 测试缝 `perfStart()` 起 rAF 帧时间戳循环 +
  PerformanceObserver longtask(带 startTime,口径同 #197 `text-smoke.ts`);页面内 rAF
  循环每帧 `scrollBy(4)` 持续 ≥6s 确保 scrollTop 前进;`perfRead(1000)` 剔除前 1s 预热
  帧与 longtask 并停止采样循环(重复调用安全)。
- 判据:采样帧数 ≥60、p95 帧间隔 ≤33ms、无 >50ms longtask、scrollTop 前进;实际采样值
  记入用例日志与基线(全站真机 p95≤1 帧判据仍留 #204 的既有口径,本用例不设门禁)。
- 停帧断言:采样与滚动结束后 `state().frameCount`(renderer 帧计数,无 renderer/无
  WebGL2 为 0,既有字段口径不变)在 700ms 内不再增长(静态不重绘,口径同 #196/#197/#198)。
- 三引擎行为(如实):chromium/webkit 真实采样;headless firefox 无 WebGL2(环境事实,
  同 #196–#199),走既有 reader 错误页 guard 如实通过,不新增 known-fail;本用例无截图。

## 基线语义

- 首次运行(或 `--update`)把每个浏览器每个用例的结果写入
  `test/e2e/baseline/<browser>/`:`results.json`(状态、耗时、控制台错误、
  语义快照 `body` 文本、元素计数、面板清单、Performance 采样)+ `screenshots/*.png`。
- **#199b 起 `--update` 为增量追加**:基线里已存在的用例条目原样保留(不用本次
  耗时/快照覆盖),只追加基线里不存在的新条目;`screenshots/` 只复制基线里不存在的
  新截图,旧截图不删除、不覆盖。因此全量 `--update` 可重复执行,旧用例的结果条目与
  截图零变化。重建基线(含 known-fail 缺口被填上、要刷新旧条目时)手动删
  `test/e2e/baseline/<browser>/` 后再跑 `--update`;不新增依赖/开关。
- 之后运行做对比:用例状态必须一致;pass 用例的语义快照(body 文本)必须逐字一致;
  Performance 数值只记录不比对(帧时间受机器负载影响,不做门禁)。
- 截图与语义快照一起看:语义快照抓「内容/结构漂移」,截图供人眼对照。
- **known-fail** 用例:失败 = 缺口仍在(如实记录,不算败);通过 = 缺口被填上
  (`gap-closed`),运行以 exit 1 提醒复核基线。
- 任何 normal 用例失败、引擎启动失败或基线漂移 → exit 1。

## 已知限制(如实)

1. **无真实 DSH 服务端**:远程方法走内存 mock,验的是「插件在真实浏览器里
   加载构建产物并正确驱动 UI」这条缝,不是服务端实现。
2. **产品页 WebGL2 渲染路径未迁移**:#184 之后文本阅读统一为 DOM(ScrollReader/CanvasReader
   均为 DOM/canvas2D);#196 落地了共享 WebGL2 渲染底座(`src/web/render/**`,经
   `renderer-*` 用例验收),但产品页面/阅读器尚未迁移到该底座,`webgl2-render-path`
   用例按当前现状设计为如实失败。
3. **PDF 原版不可达**:mock 的 `getLocalPdfStatus` 返回 `available=false`,
   PDF 回落文本模式;原版 pdfjs 渲染路径(依赖 `./pdf.worker.mjs`,宿主未服务该
   静态文件)如实记录为缺口。
4. **视频取决于 Chromium 录制**:视频素材由 Chromium `recordVideo` 现场录制;
   录制不可用时 `reader-video` 如实失败,不伪造素材。
5. **浏览器引擎可用性**:三个引擎都需要本机已安装(见
   `PLAYWRIGHT_BROWSERS_PATH`);引擎缺失时记 `engine-launch` 失败并继续其他引擎。
6. **「限宽」无独立控件**:issue 基线清单里的「限宽」在当前构建没有对应设置
   (排版设置只有字号/行距/段距/字距/左距/右距/上距滑块,阅读器内容无 max-width);
   `reader-settings-typography` 用「左距」滑块(24→44,断言 `.mo-scroll-content`
   computed padding-left ≥ 40)覆盖最接近的现有控制,不虚构不存在的限宽断言。
7. **控件库未接入产品 UI**:#198 的控件库落在 `src/web/render/ui-*.ts`,验收经独立画廊页
   `controls-smoke.html`;产品页面/阅读器仍为 DOM 路径。#199a 已落地不可见 DOM 语义层
   (`semantic-dom.ts`,经画廊页 `semantic-*` 用例验收)与画布内方向键空间导航;
   #199b 已落地原生输入叠层(`native-input.ts`,经 `native-*` 用例验收,默认关闭);
   产品页面接入仍不在这些卡。

## 新增用例约定

新用例追加到 `run.mjs` 的 `CASES`,默认 normal(必须通过);当前能力缺口用
`kind: 'known-fail'` + `reason` 写清缺口是什么,让运行如实暴露而不是跳过。
改动 UI 语义后跑 `--update` 重录基线,并在 diff 里说明漂移原因。
## 依赖记录(体积 / 许可证 / 必要性)

e2e 只新增 **devDependencies**,产品运行时依赖零新增;`package.json` 的 `files`
(发布面)不含任何测试依赖。

| 包 | 版本 | 许可证 | node_modules 体积 | 必要性 |
| --- | --- | --- | --- | --- |
| playwright | 1.66.0 | Apache-2.0 | 5.1M | 驱动 Chromium/WebKit/Firefox 真实浏览器跑验收缝(唯一能三引擎一致的官方驱动) |
| playwright-core | 1.66.0(playwright 的依赖) | Apache-2.0 | 14M | playwright 内部实现,run.mjs 直接 `import { chromium, firefox, webkit } from 'playwright-core'` |
| esbuild | 0.28.2 | MIT | 12M | `vendor.mjs` 把 react/react-dom/react-dom/client/zod 打成 `window.__MO_VENDOR__`;#196 起另用于 `build:smoke` 打包渲染器验收场景(`src/web/render/smoke.ts` → `dist/client/render-smoke.js`)。**此前 esbuild 只是 Vite 7 的传递依赖**(lock 中 Vite 要求 `^0.27.0 \|\| ^0.28.0`),vendor.mjs 直接 import 后按 npm 规范显式声明;取 0.28.2 同时满足 Vite 的 peer 范围,不与 Vite 打架 |

#196 无新增依赖:渲染底座零第三方(纯 WebGL2 + 平台 API),验收场景复用既有 esbuild。
#197 无新增依赖:排版核心纯函数零依赖;渲染侧零第三方(复用既有 esbuild 打包、
共享 TextureCache 与平台 FontFace/document.fonts/Intl.Segmenter API)。
#198 无新增依赖:控件库零第三方(纯 WebGL2 图元/文字 quad/图片纹理 quad + 平台 API),
复用既有 esbuild(`build:controls` 独立入口,不进产品包)。
#199a 无新增依赖:语义 DOM 层零第三方(纯平台 DOM API + 既有 SemanticRegistry),
方向键导航为 ui-focus.ts 纯函数扩展,复用既有 esbuild 与 Playwright。
#199b 无新增依赖:原生输入叠层零第三方(真实 input/textarea/select + 平台 CompositionEvent/
ClipboardEvent/Selection API),复用既有 esbuild(controls-smoke 入口)、Playwright
(CDP IME/剪贴板权限)与 UiTokens 令牌。

浏览器二进制(不入库、不随 npm 分发):`/root/.cache/ms-playwright` 共 1.3G
(chromium-1259、chromium_headless_shell-1259、webkit-2405、firefox-1586、
ffmpeg-1013),经 `PLAYWRIGHT_BROWSERS_PATH` 指认;环境缺失时 run.mjs 记
`engine-launch` 失败并继续其余引擎,不静默跳过。

react/react-dom(19.x,devDependencies,既有)与 zod(4.6.6,运行时依赖,既有)
由 vendor.mjs 从仓库 node_modules 现打,不引入新版本。
