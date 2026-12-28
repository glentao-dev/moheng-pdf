# 墨衡 PDF 5.3 · 验收记录

验收日期：2026-12-27（Asia/Shanghai）。最终哈希、签名、文件数与体积以 `release-v5.3/FINAL_VERIFICATION.json`、`BUILD_REPORT.json` 为准。

## 1. 单元测试（62 / 62 通过）

`python -m unittest discover -s tests -v`：**Ran 62 tests … OK**（约 15 秒），日志 `v5/.build/unit-tests-v53.log`。
- 原 54 项全部保持通过（文档事务、版本、压缩、翻译、电子书、编辑审校、模型等）。
- 新增 `tests/test_richcopy_formats.py` 8 项通过：
  - 合成带边框表格 PDF：`rich_document` 识别 1 个表格，HTML 含 `<th>`/`<td>` 与正确中文，TSV 含 `姓名\t部门\t金额`、`李四\t技术部\t9800`；表格单元格未作为散文重复；
  - 框选表格区域 `kind=table` + HTML + PNG；非表格区域 `kind=image`、PNG 头正确、尺寸 > 50；
  - 页码范围解析 `all / 2 / 4-5` 与非法输入拒绝；
  - 空白 PDF 页 `image_only=True`、无表格；
  - PDF 改字：删除「旧文字」并写入「新文字：已经修改完成」，保留其它行，`versions` 仍为 1、`dirty=true`、`last_action=修改页面文字`，磁盘原 PDF 字节不变；undo 后旧文字恢复、新文字消失；
  - 空文本替换只删除选中文字，其它文字保留；
  - 加密 EPUB 容器返回明确 DRM 中文错误；
  - ALLOWED_IMPORT / BOOK_EXTENSIONS 覆盖 `.gif/.wps/.markdown` 与电子书格式；真实 `04轻断食.azw3` 解析 ≥10 章通过（本机存在真实样例时执行）。

## 2. 真实其它格式抽检

| 格式 | 样本 | 结果 |
|---|---|---|
| EPUB | 《梦的解析》56 章 / 《金融炼金术》26 章 / 《简笔画 5000 例》333 章 | OK，0.05–1.2s，均有封面/HTML 内容 |
| EPUB（掌阅加密） | 《本书书名无法描述本书内容[精品]》 | 期望失败：`container.xml` 被加密，返回明确 DRM 提示，不再抛 XMLSyntaxError |
| MOBI | 《三体 全三集》75 章 | OK，0.22s，HTML 约 980 KB |
| AZW3（HUFF/CDIC） | 《04轻断食》45 章 / 《05微反应心理学全集》22 章 | OK，分别约 0.05s / 0.09s |
| TXT | 《盘龙》780 章 / 《江山美人志》3118 章 / 《星辰变》561 章 / 《小确幸》73 章 | OK，0.03–0.25s |
| PDF | sample.pdf 4 页（第 2 页有表格） | 整页富文本提取第 1/3/4 页无表格 1–2ms；第 2 页 1 个 4×4 表格 11ms |

## 3. 真实原生窗口回归（6 / 6 PASS）

脚本 `v5/scripts/native53-e2e.mjs`，最终 ZIP 解压目录启动，隔离数据目录，`MOHPDF_INSTANCE_SUFFIX=-rich53`。报告：`v5/.build/native53-e2e-release.json`。

| # | 步骤 | 实测 |
|---|---|---|
| 1 | `open_pdf_and_rich_copy_table_page` | sample.pdf 第 2 页点「复制本页」→ Toast「已复制第 2 页（含 1 个表格）（HTML 表格 + TSV 文本…）」；剪贴板桥 pending=0 |
| 2 | `framed_image_region_copy_to_clipboard` | 第 1 页拖框 0.34–0.66 × 0.73–0.92 → Toast「已复制框选区域（第 1 页 · 582×489）（PNG 高清图…）」；系统剪贴板格式 `PNG,System.Drawing.Bitmap,Bitmap` |
| 3 | `edit_existing_pdf_text_and_undo` | 点击第 1 页正文行 → 弹窗原文字正确、字号 10.5、表单 `checkValidity=true`；替换为「客户名称：星海科技有限公司」→ modal 关闭、`dirty=true`、`last_action=修改页面文字`、4 页、文字层包含新文字且不再包含旧文字；点击撤销 → `dirty=false`、`last_action=撤销上一步`、旧文字恢复、新文字消失 |
| 4 | `azw3_huff_cdic_drag_opens_directly` | 用 CDP 外部文件拖放真实 `04轻断食.azw3` → 0.5s 进入书库阅读器：书名「轻断食:正在横扫全球的瘦身革命」、45 章、格式 `Kindle AZW3 / KF8`、首章已加载 459 字符 |
| 5 | `protected_epub_reports_clear_drm_message` | 真实掌阅加密 EPUB：接口返回 `ok=false`，错误信息含「EPUB…加密…掌阅 / Adobe DRM…仅支持无 DRM」 |
| 6 | `leave_table_region_chinese_html_on_clipboard` | 第 2 页框选表格区域 → Toast「已复制框选表格（第 2 页 · 1 个表格）（HTML 表格 + TSV 文本…）」；`pending=0`；用 Win32 `GetClipboardData(CF_HTML)` 原始字节读回 1671 字节 UTF-8：`Version:1.0` 标准 CF_HTML，含 `<table>`、表格单元格（编号、品名、数量、金额、合成样品甲、A-001 等，中文无乱码）；UnicodeText 实测包含 `\t` 制表符与完整 TSV 行 |

截图：`v5/.shots/v53-native-edited.png`、`v53-edited-page.png`、`v53-edit-text-modal.png`、`v53-reader-ribbon.png`。

## 4. 性能与稳定性措施

- 对无表格线页面先做便宜边缘检查，再决定是否 `page.find_tables()`（源自 PyMuPDF PR #5085 思路）；文字页提取 1–2ms、真实表格页 11ms。
- `App.rich_cache` 12 MB LRU 按 `(doc_id, page spec, updated_at, undo count, saved_sha prefix)` 缓存，修改/撤销自动失效。
- 改字先用 `redact` 真正删除旧文本墨迹，再写入新文本；含文本框自动扩展与字号递减，避免旧文字残留或直接失败。
- HUFF/CDIC 解码限制单条记录展开 ≤1 MB、递归层级 ≤32、短语和码表偏移逐项校验；损坏文件给出明确 `EbookError`。
- 剪贴板桥带唯一消息 ID、4.5s 超时和 `clipboard-result` 确认，失败时回退浏览器 Clipboard API / `copy` 事件；C# HTML 使用标准 CF_HTML v1.0 UTF-8 字节偏移，并以 UTF-8 原始 `MemoryStream` 写入剪贴板，避免 WinForms 将中文表格单元格按 ANSI 转码造成乱码；TSV 文本保留真实制表符。

## 5. 已知边界

- 直接改字基于文本行的矩形区域重绘删除 + 重新写入；在复杂底纹、渐变或图片上的文字，底色采用区域主色近似，可能可见轻微色差；表格单元格会按行作为文字片段处理，不重建整个表格对象。重要文档建议编辑后预览、保存版本并复核。
- 无边框/空格分隔表格不触发线条型 `find_tables()`；这类页面整页复制按正常段落文字处理，框选复制输出 PNG 以保留视觉版式。
- 加密 EPUB、带 DRM 的 MOBI/AZW3 不执行解密；仅支持无 DRM 书籍的 HUFF/CDIC 解码。
- 复制保真效果在目标软件（Microsoft Word / Excel / WPS / 微信）中最终呈现受目标软件对 HTML `<table>` / TSV / PNG 剪贴板格式的支持影响；本机已验证 Windows 剪贴板包含正确 HTML/UTF-8/TSV/PNG，建议粘贴后检查目标版式。
- 第三方参考与许可：PyMuPDF 表格 API、PyMuPDF PR #5085、bookport（MIT，HuffCdic 解码改编，许可全文在 `THIRD_PARTY_NOTICES.md`）、crosspoint-reader PR #4686 容错思路、iscc/mobi 行为对照；详见 `docs/V5.3_FEATURES.md`。
