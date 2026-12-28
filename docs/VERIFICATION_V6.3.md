# 墨衡 PDF 6.3.0 · 验证报告

验证时间：2026-12-28（Asia/Shanghai）

## 1. 单元/集成测试

```powershell
$env:MOHPDF_TOOLS_DIR = 'C:\Users\<user>\Desktop\绿色版_X64_v3.0.0\tools'
python -m unittest discover -s tests -q
```

结果：`Ran 132 tests ... OK`（6.2 的 126 项 + `tests/test_cad63.py` 6 项）。

V6.3 新增覆盖：

- 2D→3D：墙体/柱/门/窗/楼板/屋顶网格生成，墙高与屋顶参数生效，OBJ/STL/glTF 三格式导出可解析（glTF 带内嵌缓冲）；
- 照片：合成线稿图 → 期望线段数，`A-FOOTPRINT` 生成，建立 CAD 会话并从基底生成 massing/roof 模型；
- 视频：OpenCV 生成 16 帧 MP4 → 均匀抽取关键帧、保存 PNG、按帧生成 `AI-VID-*` 图层与 `A-FOOTPRINT`，建立 CAD 会话；
- 手机测量：4 点 + 已知距离/像素 → 比例 10 mm/px、周长 14 m、面积 12 m²、闭合轮廓可生成 3D 体量；
- 建筑 CLI：`jz dxf` 识图结果（样本 5 实体、总长 801.758、面积 17217.876），修改版 DXF 比对新增实体与 +1000 线长、Markdown 报告；
- HTTP：`/api/cad/docs/<id>/model3d`、`/model3d/export`、`/api/cad/vision/mobile`、`/api/cad/cli/status`。

## 2. 真实原生窗口验收

在最终构建 `release-v6.3\墨衡PDF6.3.0\墨衡PDF.exe` 上以隔离数据启动原生窗口（系统语言 `zh-CN`），执行 `scripts/native63-e2e.mjs`。

结果：**5/5 通过**（`v5\.build\native63-e2e-report.json`）。

| 步骤 | 结果 |
|---|---|
| 6.3 启动；新建「6.3 三维体量演示」图纸并写入 4 段墙、柱、楼板、基底、屋顶共 8 个建筑实体 | 通过 |
| 点击「3D 预览」：7 个网格、76 三角面，包围盒 6500×4500×4500；点击导出 glTF 2.0，生成 5,469 字节 `.gltf` 文件 | 通过 |
| 通过真实文件输入 `#cadPhotoInput` 上传测试照片 → `photo-test-照片描图` 图纸 25 实体（24 条 AI-IMAGE-TRACE 线段 + A-FOOTPRINT）；`#cadVideoInput` 上传测试 MP4 → `video-test-视频描图` 图纸 70 实体、7 个 AI-VID 图层 + A-FOOTPRINT | 通过 |
| 「现场测量」弹窗中用真实鼠标点击 4 个角点，录入已知距离 6000 mm、墙高 3000 mm；点击「生成并查看 3D」→ 新会话 `现场测量-*`，3D 体量 massing=1、28 三角面，显示并截图 | 通过 |
| 「建筑 CLI」：`sample.dwg` 识图 19 实体 / 5 图层 / 总长 71.60 m / 闭合面积 28.48 m²；选择另一 CAD 会话比对 → 新增 9、删除 19、线长变化 -51.78 m，BOQ 与实体差异报告落盘并截图 | 通过 |

原生截图：

- [3D 建筑体量预览与 glTF 导出](screenshots/v63-native-3d-viewer.png)
- [照片描图结果](screenshots/v63-native-photo-trace.png)
- [视频关键帧描图结果](screenshots/v63-native-video-trace.png)
- [现场点击测量弹窗](screenshots/v63-native-field-measure.png)
- [测量生成的三维体量](screenshots/v63-native-measure-3d.png)
- [建筑 CLI 识图与清单](screenshots/v63-native-cli-takeoff.png)
- [建筑 CLI 版本比对报告](screenshots/v63-native-cli-compare.png)

## 3. 构建产物

- 便携目录：`release-v6.3\墨衡PDF6.3.0\`
- ZIP：`release-v6.3\MohengPDF-6.3.0-Windows-x64.zip`
- 哈希：`release-v6.3\MohengPDF-6.3.0-Windows-x64.sha256.txt`
- 构建报告：`release-v6.3\BUILD_REPORT.json`

最终哈希以构建报告与 `.sha256.txt` 为准。
