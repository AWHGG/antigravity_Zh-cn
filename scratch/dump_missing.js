// 设置面板漏译诊断：通过 CDP 连接运行中的 Antigravity，扫描渲染层漏译
// 用法：node scratch/dump_missing.js
// 前置：客户端已运行，且已打开设置面板（尽量展开各分区）
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// 用同步 HTTP 探测
const http = require('http');
function probe(port, cb) {
  const req = http.get({ host: '127.0.0.1', port, path: '/json/version', timeout: 800 }, res => {
    let data = '';
    res.on('data', c => data += c);
    res.on('end', () => cb(null, data));
  });
  req.on('error', e => cb(e));
  req.on('timeout', () => { req.destroy(); cb(new Error('timeout')); });
}

function findTargets(port) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/json/list', timeout: 2000 }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

const targets = [];
const pids = execSync('tasklist /fi "imagename eq Antigravity.exe" /nh', { encoding: 'utf8' })
  .split(/\r?\n/).map(l => (l.match(/\d+/) || [])[0]).filter(Boolean);
const netstat = execSync('netstat -ano', { encoding: 'utf8' });
const ports = new Set();
for (const line of netstat.split(/\r?\n/)) {
  const m = line.match(/TCP\s+127\.0\.0\.1:(\d+)\s+\S+\s+LISTENING\s+(\d+)/);
  if (m && pids.includes(m[2])) ports.add(Number(m[1]));
}
console.log('Antigravity listening ports:', [...ports].join(', '));

let devtoolsPort = null;
const candidates = [...ports];
let idx = 0;
function tryNext() {
  if (idx >= candidates.length) { console.log('未找到 DevTools 端口'); process.exit(1); }
  const port = candidates[idx++];
  probe(port, (err, body) => {
    if (!err && body && body.includes('"Browser"')) {
      devtoolsPort = port;
      console.log('DevTools port:', port);
      main();
    } else {
      tryNext();
    }
  });
}

// ---------- 2. CDP ----------
let ws = null;
let msgId = 0;
const pending = new Map();
function send(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
function evaluate(expression, contextId) {
  return send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    ...(contextId !== undefined ? { contextId } : {}),
  }).then(r => {
    if (r.exceptionDetails) throw new Error('evaluate exception: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result && r.result.value;
  });
}

async function connect(targetWsUrl) {
  ws = new WebSocket(targetWsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      p.resolve(msg.result || {});
    }
  };
  await send('Runtime.enable');
}

// ---------- 3. 扫描脚本（在页面执行，与 2.33.0 自外向内熔断边界对齐） ----------
const SCAN_JS = `(() => {
  const out = { blocked: [], untranslated: [] };
  const seen = new Set();
  const HARD_TAGS = new Set(['SCRIPT','STYLE','CODE','PRE','KBD','SAMP','VAR','SVG','CANVAS','SYMBOL','PATH','MATH','TEMPLATE','AUDIO','VIDEO','SOURCE','TRACK','IFRAME','OBJECT','EMBED','NOSCRIPT']);
  const HARD_SEL = '[data-markdown-root],[data-testid="markdown-code-block-preview"],[data-testid="automation-instructions-markdown"],.cursor-edit,[data-testid="browser-subagent-thinking"],[data-testid="side-question-followup-thinking"],.animate-markdown,.md-divider-spacing,.prose,.markdown-body,[class*="markdown"],[class*="rich-text"],[data-thought],[data-thinking],[data-cot],[data-role="thought"],.thought-body,.thought-content,.thinking-process,.reasoning-content,.lines-content,.view-lines,.view-line,.cm-content,.cm-line,.hljs,[class*="hljs-"],[class*="shiki"],.code-block,.line-number,.line-content,[data-line-tokens],.xterm-screen,.xterm-rows,.xterm-row,[class*="terminal-screen"],[class*="terminal-output"],[contenteditable="true"],[role="textbox"],[role="searchbox"],.katex,[translate="no"],.notranslate,[data-testid="user-message-bubble"],[data-testid="user-message-content"],[data-testid="side-question-followup-user"],[data-testid="side-question-quote-pill"],[data-testid="user-message-document-chip"],[data-testid="comment-card-text"],[data-testid="pill-comment-anchor-text"],[data-testid="breadcrumb-segment"],[data-testid="ssh-host-project-item"],[data-testid="ssh-host-label"],[data-testid="project-selector-github-repo-item"],[data-testid="lsp-symbol-hover-card"],[data-testid="transcript-line-text"],[data-testid="branch-pill-label"],[data-testid="branch-repo-label"],[data-testid="jj-previous-worktree-option"],[data-testid="file-title-name"],[data-testid="automation-name"],[data-testid="browser-url-display"],[data-testid="builtin-browser-download-dir-value"],[data-testid="markdown-frontmatter"],[data-testid="artifact-card-header"],[data-testid="coordinator-card-title"],[data-testid="coordinator-card-latest-line"],[data-testid="hover-card-subtitle"],[data-testid="hover-card-description"],[data-testid="context-provider-hover-card-title"],[data-testid="context-provider-hover-card-description"],[data-testid^="terminal-cwd-"],[data-testid^="github-repo-option-"],[data-testid^="gcp-project-combobox-option-"]';
  function deriveScope(el, s) {
    if (!el.matches) return s;
    if (el.matches('[data-testid^="conversation-row-"],[data-testid="conversation-item"]')) s |= 1;
    if (el.matches('[data-testid="project-header"],[data-testid="project-selector-item"],[data-testid="lifted-context-menu-trigger"],[class*="headerbtn"],[data-testid="branch-option"],[data-testid="ssh-connect-host-option"]')) s |= 2;
    if (el.matches('[data-hover-card-popup]')) s |= 4;
    if (el.matches('[data-message-author="user"],[data-turn-role="user"],[class*="user-input-step"],[data-testid*="user-input-step"]')) s |= 8;
    if (el.matches('[data-testid="tab-file-tree-sidebar"]')) s |= 32;
    if (el.matches('[class*="artifact-"],[data-testid*="tool-call-content"],[class*="tool-call-details"],[data-testid*="view-file"],[data-testid*="run-command"],[class*="group/terminal-card"]')) s |= 64;
    return s;
  }
  function isBlocked(el, s) {
    if (HARD_TAGS.has(el.tagName)) return true;
    if (!el.matches) return false;
    if (el.matches(HARD_SEL)) return true;
    if ((s & 1) && (el.tagName === 'A' || el.matches('[class*="truncate"],[data-testid="inline-edit-input"]') || (el.classList && el.classList.contains('grow') && el.classList.contains('min-w-0')))) return true;
    if ((s & 2) && el.matches('[class*="truncate"]')) return true;
    if ((s & 4) && el.matches('[class*="line-clamp-3"]')) return true;
    if ((s & 8) && (el.tagName === 'P' || el.matches('.whitespace-pre-wrap,[data-quotable="true"]'))) return true;
    if ((s & 32) && el.matches('[role="tree"]')) return true;
    if ((s & 64) && el.matches('.font-mono')) return true;
    return false;
  }
  function chain(el) {
    const r = [];
    let p = el.parentElement, n = 0;
    while (p && n < 3) {
      const c = typeof p.className === 'string' ? p.className : (p.getAttribute ? (p.getAttribute('class') || '') : '');
      r.push(p.tagName + '.' + String(c).slice(0, 60));
      p = p.parentElement; n++;
    }
    return r.join(' < ');
  }
  function walk(el, inherited, scope) {
    const b = inherited || isBlocked(el, scope);
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return;
    const childScope = deriveScope(el, scope);
    const children = el.children;
    if (!children || !children.length) {
      const t = (el.textContent || '').trim();
      if (t && /[a-zA-Z]/.test(t) && t.length <= 300 && !seen.has(t)) {
        seen.add(t);
        (b ? out.blocked : out.untranslated).push({ t: t.slice(0, 200), cls: (typeof el.className === 'string' ? el.className : '').slice(0, 80), tag: el.tagName, parents: chain(el) });
      }
      return;
    }
    for (const c of children) walk(c, b, childScope);
  }
  walk(document.body || document.documentElement, false, 0);
  return out;
})()`;

// ---------- 4. 主流程 ----------
async function main() {
  const list = await findTargets(devtoolsPort);
  const pages = list.filter(t => t.type === 'page' && /127\.0\.0\.1:\d+\//.test(t.url));
  console.log('page targets:', pages.length);
  const dict = {};
  const dictDir = path.join(__dirname, '..', 'dicts');
  for (const f of fs.readdirSync(dictDir).filter(x => x.endsWith('.json'))) {
    Object.assign(dict, JSON.parse(fs.readFileSync(path.join(dictDir, f), 'utf8')));
  }
  const norm = s => String(s).replace(/\s+/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').trim();
  const dictLower = new Map();
  for (const k of Object.keys(dict)) dictLower.set(norm(k).toLowerCase(), dict[k]);

  for (const page of pages) {
    console.log('\n========== target: ' + page.url + ' ==========');
    await connect(page.webSocketDebuggerUrl);

    // __AG_DUMP_MISSING__（引擎历史采集）
    let dumpMissing = [];
    try { dumpMissing = await evaluate('typeof window.__AG_DUMP_MISSING__ === "function" ? window.__AG_DUMP_MISSING__() : null') || []; } catch (e) {}
    console.log('__AG_DUMP_MISSING__: ' + dumpMissing.length + ' 条（引擎运行期采集）');
    const dmMissingKey = [], dmEngineMiss = [];
    for (const t of dumpMissing) {
      const lower = norm(t).toLowerCase();
      if (dictLower.has(lower)) dmEngineMiss.push(t);
      else dmMissingKey.push(t);
    }
    console.log('  ── 缺字典键: ' + dmMissingKey.length + ' 条');
    [...new Set(dmMissingKey)].sort().slice(0, 200).forEach(t => console.log('    MISSING ' + JSON.stringify(t)));
    console.log('  ── 字典有键但未命中(疑似bug): ' + dmEngineMiss.length + ' 条');
    [...new Set(dmEngineMiss)].sort().slice(0, 50).forEach(t => console.log('    ENGINE ' + JSON.stringify(t) + ' => ' + JSON.stringify(dictLower.get(norm(t).toLowerCase()))));

    // 全量 DOM 扫描
    const scan = await evaluate(SCAN_JS);
    const missingKey = [], engineMiss = [];
    for (const item of (scan.untranslated || [])) {
      const lower = norm(item.t).toLowerCase();
      if (dictLower.has(lower)) engineMiss.push(item);
      else missingKey.push(item);
    }
    const blockedSettings = (scan.blocked || []).filter(i => /setting|config|preference|option|allow|deny|enable|disable|review|terminal|editor|tab|model|agent|skill|mcp|knowledge|notification|telemetry|shell|workspace|general|advanced|auth|billing|security|extension|keybind|theme|high|low|medium/i.test(i.t + ' ' + i.cls));
    console.log('\n  ── 当前 DOM 非禁区未翻译（缺键）: ' + missingKey.length + ' 条');
    [...new Map(missingKey.map(i => [norm(i.t).toLowerCase(), i])).values()].slice(0, 80).forEach(i => console.log('    [' + i.tag + '] ' + JSON.stringify(i.t)));
    console.log('  ── 当前 DOM 非禁区未翻译（有键未命中）: ' + engineMiss.length + ' 条');
    [...new Map(engineMiss.map(i => [norm(i.t).toLowerCase(), i])).values()].slice(0, 40).forEach(i => console.log('    [' + i.tag + '] ' + JSON.stringify(i.t) + ' => ' + JSON.stringify(dictLower.get(norm(i.t).toLowerCase())) + '  parents=' + (i.parents || '')));
    console.log('  ── 被禁区熔断但疑似设置面板文案: ' + blockedSettings.length + ' 条');
    [...new Map(blockedSettings.map(i => [norm(i.t).toLowerCase(), i])).values()].slice(0, 60).forEach(i => console.log('    [' + i.tag + '] ' + JSON.stringify(i.t) + '  cls=' + JSON.stringify(i.cls)));

    ws.close();
    ws = null;
  }
  process.exit(0);
}

tryNext();
