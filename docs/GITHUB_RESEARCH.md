# GitHub 开源方案研究与采用边界（墨衡 PDF 6.1）

检索日期：2026-12-28。下列信息来自 GitHub 公开仓库元数据、发布资产清单与公开文档；未把任何第三方仓库源码整段复制到墨衡工程。

| 项目 | 许可证 / 公开数据 | 学习到的模式 | 墨衡采用方式 |
|---|---|---|---|
| [mozman/ezdxf](https://github.com/mozman/ezdxf) | MIT；约 1.6k stars | DXF 文档/实体/图层/块/标注对象模型；`drawing` add-on 通过 `PyMuPdfBackend` 输出矢量 PDF；`bbox` 与 `recover` 容错 | 直接使用已安装在便携 Python 中的 ezdxf 1.4.5；`cad.py` 的所有读写/变换/审计、`cad_plot.py` 的渲染都建立在它之上 |
| [LibreDWG/libredwg](https://github.com/LibreDWG/libredwg) | GPL-3.0+；约 1.7k stars；官方 `0.15.9629` Windows x64 资产含 `dwg2dxf.exe`、`dxf2dwg.exe`、`dwgwrite.exe` | DWG ↔ DXF 的命令行转换；读取与写出分离；写 R2018 时可能给出 warn 并修正句柄 | 随包提供读取器（0.14 系 `dwg2dxf`）与写出器（0.15.9629 `dxf2dwg` / `dwgwrite` 回退）；`cad.py` 用子进程调用并检查输出文件；许可与源码地址写入 `THIRD_PARTY_NOTICES.md` |
| [qcad/qcad](https://github.com/qcad/qcad) | 开源二维 CAD；DWG 支持通过专有插件，本项目未采用其 DWG 插件 | `dwg2pdf` 命令行按纸张/方向/比例导出；批处理 `batch-export.js` 在一个启动中转换文件夹；图层/块/标注的编辑组织 | 学习其命令行批处理与多页出图流程，写入 `cad_plot.py` 的逐文件隔离 + 合并总集 + 作业报告；不引入 QCAD 专有 DWG 插件 |
| [LibreCAD/LibreCAD](https://github.com/LibreCAD/LibreCAD) | 开源二维 CAD；约 6.7k stars | 图层、块、打印、DXF/DWG/PDF/SVG 输出能力分类；跨平台桌面交互组织 | 作为 CAD 模块功能清单对照（图层、标注、打印范围、块/标注只作整体变换）；不复制其 Qt 代码 |
| [vagran/dxf-viewer](https://github.com/vagran/dxf-viewer) | MPL-2.0；约 600 stars | 浏览器端解析 DXF 实体、按图层颜色绘制、视图平移缩放 | 参考其「后端场景 JSON + 本地 Canvas 渲染」分层；`ui/cad.js` 自行实现命中测试、栅格、捕捉十字与编辑交互 |
| [skymakerolof/dxf](https://github.com/skymakerolof/dxf) | MIT；约 400 stars | JavaScript DXF 解析器的实体数据结构与图层显隐模型 | 作为前端简化图元模型（line/polyline/circle/arc/text）的设计参考；实际数据由 ezdxf 后端输出 |

## 采用的开源运行时与许可

- **ezdxf 1.4.5**：MIT，随便携 Python 运行时提供；用于 DXF 编辑、图层/实体操作、标注生成、PDF 出图。
- **LibreDWG**：GPL-3.0+；`app/vendor/libredwg` 负责 DWG→DXF，`app/vendor/libredwg-write` 负责 DXF→DWG。完整许可原文见 `licenses/LibreDWG-GPL-3.0.txt`；对应源码：<https://github.com/LibreDWG/libredwg>。
- **PyMuPDF**：AGPL-3.0 或商业许可，项目原有依赖；用于 CAD 出图 PDF 合并/重排和页面构造。

## 未采用 / 明确边界

- 不采用 QCAD 商业 DWG 插件、ODA File Converter 商业版本或其他闭源 CAD 引擎；
- 不反编译 ZWCAD 2026 / ZWARCH 的 `ZwArch.exe` 或资源 DLL，也不复制 CADReaderPc.exe 的安装器、图标、协议或内部实现；
- 仅通过目录结构、公开文档、可观察界面与输入输出行为理解功能类别（图层、墙门窗柱、标注、批量打印等）；
- ZWCAD Architecture 的原生 AEC 参数化对象（墙/门窗/柱之间联动、材质、剖面、立面、明细表）未在当前二维模块中实现；墨衡提供的是**建筑绘图助手**：生成标准 DXF 几何并归入规范图层，仍可在任意 CAD 中继续编辑。

## 6.2 追加研究：修改工具、参数化与二维构件

| 项目 | 追加学习点 | 墨衡 6.2 落地 |
|---|---|---|
| [LibreCAD](https://github.com/LibreCAD/LibreCAD) | Modify 动作分组（移动/旋转/缩放/镜像/修剪/延伸/偏移/倒角/分解）、Dimension 标注工具、图层与块管理、命令-动作分离 | 将 23 个修改命令归组；用 ezdxf 实体矩阵/解析几何独立实现；所有命令统一写入撤销快照 |
| [QCAD](https://github.com/qcad/qcad) | 交互式修改工具的参数流程（距离、两实体选择、角点）、对齐/分布/阵列、文本与标注编辑 | `mod_*` 参数 schema + 前端口令式表单；对齐 6 向、等间距分布、矩形/环形阵列 |
| [FreeCAD](https://github.com/FreeCAD/FreeCAD) Draft 工作台 | 阵列、偏移/克隆、块、测量与注释工具的参数化组织；三维/二维参数模型分层 | `arch_stair_*` / `arch_roof_*` / `site_*` 作为二维参数化生成器；`blk_define/insert` 复用块实例 |
| [LibreCAD/libdxfrw](https://github.com/LibreCAD/libdxfrw) | DXF/DWG 统一数据层与实体/图层/块/标注的读写分离 | 保留 ezdxf（DXF）+ LibreDWG（DWG）双后端；CAD 存储以 working.dxf 为单一事实源，导出时再转 DWG/PDF |
| [solvespace/solvespace](https://github.com/solvespace/solvespace) | 二维/三维参数化约束求解器的架构参考 | 本轮未引入约束求解；记录为 6.3 参数化 AEC/草图约束的候选路线 |

6.2 的工具箱命令与参数定义见 `docs/V6.2_FEATURES.md`；商业 ZWCAD/CADReader 程序仍仅按可观察功能树做独立实现对照。

## 6.3 追加：三维、视觉与建筑 CLI

### 公开站点查阅记录

- <https://www.zwsoft.cn/support/zwcad-devdoc>：公开抓取返回中望软件官网开发支持入口与产品导航，完整二级开发文档需要站内跳转/登录；本轮未把门户页当作完整 API 规范使用。
- <https://zdn.zwsoft.cn/>：中望开发者生态应用官网，观察到平台产品（ZWCAD/ZW3D 版本）、行业分类（土建/造价/结构/管道/工厂设计/测绘等）与插件应用目录（如参数化电气图、审图标记等）。本轮借鉴其“按行业插件能力目录组织工具箱”的产品思路，没有下载、反编译或复用商业插件二进制。

### GitHub 追加参考

| 项目 / 方向 | 观察点 | 墨衡 6.3 采用方式 |
|---|---|---|
| [OpenCV opencv](https://github.com/opencv/opencv) | Canny 边缘、HoughLinesP 概率霍夫直线、VideoCapture 关键帧 | 直接使用便携 Python 已装的 OpenCV 5.1，本地实现照片/视频线稿矢量化和关键帧导出 |
| [tataksh-bhagat/2D-Floor-Plan-to-DXF](https://github.com/tataksh-bhagat/2D-Floor-Plan-to-DXF) | OpenCV 图像处理 + 矢量化输出 DXF 的工作流 | 自主实现 OpenCV → ezdxf 线段写出，并增加 A-FOOTPRINT 体量入口；未复制其 GPL 代码 |
| [newva/dwg-bim_AI](https://github.com/newva/dwg-bim_AI) | 平面图语义识别→CAD/BIM 输出的深度学习路线 | 记录为后续语义识图路线；当前采用可解释的线稿/测量矢量图元，不冒充深度学习施工图生成 |
| [COLMAP](https://github.com/colmap/colmap) 类摄影测量 / 视频多视图重建 | 多视图特征、SfM/MVS、稠密点云 | 作为后续从视频/多照片生成高精度 3D 的候选；当前视频采用关键帧矢量化 + 可选体量，明确不声称摄影测量级重建 |
| [pyvista](https://github.com/pyvista/pyvista) / glTF 2.0 规范 | 3D 网格交换标准 | 自写 OBJ/STL/glTF 导出器，glTF 内嵌缓冲便于离线查看 |

### 建筑工程 CLI

调用本机 `建筑工程工作区` 的公开 `jz dxf` 读量入口及其生成的 `dxf-工程量.json` / CSV；没有引入商业定额库。实体级差异由墨衡自有 `cad_cli.geometry_diff` 实现。

## 6.4 架构与办公输出参考

- 借鉴 LibreCAD/QCAD/FreeCAD 的「工具按职责分层、只读查询不改变文档版本」思路，本轮在工具箱注册表增加 `mutates` 元数据，只读命令跳过 DXF 重写与撤销快照；新办公能力独立成 `cad_boq.py`、`cad-office.js`，避免绘图主模块继续膨胀。
- 办公文档输出采用已随便携运行时的 **openpyxl 3.1.5** 与 **python-docx**；BOQ 字段、Excel 别名导入、图纸量差异、分层清单/汇总/导入说明等为本项目独立实现。
- 表格字体稳定性通过显式中文字体族（Excel Microsoft YaHei；Word 宋体 + w:eastAsia）、固定列宽、固定表格布局、禁止行跨页与整数字号实现；未沿用第三方模板的隐含缩放。
