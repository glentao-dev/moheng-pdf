# 墨衡 PDF 6.4.0 · 松烟纸房

> **独立原生桌面窗口 · 本地优先 · 以当前文档为中心 · 编辑审校 × AI 智编**  
> 6.4 新增独立办公输出层：**一键出工程量清单 Excel、导入 Excel/CSV/JSON 清单与图纸量对比差异、一键导出设计说明及表格 Word**；并对 CAD 架构做只读命令免快照优化，把 BOQ/表格/设计说明从绘图核心拆分为独立模块。
>
> **许可证**：墨衡 PDF 自有源码采用 [Apache License 2.0](LICENSE)（见 `NOTICE`）。第三方组件按各自许可证使用，不纳入 Apache 2.0 再授权；公开源码仓库不包含 release 二进制包及预编译第三方运行时，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

### 6.4 清单 · Excel 表格 · 设计说明

- **架构优化（减少臃肿与重复写盘）**：CAD 90+ 工具箱命令新增 `mutates` 元数据；`q_query / q_select / arch_arch_count / blk_list / layer_save` 等只读/元数据命令免 DXF 重写、免撤销快照（实测 revision 9→9、undo 8→8），修改命令仍完整快照。新功能拆为独立后端 `backend/cad_boq.py`、独立前端 `ui/cad-office.js` + `ui/cad-office.css`，不再膨胀 `cad.js`/`cad_tools.py`。
- **一键出工程量清单（Excel）**：CAD 工具栏「清单与设计说明」→ 一键生成 `.xlsx`；包含「工程量清单」「汇总」「图层明细」「导入说明」四个工作表；按 `A-WALL / A-COLS / A-DOOR / A-WINDOW / A-SLAB / A-ROOF / A-AXIS / A-ROOM / A-FOOTPRINT / A-SITE-* / A-FIRE-*` 等图层语义输出项目名称、来源图层、单位、图示工程量、计量方式、综合单价、合价、备注。统计优先调用建筑 CLI `jz dxf`，不可用时回退本地 ezdxf 统计。
- **Excel 导入并对比图纸量**：面板中「导入清单并对比」支持 `.xlsx / .xlsm / .xls / .csv / .json`；按来源图层+计量方式匹配，其次按项目名称匹配；计算 `差异 = 图纸量 − 导入清单量`、差异率%、金额差异，输出对比 Excel 与 JSON。未匹配项、单位不一致项（如「樘」vs「m」）会明确标注，不强行相减。
- **Excel 导入说明**：每个导出工作簿内「导入说明」工作表写清主表头、可改列、计量方式代码（`length/area/closed_regions/block_or_closed/circles/item`）、导入步骤和图示量口径；界面提供「查看 Excel 导入说明」就地展开。
- **一键导出设计说明及表格（Word）**：生成 `.docx`（含工程概况、主要工程量表、设计说明与计量口径、专业复核与签署），并配套生成清单 Excel。
- **字体不变形**：Excel 统一 `Microsoft YaHei` 10.5/11pt、固定行高列宽、自动换行、关闭缩小字体填充；Word 表格使用宋体 9pt、显式 `w:eastAsia="宋体"`、固定表格布局、固定列宽、禁止行跨页、半磅整数字号；生成后经 LibreOffice 渲染检查，未出现字体挤压或表格溢出。
- **验证（最终构建）**：单元/集成测试 **137 项全部通过**（6.3 的 132 + `tests/test_cad_boq_64.py` 5 项）；真实原生窗口 `scripts/native64-e2e.mjs` **4/4 通过**（只读工具 revision 不变、一键生成 Excel 清单、修改 Excel 后导入对比得到 +1.5 / 150 元差异、未匹配项识别、Word/Excel 设计说明导出）。详见 `docs/VERIFICATION_V6.4.md`、`docs/V6.4_FEATURES.md`。

![墨衡 PDF 6.4 清单对比](docs/screenshots/v64-native-boq-compare.png)

> 6.3 将 CAD 扩展为「二维—三维—现场—清单」闭环：**2D→3D 体量重建与 Canvas 3D 预览/导出（glTF/OBJ/STL）**、**照片与视频线稿矢量化（OpenCV）**、**手机端/桌面点击标尺测量→DXF+3D**、**建筑工程 CLI 识图/读图/清单/版本比对**，并补充公开开发文档与 GitHub 开源方案研究。

### 6.3 三维、视觉与建筑 CLI 集成

- **2D→3D 建筑体量**（`backend/cad3d.py`）：把 `A-WALL / A-FOOTPRINT / A-COLS / A-DOOR / A-WINDOW / A-SLAB / A-ROOF / A-ROOM` 图层按语义挤出为三角网格（耳切三角化 + 棱柱 + 四坡/攒尖屋顶示意）；无专用建筑层时自动以最大闭合轮廓作体量基底。本地 Canvas 正交 3D 查看器支持拖拽旋转、滚轮缩放、双击复位；导出 **glTF 2.0（内嵌缓冲、COLOR_0 逐顶点颜色）**、**OBJ**、**STL**。界面入口「3D 预览」。
- **照片线稿矢量化**（`backend/cad_vision.py`）：OpenCV 灰度/高斯/Canny 边缘 + 概率霍夫变换，结果写入 `AI-IMAGE-TRACE` 图层；可选生成 `A-FOOTPRINT` 基底包围框用于 3D 体量。界面「照片描图」直接选图，自动创建可编辑 DXF 会话。
- **视频关键帧描图**：OpenCV 均匀抽取最多 12 个关键帧，逐帧矢量化到 `AI-VID-xx-TRACE` 图层并横向拼接，保留关键帧 PNG；第一关键帧可选生成 `A-FOOTPRINT` 供三维体量。界面「视频描图」。
- **手机/桌面点击测量**（`GET/POST /api/cad/vision/mobile` + 「现场测量」）：支持 `capture="environment"` 调起手机相机或选择照片，在画面依次点击角点，取前两点已知距离为标尺换算 mm/px；自动计算周长、面积、标注尺寸，生成 `A-FOOTPRINT` 闭合轮廓并可直接打开 3D 体量预览。
- **建筑工程 CLI 集成**（`backend/cad_cli.py`）：接入同机 `建筑工程工作区/jz.mjs` 的 DXF 识图/读图链路（`jz dxf`），生成并展示图层/实体/线长/闭合面积/块引用/文字统计及 JSON/CSV 清单；版本比对同时执行实体签名级增删统计与建筑 CLI 工程量差值（`entityCount / layerCount / totalLengthM / totalClosedAreaM2 / blockRefTotal / textCount` 及图层变化），输出 JSON + Markdown 报告。可用 `MOHPDF_JZ_CLI` 指向其他位置的 CLI。界面「建筑 CLI」。
- **公开开发文档与 GitHub 研究**：查阅中望 CAD 开发支持页 <https://www.zwsoft.cn/support/zwcad-devdoc> 与开发者生态应用目录 <https://zdn.zwsoft.cn/>（公开页面以门户/应用目录为主，本轮未从页面抓到完整底层 API 规范）；GitHub 参考 OpenCV 轮廓/直线检测思路、2D-Floor-Plan-to-DXF 的图像→DXF 工作流、photogrammetry/COLMAP 类视频重建路线，并记录在 `docs/GITHUB_RESEARCH.md`。商业 ZWCAD/CADReader 程序继续按公开文档、可观察行为与开源实现做独立兼容，不反编译商业二进制。
- **验证（最终构建）**：单元/集成测试 **132 项全部通过**（6.2 的 126 + `tests/test_cad63.py` 6 项）；真实原生窗口 `scripts/native63-e2e.mjs` **5/5 通过**（2D→3D 76 三角面预览+glTF 导出、真实照片/视频文件输入描图、手机式点击测量生成 21.07 m² 轮廓并打开 3D、建筑 CLI 识图 19 实体与版本比对报告）。详见 `docs/VERIFICATION_V6.3.md`、`docs/V6.3_FEATURES.md`。

![墨衡 PDF 6.3 三维建筑体量预览](docs/screenshots/v63-native-3d-viewer.png)

> 6.2 将 CAD 从「基础绘图台」推进为**深度 CAD / 建筑工具箱**：按用户提供的中望建筑功能树重组 11 个分类、**86 条本地命令**，覆盖图层控制、几何修改、查询测量、文字表格、标注符号、轴网与柱、房间统计、楼梯屋顶、场地防火、图块图案；新增可搜索、分类浏览、动态参数表单的「建筑工具箱」。

### 6.2 深度 CAD / 建筑工具箱

- **统一命令注册表** `backend/cad_tools.py`：86 条命令 / 11 组（图层控制 15、修改工具 23、标注符号 12、楼梯与屋顶 8、图块与图案 6、文字表格 5、场地布置 5、查询与测量 3、轴网与柱 3、房间与统计 3、场地与防火 3）；`GET /api/cad/tools` 返回分组、参数 schema 与提示；`POST /api/cad/docs/<id>/tool` 执行并返回新场景。
- **图层控制**：关闭/只留当前/全开、开关切换、冻结/冻结其它/全部解冻、锁定/锁定其它/全部解锁、图层状态保存与恢复、颜色恢复、合并图层到当前层、图变单色。
- **修改工具（开源 CAD 交互思路）**：移动/复制/旋转/缩放/镜像、偏移（线/圆/弧/多段线）、按交点修剪、延伸、两直线倒圆角、倒斜角、分解块/标注/多段线、矩形/环形阵列、连接线段为多段线、反向、消除重线、虚实变换、线宽、线平行、左/右/中/顶/底对齐、等间距分布、画矩形、绘制梁。
- **查询、文字与表格**：对象查询（类型/线长/面积/边界）、按类型或图层选择、测量边界、文字查找替换（含块内文字）、统一字高、文字样式、尺寸样式、CSV→DXF 表格。 
- **标注符号**：坐标标注、标高、箭头/引出标注、修订云线、折断线、对称轴、指北针、风玫瑰、索引符号、半径/直径标注、角度标注、外包尺寸/快速标注。
- **建筑与场地参数化助手**：轴网（数字/字母轴号）、轴网布柱、单轴；房间面积/轮廓/图层统计；直线梯段、双跑楼梯、螺旋梯段、电梯、自动扶梯；人字/四坡/攒尖/单坡屋顶；车位、成片布树、场地红线、红线退让、坐标原点、灭火器、安全出口、防火分区；图案填充、块定义/插入/改名、图块列表、块内文字替换。
- **前端「建筑工具箱」**：CAD 工具栏新增入口；11 分类侧栏 + 搜索框（按名称/ID/说明）+ 双列命令卡片 + 右侧动态参数表单 + 执行结果面板；需要选择的命令会提示先在画布选择实体；新结果可选择并继续参与下一步编辑。
- **GitHub 开源深化参考**：LibreCAD 的 Modify/Dimension/Layer/Block 动作分类、QCAD 的移动/复制/旋转/缩放/镜像/偏移/修剪/延伸/倒角/文本与标注工作流、FreeCAD Draft 的阵列/偏移/克隆与测量思路，以及 libdxfrw 的 DXF/DWG 数据层设计。全部在自有代码中实现，不引入商业 CAD 引擎或反编译商业二进制。
- **边界**：当前楼梯、屋顶、门窗、防火分区等为**二维参数化图元生成器**（标准 DXF 线、圆、弧、多段线、文字、填充）；未达到 ZWCAD Architecture 原生 AEC 对象的墙-洞口-房间-立面-剖面联动与工程量自动更新。修剪/延伸/倒角为基础直线算法，复杂样条/块内多义线按「分解」后处理。
- **验证（最终构建）**：单元/集成测试 **126 项全部通过**（6.1 的 122 项 + `tests/test_cad_tools_62.py` 4 项）；真实原生窗口 `scripts/native62-e2e.mjs` **4/4 通过**（86 命令/11 组加载、轴网与交点柱、双跑楼梯、矩形→选中→房间面积 0.6 m²→填充、车位/树木/直梯/屋顶，最终 147 实体、15 图层）。详见 `docs/VERIFICATION_V6.2.md`、`docs/V6.2_FEATURES.md`。

![墨衡 PDF 6.2 CAD 建筑工具箱](docs/screenshots/v62-native-toolbox.png)

> 6.1 新增**系统语言自动检测**（默认 `auto`，偏好设置与标题栏随时切换）、**CAD 图纸台**（DXF/DWG 导入编辑、图层、墙门窗柱、标注、DXF/DWG/PDF 导出）与 **CAD 批量出图 / 打印总集**；参考 GitHub 开源项目 ezdxf、LibreDWG、QCAD/LibreCAD 的命令行批处理思路独立实现。商业软件仅做可观察行为对照，不反编译、不复制二进制代码。

### 6.1 系统语言默认 · CAD 编辑模块 · 批量出图

- **系统语言默认**：后端 `extras.system_locale()` 通过 Windows `GetUserDefaultLocaleName`（或 `LANG` / `MOHPDF_SYSTEM_LOCALE`）读取系统语言；`settings.language` 默认 `auto`，按 `zh-*` / `ja-*` / `en-*` 映射到简体、繁體、日本語、English；GET/POST `/api/settings` 返回 `system_locale` 与 `resolved_language`。标题栏语言选择与「文件中心 → 偏好设置 → 语言与关于」均含「跟随系统」和四种语言，可随时更改并持久化；旧版本地选择可平滑迁移。
- **CAD 图纸台**（左侧导航 `CAD`）：新建 R2018 DXF（预置 A-WALL / A-DOOR / A-WINDOW / A-COLS / A-ANNO / A-DIMS 等图层）；打开 `.dxf` 或 `.dwg`（DWG 经 LibreDWG → DXF，自动还原 `\U+XXXX` 中文图层名与文字）；Canvas 栅格、缩放、右键/中键平移、单选/Shift 多选、拖动移动、Delete、Ctrl+Z / Ctrl+Y。
- **绘图与编辑**：直线、多段线、矩形、圆、圆弧、文字、墙体、门（门扇 + 开启弧）、窗（三线 + 端线）、柱（矩形/圆形）、线性标注；图层新建/重命名/颜色/线型/线宽/显示隐藏/锁定/删除（实体迁移到 0 层）；属性面板修改实体几何、图层、颜色；移动/复制/旋转/缩放/镜像；几何或通用实体（块、标注）变换与删除。
- **格式保存**：导出 DXF / DWG / PDF。DWG 写出使用 LibreDWG `dxf2dwg`（必要时回退 `dwgwrite`），经 DXF→DWG→回读编辑回归；复杂 AEC 代理对象可能被转换器简化，重要图纸应核对输出。
- **CAD 批量出图 / 打印**：一次添加多份 DXF / DWG，统一纸张（A4/A3/A2/A1/Letter）、方向（自动/横/纵）、模型空间/所有布局/仅图纸布局、页边距、彩色/黑白、线宽缩放；每份图纸独立输出矢量 PDF，逐项失败隔离，可合并为一份打印总集 PDF；报告保存于 `exports/cad-batch/jobs/`。合并 PDF 可一键在墨衡 PDF 阅读台打开，继续使用现有打印中心批量出纸。
- **GitHub 开源参考**：`mozman/ezdxf`（MIT，DXF 读写、drawing add-on、PyMuPDF 后端）；`LibreDWG/libredwg`（GPL-3.0，DWG 读写命令行）；`qcad/qcad`（命令行 `dwg2pdf` / 批量导出设计）；`LibreCAD/LibreCAD`（二维 CAD 图层/块/打印能力分类）；`vagran/dxf-viewer` 与 `skymakerolof/dxf`（浏览器 DXF 渲染/数据模型参考）。本模块代码全部为自有实现，第三方库随包并在 `THIRD_PARTY_NOTICES.md` 列明。
- **验证（最终构建）**：单元/集成测试 **122 项全部通过**；真实原生窗口 `scripts/native61-e2e.mjs` **7/7 通过**（系统语言 auto=en-US、偏好设置切日文并恢复 auto、DWG 导入中文图层、鼠标绘制墙/门/窗/柱/文字/标注、选中文字改属性/移动/撤销/重做、新图层/显隐/画线、DXF/DWG/PDF 导出与 DWG 回读、CAD 批量出图与合并）。详见 `docs/VERIFICATION_V6.1.md` 与 `docs/V6.1_FEATURES.md`。

![墨衡 PDF 6.1 CAD 图纸台](docs/screenshots/v61-native-cad-drawn.png)

> 6.0 在 5.9 的拼版、PDF 版本、图片骑缝章与基础四语言 UI 上完成一次架构收敛：**多语言引擎 2.0、六档压缩与目标体积、Tesseract OCR、PDF/A-2b 修正、统一外部工具发现、跨文件批处理中心**。参考软件只做功能/界面行为对照，不读取、修改或复制第三方软件二进制；所有新能力用开源组件与独立代码实现。

### 6.0 架构收敛与行为补齐

- **多语言引擎 2.0（简中 / 繁中 / English / 日本語）**：原逐字词典升级为「精确词条 → 数字/量词规则 → 长短语替换 → 繁中字符回退」四级翻译；修复 `OPTION` 选项漏译与 PDF 文字层被误翻的风险；新增新功能完整词条与 `MohI18n.audit()` 实时覆盖率审计。新增「批量处理」按钮与命令面板入口随语言即时切换。
- **六档压缩 / 目标体积**：`lossless` 纯结构无损（原有多引擎 + Zopfli + 双 DPI 校验）、`clarity` 保清晰度（200 DPI/Q90）、`balanced` 均衡（150/Q84）、`high` 高压缩（120/Q75）、`extreme` 极限（96/Q64）、`target` 目标百分比（从高质量逐档尝试）。有损档明确标注，使用 Ghostscript 重编码图像；输出前后校验页数、尺寸、旋转、文字相似度、超链接与批注/表单数量。结果不覆盖原件，不冒充无损。
- **Tesseract 本地 OCR**：新增 `backend/ocr.py`，调用 Tesseract TSV 逐行定位并写入不可见文字层；支持 `chi_sim+eng` / `eng` / `chi_sim` / `chi_tra+eng` / `jpn+eng` / `kor+eng` 等组合；自动模式优先 Tesseract，Windows 上回退 Windows.Media.Ocr，非 Windows 回退 OCRmyPDF。
- **PDF/A-2b 修正**：原 5.9 调用把 `PDFA_def.ps` 错当成 `-sPDFA_def` 参数，且 Ghostscript 10 的 SAFER 模式无法读取相对 ICC；6.0 改为正确的输入前缀文件、`iccprofiles` 工作目录与 `--permit-file-read=srgb.icc`，输出含 `/OutputIntents` 与 `pdfaid:part=2, conformance=B` 的 XMP。
- **统一外部工具发现**：新增 `backend/tooldiscovery.py`，环境变量（`MOHPDF_GS` / `MOHPDF_TESSERACT` / `MOHPDF_TESSDATA` / `MOHPDF_SOFFICE` / `MOHPDF_DWG2DXF`）优先，其次随包 `app/vendor/tools`，最后 PATH；移除 `layout.py` 中硬编码的 Desktop 路径。`GET /api/tools/status` 返回可用性与版本。
- **跨文件批处理中心**：顶栏「批量处理」、转换功能区、Ctrl+K 命令面板均可打开；支持批量压缩、PDF 版本归档、PDF/A-2b、批量 OCR。逐文件隔离失败、独立输出目录、自动命名冲突处理、报告写入 `exports/batch/jobs/`；界面显示成功/失败、体积变化与定位按钮。后端入口 `backend/batch.py` 与 `/api/batch/options|run|jobs`。
- **随包运行时**：构建脚本新增 `-ToolsSource`，裁剪复制 Ghostscript 与 Tesseract 运行时至 `app/vendor/tools`；未指定时仍使用环境变量/PATH。许可证说明随包。
- **验证**：单元测试 **116 项全部通过**（原 109 + 新增 7 项 V6 集成）；真实原生窗口回归 `scripts/native60-e2e.mjs` **5/5 通过**；详情与截图见 [`docs/VERIFICATION_V6.0.md`](docs/VERIFICATION_V6.0.md)。

![墨衡 PDF 6.0 批量处理中心](docs/screenshots/v60-native-batch.png)

### 5.8.2 功能整合去重 + 下拉菜单

- 5.8.2 整合去重并引入**下拉菜单**：新增通用下拉组件 `menu-kit.js`；套件顶栏由 18 个按键 + 18 个重复页签合并为「主页」+ 6 个分组下拉菜单（编辑 / 页面 / 表单保护 / 工具 / AI帮助 / 文件）；套件功能区的主页、注释、页面管理、转换把密集按钮整合为分组下拉菜单，全部功能入口保留并与现有实现联动。5.8.1 的实体按键、5.8 的程序扩展机制、5.7 套件功能与 5.6 文件中心全部保留。

### 5.8.2 功能整合去重 + 下拉菜单

- **通用下拉组件**（`ui/menu-kit.js`）：按钮 + 菜单项结构 `.moh-dd > [data-moh-menu-btn] + .moh-dd-menu`；菜单固定定位到视口并自动避开边缘，不被功能区滚动裁切；点击外部 / Esc / 滚动 / 缩放自动收起，同一时间只开一个；点击菜单项先收起菜单再把事件继续传给已有的 `data-action / data-suite-act / data-suite-tab` 处理器，功能完全复用。
- **导航去重**：原顶栏 18 个按键 + 套件内 18 个页签条（两行重复）合并为一行：`主页` 按键 + 6 个下拉菜单 —— 编辑（编辑/格式/注释/视图）、页面（页面管理/转换）、表单/保护（表单/保护/电子签章/共享）、工具（辅助工具/文档管理/录屏/论文工具/扩展）、AI/帮助（AI 助手/帮助）、文件（打开/新建/文件中心/保存另存/打印设置/批量打印/发票打印/打印模板/全文索引/动作向导/恢复备份/皮肤偏好/扩展管理）。当前标签所属菜单高亮，下拉中被选项带圆点。
- **功能区去重**：主页 20 个按钮 → 选字复制 + 6 个下拉（文字编辑 / 标亮 / 插入 / 识别 / 输出 / 工具）；注释 14 种批注 + 辅助 → 4 个下拉（文本标记 / 文本框与印章 / 绘图与测量 / 注释小结）；页面管理 18 个按钮 → 3 个下拉（插入与删除 / 页序编排 / 页面外观）+ 扁平化；转换 17 个按钮 → 转换工作区 + 3 个下拉（导出为 / 扫描识别 / 生成与合并）。
- 修复文件中心 `paintSection` 快速切换时旧分区覆盖新分区的竞态（增加序号校验），以及顶栏「文件」菜单跳转时异步回调误拉回文件中心的问题。
- **验证**：单元测试 **103 项全部通过**；真实原生窗口回归 `scripts/native582-e2e.mjs` **6/6 通过**（顶栏为 主页 + 6 下拉、无重复页签条；编辑下拉固定定位并切到注释；注释「文本标记 → 高亮」打开弹窗并关闭下拉；页面下拉与页面外观 7 项；文件下拉 13 项打开打印设置；主页「文字编辑 → 修改文字」触发编辑文本模式）。详见 `docs/V5.8.2_FEATURES.md`。

### 5.8.1 套件标签实体按键化

- 顶栏 `#contextDesc` 在套件工作区显示 18 个真实 `<button class="suite-topbtn">`（带边框、圆角、纸白底与激活强调色），点击即切换套件标签并刷新功能区按钮（`#ribbon`）与工作台面板（`#suiteMain`），激活状态与下方 `suite-tabs` 页签双向同步；切到阅读台再切回套件仍保持按键形态。
- 套件内 18 个页签升级为带边框、圆角、阴影的实体按键样式（含深色 / 高对比主题覆盖）。
- 所有标签仍直接对接现有功能面板与按钮：注释 14 种批注、6 种表单控件、密文 / 马赛克 / AES-256 加密、文字 / 图片签名与骑缝章、辅助功能报告、标签星标与报销单、翻页 GIF 录屏、论文查重、格式面板、扩展管理器等。
- 验证：单元测试 **103 项全部通过**；真实原生窗口回归 `scripts/native581-e2e.mjs` **3/3 通过**（18 个顶栏按键全部为 BUTTON 元素且无旧说明文字；依次点击 注释 / 表单 / 保护 / 页面管理 / 格式 / 扩展 / 论文工具 / AI 助手 8 个顶栏按键，套件状态、顶栏与页签激活、功能区按钮数 19/11/12/18/13/5/3/7 与面板内容全部联动正确；点击「视图」页签后顶栏高亮同步；切换回来仍为按键组）。详见 `docs/V5.8.1_FEATURES.md`。

### 5.8 程序扩展（扩展包 / 前端命令 / 功能区按钮 / 自定义界面 / Python 后端路由）

- **扩展包**：文件夹或 ZIP，含 `manifest.json`（id / name / version / description / author / main / backend / icon / suiteTab）与 `main.js`，可选 `backend.py`。内置扩展位于 `<app>/extensions/`，用户扩展位于 `<数据目录>/extensions/<id>/`。
- **前端 API**：`MohExtensions.register({ id, name, commands, ribbon, ui, hooks })` —— 命令自动进入命令面板「扩展 · 名称」分组；ribbon 按钮追加到套件对应标签功能区；`ui.render(el, ctx)` 在弹窗中渲染自定义界面；`hooks['doc.opened']` 文档打开后触发。`ctx` 提供 `doc() / api() / toast / modal / esc / fmtBytes / revealPath / openDoc / openPath / switchTab / goPage / run`。
- **后端 API**：`backend.py` 的 `register(api)` 用 `@api.route("GET", "stats", "说明")` 或 `api.route(method, path, handler)` 注册 `/api/ext/<id>/<subpath>`；`ctx` 提供 `store / app / query / body / headers / ext_id`；模块按 mtime 缓存，停用立即 404。
- **扩展管理**：入口「文件 → 扩展」「套件 → 扩展」或 Ctrl+K「扩展管理…」。可新建扩展（仅前端 / 前后端模板）、安装 ZIP（校验 manifest、id、拒绝路径穿越、20 MB 上限）、启用 / 停用、重载、卸载（仅用户扩展）、打开扩展界面、定位目录、查看开发说明。
- **内置示例**：`sample-page-report`（文档概览命令 + 按钮 + 界面）、`sample-backend-stats`（含 `backend.py`，`/api/ext/sample-backend-stats/stats` 返回页数 / 版本 / 首面文本块数量）。
- **验证**：单元测试 **103 项全部通过**（原 97 + 新增 `tests/test_extensions_58.py` 6 项：内置扩展、启停与后端路由、新建模板、ZIP 安装卸载、ZIP 安全、HTTP 路由）；真实原生窗口回归 `scripts/native58-e2e.mjs` 9 步全部通过（内置前后端扩展命令、新建 `e2e-ext` 并重载运行与功能区按钮出现、停用 / 启用、ZIP 安装运行、扩展界面、文件中心扩展页与清理）。
- 开发说明见 `docs/EXTENSIONS.md`；扩展为本地代码，请只安装、启用可信来源的扩展。

### 5.7 套件工作区（注释 / 表单 / 保护 / 签章 / 辅助 / 文档管理 / 录屏 / 论文 / 帮助 / AI / 格式）

- **注释批注 14 种**：高亮、下划线、删除线、波浪线、备注便签、文本框、打字机、印章式标注、直线、箭头、测量距离（自动写入 pt/mm 长度）、矩形、椭圆、手绘墨迹；注释工作台可查看、删除、清除全部，导出 JSON / CSV 小结。
- **表单控件**：文本、复选框、单选、下拉、列表、按钮六种 AcroForm 控件；列表直接填写 / 清除值、重置全部、扁平化进页面内容、导出字段 CSV。
- **保护**：标记为密文 → 应用密文（永久移除区域内文字 / 图片 / 图形，可撤销）；马赛克（清除原始内容并写入像素化图像）；AES-256 加密副本（用户 / 所有者密码，打印 / 复制 / 修改 / 注释权限）；解密副本（校验密码）；批量加密。
- **电子签章（本地）**：文字签名（楷体 + 日期）、图片签名（PNG/JPG）、骑缝章（所选页右侧竖排文字）、批量签署、签名域列表与签名值检测；云端签署类按钮提供说明（本机不连接外部服务）。
- **辅助工具**：辅助功能检查（标题 / 语言 / 标记 / 图片替代文本 / 表单 / 链接 / 书签，0–100 基础得分 + 问题清单）、自动设置语言 zh-CN + Marked 基础标记、为图片对象写 `/Alt` 替代文本、导出辅助功能报告 TXT。
- **文档管理**：标签 / 分类 / 星标 / 文件柜（保存在本机 doc-profiles.json）、文档雷达与筛选、批量打标签、用发票识别结果生成 Word 报销单（python-docx，含明细表与合计）、两阶段批量重命名（支持互换与冲突检查）。
- **录屏**：PDF 翻页录屏 GIF（60 DPI、900 ms/帧，最多 30 页）、当前页 PNG 截图（150 DPI）、录制列表与定位；系统级屏幕录制与麦克风录音提供说明。
- **论文工具**：本地论文查重（中文句子切分 + 序列相似度 ≥ 80%），给出估计文字重合度、相似句清单与对比文档；查重历史持久化。
- **帮助 / AI / 格式**：关于（版本、模块、能力、快捷键）、用户手册 / 插件列表 / 默认阅读器 / 授权说明；AI 助手跳转到现有 AI 智编、审校、全文搜索、翻译与中文朗读；格式面板对当前页文本块设字体 / 字号 / 颜色 / 粗体 / 斜体 / 下划线 / 对齐 / 方向并支持格式刷，删除线以注释实现、上下标以缩小字号近似。
- **编辑与页面管理按钮**：修改文字、编辑对象、打字、添加图像到页面、添加矩形形状、书签、附件、自动创建书签（每页一首行或第 N 页）、页面设置入口；页面管理按钮复用插入 / 删除 / 提取 / 复制 / 旋转 / 逆序穿插 / 裁剪 / 页面大小 / 水印 / 背景 / 页眉页脚 / 页码，并新增文档扁平化（注释 + 表单合并进页面，可撤销）。
- **验证**：单元测试 **97 项全部通过**（原 88 + 新增 `tests/test_suite_57.py` 9 项）；真实原生窗口回归 `scripts/native57-e2e.mjs` 12 步全部通过（17 个套件标签全部渲染；批注增删；表单添加 / 填写 / 扁平化；密文 / 马赛克 / 加密副本；文字签名；辅助功能报告与 zh-CN / Marked；标签分类星标 + 报销单；翻页 GIF；两份相同文档查重 100% / 28 处相似句；格式面板改写文本块）。
- **边界**：云端签署、OneNote / SharePoint / iManage / eDOCS 连接器、系统级屏幕录制 / 录音、XFA / PDF 脚本、完整 PDF/UA 结构标签与 PDF 转曲等依赖外部服务或专用引擎，本机不连接外部服务，相关按钮给出清晰说明与本地替代；其余本机能力均已实际实现并测试。

### 5.6 文件中心、打印中心、索引 / 动作向导 / 皮肤 / 偏好与侧栏面板

- **文件中心**（左侧导航「文件」，或 Ctrl+K 搜「文件中心」）：21 个分区全部可用，详见 `docs/V5.6_FEATURES.md`。
- **打印机设置**：打印机下拉 / 刷新、份数、页码范围、双面（单面 / 长边 / 短边翻转）、方向、纸张（自动 / A4 / A3 / A5 / B5 / Letter）、颜色、打印内容、缩放、自动旋转与自动居中、「仅生成打印快照」；可保存为默认打印设置（写入本机 `settings.json`），并一键生成打印快照或提交打印。
- **批量打印**：从已打开文档勾选或添加本地文件，逐项设置范围 / 份数，逐项生成快照（失败项不阻断）、再合并整份快照；任务记录写入 `print-jobs/jobs.json`。
- **发票打印**：添加发票 PDF，自动抽取发票号码、开票日期、购买方、销售方、价税合计（支持 ¥ 小写与大写中文金额），汇总金额并导出 CSV。
- **打印模板**：信笺 / 方格 / 康奈尔 / 单行 / 点阵 / 空白，现场生成 A4/A5/Letter/A3 可打印 PDF 并自动打开。
- **全文索引**：为多个已打开 PDF 建立本地 SQLite 全文索引，跨文档搜索关键词并点击跳转到对应页面；可移除索引；打开文档时可自动索引。
- **动作向导**：准备分发、Web / 移动优化、发布敏感信息（清除属性 / 批注 / 附件）、优化扫描文档（OCR）、文件归档、可访问性整理（设置语言 / 标题 / 书签）；可把多个步骤保存为自定义动作。
- **皮肤**：浅色 / 护眼 / 深色 / 高对比四种模式，8 个预设强调色与自定义取色，实时生效并记住。
- **偏好设置**：7 个分类（常规 / 页面显示 / 阅读 / 打印 / 索引 / 动作向导 / 语言与关于），`Ctrl+,` 直接打开；设置保存在本机 `settings.json`。
- **文件文件夹**：浏览桌面 / 文档 / 下载 / 图片 / 导出目录 / 数据目录 / 任意路径，支持进入 / 上一级 / 前往 / 刷新 / 在资源管理器打开，直接打开其中的文档。
- **侧栏面板**：阅读台左侧页面侧栏顶部 5 个标签 —— 页面（原有缩略图）、书签（列出目录并可给当前页加书签）、注释（列出 / 添加 / 删除 PDF 注释）、附件（列出 / 添加 / 提取 / 删除内嵌附件，中文文件名正常显示）、工具箱（8 个快捷工具）。
- **验证**：单元测试 **88 项全部通过**（原 79 + 新增 `tests/test_extras_56.py` 9 项）；真实原生窗口回归 `scripts/native56-e2e.mjs` 11 步全部通过（含文件中心 21 项、批量打印、发票 1234.56 识别、模板生成、索引检索跳页、动作向导、皮肤切换、偏好保存、5 个侧栏面板）。

### 5.5.1 文本块就地编辑（5.5 补充）

- 「编辑对象」模式下点击文字对象框，会在页面上弹出就地编辑文本框，带出原文字、估计字号与主色，可调字体 / 字号 / 颜色 / 粗体 / 斜体 / 下划线 / 对齐 / 方向；文字变多自动向下扩展区域，留空即删除该文本块；「更多对象操作」保留删除 / 移动 / 复制 / 替换图片。

![墨衡 PDF 5.1 首页与原生窗口](docs/screenshots/12-v51-home.png)

## 1. 立即使用

1. 完整解压 `MohengPDF-6.4.0-Windows-x64.zip` 到普通可写目录（不要在 ZIP 预览窗口直接运行）。
2. 双击 **`墨衡PDF.exe`**：打开独立的原生 Windows 窗口（WinForms + WebView2），不经过系统默认浏览器，没有标签页和地址栏。
3. 把 **PDF 或 MOBI 直接拖进窗口任意位置**：
   - PDF / Office / CAD / 图片 / TXT 等 → 文档引擎解析并在阅读台直接打开；
   - MOBI / AZW / AZW3 / EPUB / FB2 / CBZ 等 → 进入本地书库并**自动打开阅读**，不再停留在空书架；
   - 在书库界面拖入 PDF 也会自动切回阅读台，不再误交电子书接口。
4. 程序会自动记住**上次阅读位置**（文档/电子书、页码/章节与滚动进度、所在工作区）及最近文件地址。再次启动会回到上次的文档或电子书；首页的「地址簿」可查看 / 重新打开最近地址并定位文件。
5. 窗口单实例运行：旧版 5.0 / 5.1 若仍在运行，重复启动会唤醒已有窗口；关闭旧版后启动 5.2 即可沿用同一份 `%LOCALAPPDATA%\MohPDF\v5` 文档与阅读记录。

### 5.2 合并组装台文件管理

![5.2 合并组装台 1485 宽窗口实拍](docs/screenshots/13-v52-merge-1485.png)

- 左侧「来源文档」改为可见的来源卡片列表：点卡片切换当前来源；每张卡片左侧有勾选框，可多选后点「移除所选（N）」批量移除；也可点卡片右侧垃圾桶或直接**鼠标右键 → 移除来源**。
- 「清空来源」清空组装台左侧全部来源（来源相关页面同步从最终页序移除），本地文档会话与磁盘原件保留；清空后显示「恢复已移除（N）」可一键找回。
- 「清空页序」（右侧栏、顶部功能区、最终页序右键菜单均可触发）实际清空全部最终页序并同步禁用按钮，同时保留来源文档与当前已选页；右键最终页序可「移除选中 N 页 / 清空全部最终页序 / 全选页序」。
- 右键来源页面可「取消选择此页 / 清空当前文件已选页面」；所有操作即时更新计数、按钮状态、顶部功能区和提示消息。
- 适配 1485 等较窄窗口：三栏列宽自动收窄（来源/中间/最终页序在 1485 宽时为 272 / 自适应 / 330），右侧「清空页序」完整可见，修复此前右侧栏被裁切导致清空功能难以使用的问题。
- 新增 `ui/merge-tools.js` 与 `ui/merge.css`、`scripts/native52-e2e.mjs`；只整理组装台，不删除本地会话，也不改动来源 PDF。

### 5.3 全格式审查 · 表格保真复制 · PDF 直接修改

![5.3 直接修改 PDF 文字](docs/screenshots/17-v53-edit-text.png)

- **阅读复制 / 表格不走型**：阅读台点「复制本页 / 复制全文」会先做版面与表格识别。检测到表格时，同时把 HTML `<table>` 与 TSV（制表符文本）写入系统剪贴板，粘贴到 Word / Excel / WPS 行列结构保持；无表格页面仍按原纯文本复制。示例文件第 2 页实测识别 1 个 4 行 × 4 列表格，HTML/TSV 与真实单元格一致。
- **框选复制**：点功能区「框选复制」，在页面上拖拽选区，松开即复制。选区包含表格时复制保真表格（HTML+TSV），其他区域复制 220 DPI PNG 图片；适用于 PDF 渲染页面以及由图片转换而来的 PDF 页面。可粘贴到 Word、Excel、WPS、微信或图片编辑器。
- **直接修改 PDF 文字**：点「修改文字」，点击页面任意文字行，在弹窗内输入替换文本（支持中文、多行；留空则删除该文字），可设字号与颜色。后台先重绘删除原文字墨迹，再写入内置中文字体；修改进入工作副本撤销链与版本流程，原稿与历史版本保持不动。
- **其他格式审计与修复**：
  - 真实 AZW3（KF8）常见 HUFF/CDIC 压缩现已内置解码，实测《04轻断食》45 章 0.05 秒、《05微反应心理学全集》22 章 0.09 秒直接打开，不再要求先转 EPUB/TXT；
  - 加密/DRM 的 EPUB（如掌阅加密容器）现在给出明确中文 DRM 提示，而非底层 XML 异常；对非标准但未加密的 container.xml 尝试容错恢复；
  - 文档导入白名单补齐 `.gif`、`.wps`、`.markdown`，与引擎支持的格式保持一致；
  - 实机抽检真实 EPUB（3 本成功 + 1 本加密提示）、TXT（4 本，最多 3118 章）、MOBI（《三体》75 章）、AZW3（4 本中已修复 HUFF/CDIC；DRM 书明确提示）。
- **开源参考与优化**：
  - 表格识别采用 PyMuPDF `find_tables()`；参考 [PyMuPDF PR #5085](https://github.com/pymupdf/PyMuPDF/pull/5085) 的思路，在缺少表格边框/线条边缘的普通文字页直接跳过表格探测，减少无谓扫描；整页富文本结果按文档修订号缓存（12 MB LRU）。
  - HUFF/CDIC 解码移植自 MIT 许可的 [crisptech/bookport](https://github.com/crisptech/bookport)（`palm.py` 的 `HuffCdic`），保留版权与许可声明，写入 `THIRD_PARTY_NOTICES.md`；只使用读取/解压半部分并增加 1 MB 单记录上限。
  - 非标准 XHTML/容器修复参考 [crosspoint-reader PR #4686](https://github.com/crosspoint-reader/crosspoint-reader/pull/4686) 的容错思路；`iscc/mobi`（KindleUnpack）作为 MOBI 容器行为对照，不新增外部运行时依赖。

### 5.4 文件标签栏 · 保存 / 另存为 · 全页缩略图总览

![5.4 多文件标签栏](docs/screenshots/20-v54-file-tabs.png)

- **多文件标签栏**：标题栏下方新增文件栏，固定「首页」标签 + 每个已打开文档 / 电子书的独立标签。每个文件保存自己的视图状态（阅读 / 页面模式、页码、缩放与适应宽度），切换标签即恢复；带未保存红点标记。
- **独立关闭**：每个文件标签右侧有 ×，支持 `Ctrl+W` 关闭当前标签、`Ctrl+Tab` / `Ctrl+Shift+Tab` 切换。无修改直接关闭并归档该会话；有未保存修改时弹出「保存并关闭 / 直接关闭 / 取消」选择；关闭当前标签后自动切到相邻标签，没有其它文件时回到首页。电子书标签关闭后回到书架，书籍仍保留。
- **保存 / 另存为中心**：顶部「保存 / 另存为」打开统一面板：
  - A 区：将当前工作副本保存为新的版本里程碑（可填版本说明）；
  - B 区：选择**不同来源版本**（当前工作副本或任意历史版本 v001/v002…）与**目标格式**（PDF、DOCX、XLSX、PPTX、TXT、MD、HTML、PNG、JPG、SVG、DXF、JSON），指定另存路径后导出。历史版本读取独立快照，当前工作副本包含未保存修改；另存不会改动当前版本、历史版本或原稿。
- **页面缩略图总览**：在「页面」工作区连续缩小（状态栏缩略 / Ctrl+滚轮 / Ctrl+-，至约 70% 及以下）自动切换为整份文档的缩略图网格，一次显示全部页面；缩略图可按住拖拽到另一页前面或后面调整顺序，松开即写入工作副本并可撤销；点击任意缩略图放大回单页。同样支持多选页与全选。
- **合并台移除更醒目**：每张来源卡片增加带文字的「移除」按钮和「⋯」更多菜单（点击即可打开与右键相同的菜单）；真实鼠标右键来源卡片 / 最终页序 / 来源页面仍可用。移除只影响组装台来源列表并级联移除其最终页序，本地文档与原件保持不动，可恢复。
- 相关模块：`ui/workspace54.js`、`workspace54.css`、`scripts/native54-e2e.mjs`；后端新增 `adapters.export_version` 与 `/api/docs/<id>/export` 的 `version` 参数。

### 5.5 OFD · 页面设置 · 阅读台全能编辑

- **OFD 版式文档（GB/T 33190）**：
  - 打开 / 拖入 / 合并 / 插入 `.ofd`：在内部渲染为 PDF 后进入同一套阅读、编辑、版本、导出流程；
  - 保存 / 另存为中心与「格式转换」新增 **OFD** 目标格式：可按当前工作副本或任意历史版本「另存为 OFD」，按页保真封装为 OFD 1.1 包（OFD.xml + Doc_0 结构），不改变当前版本与历史快照；
  - 读写基于随 `backend/_vendor` 分发的 pure-Python **easyofd**（Apache-2.0，含本地临时目录/内存打包补丁）及其依赖 loguru / xmltodict / pyasn1 / win32-setctime，无需额外安装；详见 `THIRD_PARTY_NOTICES.md`。
- **页面设置面板**（阅读台 / 页面功能区按钮，或 Ctrl+K 命令面板；左侧分类导航）：
  1. **页码 · 格式化页码**：`all/1-3,5` 范围；页眉 / 页脚左中右六个位置；数字样式（阿拉伯、中文一二三、罗马 I/II、i/ii、字母 A/B、a/b）；格式模板与自定义 `{n}` `{total}`；起始页码、跳过第一页、字体、字号、颜色、加粗、边距（mm）。
  2. **页眉页脚**：左 / 中 / 右三栏分别填写页眉与页脚，支持 `{page}` `{total}` `{title}` `{date}` 占位符、字体 / 字号 / 颜色 / 加粗 / 单侧边距 / 分隔线。
  3. **水印**：文字水印（文字、字体、字号、颜色、加粗、角度、不透明度、平铺间距或单次 x/y 定位）与图片水印（PNG/JPG 等，宽度占比、角度、不透明度、平铺或单点）；提供「移除最近水印」还原至添加前快照，并列出已添加记录。
  4. **背景**：纯色、线性渐变（主色 / 终色 / 角度）、图片（拉伸铺满 / 等比完整 / 原尺寸居中 / 平铺，缩放与不透明度）；绘制在正文下方。
  5. **页面大小调节**：A0–A6、B4–B6、16K、LETTER、LEGAL、TABLOID 或自定义宽高（mm）；方向自动 / 纵向 / 横向；按比例缩放居中 / 拉伸填满 / 保持比例居中裁切；可设页边距与页码范围。
  6. **裁剪页面**：四边边距（mm）或左/上/右/下百分比自定义区域；`CropBox` 仅设置显示区域（可「恢复完整页面」）或「永久裁掉框外内容」；永久裁剪保留原页尺寸参数至新页面。
  7. **逆页序编排**：所选范围内（默认全部）页面倒序重排；缩略图总览仍可继续拖拽微调。
  8. **双面文件单面扫描穿插成稿（交叉合并）**：两半穿插（整沓正面扫描完成后翻面扫描背面；可设「后半部分顺序相反」以恢复自然页序）与多堆轮转穿插（一次扫了 k 沓，2–12，可设第 2…k 沓逆序）；只调整页序，不改页面内容，执行后可撤销。
  9. **插入文件**：一次选择多个 PDF / OFD / Word / Excel / PPT / 图片 / 文本 / DXF / DWG 等文件，转换后按选择顺序把所有页面插入到文末、当前页之后、文首或指定页码之前；不改动来源文件。
- **阅读台全能编辑**（功能区新增「打字」「标亮」「编辑对象」「插入」「页面设置」）：
  - **打字**：先在页面上单击落点（显示蓝色光标），在底部浮动工具条中选择字体族（宋体 / 黑体 / 楷体 / 仿宋 / 微软雅黑 / 等线 / 西文三族）、字号、颜色、粗体 / 斜体 / 下划线、方向（0° / 90° / 180° / 270°）、对齐后写入；支持多行。
  - **修改文字**（5.3 的点击改字升级）：弹窗新增字体、粗体、斜体、下划线、方向选择；仍按背景色重绘删除旧字再写入，可留空删除。
  - **标亮**：在页面上按住左键拖出区域，支持高亮底色（6 种颜色与不透明度）、下划线、删除线；可连续标多处。
  - **编辑对象**：单击页面列出本页的图片、矢量图形（相邻路径合并）与文本块并显示蓝色虚线框；**点击文本块直接在页面上的浮动文本框内就地改字**（带出原文字、估计字号与颜色，可改字体 / 字号 / 颜色 / 粗体 / 斜体 / 下划线 / 对齐 / 方向，文字较多时自动向下扩展区域，留空即删除该文本块；`更多对象操作` 仍可删除 / 移动 / 复制）；点击图片或矢量图形可 **删除对象 / 移动对象（% 页宽高位移）/ 复制到新位置 / 用本地图片替换**；移动与复制会把对象以高清位图重绘写入工作副本。
- **界面入口**：阅读台与页面功能区新增按钮；Ctrl+K 命令面板新增「页面设置」「逆序 / 穿插成稿」「插入文件」「打字」「标亮」「编辑对象」六条命令；Service Worker 缓存升级为 `mohpdf-shell-5.5.1-r1`。
- **回归**：单元测试 79 项全部通过（原 63 项 + 新增 `tests/test_pageops_55.py` 16 项）；原 5.4 多标签 / 独立关闭 / 另存为中心 / 缩略图总览拖拽、5.2 合并台移除与右键菜单、5.3 改字与保真复制全部保留。

环境：Windows x64，系统已安装 Edge WebView2 Runtime（Windows 11 自带；Windows 10 通常随 Edge 安装）。随包带 Python 运行时与全部文档依赖；Office / CAD 入 PDF 继续按需使用本机 LibreOffice / LibreDWG。

## 2. 本轮修复与增强

### 2.1 真实 MOBI 解析修复
5.0 的 `_parse_mobi` 把 PalmDOC 记录 0 的 **14 字节**文件头结构按 16 字节切片解包，导致所有真实 .mobi / .azw3 报 `unpack requires a buffer of 14 bytes`。5.1 修正为 `r0[:14]`，并补充 GBK / Big5 / Shift-JIS / EUC-KR 编码回退。
本机真实电子书复测：**《三体 全三集》75 章 3.7 MB 直接解析，约 0.2 秒导入并进入阅读**；《Oreilly.mobi》《云海玉弓缘》《鲁迅全集》同样打开成功；含文字排版、页面分隔、中文章节标题。HUFF/CDIC 压缩的特殊 AZW3 变体会明确提示先转 EPUB/TXT。

### 2.2 统一拖放路由
新增 `ui/ingest.js` 作为所有拖放和文件选择的统一入口：按扩展名与当前工作区路由（书库内/外的 PDF 都进阅读台；MOBI 等在任何页面拖入都会进入书房并直接打开阅读）。`extensions.js` 在导入后自动打开新书；`actions.js` 在所有手动切换视图的路径里同步清理 `view-editorial`、`view-ebooks`、`view-tools`，避免多个视图同时处于 active。

### 2.3 地址记忆与地址簿
- 后台使用现有 `reading-state.json` 持久化 `desktop:last-session`：`{kind, docId/ebookId, page/chapter, tab, title, path}`；每 1.5 秒检查变更并在操作后 480ms 防抖写入。
- 启动时 `MohShell.restoreSession()` 自动恢复到上次 PDF 指定页、上次电子书章节与滚动位置，或上次工作区。
- 首页新增「地址簿」：读取 `/api/recent-locations`，列出 PDF 工作副本 / 原始路径与电子书原始路径 / 书库副本；支持一键重新打开与在资源管理器中定位。
- 通过系统命令行、原生路径输入或电子书路径导入时记录真实原始路径；浏览器拖放出于安全不暴露绝对路径时，记录本地工作副本 / 书库副本地址，仍可通过会话彻底恢复。

## 3. 独立模块一：编辑审校（离线确定性规则引擎）

位置：左侧导航「编辑」→「审校规则」。后端 `backend/editorial.py` + 数据 `backend/data/edit_rules.json`，前端 `ui/editorial.js` / `editorial.css`，与 PDF / 阅读业务隔离，不修改原稿。

- **完整嵌入 edit-template-cli 0.3.0（`tpl review rules`）253 条规则**：244 条正则 + U04/U08 两条等价改写 + P15–P18、S01、S03、S04 七条函数规则；全部可执行，10 个类别，覆盖 9 项标准 / 规范。
- **额外实现 5 条文档体例检查 D01–D05**：标题层级跳跃、图表编号重复、正文引用图表未找到题注、章节编号形式混用、重复段落。
- **审校对象**：当前 PDF 最新工作副本、本地书库电子书（遍历全部章节并去除 HTML 标签）或粘贴的 Markdown / 纯文本 / 网页正文。
- **问题清单**：规则编号、级别（差错 / 疑误 / 提示）、位置（页码 / 章节 / 行）、上下文高亮、改法提示、依据标准；可按级别、类别和关键词筛选；当前 PDF 问题可点「定位原文」跳回对应页。
- **差错折算**：按《图书质量管理规定》对数字用法（上限 1）、量和单位（上限 3）、中英混排（上限 1.5）及同错字重复进行封顶折算，给出差错率与质量结论。
- **安全修订稿**：只自动处理确定性错字、异形词、规范术语、全半角、部分标点空格、单位和百分数写法；展示改动对比与修订前后分数，可一键复制；不自动写回 PDF。
- **审校报告**：保存 Markdown + JSON 到导出目录，包含结论、分类统计、逐条问题与依据；可在界面中定位报告位置。
- **规则目录**：弹窗展示全部 253 条规则，可按标题、编号、关键词即时搜索。
- 规则源 JSON 说明：`backend/data/edit_rules.json` 记录来源 `edit-template-cli 0.3.0 / tpl review rules`；其中 P03 规则修正了原正则会把合法中文省略号「……」误报的问题。

## 4. 独立模块二：AI 智编（本机模型 + 远程 API）

位置：左侧导航「编辑」→「AI 智编」。后端 `backend/ai.py`。

- **本机模型**：并发探测 `127.0.0.1` 上的 Strata 按需代理（8090 / 8080，`/v1/models`）、Ollama（11434）、LM Studio（1234）；自动选择在线端点与首选对话模型（本机优先 `qwen4-35b-a3b-compact`）。本机推理不发文稿离开机器。
- **远程模型**：任意 OpenAI 兼容 `/v1/chat/completions` API，内置 DeepSeek、OpenAI、OpenRouter 与自定义预设；填写 `base_url`、模型名与 API Key，提供「保存默认」「测试连接」。
- **安全与体验**：API Key 只写在本机 `ai/settings.json`，GET 状态只返回 `has_key / key_hint`，不写入日志、不回显到页面；本机调用强制 `reasoning_effort=none`，服务端不支持时自动去掉字段重试；首次冷启动约 10–60 秒，界面有明确等待提示。
- **七个任务**：润色文稿、提炼摘要、审读意见、扩写内容、续写后文、标题建议、自定义指令；可补充要求。输入支持直接粘贴或一键提取当前 PDF / 电子书正文（最多 16000 字，避免本地上下文溢出）。
- **输出不自动回写**：模型结果单独显示，可复制使用，不会悄悄修改 PDF 或电子书；内置出版编校系统提示，要求保留事实、数字与引文。

## 5. 沿用 5.0 / 4.0 的完整能力

独立原生窗口、自定义标题栏与窗口控制、竖向八工作模式、首页案卷台、纸感七工坊、命令面板 Ctrl+K（现 20 条命令）、沉浸阅读 Ctrl+Shift+F、侧栏折叠 Ctrl+Shift+B；PDF 阅读选字复制 / 页面编辑 / 撤销与多版本、无损极限压缩、翻译、电子书书架、全部格式互转、合并组装、对比标注、OCR、打印、性能调度、全文搜索、属性、页码与无损瘦身继续保留。

关键修复（沿用 5.0）：
- Windows 页面渲染与工作副本 `os.replace` 瞬时冲突时重试最多 4 秒，叠加文字不再因 WinError 5 失败。
- 中文安装路径下引擎临时目录多候选 ASCII 回退；打包后统一 Medium 完整性标签，避免低完整性标签导致 Python / LibreOffice 无法写 TEMP。

## 6. 源码结构与重新编译

- `desktop/NativeHost.cs` - 原生 WinForms + WebView2 宿主（5.8.2，含 HTML/TSV/PNG 剪贴板桥，单实例 IPC `MOHPDF_INSTANCE_SUFFIX` 可供隔离测试）。
- `ui/desktop.css`、`shell.js` - 5.0/5.1 视觉与原生壳；`shell.js` 增地址簿与会话记忆。
- `ui/editorial.js`、`editorial.css`、`ingest.js` - 编辑审校 / AI 智编模块与统一拖放入口。
- `ui/merge-tools.js`、`merge.css` - 5.2 合并组装台来源管理、右键菜单、清空与恢复、窄窗三栏适配。
- `ui/richcopy.js`、`richcopy.css`、`backend/richcopy.py` - 5.3 表格保真复制、框选表格/图片复制、PDF 文字直接修改。
- `ui/workspace54.js`、`workspace54.css`、`backend/adapters.py::export_version` - 5.4 文件标签栏、保存另存为中心、全页缩略图总览拖拽排序、增强移除按钮。
- `ui/page-setup.js`、`page-setup.css`、`backend/pageops.py`、`backend/ofd.py`、`backend/_vendor/` - 5.5 页面设置面板、阅读台全能编辑、OFD 读写及其纯 Python 依赖。
- `tests/test_pageops_55.py` - 5.5 新增 16 项单元测试（页码 / 页眉页脚 / 水印增删 / 背景 / 大小 / 裁剪 / 逆序穿插 / 插入文件 / 对象操作 / 文本块就地编辑 / 标亮 / 富文本改字 / OFD 往返 / HTTP API）。
- `backend/ebooks.py` - 5.3 HUFF/CDIC 解码、EPUB 加密提示与容错恢复；`tests/test_richcopy_formats.py` 新增 8 项测试（总计 62 项）。
- `backend/editorial.py`、`backend/ai.py`、`backend/data/edit_rules.json` - 独立后端模块。
- `backend/ebooks.py` - MOBI 头修复、编码回退与 `source_path` 记录。
- `scripts/native51-e2e.mjs`、`scripts/cdp.mjs`、`scripts/drag.mjs` - 真实 WebView2 端到端脚本（含真实文件投放、本机模型与远程兼容 API 模拟）。
- `tests/test_editorial_ai.py` - 新增 13 项单元测试；原 41 项全保留。
- `backend/tooldiscovery.py`、`backend/ocr.py`、`backend/batch.py`、`ui/batch6.js`、`ui/batch6.css` - 6.0 新增；`ui/i18n.js` 升级为多语言引擎 2.0；`backend/compressors.py`、`toolkit.py`、`layout.py`、`adapters.py`、`server.py` 接入新管线；`tests/test_v6.py` 增 7 项集成回归。
- `backend/cad.py`、`backend/cad_plot.py`、`ui/cad.js`、`ui/cad.css`、`tests/test_cad_61.py`、`scripts/native61-e2e.mjs` - 6.1 CAD 图纸台、批量出图与系统语言默认；`backend/tooldiscovery.py` 扩展 LibreDWG 写出器发现；`vendor/libredwg` 与 `vendor/libredwg-write` 随包；`ui/i18n.js`、`ui/i18n.extra.js` 增加 `auto` 系统语言与 CAD 词条。
- `backend/cad_tools.py`、`tests/test_cad_tools_62.py`、`scripts/native62-e2e.mjs` - 6.2 深度 CAD / 建筑工具箱（86 命令注册表、几何修改算法、参数化建筑/场地生成器、HTTP 工具路由）；`ui/cad.js`、`ui/cad.css` 增加可搜索工具箱与动态参数表单。
- `backend/cad3d.py`、`backend/cad_vision.py`、`backend/cad_cli.py`、`tests/test_cad63.py`、`scripts/native63-e2e.mjs` - 6.3 2D→3D 体量/导出、照片/视频矢量化、手机点击测量、建筑工程 CLI 识图/清单/比对；`ui/cad.js`、`ui/cad.css` 增加 3D 查看器、现场测量、建筑 CLI 面板。
- `backend/cad_boq.py`、`ui/cad-office.js`、`ui/cad-office.css`、`tests/test_cad_boq_64.py`、`scripts/native64-e2e.mjs` - 6.4 工程量清单 Excel/导入对比/设计说明 Word 办公输出层；`backend/cad_tools.py` 工具注册表增加 `mutates` 只读标记，`backend/cad.py` 只读命令免快照。

在工程根目录（`墨衡PDF`）执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\v5\build.ps1
```

输出：`release-v5.5\墨衡PDF5.5.0\墨衡PDF.exe`、`release-v5.5\MohengPDF-5.8.2-Windows-x64.zip`、SHA-256 sidecar 与 `BUILD_REPORT.json`。脚本执行 WebView2 SDK 缓存、`csc` 编译、组装运行时、后端与 OFD 依赖、规则数据、Medium 完整性标签、项目证书 SHA-256 + RFC3161 时间戳签名与压缩。

单元测试（在 `v5` 目录）：

```powershell
& '<runtime>\python.exe' -m unittest discover -s tests -v
```

真实窗口回归（先用 `MOHPDF_WEBVIEW_DEBUG_PORT` 启动 5.5 原生窗口；5.1 完整回归脚本 `scripts/native51-e2e.mjs`、5.2 合并台专项 `scripts/native52-e2e.mjs`、5.3 保真复制 / 改字 / 格式专项 `scripts/native53-e2e.mjs`、5.4 标签 / 另存 / 总览专项 `scripts/native54-e2e.mjs` 均保留；5.5 页面设置 / OFD / 编辑专项 `scripts/native55-e2e.mjs`）：

```powershell
node .\scripts\native51-e2e.mjs --port 9336 --pdf "<stage>\app\samples\sample.pdf" --mobi "<本机真实.mobi>" --export "<输出.txt>" --shots ".\shots" --report ".\.build\native51-e2e-report.json"
```

## 7. 数据与边界

- 数据目录：`%LOCALAPPDATA%\MohPDF\v5`（文档、电子书、阅读记忆、`ai/settings.json`、导出）；不可写时回退到安装目录 `app\runtime-data`。WebView2 资料在 `...\v5\webview2`。
- 4.0 的 `%LOCALAPPDATA%\MohPDF\v2` 保持不动；5.0 / 5.1 / 5.2 共用 v5 数据根，按单实例互斥避免同时写入。测试可用 `MOHPDF_V5_DATA` / `MOHPDF_HOST_DATA` / `MOHPDF_WEBVIEW_DATA` / `MOHPDF_INSTANCE_SUFFIX` 完全隔离。
- 翻译默认 MyMemory 等在线提供商只发送用户主动提交的文本；AI 远程 API 仅发送当前输入框文稿与指令，选择前请自行留意敏感内容；本机模型默认不出本机。
- 仍不包含：批注云同步、证书签名 PKI、印刷专色分色、PDF→DWG 写出；HUFF/CDIC 压缩的 AZW3 变体需先转 EPUB/TXT。OCR 结果建议人工校对；编辑规则只做字面与体例确定性检查，不替代人工终审。对象「移动 / 复制」与「打字 / 改字」以位图或嵌入字体叠加写入当前工作副本，原始 PDF 矢量对象结构保持不变，原稿与历史版本仍可回溯。OFD 导出为逐页保真图像封装（不保留可选文字层）；OFD 导入的版式保真度取决于 easyofd 对原文件特性的支持。
- 许可：墨衡 PDF 自有源码采用 **Apache License 2.0**（见 `LICENSE` 与 `NOTICE`）；第三方组件按各自许可证使用且不纳入 Apache 2.0 再授权，详见 `THIRD_PARTY_NOTICES.md` 与 `licenses/`。公开源码仓库不包含预编译第三方二进制与 `release-*` 发行包。代码签名证书为项目自签名证书；便携发行包中的第三方运行时按各自许可随包提供。
