# 第二期验收报告：GPU 壳化（#206–#212，规格 #194 第二期）

> 状态：**build/typecheck/单测（1425）自动化验收完成；全量三引擎 E2E 进行中——chromium 已完成（82 pass / 1 known-fail / 1 fail：`reader-dict-gpu` 失败已隔离复跑复现、待 RCA，见 §3、§6.7），webkit/firefox 进行中；真机性能与真机键盘/读屏验收未执行，待基线设备执行后签收**（见 §6）。
> 本报告随卡 t212c 提交；文中全部数字来自 commit `ee3cf41` 的核对与本次运行日志（§2、§7）。

## 1. 范围与交付

第二期交付的是「产品页面」整条链路的 GPU 壳化（规格 #194 第二期，#206–#212；前置 #205 应用壳与首页）：

- **共享 GPU 应用壳**：一个 `mountGpuAppShell` 壳宿主承载 9 条壳路由 `home / shelf / detail / search / explore / sources / rss / profile / storage`（`src/web/app/gpu-app-shell.ts:884` `initialRoute` 类型联合，查过）；页面切换在壳内切场景，不整页重建；
- **#205 应用壳与首页（前置）**：壳层骨架、顶栏、首页场景与生产首页 GPU 挂载（提交 `dc82fca`、`23befbb`、`1a9a5ea`、`d09ce9b`、`cad5192`、`46ff834`，查过）；
- **#206 书库与书架**：网格/列表/分组/排序/筛选、工具菜单、选择态与管理、导入入口、封面缓存、加载/空/错误态；生产书库路由接线并删旧书库 DOM（8 提交，见下）；
- **#207 详情页**：详情信息、目录章节、文件面板、导出面板、换源/模拟阅读弹窗；生产详情路由接线并删旧详情 DOM（7 提交）；
- **#208 搜索与发现**：搜索框（原生输入/IME）、搜索结果与状态、发现页、来源导航；`App.vue` 接 search/explore 壳路由并删旧搜索/发现 DOM（4 提交）；
- **#209 书源与字典**：书源列表/分组/编辑表单、文本 JS/扫码导入、批量导出、测试规则、字典规则页签；sources 壳路由接线并删旧书源/字典 DOM（5 提交）；
- **#210 订阅**：订阅源列表与导入、文章列表、未读/已读/收藏、打开文章；rss 壳路由接线并删旧订阅 DOM（3 提交）；
- **#211 我的与存储**：阅读足迹/统计、笔记与划线、备份卡与导入预览、WebDAV 卡、存储页（空间去哪了）；profile/storage 壳路由接线并删旧我的/存储 DOM（10 提交）；
- **#212 第二期收口**：删除剩余旧应用壳 DOM 与死代码（`App.vue` −1490 行）+ 静态验收测试 `test/gpu-phase2.test.js`（t212a，`c9f0546`）；`setHome` 滚动钳制修复（t212b-fix，`09de05e`）；第二阶段阶段验收场景 `gpu-phase2-acceptance-gpu`（t212b，`ee3cf41`）（3 提交）；
- **旧路径零残留、不保留回退开关**：旧头/旧导航/旧页面容器 DOM、死符号与死 CSS 已删除（t212a 及各页接线卡）；静态测试断言模板内不存在「旧 DOM 默认、GPU 可选」的页面级回退开关（§4）。

**不在第二期**：漫画、PDF 原版、音频、视频界面——它们仍为既有 DOM/pdfjs 实现，属第三期（见 [ADR-0002](../adr/0002-webgl2-only-rendering.md)）。

第二期提交范围（集成基线 `ee3cf41`，查过）：`#206–#212` 共 **40 提交**（`git log --oneline de2cff2..ee3cf41`，de2cff2 为 #206 第一张 t206a）；另有前置 `#205` 6 提交（`dc82fca..46ff834`）。逐票提交清单：

| 票 | 主题 | 提交（旧→新） |
| --- | --- | --- |
| #206 | 书库与书架 | `de2cff2`(t206a 场景核心)、`9f046cb`(t206b 工具菜单)、`91d1ed5`(t206c txt 规则/分组管理)、`fcbb9f6`(t206d 批处理条)、`ee36172`(t206e 生产接线+删旧 DOM)、`9827e6d`+`4697edf`(t206f e2e 适配)、`0a6833e`(t206g 选择态四钮) |
| #207 | 详情页 | `5175cb8`(t207a 详情路由)、`4f60b58`(t207a-fix)、`bb95cf9`(t207b 文件 sheet)、`efcd10d`(t207b 复核修复)、`2101219`(t207b-fix2)、`0480e3f`(t207d 换源/模拟阅读弹窗)、`b5c8a19`(t207c 生产接线+删旧 DOM) |
| #208 | 搜索与发现 | `2dd70ce`(t208a 搜索页)、`3908454`(t208a-fix 结果行坐标)、`481b74d`(t208b 发现页)、`86abcd8`(t208c App 接线+删旧 DOM) |
| #209 | 书源与字典 | `941d951`(t209a 书源列表)、`f538cd6`(对齐旧 DOM 修复)、`f90b30a`(t209b 导入/扫码/编辑器)、`2abef6a`(t209c 字典规则)、`83f2c89`(t209d App 接线+删旧 DOM) |
| #210 | 订阅 | `fde6147`(t210a 订阅场景)、`4c03a26`(t210b App 接线+删旧 DOM)、`c46d098`(t210b-fix 空 name 兜底) |
| #211 | 我的与存储 | `c69016d`(t211a 阅读足迹)、`00f58dd`+`1e71c61`(t211a-fix 周卡头口径/基线重录)、`ed34732`(t211b 笔记与划线)、`5a3c335`(t211c 备份卡与导入预览)、`cb276c2`(t211d WebDAV 卡)、`a03b604`(t211e 存储页)、`2ab1e0a`(t211f profile 壳接线+删旧 DOM)、`617c7c4`(t211f2 storage 壳接线+删旧 DOM)、`07f4cdd`(t211f2-fix 契约迁移) |
| #212 | 收口 | `c9f0546`(t212a 删旧壳 DOM+静态测试)、`09de05e`(t212b-fix setHome 钳制)、`ee3cf41`(t212b 阶段验收场景) |

## 2. 验证环境与命令

- 环境：Linux 自动化环境（本机），Playwright 三引擎 **headless**（chromium / webkit / firefox）。**这不是真机**：无 iOS Safari、无 Android Chrome、无桌面真机浏览器、无读屏软件；headless 结果只能作自动回归，不能替代真机验收（§6）。
- Node v24.24.0（`package.json` engines 要求 `>=24.9.0`）、npm 11.21.3（与第一期相同，查过）。
- 全量命令（逐字，与第一期同口径）：

```bash
npm run build && npm run typecheck && node --test test/*.test.js && PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs
```

- **E2E 吃构建产物**：`run.mjs` 启动即检查 `dist/client/client.js`，缺失直接退出（`run.mjs` main 首行 guard，查过）；改动 `src/` 后必须先 `npm run build` 再跑 E2E，否则测的是陈旧包（t211c 教训，口径见 [browser-e2e.md](../agents/browser-e2e.md)）。
- 运行时间与日志：合并验证（build/typecheck/单测）日志 `/tmp/proofs/t212b-merge-verify.log`；全量三引擎 E2E 由 lead 后台运行，日志 `/tmp/proofs/t212c-full-e2e.log`（从 `/data/reader-worktrees/spec-194` 工作树运行）；`reader-dict-gpu` 隔离复跑日志 `/tmp/proofs/t212c-dict-rerun.log`（§3）。日志为本次运行的记录，不是长期证据；复现以 §7 命令为准。

## 3. 自动化结果

| 项 | 结果 |
| --- | --- |
| `npm run build`（vite 客户端 + 服务端） | 通过（`/tmp/proofs/t212b-merge-verify.log`，EXIT=0，查过） |
| `npm run typecheck`（tsc + vue-tsc） | 通过（同上，查过） |
| `node --test test/*.test.js` | **1425 pass / 0 fail**（`t212b-merge-verify.log:1679-1682` `ℹ tests 1425 / ℹ pass 1425 / ℹ fail 0`，查过；含 t212a 新增 `test/gpu-phase2.test.js` 静态验收 7 断言与各票新增单测） |
| E2E（84 用例 × 3 引擎） | 见下方「本次全量运行」与「基线现状」 |

### 本次全量运行（t212c-full-e2e.log）

全量命令（逐字）：`PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs`，由 lead 于 05:58 从 `/data/reader-worktrees/spec-194` 工作树（HEAD `ee3cf41`）后台启动，日志 `/tmp/proofs/t212c-full-e2e.log`。**截至 2026-12-26 06:30:30 的 30 分钟轮询窗口，日志尚未产出「=== 汇总 ===」，本节如实记录进行中状态、不编造数字；最终汇总以日志为准，运行完成后可回填本节。**

**chromium（已完成，84 用例；行号均出自 `t212c-full-e2e.log`，查过）**：

| 指标 | 值 | 来源 |
| --- | --- | --- |
| pass | **82** | `✓ [chromium]` 共 82 行（grep 计数，查过） |
| known-fail | **1**（`reader-pdf-original`，◐ 标记，与 §6.4 一致） | `:15` |
| fail | **1**（`reader-dict-gpu`） | `:342` `✗ [chromium] reader-dict-gpu (19041ms) — page.waitForFunction: Timeout 15000ms exceeded.` |
| 基线对比 | 唯一差异：`reader-dict-gpu: 状态 pass → fail` | `:581-582` |

**`reader-dict-gpu` 失败核验（如实记录，不声称通过）**：

- **隔离复跑复现**：06:33 在本卡工作树（`npm run build` 新构建 dist）以 `--browsers=chromium --only=reader-dict-gpu` 单跑，系统负载 5.66（36 核，低负载）——同样失败（`/tmp/proofs/t212c-dict-rerun.log`：`✗ [chromium] reader-dict-gpu (19426ms) — page.waitForFunction: Timeout 15000ms exceeded.`），**非负载型 flake**；
- **失败位置**：步骤 c)「结果与标签」OK 日志之后、步骤 d)「编辑与滚动」OK 日志之前；步骤 d) 含三处 15s `waitForFunction`（`run.mjs:14283/14307/14317`，查过），按耗时（19.4s ≈ 步骤 a–c 约 4.4s + 15s 超时）最可疑为第一处（Enter 改词重查，`run.mjs:14278-14284`），确切子步骤待 RCA 定位；
- **基线陈旧**：该用例 chromium 基线条目 `pass (ms=14511)` 首录于 `e2f0c84`（12-22 05:44，#203c），其后触及基线文件的 40 次提交（覆盖 #205–#212 全程，含首末两端 `dc82fca`/`ee3cf41`）中逐字节一致（查过）——第二期期间未重录（`--update` 增量追加保留既有条目，`run.mjs:26849-26853`，查过）；本次全量运行首次暴露其与第二期代码的不一致；
- **判断**：低负载复现 + 基线自 12-22 未重录 → 可能为 #205–#212 某处引入的回归（或环境漂移），**RCA 需另派卡**（§6.7）；本报告不猜根因，也不重录基线掩盖。

**webkit（进行中）**：截至 06:35 为 33/84 ✓、0 ✗（暂无失败，grep 计数，查过）；`reader-dict-gpu` 在 webkit 段尚未运行到。

**firefox（未开始）**：待 webkit 完成后运行；三引擎最终汇总以日志「=== 汇总 ===」段为准（格式：每引擎一行 `pass/known-fail/fail`，`run.mjs:26983-26993`，查过）。

### 基线现状（`test/e2e/baseline/`，查过）

- `--update` 为增量追加口径（browser-e2e.md「基线语义」节）：各引擎基线条目数不一——chromium **84 条**（pass=83、known-fail=1）、webkit **83 条**（缺 `shelf-gpu`）、firefox **68 条**（缺 `shelf-gpu` 与 #207 起新增的 15 条 gpu-* 用例——含 `gpu-phase2-acceptance-gpu`——共 16 条）。
- 三引擎唯一 known-fail 均为 `reader-pdf-original`（PDF 原版渲染属第三期，如实记缺口）。
- 对比模式下「基线中没有此用例」会计入基线不一致（`run.mjs` `compareBaseline`，查过）；webkit/firefox 基线待 `--update` 重录（§6）。

### gpu-* 用例分组（21 条，名字从 `run.mjs` CASES 逐一核对，查过）

- **阅读（第一期）**：`gpu-reader-production-gpu`、`gpu-reader-toc-production-gpu`、`gpu-text-reader-smoke-gpu`；
- **壳与首页**：`gpu-app-shell-gpu`（#205）、`gpu-home-production-gpu`（#205 生产首页）；
- **书库/书架**：`gpu-shelf-gpu`（#206）；
- **详情**：`gpu-detail-gpu`、`gpu-detail-production-gpu`（#207）；
- **搜索**：`gpu-search-gpu`、`gpu-search-production-gpu`（#208）；
- **发现**：`gpu-explore-gpu`、`gpu-explore-production-gpu`（#208）；
- **书源**：`gpu-sources-gpu`、`gpu-sources-production-gpu`（#209）；
- **订阅**：`gpu-rss-gpu`、`gpu-rss-production-gpu`（#210）；
- **我的**：`gpu-profile-gpu`、`gpu-profile-production-gpu`（#211）；
- **存储**：`gpu-storage-gpu`、`gpu-storage-production-gpu`（#211）；
- **第二期阶段验收**：`gpu-phase2-acceptance-gpu`（#212，见 §5）。

产品页面与媒体阅读用例（`boot-shelf`/`nav-pages`/`detail-toc` 等）已在第二期改走壳语义节点断言（旧 DOM 判据失效后口径换语义层，覆盖不削弱），明细见 [browser-e2e.md](../agents/browser-e2e.md)。

## 4. 需求对照（规格 #194 用户故事与跨项）

每条注明证据与覆盖结论。「自动化已覆盖」指 headless E2E/单测已断言；「部分覆盖」或「未验证」如实说明。

| 故事 | 内容 | 证据 | 结论 |
| --- | --- | --- | --- |
| 1 | 所有页面与阅读器同一套 GPU 渲染层 | 9 壳路由只挂 GPU 壳宿主（`test/gpu-phase2.test.js` 静态断言，查过）；各页 `gpu-*-production-gpu` 用例走生产 `App.vue` 路径 | 自动化已覆盖（媒体阅读器属第三期） |
| 2 | 全站共用渲染器与画布，页面切换不闪烁 | `gpu-phase2-acceptance-gpu` 阶段 A/B/C：九壳路由巡览全程恰 1 张 WebGL2 canvas 同元素（expando 身份 + `isContextLost()===false`），rAF 探针 `missingFrames/blankFrames===0`（`run.mjs:24810-24830,24932-24938`，查过） | 自动化已覆盖 |
| 3 | 书库/详情/发现/书源/订阅/我的/设置/阅读页滚动跑满刷新率 | 自动化仅有 headless 采样（`text-scroll-perf`、`controls-scroll-perf` 等），**真机帧率判据未执行** | **未验证（待真机，§6.1）** |
| 19 | 搜索/书源编辑/设置/弹窗中原生输入、粘贴、光标、IME | `gpu-search-gpu`（搜索框原生输入）、`gpu-search-production-gpu`（生产搜索链路）、`gpu-sources-gpu`（书源编辑表单）、`native-input-layer`/`native-ime-clipboard`（第一期）；`gpu-phase2-acceptance-gpu` ③ 断言语义/输入层外无可见旧文本 DOM | 自动化已覆盖 |
| 20 | Tab/方向键/回车/空格/Esc 全站导航、焦点可见 | `gpu-phase2-acceptance-gpu` 阶段 D：Tab 焦点进入语义层，恰一个 `[data-focused=true]` + canvas `aria-activedescendant` 指向它（`run.mjs:24940-24960`，查过）；**仅 DOM 层断言，真机读屏覆盖不含**（用例内如实声明） | **部分覆盖（键盘导航 DOM 层已覆盖；真机读屏未执行，§6.2）** |
| 24 | 页面切换状态与返回位置稳定、不闪白不重建 | `gpu-phase2-acceptance-gpu` 阶段 B/C：home/shelf 滚动偏移（\|Δy\|≤2）、搜索关键词（原生字段）、sources 字典 tab 切走再切回保持；`09de05e`（t212b-fix）修复 setHome 在 rebuildGeometry 前钳制恢复滚动的问题 | 自动化已覆盖 |
| 25 | 书架封面与图片解码、列表滚动流畅 | `gpu-shelf-gpu`（封面缓存/网格列表滚动）；**真机流畅性判据未执行** | **部分覆盖（自动化已覆盖；真机未执行，§6.1）** |
| 26 | 加载/空/错误/弹窗/提示视觉状态一致、无未绘制空白 | 各页用例的加载/空/错误态断言（#206–#211 各票）；`gpu-phase2-acceptance-gpu` ③ 语义节点带 role/aria-label、旧 DOM 恒 0、TreeWalker 扫无 stray 文本 | 自动化已覆盖 |
| 33 | 导入/导出/备份恢复入口可操作 | `gpu-sources-gpu`（书源导入/扫码/批量导出）、`gpu-profile-gpu`/`gpu-profile-production-gpu`（备份卡与导入预览、WebDAV）、`gpu-storage-gpu`/`gpu-storage-production-gpu`（存储页与恢复导入确认） | 自动化已覆盖 |
| 34 | 全站只有一套渲染层，不维护双渲染路径 | t212a 删旧应用壳 DOM（`App.vue` −1490 行，查过）；静态测试断言无「旧 DOM 默认、GPU 可选」开关；§4 下方 grep 核对 0 命中 | 自动化已覆盖 |
| 35 | 每期独立演示，旧 DOM 直接替换不保留回退 | 各页接线卡逐页删旧 DOM（#206e/#207c/#208c/#209d/#210b/#211f/#211f2/t212a）；无回退开关（同上静态断言） | 自动化已覆盖 |

### 旧路径无残留核对（grep 命令与结果，查过）

在 `spec/194-t212c`（HEAD `ee3cf41`）工作树执行：

```bash
# ① 旧壳 testid/类名在 src/ 全量（应为 0）
for tid in nav-shelf nav-search nav-explore nav-rss nav-profile mo-head mo-brand; do
  grep -rE "data-testid=\"$tid\"|class=\"$tid\"" src/ | wc -l; done
# ② 旧页面容器 class 在 App.vue 模板（应为 0）
for cls in mo-pane mo-home mo-shelf mo-detail-pane mo-profile mo-sources; do
  grep -cE "class=\"$cls[\" ]" src/web/app/App.vue; done
# ③ 死符号（应为 0）
for sym in PAGE_TITLES pageTitle brandLabel scrollActiveNav; do grep -c "$sym" src/web/app/App.vue; done
```

结果：①②③ 全部 **0 命中**。`gpuTextActive` 仅存在于阅读语境（`App.vue:725` computed、`:11280` `v-if="gpuTextActive"` GPU 阅读宿主、`:11470` `!gpuTextActive` 旧 chrome 门控），**不存在页面级回退开关**；`mo-home-error-shelf` 为 WebGL2 错误页的「回书库」按钮（活降级入口，静态测试断言其保留，合法，非渲染回退）。

### 静态验收测试（`test/gpu-phase2.test.js`，t212a 新增，属 1425 单测）

7 条断言：旧头/旧导航 DOM 与死符号已删；`mo-shell` 仅 reader 渲染；9 壳路由只挂 GPU 壳宿主；模板内含 gpu 的 `v-if/v-else-if` 只允许 `gpuTextActive` 与 `…!gpuTextActive` 两种（无回退开关）；旧页面容器 class 已删；旧头/旧导航死 CSS 已删；活的 `.mo-home-error-shelf` 降级按钮 CSS 保留。

## 5. 关键验收：`gpu-phase2-acceptance-gpu`（t212b）

第二期阶段验收场景（`run.mjs:24556` 起，查过）：真 `App.vue` + `mountGpuAppShell`（非 smoke 页），作为 #212 的验收缝，验证规格 #194 第二阶段五条验收目标：

1. **切页不闪白/不整页重建**：九壳路由巡览（home→search→explore→sources→rss→profile→storage→shelf→detail→home）全程恰 1 张 WebGL2 canvas、同一元素（expando 身份 + `isContextLost()===false`）；rAF 像素探针 `window.__P2PROBE__`（`run.mjs:24812`）每帧把画布 drawImage 到 64×64 采样 canvas 判「采样像素全同色=空白帧」，`window.__P2REF__`（`:24810`）持画布身份引用；断言 `missingFrames===0 && blankFrames===0`（`:24938`）。未重画帧保留最后完整 UI → 空白帧只可能是真「闪白」。
2. **页面状态与回位保持**：home/shelf 滚动偏移（|Δy|≤2）、搜索关键词（原生字段）、sources 字典 tab，切走再切回仍保持。
3. **DOM 仅承载语义/选中层与原生输入/IME**：旧 DOM（`.mo-head`/`.mo-shell`/`.mo-home`/`.mo-pane`/`.mo-nav`/`.mo-detail-pane`/`.mo-shelf`/home-pane/storage-pane）恒 0；语义节点带 role/aria-label；语义/输入层外无可见旧文本 DOM（TreeWalker 扫直接文本）。
4. **键盘**：Tab 焦点进入语义层（恰一个 `[data-focused=true]` + canvas `aria-activedescendant` 指向它）；**仅 DOM 层断言，真机读屏（TalkBack/VoiceOver）覆盖不含——用例内如实声明**。
5. **旧路径零残留**：页面级 0 旧 DOM（静态测试 `test/gpu-phase2.test.js` 归 t212a，见 §4）。

收尾：桌面 + 移动（375×667）截图、视口还原、全用例零 pageerror/console error 断言。

**t212b-fix（`09de05e`）滚动保持修复**：宿主 `updateHome → setHome` 在 `rebuildGeometry` 之前执行，`setHome` 内 `clampScroll()` 会把 `setRoute` 刚恢复的 home 滚动偏移（如 189）钳到 0，破坏「回位保持」。修法：`setHome` 去掉 `clampScroll`；重建后钳制兜底不变（`draw` 在 `rebuildGeometry` 之后调 `clampScroll()`，`rebuildGeometry` 尾部刷新 maxScroll 后内联 clamp）。新增单测「setHome 方法体不含 clampScroll（防重建前钳制 reintroduce）」等 54 行（查过 `git show 09de05e`）。

## 6. 已知缺口与未验证项（诚实签收）

### 6.1 真机性能验收：**未执行，待签收**

本机无真机基线设备、无 120/144Hz 真实刷新率环境。规格 #194 真机性能判据（每段交互采样 ≥5s、p95 帧时间 ≤1 帧+0.5ms、超 1.5 刷新周期帧 ≤1%、无 >50ms 长任务、静态不重绘）对第二期新增的 9 壳路由页面**未执行**；headless 采样（`text-scroll-perf`/`controls-scroll-perf` 等）只证明自动化链路可回归。真机待办清单与第一期报告 §5.1 相同（设备/交互脚本/采样判据/记录方式），验收面从阅读页扩展到壳路由巡览与各页滚动。

### 6.2 真机键盘/读屏验收：**未执行，待签收**

VoiceOver（iOS/macOS）、TalkBack（Android）、桌面读屏（NVDA/JAWS）均未在真机执行；`gpu-phase2-acceptance-gpu` 的键盘断言仅 DOM 层（焦点环画在 canvas + `aria-activedescendant`），GPU 壳的焦点可见性在真机读屏下的体验未验证。故事 21/36 的真机项不在本期签收范围。

### 6.3 webkit/firefox 基线不完整

webkit 基线缺 `shelf-gpu`（1 条）、firefox 基线缺 16 条（#207 起新增用例，含 `gpu-phase2-acceptance-gpu`）。对比模式下这些用例计「基线中没有此用例」→ 基线不一致（`compareBaseline` 口径，查过）。**待办**：在 webkit/firefox 上 `--update` 重录基线（增量追加口径，旧条目零变化）后复跑对比。本次全量运行的引擎对比结果见 §3 与日志。

### 6.4 既有 known-fail 与第三期范围

`reader-pdf-original` 为既有 known-fail（PDF 原版渲染属第三期），如实记录，不是本期引入。漫画/PDF/音频/视频界面仍为 DOM/pdfjs 实现，属第三期（#213+，未开票）。

### 6.5 headless firefox 无 WebGL2

三引擎行为如实：chromium/webkit 真实 GPU 渲染；headless firefox 无 WebGL2（环境事实，同第一期），各 GPU 用例走既有错误页 guard 如实通过，不新增 known-fail。

### 6.6 `--only` 过滤的 exit=1 噪音口径

用 `--only` 单跑用例时，基线里未运行的用例会报「本次未运行(--only 过滤?)」基线差异，且全过仍 exit=1——这是「本次未运行」的基线缺口噪音，设计如此（browser-e2e.md「基线语义」节），不是用例失败。判读 `--only` 结果看该用例自身的 ✓/✗，不看 exit code。

### 6.7 全量 E2E 运行进行中；`reader-dict-gpu` chromium 失败待 RCA

- 30 分钟轮询窗口（06:00–06:30:30）用尽时日志尚未产出「=== 汇总 ===」：webkit 进行中（06:35 时 33/84 ✓、0 ✗），firefox 未开始。§3 如实记录进行中状态；最终汇总以 `/tmp/proofs/t212c-full-e2e.log` 为准，运行完成后可回填本报告（届时 webkit/firefox 的 pass/known-fail/fail 一并补入）。
- chromium 唯一失败 `reader-dict-gpu`（`waitForFunction` 15s 超时）经低负载隔离复跑**复现**（证据与定位线索见 §3）：该用例基线自 12-22 首录后未在第二期重录过，本次是首次对第二期代码的全量校验——**可能为 #205–#212 某处引入的回归（或环境漂移），RCA 需另派卡**；本报告不猜根因、不声称通过、不重录基线掩盖。

### 6.8 结论

**第二期代码交付完成；自动化验收 build/typecheck/单测（1425）通过；全量 E2E 进行中（chromium 完成：82 pass / 1 known-fail / 1 fail——`reader-dict-gpu` 失败待 RCA，见 §6.7；webkit/firefox 进行中）；真机性能/真机键盘与读屏验收项待用户/测试计划在基线设备执行后才能签收。** 本报告不将任何未执行的真机项签为通过，也不将进行中的 E2E 项签为完成。

## 7. 复现命令与环境依赖

```bash
# 在仓库根目录（或 worktree）执行；Node >= 24.9.0
npm run build          # E2E 吃 dist/client/client.js，必须先构建
npm run typecheck
node --test test/*.test.js
PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright node test/e2e/run.mjs
```

环境依赖：Playwright 浏览器需预装于 `PLAYWRIGHT_BROWSERS_PATH`（本环境为 `/root/.cache/ms-playwright`，chromium/webkit/firefox 三引擎）；`node --test` 使用 Node 内置测试运行器，无额外依赖。E2E 基线（JSON 快照与截图）位于 `test/e2e/baseline/`（按引擎分目录），运行时与已提交基线逐条对比；旧基线只追加不覆盖（口径见 `test/e2e/run.mjs` 头部注释与 [browser-e2e.md](../agents/browser-e2e.md)）。

本报告全部数字基于 commit `ee3cf41` 的核对与本次运行日志（§2）；本卡（t212c）合并后仓库仅文档变化，代码与测试数字不受影响。
