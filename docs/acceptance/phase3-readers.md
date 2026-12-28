# 第三期验收报告：阅读器 GPU 化与收口（#213–#216，规格 #194 第三期）

> 状态：**build/typecheck/单测（1659 pass / 0 fail）通过；新增第三期阶段验收场景 `gpu-phase3-acceptance-gpu` chromium/webkit 双浏览器首录与零漂移复跑通过；firefox 基线补录（84→94 条）与零漂移复跑通过（pass=94 fail=0，含一条过期条目更新，§3）；三引擎全量终跑见 §3；真机性能采样、真机键盘/读屏、iOS/Android 真机未执行，待基线设备签收（§6.1/§6.2）**。
> **t216e 更新（t216d 复核 blocking gap3 收口）**：音频/视频壳返回节点（`audio-back`/`video-back`，焦点序首位，命中/Enter/Space/Escape → onBack → App `leaveReader` 回详情）与语义焦点镜像（`states.focused`，与 comic/pdf 壳同口径）已修复（§6.4/§6.5 已修复）；验收场景 `assertTabFocus` 音频/视频改 strict 并加返回/焦点真断言；单测 1659 → **1666 pass / 0 fail**（新增返回几何/命中/焦点序/节点/焦点镜像/壳层接线断言，既有断言按新行为更新未弱化）；受影响基线截图重录与全量回归见 §6.10。
> 本报告随卡 t216d 提交；文中全部数字来自工作树（base `fc94605` + 本卡改动）的各次运行日志（§2、§7），日志路径逐处标注。

## 1. 范围与交付

第三期交付的是「媒体阅读器」整条链路的 GPU 化与全站收口（规格 #194 第三期，#213–#216）：

- **#213 漫画阅读器**：`mountGpuComicReader` + ComicShell（顶条/画质面板/失败重试/语义节点/键盘焦点）；生产接线并删旧 ComicReader.vue DOM（`f36fde4` t213a 场景核心、`1a59c26` t213a typecheck 修复、`ca397e1` t213b 壳层、`826ec0c` t213c 接线+删旧 DOM）；
- **#214 PDF 原版阅读器**：`mountGpuPdfReader` + PdfShell（顶条/工具栏/提示/错误条/焦点环/原生跳页字段）；生产接线并删旧 PdfReader.vue DOM；mock 为 b5 提供 `/e2e-fixture.pdf` 夹具，原版路径真实启用，`reader-pdf-original` 由 known-fail 转 normal（`3288251` t214a、`92a2917` t214b、`9d01cf3` t214c）；
- **#215 音频/视频阅读器**：`mountGpuAudioReader`/`mountGpuVideoReader` + AudioShell/VideoShell；视频画面为原生 `<video data-role="gpu-video-overlay">` 叠层（唯一不经渲染层绘制的可见内容），音频为隐藏 `<audio data-role="gpu-audio-engine">` 引擎；生产接线并删旧 AudioReader.vue/VideoReader.vue/MediaControls.vue DOM（`5d3f68c` t215a、`d56a17e` t215b、`fc2ee5c` t215b-fix、`80b217b` t215d、`1bc27e9` t215c）；
- **#216 第三期收口**：App.vue 旧 DOM 阅读器路径删除 + 静态契约 `test/gpu-phase3.test.js`（t216a，`091d6b6`；朗读提示链复核恢复 `54d2336`）；确认/关于弹层迁 GPU 应用壳对话框（t216b，`6778512`）；阅读页 App 级状态 DOM 收口为 GPU 状态条组件 `ui-reader-status.ts` + 5 阅读器接入（t216c，`bf76fce`；视频叠层避让 `93fc4b2`、音频状态文字补齐 `fc94605`）；**本卡 t216d**：第三期阶段验收场景 `gpu-phase3-acceptance-gpu`（`test/e2e/run.mjs`）+ 静态断言追加（`test/gpu-phase3.test.js`）+ 本验收报告与文档/发布说明更新；
- **旧路径零残留、不保留回退开关**：旧 DOM 阅读器路径（含旧 chrome/阅读条/面板/弹层）已删除（t216a/b/c）；静态测试断言无「旧 DOM 默认、GPU 可选」回退开关（§4 下方 grep 核对）。

第三期提交范围（base `fc94605` 往回含 #213 首提交，查过）：`#213–#216` 共 **18 提交**（`git log --oneline --no-merges f36fde4^..fc94605 | wc -l`；parent `1e5f218` 为第二期报告修复提交），与上方逐票清单合计 4+3+5+6=18 一致。

**全站现状**：9 条壳路由（第二期）+ 5 类阅读器（本期）全部由共享 WebGL2 渲染层承载；DOM 例外只剩 §5.2 清点的七类。

## 2. 验证环境与命令

- 环境：Linux 自动化环境（本机），Playwright **headless** chromium/webkit。**这不是真机**：无 iOS Safari、无 Android Chrome、无桌面真机浏览器、无读屏软件；headless 结果只能作自动回归，不能替代真机验收（§6）。
- **浏览器引擎（卡中变化，如实记录）**：卡开工时 `/root/.cache/ms-playwright` 只有 chromium/webkit/ffmpeg，**无 firefox**（firefox 探针证据 `/root/reader-proofs/t216d-e2e-full.log` firefox 段 `launchError=...Executable doesn't exist...`）。卡中 lead 修复环境补回三引擎（firefox-1586 新增；chromium/webkit 重装）；但 lead 安装的 webkit 为 ubuntu-24.04 构建，本机缺 libicu74/libjpeg8 系统库无法启动（启动错误查过），写手用本地 `dl/webkit-debian-13.zip`（昨日可用构建）原地恢复 webkit-2405（未联网、未删 lead 的安装物，ubuntu 构建留存于 `webkit-2405.ubuntu-broken`），三引擎启动冒烟全过（chromium 160.0.8195.19 / webkit 27.2 / firefox 162.0，查过）。本卡未执行任何 `playwright install`。
- Node v24.24.0（`package.json` engines 要求 `>=24.9.0`）、npm（与第一期相同，查过）。
- 全量命令（逐字，与前两期同口径；E2E 必带浏览器缓存路径）：

```bash
npm run build && npm run typecheck && node --test test/*.test.js
PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs --browsers=chromium,webkit
```

- **E2E 吃构建产物**：`run.mjs` 启动即检查 `dist/client/client.js`（`run.mjs` main 首行 guard，查过）；改动 `src/` 后必须先 `npm run build` 再跑 E2E（t211c 教训，口径见 [browser-e2e.md](../agents/browser-e2e.md)）。
- 运行时间与日志（均为本卡工作树 `/data/reader-worktrees/t216d`，base `fc94605` + 本卡改动）：合并验证（build/typecheck/单测）日志 `/root/reader-proofs/t216d-build-test.log`、全量单测终跑 `/root/reader-proofs/t216d-unit-final.log`（1659 pass，含本卡追加断言）；DOM 例外实测枚举日志 `/root/reader-proofs/t216d-dom-audit.log`、`/root/reader-proofs/t216d-dom-audit2.log`（临时探针脚本 `/tmp/t216d-dom-audit{,2}.mjs`，不进仓库）；新场景 chromium 首录 `/root/reader-proofs/t216d-e2e-chromium-first.log`；webkit 首录与 chromium 零漂移复跑 `/root/reader-proofs/t216d-e2e-chromium-webkit-record.log`；firefox 引擎缺失探针 + 首轮双引擎全量（webkit 段浏览器断连，§3 历史）`/root/reader-proofs/t216d-e2e-full.log`；firefox 补录 `/root/reader-proofs/t216d-e2e-firefox-update.log`；firefox 过期条目更新 `/root/reader-proofs/t216d-e2e-firefox-pdfentry.log`；firefox 零漂移验证 `/root/reader-proofs/t216d-e2e-firefox-verify.log`；三引擎全量终跑 `/root/reader-proofs/t216d-e2e-final3.log`（链标记 `/root/reader-proofs/t216d-e2e-chain2.log`）；抖动隔离复跑 `/root/reader-proofs/t216d-e2e-isolate-csp.log`、`/root/reader-proofs/t216d-e2e-isolate-sdl.log`。日志为运行的记录，不是长期证据；复现以 §7 命令为准。

## 3. 自动化结果

| 项 | 结果 |
| --- | --- |
| `npm run build`（vite 客户端 + 服务端 + 14 个 esbuild 入口） | 通过（`/root/reader-proofs/t216d-build-test.log`，EXIT=0 `:1983`，查过） |
| `npm run typecheck`（tsc + vue-tsc） | 通过（同上，EXIT=0，查过） |
| `node --test test/*.test.js` | **1659 pass / 0 fail**（终跑 `/root/reader-proofs/t216d-unit-final.log` `ℹ tests 1659 / ℹ pass 1659 / ℹ fail 0`，EXIT=0，查过；含 t216a `test/gpu-phase3.test.js` 与本卡追加的 2 条一致性断言，该文件共 20 例，单跑 `node --test test/gpu-phase3.test.js` 20 pass，查过。早期 `t216d-build-test.log` 为追加 2 断言前基线 1657 pass，一并留档） |
| E2E 新场景双浏览器（`--only=gpu-phase3-acceptance-gpu --update` 首录） | chromium **pass=1**（`t216d-e2e-chromium-first.log`，25170ms，consoleErrors=[]）；webkit **pass=1**（`t216d-e2e-chromium-webkit-record.log` STEP2，新增截图 7 张） |
| E2E 新场景零漂移复跑（不带 `--update`） | chromium 用例自身 ✓（`t216d-e2e-chromium-webkit-record.log` STEP1 `✓ [chromium] gpu-phase3-acceptance-gpu (25237ms)`；同日志「与基线不一致」为 `--only` 未运行项噪音，无本用例漂移行，口径见 browser-e2e.md「`--only` 的 exit=1 噪音口径」）；双引擎确定性零漂移由下方全量终跑收口 |
| E2E 全量终跑（三引擎） | 见下方全量终跑表 |

### 全量终跑（`t216d-e2e-final3.log`，工作树 base `fc94605` + 本卡改动）

全量命令（逐字）：`PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs`（默认 chromium,webkit,firefox；链标记 `/root/reader-proofs/t216d-e2e-chain2.log` STEP-E）。

| 引擎 | pass | known-fail | fail | 基线对比 |
| --- | --- | --- | --- | --- |
| chromium | **93** | 0 | **1**（`controls-scroll-perf`，负载抖动，见下） | 唯一漂移 = `controls-scroll-perf` 状态（pass→fail） |
| webkit | **93** | 0 | **1**（`semantic-dom-layer`，台账既有抖动，见下） | 唯一漂移 = `semantic-dom-layer` 状态（pass→fail） |
| firefox | **94** | 0 | **0** | ✓ 与基线一致（零漂移） |

汇总原文（`t216d-e2e-final3.log`）：`chromium: pass=93 known-fail=0 fail=1` / `webkit: pass=93 known-fail=0 fail=1` / `firefox: pass=94 known-fail=0 fail=0`；EXIT=1（两个抖动失败 + 对应两条基线状态差异，`非预期失败/缺口变化: 4`）。新场景 `gpu-phase3-acceptance-gpu` 三引擎全过（chromium 24792ms / webkit 24800ms / firefox 守卫路径 ✓），且三引擎基线对比均无该例漂移行。

**两个抖动隔离复跑确认（空闲复跑，沿用 phase2 报告写法）**：

- `controls-scroll-perf`（chromium）：全量失败明细 `p95 帧间隔应 ≤33ms(实际 33.3ms)`——与第一期报告记录的既有抖动（t204e3，`/tmp/proofs/t204e3-parent.log:1148`，同为 33.3ms 越阈）逐字同值；隔离复跑 `--only=controls-scroll-perf --browsers=chromium` ✓（12724ms，`pass=1 fail=0`，`/root/reader-proofs/t216d-e2e-isolate-csp.log`；该日志「与基线不一致」为 `--only` 未运行项噪音，口径见 browser-e2e.md）。
- `semantic-dom-layer`（webkit）：全量失败明细 `滚动后列表窗口节点应与 registry 一致(DOM 14 vs registry 15)`——台账既有抖动（t203e 条目「webkit semantic-dom-layer DOM15 vs registry14（父 attempt1，隔离重跑通过）」，open 待用户项目收尾拍板；本卡观察到同类反向着数差）；隔离复跑 `--only=semantic-dom-layer --browsers=webkit` ✓（5188ms，`pass=1 fail=0`，`/root/reader-proofs/t216d-e2e-isolate-sdl.log`，同噪音口径）。
- 两失败均为负载/时序类抖动（全量运行时机器 load average 5.16、343 个历史僵尸进程，`uptime`/`ps` 查过），与本卡改动无因果（本卡未触及这两用例与相关产品代码）；两例基线条目保持 pass 形态，本卡未重录。

**历史（首轮双引擎全量 `t216d-e2e-full.log`，被上方三引擎终跑取代）**：chromium 段 `pass=94 fail=0`、基线对比 0 差异（以 compareBaseline 同口径独立复算，查过）；webkit 段在第 ~85 例处浏览器断连（`context.close` 栈 + WPEWebkit automation CRITICAL 警告，负载下一次性不稳定；同构建在三引擎终跑中完整跑完 94 例），未产出汇总。其后 lead 修复环境（§6.3）、firefox 补录/复跑（下方），再以三引擎终跑收口。

### firefox 基线补录与复跑（lead 修复环境后执行，§6.3）

- **补录**（`--browsers=firefox --update`，日志 `/root/reader-proofs/t216d-e2e-firefox-update.log`）：firefox 基线 **84 → 94 条**，本次运行 `pass=94 known-fail=0 fail=0`、EXIT=0；新增 10 条（4 生产阅读 + `reader-status-gpu` + 4 smoke + `gpu-phase3-acceptance-gpu`），全部经无 WebGL2 守卫走错误页断言计 pass（日志内「无 WebGL2 引擎(环境事实)」行逐例可见）；firefox 无 WebGL2 路径不产截图，新增截图 0 张（基线 `screenshots/` 仍 10 张）。
- **过期条目更新（确有必要，写明）**：基线原有 `reader-pdf-original` 为 t212fix 时点（t214c 之前）的 known-fail 条目（快照为旧详情 DOM 文案）；t214c 已将该用例转 normal 且 firefox 基线当时未重录（browser-e2e.md 历史记录已注明该缺口）。本卡删除该过期条目并以 `--only=reader-pdf-original --browsers=firefox --update` 追加新 pass 条目（守卫路径错误页快照，日志 `/root/reader-proofs/t216d-e2e-firefox-pdfentry.log`，EXIT=0）。其余 93 条旧条目核查为错误页 pass 形态、与当前断言一致（查过：reader-comic/reader-audio/reader-video/boot-shelf/gpu-phase2 等快照均为 no-WebGL2 错误页文案），未动。
- **零漂移复跑**（不带 `--update`，日志 `/root/reader-proofs/t216d-e2e-firefox-verify.log`）：`pass=94 known-fail=0 fail=0`、与基线一致、EXIT=0（STEP-D，`/root/reader-proofs/t216d-e2e-chain2.log`）。
- 新场景 `gpu-phase3-acceptance-gpu` 在 firefox 上经 `hasWebGL2`/`assertNoWebGL2ErrorPage` 守卫如实断言错误页计 pass（实测验证，非推断；补录日志含该例 ✓ 行）。

### 截图视觉基线（`test/e2e/baseline/`，查过）

- 本卡新增截图（chromium/webkit 各 7 张，`--update` 增量追加、旧截图不覆盖）：`gpu-phase3-acceptance-gpu-{text,comic,audio,video,pdf}.png`（5 阅读器桌面）、`gpu-phase3-acceptance-gpu.png`（收尾 home 桌面）、`gpu-phase3-acceptance-gpu-mobile.png`（home 移动 375×667）。
- 视觉核对结论（与 phase2 报告一致口径）：截图作为视觉等价证据，不逐像素比对；5 阅读器截图各呈现其 GPU 壳渲染面（文字/漫画/PDF 页面、音频/视频播放器控件），无未绘制空白、无旧 DOM 残影；**真机视觉抽样未执行**（§6.1）。
- 说明（如实）：chromium 基线的 `gpu-phase3-acceptance-gpu-text.png` 首录于本卡第 3 次运行（该次运行在文字阅读器全部断言通过后的退出点击步骤失败，与截图内容无关；第 4 次全通过运行因「旧截图不删不盖」未覆盖）。该图与通过运行的文字阅读器渲染面同路径同内容。
- firefox 基线 `screenshots/` 保持 10 张（t212fix 时点；firefox 无 WebGL2 路径不产截图，补录新增 0 张，如实记录）。

## 4. 需求对照（规格 #194 用户故事与测试决策）

每条注明证据与覆盖结论。「自动化已覆盖」指 headless E2E/单测已断言；「部分覆盖」或「未验证」如实说明。故事全文见 issue #194。

| 故事 | 内容（摘） | 证据 | 结论 |
| --- | --- | --- | --- |
| 1 | 所有页面与阅读器同一套 GPU 渲染层 | 9 壳路由（第二期）+ 5 阅读器（本期）全走共享渲染层；`test/gpu-phase3.test.js` 静态断言旧路径零残留；`gpu-phase3-acceptance-gpu` 走查 5 阅读器宿主 | 自动化已覆盖 |
| 2 | 全站共用渲染器与画布，页面切换不闪烁 | `gpu-phase2-acceptance-gpu` ①（九壳路由 canvas 同身份 + rAF 探针）；`gpu-phase3-acceptance-gpu` 每阅读器恰 1 张 WebGL2 canvas、宿主会话内同元素（expando `__p3`） | 自动化已覆盖 |
| 3 | 各页滚动跑满刷新率 | 自动化仅 headless 采样（`text-scroll-perf`/`controls-scroll-perf`/`reader-scene-perf`），**真机帧率判据未执行** | **未验证（待真机，§6.1）** |
| 4–14 | 文字阅读模型/定位/设置/排版/选区/笔记/书签/朗读/搜索/词典 | 第一期交付（`phase1-gpu-reading.md`）；相关用例（`gpu-reader-production-gpu`、`reader-settings-*`、`reader-selection-*`、`reader-note*`、`reader-bookmarks-gpu`、`reader-speech-*`、`reader-search*`、`reader-dict-gpu`、`reader-203-acceptance-gpu` 等）第三期零回归（全量终跑 §3） | 自动化已覆盖（第一期报告为准） |
| 15 | 漫画页面加载/缩放/平移/进度/错误状态 GPU 下流畅且行为不变 | t213（`mountGpuComicReader` + ComicShell）；`gpu-comic-production-gpu`（宿主/画质面板/灰度/Escape/回详情）；`gpu-phase3-acceptance-gpu` 漫画段（canvas/DOM 清点/语义节点/Tab）；**真机流畅性未执行** | **部分覆盖（自动化已覆盖；真机未执行，§6.1）** |
| 16 | PDF 页面新渲染层正常显示，缩放/滚动/跳页/进度保留 | t214（PdfShell）；`gpu-pdf-production-gpu`（翻页/缩放/适应宽度/原生跳页/双路返回）；`reader-pdf-original`（normal，夹具原版）；`gpu-phase3-acceptance-gpu` PDF 段 | 自动化已覆盖 |
| 17 | 音频播放控件/进度/交互由共享渲染层绘制 | t215（AudioShell）；`gpu-audio-production-gpu`（隐藏引擎/下一章/播放→saveProgress）；`gpu-phase3-acceptance-gpu` 音频段（隐藏引擎无 controls 不可见断言） | 自动化已覆盖 |
| 18 | 视频画面按原生叠层显示在正确位置与层级，控件与歌词由渲染层绘制且对齐 | t215（VideoShell）；`gpu-video-production-gpu`（叠层 src/elementFromPoint/播放）；`gpu-phase3-acceptance-gpu` 视频段（唯一 `<video>`、elementFromPoint 命中中心、旧 `.mo-video` 0） | 视频叠层与控件自动化已覆盖；**歌词：当前产品无歌词源**（`git grep -il "lyric\|lrc" main -- src/` 0 命中，旧版亦无），歌词子句不适用、无实现与测试（#t217 F1 如实登记） |
| 19 | 原生输入/粘贴/光标/IME | 第二期（`gpu-search-gpu` 等）+ `native-input-layer`/`native-ime-clipboard`；`gpu-phase3-acceptance-gpu` DOM 清点允许原生输入层（PDF 跳页字段/detail 智能筛选字段实测在列，`t216d-dom-audit.log`） | 自动化已覆盖 |
| 20 | Tab/方向键/回车/空格/Esc 全站导航、焦点可见 | `gpu-phase3-acceptance-gpu` 键盘段：五阅读器壳 Tab 均恰一个 `[data-focused=true]` + aria-activedescendant（t216e：音频/视频壳已补 `states.focused` 焦点镜像，strict=false 豁免删除，§6.4 已修复）；**仅 DOM 层断言，真机读屏覆盖不含** | **部分覆盖（键盘导航 DOM 层五阅读器全覆盖；真机读屏未执行，§6.2）** |
| 21 | 读屏读到正文/标题/按钮/状态，语义与视觉同步 | 语义层自动化断言（`semantic-dom-layer` 等 + 本场景语义节点 role/aria-label）；**VoiceOver/TalkBack/桌面读屏真机未执行** | **未验证（待真机，§6.2）** |
| 22 | 触摸滚动/拖拽手柄/长按/滑动 | `reader-selection-touch-gpu`（touch 指针序列）等（第一期）；**真机触摸未执行** | **部分覆盖（自动化模拟触摸已覆盖；真机未执行，§6.1）** |
| 23 | 窗口缩放/横竖屏/软键盘/字体改变重排版不丢位置 | `reader-scene-*`/`reader-settings-*` 重排断言（第一期）+ 本场景移动视口截图（375×667 resize 回流）；**真机软键盘/横竖屏未执行** | **部分覆盖（自动化已覆盖；真机未执行，§6.1）** |
| 24 | 页面切换状态与返回位置稳定、不闪白不重建 | `gpu-phase2-acceptance-gpu` ②（滚动/关键词/tab 保持 + 探针） | 自动化已覆盖（第二期报告为准） |
| 25 | 书架封面与图片解码、列表滚动流畅 | `gpu-shelf-gpu`（封面缓存/网格滚动）；**真机流畅性未执行** | **部分覆盖（自动化已覆盖；真机未执行，§6.1）** |
| 26 | 加载/空/错误/弹窗/提示视觉状态一致、无未绘制空白 | `gpu-phase2-acceptance-gpu` ③ + `gpu-phase3-acceptance-gpu` DOM 清点（语义节点带 role/aria-label、层外无可见文本、截图无空白面）；t216c 状态条 GPU 化（加载/错误/空章节提示入 canvas） | 自动化已覆盖 |
| 27 | 无 WebGL2/上下文丢失恢复失败见明确错误页 | `renderer-no-webgl2`/`renderer-context-loss`（#196）+ 全部 GPU 用例 `assertNoWebGL2ErrorPage` 守卫（含本场景）；`home-error-shelf` 活降级入口保留（静态断言） | 自动化已覆盖 |
| 28 | 上下文恢复成功后继续当前页面并重建资源 | `renderer-context-loss`（lose→restore：状态 ready、上下文代际递增、纹理懒重传、回当前场景） | 自动化已覆盖 |
| 29 | 后台加载/解析/索引/网络等待不阻塞已显示界面 | mock 环境无真实后台负载，**未单独自动化**（headless mock 下该面不可测）；真机待验证 | **未验证（待真机，§6.1）** |
| 30–31 | 全站同标真机帧率验收/基线设备统一交互脚本采样 | **未执行**（本机无真机基线设备）；headless 采样仅证明链路可回归 | **未验证（待真机，§6.1）** |
| 32 | 目标浏览器行为一致；WebView 支持 WebGL2 可运行 | 支持面为决策口径（ADR-0002）；headless 三引擎 E2E 一致性已验（firefox 走无 WebGL2 守卫路径）；**iOS/Android/WebView 与桌面 Firefox 真实 WebGL2 渲染未在本机验证**（headless firefox 无 WebGL2，§6.6） | **部分覆盖（自动化三引擎已覆盖；其余待真机）** |
| 33 | 导入/导出/备份恢复入口可操作 | `gpu-sources-gpu`/`gpu-profile-gpu`/`gpu-storage-gpu` 及生产例（第二期）；书库导入路由隐藏 file inputs 入 DOM 清点允许清单（`t216d-dom-audit2.log` shelf 段） | 自动化已覆盖 |
| 34 | 全站只有一套渲染层，不维护双渲染路径 | t212a/t216a 删旧 DOM；静态断言无回退开关（`test/gpu-phase2.test.js`/`test/gpu-phase3.test.js`）；§4 下方 grep 核对 0 命中；本场景全页单 canvas 断言 | 自动化已覆盖 |
| 35 | 每期独立演示，旧 DOM 直接替换不保留回退 | 各阅读器接线卡逐页删旧 DOM（t213c/t214c/t215c/t216a）；无回退开关（同上） | 自动化已覆盖 |
| 36 | 键盘/划词/复制/笔记高亮真机读屏逐项可用 | 划词/复制/笔记自动化已覆盖（第一期）；**真机读屏逐项未执行** | **未验证（待真机，§6.2）** |

### 测试决策对照（规格 #194「测试决策」节）

| 决策 | 落地 | 结论 |
| --- | --- | --- |
| 好测试只验证外部行为（语义层/选区/交互/视觉/帧时间，不锁定着色器与内部绘制） | 本场景断言 DOM 清点/语义节点/elementFromPoint/截图，不断言绘制调用 | 符合 |
| 主测试缝：真实浏览器 E2E（构建产物 + 真实 App.vue + 三引擎） | `run.mjs` 94 用例 × chromium/webkit/firefox 三引擎（firefox 无 WebGL2 走守卫路径）；本场景真 `App.vue` 非冒烟页 | 符合 |
| 既有单测缝保留（node --test 纯函数） | 1659 pass（§3）；`test/gpu-phase3.test.js` 20 例静态契约 | 符合 |
| 浏览器验收内容（语义层/选区/键盘/触屏/上下文丢失/导航/媒体叠层对齐；截图视觉等价不逐像素） | 对应用例齐备（§4 表）；截图为视觉等价证据（§3 截图节） | 符合 |
| 无障碍测试（VoiceOver/TalkBack/桌面读屏真机逐项） | **未执行**（§6.2） | 未执行，待签收 |
| 性能测试（真机帧率/长任务采样） | **未执行**（§6.1）；headless 采样仅链路回归 | 未执行，待签收 |
| 视觉基线（旧 DOM 版本对照） | 旧 DOM 版本已删除、不可再渲染，逐版对照不可执行；截图入库作视觉基线（§3），视觉等价靠用例断言 + 截图人工核对 | 口径调整如实记录（未按原文执行，**待用户/lead 拍板**，§6.11） |
| 上下文丢失与不支持场景（错误页/恢复后继续阅读） | `renderer-no-webgl2`/`renderer-context-loss` + 错误页守卫 | 符合 |

### 旧路径无残留核对（grep 命令与结果，查过）

在 `/data/reader-worktrees/t216d` 工作树执行（base `fc94605` + 本卡改动；本卡不改 `src/`，产品代码与 base 一致）：

```bash
# ① 旧阅读器组件文件（应全部不存在）
for f in ComicReader.vue PdfReader.vue AudioReader.vue VideoReader.vue MediaControls.vue CanvasReader.vue ScrollReader.vue StatePanel.vue; do
  test -e "src/web/reader/$f" -o -e "src/web/app/$f" && echo "EXISTS: $f"; done; echo done
# ② 旧 DOM 类/testid 在 App.vue（应 0 命中；test/gpu-phase3.test.js 同口径全文断言）
for s in mo-chrome mo-reader-bars mo-reader-rail mo-speech-bar mo-auto-page mo-settings-sheet confirm-mask about-password-note; do
  grep -c "$s" src/web/app/App.vue; done
# ③ 回退开关标识（应 0 命中）
for s in canvas2d Canvas2D domFallback legacyDomReader useLegacyReader; do grep -c "$s" src/web/app/App.vue; done
```

结果：① 无 EXISTS 输出（8 文件均不存在）；②③ 全部 **0 命中**（`test/gpu-phase3.test.js` 20 例静态断言逐字守卫，§3 单测行）。运行时页面级清点由 `gpu-phase3-acceptance-gpu` 的 `assertNoOldDom` 承担（§5.2，清单外元素 0）。

## 5. 关键验收：`gpu-phase3-acceptance-gpu`（t216d）

第三期阶段验收场景（`run.mjs:25994` 起，查过）：真 `App.vue`（非 smoke 页），作为 #216 的验收缝。巡览路线：home → shelf → 《三体》详情→文字阅读→返回 → 《漫画·测试》→ 《有声·测试》→ 《视频·测试》→ 《PDF·本地》→ home 收尾。

### 5.1 逐阅读器断言面

- **宿主与画布**：每阅读器宿主 `[data-testid="gpu-{reader|comic|audio|video|pdf}-host"]` 可见；全页恰 1 张 canvas 且为 WebGL2、上下文不丢；宿主会话内 canvas 同元素（expando `__p3` 身份）。
- **DOM 例外运行时清点**（§5.2）：清单外元素 0、层外可见文本 0、`<img>` 0、语义容器恰 1。
- **旧 DOM 零残留**：34 个旧类名 + 29 个旧 testid（含 confirm-mask/about-*）页面级 0（`assertNoOldDom`）。
- **语义节点**：文字 `shell-back/shell-toc/shell-search/shell-settings/shell-more`、漫画 `comic-back/comic-quality-toggle`、音频 `audio-back`（t216e 返回）/`audio-book/audio-title/audio-source-label`、视频 `video-back`（t216e 返回）/`video-book/video-title/video-source-label`、PDF 九件（`pdf-back`…`pdf-zoom-label`），role/aria-label 非空。
- **键盘**：五阅读器壳 Tab 均恰一个 `[data-focused=true]` + canvas `aria-activedescendant` 指向它（t216e：音频/视频壳已补焦点镜像，§6.4 已修复；首个 Tab 焦点=各阅读器返回节点）。DOM 焦点始终在 canvas。真机读屏覆盖不含（如实声明）。
- **媒体例外专项**：视频——唯一 `<video data-role="gpu-video-overlay">` 且 `elementFromPoint` 命中其中心；音频——唯一 `<audio data-role="gpu-audio-engine">`、无 controls、不可见（opacity 0/屏外）。
- **截图**：5 阅读器桌面 + home 桌面 + home 移动（375×667）；全程零 pageerror/console error。
- **无 WebGL2 守卫**：`hasWebGL2` 探测，无 WebGL2 走 `assertNoWebGL2ErrorPage`（同 t212fix 口径），不产截图。

### 5.2 DOM 例外清点：允许清单（t216d 实测枚举）

允许清单以 t216b/t216c 落地后的真实 DOM 为准——先实测枚举再写断言（临时探针 `/tmp/t216d-dom-audit{,2}.mjs`，日志 `/root/reader-proofs/t216d-dom-audit.log`（home + 5 阅读器）、`t216d-dom-audit2.log`（shelf/detail）；枚举结果即下列清单，逐条查过）：

1. **文档骨架**：html/head/body/meta/title/style/link/script（title/style 的「文本」非渲染内容）；
2. **测试宿主 chrome**：`#app-shell`/`#sidebar-root`（含侧栏面板钮「墨读」——宿主侧栏，phase2 同排除）/`#main-root`/`pre#fatal`；
3. **DSH 槽位包装**：`.mo-reader-host`（`src/web/shell.ts:29`，插件槽位容器，查过）；
4. **应用根**：`.mo`（阅读态加 `.mo-reading-mode`）；
5. **壳宿主**：`gpu-home-host`/`gpu-detail-host`（`.mo-gpu-home-host`）；
6. **阅读壳容器链**：`.mo-shell`/`.mo-shell-reader`/`.mo-body`/`.mo-body-reader`/`.mo-reader`/`.mo-reader-canvas`/`.mo-gpu-reader-host`；
7. **5 个 GPU 阅读宿主**：`gpu-reader-host`/`gpu-pdf-host`/`gpu-comic-host`/`gpu-audio-host`/`gpu-video-host`；
8. **挂载控制器根包装**：宿主内 root div（`gpu-*-reader.ts` 的 `document.createElement('div')`，承载 canvas/语义层/媒体元素；t216d 实测发现并归类，查过 5 个控制器源码）；
9. **单 canvas**：全页恰 1 张 WebGL2 主画布（离屏 2D canvas 不入 DOM——运行时 `<img>`=0、canvas=1 断言；离屏用途 grep 证据见 §5.3）；
10. **语义/选区层**：`#mo-semantic-dom` 容器与其 `[data-semantic-id]` 节点（opacity:0/pointer-events:none）；
11. **原生输入/IME 层**：`[data-native-input-layer]` 与其 input/textarea/select（实测：PDF 跳页字段 `pdf-page-input`、detail 智能筛选 `detail-toc-smart`、音频壳层；`t216d-dom-audit.log`）；
12. **视频原生叠层**：`video[data-role="gpu-video-overlay"]`——仅视频阅读器恰 1，可见，elementFromPoint 命中中心（唯一不经渲染层的可见内容）；
13. **音频隐藏引擎**：`audio[data-role="gpu-audio-engine"]`——仅音频阅读器恰 1，无 controls，不可见（left:-9999px/opacity:0）；
14. **隐藏 file inputs**：书库导入路由的 `shelf-import-input`/`shelf-import-folder-input`/`shelf-import-meta-input`/封面 input 与我的路由 `backup-import-input`（display:none 包装，`t216d-dom-audit2.log` shelf 段）；
15. **sr-only live 区**：`reader-hint-live`（`.mo-sr-only` role=status aria-live=polite；实测含朗读不可用提示文案——读屏语义，视觉不可见）；
16. **错误页（no-WebGL2 路径）**：`render-error-page`/`mo-home-error-shelf`（仅无 WebGL2 引擎时存在）。

**可见 DOM 样式面例外（#t217 F5 补记，2 处；domAudit 只查元素/文本、不查 style 属性，故独立于上表元素清单）**：① `.mo` 根 inline 背景色——阅读态主题背景（`App.vue` 模板 `:style="view === 'reader' ? { background: readerThemeColors.bg } : undefined"`，位于画布后/不可见面积，不绘制内容）；② `.mo-reader-canvas` CSS `filter: brightness()`——容器级亮度后处理（`readerBrightnessStyle` 计算属性挂容器 style，亮度设置实现，不绘制内容）。两处均标为「可见 DOM 样式面例外（非内容绘制）」；本卡不改产品代码，文档化例外。

三类例外归组（卡片口径）：①语义/选区层 = 第 10 项；②原生输入/IME = 第 11、14 项（原生输入字段 + 隐藏 file inputs）；③视频原生叠层 = 第 12 项。音频隐藏引擎（13）、sr-only live 区（15）为同属「非可见绘制面」的既有例外；错误页（16）为**失败态可见 DOM 例外**（仅无 WebGL2/恢复失败时存在且可见，规格失败策略要求；不属于「非可见绘制面」）。confirm/about 已迁 GPU 壳对话框（t216b）：运行时清点无 `confirm-mask`/`about-*` DOM（`assertNoOldDom` 0；对话框语义与开合由 `gpu-shelf-gpu` 的 `shell-dialog` 断言覆盖，run.mjs:941-972，查过）。

**断言结果**（全量终跑日志 §3）：home/shelf/detail/5 阅读器共 8 个清点站，清单外元素 **0**、层外可见文本 **0**、`<img>` **0**、canvas 恰 1（WebGL2）。

### 5.3 离屏 Canvas2D 用途（非可见绘制，grep 证据，查过）

全页单 canvas 断言（§5.2 第 9 项）之外，离屏 2D canvas 仅用于像素处理，不入 DOM 做可见绘制：

```bash
grep -rn "getContext('2d')" src/web/render/ src/web/reader/ src/web/app/ --include=*.ts | grep -v smoke
```

- `src/web/render/comic-scene.ts:856,874`：漫画原图缓存与画质像素滤镜工作画布（亮度/对比度/灰度/墨水屏，`getImageData`/`putImageData`，产物作纹理源）；
- `src/web/render/text-atlas.ts:244,374`：字形图集离屏光栅化（scratch + atlas canvas）；
- `src/web/render/text-fonts.ts:48`：字体度量离屏画布；
- `src/web/app/gpu-app-shell.ts:7111`：扫码弹层 jsQR 二维码解码（createImageBitmap + 离屏 canvas）。

主画布创建处 `src/web/render/renderer.ts:99` 为 WebGL2（`probeWebGL2`；无 WebGL2 即移除画布走错误页，查过）。可见文字/图元/控件全部经 WebGL2 纹理 quad 绘制；无 Canvas2D 可见绘制面。

## 6. 已知缺口与未验证项（诚实签收）

### 6.1 真机性能验收：**未执行，待签收**

本机无真机基线设备、无 120/144Hz 真实刷新率环境。规格 #194 真机性能判据（每段交互采样 ≥5s、p95 帧时间 ≤1 帧+0.5ms、超 1.5 刷新周期帧 ≤1%、无 >50ms 长任务）对第三期新增的漫画/PDF/音频/视频阅读界面**未执行**；headless 采样只证明自动化链路可回归。真机待办清单与第一期报告 §5.1/第二期报告 §6.1 相同（设备/交互脚本/采样判据/记录方式），验收面扩展到 5 阅读器与全站巡览。音视频原生播放画面不纳入自绘帧率验收（规格 #194「不在范围」），播放器控件界面仍在范围内。

### 6.2 真机键盘/读屏验收：**未执行，待签收**

VoiceOver（iOS/macOS）、TalkBack（Android）、桌面读屏（NVDA/JAWS）均未在真机执行；`gpu-phase3-acceptance-gpu` 的键盘断言仅 DOM 层（焦点环画在 canvas + `aria-activedescendant`），真机读屏下的语义同步体验未验证。故事 21/36 的真机项不在本期签收范围。

### 6.3 卡中 firefox 引擎缺失（**已由 lead 修复环境后闭环**）与 webkit 构建恢复

卡开工时本机无 firefox 引擎（探针证据 `/root/reader-proofs/t216d-e2e-full.log`），卡片禁止联网安装， firefox 补录一度不可执行。**卡中 lead 修复环境补回三引擎**（firefox-1586 新增）；lead 安装的 webkit 为 ubuntu-24.04 构建、本机缺 libicu74/libjpeg8 无法启动，写手以本地 `dl/webkit-debian-13.zip`（昨日可用构建）原地恢复 webkit-2405（未联网；lead 的 ubuntu 构建留存于 `webkit-2405.ubuntu-broken` 未删；本卡未执行 `playwright install`）。firefox 基线补录（84→94，含一条过期条目更新）与零漂移复跑已完成（§3）；三引擎全量终跑见 §3。**遗留环境事项（非本卡范围）**：webkit-2405 现为 debian 构建（可用），ubuntu 构建的系统库依赖若需启用须另装 libicu74/libjpeg8，交 lead/用户决策。

### 6.4 音频/视频壳 chrome 焦点不镜像语义层（~~产品侧现状~~ **t216e 已修复**）

t216d 实测（探针 `/tmp/t216d-tab-probe.mjs`，日志留档于本卡会话）：AudioShell/VideoShell 的 Tab 焦点环只画在 canvas（focusId 内部态），语义层不镜像——Tab 后 `[data-focused=true]` 为 0、`aria-activedescendant` 为 null（状态条动作节点除外，干净挂载无此类行）。文字/漫画/PDF 壳正常镜像（恰一个聚焦节点）。

**t216e 修复（t216d 复核 blocking gap3 之一）**：`audioShellNodes`/`videoShellNodes` 增 `focusId` 参数，按 comic-shell.ts:458/pdf-shell.ts:412 同口径只对焦点节点合并 `states: { ...(states ?? {}), focused: true }`（不破坏 disabled/busy/error 等既有 states；audio-stop/audio-rate 原生字段 id 不在节点集合，find 落空即不写，不可聚焦节点永不写入）；`AudioShell.nodes()`/`VideoShell.nodes()` 传 `this.focusId`，焦点变化经 syncRegistry 签名变化写入 registry → SemanticDomLayer 落 `data-focused="true"` + canvas `aria-activedescendant`。验收场景 `assertTabFocus` 音频/视频 strict=false 豁免分支删除，五阅读器一律 strict（恰一个聚焦节点 + activedescendant 指向 + 首个 Tab 焦点=返回节点）。证据：单测 `test/gpu-audio.test.js`「audioShellNodes:焦点镜像…」、`test/gpu-video.test.js`「#t216e videoShellNodes:焦点镜像…」、`test/gpu-reader-status-shell.test.js` 两壳接线测试（Tab/命中后 nodes() focused 镜像）；E2E 冒烟步骤⑭（Tab→back→prev/Shift+Tab 回绕 data-focused 唯一 + aria-activedescendant 跟随）与验收场景焦点镜像真断言（日志 `/root/reader-proofs/t216e-e2e-*.log`）。修复 commit：分支 `spec/194-t216e` 本卡提交（base `466103b`；哈希见 t216e dsh:proof）。

### 6.5 音频/视频壳无应用内返回节点（~~产品侧现状~~ **t216e 已修复**）

t216d 现状：AudioShell/VideoShell 无 back 语义节点、Escape 无动作（旧 `audio-shell.ts:457`/`video-shell.ts:470` 注释「Escape 及其余键:无动作」）；退出阅读页依赖宿主返回（DSH 槽位）或整页重载；场景退出音频/视频经整页重载（`gotoShelf` 既有兜底口径）。

**t216e 修复（t216d 复核 blocking gap3 之一）**：AudioShell/VideoShell 增 `audio-back`/`video-back` 语义节点（role button、name「返回」、焦点序首位、所有相位常驻——错误/外部/空态也能返回）；布局顶条左新增 44×44 返回矩形（音频卡片整体让出顶部带、视频书名列/标题右移避让，320/390 窄屏不溢出，`audioLayout`/`videoLayout` 纯函数 + 单测；视频状态条顶缘取返回钮下缘避让，不与返回钮重叠）；壳 `draw` 沿 comic/pdf 返回绘制风格画返回钮（共享渲染层，不新增 DOM）；命中优先（`audioShellHit`/`videoShellHit` 首位判返回，视频 error 态控件禁用不挡返回）；`Enter`/`Space`/`Escape` 激活 → `onBack`（对照 pdf-shell/comic-shell 口径，`onInputPrevent` 加 Escape）；控制器 `GpuAudioReaderMountOptions`/`GpuVideoReaderMountOptions` 增 `onBack` 透传壳层；`App.vue` 音频/视频挂载传 `onBack: () => leaveReader()`（返回 → 详情路由 `gpu-detail-host`；控制器随 active watch 销毁，音频元素/视频叠层/监听清干净）。验收场景音频/视频退出改 back-node（整页重载兜底作废）并加「点击返回→详情路由→再进阅读器可继续→再返回」真链路；生产场景加「点击 audio-back/video-back→详情路由」断言。证据：单测（返回几何/命中/焦点序/节点/壳层接线，`test/gpu-audio.test.js`、`test/gpu-video.test.js`、`test/gpu-reader-status-shell.test.js`）；E2E 冒烟步骤⑭（返回节点/焦点镜像/Enter+点击+Escape 各 onBack 计次）、生产场景步骤 5.5、验收场景返回真链路（日志 `/root/reader-proofs/t216e-e2e-*.log`）。修复 commit：分支 `spec/194-t216e` 本卡提交（base `466103b`；哈希见 t216e dsh:proof）。

### 6.6 headless firefox 无 WebGL2（实测确认的已知状态）

三引擎行为如实（沿用前各期）：chromium/webkit 真实 GPU 渲染；headless firefox 无 WebGL2（环境事实，t216d 补录/复跑日志逐例「无 WebGL2 引擎(环境事实)」行实测确认）。t212fix 起 GPU 用例带 `hasWebGL2`/`assertNoWebGL2ErrorPage` 前置守卫；firefox 全量 `pass=94 known-fail=0 fail=0`、零漂移（§3，较 t212fix 时点的 83/1/0 变化：`reader-pdf-original` 已于 t214c 转 normal，known-fail 清零）。桌面 Firefox 真实 WebGL2 渲染行为仍未在本机验证（headless 拿不到 WebGL2），待真机签收。

### 6.7 `--only` 过滤的 exit=1 噪音口径

用 `--only` 单跑用例时，基线里未运行的用例会报「本次未运行(--only 过滤?)」基线差异，且全过仍 exit=1——设计如此（browser-e2e.md「基线语义」节），不是用例失败。判读 `--only` 结果看该用例自身的 ✓/✗，不看 exit code。本卡首录/复跑日志中的该噪音均按此口径判读。

### 6.8 非阻塞建议台账汇总

本卡（t216d）未产生新的非阻塞建议条目（写手卡，复核由复核者另做）。既有台账（EdgeEver「本地 Qwen 编排非阻塞建议台账」`memo_75668d67d6a54e8cafb97b8d4a48fd59`，最后更新 2026-12-23）中墨读 #194 的 open 条目均为 t202–t205 各期历史项（待用户项目收尾逐项拍板），t213–t216 各卡无台账条目（查过台账全文）。与本卡终跑相关的台账条目一条：t203e「[待排查] 旧 flake：…webkit semantic-dom-layer DOM15 vs registry14（父 attempt1，隔离重跑通过）…建议后续单独排查」（open）——本卡三引擎终跑再次观察到同类抖动（§3，反向计数差，隔离复跑通过），该 open 条目继续有效，建议保持待排查；另一抖动 `controls-scroll-perf`（p95 33.3ms 越阈）的先例在第一期报告（t204e3）而非台账，不入台账重复。本节不重复台账明细，以台账为准。

### 6.9 结论

**第三期代码交付完成；自动化验收通过：build/typecheck/单测 1659 pass / 0 fail；新增阶段验收场景 `gpu-phase3-acceptance-gpu` chromium/webkit 首录与零漂移、三引擎终跑全过；firefox 基线补录 84→94（含一条过期条目更新）与零漂移复跑通过；三引擎全量终跑 firefox pass=94 fail=0，chromium/webkit 各 93/1——两个失败均为负载/时序类既有抖动（`controls-scroll-perf` p95 33.3ms、`semantic-dom-layer` 窗口同步），隔离复跑均通过（§3）。真机性能/真机键盘与读屏/iOS/Android 真机验收项未执行，待基线设备执行后签收；音频/视频壳焦点镜像与返回节点两处产品侧现状如实记录（§6.4/§6.5）；webkit ubuntu 构建缺系统库已用本地 debian 构建恢复（§6.3，环境事项交 lead）。本报告不将任何未执行的真机项签为通过。**

**t216e 更新**：§6.4/§6.5 两处产品侧现状已修复（返回节点 + 焦点镜像，修复方向即 t216d 建议口径）；验收场景音频/视频 strict 化并加返回/焦点真断言；回归与基线重录见 §6.10。真机项签收状态不变。

### 6.10 t216e 收口记录（gap3 修复 + 回归与基线重录）

**修复内容**（t216d 复核 blocking gap3，§6.4/§6.5 已修复）：AudioShell/VideoShell 补 `audio-back`/`video-back` 返回节点（顶条左、焦点序首位、所有相位常驻；命中/Enter/Space/Escape → `onBack`）+ `states.focused` 语义焦点镜像（comic/pdf 同口径）；控制器 `onBack` 透传 + `App.vue` 音频/视频挂载 `onBack: () => leaveReader()`；验收场景 `assertTabFocus` 五阅读器一律 strict（首个 Tab 焦点=返回节点）+ 音频/视频焦点镜像真断言 + 返回真链路（点击返回→详情路由→再进阅读器可继续→再返回）；冒烟场景加返回节点/焦点镜像/返回激活断言（音频定时态回绕→audio-stop-cancel、视频回绕→video-fullscreen）；生产场景加点击返回→详情路由断言。修复 commit：分支 `spec/194-t216e` 本卡提交（base `466103b`；哈希见 t216e dsh:proof）。

**单测**：1666 pass / 0 fail（基线 1659 + 新增 7：gpu-audio.test.js 返回几何/焦点镜像 2、gpu-video.test.js 返回几何/焦点镜像/壳层 Escape 3、gpu-reader-status-shell.test.js 两壳返回接线 2）；既有断言按新行为更新未弱化（焦点序/节点集合/Tab 序列/视频状态行顶缘 `shellAvoidLayout` 复刻同口径）。日志 `/root/reader-proofs/t216e-unit-2.log`。

**基线重录**（顶条返回钮改音频/视频阅读器画面）：每浏览器 18 张受影响截图先删旧 png 再 `--update` 首录（清单 `/root/reader-proofs/t216e-baseline-delete.log`；首录日志 `/root/reader-proofs/t216e-e2e-targeted-update.log`：chromium/webkit 各 pass=10、新增截图各 18 张）；`results.json` 条目零改（语义节点为空 div+aria-label 不进 `innerText`、canvas 绘制不进快照——首查过，快照 body 不漂移）；firefox 零改（无 WebGL2 守卫路径不产截图，snapshot 不变）。

**定向双浏览器零漂移复跑**（不带 `--update`）：chromium 10/10、webkit 10/10，无真实漂移行（EXIT=1 为 `--only` 未运行用例噪音，§6.7 口径；日志 `/root/reader-proofs/t216e-e2e-targeted-zerodrift2.log`）。**漂移事故与处理（如实记录）**：首轮零漂移复跑 chromium 有 1 条真实漂移——`gpu-audio-reader-smoke-gpu` 快照 body ""→select 选项文本（日志 `t216e-e2e-targeted-zerodrift.log`）。根因（探针 `/root/reader-proofs/t216e-smoke-probe.log`，查过）：既有 quirk——音频原生字段（定时/倍速 select）在首次字段值变化前不进 DOM（shell.mount 的 syncFields 先于 NativeInputLayer 创建，onFieldsChange 空转；后续同签名 setState 被 sig 去重吞掉）；t216e 步骤⑭的 setStop 令 selects 留在页面 → 用例末快照 body 混入选项文本。历次录制（t215a–t216d）用例末从未改字段值，body 恒 ""。处理：步骤⑭断言完成后中性收尾重挂（回「ready 无字段」同态），复跑零漂移干净；该 quirk 属产品侧既有现状（生产路径同），非本卡范围，记入非阻塞观察。

**截图目视**（验收第 5 条）：返回钮可见（音频桌面/视频桌面/390×844 窄屏均左上、不遮书名/章节/徽标、窄屏不溢出）；焦点态可证伪断言进日志（冒烟步骤⑭ data-focused 唯一 + aria-activedescendant 跟随；验收场景焦点镜像真断言行）。

**全量 chromium**：`node test/e2e/run.mjs --browsers=chromium` → **pass=94 known-fail=0 fail=0、与基线一致(compared)、EXIT=0**（日志 `/root/reader-proofs/t216e-e2e-full-chromium.log`；t216d 终跑的两个负载抖动 `controls-scroll-perf`/`semantic-dom-layer` 本跑均通过，无隔离复跑需要）。

**firefox 定向**：`--only=gpu-phase3-acceptance-gpu,gpu-audio-reader-smoke-gpu,gpu-video-reader-smoke-gpu,gpu-audio-production-gpu,gpu-video-production-gpu --browsers=firefox` → **pass=5 fail=0、真实差异 0**（无 WebGL2 守卫路径不产截图、snapshot body 不变 → firefox 基线条目零改；EXIT=1 为 `--only` 未运行用例噪音，§6.7 口径；日志 `/root/reader-proofs/t216e-e2e-firefox-targeted.log`）。

### 6.11 视觉对照基线口径调整：**待用户/lead 拍板**（#t217 F4 登记）

规格 #194 测试决策「视觉基线：以旧 DOM 版本作为视觉对照基线……通过截图与人工对照确认视觉等价」**未按原文执行**。如实说明：旧 DOM 版本在工作树已删除（不可再渲染），但 main 版本仍可构建、**一次性对照从未执行**（三份报告与台账均无对 main 版做截图/人工对照的任何记录）；实际做法为 GPU 截图基线 + 用例断言 + 人工抽样。§4 表「视觉基线」行已同步指向本节。该口径调整属验收方法替换，**记为待用户/lead 拍板项**（不写成已满足）：拍板选项——对 main 版构建做一次截图对照（可只读 worktree 执行），或正式认可「GPU 截图基线 + 用例断言」为新口径。台账同步登记于 `/root/reader-cards/notes-194.md`（交 lead，不写仓库）。

### 6.12 备份导入预览标签含已失效「双栏」键（#t217 F8 记录，本卡不改）

备份导入预览标签表 `BACKUP_IMPORT_SETTING_LABELS` 含已失效的 `dualColumn: '双栏'` 键（`src/web/app/gpu-profile-bindings.ts:195`，旧 34 键逐字迁移）：导入旧备份时预览可能显示「双栏」标签，但该设置在 GPU 路径不生效（§4 未交付子集已声明双栏不生效）。与旧版行为一致、纯文案、不生效；保持现状（与旧版一致），本卡不改产品。

## 7. 复现命令与环境依赖

```bash
# 在仓库根目录（或 worktree）执行；Node >= 24.9.0
npm run build          # E2E 吃 dist/client/client.js，必须先构建
npm run typecheck
node --test test/*.test.js
# 新场景双浏览器首录与零漂移（首录带 --update；复跑不带）
PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs --only=gpu-phase3-acceptance-gpu --browsers=chromium,webkit --update
PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs --only=gpu-phase3-acceptance-gpu --browsers=chromium,webkit
# firefox 基线补录与复跑（t216d 已执行，§3；卡开工时本机曾无 firefox 引擎，§6.3）
PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs --browsers=firefox --update
PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs --browsers=firefox
# 全量终跑
PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs
```

环境依赖：Playwright 浏览器需预装于 `PLAYWRIGHT_BROWSERS_PATH`（本环境为 `/root/.cache/ms-playwright`；t216d 收口时三引擎 chromium-1259/webkit-2405(debian 构建恢复)/firefox-1586 齐备，§6.3）；`node --test` 使用 Node 内置测试运行器，无额外依赖。E2E 基线（JSON 快照与截图）位于 `test/e2e/baseline/`（按引擎分目录），运行时与已提交基线逐条对比；旧基线只追加不覆盖（口径见 `test/e2e/run.mjs` 头部注释与 [browser-e2e.md](../agents/browser-e2e.md)）。

本报告全部数字基于工作树（base `fc94605` + 本卡改动）的各次运行日志（§2）；本卡合并后仓库改动为 `test/e2e/run.mjs`（新场景）、`test/gpu-phase3.test.js`（2 条断言）、`test/e2e/baseline/{chromium,webkit}/`（新条目 + 14 张新截图）与本节文档/发布说明，产品代码（`src/`）零改动。

## 最终验收记录（供主 agent 贴到 issue #194 评论）

**规格 #194 全站统一 WebGL2 绘制与终端帧率验收——三期交付完成（自动化部分），真机项待签收。**

- **全站交付物**：第一期共享渲染层 + 文字阅读（#196–#204）；第二期产品页面 GPU 壳化（#205–#212，9 壳路由）；第三期漫画/PDF 原版/音频/视频阅读器 GPU 化与收口（#213–#216，18 提交，base `fc94605` 往回含 t213a）。全站一套 WebGL2 共享渲染层；DOM 例外只剩语义/选区层、原生输入/IME、视频原生叠层、隐藏音频引擎、隐藏 file inputs、sr-only live 区、无 WebGL2 错误页（七类，实测枚举见第三期报告 §5.2）；无回退开关（静态契约 `test/gpu-phase2.test.js`/`test/gpu-phase3.test.js` 守卫）。
- **三阶段报告**：[第一期 phase1-gpu-reading.md](phase1-gpu-reading.md)（文字阅读）、[第二期 phase2-gpu-shell.md](phase2-gpu-shell.md)（产品页面壳化）、[第三期 phase3-readers.md](phase3-readers.md)（阅读器 GPU 化与收口，本卡）。
- **自动化证据数字**（第三期收口时点，日志路径见第三期报告 §2/§3；t216e 更新见 §6.10）：build/typecheck 0；单测 **1659 pass / 0 fail**（t216e 后 **1666 pass / 0 fail**）；E2E 用例 **94**（CASES，脚本计数）；新场景 `gpu-phase3-acceptance-gpu` chromium/webkit 首录 pass=1（consoleErrors=[]）、零漂移复跑 ✓、三引擎终跑全过；firefox 基线 **94 条**（补录 + 零漂移复跑 pass=94 fail=0，含一条过期条目更新）；三引擎全量终跑 chromium pass=93 fail=1 / webkit pass=93 fail=1 / firefox pass=94 fail=0（两个失败均为负载/时序类既有抖动——`controls-scroll-perf` p95 33.3ms、`semantic-dom-layer` 窗口同步——隔离复跑均通过；EXIT=1，明细见第三期报告 §3）。**t216e**：单测 1666 pass / 0 fail；定向双浏览器（10 用例 × chromium/webkit）`--update` 首录与零漂移复跑全过（18 张/浏览器基线截图重录，results.json 零改）；全量 chromium 与 firefox 定向见 §6.10。
- **未执行真机项与待签收项**：真机性能采样（p95 帧时间/长任务判据）、真机键盘/读屏（VoiceOver/TalkBack/桌面读屏）、iOS/Android 真机——**未执行，待基线设备签收**；音频/视频壳 chrome 焦点不镜像语义层、无应用内返回节点——**t216e 已修复**（返回节点 + 焦点镜像 + 验收 strict 化，§6.4/§6.5/§6.10）；webkit ubuntu 构建缺系统库（已用本地 debian 构建恢复，环境事项交 lead）——第三期报告 §6.3。
- **最终 commit**：t216d 交付 = 分支 `spec/194-t216d` 顶点提交；**t216e 收口 = 分支 `spec/194-t216e` 顶点提交（base `466103b`，哈希见 t216e dsh:proof）**；合并后由主 agent 填集成 commit。旧阅读数据清空为破坏性变化，发布说明见 [RELEASE_NOTES.md](../../RELEASE_NOTES.md)。
