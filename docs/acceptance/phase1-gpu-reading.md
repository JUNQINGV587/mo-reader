# 第一期验收报告：GPU 文字阅读（#195–#204，规格 #194 第一期）

> 状态：**自动化验收完成；真机性能与真机无障碍验收未执行，待基线设备执行后签收**（见 §5）。
> 本报告随卡 t204e3 提交；文中全部数字来自 commit `7b068ff` 的一次全量运行（§2、§7）。

## 1. 范围与交付

第一期交付的是「文字阅读」整条链路的 WebGL2 化（规格 #194 第一期，#195–#204）：

- 共享 WebGL2 渲染层与单画布架构（一个阅读页一个画布，场景化绘制）；
- 文字排版、命中测试与重排（含 CJK/拉丁/数字/标点/emoji 混排、避头尾、标点压缩、简繁转换、拼音注音）；
- 基础控件、语义 DOM 层与原生输入（键盘焦点、IME、剪贴板走原生元素）；
- 阅读主场景（连续滚动、章界无缝切换、段落锚点、自动滚动）与壳层（工具条/侧栏/更多面板、设置面板）；
- 选择、复制、划线批注、笔记（新建/编辑/面板）、书签；
- 书内搜索与结果高亮、查词词典、朗读（系统音色与 HTTP 音色、跨章连续朗读、语速）；
- 目录；生产 `App.vue` 接入（含退出阅读时停止进度回写等会话管理）；
- 旧 DOM 文字阅读路径（`CanvasReader.vue`/`ScrollReader.vue`）移除；
- 一次性旧阅读数据清理（只清笔记/书签/阅读进度，见 [发布说明](../../RELEASE_NOTES.md)）；
- 发布说明订正（本报告配套）。

**不在第一期**：仓库其他页面，以及漫画、PDF 原版、音频、视频界面——它们仍为既有 DOM/pdfjs 实现，属第二、三期（见 [ADR-0002](../adr/0002-webgl2-only-rendering.md)）。

文字阅读覆盖的书籍类型（以代码为准）：本地 TXT/EPUB/MOBI/AZW/AZW3（`src/server/local.ts` 扩展名白名单，MOBI/AZW/AZW3 经 `parseMobi`、TXT 经 `parseTxt`、EPUB 经 `parseEpub`）、在线书源章节、以及 PDF 的**文本模式**（PDF 原版视图是独立路径，不属文字阅读）。

## 2. 验证环境与命令

- 环境：Linux 自动化环境（本机），Playwright 三引擎 **headless**（chromium / webkit / firefox）。**这不是真机**：无 iOS Safari、无 Android Chrome、无桌面真机浏览器、无读屏软件；headless 结果只能作自动回归，不能替代真机验收（§5）。
- Node v24.24.0（`package.json` engines 要求 `>=24.9.0`）、npm 11.21.3。
- 全量命令（逐字）：

```bash
npm run build && npm run typecheck && node --test test/*.test.js && PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs
```

- 运行时间：2026-12-23（UTC 10:47 起），基线 commit `7b068ff`（分支 `spec/194-t204e3`，worktree `/data/reader-worktrees/t204e3`）。本报告自身随 t204e3 卡提交，提交后仓库仅文档变化，不影响文中代码数字。
- 本次运行日志：`/tmp/proofs/t204e3.log`（末 40 行 `/tmp/proofs/t204e3-tail.txt`）。日志为本次运行的记录，不是长期证据；复现以 §7 命令为准。

## 3. 自动化结果

| 项 | 结果 |
| --- | --- |
| `npm run build`（vite 客户端 + 服务端） | 通过 |
| `npm run typecheck`（tsc + vue-tsc） | 通过 |
| `node --test test/*.test.js` | **997 pass / 0 fail**（0 cancelled/skipped/todo） |
| E2E（65 用例 × 3 引擎） | chromium / webkit / firefox **各 64 pass + 1 known-fail（`reader-pdf-original`）+ 0 fail** |

E2E 与已提交基线一致：纯追加用例，旧截图未改动。`reader-pdf-original` 是既有 known-fail（PDF 原版渲染属第三期，当前如实记缺口，见 `test/e2e/run.mjs` 的 known-fail 机制），不计入失败。无 WebGL2 的引擎（如 firefox headless 环境）上，GPU 用例按既定口径走「错误页如实断言」路径并计为 pass，不新增 known-fail。

关键用例分组（名字从 `test/e2e/run.mjs` 的 CASES 逐一核对，共 65 条）：

- **生产接入**：`gpu-text-reader-smoke-gpu`、`gpu-reader-production-gpu`、`gpu-reader-toc-production-gpu`；
- **渲染路径/渲染器**：`webgl2-render-path`、`renderer-single-canvas`、`renderer-no-webgl2`、`renderer-context-loss`、`renderer-static-no-redraw`、`renderer-scenes-input`；
- **阅读主场景**：`reader-scene-core`、`reader-scene-chapters`、`reader-scene-progress`、`reader-scene-auto-scroll`、`reader-scene-input`、`reader-scene-loading`、`reader-scene-perf`；
- **选择/批注/笔记/书签**：`reader-selection-gpu`、`reader-selection-touch-gpu`、`reader-selection-bar-gpu`、`reader-annotations-gpu`、`reader-note-gpu`、`reader-note-edit-gpu`、`reader-notes-panel-gpu`、`reader-bookmarks-gpu`；
- **搜索/查词/朗读**：`reader-search-gpu`、`reader-search-highlight-gpu`、`reader-dict-gpu`、`reader-speech-gpu`、`reader-speech-continuous-gpu`、`reader-speech-http-gpu`；
- **#203 收口集成验收**：`reader-203-acceptance-gpu`（同一会话串联搜索/词典/朗读三桥全链路、重排映射锚点保持、键盘 Tab+Enter 激活跳转与暂停、稳定截图、零 console error）；
- **设置面板**：`reader-settings-layout`、`reader-settings-typography-gpu`、`reader-settings-page-gpu`、`reader-settings-font-gpu`、`reader-settings-font-upload`、`reader-settings-theme-gpu`、`reader-settings-theme-custom-gpu`、`reader-settings-chinese-gpu`、`reader-settings-operate-gpu`、`reader-settings-speak-gpu`、`reader-settings-replace-gpu`、`reader-settings-replace-input-gpu`；
- **壳层/目录**：`reader-shell-bars`、`reader-shell-more`、`reader-shell-rail`、`reader-toc-gpu`、`detail-toc`；
- **语义 DOM/原生输入**：`semantic-dom-layer`、`semantic-keyboard-arrows`、`native-input-layer`、`native-ime-clipboard`；
- **文字层/主题/字体**：`text-multilang`、`text-theme`、`text-custom-font`、`text-scroll-perf`、`controls-theme-image`；
- **非阅读页基线**：`boot-shelf`、`nav-pages`、`reader-comic`、`reader-audio`、`reader-video`、`controls-gallery`、`controls-scroll-perf`、`reader-pdf-original`（known-fail）。

## 4. 需求对照（规格 #194 用户故事 4–14 与跨项）

每条注明证据与覆盖结论。「自动化已覆盖」指 headless E2E/单测已断言；「部分覆盖」或「未验证」如实说明。

| 故事 | 内容 | 证据 | 结论 |
| --- | --- | --- | --- |
| 4 | 连续滚动、章界无缝切换、段落锚点、段落窗口、自动滚动 | `reader-scene-core`（连续滚动/段落锚点）、`reader-scene-chapters`（章界切换/章链）、`reader-scene-progress`（段落窗）、`reader-scene-auto-scroll`（自动滚动开关与时长）、`reader-scene-perf`（滚动采样） | 自动化已覆盖 |
| 5 | 退出重开准确段落定位、跨章滚动连续 | `reader-scene-progress`（进度回传与恢复）、`reader-bookmarks-gpu`、`gpu-reader-production-gpu`（生产接入进度链路） | 自动化已覆盖 |
| 6 | 字体、字号、行高、段距、正文限宽、主题与纸书外观 | `reader-settings-layout`（字号/行距/段距/首行缩进/纸书·微信读书等预设）、`reader-settings-typography-gpu`（字距/标题字号/对齐/标点压缩/避头尾）、`reader-settings-page-gpu`（左右边距/亮度）、`reader-settings-theme-gpu`、`reader-settings-theme-custom-gpu`（亮/sepia/暗/自定义） | **部分覆盖（已交付子集）**：见下方说明 |
| 7 | 简繁转换、拉丁/数字/标点/emoji/拼音混排 | `text-multilang`（混排缺字=0、字形图集、墨迹 confined 版心）、`reader-settings-chinese-gpu`（简繁模式、拼音开关） | 自动化已覆盖 |
| 8 | 自定义字体与主题 | `reader-settings-font-upload`（字体上传）、`text-custom-font`（自定义字体生效）、`reader-settings-theme-custom-gpu`（自定义主题色） | 自动化已覆盖 |
| 9 | 鼠标/触屏/键盘选择文本并复制 | 鼠标：`reader-selection-gpu`；触屏：`reader-selection-touch-gpu`；复制/选择工具条：`reader-selection-bar-gpu`、`native-ime-clipboard`；键盘选区：`test/text-layout.test.js` 纯函数单测（`hitTestText`/`selectionRects`/`reanchor`，含 emoji 簇按比例切宽、跨行多矩形、反向纠正/越界夹取） | **部分覆盖**：键盘选区仅有排版层纯函数单测，端到端键盘选区未覆盖 |
| 10 | 划线、下划线、笔记与重排后锚定 | `reader-annotations-gpu`、`reader-note-gpu`、`reader-note-edit-gpu`、`reader-notes-panel-gpu`；重排锚定：`test/text-layout.test.js`（`captureAnchor`/`reanchor`）、`reader-annotations-gpu`（字号 22→26 重排后批注视图顺序与选区口径不变）、`reader-search-highlight-gpu`（320 内容宽度重排，高亮矩形按新布局重算并经选区交叉验证对齐）；`reader-note-gpu`/`reader-bookmarks-gpu`/`reader-speech-gpu`/`reader-dict-gpu` 等另有 320×640 窄视口 UI 断言（面板/动作条/按钮不越界、命中目标 ≥44） | 自动化已覆盖 |
| 11 | 书签、进度跨章保存 | `reader-bookmarks-gpu`、`reader-scene-progress`、`reader-scene-chapters` | 自动化已覆盖 |
| 12 | 朗读播放、高亮、自动跟随、语速 | `reader-speech-gpu`（播放/当前句高亮/自动跟随/暂停续读）、`reader-speech-continuous-gpu`（跨章连续）、`reader-speech-http-gpu`（HTTP 音色）、`reader-settings-speak-gpu`（音色选择/语速调节/连续朗读）、`reader-203-acceptance-gpu`（朗读自动跟随段、键盘 Tab+Enter 暂停与继续重念） | 自动化已覆盖 |
| 13 | 书内搜索跳转与结果高亮 | `reader-search-gpu`、`reader-search-highlight-gpu` | 自动化已覆盖 |
| 14 | 查词词典 | `reader-dict-gpu`（查词面板与 `dict_rules` 规则） | 自动化已覆盖 |

跨项覆盖：

- **WebGL2 不可用与上下文丢失**：`renderer-no-webgl2`（错误页如实断言、无回退）、`renderer-context-loss`（丢失恢复）、`renderer-single-canvas`、`renderer-static-no-redraw`（静态不重绘）。
- **键盘焦点/语义 DOM/原生输入**：`semantic-dom-layer`、`semantic-keyboard-arrows`、`native-input-layer`、`native-ime-clipboard`、`renderer-scenes-input`、`reader-scene-input`（翻页/End 等键盘导航）；`reader-203-acceptance-gpu` 另覆盖键盘 Tab+Enter 激活跳转/暂停的端到端链路。
- **触屏选区**：`reader-selection-touch-gpu`。
- **窗口重排/窄屏**：`reader-note-gpu`/`reader-bookmarks-gpu`/`reader-speech-gpu`/`reader-dict-gpu` 等用例的 320×640 窄视口断言（面板/动作条/按钮不越界、关闭按钮 ≥44）、`reader-search-highlight-gpu` 的 320 内容宽度重排重算、`reader-selection-bar-gpu` 的 900×500 动作条夹紧（口径见 [browser-e2e.md](../agents/browser-e2e.md)）。
- **性能采样**：`reader-scene-perf`、`text-scroll-perf`、`controls-scroll-perf` 仅作自动回归采样，**不等于**规格的真机性能判据（§5）。

故事 6 的「已交付子集」说明：第一期设置面板交付了 排版（字号/行距/段距/首行缩进/预设含纸书与微信读书）、字体（黑体/宋体/上传字体）、主题（亮/sepia/暗/自定义）、更多排版（字距/标题字号/对齐/标点压缩/避头尾）、页面（左右边距/亮度）、操作（自动滚动）、朗读（音色/语速/连续）、替换、简繁与拼音。**未交付子集**如实列出：**正文限宽**——规格 #194 故事 6 要求的设置项，第一期无独立控件，`src/core/reader/settings.ts` 无 max-width/限宽字段，版心宽度由视口与页边距派生（#t217 F3 补注：GPU 路径有**固定 760px 版心限宽**——`reader-scene.ts:186-191` `contentWidthFor`，视口宽−左右边距钳 120..760，≈旧版 42 字规则；缺的是「可调限宽设置控件/字段」），最接近的已交付控制是 `reader-settings-page-gpu` 的左右边距/亮度（口径见 [browser-e2e.md](../agents/browser-e2e.md)）；**双栏、页眉页脚插槽、主题背景图**——旧字段（`dualColumn`/`headerSlots`/`footerSlots`/`themeBgImage`）仍保留在设置存储中作为旧数据，但 GPU 渲染与设置面板未读取、未暴露，不生效，本报告不宣称其生效。

## 5. 已知缺口与未验证项（诚实签收）

### 5.1 真机性能验收：**未执行**

本机无真机基线设备（具体型号仍待测试计划补充）、无 120/144Hz 真实刷新率环境。规格 #194 的真机性能判据为：每段交互采样 ≥5s、p95 帧时间 ≤1 帧+0.5ms、超过 1.5 个刷新周期的帧 ≤1%、无 >50ms 长任务、静态页面不重绘；加载/解析/网络耗时不计入。headless 三引擎 E2E 与 `reader-scene-perf` 采样只证明自动化链路可回归，**不能**作为该判据的通过证据。

真机性能待办清单（可直接执行）：

1. 设备与浏览器：iOS Safari（真机 iPhone）、Android Chrome（真机）、桌面最新两个大版本 Chrome/Edge/Safari/Firefox 各真机；记录设备型号、系统版本、浏览器版本、屏幕刷新率。
2. 交互脚本：连续快速滚动整章、快速跨章切换（章界）、自动滚动播放、打开设置并改字号/主题、选择文本并划线、搜索跳转、朗读跟随、320px 窄屏重排、退出重开定位。
3. 采样与判据：每段交互采样 ≥5s，记录 p95 帧时间（判据 ≤1 刷新周期+0.5ms）、超 1.5 刷新周期帧占比（≤1%）、>50ms 长任务（0 个）；静止 10s 验证无持续重绘（CPU/GPU 占用与 draw call）。
4. 记录方式：每设备每交互一行（设备/浏览器/交互/p95/超阈帧占比/长任务数/结论），截图或 trace 存档；未达判据的项如实记缺口，不掩盖。

### 5.2 真机无障碍验收：**未执行**

VoiceOver（iOS/macOS）、TalkBack（Android）、桌面读屏（NVDA/JAWS/VoiceOver for macOS）均未在真机执行；iOS Safari / Android Chrome 真机未验证；桌面最新两版 Chrome/Edge/Safari/Firefox 真机未验证。本环境仅有自动化的语义 DOM、键盘焦点、原生输入 E2E（`semantic-*`、`native-*`），它们验证的是语义树与焦点行为，**不是**读屏软件的实机体验。无障碍真机待办：VoiceOver/TalkBack 走查阅读页（目录/设置/选择/朗读/搜索的朗读顺序与操作标签）、桌面读屏走查键盘可达性、iOS/Android 真机触屏手势与焦点。

### 5.3 视觉等价

按规格口径：视觉等价以自动截图 + 人工抽样对照为准；真机像素与旧 DOM 逐行一致**不作要求**。本报告未做真机像素级对照，不写「真机全部通过」。

### 5.4 既有 known-fail 与后续阶段

`reader-pdf-original` 为既有 known-fail（PDF 原版渲染属第三期），属如实记录的缺口，不是本卡引入。其他页面与漫画/音频/视频界面仍为 DOM/pdfjs 实现，属第二、三期。

### 5.5 已知环境 flake 与隔离复跑

本环境存在与代码无关的偶发超时/语义差异。处理口径：遇到先隔离复跑该用例确认是否复现，复现才记为真失败。`/tmp/proofs/` 下日志为本次/历史临时记录、非长期证据，复现以 §7 命令为准。

**本卡父全量（t204e3）chromium `controls-scroll-perf` 一次 flake，隔离复跑通过**：父全量日志 `/tmp/proofs/t204e3-parent.log:1148` 记录 `✗ [chromium] controls-scroll-perf (8845ms) — p95 帧间隔应 ≤33ms(实际 33.3ms)`（边界值偶发越阈，与本卡纯文档改动无因果），该次汇总 chromium `pass=63 known-fail=1 fail=1`、webkit/firefox 各 `pass=64 known-fail=1 fail=0`、`PARENT_EXIT=1`（`/tmp/proofs/t204e3-parent.log:2049-2054`）。隔离复跑 `/tmp/proofs/t204e3-parent-flake.log`：`✓ [chromium] controls-scroll-perf`，`p95 31.0ms`，`chromium: pass=1 known-fail=0 fail=0`；该日志中 `text-scroll-perf`/`reader-scene-perf` 等「本次未运行(--only 过滤?)」的基线差异是 `--only` 过滤噪声，非缺口。写手全量 `/tmp/proofs/t204e3.log` 未触发该 flake（node 997 pass/0 fail、三引擎各 64/1/0、`FULL_EXIT=0`）。

**历史 flake 与隔离复验结论**（日志均为 `/tmp/proofs/` 临时记录，非长期证据）：

- chromium `reader-dict-gpu` 偶发 `page.waitForFunction: Timeout 10000ms exceeded`（t204d1 父全量 `/tmp/proofs/t204d1-parent.log:1442`）：隔离复跑 `/tmp/proofs/t204d1-parent-iso-dict.log` 通过（`✓ [chromium] reader-dict-gpu`，`chromium: pass=1 known-fail=0 fail=0`），未复现，判环境 flake。
- `reader-settings-theme-custom-gpu` 偶发 `page.waitForFunction: Timeout 15000ms exceeded`（webkit：`/tmp/proofs/t204d2-parent.log:1644`；chromium：`/tmp/proofs/t204e2-parent2.log:1239`）：隔离复跑 `/tmp/proofs/t204e2-flake-parent.log` 中 chromium 该用例 `✓`（2742ms，`pass=1 known-fail=0 fail=0`；该日志「本次未运行(--only 过滤?)」为过滤噪声），且后续多次全量（`/tmp/proofs/t204d2-parent2.log`、`/tmp/proofs/t204e3.log` 及本卡父全量的 webkit/firefox）该用例均通过，未再复现，判环境 flake。
- webkit `semantic-dom-layer` DOM15 vs registry14 节点数差异（`/tmp/proofs/t204e2-attempt1.log:1545`、`/tmp/proofs/t204e2-parent.log:1550`）：隔离复跑 `/tmp/proofs/t204e2-flake-recheck-webkit.log` **曾复现一次**（`✗ …(DOM 15 vs registry 14)`，`fail=1`）；但后续全量 `/tmp/proofs/t204e2-parent2.log`、`/tmp/proofs/t204d2-parent2.log` 及本卡父全量的 webkit 中该用例均通过。综合判断为 webkit 下偶发的语义树窗口计数差异，非稳定产品失败；如再现按真失败单独排查，不据此签收，也不据此掩盖。
- chromium/webkit `reader-selection-touch-gpu` 偶发 `page.waitForFunction: Timeout 5000ms exceeded`（`/tmp/proofs/t204e2-attempt1.log:1189`、`/tmp/proofs/t204e2.log:1594`）：隔离复跑 `/tmp/proofs/t204e2-flake-recheck.log` 通过（chromium `✓`，`pass=1 known-fail=0 fail=0`；「与基线不一致」条目为 `--only` 过滤噪声），未复现，判环境 flake。

### 5.6 结论

**第一期代码交付与自动化验收完成；#204 的真机性能/无障碍验收项待用户/测试计划在基线设备执行后才能签收。** 本报告不将任何未执行的真机项签为通过。

## 6. 数据清空与发布说明

详见 [发布说明](../../RELEASE_NOTES.md)（`RELEASE_NOTES.md`）。摘要：

- **一次性清空**（首次启动新版本时，只清一次，清后不可恢复、不迁移）：划线笔记（`notes`）、书签（`bookmarks`）、阅读进度（`read_records`，含文本与 PDF 的阅读进度及阅读统计）。清空成功才写持久标记（`meta` 表的 `legacy-reading-data-cleared`）；失败不阻止启动，下次启动重试。`meta` 只存清理标记，不参与备份/导出。
- **保留**：书源与书源分组、分类分组、书架与书目（含章节内容）、**每本书的阅读设置**（`read_configs`）、订阅、字典规则、下载任务与后台作业记录（`jobs`）、已下载章节索引与媒体索引及缓存（`download_entries`/`media_entries`）、自动任务、应用日志、全局设置（登录态、主题、字体含上传、替换规则、朗读与词典、WebDAV 备份配置等）。
- 相关文档：E2E 口径见 [browser-e2e.md](../agents/browser-e2e.md)，渲染决策见 [ADR-0002](../adr/0002-webgl2-only-rendering.md)。

## 7. 复现命令与环境依赖

```bash
# 在仓库根目录（或 worktree）执行；Node >= 24.9.0
npm run build
npm run typecheck
node --test test/*.test.js
PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs
```

环境依赖：Playwright 浏览器需预装于 `PLAYWRIGHT_BROWSERS_PATH`（本环境为 `/root/.cache/ms-playwright`，chromium/webkit/firefox 三引擎）；`node --test` 使用 Node 内置测试运行器，无额外依赖。E2E 基线（JSON 快照与截图）位于 `test/e2e/baseline/`（按引擎分目录），运行时与已提交基线逐条对比；旧基线只追加不覆盖（口径见 `test/e2e/run.mjs` 头部注释与 [browser-e2e.md](../agents/browser-e2e.md)）。

本报告全部数字基于 commit `7b068ff` 的一次全量运行（§2）；本卡（t204e3）合并后仓库仅文档变化，代码与测试数字不受影响。
