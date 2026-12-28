# 墨衡 PDF 6.1.0 · 验证报告

验证时间：2026-12-28（Asia/Shanghai）

## 1. 单元/集成测试

在 `v5` 目录执行：

```powershell
$env:MOHPDF_TOOLS_DIR = 'C:\Users\<user>\Desktop\绿色版_X64_v3.0.0\tools'
python -m unittest discover -s tests -q
```

结果：`Ran 122 tests ... OK`（6.0 的 116 项 + `tests/test_cad_61.py` 6 项）。

V6.1 新增覆盖：

- 系统语言解析：`auto + en-US → en-US`、`zh-Hant-TW → zh-TW`、`ja-JP → ja-JP`、不支持语言 → `en-US`；默认 `settings.language=auto`；GET/POST `/api/settings` 返回 `system_locale / resolved_language`；显式选择覆盖、恢复 auto 正常；
- CadStore：新建预置图层、直线/圆/矩形/文字/圆弧绘制、属性更新、移动/复制/旋转/缩放/镜像、删除、撤销/重做、图层新建/重命名/隐藏/删除迁移；
- 建筑绘图助手：墙、门、窗、柱、线性标注、文字；DXF 导出并由 ezdxf 回读数量一致；ezdxf→PyMuPDF 出图一页且存在矢量绘制内容；
- 真实 `sample.dwg`（中文图层名）导入、编辑、导出 DWG、回读、再编辑、DWG 出图；
- CAD 批量出图：两份有效 DXF + 一份缺失文件 → 2 成功 1 失败；合并 PDF 页数≥2；作业报告与历史；自定义显示名称；空输入报错；
- HTTP 路由：`/api/cad/catalog`、`/api/cad/open`、新增/修改/变换/撤销/删除、场景读取。

## 2. 真实原生窗口验收

在最终构建 `release-v6.1\墨衡PDF6.1.0\墨衡PDF.exe` 上，以 `MOHPDF_SYSTEM_LOCALE=en-US`、全新隔离数据目录启动原生窗口，使用 WebView2 调试协议（CDP `Input.dispatchMouseEvent` 真实鼠标事件）执行 `scripts/native61-e2e.mjs`。

结果：**7/7 通过**（`v5\.build\native61-final-report.json`）。

| 步骤 | 结果 |
|---|---|
| 6.1 启动；自动语言偏好 `auto`；系统语言 `en-US` → 实际界面 English；语言选项含 auto + 4 种；CAD 能力就绪 | 通过 |
| 打开「文件中心 → 偏好设置 → 语言与关于」：选择 日本語 保存并持久化；改回「跟随系统」→ `auto → en-US` | 通过 |
| 左侧导航进入 CAD；打开 `sample.dwg`：19 实体、7 图层；`A-墙 / A-文字` 等 `\U+XXXX` 转义已还原；12 个绘图工具 | 通过 |
| 新建图纸并用真实鼠标在 Canvas 绘制：墙、门、窗、柱、文字、线性标注；结果 3 个 LWPOLYLINE、6 个 LINE、1 ARC、1 TEXT、1 DIMENSION | 通过 |
| 选中文字：改为 `EDITED CAD 6.1`；移动 (+70,+25)；撤销回到 (0,140)；重做回到 (70,165)；新建 `E2E-LAYER`、切换显隐、在该层画线 | 通过 |
| DXF / DWG / PDF 三种导出成功；导出 DWG 回读 13 个实体并能继续编辑 | 通过 |
| CAD 批量出图弹窗：添加当前图纸、A4、模型空间、合并总集；1/1 成功、1 页；合并 PDF 存在且出现「打开合并 PDF 供打印」按钮 | 通过 |

最终运行数据：

- 导出 DXF 73,387 字节；DWG 13,321 字节；PDF 9,717 字节；
- 批量出图作业：`cadplot-20261228-122515-44f495`；`succeeded=1, failed=0, pages=[1]`。

原生截图：

- [CAD 图纸台 · 打开 DWG（中文图层已还原）](screenshots/v61-native-cad-studio.png)
- [CAD 图纸台 · 鼠标绘制墙/门/窗/柱/文字/标注](screenshots/v61-native-cad-drawn.png)
- [CAD 图纸台 · 属性修改、变换、撤销/重做、新图层](screenshots/v61-native-cad-edited.png)
- [CAD 批量出图 / 合并打印总集](screenshots/v61-native-cad-batch.png)
- [偏好设置 · 跟随系统 auto / 语言选择](screenshots/v61-native-language.png)

## 3. 构建产物

- 便携目录：`release-v6.1\墨衡PDF6.1.0\`
- ZIP：`release-v6.1\MohengPDF-6.1.0-Windows-x64.zip`
- 哈希文件：`release-v6.1\MohengPDF-6.1.0-Windows-x64.sha256.txt`
- 构建报告：`release-v6.1\BUILD_REPORT.json`

最终哈希以 `BUILD_REPORT.json` 与 `.sha256.txt` 为准；每次重建都会重新计算。
