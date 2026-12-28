# 墨衡 PDF 扩展开发指南（5.8+）

墨衡 PDF 支持**程序扩展**：安装一个本地扩展包即可为程序增加前端命令（进入 Ctrl+K 命令面板）、套件工作区功能区按钮、自定义界面面板，以及可选的 Python 后端路由（`/api/ext/<id>/…`）。

## 1. 扩展包结构

扩展是一个文件夹（或打包成的 `.zip`）：

```
my-ext/
  manifest.json      # 必需：扩展元信息
  main.js            # 前端入口（manifest.main 指向的文件）
  backend.py         # 可选后端（manifest.backend 指向；需定义 register(api)）
  README.md          # 说明（可选）
```

### manifest.json

```json
{
  "id": "my-ext",
  "name": "我的扩展",
  "version": "1.0.0",
  "description": "这个扩展做什么",
  "author": "你的名字",
  "main": "main.js",
  "backend": "backend.py",
  "icon": "spark",
  "suiteTab": "home"
}
```

- `id`：2–41 位小写字母、数字、`-`、`_`，以字母或数字开头；安装后以其为目录名。
- `main` / `backend`：相对于扩展目录的路径；后端可省略。
- `icon`：功能按钮图标名（spark / engine / text / scan / layers 等）。
- `suiteTab`：ribbon 按钮默认挂到的套件标签（home / manage / …）。

## 2. 前端入口 main.js

```js
(function () {
  'use strict';
  if (!window.MohExtensions) return;
  window.MohExtensions.register({
    id: 'my-ext',
    name: '我的扩展',
    commands: [
      {
        id: 'hello', title: '我的命令', hint: '命令面板里显示的说明', group: '扩展',
        run: async function (ctx) {
          var d = ctx.doc();                       // 当前文档（可能为 null）
          if (!d) { ctx.toast('请先打开文档', 'error'); return; }
          var res = await ctx.api('/api/ext/my-ext/stats?doc_id=' + encodeURIComponent(d.id)); // 可选后端
          ctx.modal('我的扩展', '<p>页数：' + res.pages + '</p>');
        }
      }
    ],
    ribbon: [
      { suiteTab: 'home', label: '我的按钮', icon: 'spark', command: 'hello', title: '鼠标悬停提示' }
    ],
    ui: {
      title: '我的界面',
      render: function (el, ctx) {
        el.innerHTML = '<div class="suite-card"><h2>自定义界面</h2><p>当前文档：' + ctx.esc(ctx.doc() ? ctx.doc().title : '未打开') + '</p></div>';
      }
    },
    hooks: {
      'doc.opened': function (ctx) { /* 文档打开后触发 */ }
    }
  });
})();
```

### 注册内容

| 字段 | 作用 |
|---|---|
| `id` / `name` | 必须与 manifest 对应（`name` 可覆盖） |
| `commands` | `[{id,title,hint,icon,keys,run(ctx)}]`；每个命令自动加入 Ctrl+K 命令面板「扩展 · 名称」分组并带「打开扩展界面」入口 |
| `ribbon` | `[{suiteTab,label,icon,command,title}]`；在套件工作区对应标签的功能区末尾追加按钮，点击运行同扩展内的 `command` |
| `ui` | `{title, render(el, ctx)}`；在扩展管理器点「打开扩展界面」时在弹窗中渲染；`el` 为容器 div |
| `hooks` | 目前支持 `'doc.opened'(ctx)`，在通过 `adoptDoc` 打开/切换文档后触发 |

### 回调上下文 ctx

| 成员 | 说明 |
|---|---|
| `ctx.doc()` | 返回当前文档（`state.doc`，未打开为 null） |
| `ctx.state` | 应用状态（只读查看；修改请通过公开 API） |
| `ctx.api(url, opts)` | 调用本机后端（`opts` 同全局 `api`：`{method, body, raw}`），可调用 `/api/ext/<id>/…` |
| `ctx.toast(msg, type)` | 右下角提示 |
| `ctx.modal(title, html)` / `ctx.closeModal()` | 显示 / 关闭弹窗 |
| `ctx.esc(s)` / `ctx.fmtBytes(n)` | HTML 转义 / 字节格式化 |
| `ctx.revealPath(path)` | 在系统资源管理器中定位文件 |
| `ctx.openDoc(id)` / `ctx.openPath(path)` / `ctx.switchTab(tab)` / `ctx.goPage(n)` | 打开文档 / 路径、切换工作区、跳页 |
| `ctx.run('extId:cmdId')` | 调用（同扩展或其它已加载扩展的）命令 |

## 3. 后端入口 backend.py（可选）

```python
def register(api):
    @api.route("GET", "stats", "返回页数、版本")
    def stats(ctx):
        # ctx: {"store": DocumentStore, "app": App, "query": dict[str, list[str]], "body": dict, "headers": {...}, "ext_id": "my-ext"}
        doc_id = (ctx["query"].get("doc_id") or [""])[0]
        info = ctx["store"].info(doc_id)
        return {"ok": True, "pages": info["page_count"], "version": info["current_version"]}
```

- 路由路径自动挂载为 `GET /api/ext/my-ext/stats`；`handler(ctx)` 返回可 JSON 序列化的 dict（或 `(status, dict)`）。
- `ctx["store"]` 可直接使用 `open_external` / `opened` / `mutate` / `exports_dir` 等 DocumentStore 方法，或调用 `ctx["app"]` 的其它服务。
- 也支持直接传 handler：`api.route("POST", "run", my_handler)`。
- 扩展停用后：前端脚本不再加载、后端路由立即 404；后端模块带文件 mtime 缓存，修改 `backend.py` 后重载扩展即可生效。

## 4. 安装、启用与开发流程

在程序里打开 **文件 → 扩展** 或 **套件 → 扩展**（也可 Ctrl+K 搜「扩展管理」）：

1. **新建扩展**：填写 id / 名称 / 描述，选择「仅前端」或「前后端」模板 → 程序在用户扩展目录生成 `manifest.json`、`main.js`（前后端还含 `backend.py`）等文件并打开所在文件夹。
2. 用任意编辑器修改文件，保存后回到扩展页点 **重载扩展**。
3. **启用 / 停用**：停用后命令从命令面板移除、按钮从功能区移除、后端路由不可用。
4. **安装扩展 ZIP**：把扩展文件夹打成 ZIP（manifest.json 可在根目录或单一顶层目录）上传安装。
5. **卸载**：仅用户扩展可卸载；内置扩展可停用或用同 id 用户扩展覆盖。

目录位置：

- 内置扩展：`<安装目录>/app/extensions/`（随发行包分发，只读参考）
- 用户扩展：`<数据目录>/extensions/<id>/`（`%LOCALAPPDATA%\MohPDF\v5\extensions`，或以 `MOHPDF_V5_DATA` 指定）
- 启停状态：`<数据目录>/extensions-state.json`

## 5. 内置示例

| 扩展 | 说明 |
|---|---|
| `sample-page-report`（示例：文档概览） | 纯前端：注册命令、首页/文档管理功能区按钮、自定义界面；显示当前文档页数、版本、目录与统计 |
| `sample-backend-stats`（示例：后端统计接口） | 前后端：`backend.py` 注册 `/api/ext/sample-backend-stats/stats`，前端按钮调用后显示后端返回的页数、版本与首面可编辑文本块数量 |

## 6. 安全与边界

- 扩展是运行在本机的本地代码（前端 JavaScript 与可选 Python），拥有与程序相同的本地能力；请只安装、启用来源可信的扩展。
- 安装 ZIP 时会校验：`manifest.json` 存在且合法、id 合法、路径穿越（`..`）拒绝、解压总量 20 MB 上限、单文件读取限制在扩展目录内。
- 扩展前端脚本由 `/api/extensions/<id>/file/<相对路径>` 提供，只读该扩展目录内的文件。
- 内置扩展不可删除；可停用。

## 7. 相关接口

- `GET /api/extensions`：列出扩展（含启用状态、来源、路径）
- `POST /api/extensions/install {path}`：安装已上传到暂存区的 ZIP（可先 `POST /api/uploads?name=x.zip` 原始字节上传）
- `POST /api/extensions/toggle {id, enabled}`
- `POST /api/extensions/remove {id}`
- `POST /api/extensions/create {id, name, description, template:"frontend"|"fullstack"}`
- `GET /api/extensions/<id>/file/<relpath>`：前端资源（JS/CSS/JSON/图片等）
- `GET|POST /api/ext/<id>/<subpath>`：后端扩展注册的路由
