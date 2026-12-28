# 墨衡 PDF 5.0 · 设计说明「松烟纸房」

## 1. 延续的初心

4.0 的核心不是一组按钮，而是一条约束：**以当前文档为中心、本地优先、一个核心驱动多个入口、原件不改而修改可回溯、任何可选依赖缺失都不让整个软件不可用。**  
5.0 继承这四个不变量，不重写经过回归的文档引擎与业务状态机，把设计重点放在用户真正每天面对的桌面体验：一扇独立的窗、安静而清晰的阅读面、以文档循环为轴的操作、随时可回到纸面。

## 2. 体验原则

1. **先纸后工具栏**：首页用大字号宋体标题、留白、暖纸色和案卷插画建立「案头」感；进入阅读后，纸张占据视觉中心，工具退到上下两层细工具栏与右侧检查器。
2. **朱砂只给行动**：整屏绝大多数是墨色、米白、灰棕；朱砂红只用于主行动、选中态、活动标记与错误提示，让用户一眼知道下一步在哪里。
3. **模式可切换，上下文不丢失**：左侧七个工作模式共享 `state` 中的当前文档、页、版本与合并顺序。切换模式不是打开另一个页面，而只是换一套工具。
4. **可恢复的沉浸**：沉浸阅读、侧栏折叠只改变布局，不修改文档状态；页面在容器变化后重新测量适应宽度；退出后原位恢复所有面板。
5. **键盘可直达**：`Ctrl+K` 把分散在导航与工具栏里的动作变成可搜索的动词；命令项写清「做什么 / 需要先打开文档」，不把禁用动作藏起来。

## 3. 视觉系统

| 令牌 | 值 / 角色 |
|---|---|
| 墨色窗框 | `#17211e` → `#1b2823` 深松烟渐变，统一原生标题栏与竖向导航 |
| 纸色画布 | `#f1eee7` / `#fbfaf6` / `#fffdf8` 三级暖纸；画布底 `#e9e5dc` 带极轻纸纹点阵 |
| 主文字 / 次文字 | `#1e2924` / `#5a6861`，弱信息 `#879087` |
| 朱砂 | `#cf5b3f`，深 `#a73f29`，浅底 `#fbeee7`，描边 `#efd0c1` |
| 松绿 | `#26776d`，浅底 `#e8f2ee`，用于 OCR、可信与成功态 |
| 标题字体 | `Noto Serif SC`（回退思源宋体 / 华文中宋 / 宋体） |
| 正文字体 | `Noto Sans SC`（回退 Noto Sans CJK / 微软雅黑 UI） |
| 数字与标注 | `Bahnschrift` 小型大写、宽字距，负责案卷号、英文眉题、页码与版本标签 |

形状：卡片圆角 12–18px、按钮 8–12px；描边为暖灰 `#ddd6c9`；阴影为低对比暖色大扩散（`rgba(55,43,24,.06–.10)`），避免悬浮的工具感。图标沿用 24px 线性 SVG 体系，竖排导航另配 7 个定制线性图标。

### 布局网格

```text
┌──────────────────────── 自定义标题栏 44px（墨色）──────────────────────────────┐
├──────┬─────────────────────────────────────────────────────────────────────────┤
│ 导航 │ 工作区标题带 68px：英文眉题 + 宋体大标题 + 场景说明 + 翻译/打开/保存/打印/导出 │
│ 88px ├─────────────────────────────────────────────────────────────────────────┤
│ 图标 │ 上下文操作条 52px：本模式下的高频动词，横向可滚动但不换行                 │
│ +标签├─────────────────────────────────────────────────────────────────────────┤
│      │                                                                           │
│ 底部 │ 内容区：阅读台（缩略图 220 / 纸面自适应 / 检查器 326）                    │
│ 本地 │         七工坊（纸卡、三栏组装、双栏转换/对比、响应式宽度）                │
│ 标识 │                                                                           │
│      ├─────────────────────────────────────────────────────────────────────────┤
│      │ 状态栏 38px：本地引擎与保存状态 / 当前文档 / 页码与缩放                   │
└──────┴─────────────────────────────────────────────────────────────────────────┘
```

- `>=1360px` 使用完整标题带说明与检查器；`<=1360px` 收起说明句、操作条末注，缩略与检查器列宽收窄；`<=1180px` 缩放首页插画并更紧凑；`max-height:820px` 再压缩首页垂直留白；原生窗口最小宽度 1040px。
- 最小化以外的布局修改都在 `desktop.css` 中完成，不改变业务 DOM ID。原有 `left sidebar + reader + inspector` 结构保留，因此在没有打开文档的首页通过 `body:not(.has-doc)` 隐藏两个空侧栏，让首页占满整个工坊宽度。

## 4. 原生窗口宿主

`desktop/NativeHost.cs` 是独立 WinForms 宿主（x64，.NET Framework 4.x 系统编译器编译），用 WebView2 承载本地 UI，不调用默认浏览器。

### 4.1 启动时序

1. `Main` 创建 `Local\MohengPDF5-Desktop-Native` 互斥锁；拿不到锁则连接当前会话命名管道，把 `ACTIVATE` 与命令行文件发给已运行实例后退出 0。
2. 读取（或初始化）窗口位置状态 `window-state.txt`；默认尺寸按主屏工作区 90% 计算，范围 1560×950 内。无边框窗体 1px 墨色边，Windows 11 请求 DWM 圆角，设最小 1040×700。
3. `OnShown` 先显示 `SplashPanel`（自绘启动画面，不依赖 WebView2）；后台 `Task.Run(StartServer)` 启动随包 Python：
   `python.exe -m backend.server --root <app> --host 127.0.0.1 --port 0 --idle-exit 120`。
4. 捕获 stdout，等待 `{ "url": "http://127.0.0.1:<port>" }` 就绪行，最长 45 秒；超时或子进程提前退出 → 启动遮罩显示错误与日志路径。
5. 创建 WebView2 环境，用户数据目录独立；应用设置后导航到就绪 URL。`NavigationCompleted` 隐藏启动遮罩，处理启动参数文件；若 `shell.js` 尚未完成登录，文件队列会挂起等待 `ready` 消息后再执行。
6. 关闭窗口时保存窗口状态、处置 WebView2、终止引擎子进程（`Kill` 后等待 1.8 秒）并关闭日志。

### 4.2 窗口交互

- 自定义标题栏拖动空白区：`shell.js` 监听 `mousedown` → `window.chrome.webview.postMessage({type:'window',action:'drag'})` → C# `ReleaseCapture(); SendMessage(WM_NCLBUTTONDOWN, HTCAPTION)`，由 Win32 完成移动循环。
- 四边 / 四角缩放：原生宿主中 `shell.js` 捕获 WebView 边缘 6px 的 `mousedown`，发送 `edge` 名称；C# 映射为 `HTLEFT/HTRIGHT/HTTOP/HTBOTTOM/HTTOPLEFT/HTTOPRIGHT/HTBOTTOMLEFT/HTBOTTOMRIGHT` 进入 Win32 缩放循环。最大化时禁用边缘缩放。
- 最小化 / 最大化 / 关闭通过 JSON WebMessage 控制真实窗体；最大化矩形设为当前屏幕工作区，不遮任务栏；窗体状态变化后反向通知前端 `is-maximized` 类，供按钮标题与窗口控件样式使用。
- 第二次启动带文件：管道线程经 `BeginInvoke` 还原 / 置前后，用 `ExecuteScriptAsync` 调用 `window.MohShell.openPaths([...])`。路径经 JSON 字符串转义，不拼接 HTML。

### 4.3 WebView2 收口

- `AreDevToolsEnabled` 默认关闭，仅环境变量 `MOHPDF_WEBVIEW_DEBUG_PORT` 存在时开启回环调试端口，供 `native-e2e.mjs` 做真实窗口回归。
- `AreDefaultContextMenusEnabled=false`、`AreBrowserAcceleratorKeysEnabled=false`、`IsStatusBarEnabled=false`、`IsZoomControlEnabled=false`、`IsPinchZoomEnabled=false`、`IsGeneralAutofillEnabled=false`、`IsPasswordAutosaveEnabled=false`、`IsSwipeNavigationEnabled=false`。
- `NavigationStarting` / `NewWindowRequested` 只允许本机随机端口的 http(s) 与 `about:` / `data:` 留在窗口；外链交给系统 `ShellExecute`，且仅限 `http/https/mailto`。
- `PermissionRequested` 一律拒绝（不需要摄像头、麦克风、地理位置、通知等权限；复制走页面选区与原有 `copyText` 逻辑）。
- `AllowExternalDrop=true`，沿用原页面的文件 / 文件夹拖放导入；文件选择器由 WebView2 原生控件提供。

## 5. 前端增强层

`ui/shell.js` 仅做 UI 组织与原生桥接，不改写 `api()`、`DocumentStore` 或任何转换逻辑：

- 替换首页的 `renderWelcome` 为 5.0「案卷台」；读取真实的 `state.docs`、`pages`、当前版本与未保存标记，不展示伪造统计。
- 包装 `renderAll`：先同步 `has-doc` 类（避免空侧栏隐藏与页面适应宽度测量互相干扰），再执行原渲染，最后 `syncChrome()` 更新标题栏文档名 / 保存状态 / 页眉场景文本 / 导航激活态。
- 命令面板为独立覆盖层 `#cmdOverlay`（默认 `hidden`），支持中文 / 英文关键词过滤、分组、禁用态说明、鼠标与键盘执行。执行前自动收起面板，下一步操作通过原有 `pickFiles`、`openPathModal`、`saveQuick`、`saveAsModal`、`openVersionsModal`、`openPrintModal`、`runOcr`、`switchTab` 等函数进入原业务链。
- `setFocus` / `togglePanels` 只切 `body` 类并在 `requestAnimationFrame` 中调用原 `syncPage()` 重新测量纸张宽度。
- 服务 Worker 缓存名升级为 `mohpdf-shell-5.0.0-r1`，包含 `desktop.css`、`shell.js`；静态资源改为 network-first 并回退缓存，避免原生升级后仍命中旧外壳，同时保留离线 PWA 基线的可用性。

## 6. 可靠性与修复

### 6.1 Windows 并发编辑
`DocumentStore.opened()` 让页面渲染 / 版式提取短暂持有 `working.pdf`，而原来的 `mutate/undo/apply_pdf_file/restore_version` 直接用 `os.replace(tmp, working)`。在未限制并发的 HTTP 服务里，用户切换模式或快速渲染时叠加文字可能以 WinError 5 失败。5.0 增加 `_replace_when_unlocked`：Windows 上遇到 `PermissionError` 每 40ms 重试，最多 4 秒；`mutate` 失败时清理临时 PDF。该方法保留页面渲染并发，同时消除常见瞬时冲突。

### 6.2 中文安装路径与临时目录
引擎原有保护将 `tempfile.tempdir` 指向解释器旁的 `mohpdf-tmp`，但便携包位于中文路径时该候选仍非 ASCII，导致 `LibreOffice` 的 `-env:UserInstallation` 落在中文目录并卡在启动阶段。5.0：
- 原生宿主为引擎子进程设置纯 ASCII 的 `TEMP/TMP`（`%LOCALAPPDATA%\MohPDF\v5\tmp`，回退公共文档）。
- 引擎 `tempfile` 回退改为依次探测多个 ASCII 且真实可写的候选；即使不经过原生宿主直接 CLI 调用也能工作。

### 6.3 完整性标签与签名
从 DSH 工作区复制得到的文件会继承 Low Mandatory Level，造成两个连锁问题：Python / LibreOffice 无法写入 Medium 的 `%TEMP%`，Windows 外壳也将带低完整性标签的未签名可执行文件当作不可信来源。`build.ps1` 在打包末尾把整个发行目录标记为 `(OI)(CI)M`，随后使用项目证书做 SHA-256 + RFC3161 时间戳签名。解压后的正常 Windows 目录（Medium）不会再复制此前的低完整性继承问题。

### 6.4 数据与失败边界
- 原稿在 `open_external` 时复制出 `working.pdf` 与 `v0001.pdf`；之后只操作工作副本与 `versions/`。失败的操作不写元数据、保留回退快照。
- 应用数据目录的写探针不可用时自动回退到安装目录 `runtime-data`，仍不可写则进入临时目录；WebView2 用户数据目录可经 `MOHPDF_WEBVIEW_DATA` 独立指定。
- 单实例不再允许两个引擎同时写同一会话；被唤醒的窗口会把最小化的窗体恢复并置前。

## 7. 能力覆盖与设计边界

- **保留**：4.0 的 UI 业务脚本（`app.js`、`workflows.js`、`actions.js`、`extensions.js`、`translation.js`、`mobile.js`）、`backend/` 全部十四模块、`engine/`、样例与跨平台启动 / Docker 基线均保留在 v5 源码中；除 `core.py` / `engine` 的健壮性补丁、版本号与健康能力标记外不改业务协议。
- **未纳入本版**：商业级文本对象编辑、可编辑批注云同步、证书签名 PKI、印刷专色分色、PDF→DWG 写出；说明与 4.0 一致。Office / CAD 入 PDF 依赖本机 LibreOffice / LibreDWG；OCR 依赖 Windows 语言包与扫描清晰度；翻译在线提供商需要网络。
- **不冒充原生自绘所有控件**：阅读区的文字选择、文件选择、打印 / 翻译抽屉复用原有可靠交互；窗口壳体、标题栏、首页、导航、视觉主题是本次新增的原生 / 前端实现。WebView2 Runtime 是系统共享组件而非随包复制，目标机器的可用性在前置条件中说明。

## 8. 验收签名（本轮）

- 单元测试：41 项 Python `unittest` 全部通过。
- 原生端到端：真实 `墨衡PDF.exe` 窗口经回环 DevTools 驱动，13 / 13 步骤通过，输出 `v5/.build/native-e2e-report.json`。
- 文件导入：PDF / DOCX / XLSX / PPTX / PNG / DXF 六份样例在原生窗口内全部打开并转换。
- 物理交互：标题栏拖动位移、右边缘拉伸宽度变化、最小化 / 还原、单实例转发文件均经 Win32 `GetWindowRect` / `IsIconic` 与管道实测。
- 构建产物、ZIP 哈希与签名结果见 `release-v5/BUILD_REPORT.json` 与 `docs/VERIFICATION_V5.md`。
