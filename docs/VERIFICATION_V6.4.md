# 墨衡 PDF 6.4.0 · 验证报告

验证时间：2026-12-28（Asia/Shanghai）

## 1. 单元/集成测试

```powershell
$env:MOHPDF_TOOLS_DIR = 'C:\Users\<user>\Desktop\绿色版_X64_v3.0.0\tools'
python -m unittest discover -s tests -q
```

结果：`Ran 137 tests ... OK`（6.3 的 132 项 + `tests/test_cad_boq_64.py` 5 项）。

V6.4 新增覆盖：

- Excel 清单导出：5 个工作表名称、表头、字体 `Microsoft YaHei` 11/10.5、加粗、居中、无 shrink-to-fit、列宽、冻结 A3、导入说明文本、重新读取回环一致；
- Excel 导入比对：修改墙体工程量和单价后，差异 +1.5、金额差 150 元、状态「图纸量多于清单」；追加不存在图层 → 未匹配；门清单单位误填 m → 单位不一致；CSV、JSON 导入一致项；
- 对比 Excel 导出：工作表结构、表头、字体、状态单元格文本；
- Word 设计说明：标题/章节/提示文本；表格行数=清单项+1；显式宋体表头、固定布局、`cantSplit`、整数字号 9pt；页边距与 Normal 样式；
- 只读工具性能：`q_query/q_select/arch_arch_count/blk_list/layer_save` 不递增 revision/undo_depth，layer_save 元数据已保存；随后 `layer_mono` 正常 +1；
- HTTP：`boq/export`、`boq/compare`、`design-notes`、`GET boq` 路由。

## 2. 真实原生窗口验收

在最终构建 `release-v6.4\墨衡PDF6.4.0\墨衡PDF.exe` 上以隔离数据启动（zh-CN），执行 `scripts/native64-e2e.mjs`。

结果：**4/4 通过**（`v5\.build\native64-e2e-report.json`）。

| 步骤 | 结果 |
|---|---|
| 6.4 启动；新建 9 实体建筑施工图；连续执行 q_query / q_select 后 revision 9→9、undo_depth 8→8 | 通过 |
| 点开「清单与设计说明」→ 一键出工程量清单：5 项（墙体 3.84 m²、门 1 樘、柱 1 根、楼板 15 m²、屋面 24 m²），Excel 10,629 字节落盘并截图 | 通过 |
| Python 修改导出 Excel 的墙体量 −1.5、单价 100，并追加不存在图层行；UI 上传（真实文件选择）后比对：墙体差异 +1.5 / 金额 +150、状态「图纸量多于清单 1、一致 4、未匹配 1」，对比 Excel 落盘并截图 | 通过 |
| 点击一键导出设计说明及表格：Word（38,030 字节）与配套 Excel 落盘并截图 | 通过 |

文档渲染复核：

- 将生成的 Word 与 Excel 经 LibreOffice 转 PDF，再以 PyMuPDF 渲染为图片检查；
- Word 为 A4 单页，工程概况、6 列表格、设计说明与签署栏均完整，宋体表头/正文清晰、列宽均匀、无跨页拆行；
- Excel 主表字体清晰、列宽固定、无缩小字体填充；计量方式列已加宽到 21，避免 `block_or_closed` 单词折行。

截图：

- [一键出工程量清单界面](screenshots/v64-native-boq-export.png)
- [Excel 导入与图纸差异对比界面](screenshots/v64-native-boq-compare.png)
- [一键设计说明及表格结果](screenshots/v64-native-design-notes.png)
- [Word 设计说明及表格渲染预览](screenshots/v64-design-notes-word-preview.png)
- [Excel 工程量清单渲染预览](screenshots/v64-boq-excel-preview.png)

## 3. 构建产物

- 便携目录：`release-v6.4\墨衡PDF6.4.0\`
- ZIP：`release-v6.4\MohengPDF-6.4.0-Windows-x64.zip`
- 哈希：`release-v6.4\MohengPDF-6.4.0-Windows-x64.sha256.txt`
- 构建报告：`release-v6.4\BUILD_REPORT.json`
