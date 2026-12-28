# 墨衡 PDF 5.2 · 合并组装台修复验收

验收日期：2026-12-27（Asia/Shanghai）。最终哈希、签名、文件数与体积以 `release-v5.2/BUILD_REPORT.json` 和 `release-v5.2/FINAL_VERIFICATION.json` 为准。

## 1. 单元测试（54 项全部通过）

`unittest discover -s tests -v`：**Ran 54 tests … OK**（约 15 秒），日志 `v5/.build/unit-tests-v52.log`。5.2 只改界面文件、版本和构建输出，5.1 获得的 41 项原测试 + 13 项新增（MOBI / 编辑审校 / AI）保持通过。

## 2. 预览交互验证（1485×916，与用户截图同尺寸）

- 三栏布局测量：页面 `innerWidth=1485`、`document.scrollWidth=1485`；来源栏 272px，中间自适应，最终页序栏 `left=1137 / right=1467 / width=330`，右侧「清空页序」完整可见（`seqVisible=true`），不再被裁切。
- 添加来源：通过卡片切换 `sample.pdf / sample.docx / sample.png`；全选 4 页加入最终页序后，页序 4 页、计数同步、顶部与右侧清空按钮均启用。
- 顶部「清空页序」：点击后 `items=0 / seq-item=0`，来源仍 3 个、状态栏文档会话仍 3 份，Toast「已清空最终页序（4 页）；来源文档和已选页保留」，清空按钮自动禁用。
- 右键最终页序：菜单出现「移除选中（1 页）/ 清空全部最终页序 / 全选最终页序」；点击移除后 `items=3`、`selected=0`、菜单自动收起。
- 右键来源文件：菜单出现「移除来源《sample.docx（已转PDF）》/ 清空全部来源文档」；执行后来源 2 个、`state.docs` 仍 3 份、`removedIds=1`。
- 多选批量删除：勾选剩余 2 个来源卡片的复选框后「移除所选（2）」启用；执行后来源 0、最终页序 0、`removedIds=3`、`state.docs=3`，出现「恢复已移除（3）」空状态。
- 恢复 / 清空来源：恢复后来源回到 3 个；添加 1 页后再点「清空来源」→ 来源 0、页序 0、本地文档 3 份保留、Toast 显示已清空；再恢复仍正常。
- 右键来源页面：菜单出现「取消选择此页 / 清空当前文件已选页面」；执行「清空当前文件已选页面」后 `picked=0`，菜单关闭。
- 右键最终页序菜单的「清空全部最终页序」：执行后 `items=0`、来源 3 个保留、菜单关闭。

## 3. 真实原生窗口回归（5.2 最终 ZIP 全新解压，9 / 9 PASS）

脚本：`v5/scripts/native52-e2e.mjs`；报告：`v5/.build/native52-e2e-report.json`。从 `release-v5.2/verify-extracted/墨衡PDF5.2.0/墨衡PDF.exe` 启动，隔离数据目录与 `MOHPDF_INSTANCE_SUFFIX=-merge52`、`MOHPDF_WEBVIEW_DEBUG_PORT=9338`。

| # | 步骤 | 实测结果 |
|---|---|---|
| 1 | `native_v52_ready_and_open_three_sources` | 版本 5.2.0；打开 sample.pdf / sample.docx / sample.png；来源卡片 3、复选框 3、快速切换下拉存在 |
| 2 | `narrow_1485_layout_keeps_all_three_columns_visible` | WebView 真实视口模拟 1485×880：`scrollWidth=1485`，来源 272px、页序 330px、`seqRight=1467`，清空按钮 `clearVisible=true`；截图 `v52-native-merge-1485.png` |
| 3 | `add_pages_from_two_sources_and_clear_final_sequence` | 从 sample.pdf 加 4 页 + sample.docx 加 1 页 → `items=5 / seq=5 / sources=3`，清空按钮可用；点击顶部「清空页序」→ `items=0 / seq=0 / sources=3 / docs=3`，两处清空按钮均禁用，Toast 含「已清空最终页序（5 页）」 |
| 4 | `right_click_sequence_item_removes_selected_pages` | 右键第一个页序项（原生 WebView2）→ 菜单「最终页序」含移除选中 / 清空全部 / 全选；点击移除 → `items=3`、菜单消失 |
| 5 | `right_click_source_removes_single_source_only` | 右键 sample.docx 来源卡片 → 菜单含「移除来源《sample.docx（已转PDF）》」；执行 → 来源 2、`state.docs=3`、`removed=1`、页序 3 保持不变 |
| 6 | `select_multiple_sources_and_batch_delete_then_restore` | 勾选剩余 2 个来源 → `checked=2`、「移除所选」可用；批量移除 → 来源 0、items 0、`docsStill=3`、`removed=3`、空状态「恢复已移除（3）」；点击恢复后来源回到 3 |
| 7 | `clear_all_sources_and_restore_workflow` | 添加 1 页后点「清空来源」→ 来源 0、items 0、`docsStill=3`、`removed=3`、Toast 含「已清空 3 个来源文档」；恢复后来源回到 3 |
| 8 | `right_click_page_can_clear_picked_pages` | 选中 sample.pdf 全部 4 页；右键第一张来源页面 → 菜单「取消选择此页 / 清空当前文件已选页面」；点击后者 → `picked=0`、菜单关闭 |
| 9 | `merge_generation_still_works_after_management_operations` | 管理操作后重新选 sample.pdf 第 1 页 + sample.png 第 1 页生成「组装台回归合并」：`pages=2、version=1、totalDocs=4`，原来源文档仍在 |

截图：`v5/.shots/v52-native-merge-1485.png`、`v52-native-merge-context.png`、`v52-native-merge-cleared.png`；另有同尺寸预览实拍 `v52-merge-context-seq.png`。

## 4. 设计语义与边界

- **清空页序**（顶部功能区、右栏、右键菜单）：仅清空最终页序与选中状态，来源文件、来源已选页与本地文档会话保留。
- **清空来源 / 移除所选 / 移除来源**：仅从本次合并组装台来源列表移除，并级联移除这些来源已加入的最终页序；本地文档会话、原件与磁盘文件保留，可通过「恢复已移除」找回。
- **取消选择 / 清空已选**：只改变当前来源文件的已选页面，不影响其他来源与最终页序。
- 所有清空、移除按钮的状态（禁用/启用、数量、徽标、Badge、顶部功能区）在每次操作后同步重绘；修复了顶部「加入顺序」与清空按钮状态滞后的问题。
- 5.2 继续沿用 5.1 的 PDF/MOBI 拖放、地址记忆、编辑审校（253 条 tpl 规则 + 5 条文档体例）、本机/远程 AI 智编与原生窗口能力。
