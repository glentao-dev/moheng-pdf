/* 墨衡 PDF 内置示例扩展：文档概览 */
(function () {
  'use strict';
  if (!window.MohExtensions) return;
  window.MohExtensions.register({
    id: 'sample-page-report',
    name: '示例：文档概览',
    commands: [
      {
        id: 'overview', title: '文档概览（页数 / 版本 / 书签 / 目录）', hint: '示例扩展命令：显示当前文档的关键信息', group: '扩展',
        run: async function (ctx) {
          const d = ctx.doc();
          if (!d) { ctx.toast('请先打开文档', 'error'); return; }
          let extra = '';
          try {
            const ins = await ctx.api('/api/docs/' + d.id + '/tools/inspect');
            extra = '<p>文件大小：' + ctx.esc(ctx.fmtBytes(ins.size_bytes)) + ' · 图片 ' + ins.images + ' 张 · 链接 ' + ins.links + ' 个 · 书签 ' + ins.bookmarks + ' 条</p>';
          } catch (_) {}
          const toc = (d.toc || []).slice(0, 8).map(t => '<li>' + ctx.esc(t.title) + '（第 ' + t.page + ' 页）</li>').join('');
          ctx.modal('文档概览 · ' + d.title,
            '<p>文档：<b>' + ctx.esc(d.title) + '</b></p><p>页数：' + d.page_count + ' · 当前版本 v' + d.current_version + ' · 共 ' + ((d.versions || []).length) + ' 个版本 · ' + (d.dirty ? '有未保存修改' : '已保存') + '</p>' + extra +
            (toc ? '<p>书签目录（前 8 条）：</p><ul>' + toc + '</ul>' : '<p class="muted">暂无书签。</p>'));
        }
      }
    ],
    ribbon: [
      { suiteTab: 'home', label: '文档概览', icon: 'spark', title: '示例扩展：显示当前文档概览', command: 'overview' },
      { suiteTab: 'manage', label: '文档概览', icon: 'spark', title: '示例扩展：显示当前文档概览', command: 'overview' }
    ],
    ui: {
      title: '示例：文档概览',
      render: function (el, ctx) {
        const d = ctx.doc();
        el.innerHTML = '<div class="suite-card"><h2>示例扩展 · 文档概览</h2><p>这是内置示例扩展的自定义界面：它通过 <code>MohExtensions.register</code> 注册命令、阅读区按钮与面板。你可以在扩展目录修改 main.js，然后在扩展管理里点「重载扩展」。</p>' +
          (d ? '<div class="suite-kv"><span>文档</span><b>' + ctx.esc(d.title) + '</b><span>页数</span><b>' + d.page_count + '</b><span>版本</span><b>v' + d.current_version + '（共 ' + ((d.versions || []).length) + ' 个）</b><span>书签</span><b>' + ((d.toc || []).length) + ' 条</b></div>' : '<p>请先在阅读台打开一份文档。</p>') +
          '<div class="suite-actions"><button type="button" class="btn primary" data-ext-command="sample-page-report:overview">运行「文档概览」命令</button></div></div>';
      }
    }
  });
})();
