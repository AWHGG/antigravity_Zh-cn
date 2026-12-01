const fs = require('fs');
const path = require('path');
const os = require('os');
const child_process = require('child_process');
const crypto = require('crypto');

const IDE_DICTS_FOLDER = 'dicts_ide';
const SRC_DIR = path.join(__dirname, 'src');
const BACKUP_DIR_NAME = '.ag-ide-i18n-backup';
const CORE_MJS_FILENAME = 'antigravity_ide_i18n_core.mjs';
const CORE_IMPORT_LINE = `import './${CORE_MJS_FILENAME}';`;

// 目标内置 Antigravity 扩展清单（原生补充 package.nls.json + package.nls.zh-cn.json）
const BUILTIN_IDE_EXTENSIONS = [
    'agy',
    'antigravity-code-executor',
    'antigravity-dev-containers',
    'antigravity-remote-openssh',
    'antigravity-remote-wsl'
];

// Antigravity IDE / VS Code 专属单层原子硬熔断选择器：
// 严格遵循自外向内整树扫描铁律（零后代组合器、零 .closest()），
// 保护代码编辑器、差异对比、终端、文件树、面包屑、调试符号、输出日志、Notebook 与扩展文档不被误翻。
const IDE_EXTRA_HARD_CUTOFF_SELECTORS = [
    '.monaco-editor',
    '.monaco-diff-editor',
    '.merge-editor-view',
    '.terminal-outer-container',
    '.terminal-wrapper',
    '.xterm',
    '.explorer-folders-view',
    '.search-view',
    '.monaco-breadcrumbs',
    '.outline-pane',
    '.debug-view-content',
    '.debug-variables',
    '.debug-watch',
    '.debug-call-stack',
    '.debug-breakpoints',
    '.testing-explorer-view',
    '.repl-tree',
    '.output-view',
    '.markers-panel-container',
    '.notebook-cell-list',
    '.extension-editor'
];

const ENGINE_VERSION = (() => {
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf-8'));
        return String(pkg.version || '1.0.0');
    } catch (e) {
        return '1.0.0';
    }
})();

const BRAND_TITLE_ALIASES = {
    english: 'english',
    en: 'english',
    default: 'english',
    hidden: 'hidden',
    hide: 'hidden',
    none: 'hidden',
    translated: 'translated',
    chinese: 'translated',
    cn: 'translated',
    zh: 'translated'
};

function getOptionValue(name, defaultValue) {
    const args = process.argv.slice(2);
    for (let i = 0; i < args.length; i++) {
        if (args[i] === name) {
            return args[i + 1] || defaultValue;
        }
        if (args[i].startsWith(name + '=')) {
            return args[i].slice(name.length + 1);
        }
    }
    return defaultValue;
}

const BRAND_TITLE_MODE = BRAND_TITLE_ALIASES[String(getOptionValue('--brand-title', 'english')).toLowerCase()] || 'english';

function normalizeText(text) {
    if (!text) return '';
    return String(text)
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/’/g, "'")
        .replace(/‘/g, "'")
        .replace(/“/g, '"')
        .replace(/”/g, '"');
}

function loadIdeDictionary(brandMode = BRAND_TITLE_MODE) {
    const totalMap = Object.create(null);
    const keyOrigin = Object.create(null);
    const dictsDir = path.join(__dirname, IDE_DICTS_FOLDER);
    if (fs.existsSync(dictsDir)) {
        const files = fs.readdirSync(dictsDir).sort();
        for (const file of files) {
            if (!file.endsWith('.json')) continue;
            try {
                const filePath = path.join(dictsDir, file);
                const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
                for (const [k, v] of Object.entries(data)) {
                    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
                    const normK = normalizeText(k);
                    if (normK && normK !== '__proto__' && normK !== 'constructor' && normK !== 'prototype') {
                        if (keyOrigin[normK] !== undefined) {
                            console.warn(`[警告] IDE 字典键冲突: "${normK}" 同时出现于 ${keyOrigin[normK]} 与 ${file}，将采用后者译值。`);
                        } else {
                            keyOrigin[normK] = file;
                        }
                        totalMap[normK] = v;
                    }
                }
            } catch (e) {
                console.error(`[警告] IDE 字典文件解析失败，已跳过该文件: ${file} (${e.message})`);
            }
        }
    }
    const mode = BRAND_TITLE_ALIASES[String(brandMode || 'english').toLowerCase()] || 'english';
    if (mode === 'english') {
        totalMap[normalizeText('Antigravity')] = 'Antigravity';
        totalMap[normalizeText('Antigravity IDE')] = 'Antigravity IDE';
    } else if (mode === 'hidden') {
        totalMap[normalizeText('Antigravity')] = '';
        totalMap[normalizeText('Antigravity IDE')] = '';
    } else if (mode === 'translated') {
        totalMap[normalizeText('Antigravity')] = '反重力';
        totalMap[normalizeText('Antigravity IDE')] = '反重力 IDE';
    }
    return totalMap;
}

function buildKernelSource(fullDict) {
    const dictJson = JSON.stringify(fullDict);
    return fs.readFileSync(path.join(SRC_DIR, 'translate_kernel.src.js'), 'utf-8')
        .replace('DICT_PLACEHOLDER', () => dictJson)
        .replace('__AG_I18N_VERSION__', () => `${ENGINE_VERSION}-ide`);
}

function generateIdeRendererJs(preloadedDict) {
    const fullDict = preloadedDict || loadIdeDictionary();
    const extraLiteral = IDE_EXTRA_HARD_CUTOFF_SELECTORS.map(s => JSON.stringify(s)).join(', ');
    const jsSource = fs.readFileSync(path.join(SRC_DIR, 'renderer_engine.src.js'), 'utf-8');
    return jsSource
        .replace('/* __AG_EXTRA_HARD_CUTOFF__ */', () => extraLiteral)
        .replace('// __AG_KERNEL__', () => buildKernelSource(fullDict));
}

function generateIdeCoreMjs(preloadedDict) {
    const fullDict = preloadedDict || loadIdeDictionary();
    const rendererJs = generateIdeRendererJs(fullDict);
    const rendererJsEscaped = JSON.stringify(rendererJs);
    return fs.readFileSync(path.join(SRC_DIR, 'ide_main_core.src.mjs'), 'utf-8')
        .replace('// __AG_KERNEL__', () => buildKernelSource(fullDict))
        .replace('RENDERER_CODE_PLACEHOLDER', () => rendererJsEscaped);
}

function cleanIdeMainJsContent(content) {
    if (!content) return '';
    return content.replace(/import\s+['"]\.\/antigravity_ide_i18n_core\.mjs['"];?\r?\n?/g, '');
}

function hashFile(filePath) {
    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(filePath, 'r');
    try {
        const buf = Buffer.alloc(64 * 1024);
        let bytesRead;
        while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
            hash.update(buf.subarray(0, bytesRead));
        }
    } finally {
        fs.closeSync(fd);
    }
    return hash.digest('hex');
}

function checkIfIdeIsRunning() {
    try {
        const stdout = child_process.execSync('tasklist /fi "imagename eq Antigravity IDE.exe" /nh', {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore']
        });
        return stdout.toLowerCase().includes('antigravity ide.exe');
    } catch (e) {
        return false;
    }
}

function sleepSync(ms) {
    try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    } catch (e) {
        const start = Date.now();
        while (Date.now() - start < ms) { /* 同步休眠回退 */ }
    }
}

function closeIdeProcesses() {
    if (!checkIfIdeIsRunning()) return;
    console.log('[1] 检测到 Antigravity IDE 正在运行，正在关闭以解除文件锁...');
    try {
        child_process.execSync('taskkill /f /im "Antigravity IDE.exe" /t >nul 2>nul');
    } catch (e) {}
    sleepSync(1500);
}

function isAntigravityIdeAppDir(appDir) {
    try {
        const prodPath = path.join(appDir, 'product.json');
        const mainPath = path.join(appDir, 'out', 'main.js');
        if (!fs.existsSync(prodPath) || !fs.existsSync(mainPath)) return false;
        const prod = JSON.parse(fs.readFileSync(prodPath, 'utf-8'));
        return prod.applicationName === 'antigravity-ide' ||
            String(prod.nameShort || '').toLowerCase().includes('antigravity ide');
    } catch (e) {
        return false;
    }
}

function resolveIdeAppDir(candidate) {
    if (!candidate || !fs.existsSync(candidate)) return null;
    const abs = path.resolve(candidate);
    if (isAntigravityIdeAppDir(abs)) return abs;
    const subApp = path.join(abs, 'resources', 'app');
    if (isAntigravityIdeAppDir(subApp)) return subApp;
    const directApp = path.join(abs, 'app');
    if (isAntigravityIdeAppDir(directApp)) return directApp;
    return null;
}

function detectIdeInstallationDir(manualDir) {
    if (manualDir) {
        const appDir = resolveIdeAppDir(manualDir);
        if (appDir) {
            return { installDir: path.dirname(path.dirname(appDir)), appDir };
        }
        console.error(`[错误] 手动指定的路径不是有效的 Antigravity IDE 安装目录: ${manualDir}`);
        process.exit(1);
    }

    const candidates = [];
    const seen = new Set();
    const addCandidate = (p) => {
        if (!p) return;
        const resolved = path.resolve(p);
        const key = resolved.toLowerCase();
        if (!seen.has(key)) {
            seen.add(key);
            candidates.push(resolved);
        }
    };

    addCandidate(process.env.ANTIGRAVITY_IDE_INSTALL_DIR);

    const registryRoots = [
        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
        'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
        'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
    ];
    for (const root of registryRoots) {
        try {
            const output = child_process.execSync(`reg query "${root}" /s /f "Antigravity IDE" /d`, {
                encoding: 'utf-8',
                stdio: 'pipe'
            });
            for (const line of output.split(/\r?\n/)) {
                const match = line.match(/^\s*(InstallLocation|DisplayIcon)\s+REG_\w+\s+(.+)$/i);
                if (!match) continue;
                let value = match[2].trim().replace(/^"|"$/g, '');
                if (/Antigravity IDE\.exe/i.test(value)) {
                    value = path.dirname(value);
                }
                addCandidate(value);
            }
        } catch (e) {}
    }

    const localAppdata = process.env.LOCALAPPDATA;
    if (localAppdata) {
        addCandidate(path.join(localAppdata, 'Programs', 'Antigravity IDE'));
    }
    for (const drive of ['C', 'D', 'E', 'F']) {
        addCandidate(`${drive}:\\Programs\\Antigravity IDE`);
        addCandidate(`${drive}:\\Antigravity IDE`);
    }
    addCandidate('C:\\Program Files\\Antigravity IDE');

    for (const c of candidates) {
        const appDir = resolveIdeAppDir(c);
        if (appDir) {
            const installDir = path.dirname(path.dirname(appDir));
            console.log(`[探测] 成功自动识别到 Antigravity IDE 安装目录: ${installDir}`);
            return { installDir, appDir };
        }
    }

    console.error('[错误] 未找到 Antigravity IDE 默认安装目录，请使用 --install-dir 手动指定路径！');
    process.exit(1);
}

function checkVscodeZhLangPack() {
    try {
        const extDir = path.join(os.homedir(), '.antigravity-ide', 'extensions');
        if (!fs.existsSync(extDir)) return null;
        const dirs = fs.readdirSync(extDir);
        const found = dirs.find(d => d.toLowerCase().startsWith('ms-ceintl.vscode-language-pack-zh-hans'));
        return found || null;
    } catch (e) {
        return null;
    }
}

// 为内置扩展抽取 package.json 中命中独立词典的文案，生成原生 package.nls.json 与 package.nls.zh-cn.json
function localizeExtensionPackage(pkgObj, fullDict) {
    const cloned = JSON.parse(JSON.stringify(pkgObj));
    const lowerDict = new Map();
    for (const [k, v] of Object.entries(fullDict)) {
        lowerDict.set(k.toLowerCase(), v);
    }

    const nlsEn = Object.create(null);
    const nlsZh = Object.create(null);
    const valueToKey = new Map();
    let seq = 0;

    function lookupText(raw) {
        if (typeof raw !== 'string') return null;
        if (/^%[^%]+%$/.test(raw.trim())) return null;
        if (/[\u4e00-\u9fa5]/.test(raw)) return null;
        const nk = normalizeText(raw);
        if (!nk) return null;
        let trans = null;
        if (Object.prototype.hasOwnProperty.call(fullDict, nk)) trans = fullDict[nk];
        else if (lowerDict.has(nk.toLowerCase())) trans = lowerDict.get(nk.toLowerCase());
        if (trans === null || trans === undefined || trans === '' || trans === nk || trans === raw) return null;
        return trans;
    }

    function replaceField(obj, field) {
        if (!obj || typeof obj[field] !== 'string') return;
        const raw = obj[field];
        const trans = lookupText(raw);
        if (trans === null) return;
        let key = valueToKey.get(raw);
        if (!key) {
            key = `ag.i18n.${++seq}`;
            valueToKey.set(raw, key);
            nlsEn[key] = raw;
            nlsZh[key] = trans;
        }
        obj[field] = `%${key}%`;
    }

    function replaceStringArray(arr) {
        if (!Array.isArray(arr)) return;
        for (let i = 0; i < arr.length; i++) {
            if (typeof arr[i] !== 'string') continue;
            const raw = arr[i];
            const trans = lookupText(raw);
            if (trans === null) continue;
            let key = valueToKey.get(raw);
            if (!key) {
                key = `ag.i18n.${++seq}`;
                valueToKey.set(raw, key);
                nlsEn[key] = raw;
                nlsZh[key] = trans;
            }
            arr[i] = `%${key}%`;
        }
    }

    replaceField(cloned, 'description');

    const c = cloned.contributes;
    if (c && typeof c === 'object') {
        if (Array.isArray(c.customEditors)) {
            for (const ce of c.customEditors) replaceField(ce, 'displayName');
        }
        if (c.viewsContainers && typeof c.viewsContainers === 'object') {
            for (const list of Object.values(c.viewsContainers)) {
                if (Array.isArray(list)) for (const item of list) replaceField(item, 'title');
            }
        }
        if (c.views && typeof c.views === 'object') {
            for (const list of Object.values(c.views)) {
                if (Array.isArray(list)) for (const item of list) replaceField(item, 'name');
            }
        }
        if (c.viewsWelcome && typeof c.viewsWelcome === 'object') {
            for (const list of Object.values(c.viewsWelcome)) {
                if (Array.isArray(list)) for (const item of list) replaceField(item, 'contents');
            }
        }
        if (Array.isArray(c.commands)) {
            for (const cmd of c.commands) {
                replaceField(cmd, 'title');
                replaceField(cmd, 'shortTitle');
                replaceField(cmd, 'category');
            }
        }
        if (Array.isArray(c.submenus)) {
            for (const sm of c.submenus) replaceField(sm, 'label');
        }
        const cfgs = Array.isArray(c.configuration) ? c.configuration : (c.configuration ? [c.configuration] : []);
        for (const cfg of cfgs) {
            replaceField(cfg, 'title');
            if (cfg && cfg.properties && typeof cfg.properties === 'object') {
                for (const prop of Object.values(cfg.properties)) {
                    replaceField(prop, 'description');
                    replaceField(prop, 'markdownDescription');
                    replaceField(prop, 'deprecationMessage');
                    replaceField(prop, 'markdownDeprecationMessage');
                    replaceStringArray(prop.enumDescriptions);
                    replaceStringArray(prop.markdownEnumDescriptions);
                }
            }
        }
    }

    return {
        modified: seq > 0,
        count: seq,
        pkg: cloned,
        nlsEn,
        nlsZh
    };
}

function readBackupManifest(backupDir) {
    const manifestPath = path.join(backupDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) return null;
    try {
        return JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    } catch (e) {
        return null;
    }
}

function writeBackupManifest(backupDir, manifest) {
    fs.mkdirSync(backupDir, { recursive: true });
    fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
}

function ensureCleanBaseFile(appDir, backupDir, relPath, isPatchedFn) {
    const absPath = path.join(appDir, relPath);
    const bakPath = path.join(backupDir, relPath);
    if (!fs.existsSync(absPath)) return { exists: false, content: '' };

    const curContent = fs.readFileSync(absPath, 'utf-8');
    const patched = isPatchedFn(curContent);

    if (!fs.existsSync(bakPath)) {
        if (!patched) {
            fs.mkdirSync(path.dirname(bakPath), { recursive: true });
            fs.copyFileSync(absPath, bakPath);
            return { exists: true, content: curContent, freshBackup: true };
        }
        console.warn(`[警告] 文件 ${relPath} 已含汉化标记但缺少官方备份，将基于当前文件清理重注。`);
        return { exists: true, content: curContent, freshBackup: false };
    }

    if (!patched) {
        // IDE 官方升级覆盖了原文件：同步刷新官方备份
        const curHash = hashFile(absPath);
        const bakHash = hashFile(bakPath);
        if (curHash !== bakHash) {
            console.log(`[检测] 检测到 ${relPath} 已随官方更新变化，正在刷新官方备份...`);
            fs.copyFileSync(absPath, bakPath);
        }
        return { exists: true, content: curContent, freshBackup: true };
    }

    // 当前为已汉化文件且存在官方备份：基于官方备份还原纯净基座再重注，确保幂等
    return { exists: true, content: fs.readFileSync(bakPath, 'utf-8'), freshBackup: false };
}

function installIde(appDir, options = {}) {
    const brandMode = options.brandMode || BRAND_TITLE_MODE;
    const backupDir = path.join(appDir, BACKUP_DIR_NAME);
    const mainJsRel = path.join('out', 'main.js');
    const mainJsPath = path.join(appDir, mainJsRel);
    const coreMjsRel = path.join('out', CORE_MJS_FILENAME);
    const coreMjsPath = path.join(appDir, coreMjsRel);

    if (!fs.existsSync(mainJsPath)) {
        console.error(`[错误] 未找到 IDE 主进程入口 ${mainJsPath}，已中止安装。`);
        return false;
    }

    const langPack = checkVscodeZhLangPack();
    if (langPack) {
        console.log(`[检测] 已检测到 VS Code 官方简体中文语言包 (${langPack})，将精准补齐语言包未覆盖的 Antigravity 专属界面与扩展。`);
    } else {
        console.log('[提示] 未检测到 VS Code 官方简体中文语言包，建议在 IDE 扩展商店安装“Chinese (Simplified) Language Pack”以获得完整底座汉化。');
    }

    const existingManifest = readBackupManifest(backupDir);
    const modifiedFiles = new Set((existingManifest && existingManifest.modifiedFiles) || []);
    const createdFiles = new Set((existingManifest && existingManifest.createdFiles) || []);

    // 1. 加载独立 IDE 词典并生成主进程 ESM 拦截核心（内嵌复用渲染层引擎与共享翻译内核）
    const fullDict = loadIdeDictionary(brandMode);
    console.log(`[字典] 已加载独立 IDE 词典，共 ${Object.keys(fullDict).length} 条映射。`);
    console.log(`[生成] 正在构建 IDE 单点拦截核心模块 ${CORE_MJS_FILENAME} ...`);
    const coreMjsContent = generateIdeCoreMjs(fullDict);
    fs.writeFileSync(coreMjsPath, coreMjsContent, 'utf-8');
    createdFiles.add(coreMjsRel);

    // 2. 向 out/main.js 头部注入 ESM 单点切入（out/main.js 不在 product.json checksums 内，不触发损坏提示）
    const mainBase = ensureCleanBaseFile(
        appDir,
        backupDir,
        mainJsRel,
        (text) => text.includes(CORE_MJS_FILENAME)
    );
    const cleanedMain = cleanIdeMainJsContent(mainBase.content);
    const nextMain = `${CORE_IMPORT_LINE}\n${cleanedMain}`;
    fs.writeFileSync(mainJsPath, nextMain, 'utf-8');
    modifiedFiles.add(mainJsRel);
    console.log('[修改] out/main.js ESM 单点挂钩注入成功！');

    // 3. 原生本地化内置 Antigravity 扩展（生成 package.nls.json 与 package.nls.zh-cn.json）
    let totalExtKeys = 0;
    let localizedExtCount = 0;
    for (const extName of BUILTIN_IDE_EXTENSIONS) {
        const pkgRel = path.join('extensions', extName, 'package.json');
        const pkgAbs = path.join(appDir, pkgRel);
        if (!fs.existsSync(pkgAbs)) continue;

        const basePkgInfo = ensureCleanBaseFile(
            appDir,
            backupDir,
            pkgRel,
            (text) => /%ag\.i18n\.\d+%/.test(text)
        );
        let parsedPkg;
        try {
            parsedPkg = JSON.parse(basePkgInfo.content);
        } catch (e) {
            console.warn(`[警告] 扩展 ${extName} package.json 解析失败，已跳过: ${e.message}`);
            continue;
        }

        const res = localizeExtensionPackage(parsedPkg, fullDict);
        if (!res.modified) continue;

        const nlsEnRel = path.join('extensions', extName, 'package.nls.json');
        const nlsZhRel = path.join('extensions', extName, 'package.nls.zh-cn.json');
        const nlsEnAbs = path.join(appDir, nlsEnRel);
        const nlsZhAbs = path.join(appDir, nlsZhRel);

        // 若原始扩展无 package.nls*.json 则登记为新建文件，卸载时自动清理；若原有则备份
        for (const rel of [nlsEnRel, nlsZhRel]) {
            const abs = path.join(appDir, rel);
            if (!fs.existsSync(abs) || createdFiles.has(rel)) {
                createdFiles.add(rel);
            } else if (!modifiedFiles.has(rel)) {
                const bak = path.join(backupDir, rel);
                fs.mkdirSync(path.dirname(bak), { recursive: true });
                fs.copyFileSync(abs, bak);
                modifiedFiles.add(rel);
            }
        }

        fs.writeFileSync(pkgAbs, JSON.stringify(res.pkg, null, 2) + '\n', 'utf-8');
        fs.writeFileSync(nlsEnAbs, JSON.stringify(res.nlsEn, null, 2) + '\n', 'utf-8');
        fs.writeFileSync(nlsZhAbs, JSON.stringify(res.nlsZh, null, 2) + '\n', 'utf-8');
        modifiedFiles.add(pkgRel);
        totalExtKeys += res.count;
        localizedExtCount++;
    }
    console.log(`[扩展] 已完成 ${localizedExtCount} 个内置 Antigravity 扩展原生 NLS 本地化（共抽取 ${totalExtKeys} 条词条）。`);

    // 4. 持久化备份清单（供一键无损还原）
    let ideVersion = '';
    try {
        const prod = JSON.parse(fs.readFileSync(path.join(appDir, 'product.json'), 'utf-8'));
        ideVersion = String(prod.ideVersion || prod.version || '');
    } catch (e) {}

    writeBackupManifest(backupDir, {
        engineVersion: ENGINE_VERSION,
        ideVersion,
        brandMode,
        installedAt: new Date().toISOString(),
        modifiedFiles: Array.from(modifiedFiles),
        createdFiles: Array.from(createdFiles)
    });

    console.log('[√] Antigravity IDE 中文汉化部署完成！（未改动受 checksums 校验文件，无“安装已损坏”提示）');
    return true;
}

function restoreIde(appDir) {
    const backupDir = path.join(appDir, BACKUP_DIR_NAME);
    const manifest = readBackupManifest(backupDir);
    if (!manifest) {
        const corePath = path.join(appDir, 'out', CORE_MJS_FILENAME);
        if (!fs.existsSync(corePath)) {
            console.log('[!] 未找到 IDE 汉化备份清单，当前 Antigravity IDE 可能尚未安装汉化。');
            return false;
        }
        console.warn('[警告] 未找到备份清单，正在尝试清理残留注入文件...');
        try { fs.unlinkSync(corePath); } catch (e) {}
        const mainPath = path.join(appDir, 'out', 'main.js');
        if (fs.existsSync(mainPath)) {
            const cur = fs.readFileSync(mainPath, 'utf-8');
            fs.writeFileSync(mainPath, cleanIdeMainJsContent(cur), 'utf-8');
        }
        return true;
    }

    console.log('[还原] 正在根据官方备份清单无损恢复 Antigravity IDE ...');
    let ok = true;
    for (const rel of (manifest.modifiedFiles || [])) {
        const bakPath = path.join(backupDir, rel);
        const dstPath = path.join(appDir, rel);
        if (fs.existsSync(bakPath)) {
            try {
                fs.copyFileSync(bakPath, dstPath);
            } catch (e) {
                console.error(`[错误] 还原文件失败 (${rel}): ${e.message}`);
                ok = false;
            }
        }
    }

    for (const rel of (manifest.createdFiles || [])) {
        const target = path.join(appDir, rel);
        if (fs.existsSync(target)) {
            try {
                fs.unlinkSync(target);
            } catch (e) {
                console.warn(`[警告] 清理新增文件失败 (${rel}): ${e.message}`);
            }
        }
    }

    if (ok) {
        try {
            fs.rmSync(backupDir, { recursive: true, force: true });
        } catch (e) {
            console.warn(`[警告] 备份目录清理失败，可手动删除 ${backupDir}`);
        }
        console.log('[√] Antigravity IDE 已完整恢复为官方原版！');
    }
    return ok;
}

function initFileLog() {
    try {
        const LOG_FILE = path.join(__dirname, '_install_ide_log.txt');
        fs.writeFileSync(LOG_FILE, `===== Antigravity IDE 汉化 ${new Date().toLocaleString()} =====\n`, 'utf8');
        const origLog = console.log.bind(console);
        const origErr = console.error.bind(console);
        const origWarn = console.warn && console.warn.bind(console);
        const write = (args) => { try { fs.appendFileSync(LOG_FILE, args.join(' ') + '\n', 'utf8'); } catch (e) {} };
        console.log = (...a) => { origLog(...a); write(a); };
        console.error = (...a) => { origErr(...a); write(a); };
        if (origWarn) console.warn = (...a) => { origWarn(...a); write(a); };
    } catch (e) {}
}

function main() {
    initFileLog();
    try {
        let huifu = false;
        let manualDir = '';
        let noKill = false;

        const args = process.argv.slice(2);
        for (let i = 0; i < args.length; i++) {
            if (args[i] === '--help' || args[i] === '-h') {
                console.log(`
Antigravity IDE 中文汉化引擎 CLI 用法:
  node localization_engine_ide.js [选项]

选项:
  --no-kill            静默更新，不强制终止当前运行的 Antigravity IDE 进程
  --huifu              卸载 IDE 汉化，无损恢复官方原版
  --install-dir <path> 手动指定 Antigravity IDE 安装目录或 resources/app 目录
  --brand-title <mode> 品牌标题模式：english（默认）| hidden | translated
  --help, -h           显示此帮助信息
`.trim());
                return;
            } else if (args[i] === '--huifu') {
                huifu = true;
            } else if (args[i] === '--install-dir') {
                manualDir = args[i + 1] || '';
                i++;
            } else if (args[i].startsWith('--install-dir=')) {
                manualDir = args[i].slice('--install-dir='.length);
            } else if (args[i] === '--no-kill') {
                noKill = true;
            } else if (args[i] === '--brand-title') {
                i++;
            }
        }

        const { installDir, appDir } = detectIdeInstallationDir(manualDir);
        const wasRunning = checkIfIdeIsRunning();
        if (noKill) {
            console.log('[跳过] 检测到 --no-kill 参数，跳过关闭 Antigravity IDE 进程。');
        } else {
            closeIdeProcesses();
        }

        let success = false;
        if (huifu) {
            console.log('====== 正在卸载 Antigravity IDE 中文汉化，恢复官方原版 ======');
            success = restoreIde(appDir);
        } else {
            console.log('====== 正在安装 Antigravity IDE 中文汉化 ======');
            success = installIde(appDir, { brandMode: BRAND_TITLE_MODE });
        }

        if (success && wasRunning && !noKill) {
            console.log('\n[启动] 检测到安装前 Antigravity IDE 处于开启状态，正在重新启动...');
            try {
                const exePath = path.join(installDir, 'Antigravity IDE.exe');
                if (fs.existsSync(exePath)) {
                    const child = child_process.spawn(exePath, [], {
                        detached: true,
                        stdio: 'ignore'
                    });
                    child.unref();
                    console.log('[启动] Antigravity IDE 启动成功！');
                }
            } catch (e) {
                console.warn(`[警告] Antigravity IDE 自动重启失败: ${e.message}`);
            }
        }

        if (!success) process.exit(1);
    } catch (e) {
        console.error(`[错误] 发生未预期异常: ${e && e.message ? e.message : e}`);
        if (e && e.stack) console.error(e.stack);
        process.exit(1);
    }
}

module.exports = {
    IDE_EXTRA_HARD_CUTOFF_SELECTORS,
    BUILTIN_IDE_EXTENSIONS,
    loadIdeDictionary,
    generateIdeRendererJs,
    generateIdeCoreMjs,
    cleanIdeMainJsContent,
    localizeExtensionPackage,
    detectIdeInstallationDir,
    installIde,
    restoreIde,
    main
};

if (require.main === module) {
    main();
}
