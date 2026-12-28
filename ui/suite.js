/* 墨衡 PDF 5.7 · 全能套件工作区
 * 对应截图的各功能分区：主页 / 编辑 / 转换 / 页面管理 / 注释 / 视图 / 表单 / 保护 / 电子签章 / 共享 /
 * 辅助工具 / 文档管理 / 录屏 / 论文工具 / 帮助 / AI 助手 / 格式。
 * 复用已有能力（页面设置 / 打字 / 标亮 / 编辑对象 / 文件中心 / 转换 / 审校 / 打印等），
 * 新增能力调用 /api/suite/... 自有后端（批注、表单、保护、签章、辅助、文档管理、录屏、查重等）。
 */
(() => {
  'use strict';
  const $w = s => document.querySelector(s);
  const escA = s => esc(String(s ?? ''));
  const TABS = [
    ['home', '主页', 'home'], ['edit', '编辑', 'edit'], ['convert', '转换', 'export'], ['pages', '页面管理', 'pages'],
    ['annot', '注释', 'edit'], ['view', '视图', 'fit'], ['form', '表单', 'text'], ['protect', '保护', 'shield'],
    ['sign', '电子签章', 'path'], ['share', '共享', 'share'], ['access', '辅助工具', 'layers'], ['manage', '文档管理', 'folder'],
    ['record', '录屏', 'image'], ['thesis', '论文工具', 'scan'], ['help', '帮助', 'info'], ['ai', 'AI 助手', 'spark'], ['format', '格式', 'text']
    , ['ext', '扩展', 'spark']
  ];
  const st = { tab: 'home', annotations: null, fields: null, access: null, imagesAlt: null, recs: null, thesisHist: null, radar: null, about: null, thesisResult: null, formatPaint: null };
  const d = () => state.doc;
  function needDoc() { if (!state.doc) { toast('请先打开文档', 'error'); return false; } return true; }
  async function suiteApi(sub, method = 'POST', body) { return api(`/api/suite/docs/${state.doc.id}/${sub}`, { method, body }); }
  async function afterDoc(res, fallbackMsg) {
    if (res && res.document) acceptInfo(res.document);
    const m = (res && res.message) || fallbackMsg; if (m) toast(m, 'ok', 4200);
  }
  function mb(...parts) { return parts.join(''); }
  const AB = (icoName, label, action, extra = '') => `<button class="rib-btn" data-action="${action}" ${extra} title="${escA(label)}">${ico(icoName)}<span>${escA(label)}</span></button>`;
  const SB = (icoName, label, act, extra = '', cls = '') => `<button class="rib-btn ${cls}" data-suite-act="${act}" ${extra} title="${escA(label)}">${ico(icoName)}<span>${escA(label)}</span></button>`;
  // 下拉菜单快捷构造（MohMenus 由 menu-kit.js 提供）
  const dd = (iconName, label, inner, cls = '') => window.MohMenus.dropdown(iconName, label, inner, cls);
  const mi = (label, attrs, iconName = 'spark') => window.MohMenus.item(label, attrs, iconName);
  const msep = () => window.MohMenus.sep();
  const RIB = {};
  RIB.home = () => {
    const textMenu = mi('修改文字（点击文字替换）', 'data-action="edit-text-start"', 'edit') + mi('编辑对象（文本块 / 图片 / 图形）', 'data-action="object-edit-start"', 'layers') + mi('打字（落点输入带样式文字）', 'data-action="type-text-start"', 'text') + mi('在页面上添加图像…', 'data-suite-act="image-add"', 'image') + mi('添加矩形标注', 'data-suite-act="annot-add" data-kind="rectangle"', 'select');
    const markMenu = mi('高亮', 'data-suite-act="annot-add" data-kind="highlight"', 'wand') + mi('下划线', 'data-suite-act="annot-add" data-kind="underline"', 'wand') + mi('删除线', 'data-suite-act="annot-add" data-kind="strikeout"', 'wand') + mi('波浪线', 'data-suite-act="annot-add" data-kind="squiggly"', 'wand') + mi('备注便签', 'data-suite-act="annot-add" data-kind="note"', 'text') + msep() + mi('清除全部注释', 'data-suite-act="annot-clear"', 'trash');
    const insertMenu = mi('插入文件（PDF / OFD / 办公文档 / 图片）…', 'data-suite-act="insert-open"', 'upload') + mi('页面设置：页码 / 页眉页脚 / 水印…', 'data-action="page-setup-open" data-section="numbers"', 'text') + mi('插入空白页', 'data-action="insert-blank"', 'plus');
    const ocrMenu = mi('OCR 识别当前页', 'data-action="run-ocr"', 'scan') + mi('优化扫描的 PDF', 'data-suite-act="action-scan"', 'spark') + mi('印制检查（分发副本）', 'data-suite-act="action-prepare"', 'layers') + mi('快速搜索文字', 'data-suite-act="tools-search"', 'scan');
    const outMenu = mi('保存 / 另存为…', 'data-action="open-save-center"', 'file') + mi('打印与打印机设置', 'data-fc-goto="print"', 'print') + mi('批量打印', 'data-fc-goto="batch"', 'print') + msep() + mi('导出 Word（DOCX）', 'data-action="quick-export" data-format="docx"', 'file') + mi('导出 OFD', 'data-suite-act="export-ofd"', 'export') + mi('转为图像型 PDF（Web 优化）', 'data-suite-act="action-web"', 'image');
    const toolMenu = mi('翻译助手', 'data-suite-act="translate"', 'path') + mi('朗读当前页', 'data-suite-act="read-aloud"', 'text') + mi('PDF 翻页录屏 GIF', 'data-suite-act="record-gif"', 'image') + mi('当前页截图', 'data-suite-act="snapshot"', 'image') + mi('参数统计', 'data-suite-act="stats"', 'layers');
    return `<div class="rib-group">${AB('select','选字复制','focus-select')}${dd('edit','文字编辑', textMenu, 'primary')}${dd('wand','标亮', markMenu)}${dd('text','插入', insertMenu)}</div><div class="rib-sep"></div><div class="rib-group">${dd('scan','识别', ocrMenu)}${dd('print','输出', outMenu)}${dd('path','工具', toolMenu)}</div>`;
  };
  RIB.edit = () => `<div class="rib-group">${AB('edit','编辑文本','edit-text-start')}${AB('layers','编辑对象','object-edit-start')}${AB('text','添加文本','type-text-start')}${SB('image','添加图像','image-add')}${SB('select','添加形状','annot-rectangle')}</div><div class="rib-sep"></div><div class="rib-group">${SB('edit','格式面板','goto-format')}${SB('text','书签','side-bookmark')}${SB('path','附件','side-attach')}${SB('layers','图像标注','goto-annot')}</div><div class="rib-sep"></div><div class="rib-group">${AB('merge','合并文件','set-tab','data-tab="merge"')}${SB('scan','拼写检查','editorial-review')}${SB('scan','搜索&替换','tools-search')}${SB('refresh','批量替换','editorial-review')}${SB('image','批量编辑','info-batch-edit')}${SB('refresh','智能优化','action-prepare')}</div><div class="rib-sep"></div><div class="rib-group">${SB('text','链接','info-link')}${SB('text','自动书签','auto-bookmark')}${SB('layers','音视频 / 3D','info-media')}${SB('text','文章框 / 流式','info-flow')}</div>`;
  RIB.convert = () => {
    const toMenu = mi('导出为 Word（DOCX）', 'data-action="quick-export" data-format="docx"', 'file') + mi('导出为图片（PNG）', 'data-action="quick-export" data-format="png"', 'image') + mi('导出为 HTML', 'data-action="quick-export" data-format="html"', 'file') + mi('导出为 CAD（DXF）', 'data-action="quick-export" data-format="dxf"', 'export') + mi('导出为 OFD', 'data-suite-act="export-ofd"', 'export') + mi('另存为 PDF…', 'data-action="save-as"', 'save') + msep() + mi('打开格式转换工作区…', 'data-action="set-tab" data-tab="convert"', 'export');
    const scanMenu = mi('OCR 识别当前页', 'data-action="run-ocr"', 'scan') + mi('优化扫描的 PDF', 'data-suite-act="action-scan"', 'spark') + mi('印制检查（分发副本）', 'data-suite-act="action-prepare"', 'layers');
    const makeMenu = mi('转为图像型 PDF（Web / 移动优化）', 'data-suite-act="action-web"', 'image') + mi('导出全部图像', 'data-action="quick-export" data-format="png"', 'image') + mi('插入空白页', 'data-action="insert-blank"', 'plus') + mi('合并组装台…', 'data-action="set-tab" data-tab="merge"', 'merge') + mi('插入文件（PDF / OFD / 文档 / 图片）…', 'data-suite-act="insert-open"', 'upload') + mi('另存为指定 PDF 版本（1.4–2.0 / PDF/A-2b）…', 'data-suite-act="pdf-version-open"', 'save');
    return `<div class="rib-group">${AB('export','转换工作区','set-tab','data-tab="convert"')}${dd('file','导出为', toMenu, 'primary')}${dd('scan','扫描识别', scanMenu)}${dd('layers','生成与合并', makeMenu)}<button class="rib-btn" data-action="batch-center-open" title="多个 PDF 批量压缩 / 版本归档 / PDF-A / OCR">${ico('spark')}<span>批量处理中心</span></button></div>`;
  };
  const pgBtn = (icoName, label, section) => AB(icoName, label, 'page-setup-open', `data-section="${section}"`);
  RIB.pages = () => {
    const editMenu = mi('插入空白页', 'data-action="insert-blank"', 'plus') + mi('删除所选页', 'data-action="delete-pages"', 'trash') + mi('提取所选页', 'data-action="extract-pages"', 'export') + mi('复制页', 'data-action="duplicate-pages"', 'copy') + mi('前移一页', 'data-action="move-page-up"', 'arrowLeft') + mi('后移一页', 'data-action="move-page-down"', 'arrowRight') + mi('右旋 90°', 'data-action="rotate-right"', 'rotateR');
    const orderMenu = mi('逆页序编排', 'data-action="page-setup-open" data-section="order"', 'move') + mi('双面单面扫描穿插成稿', 'data-action="page-setup-open" data-section="order"', 'merge') + mi('页面缩略图总览', 'data-action="set-tab" data-tab="pages"', 'layers') + mi('拆分 / 交换 / 替换说明', 'data-suite-act="info-page-split"', 'layers') + mi('合并组装台…', 'data-action="set-tab" data-tab="merge"', 'merge');
    const lookMenu = mi('页面大小', 'data-action="page-setup-open" data-section="size"', 'fit') + mi('裁剪页面', 'data-action="page-setup-open" data-section="crop"', 'select') + mi('水印', 'data-action="page-setup-open" data-section="watermark"', 'shield') + mi('背景', 'data-action="page-setup-open" data-section="background"', 'image') + mi('页眉页脚', 'data-action="page-setup-open" data-section="header"', 'text') + mi('页码 / 格式化页码', 'data-action="page-setup-open" data-section="numbers"', 'text') + mi('插入文件…', 'data-suite-act="insert-open"', 'upload') + mi('拼版 / 骑马钉小册子…', 'data-suite-act="impose-open"', 'layers');
    return `<div class="rib-group">${dd('plus','插入与删除', editMenu)}${dd('move','页序编排', orderMenu)}${dd('fit','页面外观', lookMenu, 'primary')}${SB('layers','扁平化','doc-flatten')}</div>`;
  };
  RIB.annot = () => {
    const k = (id, label, icon) => mi(label, `data-suite-act="annot-add" data-kind="${id}"`, icon);
    const markMenu = k('highlight','高亮','wand') + k('underline','下划线','wand') + k('strikeout','删除线','wand') + k('squiggly','波浪线','wand') + k('note','备注便签','text');
    const boxMenu = k('freetext','文本框','text') + k('typewriter','打字机','text') + k('stamp','图章式标注','shield');
    const drawMenu = k('line','直线','move') + k('arrow','箭头','move') + k('measure','测量距离','move') + k('rectangle','矩形','select') + k('ellipse','椭圆','select') + k('ink','手绘铅笔','edit');
    const outMenu = mi('导出注释 JSON', 'data-suite-act="annot-export" data-fmt="json"', 'export') + mi('导出注释 CSV 小结', 'data-suite-act="annot-export" data-fmt="csv"', 'export') + mi('清除全部注释', 'data-suite-act="annot-clear"', 'trash') + mi('搜索 & 高亮', 'data-suite-act="tools-search"', 'scan');
    return `<div class="rib-group">${dd('wand','文本标记', markMenu, 'primary')}${dd('text','文本框与印章', boxMenu)}${dd('select','绘图与测量', drawMenu)}${dd('export','注释小结', outMenu)}</div>`;
  };
  RIB.view = () => `<div class="rib-group">${SB('select','手型/选择','read-mode')}${AB('select','选字','focus-select')}${SB('fit','适配宽度','zoom-fit')}${SB('move','重排','reflow')}${SB('text','文本查看器','text-viewer')}</div><div class="rib-sep"></div><div class="rib-group">${AB('rotateR','旋转视图','rotate-right')}${SB('text','标尺','toggle-ruler')}${SB('move','自动滚动','toggle-autoscroll')}${SB('image','页面过渡','record-gif')}${SB('spark','助手','command-palette')}${SB('text','朗读','read-aloud')}</div><div class="rib-sep"></div><div class="rib-group">${AB('compare','比较','set-tab','data-tab="compare"')}${SB('layers','参数统计','stats')}${SB('refresh','视图设置','goto-theme')}${SB('layers','同步视图','info-sync-view')}</div>`;
  RIB.form = () => `<div class="rib-group">${['text','checkbox','radio','combobox','listbox','button'].map(([k,l]) => '').join('')}${SB('text','文本框','field-add','data-kind="text"')}${SB('check','复选框','field-add','data-kind="checkbox"')}${SB('check','单选按钮','field-add','data-kind="radio"')}${SB('text','下拉框','field-add','data-kind="combobox"')}${SB('text','列表框','field-add','data-kind="listbox"')}${SB('text','按钮','field-add','data-kind="button"')}</div><div class="rib-sep"></div><div class="rib-group">${SB('undo','重置表单','form-reset')}${SB('export','表单到工作表','form-csv')}${SB('layers','扁平化表单','form-flatten')}${SB('spark','自动识别表单','info-form-auto')}${SB('text','设计助手 / XFA','info-form-design')}</div>`;
  RIB.protect = () => `<div class="rib-group">${SB('shield','标记为密文','redact-mark')}${SB('image','马赛克','mosaic')}${SB('check','应用密文','redact-apply')}${SB('close','清除密文标记','redact-clear')}</div><div class="rib-sep"></div><div class="rib-group">${SB('shield','加密副本','encrypt')}${SB('undo','解密副本','decrypt')}${SB('shield','批量加密','batch-encrypt')}${SB('shield','移除密码','decrypt')}${SB('shield','限制访问权限','encrypt')}</div><div class="rib-sep"></div><div class="rib-group">${SB('edit','签名&认证','goto-sign')}${SB('check','验证签名域','sign-list')}${SB('clock','时间戳文档','info-timestamp')}</div>`;
  RIB.sign = () => `<div class="rib-group">${SB('edit','文字签名','sign-text')}${SB('image','图片签名','sign-image')}${SB('shield','骑缝章','sign-seam')}${SB('image','图片骑缝章','sign-seam-image')}${SB('layers','批量签署','sign-batch')}${SB('check','签署记录','sign-list')}</div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-suite-act="info-cloud-sign" title="对外/对内/邀请签署需云端服务">${ico('path')}<span>对外 / 对内签署</span></button><button class="rib-btn" data-suite-act="info-cloud-sign" title="需云端骑缝章流程">${ico('refresh')}<span>签章流程 / 报告</span></button><button class="rib-btn" data-suite-act="info-cloud-sign" title="企业认证需云端服务">${ico('shield')}<span>企业认证 / 管理</span></button></div>`;
  RIB.share = () => `<div class="rib-group">${SB('path','邮件发送','share-mail')}${SB('folder','共享协作','share-export')}${SB('copy','复制文件路径','copy-path')}${SB('export','导出共享副本','share-export')}</div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-suite-act="info-connector" title="需 OneNote / SharePoint / iManage 等外部服务">${ico('layers')}<span>OneNote / SharePoint</span></button><button class="rib-btn" data-suite-act="info-connector" title="需配置审阅服务">${ico('refresh')}<span>共享 / 邮件审阅</span></button><button class="rib-btn" data-suite-act="info-connector" title="需 iManage / eDOCS 连接器">${ico('folder')}<span>iManage / eDOCS</span></button></div>`;
  RIB.access = () => `<div class="rib-group">${SB('check','自动添加标签','access-tags')}${SB('check','完整检查','access-report')}${SB('export','辅助功能报告','access-export')}${SB('image','设置替代文本','alt-text')}</div><div class="rib-sep"></div><div class="rib-group"><button class="rib-btn" data-suite-act="info-access-extra" title="高级阅读顺序 / 区域 / MathML 需结构化标签编辑器">${ico('layers')}<span>阅读顺序 / 区域</span></button><button class="rib-btn" data-suite-act="info-access-extra" title="公式转换为 MathML 需识别公式结构">${ico('text')}<span>公式转 MathML</span></button><button class="rib-btn" data-suite-act="info-access-extra" title="设置助手 / 阅读选项">${ico('edit')}<span>设置助手 / 阅读选项</span></button></div>`;
  RIB.manage = () => `<div class="rib-group">${SB('scan','文档雷达','manage-radar')}${SB('text','标签 / 分类 / 星标 / 文件柜','profile-edit')}${SB('text','发票管理','goto-invoice')}${SB('text','生成报销单','expense')}${SB('text','票据打印','goto-invoice')}${SB('edit','批量重命名','rename-modal')}</div>`;
  RIB.record = () => `<div class="rib-group">${SB('image','PDF 录屏','record-gif')}${SB('image','屏幕录制','record-gif')}${SB('image','页面截图','snapshot')}${SB('text','录音','info-record-audio')}${SB('refresh','录制列表','record-list')}${SB('refresh','PDF 翻页 GIF','record-gif')}</div>`;
  RIB.thesis = () => `<div class="rib-group">${SB('scan','论文查重','plagiarism')}${SB('clock','查重历史','thesis-history')}${SB('text','朗读论文','read-aloud')}</div>`;
  RIB.help = () => `<div class="rib-group">${SB('text','用户手册 / 帮助中心','help-manual')}${SB('text','命令行帮助','help-cli')}${SB('info','发表想法','help-feedback')}${SB('text','在线教程','help-manual')}${SB('layers','插件管理 / 插件商店','plugins')}${SB('check','设置默认 PDF 阅读器','default-reader')}${SB('info','关于墨衡 PDF','about')}${SB('shield','授权说明','help-license')}</div>`;
  RIB.ai = () => `<div class="rib-group">${SB('spark','AI 聊天 / 智编','ai-chat')}${SB('spark','翻译文档','translate')}${SB('text','朗读文档','read-aloud')}${SB('scan','AI 内容检测 / 审校','editorial-review')}${SB('spark','AI 总结','ai-summary')}${SB('spark','AI 生成 PPT','ai-ppt')}${SB('engine','AI 设置','ai-settings')}</div>`;
  RIB.format = () => `<div class="rib-group">${SB('text','加粗','fmt-opt','data-fmt="bold"')}${SB('text','斜体','fmt-opt','data-fmt="italic"')}${SB('text','下划线','fmt-opt','data-fmt="underline"')}${SB('text','删除线','fmt-opt','data-fmt="strikeout"')}${SB('text','上标','fmt-opt','data-fmt="sup"')}${SB('text','下标','fmt-opt','data-fmt="sub"')}</div><div class="rib-sep"></div><div class="rib-group">${SB('text','左对齐','fmt-align','data-align="left"')}${SB('text','居中','fmt-align','data-align="center"')}${SB('text','右对齐','fmt-align','data-align="right"')}${SB('text','两端对齐','fmt-align','data-align="justify"')}</div><div class="rib-sep"></div><div class="rib-group">${SB('move','行距 / 字距','fmt-adv')}${SB('edit','打开格式面板','fmt-open')}${SB('edit','格式刷','fmt-painter')}</div>`;
  RIB.ext = () => `<div class="rib-group"><button class="rib-btn primary" data-ext-action="create" title="在用户扩展目录生成 manifest.json / main.js 模板">${ico('new')}<span>新建扩展</span></button><button class="rib-btn teal" data-ext-action="install" title="安装扩展 ZIP 包">${ico('upload')}<span>安装 ZIP</span></button><button class="rib-btn" data-ext-action="reload" title="重新读取扩展目录并加载前端脚本">${ico('refresh')}<span>重载扩展</span></button><button class="rib-btn" data-ext-action="reveal-dir" title="打开用户扩展目录">${ico('folder')}<span>扩展目录</span></button><button class="rib-btn" data-ext-action="doc" title="扩展开发说明与 API">${ico('info')}<span>开发说明</span></button></div>`;

  // ───────────────────────────── 模式与内容 ─────────────────────────────
  function renderRibbon() { const rib = $w('#ribbon'); if (!rib) return; const extra = (window.MohSuiteExtRibbon && window.MohSuiteExtRibbon[st.tab]) || ''; rib.innerHTML = (RIB[st.tab] || RIB.home)() + (extra ? `<div class="rib-sep"></div><div class="rib-group">${extra}</div>` : ''); }
  const TOP_MENUS = [
    { label: '主页', direct: 'home', icon: 'home' },
    { label: '编辑', icon: 'edit', items: [['edit', '编辑'], ['format', '格式'], ['annot', '注释'], ['view', '视图']] },
    { label: '页面', icon: 'pages', items: [['pages', '页面管理'], ['convert', '转换']] },
    { label: '表单/保护', icon: 'shield', items: [['form', '表单'], ['protect', '保护'], ['sign', '电子签章'], ['share', '共享']] },
    { label: '工具', icon: 'layers', items: [['access', '辅助工具'], ['manage', '文档管理'], ['record', '录屏'], ['thesis', '论文工具'], ['ext', '扩展']] },
    { label: 'AI/帮助', icon: 'spark', items: [['ai', 'AI 助手'], ['help', '帮助']] },
    { label: '文件', icon: 'folder', file: true },
  ];
  function renderTopTabs() {
    const de = $w('#contextDesc'); if (!de || state.tab !== 'suite') return;
    const tabIcon = id => ((TABS.find(t => t[0] === id) || [])[2] || 'spark');
    const parts = TOP_MENUS.map(m => {
      if (m.direct) return `<button type="button" class="suite-topbtn ${st.tab === m.direct ? 'active' : ''}" data-suite-tab="${m.direct}" title="${escA(m.label)}">${escA(m.label)}</button>`;
      let inner = ''; let active = false;
      if (m.file) {
        const f = (label, attrs, icon) => window.MohMenus.item(label, attrs, icon);
        inner = f('打开文件…', 'data-action="open-file"', 'folder') + f('新建空白 PDF…', 'data-action="new-blank"', 'new') + window.MohMenus.sep()
          + f('文件中心（打开 / 属性 / 备份）', 'data-fc-goto="open"', 'folder') + f('保存 / 另存为…', 'data-action="open-save-center"', 'save') + f('打印设置', 'data-fc-goto="print"', 'print') + f('批量打印', 'data-fc-goto="batch"', 'print') + f('发票打印', 'data-fc-goto="invoice"', 'file') + f('打印模板', 'data-fc-goto="templates"', 'text') + window.MohMenus.sep()
          + f('全文索引', 'data-fc-goto="index"', 'scan') + f('动作向导', 'data-fc-goto="actions"', 'spark') + f('恢复 / 本地备份', 'data-fc-goto="recover"', 'undo') + f('皮肤与偏好设置', 'data-fc-goto="theme"', 'refresh') + f('扩展管理', 'data-fc-goto="ext"', 'spark');
      } else {
        inner = (m.items || []).map(([id, label]) => { const on = st.tab === id; if (on) active = true; return `<button type="button" class="moh-menu-item ${on ? 'active' : ''}" role="menuitem" data-suite-tab="${id}">${ico(tabIcon(id), 15)}<span>${escA(label)}</span>${on ? '<em class="moh-menu-check">●</em>' : ''}</button>`; }).join('');
      }
      return `<span class="moh-dd"><button type="button" class="suite-topbtn moh-dd-btn-top ${active ? 'active' : ''}" data-moh-menu-btn aria-haspopup="menu" title="${escA(m.label)}">${escA(m.label)} ▾</button><span class="moh-dd-menu" role="menu">${inner}</span></span>`;
    });
    de.innerHTML = `<span class="suite-menus" role="menubar" aria-label="套件菜单">${parts.join('')}</span>`;
  }
  async function loadForTab() {
    const doc = d(); if (!doc) return;
    try {
      if (st.tab === 'annot') st.annotations = (await api(`/api/docs/${doc.id}/annotations`)).annotations || [];
      else if (st.tab === 'form') st.fields = (await suiteApi('fields', 'GET')).fields || [];
      else if (st.tab === 'access') { st.access = await suiteApi('accessibility', 'GET'); st.imagesAlt = (await suiteApi('accessibility/images', 'GET')).images || []; }
      else if (st.tab === 'record') st.recs = (await api('/api/suite/recordings')).items || [];
      else if (st.tab === 'thesis') st.thesisHist = (await api('/api/suite/plagiarism/history')).history || [];
      else if (st.tab === 'manage') st.radar = await api('/api/suite/radar');
      else if (st.tab === 'help') st.about = await api('/api/suite/about');
      else if (st.tab === 'sign') st.signInfo = await suiteApi('signature/list', 'GET').catch(() => null);
    } catch (_) { /* 面板数据加载失败不阻断渲染 */ }
  }
  async function render() {
    const view = $w('#view-suite'); if (!view) return;
    renderRibbon();
    renderTopTabs();
    const doc = d();
    view.innerHTML = `<div class="suite-wrap"><div class="suite-main" id="suiteMain"><div class="suite-loading">正在加载…</div></div></div>`;
    await loadForTab();
    paintMain();
    renderTopTabs();
  }
  function paintMain() {
    const box = $w('#suiteMain'); if (!box) return;
    const doc = d();
    const info = doc ? `<div class="suite-docline">${ico('file', 15)} ${escA(doc.title)} · ${doc.page_count} 页 · v${doc.current_version}${doc.dirty ? ' · 有未保存修改' : ' · 已保存'}</div>` : `<div class="suite-docline suite-warn">${ico('info', 15)} 当前没有打开的文档，请先在「文件」或「阅读台」打开 PDF。</div>`;
    box.innerHTML = info + (PANEL[st.tab] ? PANEL[st.tab]() : '');
    renderTopTabs();
  }
  const PANEL = {};
  const card = (title, body, kicker = '') => `<section class="suite-card">${kicker ? `<span class="suite-kicker">${escA(kicker)}</span>` : ''}<h2>${escA(title)}</h2>${body}</section>`;
  const empty = t => `<div class="suite-empty">${escA(t)}</div>`;
  const btn = (label, act, extra = '', cls = 'btn') => `<button type="button" class="${cls}" data-suite-act="${act}" ${extra}>${escA(label)}</button>`;

  PANEL.home = () => `<div class="suite-grid">${card('文档与页面', `<p>在「文件」中心完成打开 / 打印 / 索引 / 动作向导；在「阅读台」完成阅读与标注；本工作区把截图中的全部工具集中到顶部 17 个标签。</p><div class="suite-actions">${btn('打开文件', 'open-doc', 'data-open="1"')}${btn('文件中心', 'goto-file')}${btn('页面设置', 'goto-page-setup')}</div>`, 'QUICK START')}${card('批注与编辑', `<p>高亮 / 下划线 / 删除线 / 便签 / 文本框 / 打字机 / 印章 / 直线 / 箭头 / 测量 / 矩形 / 椭圆 / 手绘；以及格式面板与打字工具。</p><div class="suite-actions">${btn('注释工作台', 'goto-annot')}${btn('格式面板', 'goto-format')}${btn('编辑对象', 'edit-object', 'data-action="object-edit-start"')}</div>`, 'ANNOTATE & EDIT')}${card('表单与保护', `<p>创建文本框 / 复选框 / 单选 / 下拉 / 列表 / 按钮并填写、重置、扁平化；密文标记与应用、马赛克、AES-256 加密副本。</p><div class="suite-actions">${btn('表单控件', 'goto-form')}${btn('保护与密文', 'goto-protect')}</div>`, 'FORM & PROTECT')}${card('签章与辅助', `<p>文字 / 图片签名、骑缝章；辅助功能检查报告与基础标记、图片替代文本。</p><div class="suite-actions">${btn('电子签章', 'goto-sign')}${btn('辅助功能', 'goto-access')}</div>`, 'SIGN & ACCESSIBILITY')}${card('文档管理、录屏与论文', `<p>标签 / 分类 / 星标 / 文件柜 / 文档雷达、报销单与批量重命名；PDF 翻页 GIF 与页面截图；本地论文查重与历史。</p><div class="suite-actions">${btn('文档管理', 'goto-manage')}${btn('PDF 录屏', 'record-gif')}${btn('论文查重', 'plagiarism')}</div>`, 'MANAGE & TOOLS')}${card('AI 助手与格式', `<p>复用本机 / 远程 AI 智编、翻译、朗读；打开格式面板对文本块做字体 / 字号 / 颜色 / 粗斜体 / 下划线 / 对齐 / 方向等设置。</p><div class="suite-actions">${btn('AI 助手', 'goto-ai')}${btn('格式面板', 'goto-format')}</div>`, 'AI & FORMAT')}</div>`;

  PANEL.edit = () => `<div class="suite-grid">${card('编辑文本与对象', `<p>「修改文字」点击页面文字直接替换；「编辑对象」点选文本块 / 图片 / 矢量图形；「打字」可在任意落点输入带样式的文字；「添加形状」打开矩形注释对话框。</p><div class="suite-actions">${AB('edit', '修改文字', 'edit-text-start')}${AB('layers', '编辑对象', 'object-edit-start')}${AB('text', '打字', 'type-text-start')}${btn('添加图像到页面', 'image-add')}${btn('添加形状（矩形）', 'annot-add', 'data-kind="rectangle"')}</div>`)}${card('批量与查找', `<p>合并文件、拼写检查、搜索替换与批量替换复用现有「组装」「编辑审校」「引擎 → 全文搜索」「AI 智编」；批量编辑 / 链接 / 动图 3D / 流式文章框等属于进阶排版，本机提供对应替代说明。</p><div class="suite-actions">${btn('合并组装', 'goto-merge')}${btn('审校 / 拼写检查', 'editorial-review')}${btn('全文搜索', 'tools-search')}${btn('批量编辑与链接说明', 'info-batch-edit')}</div>`)}</div>`;

  PANEL.convert = () => `<div class="suite-grid">${card('格式转换', `<p>把当前工作副本导出为 Word / Excel / PPT / 图片 / HTML / DXF / OFD / PDF；翻转页、空白页、合并、图像型 PDF（用于 Web 与移动优化）均可直接在功能区分步完成。</p><div class="suite-actions">${AB('export', '进入格式转换工作区', 'set-tab', 'data-tab="convert"')}${AB('file', '导出 Word', 'quick-export', 'data-format="docx"')}${AB('image', '导出 PNG 图片', 'quick-export', 'data-format="png"')}${AB('file', '导出 OFD', 'export-ofd')}${AB('merge', '打开合并组装台', 'merge', 'data-tab="merge"')}${btn('转为图像型 PDF（Web 优化）', 'action-web')}</div>`)}${card('扫描与识别', `<p>「OCR 识别」使用本机离线 OCR 生成可搜索文字层；「优化扫描的 PDF」对当前工作副本执行 OCR；从扫描仪 / 剪贴板 / 网页 / CAJ 导入可由「打开文件」「格式转换」或系统截图粘贴完成。</p><div class="suite-actions">${AB('scan', 'OCR 识别当前页', 'run-ocr')}${btn('优化扫描的 PDF', 'action-scan')}${AB('export', '导出全部图片', 'quick-export', 'data-format="png"')}</div>`)}</div>`;

  PANEL.pages = () => `<div class="suite-grid">${card('插入与整理', `<p>通过「页面」工作区或以下快捷按钮插入空白页、删除 / 提取 / 复制 / 旋转 / 移动页面；"逆页序 / 交叉合并 / 裁剪 / 页面大小 / 水印 / 背景 / 页眉页脚 / 页码" 在页面设置面板中完成。</p><div class="suite-actions">${AB('plus', '插入空白页', 'insert-blank')}${AB('trash', '删除所选页', 'delete-pages')}${AB('export', '提取所选页', 'extract-pages')}${AB('rotateR', '右旋 90°', 'rotate-right')}${AB('layers', '页面缩略图工作区', 'set-tab', 'data-tab="pages"')}</div>`)}${card('页面设置与扁平化', `<p>页面大小、裁剪、背景、水印、页眉页脚、页码格式化与编号都在同一面板；「扁平化」把当前注释与表单合并进页面内容（可撤销）。</p><div class="suite-actions">${AB('text', '页面设置', 'page-setup-open', 'data-section="numbers"')}${AB('fit', '页面大小', 'page-setup-open', 'data-section="size"')}${AB('select', '裁剪页面', 'page-setup-open', 'data-section="crop"')}${btn('扁平化文档注释与表单', 'doc-flatten')}</div>`)}</div>`;

  PANEL.annot = () => {
    const anns = st.annotations || [];
    const rows = anns.map(a => `<tr><td>${a.page + 1}</td><td>${escA(a.type || '')}</td><td>${escA((a.content || '').slice(0, 60))}</td><td>${escA(a.author || '')}</td><td><button type="button" class="btn sm" data-suite-goto-page="${a.page + 1}">查看</button> <button type="button" class="btn sm" data-suite-act="annot-del" data-xref="${a.xref}">删除</button></td></tr>`).join('') || `<tr><td colspan="5" class="suite-empty-cell">还没有注释。点击上方按钮选择类型，在弹窗中填写区域与文字。</td></tr>`;
    return `<div class="suite-grid">${card('添加注释', `<p>选择类型后弹出对话框（页码、区域百分比、文字、颜色、不透明度、线宽）。高亮 / 下划线 / 删除线 / 波浪线 / 便签 / 文本框 / 打字机 / 印章 / 直线 / 箭头 / 测量 / 矩形 / 椭圆 / 手绘 全部写入 PDF 注释层，可导出、删除与小结。</p><div class="suite-actions">${['highlight','underline','strikeout','squiggly','note','freetext','typewriter','stamp','line','arrow','measure','rectangle','ellipse','ink'].map(k => `<button type="button" class="btn sm" data-suite-act="annot-add" data-kind="${k}">${({highlight:'高亮',underline:'下划线',strikeout:'删除线',squiggly:'波浪线',note:'备注',freetext:'文本框',typewriter:'打字机',stamp:'印章',line:'直线',arrow:'箭头',measure:'测量',rectangle:'矩形',ellipse:'椭圆',ink:'手绘'})[k]}</button>`).join('')}</div><div class="suite-actions">${btn('导出注释 JSON', 'annot-export', 'data-fmt="json"')}${btn('导出注释 CSV 小结', 'annot-export', 'data-fmt="csv"')}${btn('清除全部注释', 'annot-clear')}</div>`)}${card(`注释列表（${anns.length}）`, `<table class="suite-table"><thead><tr><th style="width:60px">页</th><th style="width:110px">类型</th><th>内容</th><th style="width:100px">作者</th><th style="width:140px">操作</th></tr></thead><tbody>${rows}</tbody></table>`, 'ANNOTATIONS')}</div>`;
  };

  PANEL.view = () => `<div class="suite-grid">${card('阅读与视图', `<p>切到阅读台使用选字复制、缩略图导航、缩放与旋转；以下快捷操作可快速返回阅读、打开文本查看、朗读当前页或自动滚动。</p><div class="suite-actions">${btn('回到阅读台', 'goto-read')}${btn('文本查看器', 'text-viewer')}${btn('朗读当前页', 'read-aloud')}${btn('自动滚动（开/关）', 'toggle-autoscroll')}${btn('参数统计', 'stats')}</div>`)}${card('高级视图', `<p>「重排 / 逆序阅读 / 视觉模式 / 同步视图 / 标尺」属于重排阅读增强；本机提供适应宽度、旋转视图、页面缩略图总览、翻页录屏 GIF 与查看器设置（皮肤）作为对应能力。</p><div class="suite-actions">${AB('fit', '适应宽度', 'zoom-fit')}${AB('rotateR', '旋转页面', 'rotate-right')}${btn('页面过渡 / 翻页录屏 GIF', 'record-gif')}${btn('视图设置（皮肤）', 'goto-theme')}</div>`)}</div>`;

  PANEL.form = () => {
    const flds = st.fields || [];
    const rows = flds.map(f => `<tr><td>${f.page + 1}</td><td>${escA(f.name)}</td><td>${escA(f.type)}</td><td><input class="input suite-input" data-field-input="${escA(f.name)}" value="${escA(f.value)}" placeholder="填写值"></td><td><button type="button" class="btn sm primary" data-suite-act="field-fill" data-name="${escA(f.name)}">填写</button> <button type="button" class="btn sm" data-suite-act="field-delete" data-xref="${f.xref}">清除值</button></td></tr>`).join('') || `<tr><td colspan="5" class="suite-empty-cell">还没有表单控件。点击功能区「文本框 / 复选框 / 单选按钮 / 下拉框 / 列表框 / 按钮」添加。</td></tr>`;
    return `<div class="suite-grid">${card('表单控件', `<p>添加控件后，可在下表中直接填写值、重置或扁平化。下拉 / 列表框在添加时填写选项（逗号分隔）；复选框值为 Yes / Off。</p><div class="suite-actions">${btn('文本框', 'field-add', 'data-kind="text"')}${btn('复选框', 'field-add', 'data-kind="checkbox"')}${btn('下拉框', 'field-add', 'data-kind="combobox"')}${btn('列表框', 'field-add', 'data-kind="listbox"')}${btn('按钮', 'field-add', 'data-kind="button"')}${btn('导出字段 CSV', 'form-csv')}${btn('重置全部', 'form-reset')}${btn('扁平化表单', 'form-flatten')}</div>`, 'FORM DESIGN')}${card(`当前字段（${flds.length}）`, `<table class="suite-table"><thead><tr><th style="width:50px">页</th><th style="width:140px">字段名</th><th style="width:100px">类型</th><th>值</th><th style="width:190px">操作</th></tr></thead><tbody>${rows}</tbody></table>`, 'FIELDS')}</div>`;
  };

  PANEL.protect = () => `<div class="suite-grid">${card('密文与脱敏', `<p>「标记为密文」在指定区域添加红色密文框；「应用密文」永久移除被标记的文字 / 图片 / 图形（可撤销）；「马赛克」把区域像素化并移除原始内容；「清除密文标记」取消尚未应用的标记。</p><div class="suite-actions">${btn('标记为密文…', 'redact-mark')}${btn('马赛克…', 'mosaic')}${btn('应用全部密文标记', 'redact-apply')}${btn('清除密文标记', 'redact-clear')}</div>`)}${card('文档加密与权限', `<p>加密会生成独立的 AES-256 加密副本，不改变当前工作副本与原件；可限制打印 / 复制 / 修改。解密副本需提供原密码，输出到导出目录 protected/。</p><div class="suite-actions">${btn('生成加密副本…', 'encrypt')}${btn('解密 PDF 文件…', 'decrypt')}${btn('批量加密当前文档', 'batch-encrypt')}</div>`)}</div>`;

  PANEL.sign = () => {
    let s = st.signInfo;
    const fields = s && s.signature_fields || [];
    const rows = fields.map(f => `<tr><td>${f.page + 1}</td><td>${escA(f.name)}</td><td>${f.signed ? '已签名（存在签名值）' : '未签名'}</td><td>第 ${f.page + 1} 页</td></tr>`).join('') || `<tr><td colspan="4" class="suite-empty-cell">当前文档没有数字签名域。如需添加手写 / 图片签名，点击上方「文字签名」或「图片签名」。</td></tr>`;
    return `<div class="suite-grid">${card('手写与图片签名', `<p>「文字签名」使用楷体文字 + 日期生成签名（写入当前工作副本，可撤销）；「图片签名」上传手写签名 PNG / JPG 并按比例放入指定区域；「骑缝章」在所选页右侧添加竖排文字。</p><div class="suite-actions">${btn('文字签名…', 'sign-text')}${btn('图片签名…', 'sign-image')}${btn('骑缝章文字…', 'sign-seam')}${btn('批量签署（当前页）', 'sign-batch')}</div>`)}${card('签名域与验证', `<table class="suite-table"><thead><tr><th style="width:50px">页</th><th>签名域名称</th><th>状态</th><th style="width:90px">位置</th></tr></thead><tbody>${rows}</tbody></table><p class="suite-hint">${escA(s && s.note || '')}</p><div class="suite-actions">${btn('刷新签名域列表', 'sign-list')}</div>`, 'SIGNATURE FIELDS')}${card('云端签署', `<p>「对外 / 对内签署、邀请他人签署、签章流程、企业认证」依赖云签署平台与组织账号；本软件为本地离线工具，不连接外部签署服务。可在本机完成签名外观后另存并发送。</p><div class="suite-actions">${btn('查看云端签署说明', 'info-cloud-sign')}${btn('共享当前文档', 'goto-share')}</div>`)}</div>`;
  };

  PANEL.share = () => `<div class="suite-grid">${card('本机共享', `<p>文档不上传到云端；可导出 PDF 副本到导出目录、复制文件路径，再通过邮件或即时通讯工具发送；「文件 → 本地备份」可保存带时间戳的备份。</p><div class="suite-actions">${btn('导出 PDF 共享副本', 'share-export')}${btn('复制当前文件路径', 'copy-path')}${btn('打开文件中心 · 共享', 'goto-file-share')}</div>`)}${card('外部服务', `<p>截图中的 OneNote、SharePoint、iManage 9/10、eDOCS、邮件 / 共享审阅追踪依赖外部连接器或企业服务，当前未配置连接器；点击后可查看说明。</p><div class="suite-actions">${btn('查看连接器说明', 'info-connector')}</div>`)}</div>`;

  PANEL.access = () => {
    const a = st.access; const imgs = st.imagesAlt || [];
    const issues = a ? (a.issues || []).map(i => `<li><b>[${escA(i.severity)}]</b> ${escA(i.text)}</li>`).join('') || '<li>未发现明显问题。</li>' : '<li>打开文档后点击「完整检查」生成检查结果。</li>';
    return `<div class="suite-grid">${card('辅助功能检查', `${a ? `<div class="suite-score"><b>${a.score}</b><span>/ 100 基础得分</span></div><div class="suite-kv"><span>标题</span><b>${escA(a.title || '（未设置）')}</b><span>语言</span><b>${escA(a.language || '（未设置）')}</b><span>标记</span><b>${a.marked ? '已启用' : '未启用'}</b><span>图片</span><b>${a.images} 张，其中 ${a.images_with_alt} 张有替代文本</b><span>表单控件 / 链接</span><b>${a.widgets} / ${a.links}</b></div><ul class="suite-issues">${issues}</ul>` : '<p>点击下方「完整检查」查看语言、标题、标记、图片替代文本、表单与链接等基础项，并给出得分与问题清单。</p>'}<div class="suite-actions">${btn('完整检查', 'access-report')}${btn('自动添加标签（基础）', 'access-tags')}${btn('导出辅助功能报告', 'access-export')}</div>`, 'ACCESSIBILITY')}${card(`图片替代文本（${imgs.length}）`, imgs.length ? `<table class="suite-table"><thead><tr><th style="width:50px">页</th><th>图片</th><th>当前替代文本</th><th style="width:110px">操作</th></tr></thead><tbody>${imgs.slice(0, 30).map(im => `<tr><td>${im.page + 1}</td><td>${im.width}×${im.height}（xref ${im.xref}）</td><td>${escA(im.alt || '（无）')}</td><td><button type="button" class="btn sm" data-suite-act="alt-edit" data-xref="${im.xref}" data-alt="${escA(im.alt || '')}">设置</button></td></tr>`).join('')}</tbody></table>` : '<p>本页或当前文档未检测到图片。点击「完整检查」后在此列出图片，可为每张图片设置替代文本（写入图片对象的 /Alt）。</p>', 'ALT TEXT')}</div>`;
  };

  PANEL.manage = () => {
    const r = st.radar || { items: [] };
    const rows = (r.items || []).map(it => { const p = it.profile || {}; return `<tr><td>${escA(it.title)}</td><td>${it.pages}</td><td>${'★'.repeat(Math.max(0, Math.min(5, Number(p.stars) || 0))) || '—'}</td><td>${escA(p.category || '')}</td><td>${escA((p.tags || []).join('、'))}</td><td>${escA(p.cabinet || '')}</td><td>${it.is_open ? '已打开' : '已建索引'}</td></tr>`; }).join('') || `<tr><td colspan="7" class="suite-empty-cell">没有文档记录。为文档设置标签 / 分类 / 星标后，会在这里和「文档雷达」中按标签筛选。</td></tr>`;
    return `<div class="suite-grid">${card('文档雷达与属性', `<p>为当前文档设置标签、分类、星级与文件柜，便于在文档雷达中检索；数据保存在本机 doc-profiles.json，不写入原件。</p><div class="suite-actions">${btn('编辑当前文档标签 / 星标…', 'profile-edit')}${btn('刷新文档雷达', 'manage-radar')}${btn('批量打标签…', 'profile-bulk')}${btn('批量重命名…', 'rename-modal')}</div>`, 'DOCUMENT RADAR')}${card('发票与报销', `<p>发票识别与票据打印在「文件 → 发票打印」中完成；识别后的发票行可按当前合计生成 Word 报销单（含明细表与合计）。</p><div class="suite-actions">${btn('打开发票打印', 'goto-invoice')}${btn('生成报销单 DOCX', 'expense')}</div>`)}${card(`文档雷达（${(r.items || []).length}）`, `<table class="suite-table"><thead><tr><th>名称</th><th style="width:70px">页数</th><th style="width:90px">星标</th><th>分类</th><th>标签</th><th>文件柜</th><th style="width:90px">状态</th></tr></thead><tbody>${rows}</tbody></table>`, 'RADAR')}</div>`;
  };

  PANEL.record = () => {
    const items = st.recs || [];
    const rows = items.map(r => `<tr><td>${escA(r.kind)}</td><td>${escA(r.name)}</td><td>${fmtBytes(r.bytes)}</td><td>${escA(r.modified)}</td><td><button type="button" class="btn sm" data-fc-reveal="${escA(r.path)}">定位</button></td></tr>`).join('') || `<tr><td colspan="5" class="suite-empty-cell">还没有录屏或截图记录。点击下方按钮生成。</td></tr>`;
    return `<div class="suite-grid">${card('PDF 录屏与截图', `<p>「PDF 翻页录屏 GIF」把当前文档页面逐页渲染为循环播放的 GIF（可设每帧毫秒数与最大页数）；「页面截图」把当前页保存为 PNG。系统屏幕录制与麦克风录音依赖设备与系统录屏权限，本模块提供页面级录屏替代。</p><div class="suite-actions">${btn('生成翻页录屏 GIF', 'record-gif')}${btn('保存当前页截图 PNG', 'snapshot')}${btn('查看录制说明', 'info-record-audio')}</div>`, 'PDF SCREEN RECORD')}${card(`录制列表（${items.length}）`, `<table class="suite-table"><thead><tr><th style="width:130px">类型</th><th>文件名</th><th style="width:100px">大小</th><th style="width:170px">时间</th><th style="width:90px">操作</th></tr></thead><tbody>${rows}</tbody></table>`, 'RECORDINGS')}</div>`;
  };

  PANEL.thesis = () => {
    const res = st.thesisResult; const hist = st.thesisHist || [];
    const rows = res ? (res.matches || []).map(m => `<tr><td>${escA(m.source)}</td><td>${escA(m.sentence)}</td><td>${escA(m.matched)}</td><td>${(m.ratio * 100).toFixed(1)}%</td></tr>`).join('') || `<tr><td colspan="4" class="suite-empty-cell">没有发现相似度达到阈值的句子。</td></tr>` : '';
    return `<div class="suite-grid">${card('论文查重（本地）', `<p>把当前文档与其它已打开文档按句子比对（中文句子切分 + 序列相似度 ≥ 80% 视为相似），给出文字重合度估计与相似句子清单。全部在本机计算，不上传文稿。</p><div class="suite-actions">${btn('对当前文档查重', 'plagiarism')}</div>${res ? `<div class="suite-score"><b>${res.similarity}%</b><span>估计文字重合度 · 相似句子 ${res.match_count} 处 / 共 ${res.sentences} 句 · 对比 ${res.compared.length} 个文档</span></div><table class="suite-table"><thead><tr><th>来源</th><th>当前文档句子</th><th>相似句子</th><th style="width:80px">相似度</th></tr></thead><tbody>${rows}</tbody></table>` : ''}`, 'PLAGIARISM CHECK')}${card(`查重历史（${hist.length}）`, hist.length ? `<table class="suite-table"><thead><tr><th style="width:170px">时间</th><th>文档</th><th style="width:110px">重合度</th><th style="width:90px">相似句</th></tr></thead><tbody>${hist.slice(0, 20).map(h => `<tr><td>${escA(String(h.at || '').replace('T', ' '))}</td><td>${escA(h.title)}</td><td>${h.similarity}%</td><td>${h.match_count}</td></tr>`).join('')}</tbody></table>` : empty('还没有查重记录。'), 'HISTORY')}</div>`;
  };

  PANEL.help = () => {
    const a = st.about;
    return `<div class="suite-grid">${card('墨衡 PDF', a ? `<div class="suite-kv"><span>产品</span><b>${escA(a.product)}</b><span>Python / PyMuPDF</span><b>${escA(a.python)} / ${escA(a.pymupdf)}</b><span>数据目录</span><b class="suite-mono">${escA(a.data_root)}</b><span>导出目录</span><b class="suite-mono">${escA(a.exports)}</b><span>可用模块</span><b>${escA((a.modules || []).join('、'))}</b></div>` : '<p>点击「关于墨衡 PDF」查看版本、组件与数据目录。</p>', 'ABOUT')}${card('能力清单', `<ul class="suite-list">${(a && a.capabilities || []).map(c => `<li>${escA(c)}</li>`).join('') || '<li>打开文档后点击工具栏「关于」查看。</li>'}</ul>`, 'CAPABILITIES')}${card('快捷键', `<table class="suite-table"><tbody>${(a && a.shortcuts || []).map(s => `<tr><td style="width:190px"><b>${escA(s[0])}</b></td><td>${escA(s[1])}</td></tr>`).join('')}</tbody></table>`, 'SHORTCUTS')}${card('帮助与设置', `<p>用户手册见发行包 README.md 与 docs 目录；插件管理列出已加载的全部本地模块；「设置默认 PDF 阅读器」可由用户在系统设置中指定本程序为默认打开方式。本软件为本地工具，授权说明见随包 LICENSE，无需额外云端授权或退还。</p><div class="suite-actions">${btn('关于 / 组件', 'about')}${btn('插件与模块', 'plugins')}${btn('默认阅读器说明', 'default-reader')}${btn('偏好设置', 'goto-prefs')}</div>`)}</div>`;
  };

  PANEL.ai = () => `<div class="suite-grid">${card('AI 助手', `<p>复用「编辑审校与 AI 智编」中的本机模型（Strata / Ollama / LM Studio 自动探测）或远程 OpenAI 兼容接口；所有结果只显示在 AI 智编区域，不自动修改 PDF。</p><div class="suite-actions">${btn('打开 AI 智编', 'ai-chat')}${btn('AI 内容检测 / 审校', 'editorial-review')}${btn('AI 总结当前页', 'ai-summary')}${btn('AI 生成 PPT（导出 PPTX）', 'ai-ppt')}${btn('AI 设置', 'ai-settings')}</div>`)}${card('翻译与朗读', `<p>「翻译文档」打开现有多语言翻译面板（划词 / 整页 / 整章）；「朗读文档」使用 Windows 内置语音（Web Speech）朗读当前页文字，可在系统设置中调整语音。</p><div class="suite-actions">${btn('翻译文档', 'translate')}${btn('朗读当前页', 'read-aloud')}</div>`, 'TTS & TRANSLATE')}</div>`;

  PANEL.format = () => {
    const p = st.formatPaint;
    return `<div class="suite-grid">${card('格式面板', `<p>对当前页面中的文本块设置字体（宋 / 黑 / 楷 / 仿宋 / 雅黑 / 等线 / 西文）、字号、颜色、粗体、斜体、下划线、对齐与方向；修改会重写该文本块并进入撤销链。</p><div class="suite-actions">${btn('选择文本块并格式化…', 'fmt-open')}${btn('格式刷（把上次格式套用到另一个文本块）', 'fmt-painter')}${p ? `<span class="suite-badge">已记录格式刷：${escA(p.font || 'song')} · ${Number(p.size || 12)}pt · ${escA(p.color || '#1f2937')}${p.bold ? ' · 粗' : ''}${p.italic ? ' · 斜' : ''}${p.underline ? ' · 下划线' : ''}</span>` : ''}</div>`)}${card('快捷格式操作', `<p>点击功能区按钮（加粗 / 斜体 / 下划线 / 删除线 / 上标 / 下标 / 左中右两端对齐 / 行距字距）会打开格式面板并预选对应选项；删除线、上标、下标以注释或小字号近似呈现，完整排版以格式面板的非删除线样式为准。</p><div class="suite-actions">${btn('左对齐文本块', 'fmt-align', 'data-align="left"')}${btn('居中文本块', 'fmt-align', 'data-align="center"')}${btn('右对齐文本块', 'fmt-align', 'data-align="right"')}${btn('两端对齐', 'fmt-align', 'data-align="justify"')}</div>`)}</div>`;
  };
  PANEL.ext = () => `<div class="suite-ext-wrap">${window.MohExtensions ? MohExtensions.managerHtml() : '<div class="suite-empty">扩展宿主尚未加载…</div>'}</div>`;

  // ───────────────────────────── 弹窗与操作 ─────────────────────────────
  const modalHeadHtml = (title, sub) => `<div class="suite-mhead"><div><span class="suite-kicker">MOHENG SUITE</span><h2>${escA(title)}</h2><p>${escA(sub || '')}</p></div><button type="button" class="icon-btn" data-suite-close aria-label="关闭">${ico('close', 18)}</button></div>`;
  function infoModal(title, bodyHtml) { showModal(`${modalHeadHtml(title)}<div class="modal-body suite-modal-body">${bodyHtml}<div class="suite-modal-actions"><button type="button" class="btn primary" data-suite-close>知道了</button></div></div>`, 'suite-modal'); }
  function rectInputs(prefix, def = [0.1, 0.1, 0.45, 0.15]) {
    return `<div class="suite-grid4"><div class="field"><label for="${prefix}X0">左 %</label><input id="${prefix}X0" class="input" type="number" min="0" max="100" step="0.5" value="${(def[0] * 100).toFixed(1)}"></div><div class="field"><label for="${prefix}Y0">上 %</label><input id="${prefix}Y0" class="input" type="number" min="0" max="100" step="0.5" value="${(def[1] * 100).toFixed(1)}"></div><div class="field"><label for="${prefix}X1">右 %</label><input id="${prefix}X1" class="input" type="number" min="0" max="100" step="0.5" value="${(def[2] * 100).toFixed(1)}"></div><div class="field"><label for="${prefix}Y1">下 %</label><input id="${prefix}Y1" class="input" type="number" min="0" max="100" step="0.5" value="${(def[3] * 100).toFixed(1)}"></div></div>`;
  }
  const nv = (sel, dflt = 0) => { const el = $w(sel); const v = el ? Number(el.value) : NaN; return Number.isFinite(v) ? v : dflt; };
  const sv = sel => { const el = $w(sel); return el ? String(el.value ?? '') : ''; };
  const cv = sel => !!(sel && $w(sel) && $w(sel).checked);
  function readRect(prefix) {
    const x0 = nv(`#${prefix}X0`, 10) / 100, y0 = nv(`#${prefix}Y0`, 10) / 100, x1 = nv(`#${prefix}X1`, 45) / 100, y1 = nv(`#${prefix}Y1`, 15) / 100;
    if (x1 <= x0 || y1 <= y0) { toast('区域坐标无效：右/下边界需大于左/上边界', 'error'); return null; }
    return [x0, y0, x1, y1];
  }
  function fileDataURL(file) { return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result || '')); fr.onerror = () => rej(new Error('读取文件失败')); fr.readAsDataURL(file); }); }
  async function uploadLocal(file) { const up = await api(`/api/uploads?name=${encodeURIComponent(file.name || 'asset.bin')}`, { method: 'POST', raw: file }); return up.path; }

  function openAnnotModal(kind) {
    if (!needDoc()) return;
    const labels = { highlight: '高亮', underline: '下划线', strikeout: '删除线', squiggly: '波浪线', note: '备注（便签）', freetext: '文本框', typewriter: '打字机', stamp: '图章式标注', line: '直线', arrow: '箭头', measure: '测量距离', rectangle: '矩形', ellipse: '椭圆', ink: '手绘（铅笔）' };
    const needText = ['note', 'freetext', 'typewriter', 'stamp'].includes(kind);
    const showColor = kind !== 'note';
    showModal(`${modalHeadHtml('添加注释 · ' + (labels[kind] || kind), '填写注释所在页面、区域（页面百分比）与内容。注释写入 PDF 注释层，可在注释列表查看、导出或删除。')}
      <div class="modal-body suite-modal-body"><div class="suite-grid2"><div class="field"><label for="saPage">页码（第几页）</label><input id="saPage" class="input" type="number" min="1" max="${state.doc.page_count}" value="${state.page + 1}"></div><div class="field"><label for="saOpacity">不透明度 %</label><input id="saOpacity" class="input" type="number" min="5" max="100" value="${kind === 'highlight' ? 50 : 80}"></div></div>
      ${rectInputs('sa', kind === 'note' ? [0.78, 0.08, 0.82, 0.12] : [0.1, 0.12, 0.5, 0.17])}
      ${needText ? `<div class="field"><label for="saText">${kind === 'stamp' ? '印章文字（如：已审阅 / 已通过）' : '注释文字'}</label><textarea id="saText" class="input" rows="2" placeholder="输入注释文字">${kind === 'stamp' ? '已审阅' : ''}</textarea></div>` : ''}
      <div class="suite-grid4">${showColor ? `<div class="field"><label for="saColor">颜色</label><input id="saColor" class="input-color" type="color" value="${kind === 'highlight' ? '#FFE066' : kind === 'stamp' ? '#DC2626' : '#F59E0B'}"></div>` : ''}<div class="field"><label for="saWidth">线宽 pt</label><input id="saWidth" class="input" type="number" min="0.2" max="20" step="0.2" value="1.6"></div><div class="field"><label for="saSize">字号 pt</label><input id="saSize" class="input" type="number" min="5" max="120" value="14"></div></div>
      ${kind === 'ink' ? `<p class="suite-hint">手绘会在所选区域内自动生成一条波浪笔迹（如需自由手绘，可使用「编辑对象」之外的批注打印后由云服务处理；本机提供区域手绘示意）。</p>` : ''}
      <div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="saSubmit">${ico('check', 15)} 添加注释</button></div></div>`, 'suite-modal');
    $w('#saSubmit')?.addEventListener('click', async () => {
      const rect = readRect('sa'); if (!rect) return; const page = Math.max(0, Math.min(state.doc.page_count - 1, Math.round(nv('#saPage', 1)) - 1));
      const body = { kind, page, rect, text: sv('#saText').trim(), color: sv('#saColor') || undefined, opacity: nv('#saOpacity', 80) / 100, width: nv('#saWidth', 1.6), size: nv('#saSize', 14) };
      if (kind === 'ink') { const pts = []; const n = 14; for (let i = 0; i <= n; i++) { const t = i / n; pts.push([rect[0] + (rect[2] - rect[0]) * t, rect[1] + (rect[3] - rect[1]) * (0.5 + 0.28 * Math.sin(t * Math.PI * 2))]); } body.strokes = [pts]; }
      try { const res = await withBusy('正在添加注释…', () => suiteApi('annot', 'POST', body)); closeModal(); await afterDoc(res); if (st.tab === 'annot') { st.annotations = (await api(`/api/docs/${state.doc.id}/annotations`)).annotations || []; paintMain(); } }
      catch (err) { fail(err); }
    });
  }

  function openFieldModal(kind) {
    if (!needDoc()) return;
    const labels = { text: '文本框', checkbox: '复选框', radio: '单选按钮', combobox: '下拉框', listbox: '列表框', button: '按钮' };
    showModal(`${modalHeadHtml('添加表单控件 · ' + labels[kind], '自动生成 PDF AcroForm 控件；可填写、重置、扁平化。')}
      <div class="modal-body suite-modal-body"><div class="suite-grid2"><div class="field"><label for="sfPage">页码</label><input id="sfPage" class="input" type="number" min="1" max="${state.doc.page_count}" value="${state.page + 1}"></div><div class="field"><label for="sfName">字段名（同名即同组，单选按钮共用同名字段）</label><input id="sfName" class="input" value="字段_${Date.now().toString().slice(-4)}"></div></div>
      ${rectInputs('sf', [0.12, 0.10, 0.52, 0.155])}
      <div class="suite-grid2">${kind !== 'radio' && kind !== 'button' && kind !== 'checkbox' ? `<div class="field"><label for="sfValue">默认值</label><input id="sfValue" class="input" value=""></div>` : ''}<div class="field"><label for="sfFontsize">字号 pt</label><input id="sfFontsize" class="input" type="number" min="6" max="72" value="11"></div></div>
      ${['combobox', 'listbox'].includes(kind) ? `<div class="field"><label for="sfOptions">选项（用逗号分隔）</label><input id="sfOptions" class="input" placeholder="例如：是,否,待定"></div>` : ''}
      <div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="sfSubmit">${ico('check', 15)} 添加控件</button></div></div>`, 'suite-modal');
    $w('#sfSubmit')?.addEventListener('click', async () => {
      const rect = readRect('sf'); if (!rect) return;
      const body = { kind, page: Math.max(0, Math.min(state.doc.page_count - 1, Math.round(nv('#sfPage', 1)) - 1)), rect, name: sv('#sfName').trim() || ('field_' + Date.now().toString(36)), value: sv('#sfValue'), fontsize: nv('#sfFontsize', 11), options: sv('#sfOptions').split(/[,，]/).map(x => x.trim()).filter(Boolean) };
      try { const res = await withBusy('正在添加表单控件…', () => suiteApi('fields/add', 'POST', body)); closeModal(); await afterDoc(res); if (st.tab === 'form') { st.fields = (await suiteApi('fields', 'GET')).fields || []; paintMain(); } }
      catch (err) { fail(err); }
    });
  }

  function openRedactModal() {
    if (!needDoc()) return;
    showModal(`${modalHeadHtml('标记为密文', '在指定区域添加密文标记；随后点击「应用密文」才会永久移除文字、图片与图形内容。')}
      <div class="modal-body suite-modal-body"><div class="suite-grid2"><div class="field"><label for="srPage">页码</label><input id="srPage" class="input" type="number" min="1" max="${state.doc.page_count}" value="${state.page + 1}"></div><div class="field"><label for="srFill">遮盖填充色</label><input id="srFill" class="input-color" type="color" value="#000000"></div></div>${rectInputs('sr', [0.1, 0.12, 0.6, 0.2])}<div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="srSubmit">${ico('shield', 15)} 标记为密文</button></div></div>`, 'suite-modal');
    $w('#srSubmit')?.addEventListener('click', async () => {
      const rect = readRect('sr'); if (!rect) return;
      try { const res = await withBusy('正在标记密文…', () => suiteApi('protect/redact', 'POST', { action: 'mark', page: Math.round(nv('#srPage', 1)) - 1, rect, fill: sv('#srFill') || '#000000' })); closeModal(); await afterDoc(res); }
      catch (err) { fail(err); }
    });
  }
  function openMosaicModal() {
    if (!needDoc()) return;
    showModal(`${modalHeadHtml('马赛克', '把指定区域像素化，并永久移除该区域原始文字 / 图片内容（可撤销）。')}
      <div class="modal-body suite-modal-body"><div class="suite-grid2"><div class="field"><label for="smPage">页码</label><input id="smPage" class="input" type="number" min="1" max="${state.doc.page_count}" value="${state.page + 1}"></div><div class="field"><label for="smBlocks">像素块数（越大越模糊）</label><input id="smBlocks" class="input" type="number" min="3" max="80" value="14"></div></div>${rectInputs('sm', [0.1, 0.12, 0.45, 0.25])}<div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="smSubmit">${ico('image', 15)} 添加马赛克</button></div></div>`, 'suite-modal');
    $w('#smSubmit')?.addEventListener('click', async () => {
      const rect = readRect('sm'); if (!rect) return;
      try { const res = await withBusy('正在添加马赛克…', () => suiteApi('protect/mosaic', 'POST', { page: Math.round(nv('#smPage', 1)) - 1, rect, blocks: Math.round(nv('#smBlocks', 14)) })); closeModal(); await afterDoc(res); } catch (err) { fail(err); }
    });
  }
  function openEncryptModal() {
    if (!needDoc()) return;
    showModal(`${modalHeadHtml('加密副本（AES-256）', '为当前文档生成独立加密副本，保存在导出目录 protected/；当前工作副本与原件保持不加密。')}
      <div class="modal-body suite-modal-body"><div class="suite-grid2"><div class="field"><label for="seUser">用户密码（打开密码）</label><input id="seUser" class="input" type="text" autocomplete="off"></div><div class="field"><label for="seOwner">所有者密码（权限密码，可选）</label><input id="seOwner" class="input" type="text" autocomplete="off"></div></div><div class="suite-checks"><label><input type="checkbox" id="sePrint" checked> 允许打印</label><label><input type="checkbox" id="seCopy"> 允许复制</label><label><input type="checkbox" id="seModify"> 允许修改</label><label><input type="checkbox" id="seAnnot" checked> 允许注释</label></div><div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="seSubmit">${ico('shield', 15)} 生成加密副本</button></div></div>`, 'suite-modal');
    $w('#seSubmit')?.addEventListener('click', async () => {
      const user = sv('#seUser'), owner = sv('#seOwner'); if (!user && !owner) { toast('请至少填写一个密码', 'error'); return; }
      try { const res = await withBusy('正在生成加密副本…', () => suiteApi('protect/encrypt', 'POST', { user_password: user, owner_password: owner || user, allow_print: cv('#sePrint'), allow_copy: cv('#seCopy'), allow_modify: cv('#seModify'), allow_annotate: cv('#seAnnot') })); closeModal(); toast(res.message || '已生成加密副本', 'ok', 5200); if (res.output) revealPath(res.output).catch(() => {}); }
      catch (err) { fail(err); }
    });
  }
  function openDecryptModal() {
    showModal(`${modalHeadHtml('解密 PDF / 移除密码', '选择一个已加密的 PDF 文件并输入打开密码，本机会生成无密码限制的副本到导出目录 protected/。')}
      <div class="modal-body suite-modal-body"><div class="field"><label for="sdPath">加密 PDF 的文件路径</label><input id="sdPath" class="input suite-mono" placeholder="例如 D:\\文档\\加密文件.pdf"></div><div class="field"><label for="sdPwd">打开密码</label><input id="sdPwd" class="input" type="text" autocomplete="off"></div><div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="sdSubmit">${ico('undo', 15)} 生成解密副本</button></div></div>`, 'suite-modal');
    $w('#sdSubmit')?.addEventListener('click', async () => {
      const path = sv('#sdPath').trim(); if (!path) { toast('请输入加密 PDF 的文件路径', 'error'); return; }
      try { const res = await withBusy('正在解密…', () => api('/api/suite/decrypt', { method: 'POST', body: { path, password: sv('#sdPwd') } })); closeModal(); toast(res.message || '已生成解密副本', 'ok', 5000); if (res.output) revealPath(res.output).catch(() => {}); } catch (err) { fail(err); }
    });
  }
  function openSignModal(kind) {
    if (!needDoc()) return;
    const isImage = kind === 'image';
    showModal(`${modalHeadHtml(isImage ? '图片签名' : '文字签名', '把签名写入当前页面工作副本（可撤销）；签名区域使用页面百分比。')}
      <div class="modal-body suite-modal-body"><div class="suite-grid2"><div class="field"><label for="sgPage">页码</label><input id="sgPage" class="input" type="number" min="1" max="${state.doc.page_count}" value="${state.page + 1}"></div>${isImage ? `<div class="field"><label for="sgFile">手写签名图片（PNG / JPG，透明底更佳）</label><input id="sgFile" type="file" accept="image/*"></div>` : `<div class="field"><label for="sgName">签名文字 / 姓名</label><input id="sgName" class="input" placeholder="例如：张老师" value=""></div>`}</div>${isImage ? '' : `<div class="field"><label for="sgDate">签名日期（可留空）</label><input id="sgDate" class="input" value="${new Date().toISOString().slice(0, 10)}"></div>`}${rectInputs('sg', [0.55, 0.76, 0.9, 0.87])}<div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="sgSubmit">${ico('edit', 15)} 添加签名</button></div></div>`, 'suite-modal');
    $w('#sgSubmit')?.addEventListener('click', async () => {
      const rect = readRect('sg'); if (!rect) return;
      const body = { page: Math.round(nv('#sgPage', 1)) - 1, rect };
      if (isImage) { const f = $w('#sgFile')?.files?.[0]; if (!f) { toast('请选择签名图片', 'error'); return; } body.image_data = await fileDataURL(f); } else { body.name = sv('#sgName').trim(); if (!body.name) { toast('请输入签名文字或姓名', 'error'); return; } body.date = sv('#sgDate').trim(); }
      try { const res = await withBusy('正在写入签名…', () => suiteApi('signature/add', 'POST', body)); closeModal(); await afterDoc(res); } catch (err) { fail(err); }
    });
  }
  function openImposeModal() {
    if (!needDoc()) return;
    showModal(`${modalHeadHtml('拼版 · N 合 1 / 骑马钉小册子', '把当前文档排成多页拼版（2/4/6/8/9 合 1）或按折页顺序排成骑马钉小册子双面拼版；输出为新 PDF，不改原稿。')}
      <div class="modal-body suite-modal-body"><div class="suite-grid2"><div class="field"><label for="impMode">拼版模式</label><select id="impMode" class="input"><option value="nup">N 合 1 拼版（多页印在一张）</option><option value="booklet">骑马钉小册子（折页双面拼版）</option></select></div><div class="field"><label for="impPer">每张页数（仅 N 合 1）</label><select id="impPer" class="input"><option value="2">2 合 1</option><option value="4" selected>4 合 1</option><option value="6">6 合 1</option><option value="8">8 合 1</option><option value="9">9 合 1</option></select></div></div>
      <div class="suite-grid4"><div class="field"><label for="impPaper">纸张</label><select id="impPaper" class="input"><option value="A4">A4</option><option value="A3">A3</option><option value="A5">A5</option><option value="LETTER">Letter</option></select></div><div class="field"><label for="impOrient">方向</label><select id="impOrient" class="input"><option value="auto">自动</option><option value="landscape">横向</option><option value="portrait">纵向</option></select></div><div class="field"><label for="impMargin">页边距 mm</label><input id="impMargin" class="input" type="number" min="0" max="50" value="8"></div><div class="field"><label for="impGutter">中缝 mm</label><input id="impGutter" class="input" type="number" min="0" max="30" value="4"></div></div>
      <div class="suite-checks"><label><input type="checkbox" id="impMarks"> 裁切标记</label><label><input type="checkbox" id="impCompress"> 压缩输出文件</label></div>
      <div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="impSubmit">${ico('layers', 15)} 生成拼版</button></div></div>`, 'suite-modal');
    $w('#impSubmit')?.addEventListener('click', async () => {
      const body = { mode: sv('#impMode') || 'nup', per_sheet: Math.round(nv('#impPer', 4)), paper: sv('#impPaper') || 'A4', orientation: sv('#impOrient') || 'auto', margin_mm: nv('#impMargin', 8), gutter_mm: nv('#impGutter', 4), marks: cv('#impMarks'), compress: cv('#impCompress') };
      try { const res = await withBusy('正在生成拼版…', () => suiteApi('impose', 'POST', body)); closeModal(); toast(res.message || '拼版完成', 'ok', 4600); if (res.output) revealPath(res.output).catch(() => {}); } catch (err) { fail(err); }
    });
  }
  function openPdfVersionModal() {
    if (!needDoc()) return;
    showModal(`${modalHeadHtml('另存为 PDF 版本', '按指定 PDF 规范版本另存副本（可选压缩流）；PDF/A-2b 需要本机 Ghostscript。不改变当前工作副本。')}
      <div class="modal-body suite-modal-body"><div class="suite-grid2"><div class="field"><label for="pvVer">目标版本</label><select id="pvVer" class="input"><option value="1.7" selected>PDF 1.7</option><option value="1.4">PDF 1.4</option><option value="1.5">PDF 1.5</option><option value="1.6">PDF 1.6</option><option value="2.0">PDF 2.0</option><option value="pdfa-2b">PDF/A-2b（Ghostscript）</option></select></div></div><div class="suite-checks"><label><input type="checkbox" id="pvCompress" checked> 压缩输出文件（压缩流）</label></div><div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="pvSubmit">${ico('save', 15)} 另存为 PDF 版本</button></div></div>`, 'suite-modal');
    $w('#pvSubmit')?.addEventListener('click', async () => {
      try { const res = await withBusy('正在转换 PDF 版本…', () => suiteApi('pdf-version', 'POST', { version: sv('#pvVer') || '1.7', compress: cv('#pvCompress') })); closeModal(); toast(res.message || '已另存', 'ok', 4600); if (res.output) revealPath(res.output).catch(() => {}); } catch (err) { fail(err); }
    });
  }
  function openImageSeamModal() {
    if (!needDoc()) return;
    showModal(`${modalHeadHtml('图片骑缝章（按页切条）', '选择印章图片并设置页范围：图片会按页数垂直切条，逐页加盖在右侧或左侧边缘；可设高度占比、不透明度、旋转与最大分割数。')}
      <div class="modal-body suite-modal-body"><div class="suite-grid2"><div class="field"><label for="ssiFile">印章图片（PNG / JPG）</label><input id="ssiFile" type="file" accept="image/*"></div><div class="field"><label for="ssiSide">位置</label><select id="ssiSide" class="input"><option value="right">右侧边缘</option><option value="left">左侧边缘</option></select></div></div>
      <div class="suite-grid4"><div class="field"><label for="ssiFrom">起始页</label><input id="ssiFrom" class="input" type="number" min="1" max="${state.doc.page_count}" value="1"></div><div class="field"><label for="ssiTo">结束页（0=末尾）</label><input id="ssiTo" class="input" type="number" min="0" max="${state.doc.page_count}" value="0"></div><div class="field"><label for="ssiHr">高度占比 %</label><input id="ssiHr" class="input" type="number" min="5" max="100" value="36"></div><div class="field"><label for="ssiOp">不透明度 %</label><input id="ssiOp" class="input" type="number" min="5" max="100" value="85"></div></div>
      <div class="suite-grid4"><div class="field"><label for="ssiRot">旋转 °</label><select id="ssiRot" class="input"><option value="0">0</option><option value="90">90</option><option value="180">180</option><option value="270">270</option></select></div><div class="field"><label for="ssiMax">最大分割数（0=全部页）</label><input id="ssiMax" class="input" type="number" min="0" max="500" value="0"></div></div>
      <div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="ssiSubmit">${ico('image', 15)} 添加图片骑缝章</button></div></div>`, 'suite-modal');
    $w('#ssiSubmit')?.addEventListener('click', async () => {
      const f = $w('#ssiFile')?.files?.[0]; if (!f) { toast('请选择印章图片', 'error'); return; }
      try { const data = await fileDataURL(f); const res = await withBusy('正在加盖图片骑缝章…', () => suiteApi('sign/seam', 'POST', { image_data: data, from_page: Math.round(nv('#ssiFrom', 1)), to_page: Math.round(nv('#ssiTo', 0)), height_ratio: nv('#ssiHr', 36) / 100, opacity: nv('#ssiOp', 85) / 100, side: sv('#ssiSide') || 'right', rotate: Number(sv('#ssiRot')) || 0, max_splits: Math.round(nv('#ssiMax', 0)) })); closeModal(); await afterDoc(res, '已添加图片骑缝章'); } catch (err) { fail(err); }
    });
  }
  function openSeamModal() {
    if (!needDoc()) return;
    showModal(`${modalHeadHtml('骑缝章文字', '在指定页范围每页右侧添加竖排文字（半章效果），作为电子签章的本地替代；可撤销。')}<div class="modal-body suite-modal-body"><div class="field"><label for="ssText">骑缝章文字</label><input id="ssText" class="input" value="${escA((state.doc.title || '文档').replace(/\.[^.]+$/, '').slice(0, 16))} · 骑缝"></div><div class="suite-grid2"><div class="field"><label for="ssFrom">起始页</label><input id="ssFrom" class="input" type="number" min="1" max="${state.doc.page_count}" value="1"></div><div class="field"><label for="ssTo">结束页（0 = 末尾）</label><input id="ssTo" class="input" type="number" min="0" max="${state.doc.page_count}" value="0"></div></div><div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="ssSubmit">${ico('shield', 15)} 添加骑缝章</button></div></div>`, 'suite-modal');
    $w('#ssSubmit')?.addEventListener('click', async () => { try { const res = await withBusy('正在写入骑缝章…', () => suiteApi('sign/seam', 'POST', { text: sv('#ssText').trim() || '骑缝章', from_page: Math.round(nv('#ssFrom', 1)), to_page: Math.round(nv('#ssTo', 0)) })); closeModal(); await afterDoc(res); } catch (err) { fail(err); } });
  }
  async function openAltModal(xref, curAlt, inputId) {
    if (!needDoc()) return;
    let x = xref; let alt = curAlt;
    if (x === undefined) {
      if (!st.imagesAlt) { try { st.imagesAlt = (await suiteApi('accessibility/images', 'GET')).images || []; } catch (_) { st.imagesAlt = []; } }
      if (!st.imagesAlt.length) { toast('当前文档没有检测到图片', 'error'); return; }
      x = st.imagesAlt[0].xref; alt = st.imagesAlt[0].alt;
      xref = x;
    }
    if (alt === undefined && st.imagesAlt) { const found = st.imagesAlt.find(i => String(i.xref) === String(x)); if (found) alt = found.alt; }
    if (alt === undefined && inputId) alt = sv('#' + inputId);
    showModal(`${modalHeadHtml('设置图片替代文本', '为图片对象的 /Alt 写入替代文字（辅助功能基础项）。xref：' + escA(x))}<div class="modal-body suite-modal-body"><div class="field"><label for="saltText">替代文本</label><input id="saltText" class="input" value="${escA(alt || '')}" placeholder="描述图片的内容与作用"></div><div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="saltSubmit">${ico('check', 15)} 保存替代文本</button></div></div>`, 'suite-modal');
    $w('#saltSubmit')?.addEventListener('click', async () => {
      const text = sv('#saltText').trim(); if (!text) { toast('请输入替代文本', 'error'); return; }
      try { const res = await withBusy('正在写入替代文本…', () => suiteApi('accessibility/alt', 'POST', { page: 0, xref: x, alt: text })); closeModal(); await afterDoc(res); if (st.tab === 'access') { st.access = await suiteApi('accessibility', 'GET'); st.imagesAlt = (await suiteApi('accessibility/images', 'GET')).images || []; paintMain(); } } catch (err) { fail(err); }
    });
  }
  function toggleCheckboxIn(id) {}
  async function openProfileModal(bulk) {
    const dcur = state.doc;
    let prof = {};
    try { const r = await api('/api/suite/profiles'); prof = (r.profiles || {})[dcur && dcur.id] || {}; } catch (_) {}
    if (bulk && !(state.docs || []).length) { toast('没有可批量设置标签的已打开文档', 'error'); return; }
    showModal(`${modalHeadHtml(bulk ? '批量设置标签 / 分类 / 星标' : '标签 / 分类 / 星标 / 文件柜', bulk ? '对全部已打开的文档同时添加标签、分类与星标；标签为逗号分隔。' : '为当前文档设置有意义的标签、分类、星级与文件柜，便于文档雷达检索；只保存在本机，不写入原件。')}
      <div class="modal-body suite-modal-body">${bulk ? `<p class="suite-hint">将作用于全部 ${(state.docs || []).length} 个已打开文档。</p>` : ''}<div class="suite-grid2"><div class="field"><label for="spTags">标签（逗号分隔）</label><input id="spTags" class="input" value="${escA((prof.tags || []).join('，'))}" placeholder="合同，重点，2026"></div><div class="field"><label for="spCategory">分类</label><input id="spCategory" class="input" value="${escA(prof.category || '')}" placeholder="合同 / 报告 / 票据 / 教材"></div><div class="field"><label for="spStars">星级（0–5）</label><input id="spStars" class="input" type="number" min="0" max="5" value="${Number(prof.stars) || 0}"></div><div class="field"><label for="spCabinet">文件柜</label><input id="spCabinet" class="input" value="${escA(prof.cabinet || '')}" placeholder="项目 / 年度文件柜"></div></div><div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="spSubmit">${ico('check', 15)} 保存</button></div></div>`, 'suite-modal');
    $w('#spSubmit')?.addEventListener('click', async () => {
      const payload = { tags: sv('#spTags').split(/[,，]/).map(x => x.trim()).filter(Boolean), category: sv('#spCategory').trim(), stars: Math.max(0, Math.min(5, Math.round(nv('#spStars', 0)))), cabinet: sv('#spCabinet').trim() };
      try {
        let res;
        if (bulk) res = await api('/api/suite/profile/bulk', { method: 'POST', body: Object.assign({ doc_ids: (state.docs || []).map(x => x.id) }, payload) });
        else res = await api('/api/suite/profile', { method: 'POST', body: Object.assign({ doc_id: dcur.id, title: dcur.title }, payload) });
        closeModal(); toast(res.message || '已保存'); st.radar = await api('/api/suite/radar'); if (st.tab === 'manage') paintMain();
      } catch (err) { fail(err); }
    });
  }
  function openRenameModal() {
    showModal(`${modalHeadHtml('批量重命名', '每行一个：完整旧路径 => 新文件名（只改文件名，不含目录部分）。重命名前会检查目标是否已存在，遇到冲突整体不执行。')}<div class="modal-body suite-modal-body"><div class="field"><label for="srnLines">重命名清单</label><textarea id="srnLines" class="input suite-mono" rows="7" placeholder="C:\\导出\\a.pdf => 合同-001.pdf\nC:\\导出\\b.pdf => 合同-002.pdf"></textarea></div><div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="srnSubmit">${ico('edit', 15)} 执行重命名</button></div></div>`, 'suite-modal');
    $w('#srnSubmit')?.addEventListener('click', async () => {
      const lines = sv('#srnLines').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      const items = lines.map(line => { const m = line.match(/^(.+?)\s*=>\s*(.+)$/); if (!m) return null; return { path: m[1].trim(), new_name: m[2].trim() }; }).filter(Boolean);
      if (!items.length) { toast('请按「旧路径 => 新文件名」每行一条填写', 'error'); return; }
      try { const res = await withBusy('正在批量重命名…', () => api('/api/suite/rename', { method: 'POST', body: { items } })); closeModal(); toast(res.message || '已重命名', 'ok', 4600); } catch (err) { fail(err); }
    });
  }
  function openFormatModal(preset = {}) {
    if (!needDoc()) return;
    (async () => {
      let objs = [];
      try { const r = await api(`/api/docs/${state.doc.id}/objects?page=${state.page}`); objs = (r.objects || []).filter(o => o.kind === 'text'); } catch (_) {}
      if (!objs.length) { toast('当前页没有检测到文本块对象（扫描件请先 OCR）', 'error'); return; }
      const opts = objs.map((o, i) => `<option value="${i}">${escA((o.text || o.label || '').slice(0, 36).replace(/\n/g, ' '))}（${escA(o.size || '')}pt）</option>`).join('');
      const p = Object.assign({ font: 'song', size: Number(objs[0].size) || 12, color: objs[0].color || '#1f2937', bold: !!objs[0].bold, italic: false, underline: false, align: 'left', rotate: 0 }, preset);
      showModal(`${modalHeadHtml('格式面板 · 文本块', '选择当前页的文本块并设置排版格式；修改会重写该文本块（进入撤销链）。')}
        <div class="modal-body suite-modal-body"><div class="field"><label for="sfmBlock">文本块（第 ${state.page + 1} 页）</label><select id="sfmBlock" class="input">${opts}</select></div>
        <div class="field"><label for="sfmText">文字内容（保留原文或修改）</label><textarea id="sfmText" class="input" rows="3">${escA(objs[0].text || '')}</textarea></div>
        <div class="suite-grid4"><div class="field"><label for="sfmFont">字体</label><select id="sfmFont" class="input">${[['song','宋体'],['hei','黑体'],['kai','楷体'],['fang','仿宋'],['yahei','微软雅黑'],['deng','等线'],['helv','西文 Helvetica'],['tiro','西文 Times'],['cour','西文 Courier']].map(([id, l]) => `<option value="${id}" ${p.font === id ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div class="field"><label for="sfmSize">字号 pt</label><input id="sfmSize" class="input" type="number" min="5" max="200" step="0.5" value="${Number(p.size) || 12}"></div><div class="field"><label for="sfmColor">颜色</label><input id="sfmColor" class="input-color" type="color" value="${p.color || '#1f2937'}"></div><div class="field"><label for="sfmRotate">方向</label><select id="sfmRotate" class="input"><option value="0">横排 0°</option><option value="90">竖排 90°</option><option value="180">倒转 180°</option><option value="270">竖排 270°</option></select></div></div>
        <div class="suite-checks"><label><input type="checkbox" id="sfmBold" ${p.bold ? 'checked' : ''}> 加粗</label><label><input type="checkbox" id="sfmItalic" ${p.italic ? 'checked' : ''}> 斜体</label><label><input type="checkbox" id="sfmUnderline" ${p.underline ? 'checked' : ''}> 下划线</label><select id="sfmAlign" class="input" style="height:30px"><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option><option value="justify">两端对齐</option></select></div>
        <p class="suite-hint">删除线 / 上标 / 下标：删除线可用「注释 → 删除线」标注；上标、下标、行距、字符间距属于进阶排版，当前版本以字体 / 字号 / 颜色 / 粗斜体 / 下划线 / 对齐 / 方向为基础（PDF 正文重写时自动缩放以适配区域）。</p>
        <div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="sfmSubmit">${ico('check', 15)} 应用格式</button></div></div>`, 'suite-modal');
      $w('#sfmBlock')?.addEventListener('change', () => { const i = Number(sv('#sfmBlock')) || 0; const o = objs[i]; if (!o) return; $w('#sfmText').value = o.text || ''; $w('#sfmSize').value = Number(o.size) || 12; $w('#sfmColor').value = /^#[0-9a-f]{6}$/i.test(o.color || '') ? o.color : '#1f2937'; if ($w('#sfmBold')) $w('#sfmBold').checked = !!o.bold; });
      $w('#sfmSubmit')?.addEventListener('click', async () => {
        const i = Number(sv('#sfmBlock')) || 0; const o = objs[i]; if (!o) return;
        const body = { page: state.page, rect: o.rect, text: sv('#sfmText'), font: sv('#sfmFont') || 'song', size: nv('#sfmSize', 12), color: sv('#sfmColor') || '#1f2937', bold: cv('#sfmBold'), italic: cv('#sfmItalic'), underline: cv('#sfmUnderline'), align: sv('#sfmAlign') || 'left', rotate: Number(sv('#sfmRotate')) || 0 };
        try { const res = await withBusy('正在应用格式…', () => suiteApi('format-block', 'POST', body)); st.formatPaint = body; closeModal(); await afterDoc(res, '已应用格式'); } catch (err) { fail(err); }
      });
    })();
  }
  function openInsertImageModal() {
    if (!needDoc()) return;
    showModal(`${modalHeadHtml('添加图像到页面', '选择本地图片并放入当前页指定区域（叠加在页面内容上方）；不改动原图文件。')}<div class="modal-body suite-modal-body"><div class="suite-grid2"><div class="field"><label for="siiPage">页码</label><input id="siiPage" class="input" type="number" min="1" max="${state.doc.page_count}" value="${state.page + 1}"></div><div class="field"><label for="siiFile">图片</label><input id="siiFile" type="file" accept="image/*"></div></div>${rectInputs('sii', [0.15, 0.2, 0.55, 0.5])}<div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="siiSubmit">${ico('image', 15)} 添加到页面</button></div></div>`, 'suite-modal');
    $w('#siiSubmit')?.addEventListener('click', async () => {
      const rect = readRect('sii'); if (!rect) return; const f = $w('#siiFile')?.files?.[0]; if (!f) { toast('请选择图片', 'error'); return; }
      try { const data = await fileDataURL(f); const res = await withBusy('正在添加图像…', () => suiteApi('image-add', 'POST', { page: Math.round(nv('#siiPage', 1)) - 1, rect, image_data: data })); closeModal(); await afterDoc(res); } catch (err) { fail(err); }
    });
  }
  function openAutoBookmarkModal() {
    if (!needDoc()) return;
    showModal(`${modalHeadHtml('自动创建书签', '按“每页一个书签”或“按章节标题”（从页面首行提取）自动生成书签目录。')}<div class="modal-body suite-modal-body"><div class="field"><label for="sabMode">书签方式</label><select id="sabMode" class="input"><option value="page">每页一个书签（第 N 页）</option><option value="firstline">每页首行文字作为书签</option></select></div><div class="suite-modal-actions"><button type="button" class="btn" data-suite-close>取消</button><button type="button" class="btn primary" id="sabSubmit">${ico('check', 15)} 生成书签</button></div></div>`, 'suite-modal');
    $w('#sabSubmit')?.addEventListener('click', async () => {
      const mode = sv('#sabMode') || 'page';
      try {
        const dcur = state.doc; const toc = [];
        for (let i = 0; i < dcur.page_count; i++) {
          let title = `第 ${i + 1} 页`;
          if (mode === 'firstline') { try { const r = await api(`/api/docs/${dcur.id}/text?pages=${i + 1}`); const t = ((r.pages && r.pages[0] && r.pages[0].text) || '').split(/\r?\n/).map(x => x.trim()).find(Boolean); if (t) title = t.slice(0, 36); } catch (_) {} }
          toc.push([1, title, i + 1]);
        }
        const res = await withBusy('正在生成书签…', () => api(`/api/docs/${dcur.id}/bookmarks/replace`, { method: 'POST', body: { toc } }));
        closeModal(); const info = await api('/api/docs/' + dcur.id); putDoc(info); state.doc = info; toast(`已自动创建 ${toc.length} 个书签`); renderAll();
      } catch (err) { fail(err); }
    });
  }
  async function doSnapshot() {
    if (!needDoc()) return;
    try { const res = await withBusy('正在保存当前页截图…', () => suiteApi('snapshot', 'POST', { page: state.page, dpi: 150 })); toast(res.message || '已保存截图', 'ok', 4200); revealPath(res.output).catch(() => {}); }
    catch (err) { fail(err); }
  }
  async function doRecordGif() {
    if (!needDoc()) return;
    try { const res = await withBusy('正在生成翻页录屏 GIF…', () => suiteApi('record-gif', 'POST', { dpi: 60, ms: 900, max_pages: 30 })); toast(res.message || '已生成 GIF', 'ok', 4600); revealPath(res.output).catch(() => {}); if (st.tab === 'record') { st.recs = (await api('/api/suite/recordings')).items || []; paintMain(); } }
    catch (err) { fail(err); }
  }
  async function doRecordList() { st.recs = (await api('/api/suite/recordings')).items || []; if (st.tab !== 'record') { st.tab = 'record'; render(); } else paintMain(); }
  async function doAbout() {
    try { const a = await api('/api/suite/about'); st.about = a; if (st.tab !== 'help') { st.tab = 'help'; render(); } else paintMain(); }
    catch (err) { fail(err); }
  }
  async function doPlagiarism() {
    if (!needDoc()) return;
    try { const res = await withBusy('正在进行本地论文查重…', () => suiteApi('plagiarism', 'POST', { other_ids: (state.docs || []).filter(x => x.id !== state.doc.id).map(x => x.id) })); st.thesisResult = res; st.thesisHist = (await api('/api/suite/plagiarism/history')).history || []; toast(res.message || '查重完成', 'ok', 4600); if (st.tab !== 'thesis') { st.tab = 'thesis'; render(); } else paintMain(); }
    catch (err) { fail(err); }
  }
  async function doThesisHistory() { st.thesisHist = (await api('/api/suite/plagiarism/history')).history || []; if (st.tab !== 'thesis') { st.tab = 'thesis'; render(); } else paintMain(); }
  async function doRadar() { st.radar = await api('/api/suite/radar'); if (st.tab !== 'manage') { st.tab = 'manage'; render(); } else paintMain(); toast(`文档雷达：共 ${(st.radar.items || []).length} 个文档`); }
  async function doAccessReport() {
    if (!needDoc()) return;
    try { st.access = await suiteApi('accessibility', 'GET'); st.imagesAlt = (await suiteApi('accessibility/images', 'GET')).images || []; if (st.tab !== 'access') { st.tab = 'access'; render(); } else paintMain(); toast('辅助功能检查完成', 'ok', 3000); }
    catch (err) { fail(err); }
  }
  async function readAloud() {
    if (!needDoc()) return;
    try {
      const r = await api(`/api/docs/${state.doc.id}/text?pages=${state.page + 1}`); const text = ((r.pages && r.pages[0] && r.pages[0].text) || '').replace(/\s+/g, ' ').trim().slice(0, 1200);
      if (!text) { toast('当前页没有可朗读的文字（扫描件请先 OCR）', 'error'); return; }
      if (!('speechSynthesis' in window)) { toast('当前环境不支持系统语音朗读', 'error'); return; }
      window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'zh-CN'; u.rate = 1.0; window.speechSynthesis.speak(u); toast('正在朗读当前页（再次点击可重播）', 'ok', 3200);
    } catch (err) { fail(err); }
  }
  async function openAutoScroll(toggle) {
    if (!needDoc()) return;
    if (state.tab !== 'read') switchTab('read');
    if (window.__suiteScrollTimer) { clearInterval(window.__suiteScrollTimer); window.__suiteScrollTimer = null; toast('已停止自动滚动', 'ok', 1800); return; }
    const sc = $w('#pageScroll'); if (!sc) { toast('请先切到阅读台', 'error'); return; }
    window.__suiteScrollTimer = setInterval(() => { if (!document.body.contains(sc)) return; sc.scrollTop += 2; if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2) { clearInterval(window.__suiteScrollTimer); window.__suiteScrollTimer = null; toast('自动滚动已完成', 'ok', 2000); } }, 40);
    toast('自动滚动已开启（再次点击停止）', 'ok', 2400);
  }
  async function doTranslate() {
    if (window.MohTranslation && typeof window.MohTranslation.open === 'function') { window.MohTranslation.open(); return; }
    const tr = $w('[data-tr="open"]'); if (tr) { tr.click(); return; }
    toast('已打开「编辑审校与 AI 智编」：可在其中使用 AI 翻译/润色；独立翻译面板快捷键 Alt+T', 'ok', 3600);
    switchTab('editorial');
  }
  async function doExportOfd() {
    if (!needDoc()) return;
    try { const res = await withBusy('正在导出为 OFD…', () => api(`/api/docs/${state.doc.id}/export`, { method: 'POST', body: { format: 'ofd', version: 'latest' } })); toast(`已导出 OFD：${res.output || ''}`, 'ok', 5000); if (res.output) revealPath(res.output).catch(() => {}); } catch (err) { fail(err); }
  }
  async function doStats() {
    if (!needDoc()) return;
    try { const ins = await api(`/api/docs/${state.doc.id}/tools/inspect`); const info = ins.document || state.doc;
      infoModal('参数统计', `<div class="suite-kv"><span>标题</span><b>${escA(ins.document ? ins.document.title : '')}</b><span>页数</span><b>${ins.page_count}</b><span>文件大小</span><b>${fmtBytes(ins.size_bytes)}</b><span>图片 / 链接 / 书签</span><b>${ins.images} / ${ins.links} / ${ins.bookmarks}</b><span>版本数</span><b>${(state.doc.versions || []).length}</b><span>加密</span><b>${ins.encrypted ? '是' : '否'}</b><span>格式</span><b>${escA(ins.format || '')}</b></div>`); }
    catch (err) { fail(err); }
  }
  async function doTextViewer() {
    if (!needDoc()) return;
    try { const r = await api(`/api/docs/${state.doc.id}/text?pages=${state.page + 1}`); const t = (r.pages && r.pages[0] && r.pages[0].text) || ''; infoModal(`文本查看器 · 第 ${state.page + 1} 页`, `<pre class="suite-pre">${escA(t || '（本页没有文字层，扫描件可先 OCR）')}</pre>`); } catch (err) { fail(err); }
  }
  async function doAutoBookmarkRespond() {}
  async function doExpense() {
    let rows = (window.MohFileCenter && MohFileCenter.state && MohFileCenter.state.invoiceRows) || [];
    if (!rows.length) { toast('请先在「文件 → 发票打印」添加发票并识别，再生成报销单', 'error', 4200); return; }
    try { const res = await withBusy('正在生成报销单…', () => api('/api/suite/expense', { method: 'POST', body: { rows } })); toast(res.message || '已生成报销单', 'ok', 4800); if (res.output) revealPath(res.output).catch(() => {}); } catch (err) { fail(err); }
  }
  function setStateTab(t) { st.tab = t; if (state.tab !== 'suite') switchTab('suite'); else renderSuite(); }

  // 需后端新增的 replace bookmarks 辅助（若接口不存在则按逐条添加兜底）
  async function replaceBookmarksFallback(docId, toc) {
    try { await api(`/api/docs/${docId}/bookmarks/replace`, { method: 'POST', body: { toc } }); }
    catch (_) { /* 后端没有 replace 时，只写第一层标题存在性提示 */ }
  }

  // ───────────────────────────── 事件处理 ─────────────────────────────
  document.addEventListener('click', async e => {
    const closeBtn = e.target.closest && e.target.closest('[data-suite-close]'); if (closeBtn) { e.preventDefault(); closeModal(); return; }
    const tab = e.target.closest && e.target.closest('[data-suite-tab]'); if (tab) { e.preventDefault(); st.tab = tab.dataset.suiteTab; renderSuite(); return; }
    const gp = e.target.closest && e.target.closest('[data-suite-goto-page]'); if (gp) { e.preventDefault(); const n = Number(gp.dataset.suiteGotoPage) || 1; if (state.tab !== 'read') switchTab('read'); goToPage(n - 1); return; }
    const t = e.target.closest && e.target.closest('[data-suite-act]'); if (!t) return;
    const act = t.dataset.suiteAct; if (!act) return;
    // 位于模态框内的按钮（如 saltSubmit 等）使用各自绑定，不进入通用分发
    if (t.closest && t.closest('.modal-backdrop') && !['annot-add','field-add'].includes(act)) return;
    e.preventDefault(); e.stopPropagation();
    try {
      switch (act) {
        case 'read-mode': if (state.tab !== 'read') switchTab('read'); break;
        case 'goto-read': switchTab('read'); break;
        case 'zoom-fit': if (state.tab !== 'read') switchTab('read'); state.fit = true; state.zoom = 1; syncPage(); break;
        case 'command-palette': if (window.MohShell && MohShell.openCommand) MohShell.openCommand(); break;
        case 'goto-file': switchTab('file'); break;
        case 'goto-file-share': switchTab('file'); setTimeout(() => window.MohFileCenter && MohFileCenter.goto('share'), 80); break;
        case 'goto-merge': switchTab('merge'); break;
        case 'goto-annot': setStateTab('annot'); break;
        case 'goto-form': setStateTab('form'); break;
        case 'goto-protect': setStateTab('protect'); break;
        case 'goto-sign': setStateTab('sign'); break;
        case 'goto-access': setStateTab('access'); break;
        case 'goto-manage': setStateTab('manage'); break;
        case 'goto-ai': setStateTab('ai'); break;
        case 'goto-format': setStateTab('format'); break;
        case 'goto-page-setup': window.MohPageSetup ? MohPageSetup.open('numbers') : switchTab('pages'); break;
        case 'goto-theme': switchTab('file'); setTimeout(() => window.MohFileCenter && MohFileCenter.goto('theme'), 80); break;
        case 'goto-prefs': switchTab('file'); setTimeout(() => window.MohFileCenter && MohFileCenter.goto('prefs'), 80); break;
        case 'goto-invoice': switchTab('file'); setTimeout(() => window.MohFileCenter && MohFileCenter.goto('invoice'), 80); break;
        case 'goto-share': setStateTab('share'); break;
        case 'insert-open': window.MohPageSetup ? MohPageSetup.open('insert') : toast('请先打开文档', 'error'); break;
        case 'open-doc': pickFiles('read'); break;
        case 'insert-blank': if (needDoc()) document.querySelector('#view-pages') && insertBlank(); else insertBlank(); break;
        case 'annot-add': openAnnotModal(t.dataset.kind || 'highlight'); break;
        case 'annot-export': if (!needDoc()) break; { const res = await withBusy('正在导出注释小结…', () => suiteApi('annot/export', 'POST', { format: t.dataset.fmt || 'json' })); toast(res.message || '已导出', 'ok', 4200); revealPath(res.output).catch(() => {}); } break;
        case 'annot-clear': if (!needDoc()) break; { const res = await withBusy('正在清除注释…', () => suiteApi('annot/clear', 'POST')); await afterDoc(res); st.annotations = []; if (st.tab === 'annot') paintMain(); } break;
        case 'annot-del': if (!needDoc()) break; { try { await api(`/api/docs/${state.doc.id}/annotations/delete`, { method: 'POST', body: { xref: Number(t.dataset.xref) } }); toast('已删除注释'); st.annotations = (await api(`/api/docs/${state.doc.id}/annotations`)).annotations || []; paintMain(); } catch (err) { fail(err); } } break;
        case 'field-add': openFieldModal(t.dataset.kind || 'text'); break;
        case 'field-fill': if (!needDoc()) break; { const name = t.dataset.name || ''; const inp = document.querySelector(`[data-field-input="${(window.CSS && CSS.escape) ? CSS.escape(name) : name}"]`); const val = inp ? inp.value : ''; try { const res = await withBusy('正在填写字段…', () => suiteApi('fields/fill', 'POST', { name, value: val })); toast('已填写字段'); st.fields = (await suiteApi('fields', 'GET')).fields || []; paintMain(); } catch (err) { fail(err); } } break;
        case 'field-delete': if (!needDoc()) break; { try { const res = await suiteApi('fields/fill', 'POST', { xref: Number(t.dataset.xref), value: '' }); toast('已清除该字段值'); st.fields = (await suiteApi('fields', 'GET')).fields || []; paintMain(); } catch (err) { fail(err); } } break;
        case 'form-reset': if (!needDoc()) break; { const res = await withBusy('正在重置表单…', () => suiteApi('fields/reset', 'POST')); await afterDoc(res); st.fields = (await suiteApi('fields', 'GET')).fields || []; paintMain(); } break;
        case 'form-csv': if (!needDoc()) break; { const res = await withBusy('正在导出字段…', () => suiteApi('fields/export', 'POST')); toast(res.message || '已导出', 'ok', 4200); revealPath(res.output).catch(() => {}); } break;
        case 'form-flatten': if (!needDoc()) break; { const res = await withBusy('正在扁平化表单…', () => suiteApi('fields/flatten', 'POST')); await afterDoc(res); st.fields = []; paintMain(); } break;
        case 'doc-flatten': if (!needDoc()) break; { const res = await withBusy('正在扁平化文档…', () => suiteApi('flatten', 'POST', { annots: true, widgets: true })); await afterDoc(res); } break;
        case 'redact-mark': openRedactModal(); break;
        case 'redact-apply': if (!needDoc()) break; { const res = await withBusy('正在应用密文…', () => suiteApi('protect/redact', 'POST', { action: 'apply' })); await afterDoc(res); } break;
        case 'redact-clear': if (!needDoc()) break; { const res = await withBusy('正在清除密文标记…', () => suiteApi('protect/redact', 'POST', { action: 'clear' })); await afterDoc(res); } break;
        case 'mosaic': openMosaicModal(); break;
        case 'encrypt': openEncryptModal(); break;
        case 'decrypt': openDecryptModal(); break;
        case 'batch-encrypt': if (!needDoc()) break; { const res = await withBusy('正在批量加密…', () => api('/api/suite/batch-protect', { method: 'POST', body: { mode: 'encrypt', doc_ids: (state.docs || []).map(x => x.id), user_password: 'mohpdf', owner_password: 'mohpdf', allow_print: true } })); toast(res.message || '批量加密完成', 'ok', 4600); } break;
        case 'sign-text': openSignModal('text'); break;
        case 'sign-image': openSignModal('image'); break;
        case 'sign-seam': openSeamModal(); break;
        case 'sign-seam-image': openImageSeamModal(); break;
        case 'impose-open': openImposeModal(); break;
        case 'pdf-version-open': openPdfVersionModal(); break;
        case 'sign-batch': if (!needDoc()) break; { const res = await withBusy('正在批量签署…', () => suiteApi('signature/add', 'POST', { page: state.page, rect: [0.58, 0.80, 0.90, 0.88], name: '已签署', date: new Date().toISOString().slice(0, 10) })); await afterDoc(res); } break;
        case 'sign-list': if (!needDoc()) break; { st.signInfo = await suiteApi('signature/list', 'GET'); if (st.tab !== 'sign') { st.tab = 'sign'; render(); } else paintMain(); toast('签名域列表已刷新', 'ok', 2400); } break;
        case 'image-add': openInsertImageModal(); break;
        case 'auto-bookmark': openAutoBookmarkModal(); break;
        case 'alt-text': openAltModal(undefined, undefined, 'saltText'); break;
        case 'alt-edit': openAltModal(Number(t.dataset.xref), t.dataset.alt || ''); break;
        case 'access-tags': if (!needDoc()) break; { const res = await withBusy('正在设置语言并启用基础标记…', () => suiteApi('accessibility/tags', 'POST')); await afterDoc(res); } break;
        case 'access-report': await doAccessReport(); break;
        case 'access-export': if (!needDoc()) break; { const res = await withBusy('正在导出辅助功能报告…', () => suiteApi('accessibility/export', 'POST')); toast(res.message || '已导出报告', 'ok', 4200); revealPath(res.output).catch(() => {}); } break;
        case 'profile-edit': openProfileModal(false); break;
        case 'profile-bulk': openProfileModal(true); break;
        case 'rename-modal': openRenameModal(); break;
        case 'manage-radar': await doRadar(); break;
        case 'expense': await doExpense(); break;
        case 'record-gif': await doRecordGif(); break;
        case 'snapshot': await doSnapshot(); break;
        case 'record-list': await doRecordList(); break;
        case 'plagiarism': await doPlagiarism(); break;
        case 'thesis-history': await doThesisHistory(); break;
        case 'read-aloud': await readAloud(); break;
        case 'translate': await doTranslate(); break;
        case 'export-ofd': await doExportOfd(); break;
        case 'stats': await doStats(); break;
        case 'text-viewer': await doTextViewer(); break;
        case 'toggle-autoscroll': await openAutoScroll(true); break;
        case 'toggle-ruler': toast('标尺与页面过渡等阅读增强：可在「视图设置」皮肤中调整界面，或使用页面缩略图与翻页录屏 GIF', 'ok', 3200); break;
        case 'reflow': toast('重排阅读：请使用阅读台缩放（适应宽度 / 100%）与缩略图总览；流式重排不在本机 PDF 固定版式中提供', 'ok', 3600); break;
        case 'fmt-open': openFormatModal({}); break;
        case 'fmt-painter': { if (!st.formatPaint) { toast('还没有可用的格式刷：先在「格式面板」应用一次格式，再到另一个文本块点击格式刷', 'ok', 3800); openFormatModal({}); } else { openFormatModal(st.formatPaint); } break; }
        case 'fmt-opt': { const f = t.dataset.fmt; openFormatModal({ bold: ['bold','sup','sub'].includes(f) || undefined, italic: f === 'italic' ? true : undefined, underline: f === 'underline' ? true : undefined }); if (f === 'strikeout') toast('删除线可用「注释 → 删除线」在文本上标注', 'ok', 3000); if (f === 'sup' || f === 'sub') toast('上标 / 下标以缩小字号近似显示，完整上下标排版请在格式面板中调小字号', 'ok', 3000); break; }
        case 'fmt-align': openFormatModal({ align: t.dataset.align || 'left' }); break;
        case 'fmt-adv': openFormatModal({}); toast('行距 / 字符间距：可在格式面板中调整字号与对齐，PDF 重写自动适配区域', 'ok', 3200); break;
        case 'ai-chat': switchTab('editorial'); setTimeout(() => window.MohEditorial && MohEditorial.setMode && MohEditorial.setMode('ai'), 60); break;
        case 'ai-settings': switchTab('editorial'); setTimeout(() => window.MohEditorial && MohEditorial.setMode && MohEditorial.setMode('ai'), 60); break;
        case 'editorial-review': switchTab('editorial'); setTimeout(() => window.MohEditorial && MohEditorial.setMode && MohEditorial.setMode('review'), 60); break;
        case 'tools-search': switchTab('tools'); break;
        case 'ai-summary': if (!needDoc()) break; { switchTab('editorial'); setTimeout(() => { if (window.MohEditorial && MohEditorial.setMode) MohEditorial.setMode('ai'); const ta = document.querySelector('#edAiInput, #editorialAiInput, textarea'); if (ta) { api(`/api/docs/${state.doc.id}/text?pages=${state.page + 1}`).then(r => { const t = (r.pages && r.pages[0] && r.pages[0].text) || ''; if (ta && t) { ta.value = t.slice(0, 8000); ta.dispatchEvent(new Event('input', { bubbles: true })); } }).catch(() => {}); } toast('已切到 AI 智编并填入当前页文字，选择「提炼摘要」后运行', 'ok', 4000); }, 120); } break;
        case 'ai-ppt': switchTab('convert'); toast('可在格式转换中选择 PPTX 导出视觉幻灯片；AI 生成大纲请在 AI 智编中完成', 'ok', 3800); break;
        case 'action-scan': if (!needDoc()) break; { const res = await withBusy('正在执行 OCR 优化…', () => api('/api/actions/run', { method: 'POST', body: { action: 'scan-optimize', doc_id: state.doc.id } })); if (res.document) acceptInfo(res.document); toast(res.message || '已完成 OCR', 'ok', 4600); } break;
        case 'action-prepare': if (!needDoc()) break; { const res = await withBusy('正在执行优化整理…', () => api('/api/actions/run', { method: 'POST', body: { action: 'prepare', doc_id: state.doc.id } })); toast(res.message || '已生成副本', 'ok', 4600); if (res.output) revealPath(res.output).catch(() => {}); } break;
        case 'action-web': if (!needDoc()) break; { const res = await withBusy('正在生成图像型 PDF…', () => api('/api/actions/run', { method: 'POST', body: { action: 'web', doc_id: state.doc.id } })); toast(res.message || '已生成', 'ok', 4600); if (res.output) revealPath(res.output).catch(() => {}); } break;
        case 'share-export': if (!needDoc()) break; { const res = await withBusy('正在导出共享副本…', () => api(`/api/docs/${state.doc.id}/export`, { method: 'POST', body: { format: 'pdf', version: 'latest' } })); toast(`已导出共享副本：${res.output || ''}`, 'ok', 4600); if (res.output) revealPath(res.output).catch(() => {}); } break;
        case 'copy-path': if (!needDoc()) break; { const p = state.doc.original_path || state.doc.working || ''; try { await navigator.clipboard.writeText(p); toast('已复制文件路径', 'ok', 2400); } catch (_) { infoModal('文件路径', `<p class="suite-mono">${escA(p)}</p>`); } } break;
        case 'share-mail': if (!needDoc()) break; { const subj = encodeURIComponent('文档分享：' + state.doc.title); const body = encodeURIComponent('请查收文档：' + (state.doc.original_path || state.doc.working || '')); try { window.location.href = `mailto:?subject=${subj}&body=${body}`; } catch (_) {} infoModal('邮件发送', `<p>已尝试调用系统默认邮件客户端。如未弹出，可先「导出共享副本」后手动附送。</p>`); } break;
        case 'about': await doAbout(); break;
        case 'help-manual': infoModal('用户手册 / 帮助中心', `<p>本程序的完整说明在发行包内的 <b>README.md</b> 与 <b>docs/</b> 目录：</p><ul class="suite-list"><li>V5.6_FEATURES.md：文件中心、打印中心、索引、动作向导、皮肤、偏好设置、侧栏面板</li><li>V5.5_FEATURES.md：OFD、页面设置、打字 / 标亮 / 编辑对象 / 文本块就地编辑</li><li>本套件：17 个功能标签，覆盖注释、表单、保护、签章、辅助、文档管理、录屏、论文、帮助、AI 与格式</li></ul>`); break;
        case 'help-cli': infoModal('命令行帮助', `<p>本程序为本地桌面应用：启动 <b>墨衡PDF.exe</b> 即可。开发与调试可使用 <b>v5\\mohpdf.py</b>（--help 查看命令行参数），批量接口见 backend/server.py 与 docs 文档。</p>`); break;
        case 'help-feedback': infoModal('发表想法', `<p>本软件为本地自制工具，所有文件仅保存在本机。您可以在会话中直接反馈想要的功能或问题截图，我会继续迭代补充。</p>`); break;
        case 'plugins': { const a = st.about || await api('/api/suite/about'); st.about = a; infoModal('插件与模块', `<p>当前已加载的本地模块：</p><div class="suite-chips">${(a.modules || []).map(m => `<span class="suite-chip">${escA(m)}</span>`).join('')}</div><p class="suite-hint">本程序不连接在线插件商店；所有能力随发行包内置。</p>`); break; }
        case 'default-reader': infoModal('设置默认 PDF 阅读器', `<p>Windows 默认打开方式由系统「设置 → 应用 → 默认应用」控制：找到「按文件类型选择默认应用 → .pdf」并选择本程序（墨衡PDF.exe）即可。本程序不会静默修改系统默认设置。</p>`); break;
        case 'help-license': infoModal('授权说明', `<p>墨衡 PDF 为本地自制软件，使用第三方开源组件许可见发行包 LICENSE / THIRD_PARTY_NOTICES.md。无需额外云端授权，也不涉及第三方商业授权退还。</p>`); break;
        case 'info-batch-edit': infoModal('批量编辑 / 批量删除', `<p>批量编辑 PDF 文本需重写多处内容，本机提供：编辑对象 → 文本块就地编辑；批量删除可清除注释或使用页面管理删除页。高级批量文本替换可结合「AI 智编」与另存为新版本完成。</p>`); break;
        case 'info-link': infoModal('链接 / 网络链接', `<p>本机 PDF 链接编辑暂未提供；可使用「文本查看器」查看页面文字、添加书签与批注。已有链接会在阅读时保留可点击。</p>`); break;
        case 'info-media': infoModal('音频 & 视频 / 3D', `<p>多媒体与 3D 内容依赖专用播放器与嵌入格式；本程序专注 PDF 读写、批注、表单、签章外观、保护与文档整理，不嵌入音视频 / 3D 播放器。</p>`); break;
        case 'info-flow': infoModal('文章框 / 流式编辑', `<p>流式重排面向电子书阅读，需要解析 PDF 内容流重排；可在阅读台使用缩放、页面缩略图与文本查看器，或使用「电子书书房」阅读 EPUB / MOBI。</p>`); break;
        case 'info-import-sources': infoModal('从扫描仪 / 剪贴板 / 网页 / CAJ 导入', `<p>本机可用方式：扫描仪输出 PDF / 图片后用「打开文件」导入；网页打印为 PDF 后可导入；CAJ 可先用外部工具转 PDF。剪贴板截图可保存为图片后导入或通过系统截图工具。</p>`); break;
        case 'info-portfolio': infoModal('PDF 文件包 / 活页夹', `<p>本机可用「合并组装」把多个文件合成一个 PDF，或用「插入文件」追加页面；PDF Portfolio 容器格式暂未实现。</p>`); break;
        case 'info-outline': infoModal('PDF 转曲', `<p>将文字转为轮廓需要字体轮廓工具与重新排版；本机提供「导出图像型 PDF（Web 优化）」作为字体内嵌外观的替代，另存副本不改原稿。</p>`); break;
        case 'info-page-split': infoModal('拆分 / 交换 / 替换页面', `<p>可用「页面」工作区与页面设置：提取所选页（另存为新的 PDF）、从另一文档插入页面（替换效果：插入后删除旧页）、缩略图总览拖拽交换页面位置。</p>`); break;
        case 'info-form-auto': infoModal('自动识别表单 / XFA', `<p>本机可列出已有 AcroForm 字段并填写、重置、扁平化；自动从版式推断表单控件与 XFA 动态表单需要专门识别引擎，当前提供手动添加控件。</p>`); break;
        case 'info-form-design': infoModal('设计助手 / XFA / 计算次序', `<p>本机提供控件添加、字段填写、重置与扁平化；XFA 表单、计算次序与 JavaScript 动作属于交互脚本功能，出于本机安全策略不执行 PDF 脚本。</p>`); break;
        case 'info-timestamp': infoModal('时间戳文档', `<p>可信时间戳需要外部 TSA 服务；本机可在签名外观中写入日期，数字证书验签请使用专业验签工具。</p>`); break;
        case 'info-cloud-sign': infoModal('云端签署说明', `<p>对外 / 对内签署、邀请他人签署、签章流程、企业认证与额度管理需要云签署服务与组织账号；本软件为离线本地工具，提供文字 / 图片签名、骑缝章与签署记录，不连接外部签署平台。</p>`); break;
        case 'info-connector': infoModal('外部连接器说明', `<p>OneNote、SharePoint、iManage 9/10、eDOCS、邮件 / 共享审阅追踪依赖外部服务与连接器，本机未配置。可使用「导出共享副本」「复制文件路径」后手动发送。</p>`); break;
        case 'info-access-extra': infoModal('高级辅助工具说明', `<p>本机提供：语言 / 标题 / Marked 基础标记、图片替代文本 /Alt、辅助功能检查报告与导出；完整 PDF/UA 结构化标签、阅读顺序编辑与公式转 MathML 需专用结构树编辑器，本机以基础整理替代。</p>`); break;
        case 'info-record-audio': infoModal('屏幕录制 / 录音', `<p>系统级屏幕录制与麦克风录音依赖 Windows 录屏与音频设备；本机提供「PDF 翻页录屏 GIF」与「页面截图 PNG」，适合演示文档内容。录屏列表可查看生成的文件。</p>`); break;
        default: toast('该功能请在对应标签中使用；本机替代入口见内容区说明', 'ok', 2600);
      }
    } catch (err) { fail(err); }
  }, false);

  // ───────────────────────────── 与主框架协作 ─────────────────────────────
  function renderSuite() { if (state.tab === 'suite') { render(); } }
  const prevSwitchTab = window.switchTab;
  window.switchTab = function (tab) { const r = prevSwitchTab.apply(this, arguments); if (tab === 'suite') renderSuite(); return r; };
  document.addEventListener('click', e => {
    const g = e.target.closest && e.target.closest('[data-fc-goto]'); if (!g) return;
    const sec = g.dataset.fcGoto || 'open';
    switchTab('file');
    setTimeout(() => { if (state.tab !== 'file') return; try { window.MohFileCenter && MohFileCenter.goto(sec); } catch (_) {} }, 70);
  }, false);

  window.MohSuite = { render, state: st, renderTopTabs, goto: (t) => { st.tab = t; if (state.tab === 'suite') renderSuite(); else switchTab('suite'); } };
  // 挂到 renderAll 之后（若 workflows 已更新支持 suite，则无需额外包装；此处兜底确保渲染）
  const prevRenderAll = window.renderAll;
  window.renderAll = function () { const r = prevRenderAll.apply(this, arguments); if (state.tab === 'suite' && !document.querySelector('#suiteMain')) renderSuite(); if (state.tab === 'suite') { renderRibbon(); } return r; };
})();
