/* 墨衡 PDF 内置示例扩展：后端统计接口 */
(function () {
  'use strict';
  if (!window.MohExtensions) return;
  window.MohExtensions.register({
    id: 'sample-backend-stats',
    name: '示例：后端统计接口',
    commands: [
      {
        id: 'stats', title: '后端扩展统计（/api/ext/sample-backend-stats/stats）', hint: '示例前后端扩展：调用扩展自带的后端路由', group: '扩展',
        run: async function (ctx) {
          const d = ctx.doc();
          if (!d) { ctx.toast('请先打开文档', 'error'); return; }
          const res = await ctx.api('/api/ext/sample-backend-stats/stats?doc_id=' + encodeURIComponent(d.id));
          ctx.modal('后端扩展统计', '<p>扩展：<b>' + ctx.esc(res.ext) + '</b>（后端 Python 路由返回）</p><p>文档：<b>' + ctx.esc(res.title) + '</b></p><p>页数：' + res.pages + ' · 版本：v' + res.version + ' · 可编辑文本块：' + res.text_blocks + ' 个（第 1 页）</p><p class="muted">这个结果由扩展自带的 backend.py 生成，说明扩展可以自由增加自己的后端逻辑。</p>');
        }
      }
    ],
    ribbon: [
      { suiteTab: 'home', label: '后端统计', icon: 'engine', title: '示例前后端扩展：调用扩展自定义后端路由', command: 'stats' }
    ],
    ui: {
      title: '示例：后端统计接口',
      render: function (el, ctx) {
        el.innerHTML = '<div class="suite-card"><h2>示例前后端扩展</h2><p>manifest.json 声明 <code>backend: backend.py</code>；backend.py 的 <code>register(api)</code> 用 <code>api.route("GET", "stats", handler)</code> 注册了 <code>/api/ext/sample-backend-stats/stats</code>。前端 main.js 调用它并展示结果。</p><div class="suite-actions"><button type="button" class="btn primary" data-ext-command="sample-backend-stats:stats">调用扩展后端</button></div></div>';
      }
    }
  });
})();
