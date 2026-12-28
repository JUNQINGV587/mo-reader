# 0002 全站统一 WebGL2 绘制

状态：已接受（2026-12-14）

## 背景

需求访谈的原话是「整个插件都用GPU加速，跑满终端的帧率」。

当前阅读页是 `ScrollReader` 的原生 DOM 滚动流（ADR-0001 确立的唯一阅读方式），界面其余部分也是 DOM 渲染；工作区另有一份未提交的 `CanvasTextReader` 试探，尚未成形。此前的调研只覆盖了滚动薄层，没有覆盖全站绘制路径。

## 决定

- 统一 GPU 绘制：所有可见内容由插件唯一一套 WebGL2 共享渲染层绘制；所有页面与阅读器共用一套渲染器/画布，同一时刻呈现一个视图，在其中切换场景；不设每屏独立画布。DOM 只保留不可见的语义/选区层（选择、复制、屏幕阅读器语义、键盘操作）、原生输入框与 IME；正文排版与绘制不靠 DOM。视频画面用原生 `<video>` 叠层，是正常模式下唯一不经 WebGL2 绘制的可见内容（失败态错误页为另一例外）；播放器控件仍由共享渲染层绘制（当前产品无歌词源，不涉及歌词界面）。
- 生命周期口径（#t217 F2 增记）：「共用一套渲染器/画布」的准确含义是——9 条壳路由共用 gpu-app-shell 渲染器（路由内切场景、同一 canvas 元素）；进入/退出阅读器时 App 销毁壳渲染器、由阅读器控制器新建 renderer（shell↔reader 边界重建）；运行期同一时刻恰 1 张 WebGL2 画布（E2E 验收场景 8 站清点断言）。**不是**「一个长期存在的 renderer 容纳全站场景」。
- 阅读模型沿用 ADR-0001：连续滚动、章界无缝、段落锚点、段落窗默认 120 段、自动滚动；只换渲染层。
- 文字排版覆盖简体/繁体中文、拉丁字母、数字、标点、常见 emoji 与现有拼音注音；不要求阿拉伯/希伯来 bidi、竖排、复杂合字。验收要求视觉等价，不要求与旧 DOM 逐行逐像素一致。
- 支持面：桌面 Chrome/Edge/Safari/Firefox 最新两版、iOS Safari、Android Chrome；内嵌 WebView（含微信）若支持 WebGL2 可运行，但不按 120Hz 验收。只支持目标浏览器 WebGL2；无 WebGL2 或上下文恢复失败显示错误页，不降质、不降帧、不切 Canvas2D、不留 DOM 回退。
- 性能只承诺主流基线设备：桌面 Chrome 120/144Hz + 手机 Chrome/Safari 120Hz；其他 WebGL2 设备能用但性能不承诺；具体型号在测试计划阶段补。
- 验收全站同标：所有页面与阅读器（含书库/详情/发现/书源/订阅/我的/设置）在滚动、手势、动画、转场期间都按设备屏幕刷新率上限验收；静态画面不要求持续重绘；音视频原生播放不纳入自绘帧率验收。真机实测：每段交互采样 ≥5 秒，p95 帧时间 ≤1 帧（0.5ms 测量容差）、超过 1.5 倍刷新周期的帧占比 ≤1%、无 >50ms 长任务；只统计交互时段（滚动、手势、动画、转场），首屏数据加载/解析、后台任务、网络等待不计入帧率指标，但不得阻塞已显示界面的交互。
- 无障碍验收：iOS VoiceOver / Android TalkBack / 桌面读屏与键盘导航、划词、复制、笔记高亮逐项真机实测，与旧版体验等价。
- 数据：旧阅读数据（划线笔记、书签、阅读进度）不保留，可在新渲染层下清空重建；书源、订阅、登录态、设置照常保留。
- 未提交的 `CanvasTextReader` 试探不纳入新架构，实施时丢弃清理。
- 分阶段落地：先做共享渲染层 + 文字阅读，再迁书库/详情，再到漫画/PDF/音视频界面；旧 DOM 路径在对应阶段直接替换，不留回退；每期真机可测。
- 依赖：允许引入渲染框架（如 three.js/PixiJS）与按需小依赖（如 HarfBuzz WASM、断行库）；新增依赖需逐个说明体积、许可证与必要性。具体选型留待规格/实施，不写死。

## 被否方案

- **只做 DOM 合成优化**：与用户选择的统一 GPU 绘制、脱离 DOM 排版的目标直接冲突，滚动以外的页面仍在 DOM 路径上。
- **每屏独立画布**：每个页面/视图各自持有画布，渲染状态与成本翻倍，违背单一共享渲染层的目标。
- **保留 DOM 回退/降级**：会引入两套渲染路径与不同的行为面，维护成本与验收口径分裂；用户已选不留回退。
- **保留旧阅读数据迁移**：用户已拍板旧阅读数据不保留、可清空重建；本期不承担旧数据迁移与兼容成本。

## 代价

- 文字排版与选择命中要自研：DOM 原生能力不再可用，划线、划词、复制都靠语义层重建。
- 无障碍靠语义层重建，需要真机读屏（VoiceOver/TalkBack/桌面读屏）逐项验证。
- 无 DOM 回退：WebGL2 缺失或上下文恢复失败即错误页，构成单点故障，没有降级路径。
- 全站同标的性能压力大：现有 8 处 backdrop-filter（含 2 处 -webkit- 前缀共 10 条声明）等装饰效果需在 GPU 管线中重做或优化，否则拖累帧率判据。
- 旧阅读数据重置：划线笔记、书签、阅读进度清空重建，用户已拍板接受。
- 原生视频叠层是例外：画面不经 WebGL2，播放器与画面之间的叠加、层级与交互要多维护一条路径。

## 链接

- 词表：[src/web/render/GLOSSARY.md](../../src/web/render/GLOSSARY.md)
- 词表：[src/core/reader/GLOSSARY.md](../../src/core/reader/GLOSSARY.md)
- 前置决策：[docs/adr/0001-scroll-only-reading.md](0001-scroll-only-reading.md)
- 调研记录（EdgeEver）：http://192.168.233.1:8787/memo/memo_e59692a16bed45dba78842c206014b59

## 实施状态（2026-12-23）

第一期（共享渲染层 + 文字阅读）已落地：文字阅读经共享 WebGL2 渲染层 `src/web/render/**`（单画布、单上下文、场景切换；文字排版/命中/重排引擎、控件库、语义 DOM 层、原生输入叠层）绘制，生产经 `mountGpuTextReader` 接入 `App.vue`（ReaderShell + ReaderScene + 设置/批注/书签/搜索/词典/朗读等桥 + 目录面板）。旧 DOM 文字阅读路径（CanvasReader / ScrollReader）已删除，不留回退。第二、三期页面迁移（书库/详情/发现/书源/订阅/我的与漫画/PDF/音视频界面）当时尚未进行，这些界面仍为 DOM 渲染（第二期后续状态见下节）。旧阅读数据清理、发布说明与第一期验收按 #204 执行；E2E 验收缝与基线见 `docs/agents/browser-e2e.md`。

## 实施状态（2026-12-26，第二期）

第二期（产品页面 GPU 壳化，#206–#212；前置 #205 应用壳与首页）已落地：9 条壳路由 `home / shelf / detail / search / explore / sources / rss / profile / storage`（`src/web/app/gpu-app-shell.ts` `initialRoute` 类型联合）全部由 `mountGpuAppShell` 壳宿主承载，页面切换在壳内切场景、不整页重建，状态与返回位置保持；旧应用壳 DOM（旧头/旧导航/旧页面容器）与死符号/死 CSS 已删除（t212a，`App.vue` −1469 行，另 +21 行新增），静态测试 `test/gpu-phase2.test.js` 守卫「无旧壳残留、无『旧 DOM 默认、GPU 可选』回退开关」。旧产品页面 DOM 路径（书库/详情/发现/书源/订阅/我的/存储）随各页接线卡逐页删除，不留 DOM 回退。漫画/PDF/音视频界面仍为 DOM 渲染，属第三期。第二期自动化验收已完成（build/typecheck/单测 1425 pass；全量三引擎 E2E 全部 `pass=83 known-fail=1 fail=0`、EXIT=0）；真机性能与真机键盘/读屏未执行，待基线设备执行后签收。第二期验收报告见 `docs/acceptance/phase2-gpu-shell.md`（数字与日志行号见其 §3）；E2E 验收缝与基线见 `docs/agents/browser-e2e.md`。

## 实施状态（2026-12-28，第三期）

第三期（媒体阅读器 GPU 化与收口，#213–#216）已落地：漫画/PDF 原版/音频/视频四类阅读器分别经 `mountGpuComicReader`/`mountGpuPdfReader`/`mountGpuAudioReader`/`mountGpuVideoReader` 切到共享 WebGL2 渲染层（ComicShell/PdfShell/AudioShell/VideoShell，t213–#215）；视频画面为原生 `<video data-role="gpu-video-overlay">` 叠层（正常模式下唯一不经渲染层绘制的可见内容，播放器控件仍由渲染层绘制；当前产品无歌词源，不涉及歌词界面），音频为隐藏 `<audio data-role="gpu-audio-engine">` 引擎。旧 DOM 阅读器路径已删除、不留回退：ComicReader.vue/PdfReader.vue/AudioReader.vue/VideoReader.vue/MediaControls.vue 与 App.vue 旧 chrome/阅读条/面板 DOM（t216a，静态契约 `test/gpu-phase3.test.js`）；确认/关于弹层迁 GPU 应用壳对话框（t216b），阅读页 App 级状态收口为 GPU 状态条组件 `ui-reader-status.ts` + 5 阅读器接入（t216c）。全站至此 GPU 化：9 壳路由 + 5 阅读器同一套渲染层；DOM 例外仅余——不可见语义/选区层（`#mo-semantic-dom`）、原生输入/IME（`[data-native-input-layer]`）、视频原生叠层、隐藏音频引擎、隐藏 file inputs、sr-only live 区（`reader-hint-live`）与无 WebGL2 错误页；离屏 Canvas2D 仅用于像素处理/字形图集/二维码解码，不入 DOM 做可见绘制。第三期阶段验收场景 `gpu-phase3-acceptance-gpu`（t216d）双浏览器（chromium/webkit）零漂移；自动化验收已完成（build/typecheck/单测 1659 pass；全量三引擎 E2E 见验收报告——t216d 终跑 chromium/webkit/firefox 三引擎，「双引擎」为 t216d 当时 firefox 补录前的旧称，t216e 更正）。**未执行/待签收**：真机性能采样、真机键盘/读屏（VoiceOver/TalkBack/桌面读屏）、iOS/Android 真机——待基线设备执行后签收；firefox 基线已于本卡补录至 94 条并零漂移复跑（卡中环境修复后执行；headless firefox 无 WebGL2 走守卫路径如实计 pass）；音频/视频壳 chrome 焦点不镜像语义层（焦点环仅 canvas 绘制）与无应用内返回节点曾为产品侧现状（t216d 验收报告 gap3）——t216e 已修复：AudioShell/VideoShell 补 `audio-back`/`video-back` 返回节点（焦点序首位，命中/Enter/Space/Escape → onBack → App `leaveReader` 回详情）与 `states.focused` 语义焦点镜像（与 comic/pdf 壳同口径），验收场景 `assertTabFocus` 音频/视频改 strict 并加返回/焦点真断言（详见 `docs/acceptance/phase3-readers.md` §6.4/§6.5 与 t216e 记录）。第三期验收报告见 `docs/acceptance/phase3-readers.md`（数字与日志行号见其 §3）；E2E 验收缝与基线见 `docs/agents/browser-e2e.md`。
