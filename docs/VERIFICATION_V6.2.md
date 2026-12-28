# 墨衡 PDF 6.2.0 · 验证报告

验证时间：2026-12-28（Asia/Shanghai）

## 1. 单元/集成测试

命令：

```powershell
$env:MOHPDF_TOOLS_DIR = 'C:\Users\<user>\Desktop\绿色版_X64_v3.0.0\tools'
python -m unittest discover -s tests -q
```

结果：`Ran 126 tests ... OK`（6.1 的 122 项 + `tests/test_cad_tools_62.py` 4 项）。

V6.2 新增测试覆盖：

- 工具箱注册表：86 条命令、11 个分组；轴网/布柱、各类梯段/电梯/扶梯、屋顶、车位/树木/红线/退让/原点/灭火器/出口/防火分区等参数生成器批量执行；
- 几何修改：倒圆角、倒斜角、按交点修剪、延伸、偏移、矩形/环形阵列、连接线段、反向、线宽、虚实变换、消除重线、对齐、等间距、填充；
- 图层保存/关闭其它/全开/单色/颜色恢复/合并/恢复；CSV 表格、查找替换、统一字高、文字样式、尺寸样式；对象查询、按类型选择；房间面积 12 m²；9 类标注符号、半径、角度、外包尺寸；图块定义/列表/插入/改名/块内文字替换；
- HTTP `/api/cad/tools` 与 `/api/cad/docs/<id>/tool` 路由。

## 2. 真实原生窗口验收

在最终构建 `release-v6.2\墨衡PDF6.2.0\墨衡PDF.exe` 上启动隔离原生窗口（`MOHPDF_SYSTEM_LOCALE=zh-CN` 验证 `auto` 跟随中文），运行 `scripts/native62-e2e.mjs`。

结果：**4/4 通过**（`v5\.build\native62-e2e-report.json`）。

| 步骤 | 结果 |
|---|---|
| 6.2 启动；`GET /api/cad/tools` 返回 86 命令 / 11 分组；CAD 工作台 12 绘图工具；新建「工具箱演示 6.2」图纸 | 通过 |
| 打开「CAD / 建筑工具箱」：12 个分类按钮（含“全部工具”）、初始 15 个分类命令卡片；搜索并执行「绘制轴网」（18 句柄）与「轴网布柱 / 标准柱」（27 句柄），场景 45 实体 | 通过 |
| 搜索执行「双跑楼梯」「绘制矩形」「搜索房间/房间标注」（面积 0.6 m²）、「填充面积」（HATCH=1）、「车位布置」「成片布树」「直线梯段」「矩形屋顶」；最终 147 实体（LINE 79, CIRCLE 22, TEXT 32, LWPOLYLINE 13, HATCH 1） | 通过 |
| 关闭工具箱、适应窗口；矢量绘制正常显示轴网、柱、楼梯、树、车位、屋顶与填充 | 通过 |

原生截图：

- [CAD 建筑工具箱 · 搜索与轴网布柱参数](screenshots/v62-native-toolbox-axis.png)
- [CAD 建筑工具箱 · 屋顶参数与执行结果](screenshots/v62-native-toolbox.png)
- [工具箱生成后的完整二维图纸](screenshots/v62-native-architecture.png)

## 3. 构建产物

- 便携目录：`release-v6.2\墨衡PDF6.2.0\`
- ZIP：`release-v6.2\MohengPDF-6.2.0-Windows-x64.zip`
- 哈希：`release-v6.2\MohengPDF-6.2.0-Windows-x64.sha256.txt`
- 构建报告：`release-v6.2\BUILD_REPORT.json`

最终哈希以构建报告和 `.sha256.txt` 为准。
