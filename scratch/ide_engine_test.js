// Antigravity IDE 汉化引擎自动化回归测试与字典门禁
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const child_process = require('child_process');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const ideEngine = require(path.join(ROOT, 'localization_engine_ide.js'));

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log(`  PASS ${name}`);
        passed++;
    } catch (e) {
        console.error(`  FAIL ${name}`);
        console.error(`       ${e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n       ') : e}`);
        failed++;
    }
}

console.log('\n[1] IDE 独立词典结构与质量门禁 (dicts_ide/)');
{
    const dir = path.join(ROOT, 'dicts_ide');
    const norm = s => String(s).replace(/\s+/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').trim();
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
    test('dicts_ide 目录包含全部 4 个模块字典', () => {
        assert.deepStrictEqual(files, ['ide_agent_ui.json', 'ide_common.json', 'ide_extensions.json', 'ide_workbench_gap.json']);
    });

    const byLower = new Map();
    const emptyVals = [];
    const multiFile = [];
    const conflicts = [];
    const newlineInjected = [];
    let totalKeys = 0;

    for (const f of files) {
        const data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        for (const [k, v] of Object.entries(data)) {
            totalKeys++;
            if (typeof v !== 'string' || v === '' || v === ' ') emptyVals.push(`${f}:${k}`);
            if (!k.includes('\n') && String(v).includes('\n')) newlineInjected.push(`${f}:${k}`);
            const lk = norm(k).toLowerCase();
            if (!byLower.has(lk)) {
                byLower.set(lk, { file: f, vals: new Set([v]), files: [f] });
            } else {
                const entry = byLower.get(lk);
                entry.vals.add(v);
                if (!entry.files.includes(f)) entry.files.push(f);
            }
        }
    }
    for (const [lk, entry] of byLower.entries()) {
        if (entry.vals.size > 1) conflicts.push(`${lk} => ${[...entry.vals].join(' | ')}`);
        if (entry.files.length > 1) multiFile.push(`${lk} (${entry.files.join(' & ')})`);
    }

    test(`IDE 独立词典总条数合理 (${totalKeys} 条)`, () => {
        assert.ok(totalKeys >= 5800 && totalKeys < 9000, `条数异常: ${totalKeys}`);
    });
    test('无空值/空白译文', () => assert.strictEqual(emptyVals.length, 0, emptyVals.slice(0, 5).join(', ')));
    test('跨文件/大小写变体零冲突', () => assert.strictEqual(conflicts.length, 0, conflicts.slice(0, 5).join('; ')));
    test('严格单键单文件（零跨文件重复键）', () => assert.strictEqual(multiFile.length, 0, multiFile.slice(0, 5).join('; ')));
    test('译文未引入非法换行符', () => assert.strictEqual(newlineInjected.length, 0, newlineInjected.slice(0, 5).join(', ')));

    const dict = ideEngine.loadIdeDictionary('english');
    test('覆盖关键 Antigravity IDE 专属词条与语言包缺口', () => {
        assert.strictEqual(dict['Code with Agent'], '与智能体协同编码');
        assert.strictEqual(dict['Antigravity Tab Settings'], 'Antigravity Tab 补全设置');
        assert.strictEqual(dict['Accept Changes in All Files'], '接受所有文件中的更改');
        assert.strictEqual(dict['Antigravity Artifact Viewer'], 'Antigravity 交付件查看器');
        assert.strictEqual(dict['Secondary Activity Bar Position'], '辅助活动栏位置');
        assert.strictEqual(dict['Explain and Fix Problem'], '解释并修复问题');
        assert.strictEqual(dict['Loading Antigravity...'], '正在加载 Antigravity...');
        assert.strictEqual(dict['Antigravity'], 'Antigravity');
        assert.strictEqual(dict['Antigravity IDE'], 'Antigravity IDE');
    });
    test('品牌模式 hidden 与 translated 生效', () => {
        const dHidden = ideEngine.loadIdeDictionary('hidden');
        assert.strictEqual(dHidden['Antigravity'], '');
        assert.strictEqual(dHidden['Antigravity IDE'], '');
        const dTrans = ideEngine.loadIdeDictionary('translated');
        assert.strictEqual(dTrans['Antigravity'], '反重力');
        assert.strictEqual(dTrans['Antigravity IDE'], '反重力 IDE');
    });
}

console.log('\n[2] 源码结构、严格自外向内铁律与语法检查');
{
    const coreSrc = fs.readFileSync(path.join(ROOT, 'src', 'ide_main_core.src.mjs'), 'utf8');
    const rendererJs = ideEngine.generateIdeRendererJs(ideEngine.loadIdeDictionary('english'));
    const coreMjs = ideEngine.generateIdeCoreMjs(ideEngine.loadIdeDictionary('english'));

    test('ide_main_core.src.mjs 恰含一个内核占位符与一个渲染层占位符', () => {
        assert.strictEqual((coreSrc.match(/\/\/ __AG_KERNEL__/g) || []).length, 1);
        assert.strictEqual((coreSrc.match(/RENDERER_CODE_PLACEHOLDER/g) || []).length, 1);
    });
    test('IDE_EXTRA_HARD_CUTOFF_SELECTORS 全为单层原子选择器（无空格/组合器）', () => {
        assert.ok(ideEngine.IDE_EXTRA_HARD_CUTOFF_SELECTORS.length >= 10);
        for (const sel of ideEngine.IDE_EXTRA_HARD_CUTOFF_SELECTORS) {
            assert.ok(!/[\s>+~]/.test(sel), `检测到非单层选择器: ${sel}`);
        }
    });
    test('生成的 IDE 渲染层代码严守零 .closest( 与零 .parentElement/.parentNode 铁律', () => {
        const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        const codeOnly = stripComments(rendererJs);
        assert.ok(!codeOnly.includes('.closest('));
        assert.ok(!codeOnly.includes('.parentElement'));
        assert.ok(!codeOnly.includes('.parentNode'));
        assert.ok(rendererJs.includes('.monaco-editor'));
        assert.ok(rendererJs.includes('.explorer-folders-view'));
        assert.ok(!rendererJs.includes('/* __AG_EXTRA_HARD_CUTOFF__ */'));
        assert.ok(!rendererJs.includes('DICT_PLACEHOLDER'));
    });
    test('生成的 IDE 渲染层 JS 为合法语法', () => {
        new Function(rendererJs);
    });
    test('Windows 批处理脚本均为无 BOM 的严格 CRLF 换行（防止 chcp 65001 字节错位）', () => {
        for (const bat of ['双击安装IDE中文汉化.bat', '双击卸载还原IDE官方英文.bat']) {
            const buf = fs.readFileSync(path.join(ROOT, bat));
            const str = buf.toString('utf8');
            assert.ok(!(buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF), `${bat} 不应含 UTF-8 BOM`);
            assert.ok(str.includes('\r\n'), `${bat} 必须使用 CRLF 换行`);
            assert.ok(!/(^|[^\r])\n/.test(str), `${bat} 严禁残留裸 LF 换行`);
        }
    });
    test('生成的 antigravity_ide_i18n_core.mjs 为合法 ESM 语法', () => {
        const tmpMjs = path.join(os.tmpdir(), `ag_ide_syntax_check_${process.pid}.mjs`);
        try {
            fs.writeFileSync(tmpMjs, coreMjs, 'utf8');
            child_process.execFileSync(process.execPath, ['--check', tmpMjs], { stdio: 'pipe' });
        } finally {
            try { fs.unlinkSync(tmpMjs); } catch (_) {}
        }
    });
}

console.log('\n[3] IDE 渲染层行为与 VS Code 专属禁区隔离 (jsdom)');
{
    const rendererJs = ideEngine.generateIdeRendererJs(ideEngine.loadIdeDictionary('english'));
    const dom = new JSDOM(`<!DOCTYPE html><html><head><title>Antigravity Settings - Antigravity IDE</title></head><body>
        <div id="ide-welcome">
            <h1>Code with Agent</h1>
            <button id="btn-tab">Antigravity Tab Settings</button>
            <button id="btn-zh">文件</button>
            <span id="dyn-explored">Explored 2 files</span>
            <span id="dyn-commit">Commit 3 file changes to main</span>
            <span id="agent-btn">Accept Changes in All Files</span>
        </div>
        <div class="monaco-editor"><span>Code with Agent</span><button>Accept Changes in All Files</button></div>
        <div class="monaco-diff-editor"><span>Open Folder</span></div>
        <div class="explorer-folders-view"><span>Open Folder</span><span>Workspaces</span></div>
        <div class="search-view"><span>Code with Agent</span></div>
        <div class="debug-view-content"><span>Reload Window</span></div>
        <div class="testing-explorer-view"><span>Refresh</span></div>
        <div class="terminal-wrapper"><span>Code with Agent</span></div>
        <div class="output-view"><span>Reload Window</span></div>
        <div class="debug-variables"><span>Refresh</span></div>
        <div class="monaco-breadcrumbs"><span>Workspaces</span></div>
        <div class="extension-editor"><span>Code with Agent</span></div>
        <div data-markdown-root="1"><p>Code with Agent</p></div>
    </body></html>`, { runScripts: 'outside-only', url: 'vscode-file://vscode-app/workbench.html' });

    const ctx = dom.getInternalVMContext();
    vm.runInContext(rendererJs, ctx);
    const doc = dom.window.document;
    if (doc.readyState === 'loading') {
        doc.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
    }

    test('版本标识已暴露为 -ide 版本', () => {
        assert.ok(String(dom.window.__AG_I18N_VERSION__).endsWith('-ide'));
    });
    test('未覆盖的 Antigravity Workbench 欢迎页与按钮成功汉化', () => {
        assert.strictEqual(doc.querySelector('#ide-welcome h1').textContent, '与智能体协同编码');
        assert.strictEqual(doc.querySelector('#btn-tab').textContent, 'Antigravity Tab 补全设置');
        assert.strictEqual(doc.querySelector('#agent-btn').textContent, '接受所有文件中的更改');
    });
    test('已被官方中文语言包汉化的节点原样保留', () => {
        assert.strictEqual(doc.querySelector('#btn-zh').textContent, '文件');
    });
    test('共享翻译内核的动态句式在 IDE 渲染层完整复用', () => {
        assert.strictEqual(doc.querySelector('#dyn-explored').textContent, '已探索 2 个文件');
        assert.strictEqual(doc.querySelector('#dyn-commit').textContent, '提交 3 个文件更改至 main');
    });
    test('窗口标题复合分段翻译正常', () => {
        assert.strictEqual(doc.title, 'Antigravity 设置 - Antigravity IDE');
    });
    test('VS Code 专属硬熔断禁区 100% 零泄漏', () => {
        assert.strictEqual(doc.querySelector('.monaco-editor span').textContent, 'Code with Agent');
        assert.strictEqual(doc.querySelector('.monaco-editor button').textContent, 'Accept Changes in All Files');
        assert.strictEqual(doc.querySelector('.monaco-diff-editor span').textContent, 'Open Folder');
        assert.strictEqual(doc.querySelector('.explorer-folders-view span').textContent, 'Open Folder');
        assert.strictEqual(doc.querySelector('.search-view span').textContent, 'Code with Agent');
        assert.strictEqual(doc.querySelector('.debug-view-content span').textContent, 'Reload Window');
        assert.strictEqual(doc.querySelector('.testing-explorer-view span').textContent, 'Refresh');
        assert.strictEqual(doc.querySelector('.terminal-wrapper span').textContent, 'Code with Agent');
        assert.strictEqual(doc.querySelector('.output-view span').textContent, 'Reload Window');
        assert.strictEqual(doc.querySelector('.debug-variables span').textContent, 'Refresh');
        assert.strictEqual(doc.querySelector('.monaco-breadcrumbs span').textContent, 'Workspaces');
        assert.strictEqual(doc.querySelector('.extension-editor span').textContent, 'Code with Agent');
        assert.strictEqual(doc.querySelector('[data-markdown-root] p').textContent, 'Code with Agent');
    });
    dom.window.close();
}

console.log('\n[4] IDE 主进程拦截核心桩测试（含 jetski-frame 子帧注入边界）');
{
    const coreMjs = ideEngine.generateIdeCoreMjs(ideEngine.loadIdeDictionary('english'));
    // 将顶层 `import electron from 'electron';` 转为函数参数注入，在纯 Node VM 中直接验证运行期行为
    const runnableBody = coreMjs.replace(/^\s*import\s+electron\s+from\s+['"]electron['"];?/m, '');

    const executedTargets = [];
    const handlers = {};
    const framesById = new Map();

    const mockElectron = {
        Menu: {
            setApplicationMenu(menu) { return menu; },
            buildFromTemplate(tpl) { return { items: tpl }; },
            prototype: { popup() {} }
        },
        BrowserWindow: {
            prototype: {
                setTitle(t) { this._title = t; return t; }
            }
        },
        dialog: {
            showMessageBox(opts) { return opts; },
            showMessageBoxSync(opts) { return opts; },
            showOpenDialog(opts) { return opts; },
            showOpenDialogSync(opts) { return opts; },
            showSaveDialog(opts) { return opts; },
            showSaveDialogSync(opts) { return opts; },
            showErrorBox(title, content) { return { title, content }; }
        },
        Notification: class MockNotification {
            constructor(opts) { this.opts = opts; }
        },
        webFrameMain: {
            fromId(pid, rid) { return framesById.get(`${pid}:${rid}`) || null; }
        },
        app: {
            on(ev, fn) { handlers[ev] = fn; }
        }
    };

    const fn = new Function('electron', 'URL', runnableBody);
    fn(mockElectron, URL);

    test('Menu.buildFromTemplate 补译未覆盖英文项并保留已中文项', () => {
        const res = mockElectron.Menu.buildFromTemplate([
            { label: '文件(&F)' },
            { label: '&Reload Window' },
            { label: 'Antigravity Tab Settings' }
        ]);
        assert.strictEqual(res.items[0].label, '文件(&F)');
        assert.strictEqual(res.items[1].label, '重新加载窗口(&R)');
        assert.strictEqual(res.items[2].label, 'Antigravity Tab 补全设置');
    });

    test('BrowserWindow.setTitle 翻译两段复合标题与 WSL 后缀，跳过三段编辑器标题防误翻项目名', () => {
        const win = Object.create(mockElectron.BrowserWindow.prototype);
        win.setTitle('Antigravity Settings - Antigravity IDE');
        assert.strictEqual(win._title, 'Antigravity 设置 - Antigravity IDE');
        win.setTitle('Antigravity Settings (WSL: Ubuntu)');
        assert.strictEqual(win._title, 'Antigravity 设置 (WSL: Ubuntu)');
        win.setTitle('index.ts - Workspaces - Antigravity IDE');
        assert.strictEqual(win._title, 'index.ts - Workspaces - Antigravity IDE');
    });

    test('dialog.showMessageBox 仅补译英文，已中文原样放行', () => {
        const res = mockElectron.dialog.showMessageBox({
            title: 'Reload Window',
            message: 'Are you sure you want to reload the window?',
            buttons: ['确定', 'Cancel']
        });
        assert.strictEqual(res.title, '重新加载窗口');
        assert.strictEqual(res.message, '您确定要重新加载窗口吗？');
        assert.deepStrictEqual(res.buttons, ['确定', '取消']);
    });

    test('web-contents-created 精准覆盖 Workbench/Agent Manager/jetski-frame 并隔离外部页', () => {
        assert.strictEqual(typeof handlers['web-contents-created'], 'function');

        // 模拟 1：Workbench 主窗口 + 嵌套 jetski-frame (http://127.0.0.1:4242)
        const wbEv = {};
        const mainFrame = {
            url: 'vscode-file://vscode-app/out/vs/code/electron-browser/workbench/workbench.html',
            framesInSubtree: []
        };
        const jetskiFrame = {
            url: 'http://127.0.0.1:4242/agent',
            name: '',
            parent: { url: 'https://abc123.vscode-cdn.net/insider/pre/index.html' },
            top: mainFrame,
            executeJavaScript(code) { executedTargets.push({ kind: 'jetski-frame', len: code.length }); return Promise.resolve(); }
        };
        const extSiteFrame = {
            url: 'https://example.com/',
            name: 'ext',
            top: mainFrame,
            executeJavaScript() { executedTargets.push({ kind: 'external-SHOULD-NOT' }); return Promise.resolve(); }
        };
        framesById.set('1:10', jetskiFrame);
        framesById.set('1:11', extSiteFrame);

        const wbWc = {
            getType: () => 'window',
            getURL: () => mainFrame.url,
            mainFrame,
            on(ev, cb) { wbEv[ev] = cb; },
            executeJavaScript(code) { executedTargets.push({ kind: 'workbench', len: code.length }); return Promise.resolve(); }
        };
        handlers['web-contents-created']({}, wbWc);
        wbEv['dom-ready']();
        wbEv['did-frame-finish-load']({}, false, 1, 10);
        wbEv['did-frame-navigate']({}, 'http://127.0.0.1:4242/agent?token=1', 200, 'OK', false, 1, 10);
        wbEv['did-frame-finish-load']({}, false, 1, 11);

        // 模拟 2：外部网页 <webview>（绝不应注入）
        const extEv = {};
        const extWc = {
            getType: () => 'webview',
            getURL: () => 'http://localhost:3000/user-app',
            on(ev, cb) { extEv[ev] = cb; },
            executeJavaScript() { executedTargets.push({ kind: 'user-webview-SHOULD-NOT' }); return Promise.resolve(); }
        };
        handlers['web-contents-created']({}, extWc);
        extEv['dom-ready']();

        // 模拟 3：DevTools 窗口（绝不应注入）
        const devEv = {};
        const devWc = {
            getType: () => 'window',
            getURL: () => 'devtools://devtools/bundled/inspector.html',
            on(ev, cb) { devEv[ev] = cb; },
            executeJavaScript() { executedTargets.push({ kind: 'devtools-SHOULD-NOT' }); return Promise.resolve(); }
        };
        handlers['web-contents-created']({}, devWc);
        devEv['dom-ready']();

        const kinds = executedTargets.map(x => x.kind);
        assert.deepStrictEqual(kinds, ['workbench', 'jetski-frame', 'jetski-frame']);
    });
}

console.log('\n[5] 内置扩展原生 package.nls.zh-cn.json 本地化与全链路安装/升级/还原沙箱测试');
{
    const sandboxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag_ide_sandbox_'));
    const appDir = path.join(sandboxRoot, 'resources', 'app');
    try {
        fs.mkdirSync(path.join(appDir, 'out'), { recursive: true });
        fs.mkdirSync(path.join(appDir, 'extensions', 'agy'), { recursive: true });
        fs.mkdirSync(path.join(appDir, 'extensions', 'antigravity-remote-wsl'), { recursive: true });

        const origProduct = JSON.stringify({ applicationName: 'antigravity-ide', nameShort: 'Antigravity IDE', ideVersion: '2.8.0', checksums: { 'workbench.html': 'abc' } }, null, 2);
        const origMain = '/*! official main v1 */\nconsole.log("ide");\n';
        const origAgyPkg = JSON.stringify({
            name: 'google-antigravity',
            description: "Bring Google's agent-first development platform to Visual Studio Code.",
            contributes: {
                customEditors: [{ viewType: 'antigravity.artifactEditor', displayName: 'Antigravity Artifact Viewer' }],
                commands: [
                    { command: 'antigravity.openSettings', title: 'Open Settings', category: 'Antigravity' },
                    { command: 'antigravity.acceptAllChanges', title: 'Accept Changes in All Files', category: 'Antigravity' }
                ],
                submenus: [{ id: 'antigravity.panelMoreSubmenu', label: 'More Actions...' }],
                configuration: {
                    title: 'Antigravity',
                    properties: {
                        'antigravity.autoOpenFiles': {
                            type: 'boolean',
                            description: 'Automatically open files in the editor when the agent proposes edits.'
                        }
                    }
                }
            }
        }, null, 2);
        const origWslPkg = JSON.stringify({
            name: 'antigravity-remote-wsl',
            description: 'Open any folder in the Windows Subsystem for Linux (WSL).',
            contributes: {
                commands: [{ command: 'antigravity-wsl.connect', title: 'Connect to WSL', category: 'Remote-WSL' }]
            }
        }, null, 2);

        fs.writeFileSync(path.join(appDir, 'product.json'), origProduct, 'utf8');
        fs.writeFileSync(path.join(appDir, 'out', 'main.js'), origMain, 'utf8');
        fs.writeFileSync(path.join(appDir, 'extensions', 'agy', 'package.json'), origAgyPkg, 'utf8');
        fs.writeFileSync(path.join(appDir, 'extensions', 'antigravity-remote-wsl', 'package.json'), origWslPkg, 'utf8');

        test('首次 installIde 成功注入主进程与内置扩展且不改动 product.json', () => {
            const ok = ideEngine.installIde(appDir, { brandMode: 'english' });
            assert.strictEqual(ok, true);
            assert.strictEqual(fs.readFileSync(path.join(appDir, 'product.json'), 'utf8'), origProduct);
            const mainAfter = fs.readFileSync(path.join(appDir, 'out', 'main.js'), 'utf8');
            assert.ok(mainAfter.startsWith("import './antigravity_ide_i18n_core.mjs';\n"));
            assert.ok(fs.existsSync(path.join(appDir, 'out', 'antigravity_ide_i18n_core.mjs')));

            const agyPkgAfter = JSON.parse(fs.readFileSync(path.join(appDir, 'extensions', 'agy', 'package.json'), 'utf8'));
            const agyNlsEn = JSON.parse(fs.readFileSync(path.join(appDir, 'extensions', 'agy', 'package.nls.json'), 'utf8'));
            const agyNlsZh = JSON.parse(fs.readFileSync(path.join(appDir, 'extensions', 'agy', 'package.nls.zh-cn.json'), 'utf8'));
            // category 为 Antigravity（english 模式 identity 键），保持原样不被替换
            assert.strictEqual(agyPkgAfter.contributes.commands[0].category, 'Antigravity');
            const titlePlaceholder = agyPkgAfter.contributes.commands[1].title;
            assert.ok(/^%ag\.i18n\.\d+%$/.test(titlePlaceholder));
            const key = titlePlaceholder.slice(1, -1);
            assert.strictEqual(agyNlsEn[key], 'Accept Changes in All Files');
            assert.strictEqual(agyNlsZh[key], '接受所有文件中的更改');
        });

        test('二次 installIde 幂等，无重复 import 或双重占位符', () => {
            const ok = ideEngine.installIde(appDir, { brandMode: 'english' });
            assert.strictEqual(ok, true);
            const mainAfter = fs.readFileSync(path.join(appDir, 'out', 'main.js'), 'utf8');
            const matches = mainAfter.match(/antigravity_ide_i18n_core\.mjs/g) || [];
            assert.strictEqual(matches.length, 1);
        });

        test('模拟官方更新覆盖 out/main.js 后再次安装，自动刷新官方备份基线', () => {
            const officialV2 = '/*! official main v2 */\nconsole.log("ide-v2");\n';
            fs.writeFileSync(path.join(appDir, 'out', 'main.js'), officialV2, 'utf8');
            const ok = ideEngine.installIde(appDir, { brandMode: 'english' });
            assert.strictEqual(ok, true);
            const mainAfter = fs.readFileSync(path.join(appDir, 'out', 'main.js'), 'utf8');
            assert.ok(mainAfter.includes('ide-v2'));
            const bakMain = fs.readFileSync(path.join(appDir, '.ag-ide-i18n-backup', 'out', 'main.js'), 'utf8');
            assert.strictEqual(bakMain, officialV2);
        });

        test('restoreIde 完整无损还原并彻底清理所有新增文件与备份目录', () => {
            const ok = ideEngine.restoreIde(appDir);
            assert.strictEqual(ok, true);
            assert.strictEqual(fs.readFileSync(path.join(appDir, 'out', 'main.js'), 'utf8'), '/*! official main v2 */\nconsole.log("ide-v2");\n');
            assert.strictEqual(fs.readFileSync(path.join(appDir, 'extensions', 'agy', 'package.json'), 'utf8'), origAgyPkg);
            assert.strictEqual(fs.readFileSync(path.join(appDir, 'extensions', 'antigravity-remote-wsl', 'package.json'), 'utf8'), origWslPkg);
            assert.strictEqual(fs.existsSync(path.join(appDir, 'out', 'antigravity_ide_i18n_core.mjs')), false);
            assert.strictEqual(fs.existsSync(path.join(appDir, 'extensions', 'agy', 'package.nls.json')), false);
            assert.strictEqual(fs.existsSync(path.join(appDir, 'extensions', 'agy', 'package.nls.zh-cn.json')), false);
            assert.strictEqual(fs.existsSync(path.join(appDir, '.ag-ide-i18n-backup')), false);
        });
    } finally {
        fs.rmSync(sandboxRoot, { recursive: true, force: true });
    }
}

console.log(`\n========== IDE 测试结果: ${passed} 通过, ${failed} 失败 ==========\n`);
if (failed > 0) process.exit(1);
