# 墨衡 PDF 5.0 · 验收记录

验收日期：2026-12-27（Asia/Shanghai）  
对象：`墨衡PDF.exe` 原生窗口 + 随包 `app/` 文档引擎  
实际构建哈希、签名状态、文件数与体积以发行目录旁 `BUILD_REPORT.json` 为准（由 `v5/build.ps1` 每次构建自动生成）。

## 1. Python 单元测试

命令（在 `v5` 目录、使用发行包同版本便携 Python 3.15 运行）：

```powershell
& '<release-v5>\墨衡PDF5.0.0\app\runtime\python\python.exe' -m unittest discover -s tests -v
```

结果：**Ran 41 tests … OK**，日志保存在 `v5/.build/unit-tests-v5.log`。

覆盖模块：`test_cli`、`test_compare`、`test_compression`、`test_extensions`、`test_platform`、`test_translate`；包括文档事务 / 撤销 / 版本分支、无损极限压缩逐页验真、对比标注、电子书、资源调度与 LRU、翻译四类适配、PWA 资产、可写目录回退等。

## 2. 真实原生窗口端到端（WebView2）

宿主以 `MOHPDF_WEBVIEW_DEBUG_PORT=9333`（仅测试时设置）从 `release-v5/墨衡PDF5.0.0/墨衡PDF.exe` 启动，使用隔离的 `MOHPDF_V5_DATA` / `MOHPDF_WEBVIEW_DATA` / `MOHPDF_HOST_DATA`。  
驱动脚本：`v5/scripts/native-e2e.mjs`；协议桥：`v5/scripts/cdp.mjs`。

结果：**13 / 13 PASS**，报告：`v5/.build/native-e2e-report.json`。

| # | 步骤 | 实测结果 |
|---|---|---|
| 1 | `native_shell_ready` | `chrome.webview` 存在，版本 5.0.0，引擎能力 `desktop_window=webview2-native`，窗口按钮 `flex` |
| 2 | `open_pdf_from_native_path` | 经 `MohShell.openPaths` 打开 `sample.pdf`，4 页，v1，文本层 7 个 span |
| 3 | `page_navigation_and_fit` | 下一页后页码输入为 2，图片请求到第 2 页；返回第 1 页，适应宽度 `scrollWidth >= contentWidth`（含 84px 滚动条余量） |
| 4 | `copy_page_text_to_clipboard` | 提示「已复制第 1 页（226 字符），可到其他软件直接粘贴」 |
| 5 | `pages_overlay_text_edit_and_save_version` | 进入页面精修，选择页面上的落点，叠加「墨衡五版测试」24pt 朱砂文字；`dirty=true`、`last_action=在页面上叠加文字`、`canUndo=true`；保存后 `v2`、`dirty=false`、版本数 2；撤销后工作副本重新标记未保存、`canUndo=false`、历史版本仍为 2 |
| 6 | `convert_pdf_text_export_to_disk` | 转换台选择 TXT，输出到 `v5/.build/native-export.txt`，1552 字节，首行「墨衡 PDF · 合成测试样张 1/4」 |
| 7 | `merge_two_pages_via_ui` | 从 `sample.pdf` 选择前两页，按最终页序生成「界面回归合并」，2 页，独立 v1 会话 |
| 8 | `compare_versions_via_ui` | 旧版 `sample.pdf` vs 新版「界面回归合并」，`total=2`（删除 2 页），生成可打开的标注旧版会话 `annotated_doc` |
| 9 | `command_palette_filter_and_execute` | 命令总数 17，输入 `OCR` 仅保留「OCR 识别扫描页」；输入「格式转换」回车执行并切到转换台 |
| 10 | `focus_mode_and_panel_toggle` | 沉浸阅读后导航与状态栏 `display=none`，页面约占 1549px 视口；折叠侧栏后左侧缩略图栏 `display=none` |
| 11 | `translation_drawer_and_print_modal` | 翻译抽屉打开（标题「让每一页，抵达你的语言。」），关闭按钮有效；打印弹窗打开（「打印当前文档」）并可关闭 |
| 12 | `native_maximize_restore_message` | 点击最大化后 WebView 2,558×1,390、`body.is-maximized=true`；还原后 1,558×948，布尔值同步为 false |
| 13 | `reload_to_populated_home` | 刷新界面回到真实「案卷台」，显示本地会话卡片（3 份、共 11 页），原生标识 true，竖向导航 7 项 |

关键截图：`v5/.shots/native-home-populated.png`、`native-pages-edited.png`、`native-command-palette.png`、`native-focus-mode.png`；发行文档附图位于 `docs/screenshots/`。

## 3. 六类样例原生导入

在 `sample.pdf` 打开后通过真实窗口的 `window.MohShell.openPaths` 顺序导入：

| 样例 | 结果 | 页数 |
|---|---|---|
| `sample.pdf` | 直接打开 | 4 |
| `sample.docx` | LibreOffice 无界面转 PDF 后打开 | 1 |
| `sample.xlsx` | LibreOffice 无界面转 PDF 后打开 | 1 |
| `sample.pptx` | LibreOffice 无界面转 PDF 后打开 | 2 |
| `sample.png` | 内置图片转 PDF | 1 |
| `sample.dxf` | 内置矢量 CAD 转 PDF | 1 |

合计 6 份、10 页；WebView `state.docs` 逐一出现对应会话，耗时约 28.6 秒（首次冷启动字体 / LibreOffice）。修复临时目录和中途取消后的重建导入，排除了先前 LibreOffice 在中文临时目录卡住的环境问题。

## 4. 物理窗口交互与单实例

除 DevTools 的脚本点击外，还使用真实桌面指针与 Win32 API 复核：

| 项 | 观测 |
|---|---|
| 初始窗体 | 位置 (500,221)，尺寸 1560×950（主屏 2560×1440，工作区 2560×1392） |
| 标题栏拖动 | 物理鼠标从标题栏空白处按下拖动；`GetWindowRect` 由 (500,221) → (596,269)，位移 (+96,+48) |
| 右边缘缩放 | 从右边缘向内拖 96px；尺寸 1560×950 → 1464×950 |
| 最大化 / 还原 | Win32 `GetWindowRect`：最大化占满工作区 (0,0)–(2560,1392)，还原回到 1560×950、位置 (500,221) |
| 最小化 / 还原 | 点击原生最小化按钮后 `IsIconic=True`；`ShowWindow(SW_RESTORE)` 后 `IsIconic=False` |
| 单实例与文件转发 | 启动第二个 `墨衡PDF.exe "<stage>/app/samples/sample.pdf"`：第二进程 5 秒内退出且 exit code 0，首个 WebView 状态 `active=sample.pdf`，文档数增加，未创建第二个引擎或窗口 |
| 独立进程关系 | 原生窗口进程 → 隐藏 `python.exe -m backend.server` 与 `msedgewebview2.exe`；日志 `ui loaded http://127.0.0.1:<port>`，没有默认浏览器打开动作 |

## 5. 设计走查

在 1540×940（浏览器预览）与 1558×948（真实 WebView2 原生窗口）以及最大化 2558×1390 下分别检查：

- 首页「案卷台」在空状态与 3 / 6 份会话状态下均完整显示，无横向溢出；6 份会话时两列案卷卡片与右侧四条工作流入口对齐。
- 阅读台 4 页样例：缩略图栏 220px、检查器 326px、纸面适应宽度；标题栏显示文档、页数、保存状态；操作条与状态栏完整。
- 页面、组装、转换、对比、书库、引擎六个工作区均有完整样式覆盖，无旧版深蓝大色块残留；对比与转换的双栏卡片、组装三栏纸色缩略图面板在 1540px 下正常。
- 命令面板 620px 宽、最大 74vh，17 条命令分为「文档 / 工作台 / 视图」三组；过滤「OCR」仅一条且可执行。
- 沉浸阅读只保留标题栏与纸张，截图无未处理滚动条；侧栏折叠可逆；提示消息在标题栏之下、默认工作区右缘。

## 6. 已知边界

- 本机 41 项单测与 13 项真实窗口回归覆盖当前已声明功能；未把商业级文本对象编辑、批注云同步、PKI 证书签名、印刷分色或 PDF→DWG 写出列为本版新增能力。
- 复杂 Office、CAD 的版式保真取决于本机 LibreOffice / LibreDWG；OCR 依赖 Windows 识别语言与扫描清晰度，输出需校对。
- WebView2 Runtime 使用系统共享组件（本机版本 159.0.4402.72）；未将其私有运行时复制进发行包。
- 代码签名证书为项目自签名证书并在本机受信任；跨机器首次运行可能需要在系统提示中选择信任或导入随包 `.cer`。
