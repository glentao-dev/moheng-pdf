# 墨衡 PDF 6.0.0 · 验证报告

验证时间：2026-12-28（Asia/Shanghai）

## 1. 单元/集成测试

命令（`v5` 目录）：

```powershell
$env:MOHPDF_TOOLS_DIR = 'C:\Users\<user>\Desktop\绿色版_X64_v3.0.0\tools'
python -m unittest discover -s tests -q
```

结果：`Ran 116 tests ... OK`（原 109 项 + `tests/test_v6.py` 7 项）。

V6 新增覆盖：

- 统一工具发现 schema；`layout.py` 不含硬编码 Desktop 路径；
- 六档压缩方案注册；Ghostscript 有损压缩 `high` 体积变小、页数与文字通过校验；
- 目标百分比 60% 达成，输出不超过目标字节；
- `lossless` 方案仍走原有双 DPI 校验引擎；
- PDF/A-2b 输出含 `/OutputIntents`，可由 PyMuPDF/pikepdf 重新打开；
- Tesseract OCR（eng）识别 `MOHENG PDF 2026`，输出保留原图且文字可提取；
- 批处理：有效文件成功、缺失文件失败但不阻断队列；作业报告落盘；HTTP 路由可用。

## 2. 真实原生窗口验收

在最终构建 `release-v6.0\墨衡PDF6.0.0\墨衡PDF.exe` 上以 WebView2 调试端口启动原生窗口，执行 `scripts/native60-e2e.mjs`。

结果：**5/5 通过**（`v5\.build\native60-final-report.json`）。

| 步骤 | 结果 |
|---|---|
| 6.0 启动、打开 `sample.pdf`、健康接口四语言/批处理/随包工具可用 | 通过 |
| English 切换：导航/菜单/按钮；主页与阅读台审计 | 通过：主页 226/226（100%），阅读台 179/179（100%） |
| 日本語 / 繁體中文 切换并恢复简体 | 通过：日文主页 211/226（93.4%）；繁体主页 226/226（100%） |
| 批量处理中心：4 个动作、6 个方案；添加当前文档；真实执行 PDF 1.4 归档并输出文件 | 通过，作业 `batch-20261228-120316-2df448`，1/1 成功，输出文件存在 |
| 引擎面板六档压缩卡片、目标体积输入、Ghostscript 10.08.0 状态 | 通过 |

审计口径：仅统计当前渲染的可见 UI 文本节点，排除 PDF 文字层、电子书正文、用户输入以及 `墨/墨衡/译` 品牌字符。日文剩余未覆盖项多为局部状态措辞（见报告 `steps[2].result` 与审计输出），不影响四语言切换与核心工作流。

原生截图：

- [批量处理中心 · 压缩方案](screenshots/v60-native-batch.png)
- [批量处理中心 · 真实 PDF 1.4 作业结果](screenshots/v60-native-batch-result.png)
- [六档压缩与目标体积](screenshots/v60-native-compression.png)
- [English · 套件主页](screenshots/v60-native-i18n-en.png)
- [English · 阅读台](screenshots/v60-native-i18n-en-read.png)
- [日本語 · 套件主页](screenshots/v60-native-i18n-ja.png)
- [繁體中文 · 套件主页](screenshots/v60-native-i18n-tw.png)

## 3. 构建产物

- 便携目录：`release-v6.0\墨衡PDF6.0.0\`
- ZIP：`release-v6.0\MohengPDF-6.0.0-Windows-x64.zip`
- 哈希文件：`release-v6.0\MohengPDF-6.0.0-Windows-x64.sha256.txt`
- 构建报告：`release-v6.0\BUILD_REPORT.json`

最终产物哈希以 `BUILD_REPORT.json` 与 `.sha256.txt` 为准；每次重建都会重新生成。
