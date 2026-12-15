# 浏览器 E2E 验收(#195:真实浏览器验收缝与旧版基线)

## 这是什么

`test/e2e/` 用 Playwright 在**真实浏览器**(Chromium / WebKit / Firefox)里加载插件的
**构建产物** `dist/client/client.js`,复现 DSH 生产加载路径,驱动用户操作并断言可见结果;
首次运行生成基线,之后运行与基线对比——验收脚本可重复产生基线结果。

```bash
npm run test:e2e                # 三个浏览器全跑(需先 npm run build)
node test/e2e/run.mjs --browsers=chromium          # 只跑一个引擎
node test/e2e/run.mjs --only=reader-select-copy    # 只跑指定用例
node test/e2e/run.mjs --update                     # 用本次运行结果覆盖基线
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
- 字体:仓库环境存在的 DejaVuSans.ttf 作为「自定义字体」mock 数据源。

种子数据(书库《三体》3 章文本 / 漫画·测试 / 有声·测试 / 视频·测试 / PDF·本地、
书源、订阅源、设置、存储用量、getPinyinMap 注音表、about 信息)见
`test/e2e/host/mock-data.mjs`;mock 只实现验收面需要的契约,不做真实后端。

## 用例与断言面(15 个)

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

## 基线语义

- 首次运行(或 `--update`)把每个浏览器每个用例的结果写入
  `test/e2e/baseline/<browser>/`:`results.json`(状态、耗时、控制台错误、
  语义快照 `body` 文本、元素计数、面板清单、Performance 采样)+ `screenshots/*.png`。
- 之后运行做对比:用例状态必须一致;pass 用例的语义快照(body 文本)必须逐字一致;
  Performance 数值只记录不比对(帧时间受机器负载影响,不做门禁)。
- 截图与语义快照一起看:语义快照抓「内容/结构漂移」,截图供人眼对照。
- **known-fail** 用例:失败 = 缺口仍在(如实记录,不算败);通过 = 缺口被填上
  (`gap-closed`),运行以 exit 1 提醒复核基线。
- 任何 normal 用例失败、引擎启动失败或基线漂移 → exit 1。

## 已知限制(如实)

1. **无真实 DSH 服务端**:远程方法走内存 mock,验的是「插件在真实浏览器里
   加载构建产物并正确驱动 UI」这条缝,不是服务端实现。
2. **WebGL2 渲染路径不存在**:#184 之后文本阅读统一为 DOM(ScrollReader/CanvasReader
   均为 DOM/canvas2D),`webgl2-render-path` 用例按当前现状设计为如实失败。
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
| esbuild | 0.28.2 | MIT | 12M | `vendor.mjs` 把 react/react-dom/react-dom/client/zod 打成 `window.__MO_VENDOR__`。**此前 esbuild 只是 Vite 7 的传递依赖**(lock 中 Vite 要求 `^0.27.0 \|\| ^0.28.0`),vendor.mjs 直接 import 后按 npm 规范显式声明;取 0.28.2 同时满足 Vite 的 peer 范围,不与 Vite 打架 |

浏览器二进制(不入库、不随 npm 分发):`/root/.cache/ms-playwright` 共 1.3G
(chromium-1259、chromium_headless_shell-1259、webkit-2405、firefox-1586、
ffmpeg-1013),经 `PLAYWRIGHT_BROWSERS_PATH` 指认;环境缺失时 run.mjs 记
`engine-launch` 失败并继续其余引擎,不静默跳过。

react/react-dom(19.x,devDependencies,既有)与 zod(4.6.6,运行时依赖,既有)
由 vendor.mjs 从仓库 node_modules 现打,不引入新版本。
