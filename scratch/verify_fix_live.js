// 活体验证：用 CDP 把新版引擎注入当前页面，验证设置面板漏译是否修复
// 用法：node scratch/verify_fix_live.js
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

// 生成新版引擎代码（复用引擎模块）
const ROOT = path.join(__dirname, '..');
const { generateJs } = require(path.join(ROOT, 'localization_engine.js'));
const NEW_ENGINE_JS = generateJs();
console.log('新引擎代码大小:', (NEW_ENGINE_JS.length / 1024).toFixed(1), 'KB');

// 找 DevTools 端口
const pids = execSync('tasklist /fi "imagename eq Antigravity.exe" /nh', { encoding: 'utf8' })
  .split(/\r?\n/).map(l => (l.match(/\d+/) || [])[0]).filter(Boolean);
const netstat = execSync('netstat -ano', { encoding: 'utf8' });
const ports = [];
for (const line of netstat.split(/\r?\n/)) {
  const m = line.match(/TCP\s+127\.0\.0\.1:(\d+)\s+\S+\s+LISTENING\s+(\d+)/);
  if (m && pids.includes(m[2])) ports.push(Number(m[1]));
}
function probe(port) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/json/list', timeout: 800 }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch(_) { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}
(async () => {
  let target = null;
  for (const port of ports) {
    const list = await probe(port);
    if (list && Array.isArray(list)) {
      target = (list.find(t => t.type === 'page' && /127\.0\.0\.1:\d+\//.test(t.url)) || list.find(t => t.type === 'page')) && { ...(list.find(t => t.type === 'page' && /127\.0\.0\.1:\d+\//.test(t.url)) || list.find(t => t.type === 'page')), port };
      if (target) break;
    }
  }
  if (!target) { console.log('未找到页面'); process.exit(1); }
  console.log('target:', target.url);

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0;
  const pending = new Map();
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result || {}); pending.delete(msg.id); }
  };
  const send = (method, params) => new Promise(res => {
    const id = ++msgId;
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return r && r.result && r.result.value;
  };

  // 扫描漏译（与 dump_missing.js 相同逻辑，简化：只统计非禁区英文文本 + 与字典比对）
  const dict = {};
  for (const f of fs.readdirSync(path.join(ROOT, 'dicts')).filter(x => x.endsWith('.json'))) {
    Object.assign(dict, JSON.parse(fs.readFileSync(path.join(ROOT, 'dicts', f), 'utf8')));
  }
  const norm = s => String(s).replace(/\s+/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').trim();
  const dictLower = new Map();
  for (const k of Object.keys(dict)) dictLower.set(norm(k).toLowerCase(), dict[k]);

  const SCAN = `(() => {
    const out = [];
    const seen = new Set();
    const HARD_TAGS = new Set(['SCRIPT','STYLE','CODE','PRE','KBD','SAMP','VAR','SVG','CANVAS','SYMBOL','PATH','MATH','TEMPLATE','AUDIO','VIDEO','SOURCE','TRACK','IFRAME','OBJECT','EMBED','NOSCRIPT']);
    const HARD_SEL = '[data-markdown-root],[data-testid="markdown-code-block-preview"],[data-testid="automation-instructions-markdown"],.cursor-edit,[data-testid="browser-subagent-thinking"],[data-testid="side-question-followup-thinking"],.prose,.markdown-body,[data-thought],[data-thinking],.lines-content,.view-lines,.view-line,.cm-content,.cm-line,.code-block,.line-number,.line-content,[data-line-tokens],.xterm-screen,.xterm-rows,.katex,[translate="no"],.notranslate,[data-testid="user-message-bubble"],[data-testid="user-message-content"],[data-testid="side-question-followup-user"],[data-testid="side-question-quote-pill"],[data-testid="user-message-document-chip"],[data-testid="comment-card-text"],[data-testid="pill-comment-anchor-text"],[data-testid="breadcrumb-segment"],[data-testid="ssh-host-project-item"],[data-testid="ssh-host-label"],[data-testid="project-selector-github-repo-item"],[data-testid="lsp-symbol-hover-card"],[data-testid="transcript-line-text"],[data-testid="branch-pill-label"],[data-testid="branch-repo-label"],[data-testid="jj-previous-worktree-option"],[data-testid="file-title-name"],[data-testid="automation-name"],[data-testid="browser-url-display"],[data-testid="builtin-browser-download-dir-value"],[data-testid="markdown-frontmatter"],[data-testid="artifact-card-header"],[data-testid="coordinator-card-title"],[data-testid="coordinator-card-latest-line"],[data-testid="hover-card-subtitle"],[data-testid="hover-card-description"],[data-testid="context-provider-hover-card-title"],[data-testid="context-provider-hover-card-description"],[data-testid^="terminal-cwd-"],[data-testid^="github-repo-option-"],[data-testid^="gcp-project-combobox-option-"]';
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
    // Shadow DOM 与自外向内熔断区一律不采集，与新版渲染引擎保持对齐
    function walk(el, scope) {
      if (isBlocked(el, scope)) return;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return;
      const childScope = deriveScope(el, scope);
      if (!el.children || !el.children.length) {
        const t = (el.textContent || '').trim();
        if (t && /[a-zA-Z]{2,}/.test(t) && t.length < 200 && !seen.has(t)) { seen.add(t); out.push(t); }
        return;
      }
      for (const c of el.children) walk(c, childScope);
    }
    walk(document.body || document.documentElement, 0);
    return out;
  })()`;

  const before = (await evaluate(SCAN)) || [];
  const beforeMissing = before.filter(t => !dictLower.has(norm(t).toLowerCase()));
  console.log('注入新引擎前：非禁区英文文本', before.length, '条，缺键', beforeMissing.length, '条');
  beforeMissing.slice(0, 30).forEach(t => console.log('  ', JSON.stringify(t)));

  // 清掉旧引擎标志，注入新引擎（必须连同 DOM 互斥锁一起清理，否则新引擎在 data-ag-i18n-active 处直接早退，注入无效）
  await evaluate('try { document.documentElement.removeAttribute(\'data-ag-i18n-active\'); } catch(e) {}; try { delete window.__AG_HANHUA_INSTALLED__; } catch(e) {}; try { delete document.documentElement.dataset.agHanhua; } catch(e) {}; true');
  await evaluate(NEW_ENGINE_JS);
  await new Promise(r => setTimeout(r, 1500));

  const after = (await evaluate(SCAN)) || [];
  const afterMissing = after.filter(t => !dictLower.has(norm(t).toLowerCase()));
  console.log('注入新引擎后：非禁区英文文本', after.length, '条，缺键', afterMissing.length, '条');
  afterMissing.slice(0, 30).forEach(t => console.log('  ', JSON.stringify(t)));

  // 验证关键修复项（含 v44.9.1 新界面的界面标签及自外向内熔断防泄漏校验）
  for (const probe of ['View could not be opened', 'Artifact not found', 'Interface Layout', 'Software Engineering', 'Knowledge Work', 'Context and Quota Indicator', 'Enter to Send', 'You said', 'Agent working']) {
    const found = after.find(t => t === probe);
    console.log('  检查', JSON.stringify(probe), found ? '→ 仍漏译!' : '→ 已翻译 ✓');
  }

  ws.close();
  process.exit(0);
})();
