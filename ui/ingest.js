/* 墨衡 5.1 · 统一拖放入口
 * 无论拖到首页/阅读台/书库/转换/组装，都按文件类型正确分流：
 *   PDF/Office/CAD/图片 → 文档引擎；EPUB/MOBI/AZW3/FB2/CBZ → 本地书库并直接打开阅读。
 * 修复：在书库拖入 PDF 曾进入电子书接口而失败；.mobi 拖入其他页面曾进入文档上传接口而失败。
 */
(() => {
  'use strict';
  const EBOOK_ONLY = new Set(['.epub', '.mobi', '.azw', '.azw3', '.fb2', '.fbz', '.cbz']);
  const SHARED_TEXT = new Set(['.txt', '.md', '.markdown', '.html', '.htm', '.xhtml']);
  const DOC_FALLBACK = new Set(['.pdf', '.ofd', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp', '.rtf', '.csv', '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff', '.gif', '.svg', '.dxf', '.dwg']);
  const baseHandleFiles = window.handleFiles;

  function extOf(file) {
    const name = String(file && (file.name || file.path) || '');
    const m = name.match(/\.[^./\\]+$/);
    return m ? m[0].toLowerCase() : '';
  }
  function classify(files, context = 'read') {
    const docs = [], books = [], ignored = [];
    for (const file of Array.from(files || [])) {
      if (!file || !file.size) continue;
      const ext = extOf(file);
      if (EBOOK_ONLY.has(ext)) books.push(file);
      else if (SHARED_TEXT.has(ext)) (context === 'ebooks' ? books : docs).push(file);
      else if (ext === '.pdf' || DOC_FALLBACK.has(ext) || (Array.isArray(state.importExt) && state.importExt.includes(ext))) docs.push(file);
      else ignored.push(file);
    }
    return { docs, books, ignored };
  }

  async function handle(files, context = 'read') {
    if (!window.MohShell) return baseHandleFiles.call(window, files, context);
    const { docs, books, ignored } = classify(files, context);
    if (!docs.length && !books.length) {
      const names = Array.from(files || []).map(f => f && f.name).filter(Boolean).join('、') || '该文件';
      toast(`暂不支持此文件类型：${names}`, 'error', 5200);
      return;
    }
    if (docs.length) {
      await baseHandleFiles.call(window, docs, context === 'ebooks' ? 'read' : context);
    }
    if (books.length) {
      if (state.tab !== 'ebooks') switchTab('ebooks');
      if (window.MohExt && window.MohExt.importFiles) await window.MohExt.importFiles(books, { autoOpen: true });
      else toast('电子书模块尚未就绪，请稍后重试', 'error');
    }
    if (ignored.length) toast(`已跳过不支持的文件：${ignored.map(f => f.name).join('、')}`, 'error', 5200);
  }

  window.handleFiles = function (files, context) { return window.MohIngest.handle(files, context || 'read'); };
  window.MohIngest = { handle, classify, extOf, baseHandleFiles, ebookOnlyExtensions: Array.from(EBOOK_ONLY), mixedExtensions: Array.from(SHARED_TEXT) };
})();
