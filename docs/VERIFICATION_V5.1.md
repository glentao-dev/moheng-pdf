# 墨衡 PDF 5.1 · 验收记录

验收日期：2026-12-27（Asia/Shanghai）。最终构建哈希、签名、文件数、体积以 `release-v5.1/BUILD_REPORT.json` 与 `release-v5.1/FINAL_VERIFICATION.json` 为准。

## 1. 单元测试（54 项全部通过）

命令（在 `v5` 目录使用随包同版本 Python 3.15 运行）：

```powershell
& '<runtime>\python.exe' -m unittest discover -s tests -v
```

结果：**Ran 54 tests … OK**（约 15 秒）。日志：`v5/.build/unit-tests-v51.log`。

- 原 41 项：文档事务 / 撤销 / 版本分支、CLI、对比标注、无损压缩逐页验真、电子书、资源调度、翻译四类适配、PWA 资源、可写目录回退等。
- 新增 13 项 `tests/test_editorial_ai.py`：
  - MOBI：PalmDOC 14 字节头按 16 字节解包的真实缺陷回归（合成 MOBI 切成多章）；导入路径记录真实 `source_path`；损坏 MOBI 清晰拒绝；
  - 编辑规则：253 条全部载入且可执行（`rule_runtime`: `catalog=253, regex=246, function=7, fallback=0, document_level=5`）；10 类 / 9 项标准；T001、M001、U04、P10、W01、W12 等命中；合法中文省略号「……」不再误报 P03；安全修订替换「按装→安装、图象→图像、20kg→20 kg、其它→其他」并降低问题数；D01 标题层级跳跃与 D05 重复段落；Markdown 报告含规则依据；
  - 模型：`base_url` 归一化；远程设置 Key 掩码、不回显、留空保留 Key；Mock OpenAI 兼容 `/models` 与 `/chat/completions` 带 Bearer 鉴权调用；本机模型首次带 `reasoning_effort=none` 被拒后自动摘掉字段重试；无远程 Key 时在联网前给出明确提示。

## 2. 真实 MOBI 文件解析（本机电子书库）

只读测试，未修改或移动原书：

| 文件 | 格式 / 大小 | 结果 |
|---|---|---|
| `三体 全三集.mobi` | MOBI / 3.9 MB | OK：75 章，约 0.2 秒导入；原生窗口拖入后直接进入阅读，正文正常排版 |
| `Oreilly.mobi` | MOBI / 5.4 MB | OK：53 章，0.37 秒 |
| `云海玉弓缘（上下）.mobi` | MOBI / 1.37 MB | OK：按 pagebreak 提取单篇长章，0.16 秒 |
| `[鲁迅经典全集].鲁迅.文字版.mobi` | MOBI / 6.6 MB | OK：9 章，0.53 秒 |
| `04轻断食.azw3`、`05微反应心理学全集.azw3` | KF8 HUFF/CDIC | 明确提示该变体需先转 EPUB / TXT（非本版目标格式） |

5.1 对《三体 全三集》电子书全文做审校：75 章、约 78 万字符，约 1.8 秒返回 2694 条问题（差错 292 / 疑误 717 / 提示 1685），说明规则引擎处理真实长篇文本可用。

## 3. 真实原生窗口端到端（16 / 16 PASS）

环境：从最终 `MohengPDF-5.1.0-Windows-x64.zip` 全新解压的目录启动 `墨衡PDF.exe`，使用隔离数据目录与 `MOHPDF_INSTANCE_SUFFIX=-final51`、`MOHPDF_WEBVIEW_DEBUG_PORT=9336`。  
脚本：`v5/scripts/native51-e2e.mjs`，报告：`v5/.build/native51-e2e-report.json`。

| # | 步骤 | 实测 |
|---|---|---|
| 1 | `native_v51_shell_ready` | 原生 WebView2，版本 5.1.0，8 个竖向工作模式，`MohEditorial` / `MohIngest` 就绪 |
| 2 | `drop_real_pdf_on_bookshelf_routes_to_reader` | 通过 CDP 真实文件拖放把 `sample.pdf` 投到书库页面：0.8 秒内切到阅读台，4 页、7 个文本 span，唯一 active 视图 `view-read`（修复了双视图叠加） |
| 3 | `drop_real_mobi_from_reader_opens_ebook_directly` | 在阅读台拖入真实 `三体 全三集.mobi`：0.64 秒内切到书库阅读器，75 章、正文已加载；标题栏同步显示「三体三部曲 · 第 1 / 75 章 · MOBI」 |
| 4 | `session_remembers_last_ebook_address_and_chapter` | `desktop:last-session` 自动保存：`kind=ebook, ebookId, chapter=0, title=三体三部曲` |
| 5 | `reload_restores_ebook_reader_from_remembered_address` | 刷新 / 重新载入后自动回到《三体三部曲》阅读器与章节，标题栏同步 |
| 6 | `home_and_address_book_show_remembered_locations` | 回到首页（1 张真实会话卡片）；打开地址簿，2 行记录：MOBI 以「本地书库副本」列出真实本地路径，PDF 以「本地工作副本」列出持久化地址，均可打开 / 定位 |
| 7 | `reopen_pdf_navigation_fit_and_copy` | 重新打开 PDF；下一页输入为 2、图片请求第 2 页；返回第 1 页；适应宽度 `clientWidth=915, scrollWidth=915`，无横向溢出；复制第 1 页返回 226 字符成功提示 |
| 8 | `pages_overlay_text_edit_save_version_undo` | 页面精修叠加「墨衡五版一测试」24pt：dirty=true、`last_action=在页面上叠加文字`、canUndo=true；保存为 v2（版本数 2、dirty=false）；撤销后 canUndo=false、历史版本仍在 |
| 9 | `convert_text_export_to_disk` | TXT 导出 1552 字节，首行「墨衡 PDF · 合成测试样张 1/4」 |
| 10 | `merge_two_pages_via_ui` | 从 `sample.pdf` 取前两页生成「五版回归合并」：2 页、独立 v1 会话 |
| 11 | `compare_versions_via_ui` | 旧版 4 页 vs 新版 2 页：检测到 2 处删除、生成标注旧版会话 |
| 12 | `editorial_review_current_pdf_and_pasted_text` | 当前 PDF 审校：51 条问题，253 条规则全部可执行（246 正则 + 7 函数 + 5 文档体例）；粘贴文本审校：8 条问题（差错 3 / 疑误 3 / 提示 2），命中 T001/W12/M001/U04/P10/W01/P09/C05，未误报合法省略号；安全修订应用 5 处，修订后从 8 条降到 3 条，得到「安装 / 图像 / 20 kg」；保存 Markdown 报告到导出目录；规则目录弹窗准确显示 253 条 |
| 13 | `ai_local_model_real_call` | 本机扫描到 `http://127.0.0.1:8090/v1`（qwen4-35b-a3b-compact、inkling-2-mini-sq-10）；冷启动 35B 模型约 54 秒后返回 469 字标题建议；`provider=local`，无错误、无 Key |
| 14 | `ai_remote_openai_compatible_api_via_ui` | 切换远程 API：DeepSeek 预设自动填入 `https://api.deepseek.com/v1` 与 `deepseek-chat`；改为自定义本地 Mock OpenAI 兼容端点后，保存（has_key=true）、测试连接成功、调用返回「远程模型回复：OpenAI 兼容 API 连接成功。」；请求仅 1 次 `/chat/completions`，Bearer Key 正确；页面文本不含 Key，GET `/api/ai/status` 不返回 Key |
| 15 | `native_maximize_restore_message` | 最大化 WebView 2558×1390、`is-maximized=true`；还原 1558×948、布尔值同步 false |
| 16 | `reload_restores_last_pdf_page` | 重新打开 sample.pdf 到第 2 页，保存 `{kind:doc,page:1}`；刷新后自动回到 sample.pdf 第 2 页、标题栏一致；最终回首页并保存「地址簿」入口首页截图 |

关键实拍截图：`v5/.shots/v51-native-home-final.png`、`v51-native-editorial.png`、`v51-native-ai-local.png`、`v51-native-ai-remote.png`、`v51-native-address-book.png`、`v51-native-mobi-drop.png`、`v51-native-pdf-drop.png`；文档附图在 `docs/screenshots/07~12-v51-*.png`。

## 4. 浏览器预览联调（同一套 UI 资源）

- 1540×940 Chromium 预览：首页 / 编辑审校 / AI 智编全部样式走查；从书库拖入合成 PDF 文件自动进入阅读；在阅读台拖入从本机真实 MOBI 字节构造的 File 对象，自动进入书房阅读器（75 章、正文 736 字首章）。
- 规则引擎单测之外，真实原生 WebView2 的 16 项回归已覆盖拖放、会话恢复、规则审校、AI 本地与远程调用。

## 5. 已知边界

- 规则引擎和格式检查属确定性字面 / 体例工具，不替代编辑人员的事实、知识性、逻辑性终审；安全修订稿不会自动写回 PDF 版面。
- 浏览器拖放出于隐私不向网页暴露原始绝对路径：原生窗口拖入的文档在地址簿中登记为**本地工作副本 / 本地书库副本**地址（可完整恢复与定位）；命令行或路径导入时有真实原始路径。
- HUFF/CDIC 压缩的 AZW3 变体、DRM 电子书不支持直接解码，会给出明确中文提示；PDF→DWG、商业级文本对象编辑等原 4.0 边界保持不变。
- 本机 35B 模型首次冷启动约 54 秒，热态约 4 秒；远程 API 的真实第三方服务需要用户自行配置有效 Key（UI 回归用 Mock 兼容服务验证协议与密钥隔离）。
- WebView2 Runtime 为系统共享组件，签名证书为项目自签名，每台目标机器的运行时 / 证书信任按环境准备。
