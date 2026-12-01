/**
 * Antigravity IDE Unified i18n Core Interceptor (ESM)
 * Single-Entry Global Hook for Antigravity IDE Main Process, Workbench, Agent Manager & jetski-frame Subframes
 */
import electron from 'electron';

// __AG_KERNEL__

// IDE 增量补漏翻译入口：官方 VS Code 中文语言包已覆盖大部分标准界面，
// 已含中文且无需分段处理的文本直接原样返回，仅补译未覆盖的 Antigravity 专属文案。
function translateText(text) {
    if (!text || typeof text !== 'string') return text;
    const kernelTrans = translateString(text, null);
    if (kernelTrans !== null) return kernelTrans;
    const n = norm(text);
    if (!n) return text;
    if (/[\u4e00-\u9fa5]/.test(n) && !/[—–-]/.test(n)) return text;

    // 主进程/状态栏专属动态句式
    if (/^(\d+)\s+running$/i.test(n)) {
        return n.replace(/^(\d+)\s+running$/i, '$1 个智能体运行中');
    }
    if (/^(\d+)\s+agents?\s+running$/i.test(n)) {
        return n.replace(/^(\d+)\s+agents?\s+running$/i, '$1 个智能体运行中');
    }
    if (n === 'No agents running' || n === 'No agent running') {
        return '无运行中的智能体';
    }
    if (/^Version\s*([\d.]*)$/i.test(n)) {
        return n.replace(/^Version\s*([\d.]*)$/i, (_match, v) => (v ? '版本 ' + v : '版本'));
    }

    // 仅对两段式复合窗口标题分段（如 "Antigravity Settings - Antigravity IDE"），
    // 跳过三段及以上含文件名与工作区名的编辑器标题（如 "index.ts - my-project - Antigravity IDE"），防止误翻用户项目名
    const dashParts = n.split(/\s+[—–-]\s+/);
    if (dashParts.length === 2) {
        const compound = translateCompoundTitle(text, part => translateText(part));
        if (compound !== null) return compound;
    }

    // 兼容 WSL / SSH 远程窗口标题后缀
    const remoteTitleMatch = text.match(/^(.+?)\s+(\((?:WSL|SSH):[^)]+\))$/i);
    if (remoteTitleMatch) {
        const baseTitle = remoteTitleMatch[1];
        const remoteSuffix = remoteTitleMatch[2];
        const baseTrans = translateText(baseTitle);
        if (baseTrans !== baseTitle) {
            return baseTrans ? (baseTrans + ' ' + remoteSuffix) : remoteSuffix;
        }
    }
    return text;
}

function translateMenuItems(items) {
    if (!Array.isArray(items)) return;
    for (const item of items) {
        if (!item) continue;
        const label = item.label || '';
        if (label && typeof label === 'string' && !/[\u4e00-\u9fa5]/.test(label)) {
            let mnemonic = '';
            let cleanLabel = label;
            const m = label.match(/&([a-zA-Z])/);
            if (m) {
                mnemonic = '(&' + m[1] + ')';
                cleanLabel = label.replace('&', '');
            }
            if (!item.__origLabel) {
                item.__origLabel = cleanLabel;
                item.__rawOrigLabel = label;
            }
            const translated = translateText(cleanLabel);
            if (translated !== null && translated !== cleanLabel) {
                item.label = translated === '' ? '' : (translated + mnemonic);
            } else {
                const transRaw = translateText(label);
                if (transRaw !== null && transRaw !== label) {
                    item.label = transRaw;
                }
            }
        }
        if (item.submenu) {
            if (Array.isArray(item.submenu.items)) {
                translateMenuItems(item.submenu.items);
            } else if (Array.isArray(item.submenu)) {
                translateMenuItems(item.submenu);
            }
        }
    }
}

function translateDialogOptions(opts) {
    if (!opts || typeof opts !== 'object') return;
    const fields = ['title', 'message', 'detail', 'checkboxLabel', 'nameFieldLabel', 'buttonLabel'];
    for (const field of fields) {
        if (opts[field] && typeof opts[field] === 'string' && !/[\u4e00-\u9fa5]/.test(opts[field])) {
            opts[field] = translateText(opts[field]);
        }
    }
    if (Array.isArray(opts.buttons)) {
        opts.buttons = opts.buttons.map(btn => (
            typeof btn === 'string' && !/[\u4e00-\u9fa5]/.test(btn) ? translateText(btn) : btn
        ));
    }
}

function safePatch(obj, key, fn) {
    try {
        if (!obj) return;
        const orig = obj[key];
        if (typeof orig !== 'function') return;
        const wrapped = fn(orig);
        try { obj[key] = wrapped; } catch (_) {
            try { Object.defineProperty(obj, key, { value: wrapped, writable: true, configurable: true }); } catch (_2) {}
        }
    } catch (e) {}
}

// -------------------------------------------------------------
// 1. Hook Native Menu APIs（补齐语言包未覆盖的 Antigravity 专属菜单）
// -------------------------------------------------------------
if (electron.Menu) {
    safePatch(electron.Menu, 'setApplicationMenu', function(origSetAppMenu) {
        return function(menu) {
            if (menu && menu.items) { try { translateMenuItems(menu.items); } catch (e) {} }
            return origSetAppMenu.call(this, menu);
        };
    });
    safePatch(electron.Menu, 'buildFromTemplate', function(origBuildFromTemplate) {
        return function(template) {
            if (Array.isArray(template)) { try { translateMenuItems(template); } catch (e) {} }
            const menu = origBuildFromTemplate.call(this, template);
            if (menu && menu.items) { try { translateMenuItems(menu.items); } catch (e) {} }
            return menu;
        };
    });
    if (electron.Menu.prototype) {
        safePatch(electron.Menu.prototype, 'popup', function(origPopup) {
            return function(options) {
                if (this && this.items) { try { translateMenuItems(this.items); } catch (e) {} }
                return origPopup.call(this, options);
            };
        });
    }
}

// -------------------------------------------------------------
// 2. Hook BrowserWindow.setTitle
// -------------------------------------------------------------
if (electron.BrowserWindow && electron.BrowserWindow.prototype) {
    safePatch(electron.BrowserWindow.prototype, 'setTitle', function(origSetTitle) {
        return function(title) {
            if (typeof title === 'string') title = translateText(title);
            return origSetTitle.call(this, title);
        };
    });
}

// -------------------------------------------------------------
// 3. Hook System Dialog APIs
// -------------------------------------------------------------
(function() {
    if (!electron.dialog) return;
    function findDialogOpts(args) {
        for (let i = args.length - 1; i >= 0; i--) {
            const a = args[i];
            let isWin = false;
            try { isWin = !!(electron.BrowserWindow && a instanceof electron.BrowserWindow); } catch (_) { isWin = false; }
            if (a && typeof a === 'object' && !isWin) return i;
        }
        return -1;
    }
    function translateDialogArgs(args) {
        const idx = findDialogOpts(args);
        if (idx === -1) return;
        const opts = { ...args[idx] };
        translateDialogOptions(opts);
        args[idx] = opts;
    }
    const dialogMethods = ['showMessageBox', 'showMessageBoxSync', 'showOpenDialog', 'showOpenDialogSync', 'showSaveDialog', 'showSaveDialogSync'];
    for (const method of dialogMethods) {
        safePatch(electron.dialog, method, function(orig) {
            return function(...args) {
                try { translateDialogArgs(args); } catch (e) {}
                return orig.apply(this, args);
            };
        });
    }
    safePatch(electron.dialog, 'showErrorBox', function(orig) {
        return function(title, content) {
            try {
                if (typeof title === 'string' && !/[\u4e00-\u9fa5]/.test(title)) title = translateText(title);
                if (typeof content === 'string' && !/[\u4e00-\u9fa5]/.test(content)) content = translateText(content);
            } catch (e) {}
            return orig.call(this, title, content);
        };
    });
})();

// -------------------------------------------------------------
// 4. Hook System Notifications
// -------------------------------------------------------------
(function() {
    if (!electron.Notification) return;
    try {
        const OrigNotification = electron.Notification;
        const HanhuaNotification = new Proxy(OrigNotification, {
            construct(target, args, newTarget) {
                try {
                    const options = args[0];
                    if (options && typeof options === 'object') {
                        const cloned = { ...options };
                        if (typeof cloned.title === 'string' && !/[\u4e00-\u9fa5]/.test(cloned.title)) cloned.title = translateText(cloned.title);
                        if (typeof cloned.body === 'string' && !/[\u4e00-\u9fa5]/.test(cloned.body)) cloned.body = translateText(cloned.body);
                        if (typeof cloned.subtitle === 'string' && !/[\u4e00-\u9fa5]/.test(cloned.subtitle)) cloned.subtitle = translateText(cloned.subtitle);
                        args[0] = cloned;
                    }
                } catch (e) {}
                return Reflect.construct(target, args, newTarget);
            }
        });
        electron.Notification = HanhuaNotification;
    } catch (e) {}
})();

// -------------------------------------------------------------
// 5. Hook All IDE Windows & Nested jetski-frame Subframes
// -------------------------------------------------------------
const RENDERER_INJECTION_CODE = RENDERER_CODE_PLACEHOLDER;

function isLocalhostUrl(url) {
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) return false;
    try {
        const parsed = new URL(url);
        return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    } catch (_) {
        return false;
    }
}

function isIdeCoreUrl(url) {
    if (!url || url === 'about:blank') return false;
    if (url.startsWith('devtools://') || url.startsWith('chrome-extension://')) return false;
    if (url.startsWith('vscode-file://') || url.startsWith('vscode-webview://')) return true;
    // VS Code Webview 宿主 iframe 也会使用 https://<uuid>.vscode-cdn.net/
    if (/^https:\/\/[a-z0-9-]+\.vscode-cdn\.net\//i.test(url)) return true;
    return false;
}

function shouldInjectFrame(frame, isMainFrame) {
    try {
        if (!frame) return false;
        const url = String(frame.url || '');
        if (!url || url === 'about:blank') return false;
        if (url.startsWith('devtools://') || url.startsWith('chrome-extension://')) return false;
        // 1. Workbench 主窗口（workbench.html）、Agent Manager（workbench-jetski-agent.html）及 VS Code Webview 壳
        if (isIdeCoreUrl(url)) return true;
        // 2. 侧边栏 Agent 面板 / Settings Viewer / Artifact Viewer 内嵌的 <iframe id="jetski-frame" src="http://127.0.0.1:PORT/...">
        //    严格要求其顶层或父级宿主帧属于 IDE 核心协议（vscode-file:// / vscode-webview:// / *.vscode-cdn.net），避免误注入外部浏览器预览页
        if (!isMainFrame && isLocalhostUrl(url)) {
            const topUrl = frame.top && frame.top.url ? String(frame.top.url) : '';
            const parentUrl = frame.parent && frame.parent.url ? String(frame.parent.url) : '';
            if (isIdeCoreUrl(topUrl) || isIdeCoreUrl(parentUrl) || frame.name === 'jetski-frame') return true;
        }
    } catch (_) {}
    return false;
}

function injectFrame(frame, isMainFrame) {
    try {
        if (!shouldInjectFrame(frame, isMainFrame)) return;
        if (typeof frame.executeJavaScript === 'function') {
            frame.executeJavaScript(RENDERER_INJECTION_CODE).catch(() => {});
        }
    } catch (_) {}
}

function injectAllEligibleSubframes(webContents) {
    try {
        const mf = webContents && webContents.mainFrame;
        if (!mf || !Array.isArray(mf.framesInSubtree)) return;
        for (const sub of mf.framesInSubtree) {
            if (sub && sub !== mf) injectFrame(sub, false);
        }
    } catch (_) {}
}

if (electron.app) {
    electron.app.on('web-contents-created', (_event, webContents) => {
        if (!webContents) return;
        const isWebviewGuest = (() => {
            try { return typeof webContents.getType === 'function' && webContents.getType() === 'webview'; } catch (_) { return false; }
        })();

        const handleMainReady = () => {
            try {
                const url = (typeof webContents.getURL === 'function' ? webContents.getURL() : '') || '';
                if (!isIdeCoreUrl(url)) {
                    // 外部网页与内置浏览器 <webview> 一律不注入
                    if (isWebviewGuest) return;
                } else {
                    webContents.executeJavaScript(RENDERER_INJECTION_CODE).catch(() => {});
                }
                injectAllEligibleSubframes(webContents);
            } catch (e) {}
        };

        const handleFrameEvent = (ev, isMainFrame, frameProcessId, frameRoutingId) => {
            try {
                if (isWebviewGuest) {
                    const topUrl = (typeof webContents.getURL === 'function' ? webContents.getURL() : '') || '';
                    if (!isIdeCoreUrl(topUrl)) return;
                }
                let frame = (ev && ev.frame) ? ev.frame : null;
                if (!frame && electron.webFrameMain && typeof electron.webFrameMain.fromId === 'function' &&
                    typeof frameProcessId === 'number' && typeof frameRoutingId === 'number') {
                    frame = electron.webFrameMain.fromId(frameProcessId, frameRoutingId);
                }
                if (frame) injectFrame(frame, !!isMainFrame);
                injectAllEligibleSubframes(webContents);
            } catch (e) {}
        };

        // 主窗口 dom-ready / did-finish-load：注入 Workbench / Agent Manager 主帧，并补注所有合法嵌套子帧
        webContents.on('dom-ready', handleMainReady);
        webContents.on('did-finish-load', handleMainReady);

        // 子帧加载完成与动态导航（如 jetski-frame 携带 bootstrap token 重定向至 http://127.0.0.1:PORT）
        webContents.on('did-frame-finish-load', handleFrameEvent);
        webContents.on('did-frame-navigate', (_ev, _url, _httpCode, _httpText, isMainFrame, frameProcessId, frameRoutingId) => {
            handleFrameEvent(_ev, isMainFrame, frameProcessId, frameRoutingId);
        });
    });
}
