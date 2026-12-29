# 浏览器 E2E 验收(真实浏览器验收缝与基线;#195–#200b5 各阶段验收缝;#202–#204 GPU 文字阅读、集成与生产挂载;#205–#212 GPU 壳与第二期生产页面;#213–#216 媒体阅读器 GPU 化与第三期收口)

## 这是什么

`test/e2e/` 用 Playwright 在**真实浏览器**(Chromium / WebKit / Firefox)里加载插件的
**构建产物** `dist/client/client.js`,复现 DSH 生产加载路径,驱动用户操作并断言可见结果;
首次运行生成基线,之后运行与基线对比——验收脚本可重复产生基线结果。

```bash
npm run test:e2e                # 三个浏览器全跑(需先 npm run build)
node test/e2e/run.mjs --browsers=chromium          # 只跑一个引擎
node test/e2e/run.mjs --only=gpu-reader-production-gpu  # 只跑指定用例(逗号分隔可多个)
node test/e2e/run.mjs --update                     # 增量追加基线(旧条目/旧截图不覆盖)
node test/e2e/run.mjs --help                       # 用法
PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs  # 浏览器不在默认缓存位置时
```

退出码:0 = 全部通过或如实记录;1 = 出现非预期失败或基线漂移。

**构建前置**:`run.mjs` 启动即检查 `dist/client/client.js`,缺失直接退出(本脚本不代建产品构建);改过 `src/` 必须先 `npm run build` 再跑 E2E,否则测的是陈旧包(t211c 教训)。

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

除产品页面外,各阶段 GPU 用例另有独立验收场景页:`render-smoke.html`(#196)、
`text-smoke.html`(#197)、`controls-smoke.html`(#198/#199a/#199b)、
`reader-smoke.html`(#200–#202 阅读主场景)、`reader-shell-smoke.html`(#203 壳层)、
`gpu-text-reader-smoke.html`(#204 挂载控制器,用例自起 mini-http 服务);
产品挂载用例(`gpu-reader-production-gpu`/`gpu-reader-toc-production-gpu`)与
`webgl2-render-path` 直接走产品页面(真实 `App.vue`,非冒烟页)。

种子数据(书库《三体》3 章文本 / 漫画·测试 / 有声·测试 / 视频·测试 / PDF·本地、
书源、订阅源、设置、存储用量、getPinyinMap 注音表、about 信息)见
`test/e2e/host/mock-data.mjs`;mock 只实现验收面需要的契约,不做真实后端。

## 用例与断言面(94 个)

当前 `test/e2e/run.mjs` 共 **94 个 CASES**(93 个单引号定义 + `reader-203-acceptance-gpu` 用双引号定义——§4.2 验收命令 grep 要求双引号字面量,`run.mjs:17649`;计数脚本:`grep -cE "^    name: ['\"]" test/e2e/run.mjs`,与 `test/gpu-phase3.test.js` 的「CASES 数与文档一致」静态断言同源);
t216d(#216 第四张卡)基线现状:**三引擎基线各 94 条**——chromium/webkit 新增第三期阶段验收场景 `gpu-phase3-acceptance-gpu`(t216d 首录,双浏览器零漂移复跑);firefox 补录 84→94(新增 10 条:4 生产阅读 + `reader-status-gpu` + 4 smoke + `gpu-phase3-acceptance-gpu`,全部经无 WebGL2 守卫计 pass;另更新一条过期条目 `reader-pdf-original`——t212fix 时点的 known-fail 条目,t214c 已转 normal,删旧追加新 pass 条目),零漂移复跑 pass=94 fail=0(卡中 lead 修复环境补回 firefox 引擎后执行,见第三期验收报告 §3/§6.3)。
历史记录(t214c 时点):chromium/webkit 基线各 88 条——`reader-pdf-original` 删旧 known-fail 条目后按新断言重录(mock 现在为 b5 提供 `/e2e-fixture.pdf` 夹具,原版路径真实启用),`gpu-pdf-production-gpu` 新增;firefox 基线未动(仍 84 条):同 t213c 已知状态,待后续卡补录。
历史记录(t213c 时点):chromium/webkit 基线各 86 条——`reader-comic` 删旧条目+旧 png 后按新断言重录,`gpu-comic-production-gpu` 新增;firefox 基线未动(仍 84 条):`reader-comic` 仍是旧 DOM 口径记录、`gpu-comic-production-gpu` 未录(本卡范围只重录 chromium,webkit),另有既有缺口 `gpu-comic-reader-smoke-gpu` 亦未录(本卡之前即如此);firefox 全量跑会报「基线中没有此用例」与 reader-comic 漂移,属已知状态,待后续卡补录。
历史(t212fix 时点)记录:三引擎基线各 84 条,全部 `pass=83 known-fail=1 fail=0`(唯一 known-fail = `reader-pdf-original`;t212fix 重录:firefox 68→84——新增 16 条用例 + 10 条既有条目记录刷新,webkit +`shelf-gpu` 1 条,其余旧条目零变化)。
终验全量运行(84 用例 × 3 引擎)汇总:三引擎全部 `pass=83 known-fail=1 fail=0`、EXIT=0、三引擎基线对比全部「与基线一致」(`/tmp/proofs/t212final-full-e2e.log:1353-1355`、`:1358` EXIT、`:590/1178/1350` 基线一致;首轮日志 `/tmp/proofs/t212c-full-e2e.log` 与 t212fix 修复经过见第二期验收报告 §3)。
按功能域分组如下,每个用例一句话断言面;名称/数量以 `run.mjs` 与 `test/e2e/baseline/` 为准。

### 产品页面与媒体阅读(产品页面第二期已壳化、断言换壳语义层;漫画阅读 t213c、PDF 阅读 t214c、音视频阅读 t215c 已切 GPU 宿主)

| 用例 | 断言 |
| --- | --- |
| boot-shelf | 加载后落地 GPU 首页,再进书库路由:三本种子书(《三体》/《漫画·测试》/《有声·测试》)在语义层(aria-label)断言(书库内容不再在 DOM 文本,旧 innerText 断言失效,口径换语义层、覆盖不削弱),侧栏注册「墨读」面板 |
| nav-pages | 经壳路由巡览发现/订阅/我的:语义节点 `explore-card-0` aria-label 含 mock 书源名、`rss-source-main-0`(订阅段)、`nav-profile`(回「我的」)断言(旧 `[data-testid]` 在壳路由不渲染,断言意图不变) |
| detail-toc | 详情由 GPU 壳渲染(旧详情 DOM 已删):书名 heading 语义节点 `detail-book-name`(aria-label=书名)+ 目录渲染 3 个章节行(`detail-chapter-*`);作者/「N 章」为画布绘制、无对应语义节点,口径差异在 run.mjs 内说明 |
| reader-comic | GPU 漫画宿主(`gpu-comic-host`)出现且内含恰 1 张 canvas、宿主内无 `<img>`、全局无旧 `img[src*="comic-"]`(旧 ComicReader.vue DOM 已随 t213c 删除)、壳语义节点 `comic-back`/`comic-quality-toggle` 齐全;无 WebGL2 走错误页守卫 |
| reader-audio | GPU 音频宿主(`gpu-audio-host`)出现且内含 canvas,隐藏 `<audio>` 引擎 src 指向 mock tone.wav,壳语义节点 `audio-back`(返回,t216e)/`audio-book`/`audio-title`/`audio-toggle`/`audio-next`/`audio-progress` 等齐全(旧 AudioReader.vue DOM 已随 t215c 删除),播放尝试结果如实记录 |
| reader-video | GPU 视频宿主(`gpu-video-host`)出现且内含 canvas,唯一 `<video>` 叠层 src 指向现场录制的 clip.webm,壳语义节点 `video-back`(返回,t216e)/`video-book`/`video-title`/`video-toggle`/`video-next`/`video-progress` 等齐全(旧 VideoReader.vue DOM 已随 t215c 删除),环境录不出时如实失败 |
| reader-pdf-original | normal 用例(t214c 由 known-fail 转来,带环境守卫)。mock 的 `getLocalPdfStatus` 对 b5 返回 `originalUrl:'/e2e-fixture.pdf'`(夹具由 server.mjs 现场生成),原版路径真实启用:详情 → 「继续阅读」→ GPU PDF 宿主(`gpu-pdf-host`)出现且内含 canvas;无 WebGL2 走错误页守卫 |

### WebGL2 渲染路径与生产挂载(#184 现状守卫 + #204)

| 用例 | 断言 |
| --- | --- |
| webgl2-render-path | normal 用例(t204b3 由 known-fail 转来,带环境守卫)。有 WebGL2:打开《三体》首章,断言 `gpu-reader-host` 内 ≥1 张 WebGL2 canvas;无 WebGL2(firefox headless 环境事实):断言错误页 `data-render-error="webgl2-unavailable"`、无 canvas、不回落旧 DOM 文字阅读 |
| gpu-reader-production-gpu | 生产页真实 `App.vue` 的 GPU 文字阅读:章节正文(含 emoji 与「黑暗森林」)经 canvas 绘制、设置持久化生效、全程零 pageerror;无 WebGL2 走与 webgl2-render-path 同口径的错误页断言 |
| gpu-reader-toc-production-gpu | 生产页 GPU 目录面板(真实 tocBridge,非冒烟页):「共 3 章」计数、行跳转、计数/关闭按钮语义且不重叠、旧目录抽屉不渲染;无 WebGL2 同错误页口径 |
| gpu-comic-production-gpu | 生产页真实 `App.vue` 的 GPU 漫画阅读(t213c,#213):`gpu-comic-host` 出现、恰 1 张 WebGL2 canvas、无旧 `<img>`/`media-source-label`;壳语义节点 `comic-back`/`comic-quality-toggle`;真实点击画质开关→面板 5 节点(亮度/对比度/灰度/墨水屏/复位)、灰度开关 aria-checked null→'true'、Escape 关面板;移动视口截图 `gpu-comic-production-gpu-mobile`;`comic-back` 回详情页(详情章节语义节点出现);全程零 pageerror/console error;无 WebGL2 走错误页断言 |
| gpu-pdf-production-gpu | 生产页真实 `App.vue` 的 GPU PDF 原版阅读(t214c,#214):`gpu-pdf-host` 出现、恰 1 张 WebGL2 canvas、宿主内无 `<img>`、全局无旧 `.mo-pdf`/`pdf-error` DOM;壳语义节点九件齐(`pdf-back`/`pdf-title`/`pdf-page-status`/`pdf-prev`/`pdf-next`/`pdf-zoom-out`/`pdf-zoom-in`/`pdf-fit-width`/`pdf-zoom-label`);真实点击翻页(第 1↔2 页,saveProgress 落盘 bookId+pdfPage)、缩放 5 击 100→150→100、适应宽度切换(标签+checked+saveProgress pdfFitWidth)、原生跳页字段输入 2+Enter 跳页、Escape 与 Tab 焦点+Enter 双路返回详情、重进原版无残留;全程零 pageerror/console error;无 WebGL2 走错误页断言 |
| gpu-audio-production-gpu | 生产页真实 `App.vue` 的 GPU 音频阅读(t215c,#215):`gpu-audio-host` 出现、恰 1 张 WebGL2 canvas、隐藏 `<audio>` 引擎(`data-role="gpu-audio-engine"`)src=tone.wav、宿主内无 `<img>`/`<button>`、全局无旧 `.mo-audio`/`.mo-video`/`.mo-controls`;壳语义节点 `audio-back`(返回,t216e)/`audio-book`/`audio-title`/`audio-source-label`/`audio-prev`/`audio-toggle`/`audio-next`/`audio-progress`/`audio-time`;真实点击下一章→第2章、真实点击播放→saveProgress {bookId:b3, chapterIndex:1, position>0};移动视口截图 `gpu-audio-production-gpu-mobile`;真实点击 `audio-back`→详情路由 `gpu-detail-host` 可见(t216e 返回真链路);全程零 pageerror/console error;无 WebGL2 走错误页断言 |
| gpu-video-production-gpu | 生产页真实 `App.vue` 的 GPU 视频阅读(t215c,#215):`gpu-video-host` 出现、恰 1 张 WebGL2 canvas、唯一 `<video>` 叠层(`data-role="gpu-video-overlay"`)src=clip.webm 且 `elementFromPoint` 视频中心===叠层、全局无旧 `.mo-audio`/`.mo-video`/`.mo-controls`;壳语义节点 `video-back`(返回,t216e)/`video-book`/`video-title`/`video-source-label`/`video-toggle`/`video-next`/`video-progress`/`video-time`;真实点击下一章→第2章、真实点击播放→saveProgress {bookId:b4, chapterIndex:1, position>0};移动视口截图 `gpu-video-production-gpu-mobile`;真实点击 `video-back`→详情路由 `gpu-detail-host` 可见(t216e 返回真链路);全程零 pageerror/console error;无 WebGL2 走错误页断言 |
| gpu-text-reader-smoke-gpu | `mountGpuTextReader` 控制器冒烟(独立主机 gpu-text-reader-smoke.html):getContent/convertChinese(简→繁)/getPinyinMap 桥、原生搜索输入框、close 后语义容器清除且 root 销毁;无 WebGL2 走错误页 |

### 共享 WebGL2 渲染层(#196)

| 用例 | 断言 |
| --- | --- |
| renderer-single-canvas | 全页唯一 canvas、单 WebGL2 上下文(generation=1、切换场景上下文对象同一);宿主改尺寸 backing 随 dpr |
| renderer-scenes-input | shapes 场景图元 readPixels 精确取色(红/蓝/黄);点击/移动/滚轮/键盘到达场景且坐标映射正确;texture 场景纹理上传、缓存复用不重传、场景卸载重挂计数 |
| renderer-no-webgl2 | 独立页面把 getContext('webgl2') 桩成 null → 错误页(data-render-error=webgl2-unavailable)、无画布、不排帧、无回退 |
| renderer-context-loss | WEBGL_lose_context 注入丢失 → 恢复 → 资源重建+纹理重传+回到当前场景;再丢失不恢复 → 超时 → 错误页(context-lost-unrecoverable) |
| renderer-static-no-redraw | 静态场景帧数稳定后 rAF 自停;requestFrame 恰重画一帧再自停;pulse 动画期连续排帧、结束后自停;dt 样本合理 |

### 文字排版/命中/重排引擎(#197)

| 用例 | 断言 |
| --- | --- |
| text-multilang | 简繁中文/拉丁/数字/标点/emoji/拼音同场,missingGlyphs=0、行/字形/拼音数据合理、画布有真实墨迹像素(网格采样) |
| text-custom-font | FontFace 加载 /fonts/cjk-subset.otf → 字体族注册生效、document.fonts.check 覆盖样张、字形归属计数 >0、子集外字符回退字体栈无缺字、有像素 |
| text-theme | 昼/夜两主题纸色字色切换 + 字号/行高/段距/限宽变更后几何更新正确(版心宽、行数变化、同点像素随配置变化) |
| text-scroll-perf | 300 段长文连续滚动 ≥5s(剔首 1s 预热),p95 帧间隔 ≤33ms、无 >50ms longtask,记录实际采样值;停止后 rAF 自停不回归 |

### 控件库(#198)

| 用例 | 断言 |
| --- | --- |
| controls-gallery | 唯一画布 + 控件墨迹像素;语义集合角色/状态/边界齐全;Tab 焦点 + 焦点环、Enter/Space 激活弹 toast、弹窗开合(modal 语义)、页签切换 selected 同步、toast alert 语义、列表拖动偏移增大 |
| controls-scroll-perf | 滚轮滚动偏移增大;≥5s 指针拖动采样 p95 帧间隔 ≤33ms、无 >50ms longtask;滚动期间布局次数不增长、可见项窗口化受限;停止后停帧不回归 |
| controls-theme-image | 封面/大图 loaded、坏地址 error 占位;纹理缓存 entries≤30(复用不重传);图片非纸色、角像素=主题纸色;light→sepia→dark 无旧主题残留 |

### 语义 DOM 层与原生输入叠层(#199a/#199b)

| 用例 | 断言 |
| --- | --- |
| semantic-dom-layer | 语义容器不可见(opacity:0/pointer-events:none,不用 display/visibility/aria-hidden)、canvas role=application;registry↔DOM 节点一一对应且角色/ARIA 状态映射齐全(button/tab/tablist/list/listitem/grid/gridcell/alert/img;disabled/selected/busy/invalid/modal);节点几何对齐语义矩形 ≤1px;不拦截 canvas 指针(elementFromPoint 仍 canvas)、角像素=纸色;弹窗/toast/列表窗口化节点同步;无 WebGL2 引擎走错误页且无语义节点残留 |
| semantic-keyboard-arrows | Tab 落首个可用按钮;方向键每步与几何 oracle(rect 中心最近候选)精确一致;禁用按钮永不被聚焦、无候选保持不动;Enter 开弹窗焦点入弹窗、四方向不越出、Esc 恢复原焦点且 dlg 节点清除;data-focused 与 aria-activedescendant 同焦点同步;无 WebGL2 引擎走错误页且无语义节点残留 |
| native-input-layer | controls-smoke 默认 0 原生字段;开启后真实 input/textarea/select 叠层——字段数/几何(±1.5px)/data-native-field/aria-label/在宿主内且语义容器外/不进语义集合;真实键入中文+选区、textarea 换行与 select 事件、selectOption 改值 + change;Tab 焦点序;nativeFocus 可编程聚焦 + blur/focus 事件;关闭→0 字段 + 叠层移除、重开恢复默认;无 WebGL2 引擎走错误页分支且无原生字段 |
| native-ime-clipboard | chromium 走 CDP IME 真实组合(imeSetComposition→compositionstart/update 带 data、composing=true;insertText 提交→compositionend、最终值);webkit 走 keyboard.insertText 真实输入 + 合成 CompositionEvent 序列(data/composing 断言);copy 事件携带选区文本、paste 携带 clipboardData 文本且不 preventDefault;真实剪贴板往返(chromium grantPermissions + Ctrl+C/Ctrl+V,不可用时如实记录不判失败);无 WebGL2 引擎走错误页分支 |

### 阅读主场景(#200–#202,ReaderScene)

| 用例 | 断言 |
| --- | --- |
| reader-scene-core | 夹具 open→ready:段落锚点与长章扩窗(向下扩窗不移动窗口头)、拼音注音开关(pinyinVisible true/false)、章几何与窗口一一对应;无 WebGL2 走错误页 |
| reader-scene-chapters | 3 章无缝衔接:章标记/「本章完」/章几何与窗口一一对应、到底后窗口长度 ≤2;短章与振荡夹具 open 后 ready |
| reader-scene-auto-scroll | 自动滚动状态机:idle/running/paused 与按钮标签、暂停标签、load-failed 通知、已到全书末尾通知 |
| reader-scene-input | 九宫格点按码:中心点按只记录不滚动、左上 nextScreen、左中 previousScreen 等;整屏翻页/End 不触钳底、3 章章链可被观察 |
| reader-selection-gpu | 拖选产生可见选区矩形(像素取样),初始选区 null;滚出视口与 resize 后选区保留 |
| reader-selection-bar-gpu | 选区动作条:复制成功、失败注入(失败后选区与动作条保持、重试成功)、role=status「已复制」、Esc/取消关闭、dark 主题下仍显示 |
| reader-selection-touch-gpu | 触摸指针序列(pointerType:'touch',与 input.ts 同一坐标映射路径):窄拉丁/字内空格/全角空格 U+3000/行尾行首簇等边界夹具选区 |
| reader-scene-progress | 进度回调:初始锚点章 0 段首且与 state.anchor 三值一致、滚动后计数增加、chapterOffset 合法;loading/load-failed 状态 |
| reader-scene-loading | 加载中/失败行:rect 在视口内、墨迹>0、DOM 无文本、点按不触发九宫格;真实点击行中心重试成功 |
| reader-scene-perf | 单章 320 段长文(布局高度 >8000px 不触底)ready 后采样 ≥6s(剔首 1s 预热):帧数 ≥60、p95 帧间隔 ≤17.2ms(60Hz 的 1 帧+0.5ms)、>1.5× 刷新周期帧占比 ≤1%、无 >50ms longtask、scrollTop 前进;另覆盖大字号/行距、暗色主题+亮度 80、自动滚动、触摸拖动+惯性变体(变体 p95 ≤17.5ms,其他判据同主采样);采样与滚动结束后 frameCount 700ms 内不再增长;实际采样值记入用例日志与基线;无截图 |

### 阅读壳(#203,ReaderShell)

| 用例 | 断言 |
| --- | --- |
| reader-shell-bars | bars 视图:标题「墨读测试 · 第 1 章」、语义层激活(canvas role=application、button/status/heading/dialog 语义)、「全书 37%」进度、下一章条目与返回;壳层隐藏时壳层节点一律不注册,隐藏时 openMore 先显示壳层再开面板 |
| reader-shell-rail | rail 视图(宽视口精确指针):壳层恒显、settings/night/fullscreen/back/toc/search 语义节点与点击事件顺序、nightActive 由宿主 setNightActive 同步、同模式 resize 后语义 rect 随最新布局更新 |
| reader-shell-more | more 面板:加书签/书签/换源/停止朗读条目、点禁用条目面板保持打开、setMoreState 不自动关闭面板 |

### GPU 设置(#204)

| 用例 | 断言 |
| --- | --- |
| reader-settings-layout | 设置面板语义:settings-* 节点(title/close/scope-global/scope-book/retry/reload)与 button 角色、book 作用域覆盖保持、保存失败有重试 |
| reader-settings-theme-gpu | 主题选择:light/sepia/dark selected 互斥(默认不选中 sepia/dark)、book 作用域选主题后 bookOverridden=true |
| reader-settings-theme-custom-gpu | 自定义主题:custom-0 矩形落面板内、点击后 selected 且与 light 互斥、book 作用域覆盖 |
| reader-settings-font-gpu | 字体选择:黑体/宋体/自定义字体 selected 互斥、status 语义提示 |
| reader-settings-font-upload | 字体上传:点击上传后存在临时 input[type=file]、上传后 fontId 为新 id、重复上传不变、取消后 fontId/提示不变、失败提示 |
| reader-settings-typography-gpu | 排版:对齐(默认 justify)/缩进复位/标点压缩/避头尾/标题模式默认 selected 与 checked、左距滑块、settings-reset-layout 重置回默认 |
| reader-settings-page-gpu | 页面:左/右距与亮度滑块及边界禁用(左距 48 禁增、右距 8 禁减、亮度 20 禁减/100 禁增)、关闭后焦点回设置按钮、restore-global |
| reader-settings-operate-gpu | 操作:自动滚动开关与 running/paused 状态、auto-page、scope 切换 |
| reader-settings-speak-gpu | 朗读:系统音色(system/voice-1/voice-2)与 HTTP 规则、连续朗读开关、scope 切换 |
| reader-settings-replace-gpu | 替换规则:标题/正文/both 作用域、添加/重置规则、book 作用域覆盖、加规则仍启用 |
| reader-settings-replace-input-gpu | 替换规则输入字段(查找内容/替换为):聚焦与 IME 组合、r1 上移/r2 删除语义保留、Escape、重置 |
| reader-settings-chinese-gpu | 简繁模式(settings-chinese-mode:原文/simplified/traditional,Enter 激活后焦点仍在简繁按钮)与拼音注音开关(settings-pinyin-toggle)、画布可 readPixels、book/global 作用域 |

### GPU 批注/笔记/书签/搜索/目录/词典/朗读(#202–#203)

| 用例 | 断言 |
| --- | --- |
| reader-annotations-gpu | 3 条有效批注 → 3 视图(note 两段 + underline 一段)、invalid 批注零矩形;GPU 像素差分(note 角点/underline 扫描条)、滚动重锚、字号重排、主题切换、与选区共存不互扰、清空后像素恢复(8 断言组) |
| reader-note-gpu | 选区动作条笔记:划线后 underline 批注视图与非空矩形、原生 textarea 编辑器(聚焦 textarea、背景点击/滚轮不改选区)、保存后选区保留且原生字段消失、取消/Escape、失败后编辑器保持打开并重试、跨章选区划线/笔记禁用而复制可用、无 notesBridge 回退 2 按钮 |
| reader-bookmarks-gpu | 书签:more 面板加书签、bookmarks-dialog(计数/页码/章-段位置/删除)、首载空列表与 loading/加载失败提示、B2 未知字段透传与 anchor 规范化 |
| reader-notes-panel-gpu | 笔记面板:notes-dialog(role=dialog+aria-modal)、loading/空/错误+重试、note-jump 跳转、note-delete 删除、通知 |
| reader-note-edit-gpu | 笔记编辑:note-edit 入口、edit 模式 note-editor-dialog、updateNote 成功/失败提示、无 id 行删除按钮禁用 |
| reader-search-gpu | 书内搜索:原生输入框、继续/停止/busy 状态、首搜 7 章 ≤200ms done、命中/失败章计数与提示、结果行点击跳转(滚动后旧坐标不穿背景)、失败/空/格式异常响应处理、迟到响应不重开面板、320×640 布局输入框在面板内 |
| reader-toc-gpu | 目录面板:正序/倒序持久、过滤与「共 N 章/没有匹配章节」提示、当前章定位与清过滤恢复、320 布局计数/关闭不重叠、打开失败保留面板 |
| reader-search-highlight-gpu | 搜索命中高亮:结果行语义(search-result-i/listitem)、跳转成功关面板、命中矩形带段号与段内区间、像素采样 28 点、字号/主题/内容宽度变化后矩形仍在且字符在视口、跨章跳转、失败保留面板与 query、rail→bars 模式切换强制关面板 |
| reader-dict-gpu | 查词:动作条查词入口(selection-dict ≥44)、模态 dialog、多词典标签(tablist/≥44)、释义复制(在飞/空释义禁用)、打开原页(有 url 才可用)、查询失败与重试、空规则表不是错误态、长名面板不越出 dialog |
| reader-speech-gpu | 系统 TTS 朗读:无桥/无中文音色/浏览器不支持提示、开始/暂停/继续/停止、段落进度(朗读 · 第 1/41 段)与已读完本章、朗读失败(音频设备忙/合成出错)提示 |
| reader-speech-http-gpu | HTTP 朗读规则:音频播放(data:audio/https url)与段推进、已到全书末尾、服务不可用/播放失败/自动播放被拦提示 |
| reader-speech-continuous-gpu | 跨章连续朗读:正在加载下一章提示、已读完本章/已到全书末尾、下一章加载失败/无正文时停止、暂停/继续 |
| reader-203-acceptance-gpu | #203 集成验收:搜索→词典→朗读跨桥协同——重排后命中字符仍在视口且命中矩形仍在、同章选区查词打开词典面板、起读产生 utterance、回滚到搜索命中段、搜索桥收到调用 |

## 已退役 → GPU 替代(迁移对照)

t204b3(提交 bc27636)在 `App.vue` 接入生产 GPU 文字阅读时退役了 7 条旧 DOM 生产用例,
它们的断言面由下列现存 GPU 用例覆盖(旧名仅出现在本表,其余正文/用例表不再出现):

| 已退役旧用例 | 当时的断言面 | 现在的覆盖 |
| --- | --- | --- |
| reader-text | 文本阅读器渲染正文(含 emoji) | gpu-reader-production-gpu(生产 GPU 文字阅读,正文含 emoji 与「黑暗森林」) |
| reader-select-copy | 鼠标拖选产生非空选区 → mark-bar → 复制写入剪贴板桩 | reader-selection-gpu / reader-selection-bar-gpu(GPU 选区 + 动作条复制,含失败注入) |
| reader-settings-typography | 字号/行距/左距滑块改变 `--mo-*` 变量;serif 切换字体栈 | reader-settings-typography-gpu / reader-settings-page-gpu(GPU 排版与页面设置) |
| reader-settings-theme | 米黄主题改变背景;「纸书」预设背景=#fbfbf8、字号=17px | reader-settings-theme-gpu / reader-settings-theme-custom-gpu(GPU 主题与自定义主题) |
| reader-pinyin | 勾选拼音注音后渲染 `ruby rt`,注音含「黑→hēi」 | text-multilang(拼音数据)/ reader-scene-core(pinyinVisible 开关)/ reader-settings-chinese-gpu(注音开关设置;GPU 路径不再渲染 DOM ruby) |
| reader-custom-font | 字体下拉列出自定义字体,选择后 FontFace 生效 | text-custom-font(FontFace 加载/归属)/ reader-settings-font-gpu(自定义字体选中)/ reader-settings-font-upload(上传) |
| perf-sample | Performance API 采样帧时间/长任务,随用例落盘 | reader-scene-perf(阅读主场景性能采样,同口径:剔预热/p95/longtask/停帧) |

## 共享 WebGL2 渲染器验收缝(#196)

共享渲染层在 `src/web/render/**`(术语见 `src/web/render/GLOSSARY.md`,架构见
`docs/adr/0002-webgl2-only-rendering.md`):单画布、单 WebGL2 上下文,场景在其中切换;
基础图元/纹理缓存/rAF 时间差调度(静态不重绘)/输入分发/DPI/上下文丢失恢复/错误页。
该卡时点**产品页面与阅读器未迁移**(仍为 DOM 路径),只加底座与最小验收场景;
文字阅读已于 #204 迁到该底座,见下文「GPU 文字阅读与生产挂载(#202–#204,现状)」。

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
- 共享渲染层扩展(同卡增量,均改既有文件):`RenderScene.onInputPrevent`(画布内 Tab 焦点不带出画布)、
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
  dialog/alert/status 同名,heading 同名,scrollbox→group,textbox→textbox,text→generic
  (#t217 R2:textbox/text 并入 SemanticRole 与 ROLE_MAP 显式映射;目录输入框/卷行用)。状态映射:disabled→aria-disabled、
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
  (known-fail 当时仍为 reader-pdf-original、webgl2-render-path);firefox 无 WebGL2 →
  两个 semantic-* 用例走错误页分支(断言错误页 + 无语义节点残留),chromium/webkit 走完整语义断言。
- 原生输入框/文本域/下拉/IME/选区/复制粘贴留待下一卡(t199b),本卡不实现(已在 #199b 实现,见下节)。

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
  (known-fail 当时仍为 reader-pdf-original、webgl2-render-path);旧 27 用例结果与截图零变化。

## 阅读主场景性能验收缝(#200b5)

阅读主场景(ReaderScene,`src/web/render/reader-scene.ts`,#200a–b4 已落地)的性能 E2E
是用例 `reader-scene-perf`:单章 320 段长文(order 单章、startChapter、无加载延迟,
布局高度 >8000px 保证连续滚动不触底),ready 后开始采样。

- 采样方法:`src/web/render/reader-smoke.ts` 测试缝 `perfStart()` 起 rAF 帧时间戳循环 +
  PerformanceObserver longtask(带 startTime,口径同 #197 `text-smoke.ts`);页面内 rAF
  循环每帧 `scrollBy(4)` 持续 ≥6s 确保 scrollTop 前进;`perfRead(1000)` 剔除前 1s 预热
  帧与 longtask 并停止采样循环(重复调用安全)。
- 判据:采样帧数 ≥60、p95 帧间隔 ≤17.2ms(60Hz 的 1 帧+0.5ms)、>1.5× 刷新周期帧占比
  ≤1%、无 >50ms longtask、scrollTop 前进;实际采样值记入用例日志与基线。大字号/行距、
  暗色主题+亮度 80、自动滚动(2 秒/屏)、触摸拖动+惯性(约 6s 采样)四个变体按 p95
  ≤17.5ms(无头 rAF 时间戳抖动余量)、慢帧 ≤1%、无 >50ms longtask 断言。真机 120Hz
  判据仍留 #204 的既有口径,本用例不设门禁。
- #217 修复口径:纸面由整屏 quad 改为 `gl.clear`、不透明实心填充关闭混合、亮度由
  `u_dim` 着色器乘法替代全屏遮罩、文本 quad 由 `TextQuadWriter` 复用缓冲(不再每帧
  分配数万个 JS 数字);这些改动移除了每帧额外的整屏片段/混合 pass 与主要分配。
- 停帧断言:采样与滚动结束后 `state().frameCount`(renderer 帧计数,无 renderer/无
  WebGL2 为 0,既有字段口径不变)在 700ms 内不再增长(静态不重绘,口径同 #196/#197/#198)。
- 三引擎行为(如实):chromium/webkit 真实采样;headless firefox 无 WebGL2(环境事实,
  同 #196–#199),走既有 reader 错误页 guard 如实通过,不新增 known-fail;本用例无截图。

## GPU 文字阅读与生产挂载(#202–#204,现状)

文字阅读已全站迁移到共享 WebGL2 渲染层,旧 DOM 文字阅读路径已删除:

- 生产接入:`App.vue` 文本阅读经 `mountGpuTextReader`(`src/web/reader/gpu-text-reader.ts`,
  t204b2 挂载控制器)挂载 `ReaderShell`(`src/web/render/reader-shell.ts`,#203 壳层:
  bars/rail 两种 chrome 模式 + more 面板)+ `ReaderScene`(`src/web/render/reader-scene.ts`,
  #200a–b4 阅读主场景)+ 六桥(settings/notes/bookmarks/search/dict/speech,全部经宿主 RPC;
  t204c1 另接 tocBridge 目录面板)+ 阅读进度 600ms 防抖落盘;首帧/无 WebGL2 不挂起,
  外部回调异常隔离。生产页宿主槽 `[data-testid="gpu-reader-host"]`。
- 旧 DOM 文字阅读(`CanvasReader.vue`/`ScrollReader.vue` 及相关死代码)已由 t204d1
  (d896034)删除;t204b3(bc27636)退役 7 条旧 DOM 生产用例(见「已退役 → GPU 替代」对照表),
  并把 `webgl2-render-path` 从 known-fail 转为带环境守卫的普通用例(与
  `gpu-reader-production-gpu` 同口径:有 WebGL2 断言真实 canvas,无 WebGL2 断言错误页且不回落)。
- #204a 简繁/拼音设置(reader-settings-chinese-gpu);#203 搜索/词典/朗读集成验收
  (reader-203-acceptance-gpu);t204c1 GPU 目录面板 + 生产接线(gpu-reader-toc-production-gpu);
  t204b3-fix2 退出/重进同步阅读进度。
- 验收场景页:`test/e2e/host/reader-smoke.html`(`window.__READER__`;`npm run build:reader`
  另打 `dist/test/reader-scene.js`)、`test/e2e/host/reader-shell-smoke.html`
  (`window.__SHELL__`;`npm run build:shell`)、`test/e2e/host/gpu-text-reader-smoke.html`
  (`npm run build:gpu-reader` → `dist/client/gpu-text-reader-smoke.js`;用例自起 mini-http 服务)。
- 三引擎行为(如实):chromium/webkit 真实 GPU 渲染;headless firefox 无 WebGL2(环境事实,
  同前),各 GPU 用例走既有错误页 guard 如实通过,不新增 known-fail。

## GPU 壳与第二期生产页面(#205–#212,现状)

产品页面已全站 GPU 壳化(规格 #194 第二期):`App.vue` 的 9 条壳路由
`home / shelf / detail / search / explore / sources / rss / profile / storage`
(`src/web/app/gpu-app-shell.ts:884` `initialRoute` 类型联合)全部由
`mountGpuAppShell` 壳宿主承载,页面切换在壳内切场景、不整页重建;旧应用壳
DOM(旧头/旧导航/旧页面容器)与死符号/死 CSS 已由 t212a(`c9f0546`,`App.vue` −1469 行，另 +21 行新增)
删除,静态验收测试 `test/gpu-phase2.test.js`(7 断言,属单测套件)守卫「无旧壳残留、
无『旧 DOM 默认、GPU 可选』回退开关」(口径与 grep 核对见第二期验收报告 §4)。

- **用例分组(21 条 gpu-*,第二期新增 18 条)**:壳与首页 `gpu-app-shell-gpu`/
  `gpu-home-production-gpu`(#205);书库 `gpu-shelf-gpu`(#206);详情
  `gpu-detail-gpu`/`gpu-detail-production-gpu`(#207);搜索 `gpu-search-gpu`/
  `gpu-search-production-gpu`(#208);发现 `gpu-explore-gpu`/`gpu-explore-production-gpu`
  (#208);书源 `gpu-sources-gpu`/`gpu-sources-production-gpu`(#209);订阅
  `gpu-rss-gpu`/`gpu-rss-production-gpu`(#210);我的 `gpu-profile-gpu`/
  `gpu-profile-production-gpu`(#211);存储 `gpu-storage-gpu`/`gpu-storage-production-gpu`
  (#211);阶段验收 `gpu-phase2-acceptance-gpu`(#212)。另有第一期阅读 3 条
  (`gpu-reader-production-gpu`/`gpu-reader-toc-production-gpu`/`gpu-text-reader-smoke-gpu`)。
  生产页用例走真实 `App.vue`(非冒烟页);`boot-shelf`/`nav-pages`/`detail-toc`
  的旧 DOM 判据已随壳化换成语义节点判据(见「产品页面与媒体阅读」表)。
- **`gpu-phase2-acceptance-gpu`(t212b,`run.mjs:25569` 起)**:第二期阶段验收缝,
  真 `App.vue` + `mountGpuAppShell`,验五条——①九壳路由巡览全程恰 1 张 WebGL2
  canvas 同元素(expando 身份 + `isContextLost()===false`),rAF 像素探针
  `window.__P2REF__`(画布身份,`:25823`)/`window.__P2PROBE__`(`{frames,missingFrames,blankFrames}`,
  `:25825`;每帧 drawImage 到 64×64 采样 canvas,采样像素全同色=空白帧)断言
  `missingFrames/blankFrames===0`(`:25950-25951`);②home/shelf 滚动偏移(|Δy|≤2)、搜索
  关键词(原生字段)、sources 字典 tab 切走再切回保持;③旧 DOM 恒 0、语义节点带
  role/aria-label、TreeWalker 扫语义/输入层外无 stray 文本;④Tab 焦点入语义层
  (恰一个 `[data-focused=true]` + canvas `aria-activedescendant` 指向它,**仅 DOM 层
  断言,真机读屏 TalkBack/VoiceOver 覆盖不含——用例内如实声明**);⑤页面级零旧 DOM。
  收尾桌面 + 移动(375×667)截图、零 pageerror/console error。巡览路线
  home→search→explore→sources→rss→profile→storage→shelf→detail→home(explore
  无直达 sources 入口,经 nav-home 中转)。
- **t212b-fix(`09de05e`)滚动保持修复**:宿主 `updateHome→setHome` 在
  `rebuildGeometry` 前执行,其内 `clampScroll()` 会把 `setRoute` 刚恢复的 home
  滚动偏移钳到 0;修法为 `setHome` 去掉 `clampScroll`(重建后钳制兜底不变),
  新增单测「setHome 方法体不含 clampScroll」防 reintroduce。
- **基线现状(t212fix 重录后齐全)**:三引擎基线各 84 条,全部 `pass=83 known-fail=1 fail=0`;
  firefox 重录 68→84(新增 16 条用例 + 10 条既有条目记录刷新),webkit +`shelf-gpu` 1 条(旧条目零变化)。
  终验全量运行三引擎对比全部「与基线一致」;首轮「基线中没有此用例」缺口已消除。
  (t216d 时点更新:三引擎基线各 94 条——chromium/webkit 随 t213–t216 各卡增至 94;firefox 于 t216d 补录 84→94 并零漂移复跑(卡中 lead 修复环境补回 firefox 引擎;含一条过期条目 `reader-pdf-original` 更新),见上「用例与断言面」节与第三期验收报告 §3/§6.3。)
- **firefox 无 WebGL2 前置守卫(t212fix,`run.mjs:540/551`)**:GPU 壳用例(含新场景
  `gpu-phase2-acceptance-gpu` 与各生产例)带 `hasWebGL2`/`assertNoWebGL2ErrorPage` 守卫:
  无 WebGL2 引擎(headless firefox,环境事实)上如实断言无-WebGL2 降级错误页并计 pass,
  不进入壳断言、不新增 known-fail;首轮(无守卫)firefox 17 例失败,修复后 firefox 全量
  `pass=83 known-fail=1 fail=0`(`/tmp/proofs/t212fix-ff-full.log:177`)。
- **`reader-dict-gpu` 点击稳定(t212fix)**:字典相关点击改用 `waitNodeRectStable`
  (`run.mjs:575`)语义 rect 稳定等待 + 重试(11 处点击位),修复首轮 chromium 15s 超时;
  连续 10 跑全过、11 例回归全过(日志见第二期验收报告 §3)。
- 验收报告与逐票提交清单见[第二期验收报告](../acceptance/phase2-gpu-shell.md);
  渲染决策见 [ADR-0002](../adr/0002-webgl2-only-rendering.md)。

## 媒体阅读器 GPU 化与第三期收口(#213–#216,现状)

漫画/PDF/音频/视频四类阅读器已全部切 GPU 宿主,旧 DOM 阅读器路径已删除(规格 #194 第三期):

- **漫画**(t213a/b/c,`f36fde4`/`1a59c26`/`ca397e1`/`826ec0c`):`mountGpuComicReader` + ComicShell
  (顶条/画质面板/失败重试/语义节点/键盘焦点);旧 ComicReader.vue DOM 已删。生产例
  `gpu-comic-production-gpu`、冒烟例 `gpu-comic-reader-smoke-gpu`。
- **PDF 原版**(t214a/b/c,`3288251`/`92a2917`/`9d01cf3`):`mountGpuPdfReader` + PdfShell
  (顶条/工具栏/提示/错误条/焦点环/原生跳页字段);旧 PdfReader.vue DOM 已删。生产例
  `gpu-pdf-production-gpu`、冒烟例 `gpu-pdf-reader-smoke-gpu`;`reader-pdf-original` 转 normal。
- **音频/视频**(t215a/b/c/d,`5d3f68c`/`d56a17e`/`fc2ee5c`/`80b217b`/`1bc27e9`;t216e 收口):
  `mountGpuAudioReader`/`mountGpuVideoReader` + AudioShell/VideoShell;视频画面为原生
  `<video data-role="gpu-video-overlay">` 叠层(唯一不经渲染层的可见内容),音频为隐藏
  `<audio data-role="gpu-audio-engine">` 引擎;旧 AudioReader.vue/VideoReader.vue/MediaControls.vue
  DOM 已删。生产例 `gpu-audio-production-gpu`/`gpu-video-production-gpu`、冒烟例
  `gpu-audio-reader-smoke-gpu`/`gpu-video-reader-smoke-gpu`。t216e(t216d 复核 gap3 收口):
  两壳补 `audio-back`/`video-back` 返回节点(顶条左、焦点序首位,命中/Enter/Space/Escape →
  onBack → App `leaveReader` 回详情)与 `states.focused` 语义焦点镜像(与 comic/pdf 壳同口径);
  冒烟例加返回节点/焦点镜像/返回激活断言(音频定时态 Shift+Tab 回绕→audio-stop-cancel、
  视频回绕→video-fullscreen),生产例加点击返回→详情路由真链路。
- **第三期收口**(t216a/b/c,`091d6b6`/`54d2336`/`6778512`/`bf76fce`/`93fc4b2`/`fc94605`):
  App.vue 旧 DOM 阅读器路径删除 + 静态契约 `test/gpu-phase3.test.js`(t216a);确认/关于弹层迁
  GPU 应用壳对话框(t216b);阅读页 App 级状态 DOM 收口为 GPU 状态条组件 `ui-reader-status.ts`
  + 5 阅读器接入(t216c,含两 fix)。DOM 例外只剩:语义/选区层、原生输入/IME、视频原生叠层、
  音频隐藏引擎、隐藏 file inputs、sr-only live 区、无 WebGL2 错误页。
- **`gpu-phase3-acceptance-gpu`(t216d,`run.mjs:25994` 起)**:第三期阶段验收缝,真 `App.vue`,
  走查 5 阅读器(《三体》/《漫画·测试》/《有声·测试》/《视频·测试》/《PDF·本地》)与必要壳路由
  (home/shelf/detail):每阅读器恰 1 张 WebGL2 canvas(宿主会话内同元素 expando 身份);
  **DOM 例外运行时清点**——遍历 `document.querySelectorAll('*')` 按允许清单归类(清单以 t216d
  实测枚举为准,日志 `/root/reader-proofs/t216d-dom-audit{,2}.log`),断言清单外元素 0、语义/输入层
  (及 sr-only live 区/测试宿主侧栏)外无可见直接文本;视频叠层 `elementFromPoint` 命中中心、音频
  隐藏引擎无 controls 不可见;旧 DOM 类/testid 零残留(含 confirm-mask/about-*);代表性语义节点
  role/aria-label;Tab 焦点(五阅读器壳均恰一个 `[data-focused=true]` + aria-activedescendant;
  **t216e:音频/视频壳已补 `states.focused` 语义焦点镜像与 `audio-back`/`video-back` 返回节点
  (焦点序首位),t216d 的「chrome 焦点不镜像」现状断言与 strict=false 豁免删除,五阅读器一律
  strict,并加焦点镜像/返回真断言(点击返回→详情路由→音频/视频再进阅读器可继续→再返回)**);
  全页单 canvas 无 Canvas2D 可见绘制;桌面 5+1 与移动截图;零 pageerror/console error。
  headless firefox 无 WebGL2(环境事实)走 `hasWebGL2`/`assertNoWebGL2ErrorPage` 守卫。
  五阅读器退出统一走应用内返回节点(t216e;音频/视频原整页重载兜底口径作废)。
- **静态断言(t216d 追加,`test/gpu-phase3.test.js`)**:「run.mjs CASES 数与 browser-e2e.md 文档数一致」
  与「chromium/webkit 基线条目数 >= CASES 数」(纯文本读文件、动态计数;firefox 基线落后不入断言,
  原因见上)。

验收报告与逐票提交清单见[第三期验收报告](../acceptance/phase3-readers.md);渲染决策见
[ADR-0002](../adr/0002-webgl2-only-rendering.md)。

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
  (`gap-closed`),运行以 exit 1 提醒复核基线。当前无 known-fail 用例
  (`reader-pdf-original` 已于 t214c 转 normal、`webgl2-render-path` 已于 t204b3 转 normal)。
- **`--only` 的 exit=1 噪音口径**:用 `--only` 单跑用例时,基线里未运行的用例会报
  「本次未运行(--only 过滤?)」基线差异,且全部通过仍 exit=1——这是「本次未运行」
  的基线缺口噪音,设计如此,不是用例失败。判读 `--only` 结果看该用例自身的
  ✓/✗ 行,不看 exit code。
- 任何 normal 用例失败、引擎启动失败或基线漂移 → exit 1。

## 已知限制(如实)

1. **无真实 DSH 服务端**:远程方法走内存 mock,验的是「插件在真实浏览器里
   加载构建产物并正确驱动 UI」这条缝,不是服务端实现。
2. **文字阅读、产品页面、漫画阅读与音视频阅读已迁 GPU**:`App.vue` 文本阅读经
   `mountGpuTextReader`(ReaderShell+ReaderScene+六桥)走共享 WebGL2 渲染层,旧 DOM
   文字阅读已由 t204d1(d896034)删除;`webgl2-render-path` 为 normal 用例(带环境守卫):
   有 WebGL2 断言 `gpu-reader-host` 内 ≥1 张 WebGL2 canvas,无 WebGL2 断言错误页且不回落。
   第二期(#206–#212,前置 #205)产品页面(书库/详情/发现/书源/订阅/我的与存储等 9 壳路由)已 GPU
   壳化、旧壳 DOM 已删除(见「GPU 壳与第二期生产页面」节);漫画界面已由 t213c(#213)
   切 `mountGpuComicReader` GPU 宿主(旧 ComicReader.vue DOM 已删);PDF 界面已由 t214c(#214)
   切 `mountGpuPdfReader` GPU 宿主(PdfShell);音视频界面已由 t215c(#215)切
   `mountGpuAudioReader`/`mountGpuVideoReader` GPU 宿主(AudioShell/VideoShell,旧
   AudioReader.vue/VideoReader.vue/MediaControls.vue DOM 已删)。
3. **PDF 原版可达性(t214c 已闭环)**:t214c(#214)前 mock 的 `getLocalPdfStatus`
   返回 `available=false`、PDF 回落文本模式、原版路径记为 known-fail;t214c 后 mock
   为本地 PDF 提供夹具原文件(`getLocalPdfStatus` → `/e2e-fixture.pdf`,夹具由 server.mjs
   现场生成),原版路径真实启用,`reader-pdf-original` 转 normal 用例。E2E 现无 known-fail 用例。
4. **视频取决于 Chromium 录制**:视频素材由 Chromium `recordVideo` 现场录制;
   录制不可用时 `reader-video` 如实失败,不伪造素材。
5. **浏览器引擎可用性**:三个引擎都需要本机已安装(见
   `PLAYWRIGHT_BROWSERS_PATH`);引擎缺失时记 `engine-launch` 失败并继续其他引擎。
6. **「限宽」无独立控件**:issue 基线清单里的「限宽」在当前 GPU 设置没有对应设置项
   (settings.ts 无 max-width/限宽字段,版心宽度由视口与页边距派生);
   `reader-settings-page-gpu` 用「左距/右距/亮度」滑块与边界禁用(左距 48 禁增、
   右距 8 禁减、亮度 20 禁减/100 禁增)覆盖最接近的现有控制,不虚构不存在的限宽断言。
7. **控件库/语义层/原生输入已接入 GPU 应用壳与文字阅读壳**:#198 控件库
   (`src/web/render/ui-*.ts`)、#199a 语义 DOM 层、#199b 原生输入叠层已用于阅读壳
   `ReaderShell`(文字阅读)与第二期 GPU 应用壳的 9 条壳路由(产品页面);
   验收经生产页面用例、独立场景页(controls-smoke/reader-shell-smoke 等)与
   `gpu-phase2-acceptance-gpu`(语义层/焦点/探针)。漫画界面已由 t213c(#213)接入
   (`mountGpuComicReader` + ComicShell 壳语义层);PDF 界面已由 t214c(#214)接入
   (`mountGpuPdfReader` + PdfShell);音视频界面已由 t215c(#215)接入
   (`mountGpuAudioReader`/`mountGpuVideoReader` + AudioShell/VideoShell)。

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

#196 无新增依赖:共享渲染层零第三方(纯 WebGL2 + 平台 API),验收场景复用既有 esbuild。
#197 无新增依赖:排版核心纯函数零依赖;渲染侧零第三方(复用既有 esbuild 打包、
共享 TextureCache 与平台 FontFace/document.fonts/Intl.Segmenter API)。
#198 无新增依赖:控件库零第三方(纯 WebGL2 图元/文字 quad/图片纹理 quad + 平台 API),
复用既有 esbuild(`build:controls` 独立入口,不进产品包)。
#199a 无新增依赖:语义 DOM 层零第三方(纯平台 DOM API + 既有 SemanticRegistry),
方向键导航为 ui-focus.ts 纯函数扩展,复用既有 esbuild 与 Playwright。
#199b 无新增依赖:原生输入叠层零第三方(真实 input/textarea/select + 平台 CompositionEvent/
ClipboardEvent/Selection API),复用既有 esbuild(controls-smoke 入口)、Playwright
(CDP IME/剪贴板权限)与 UiTokens 令牌。
#200–#204 无新增依赖:阅读主场景/壳/设置/桥/生产挂载全部为纯 WebGL2 渲染层 + 平台 API,
复用既有 esbuild(`build:reader`/`build:shell`/`build:gpu-reader` 独立入口,不进产品包)
与 Playwright。

浏览器二进制(不入库、不随 npm 分发):`/root/.cache/ms-playwright` 共 1.3G
(chromium-1259、chromium_headless_shell-1259、webkit-2405、firefox-1586、
ffmpeg-1013),经 `PLAYWRIGHT_BROWSERS_PATH` 指认;环境缺失时 run.mjs 记
`engine-launch` 失败并继续其余引擎,不静默跳过。

react/react-dom(19.x,devDependencies,既有)与 zod(4.6.6,运行时依赖,既有)
由 vendor.mjs 从仓库 node_modules 现打,不引入新版本。
