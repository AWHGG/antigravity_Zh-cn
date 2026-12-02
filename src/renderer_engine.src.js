/* --- ANTIGRAVITY CHINESE LOCALIZATION START --- */
(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const rootEl = document.documentElement;
    if (!rootEl) return;

    // 单实例互斥锁：通过在根节点设置标记与全局变量，防止 preload 与 main world 重复初始化双重 MutationObserver
    try {
        if (rootEl.hasAttribute('data-ag-i18n-active') || (rootEl.dataset && rootEl.dataset.agHanhua === '1')) return;
        rootEl.setAttribute('data-ag-i18n-active', '1');
        if (rootEl.dataset) rootEl.dataset.agHanhua = '1';
    } catch(e) {}

    if (window.__AG_HANHUA_INSTALLED__) return;
    if (window.__AG_OBSERVER__) {
        try { window.__AG_OBSERVER__.disconnect(); } catch (e) {}
    }
    window.__AG_HANHUA_INSTALLED__ = true;

    // 排版护盾样式：仅对被汉化引擎实际翻译过的单行控件激活防拆规则，防止中文在窄容器中异常竖排挤压
    try {
        if (!document.getElementById('ag-chinese-layout-guard')) {
            const styleEl = document.createElement('style');
            styleEl.id = 'ag-chinese-layout-guard';
            styleEl.textContent = [
                '/* 仅对实际汉化过的菜单项、Tab 标签、下拉选项与单行小按钮激活防断字 */',
                '[data-ag-i18n-nowrap][role="menuitem"], [data-ag-i18n-nowrap][role="menuitemcheckbox"], [data-ag-i18n-nowrap][role="menuitemradio"], [data-ag-i18n-nowrap][role="tab"], [data-ag-i18n-nowrap][role="option"], button[data-ag-i18n-nowrap]:not(:has(p)):not(:has(div)):not([class*="flex-col"]):not([class*="text-left"]):not([class*="h-auto"]) { white-space: nowrap !important; }',
                '/* 气泡与提示允许自适应安全折行，防止超长中文横向穿透 */',
                '[role="tooltip"] { word-break: normal !important; overflow-wrap: break-word !important; }'
            ].join('\n');
            (document.head || document.documentElement).appendChild(styleEl);
        }
    } catch (e) {}

    // __AG_KERNEL__

    const translatedValues = new WeakMap();
    let isMutating = false;

    // 可翻译的 DOM 元素属性集合（统一规范，保证扫描、增量与拦截三处完全对齐）
    const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label', 'data-tooltip', 'data-tip', 'data-title', 'data-balloon'];
    const TRANSLATABLE_ATTRS_SET = new Set(TRANSLATABLE_ATTRS);

    // 原生原方法保存（供内部安全改写属性时绕过拦截器重入，严格避免递归）
    const origSetAttr = (typeof Element !== 'undefined' && Element.prototype) ? Element.prototype.setAttribute : null;
    const translatedAttrs = new WeakMap();
    const origTextSegments = new WeakMap();

    // 硬熔断标签：遇到时连同自身属性与整个子树直接切割，绝不向下探索（含代码、媒体、脚本与 SVG）
    const HARD_CUTOFF_TAGS = new Set([
        'SCRIPT', 'STYLE', 'CODE', 'PRE', 'KBD', 'SAMP', 'VAR',
        'SVG', 'CANVAS', 'SYMBOL', 'PATH', 'MATH', 'TEMPLATE',
        'AUDIO', 'VIDEO', 'SOURCE', 'TRACK', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT'
    ]);

    // 仅属性放行叶标签：位于安全区内时允许翻译 placeholder/title/aria-label，随后立即切割内部子节点探索
    const LEAF_ATTR_ONLY_TAGS = new Set(['INPUT', 'TEXTAREA']);

    // AI 流式正文与思维链单层原子选择器：仅匹配容器自身，绝不含祖先-后代组合器
    const AI_STREAM_PROSE_SELECTOR = [
        '[data-markdown-root]',
        '[data-testid="markdown-code-block-preview"]',
        '[data-testid="automation-instructions-markdown"]',
        '.cursor-edit',
        '[data-testid="browser-subagent-thinking"]',
        '[data-testid="side-question-followup-thinking"]',
        // 2.37.0 实时会话思维链正文（外层 session-live-thinking 折叠按钮放行）
        '[data-testid="session-live-thinking-body"]',
        // 2.36.0 AI 规划正文、进度正文、Feed 动态正文与步骤清单标题
        '[data-testid="planner-response-text"]',
        '[data-testid="progress-update-response-text"]',
        '[data-testid="planner-response-debug-error"]',
        '[data-testid="feed-card-latest-reply"]',
        '[data-testid="feed-card-now-doing"]',
        '[data-testid="feed-details-plan-content"]',
        '[data-testid="step-plan-item"]',
        '.animate-markdown',
        '.md-divider-spacing',
        '.prose',
        '.markdown-body',
        '[class*="markdown"]',
        '[class*="rich-text"]',
        '[class*="message-body"]',
        '[data-thought]',
        '[data-thinking]',
        '[data-cot]',
        '[data-role="thought"]',
        '.thought-body',
        '.thought-content',
        '.thinking-process',
        '.reasoning-content',
        '.stream-thought',
        '.cot-content',
        '.collapsible-thought-content',
        '[data-testid*="thinking-collapsible-content"]',
        '[data-testid*="thinking-content"]',
        '[data-is-streaming]',
        '[data-streaming]',
        '[data-is-generating]'
    ].join(', ');

    // 编辑器视口、用户输入、面包屑、Diff 与终端输出单层原子选择器：全部拆为单层自身匹配，严禁向上回溯祖先
    const FORBIDDEN_SUBTREE_SELECTOR = [
        // Monaco / VS Code 代码行视口（释放边距槽 .margin / .glyph-margin 加号气泡）
        '.lines-content', '[class*="lines-content"]', '.view-lines', '[class*="view-lines"]', '.view-line', '[class*="view-line"]',
        '.decorationsOverviewRuler', '.parameter-hints-widget',
        // CodeMirror 5 & 6 代码容器
        '.cm-content', '[class*="cm-content"]', '.cm-line', '[class*="cm-line"]', '.cm-scroller',
        '.CodeMirror-lines', '.CodeMirror-line', '.CodeMirror-code',
        // Ace Editor 代码容器
        '.ace_content', '.ace_line', '[class*="ace_line"]', '.ace_layer', '.ace_text-layer',
        // 语法高亮与代码块 / Diff 行内容：
        // - .line-number 仅硬切非文件预览器行号槽，放行 [data-testid="code-gutter"] 内的折叠按钮与非换行态蓝色 + 评论按钮；
        // - .line-content 改由 isHardBlockedSelf 按结构事实精细判定（含 [data-line-tokens] 时放行外框并在 [data-line-tokens] 处硬切，不含则整树硬切）
        '.hljs', '[class*="hljs-"]', '[class*="shiki"]',
        '.code-block', '.line-number:not([data-testid="code-gutter"])', '[data-line-tokens]',
        // 终端字符屏与命令结果
        '.xterm-screen', '.xterm-rows', '.xterm-row', '.xterm-accessibility', '.xterm-accessibility-tree',
        '[class*="terminal-screen"]', '[class*="terminal-rows"]',
        '[class*="tool-call-result"]', '[class*="terminal-output"]',
        // 用户富文本输入区（裸 <input>/<textarea> 含 role="searchbox"/"textbox" 时由 LEAF_ATTR_ONLY_TAGS 仅翻译 placeholder/aria-label，不碰输入值）
        '[contenteditable="true"]', '[role="textbox"]:not(input):not(textarea)', '[role="searchbox"]:not(input):not(textarea)',
        // 公式与官方免翻标记
        '.katex', '.katex-html', '[translate="no"]', '.notranslate',
        // v44.9.1 / 2.33.0 / 2.36.0 用户消息气泡、队友消息、正文、随访提问、多选题、批注、LSP 悬停/引用、语音转录、文档数据与内置浏览器隔离（外层操作栏放行）
        '[data-testid="user-message-bubble"]',
        '[data-testid="user-message-content"]',
        '[data-testid="teammate-message-bubble"]',
        '[data-testid="teammate-message-content"]',
        '[data-testid="side-question-followup-user"]',
        '[data-testid="side-question-quote-pill"]',
        '[data-testid="side-question-tab-header-name"]',
        '[data-testid="user-message-document-chip"]',
        '[data-testid="chat-mention-chip"]',
        '[data-testid="comment-card-text"]',
        '[data-testid="pill-comment-anchor-text"]',
        '[data-testid="breadcrumb-segment"]',
        '[data-testid="rename-conversation-input"]',
        '[data-testid="ssh-host-project-item"]',
        '[data-testid="ssh-host-label"]',
        '[data-testid="project-selector-github-repo-item"]',
        '[data-testid="lsp-symbol-hover-card"]',
        '[data-testid="lsp-hover-signature"]',
        '[data-testid="lsp-hover-body"]',
        '[data-testid="lsp-reference-item"]',
        '[data-testid="transcript-line-text"]',
        '[data-testid="live-user-turn"]',
        '[data-testid="live-agent-turn"]',
        '[data-testid="voice-transcript-summary-lead"]',
        '[data-testid="voice-transcript-summary-point"]',
        '[data-testid="voice-picker-name"]',
        '[data-testid="ask-question-header-text"]',
        '[data-testid="ask-question-option-text"]',
        '[data-testid="ask-question-option-hover-card"]',
        '[data-testid="ask-question-entry-readonly"]',
        '[data-testid="csv-scroll-viewport"]',
        '[data-testid="pdf-text-layer"]',
        '[data-testid="webview-download-filename"]',
        '[data-testid="webview-prompt-origin"]',
        '[data-testid="webview-prompt-message"]',
        '[data-testid="url-security-host"]',
        '[data-testid="external-link-confirm-uri"]',
        '[data-testid="browser-cert-error-code"]',
        '[data-testid="webview-device-chooser-option"]',
        '[data-testid="browser-autocomplete-option"]',
        '[data-testid="credential-host-chips"]',
        '[data-testid="chat-credential-card-hosts"]',
        '[data-testid="trigger-cel-functions"]',
        '[data-testid="branch-pill-label"]',
        '[data-testid="branch-repo-label"]',
        '[data-testid="jj-previous-worktree-option"]',
        '[data-testid="file-title-name"]',
        '[data-testid="automation-name"]',
        '[data-testid="browser-url-display"]',
        '[data-testid="builtin-browser-download-dir-value"]',
        '[data-testid="markdown-frontmatter"]',
        '[data-testid="artifact-card-header"]',
        '[data-testid="coordinator-card-title"]',
        '[data-testid="coordinator-card-latest-line"]',
        '[data-testid="coordinator-hover-card-title"]',
        '[data-testid="coordinator-hover-card-description"]',
        '[data-testid="sidebar-agent-hover-card-title"]',
        '[data-testid="sidebar-agent-hover-card-description"]',
        '[data-testid="subagent-tab-header-title"]',
        '[data-testid="session-ref-title"]',
        '[data-testid="session-ref-snippet"]',
        '[data-testid="session-ref-hover-messages"]',
        '[data-testid="session-speaker-label"]',
        '[data-testid="agent-remote-session-search-result"]',
        '[data-testid="media-modal-title"]',
        '[data-testid="doc-row-title"]',
        '[data-testid="running-group-title"]',
        '[data-testid="hover-card-subtitle"]',
        '[data-testid="hover-card-description"]',
        '[data-testid="context-provider-hover-card-title"]',
        '[data-testid="context-provider-hover-card-description"]',
        '[data-testid^="terminal-cwd-"]',
        '[data-testid^="github-repo-option-"]',
        '[data-testid^="gcp-project-combobox-option-"]',
        '[data-testid^="project-selector-machine-trigger-"]',
        '[data-testid="ssh-config-file-name"][tabindex]',
        // 2.37.0 引用消息块、回应者行、插件作者/自定义视图标题、Sidecar 项目链接、GitHub 深链、实体芯片、密钥技术标签、语音气泡与导航分组标题
        '[data-testid="session-message-quote-block"]',
        '[data-testid="session-reaction-reactor-row"]',
        '[data-testid="plugin-detail-footer-author"]',
        '[data-testid="plugin-view-title-bar-title"]',
        '[data-testid="mobile-plugin-view-title"]',
        '[data-testid="custom-view-pane-title"]',
        '[data-testid="sidecar-project-link"]',
        '[data-testid="github-hover-deep-link-target"]',
        '[data-testid="entity-pill"]',
        '[data-testid="credential-auth-pill"]',
        '[data-testid="voice-user-message"]',
        '[data-testid="voice-agent-message"]',
        '[data-titled="true"]'
    ].join(', ');

    // 宿主可选追加单层硬熔断选择器（客户端默认为空数组；IDE 宿主注入 VS Code 代码/文件树/终端/日志专属禁区）
    const EXTRA_HARD_CUTOFF_SELECTORS = [/* __AG_EXTRA_HARD_CUTOFF__ */];
    // 单层硬熔断总选择器：自外向内扫描走到命中容器时立即整树切割，不再探索任何子元素
    const HARD_CUTOFF_SELECTOR = EXTRA_HARD_CUTOFF_SELECTORS.length > 0
        ? FORBIDDEN_SUBTREE_SELECTOR + ', ' + AI_STREAM_PROSE_SELECTOR + ', ' + EXTRA_HARD_CUTOFF_SELECTORS.join(', ')
        : FORBIDDEN_SUBTREE_SELECTOR + ', ' + AI_STREAM_PROSE_SELECTOR;

    // 复合容器分层下推作用域位掩码：由外层识别复合容器后逐层向下传递，严禁子元素使用 closest() 回溯
    const SCOPE_CONV_ROW = 1;
    // 含用户命名标题/路径/主机名的复合容器（下推至 [class*="truncate"] 即硬熔断，放行外层与非截断 UI 控件）
    const SCOPE_PROJECT_HEADER = 2;
    const SCOPE_HOVER_CARD = 4;
    const SCOPE_USER_TURN = 8;
    const SCOPE_SUGGEST = 16;
    const SCOPE_FILE_TREE = 32;
    const SCOPE_TECH = 64;
    const SCOPE_SCHEDULE_EDITOR = 128;

    const CONV_ROW_ROOT_SELECTOR = '[data-testid^="conversation-row-"], [data-testid="conversation-item"]';
    const PROJECT_HEADER_ROOT_SELECTOR = [
        '[data-testid="project-header"]',
        '[data-testid="project-selector-item"]',
        '[data-testid="lifted-context-menu-trigger"]',
        '[class*="headerbtn"]',
        '[data-testid="branch-option"]',
        '[data-testid="ssh-connect-host-option"]',
        // 2.36.0 新增复合列表/卡片容器：下推隔离截断标题/域名/命令/提问正文，保留状态徽章与操作按钮
        '[data-testid="feed-card-body"]',
        '[data-testid="running-row"]',
        '[data-testid^="terminal-item-"]',
        '[data-testid="side-question-question"]',
        '[data-testid="browser-site-data-site"]',
        '[data-testid^="sidebar-agent-row-"]',
        '[data-testid^="sidecar-row-"]',
        '[data-testid="bottom-terminal-panel-active-shell"]',
        // 2.37.0 新增复合列表/卡片容器：下推隔离截断产物名/文档名/触发器名/终端名，保留外层状态与按钮
        '[data-testid="feed-card-plan"]',
        '[data-testid="feed-card-gdoc"]',
        '[data-testid="cloud-trigger-row"]',
        '[data-testid^="bottom-terminal-panel-row-"]',
        '[data-testid^="overview-terminal-"]'
    ].join(', ');
    const HOVER_CARD_ROOT_SELECTOR = '[data-hover-card-popup]';
    const USER_TURN_ROOT_SELECTOR = '[data-message-author="user"], [data-turn-role="user"], [class*="user-input-step"], [data-testid*="user-input-step"], [data-queued-msg-id]';
    const TECH_CONTAINER_ROOT_SELECTOR = '[class*="artifact-"], [data-testid*="tool-call-content"], [class*="tool-call-details"], [data-testid*="view-file"], [data-testid*="run-command"], [class*="group/terminal-card"], [data-testid="permission-trigger-command"]';
    const ALL_SCOPE_ROOT_SELECTOR = [
        CONV_ROW_ROOT_SELECTOR,
        PROJECT_HEADER_ROOT_SELECTOR,
        HOVER_CARD_ROOT_SELECTOR,
        USER_TURN_ROOT_SELECTOR,
        '.suggest-widget',
        '[data-testid="tab-file-tree-sidebar"]',
        TECH_CONTAINER_ROOT_SELECTOR,
        '[data-testid="automation-schedule-editor"]'
    ].join(', ');

    const CONTROL_SELECTOR = 'button, [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="tab"], [role="option"]';
    const CONV_ROW_CUTOFF_SELECTOR = '[class*="truncate"], [data-testid="inline-edit-input"]';

    // 精细探测 .line-content 是否具备 [data-line-tokens] 隔离层（仅看第 1~2 层直接子节点，O(1) 常数步且零回溯）：
    // 文件预览器常规分支直接子元素即为 div[data-line-tokens]，RTL+折叠分支为 div[dir="rtl"] > span[data-line-tokens]
    function hasDirectLineTokens(el) {
        for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
            if (c.hasAttribute('data-line-tokens')) return true;
            const firstGrand = c.firstElementChild;
            if (firstGrand && firstGrand.hasAttribute('data-line-tokens')) return true;
        }
        return false;
    }

    // 当前节点自身熔断检查：仅检查当前节点自身及其外层下传的 scope，零祖先查询
    function isHardBlockedSelf(el, scope) {
        if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
        const tag = el.tagName ? String(el.tagName).toUpperCase() : '';
        if (HARD_CUTOFF_TAGS.has(tag)) return true;
        if (typeof el.matches !== 'function') return false;
        const hasAttrs = !!(el.attributes && el.attributes.length > 0);
        // HARD_CUTOFF_SELECTOR 全部为属性/类名选择器，无任何裸标签选择器；无属性节点可直接跳过匹配
        if (hasAttrs && el.matches(HARD_CUTOFF_SELECTOR)) return true;
        // 精细化 .line-content 硬熔断：Diff 视图（group/line）及一切无 [data-line-tokens] 隔离层的裸代码行直接整树硬切；
        // 文件预览器 .line-content 内部代码正文均包裹于 [data-line-tokens] 内，放行外框以翻译蓝色 + 评论按钮与折叠徽章
        if (hasAttrs && el.classList && el.classList.contains('line-content')) {
            if (el.classList.contains('group/line') || !hasDirectLineTokens(el)) return true;
        }
        if (scope !== 0) {
            if (scope & SCOPE_CONV_ROW) {
                if (tag === 'A') return true;
                if (hasAttrs && el.matches(CONV_ROW_CUTOFF_SELECTOR)) return true;
                // v44.9.1 会话行左侧内容列（含标题与项目/worktree 副标题，排除右侧 .shrink-0 按钮与时间栏）
                if (hasAttrs && el.classList && el.classList.contains('grow') && el.classList.contains('min-w-0')) return true;
            }
            if (hasAttrs && (scope & SCOPE_PROJECT_HEADER) && el.matches('[class*="truncate"]')) return true;
            if (hasAttrs && (scope & SCOPE_HOVER_CARD) && el.matches('[class*="line-clamp-3"], [data-testid="hover-card-title"]')) return true;
            if ((scope & SCOPE_USER_TURN) && (tag === 'P' || (hasAttrs && el.matches('.whitespace-pre-wrap, [data-quotable="true"], .flex-1.line-clamp-2')))) return true;
            if (hasAttrs && (scope & SCOPE_SUGGEST) && el.matches('.monaco-list')) return true;
            if (hasAttrs && (scope & SCOPE_FILE_TREE) && el.matches('[role="tree"]')) return true;
            if (hasAttrs && (scope & SCOPE_TECH) && el.matches('.font-mono')) return true;
        }
        return false;
    }

    // 自外向内派生传递给直接子节点的作用域掩码
    function deriveChildScope(el, parentScope) {
        if (!el || !el.attributes || el.attributes.length === 0 || typeof el.matches !== 'function' || !el.matches(ALL_SCOPE_ROOT_SELECTOR)) {
            return parentScope;
        }
        let next = parentScope;
        if (el.matches(CONV_ROW_ROOT_SELECTOR)) next |= SCOPE_CONV_ROW;
        if (el.matches(PROJECT_HEADER_ROOT_SELECTOR)) next |= SCOPE_PROJECT_HEADER;
        if (el.matches(HOVER_CARD_ROOT_SELECTOR)) next |= SCOPE_HOVER_CARD;
        if (el.matches(USER_TURN_ROOT_SELECTOR)) next |= SCOPE_USER_TURN;
        if (el.matches('.suggest-widget')) next |= SCOPE_SUGGEST;
        if (el.matches('[data-testid="tab-file-tree-sidebar"]')) next |= SCOPE_FILE_TREE;
        if (el.matches(TECH_CONTAINER_ROOT_SELECTOR)) next |= SCOPE_TECH;
        if (el.matches('[data-testid="automation-schedule-editor"]')) next |= SCOPE_SCHEDULE_EDITOR;
        return next;
    }

    function resolveNextControl(el, tag, activeControl) {
        if (!el) return activeControl;
        if (tag === 'BUTTON') return el;
        if (el.attributes && el.attributes.length > 0 && typeof el.matches === 'function' && el.matches(CONTROL_SELECTOR)) {
            return el;
        }
        return activeControl;
    }

    // 漏译采集池：用于记录非禁区未命中字典的英文文本，供 CDP 自动化工具导出
    const missedTexts = new Set();
    const MISSED_TEXTS_MAX = 5000;

    // 漏译记录助手：文本节点与元素属性共用同一套采集门禁（含英文字母、无中文、非代码特征、非行号锚点）
    function recordMissedText(valNorm) {
        if (!valNorm) return;
        if (!/[a-zA-Z]/.test(valNorm)) return;
        if (/[\u4e00-\u9fa5]/.test(valNorm)) return;
        if (isCodeLikeText(valNorm)) return;
        if (/^#L\d+(-\d+)?$/i.test(valNorm)) return;
        if (missedTexts.size < MISSED_TEXTS_MAX) missedTexts.add(valNorm);
    }

    function translateAttrValue(v, node, scope) {
        if (!v || typeof v !== 'string') return null;
        // 已含中文的属性值直接短路：避免已译属性重跑快捷键正则 + 50 余个动态正则全管线
        if (/[\u4e00-\u9fa5]/.test(v)) return null;
        return translateString(v, node || null, scope || 0);
    }

    function translateDocumentTitle(title) {
        if (!title || typeof title !== 'string') return title;
        const valNorm = norm(title);
        if (!valNorm) return title;
        const exact = lookup(valNorm);
        if (exact !== null) return exact;
        // 复合标题分段匹配（例如 "New chat — Antigravity" / "Settings - Antigravity"）
        // 分段回调必须区分"命中空译值"（品牌隐藏）与"未命中"，避免空串被 || 链吞掉
        const compound = translateCompoundTitle(title, part => {
            const partExact = lookup(part);
            if (partExact !== null) return partExact;
            const partTrans = translateString(part, null);
            return partTrans !== null ? partTrans : part;
        });
        if (compound !== null) return compound;
        const fallback = translateString(valNorm, null);
        return fallback !== null ? fallback : title;
    }

    function shouldSkipElementAttr(node, lowerAttr) {
        if (lowerAttr !== 'title' || !node || typeof node.getAttribute !== 'function') return false;
        const tid = node.getAttribute('data-testid');
        // 权限触发命令行的 title 承载原始命令正文，避免单词命令（如 open/status）被误译
        return tid === 'permission-trigger-command';
    }

    function translateOneAttr(node, attr, scope) {
        if (!node || node.nodeType !== Node.ELEMENT_NODE) return;
        if (shouldSkipElementAttr(node, String(attr || '').toLowerCase())) return;
        const v = node.getAttribute(attr);
        if (!v) return;
        const nodeCache = translatedAttrs.get(node);
        if (nodeCache && nodeCache.get(attr) === v) return;
        const trans = translateAttrValue(v, node, scope);
        if (trans !== null && trans !== v) {
            let mapForNode = nodeCache;
            if (!mapForNode) {
                mapForNode = new Map();
                translatedAttrs.set(node, mapForNode);
            }
            mapForNode.set(attr, trans);
            isMutating = true;
            try {
                if (origSetAttr) origSetAttr.call(node, attr, trans);
                else node.setAttribute(attr, trans);
            } finally {
                isMutating = false;
            }
        } else if (trans === null) {
            recordMissedText(norm(v));
        }
    }

    function translateElementAttrs(node, scope) {
        if (!node || node.nodeType !== Node.ELEMENT_NODE) return;
        // 无属性元素快速跳过：首屏全量扫描中大量 div/span 无任何属性，免去固定 7 次 getAttribute 空转
        if (!node.attributes || node.attributes.length === 0) return;
        for (const attr of TRANSLATABLE_ATTRS) translateOneAttr(node, attr, scope);
    }

    // 严格自外向内通路门禁：从根节点 documentElement 一层层向下检查外层容器，
    // 任一外层触发熔断则整树切割返回 -1；仅当沿途全部安全且到达 targetEl 自身未熔断时返回累计作用域掩码（>= 0）。
    // 绝不调用 targetEl.closest() 或向上追溯 parentElement。
    function resolveTopDownScope(targetEl) {
        const docRoot = document.documentElement || document.body;
        if (!docRoot || !targetEl || targetEl.nodeType !== Node.ELEMENT_NODE || targetEl.isConnected === false) return -1;
        let curr = docRoot;
        let scope = 0;
        while (curr) {
            if (isHardBlockedSelf(curr, scope)) return -1;
            if (curr === targetEl) return scope;
            if (typeof curr.tagName === 'string' && LEAF_ATTR_ONLY_TAGS.has(curr.tagName.toUpperCase())) return -1;
            scope = deriveChildScope(curr, scope);
            let next = null;
            let child = curr.firstElementChild;
            while (child) {
                if (child === targetEl || (typeof child.contains === 'function' && child.contains(targetEl))) {
                    next = child;
                    break;
                }
                child = child.nextElementSibling;
            }
            curr = next;
        }
        return -1;
    }

    function cacheTranslatedAttr(node, attr, val) {
        let mapForNode = translatedAttrs.get(node);
        if (!mapForNode) {
            mapForNode = new Map();
            translatedAttrs.set(node, mapForNode);
        }
        mapForNode.set(attr, val);
    }

    // 原生属性 Setter 拦截器：先从根节点自外向内验证所属安全区并计算作用域再即时翻译，未挂载或处于禁区子树内绝不提前误翻
    try {
        if (typeof Element !== 'undefined' && Element.prototype && origSetAttr) {
            Element.prototype.setAttribute = function(name, value) {
                const lowerName = typeof name === 'string' ? name.toLowerCase() : '';
                if (!isMutating && typeof value === 'string' && TRANSLATABLE_ATTRS_SET.has(lowerName) && !shouldSkipElementAttr(this, lowerName)) {
                    if (!/[\u4e00-\u9fa5]/.test(value)) {
                        const scope = resolveTopDownScope(this);
                        if (scope >= 0) {
                            const trans = translateAttrValue(value, this, scope);
                            if (trans !== null) {
                                value = trans;
                                cacheTranslatedAttr(this, lowerName, value);
                                isMutating = true;
                                try { return origSetAttr.call(this, name, value); } finally { isMutating = false; }
                            }
                        }
                    }
                }
                return origSetAttr.call(this, name, value);
            };
        }

        if (typeof HTMLElement !== 'undefined' && HTMLElement.prototype) {
            const origTitleDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'title');
            if (origTitleDesc && origTitleDesc.set) {
                Object.defineProperty(HTMLElement.prototype, 'title', {
                    set: function(val) {
                        if (!isMutating && typeof val === 'string' && !/[\u4e00-\u9fa5]/.test(val) && !shouldSkipElementAttr(this, 'title')) {
                            const scope = resolveTopDownScope(this);
                            if (scope >= 0) {
                                const trans = translateAttrValue(val, this, scope);
                                if (trans !== null) {
                                    val = trans;
                                    cacheTranslatedAttr(this, 'title', val);
                                    isMutating = true;
                                    try { origTitleDesc.set.call(this, val); return; } finally { isMutating = false; }
                                }
                            }
                        }
                        origTitleDesc.set.call(this, val);
                    },
                    get: origTitleDesc.get,
                    configurable: true,
                    enumerable: true
                });
            }
        }

        // document.title 拦截器：拦截页面标题动态设置，即时汉化窗口与标签栏标题
        const docProto = (typeof Document !== 'undefined' && Document.prototype) || (typeof HTMLDocument !== 'undefined' && HTMLDocument.prototype);
        if (docProto) {
            const origDocTitleDesc = Object.getOwnPropertyDescriptor(docProto, 'title');
            if (origDocTitleDesc && origDocTitleDesc.set) {
                Object.defineProperty(docProto, 'title', {
                    set: function(val) {
                        if (typeof val === 'string' && !/[\u4e00-\u9fa5]/.test(val)) {
                            const trans = translateDocumentTitle(val);
                            if (trans !== null) val = trans;
                        }
                        origDocTitleDesc.set.call(this, val);
                    },
                    get: origDocTitleDesc.get,
                    configurable: true,
                    enumerable: true
                });
            }
        }
    } catch (e) {}

    // 文本节点翻译执行器：仅由自外向内安全遍历抵达后调用，不再自行向上追溯父容器判定安全区
    function translateTextNode(node, containerEl, activeControl, inTitle, scope) {
        try {
            if (!node || node.nodeType !== Node.TEXT_NODE) return;
            const originalVal = node.nodeValue;
            if (!originalVal || originalVal.trim().length < 1) return;
            if (translatedValues.get(node) === originalVal) return;

            if (originalVal.toLowerCase().includes('pack.info')) {
                if (containerEl && containerEl.getAttribute('translate') !== 'no') {
                    if (origSetAttr) origSetAttr.call(containerEl, 'translate', 'no');
                    else containerEl.setAttribute('translate', 'no');
                }
                return;
            }

            // 文档窗口标题（<title> 文本，标志由外层 TITLE 容器下传）：走复合标题分段翻译
            if (inTitle) {
                if (!/[\u4e00-\u9fa5]/.test(originalVal)) {
                    const tTrans = translateDocumentTitle(originalVal);
                    if (tTrans !== null && tTrans !== originalVal) {
                        translatedValues.set(node, tTrans);
                        isMutating = true;
                        try {
                            node.nodeValue = tTrans;
                        } finally {
                            isMutating = false;
                        }
                    }
                }
                return;
            }

            const valNorm = norm(originalVal);
            // 多节点混合容器内带尾随空格的限定词 "No " / "On " 不得走单词精确字典误翻为 "否 "/"开启 "
            if (containerEl && containerEl.childNodes && containerEl.childNodes.length > 1 && /\s$/.test(originalVal) && /^(no|on)$/i.test(valNorm)) {
                return;
            }

            // 字典精确命中前置：绝大多数 UI 文本是人工维护的字典键，O(1) 直查跳过代码特征正则链；
            // 仅大小写敏感精确键前置，未命中才走代码守卫与完整管线（大小写回退留在守卫之后）
            const exactTrans = lookupExact(valNorm);
            let transRes;
            if (exactTrans !== null) {
                transRes = exactTrans;
            } else {
                // 文本物理特征与代码语法防御（内核统一提供）：保护代码片段、路径与命令行
                if (isCodeLikeText(valNorm)) return;
                transRes = translateString(originalVal, containerEl, scope);
            }
            // 区分"未命中"（null）与"命中空译值"（品牌隐藏）：
            // 未命中直接记录漏译池并返回，避免把 leadingWs + originalVal + trailingWs 重复拼接导致首尾空格翻倍
            if (transRes === null) {
                recordMissedText(valNorm);
                return;
            }

            // 空格保真：保留完整首尾空白段（pre-line/pre-wrap 容器内的缩进与列对齐不塌缩）
            const wsLead = originalVal.match(/^\s+/);
            const wsTrail = originalVal.match(/\s+$/);
            const leadingWs = wsLead ? wsLead[0] : '';
            const trailingWs = wsTrail ? wsTrail[0] : '';
            const finalVal = leadingWs + transRes + trailingWs;
            if (finalVal !== originalVal) {
                translatedValues.set(node, finalVal);
                isMutating = true;
                try {
                    node.nodeValue = finalVal;
                    // 由外向内下传的单行控件标记：直接激活防异常竖排，零 closest() 回溯
                    if (activeControl && !activeControl.hasAttribute('data-ag-i18n-nowrap')) {
                        if (origSetAttr) origSetAttr.call(activeControl, 'data-ag-i18n-nowrap', '1');
                        else activeControl.setAttribute('data-ag-i18n-nowrap', '1');
                    }
                } finally {
                    isMutating = false;
                }
            }
        } catch (e) {}
    }

    // 纯文本分片容器整体聚合翻译：React 常将 "No ", name, " yet" 拆成多个相邻 Text 节点，
    // 从外层无子元素容器进入时先拼接还原整体文案并写入首节点、置空其余分片，防止首词 "No " 误译为 "否 "。
    function tryCoalescePureTextElement(el, activeControl, scope) {
        if (!el || el.childElementCount !== 0 || !el.childNodes || el.childNodes.length < 2) return false;
        const textNodes = [];
        for (let c = el.firstChild; c; c = c.nextSibling) {
            if (c.nodeType === Node.TEXT_NODE) textNodes.push(c);
        }
        if (textNodes.length < 2) return false;
        if (textNodes.every(t => translatedValues.get(t) === t.nodeValue)) return true;

        const segs = textNodes.map(t => (
            translatedValues.get(t) === t.nodeValue && origTextSegments.has(t)
                ? origTextSegments.get(t)
                : (t.nodeValue || '')
        ));
        const fullRaw = segs.join('');
        const fullNorm = norm(fullRaw);
        if (!fullNorm) return false;

        if (fullNorm.toLowerCase().includes('pack.info')) {
            if (el.getAttribute('translate') !== 'no') {
                if (origSetAttr) origSetAttr.call(el, 'translate', 'no');
                else el.setAttribute('translate', 'no');
            }
            return true;
        }

        const exactTrans = lookupExact(fullNorm);
        let transRes;
        if (exactTrans !== null) {
            transRes = exactTrans;
        } else {
            if (isCodeLikeText(fullNorm)) return true;
            transRes = translateString(fullRaw, el, scope);
        }
        if (transRes === null) {
            // 若该纯文本分片容器此前曾被聚合翻译且 React 更新后变为不可译原文，无损还原各分片避免残留旧译文/空分片
            if (textNodes.some(t => origTextSegments.has(t))) {
                isMutating = true;
                try {
                    for (let i = 0; i < textNodes.length; i++) {
                        const tn = textNodes[i];
                        if (tn.nodeValue !== segs[i]) tn.nodeValue = segs[i];
                        origTextSegments.delete(tn);
                        translatedValues.delete(tn);
                    }
                } finally {
                    isMutating = false;
                }
            }
            return false;
        }

        const wsLead = fullRaw.match(/^\s+/);
        const wsTrail = fullRaw.match(/\s+$/);
        const finalVal = (wsLead ? wsLead[0] : '') + transRes + (wsTrail ? wsTrail[0] : '');
        const primary = textNodes.find((_, idx) => segs[idx].length > 0) || textNodes[0];

        isMutating = true;
        try {
            for (let i = 0; i < textNodes.length; i++) {
                const tn = textNodes[i];
                origTextSegments.set(tn, segs[i]);
                const nextVal = tn === primary ? finalVal : '';
                if (tn.nodeValue !== nextVal) tn.nodeValue = nextVal;
                translatedValues.set(tn, nextVal);
            }
            if (finalVal !== fullRaw && activeControl && !activeControl.hasAttribute('data-ag-i18n-nowrap')) {
                if (origSetAttr) origSetAttr.call(activeControl, 'data-ag-i18n-nowrap', '1');
                else activeControl.setAttribute('data-ag-i18n-nowrap', '1');
            }
        } finally {
            isMutating = false;
        }
        return true;
    }

    // 自外向内整树扫描器：从已校验安全的节点逐层向下检查，遇到熔断容器整体切割不再探索子元素
    // Shadow DOM 一律不穿透不翻译（宿主在安全区时其自身属性照常翻译）
    function walkTopDown(el, scope, activeControl) {
        if (!el || el.nodeType !== Node.ELEMENT_NODE) return;
        if (isHardBlockedSelf(el, scope)) return;

        translateElementAttrs(el, scope);

        const tag = el.tagName ? String(el.tagName).toUpperCase() : '';
        if (LEAF_ATTR_ONLY_TAGS.has(tag)) return;

        const childScope = deriveChildScope(el, scope);
        const nextControl = resolveNextControl(el, tag, activeControl);
        const inTitle = tag === 'TITLE';

        if (!inTitle && tryCoalescePureTextElement(el, nextControl, childScope)) return;

        let child = el.firstChild;
        while (child) {
            if (child.nodeType === Node.TEXT_NODE) {
                if (child.nodeValue && child.nodeValue.trim()) {
                    translateTextNode(child, el, nextControl, inTitle, childScope);
                }
            } else if (child.nodeType === Node.ELEMENT_NODE) {
                walkTopDown(child, childScope, nextControl);
            }
            child = child.nextSibling;
        }
    }

    // 自外向内增量剪枝扫描：MutationObserver 触发的变更节点一律从根一层层校验到达，
    // 沿途任一外层命中熔断即整树切割抛弃，绝不从变更子节点向上追溯父容器。
    function scanTargetsFromRoot(targetsSet, attrMap) {
        const docRoot = document.documentElement || document.body;
        if (!docRoot) return;
        // 预清理已脱树目标：防止 React 卸载节点使 targetsSet 始终非空而拖慢整树遍历
        for (const t of Array.from(targetsSet)) {
            if (!t || t.isConnected === false) targetsSet.delete(t);
        }
        for (const aEl of Array.from(attrMap.keys())) {
            if (!aEl || aEl.isConnected === false) attrMap.delete(aEl);
        }
        if (targetsSet.size === 0 && attrMap.size === 0) return;

        // 外层容器向下批量剪除已归属该子树的待扫目标（严格自外向内，零祖先回溯）
        function pruneSubtreeTargets(el) {
            if (!el || typeof el.contains !== 'function') return;
            for (const t of Array.from(targetsSet)) {
                if (t === el || el.contains(t)) targetsSet.delete(t);
            }
            for (const aEl of Array.from(attrMap.keys())) {
                if (aEl === el || el.contains(aEl)) attrMap.delete(aEl);
            }
        }

        function visit(el, scope, activeControl) {
            if (!el || el.nodeType !== Node.ELEMENT_NODE) return;
            if (targetsSet.size === 0 && attrMap.size === 0) return;
            if (isHardBlockedSelf(el, scope)) {
                // 命中硬熔断容器（如 AI 流式 Markdown、代码块、终端）：立即清理其内部所有目标并整树切割，
                // 让外层循环可立即短路退出，避免剩余兄弟子树白跑全量 contains 检测
                pruneSubtreeTargets(el);
                return;
            }

            if (targetsSet.has(el)) {
                targetsSet.delete(el);
                pruneSubtreeTargets(el);
                walkTopDown(el, scope, activeControl);
                return;
            }

            if (attrMap.has(el)) {
                const attrs = attrMap.get(el);
                attrMap.delete(el);
                if (attrs) {
                    for (const attrName of attrs) translateOneAttr(el, attrName, scope);
                }
            }

            const tag = el.tagName ? String(el.tagName).toUpperCase() : '';
            if (LEAF_ATTR_ONLY_TAGS.has(tag)) {
                pruneSubtreeTargets(el);
                return;
            }

            const childScope = deriveChildScope(el, scope);
            const nextControl = resolveNextControl(el, tag, activeControl);
            const inTitle = tag === 'TITLE';

            if (!inTitle && el.childElementCount === 0 && el.childNodes && el.childNodes.length > 1) {
                let hasDirtyTextChild = false;
                for (let c = el.firstChild; c; c = c.nextSibling) {
                    if (targetsSet.has(c)) {
                        hasDirtyTextChild = true;
                        break;
                    }
                }
                if (hasDirtyTextChild && tryCoalescePureTextElement(el, nextControl, childScope)) {
                    for (let c = el.firstChild; c; c = c.nextSibling) targetsSet.delete(c);
                    return;
                }
            }

            let child = el.firstChild;
            while (child && (targetsSet.size > 0 || attrMap.size > 0)) {
                if (child.nodeType === Node.TEXT_NODE) {
                    if (targetsSet.has(child)) {
                        targetsSet.delete(child);
                        if (child.nodeValue && child.nodeValue.trim()) {
                            translateTextNode(child, el, nextControl, inTitle, childScope);
                        }
                    }
                } else if (child.nodeType === Node.ELEMENT_NODE) {
                    let needDescend = targetsSet.has(child) || attrMap.has(child);
                    if (!needDescend && child.firstChild && typeof child.contains === 'function') {
                        for (const t of targetsSet) {
                            if (child.contains(t)) {
                                needDescend = true;
                                break;
                            }
                        }
                        if (!needDescend) {
                            for (const aEl of attrMap.keys()) {
                                if (child.contains(aEl)) {
                                    needDescend = true;
                                    break;
                                }
                            }
                        }
                    }
                    if (needDescend) {
                        visit(child, childScope, nextControl);
                    }
                }
                child = child.nextSibling;
            }
        }

        visit(docRoot, 0, null);
    }

    // 导出未命中采集结果：供 CDP 自动化脚本调用导出
    // 暴露引擎版本号：供运行诊断与仓库版本比对
    window.__AG_I18N_VERSION__ = AG_I18N_VERSION;

    window.__AG_MISSED_TEXTS__ = missedTexts;
    window.__AG_DUMP_MISSING__ = function() {
        const arr = Array.from(missedTexts).sort();
        console.log('[AG汉化] 未翻译文案 ' + arr.length + ' 条:\n' + arr.join('\n'));
        return arr;
    };

    // 增量变更缓冲池：去重存储待从根自顶向下校验的目标节点与属性变更
    const pendingNodeTargets = new Set();
    const pendingAttrTargets = new Map();
    const PENDING_QUEUE_LIMIT = 200;
    let isFlushScheduled = false;

    function queueAttrTarget(el, attrName) {
        let s = pendingAttrTargets.get(el);
        if (!s) {
            s = new Set();
            pendingAttrTargets.set(el, s);
        }
        s.add(attrName);
    }

    function scheduleFlush() {
        if (isFlushScheduled) return;
        isFlushScheduled = true;
        const runFlush = () => {
            isFlushScheduled = false;
            if (isMutating) return;
            if (overflowRescanScheduled) {
                pendingNodeTargets.clear();
                pendingAttrTargets.clear();
                return;
            }
            const batchNodes = new Set();
            const batchAttrs = new Map();
            let picked = 0;
            for (const n of pendingNodeTargets) {
                pendingNodeTargets.delete(n);
                batchNodes.add(n);
                if (++picked >= 50) break;
            }
            for (const [el, attrs] of pendingAttrTargets) {
                if (picked >= 60) break;
                pendingAttrTargets.delete(el);
                batchAttrs.set(el, attrs);
                picked++;
            }
            try {
                scanTargetsFromRoot(batchNodes, batchAttrs);
            } catch (e) {}
            if (pendingNodeTargets.size > 0 || pendingAttrTargets.size > 0) {
                isFlushScheduled = true;
                if (typeof requestIdleCallback === 'function') requestIdleCallback(runFlush);
                else setTimeout(runFlush, 16);
            }
        };
        if (typeof queueMicrotask === 'function') queueMicrotask(runFlush);
        else setTimeout(runFlush, 0);
    }

    // 队列溢出单次兜底重扫：突发批量超过队列上限时，从 documentElement 自顶向下做一次全量重扫，绝不漏译
    let overflowRescanScheduled = false;
    function scheduleOverflowRescan() {
        if (overflowRescanScheduled) return;
        overflowRescanScheduled = true;
        const run = () => {
            overflowRescanScheduled = false;
            pendingNodeTargets.clear();
            pendingAttrTargets.clear();
            try {
                const root = document.documentElement || document.body;
                if (root) walkTopDown(root, 0, null);
            } catch (e) {}
        };
        if (typeof requestIdleCallback === 'function') requestIdleCallback(run);
        else if (typeof queueMicrotask === 'function') queueMicrotask(run);
        else setTimeout(run, 0);
    }

    const observer = new MutationObserver(mutations => {
        if (isMutating) return;
        let dirtyCount = 0;
        for (const m of mutations) {
            if (m.type === 'childList') {
                for (const n of m.addedNodes) {
                    if (!n || (n.nodeType !== Node.ELEMENT_NODE && n.nodeType !== Node.TEXT_NODE)) continue;
                    if (n.nodeType === Node.TEXT_NODE && (!n.nodeValue || !n.nodeValue.trim())) continue;
                    if (pendingNodeTargets.size + pendingAttrTargets.size < PENDING_QUEUE_LIMIT) {
                        pendingNodeTargets.add(n);
                        dirtyCount++;
                    } else {
                        scheduleOverflowRescan();
                        return;
                    }
                }
            } else if (m.type === 'characterData') {
                const target = m.target;
                if (!target || target.nodeType !== Node.TEXT_NODE || !target.nodeValue || !target.nodeValue.trim()) continue;
                if (pendingNodeTargets.size + pendingAttrTargets.size < PENDING_QUEUE_LIMIT) {
                    pendingNodeTargets.add(target);
                    dirtyCount++;
                } else {
                    scheduleOverflowRescan();
                    return;
                }
            } else if (m.type === 'attributes') {
                const target = m.target;
                if (target && target.nodeType === Node.ELEMENT_NODE && m.attributeName) {
                    if (pendingNodeTargets.size + pendingAttrTargets.size < PENDING_QUEUE_LIMIT) {
                        queueAttrTarget(target, m.attributeName);
                        dirtyCount++;
                    } else {
                        scheduleOverflowRescan();
                        return;
                    }
                }
            }
        }
        if (dirtyCount > 0 && !overflowRescanScheduled) {
            if (pendingNodeTargets.size + pendingAttrTargets.size < 6) {
                const immNodes = new Set(pendingNodeTargets);
                const immAttrs = new Map(pendingAttrTargets);
                pendingNodeTargets.clear();
                pendingAttrTargets.clear();
                try {
                    scanTargetsFromRoot(immNodes, immAttrs);
                } catch (e) {}
            } else {
                scheduleFlush();
            }
        }
    });
    window.__AG_OBSERVER__ = observer;

    const obsOpts = { 
        childList: true, 
        subtree: true, 
        characterData: true,
        attributes: true,
        attributeFilter: TRANSLATABLE_ATTRS
    };

    const startEngine = () => {
        // 观察/扫描根节点用 documentElement：自外向内完整覆盖 <head> 内 <title> 及 <body> 全界面；
        // 先同步完成首屏全量扫描再挂载 MutationObserver，彻底避免首屏翻译产生数百条自激变更塞爆待处理队列触发二次重扫
        const target = document.documentElement || document.body;
        if (target) {
            try { walkTopDown(target, 0, null); } catch (e) {}
            try { observer.observe(target, obsOpts); } catch (e) {}
        }
        try {
            if (document.title) {
                const transTitle = translateDocumentTitle(document.title);
                if (transTitle !== null && transTitle !== document.title) document.title = transTitle;
            }
        } catch (e) {}
    };

    // 单次优雅初始化
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startEngine, { once: true });
    } else {
        startEngine();
    }
})();
/* --- ANTIGRAVITY CHINESE LOCALIZATION END --- */