// 引擎回归测试：模板转义扫描 + 语法 + jsdom 真实 DOM 行为 + 主进程 core 行为 + asar/清理/状态检测/品牌模式
// 运行：node tests/engine_fix_test.js  （依赖 devDependencies: jsdom）
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'localization_engine.js'), 'utf8');
const DICTS_ABS = path.join(ROOT, 'dicts').replace(/\\/g, '\\\\');
const SRCDIR_ABS = path.join(ROOT, 'src').replace(/\\/g, '\\\\');

// 追加式导出：在源码尾部扩展 module.exports，不依赖 main() 的调用形态（正则重写曾因
// main() 改为 if(require.main) 包裹而整体失效，教训：测试挂钩必须与源码形态解耦）
function buildMod(extraExports, brandMode) {
  let mod = SRC
    .replace("const DICTS_FOLDER = 'dicts';", "const DICTS_FOLDER = '" + DICTS_ABS + "';")
    .replace("path.join(__dirname, DICTS_FOLDER)", "DICTS_FOLDER")
    .replace("path.join(__dirname, 'src')", "'" + SRCDIR_ABS + "'");
  if (brandMode) {
    mod = mod.replace(
      "const BRAND_TITLE_MODE = BRAND_TITLE_ALIASES[String(getOptionValue('--brand-title', 'english')).toLowerCase()] || 'english';",
      "const BRAND_TITLE_MODE = '" + brandMode + "';"
    );
  }
  return mod + '\nmodule.exports = Object.assign(module.exports, { ' + extraExports + ' });\n';
}
const MOD_PATH = path.join(__dirname, '_engine_mod.js');
fs.writeFileSync(MOD_PATH, buildMod('generateJs, generateI18nCoreJs, loadDictionary, cleanJsContent, cleanMainJsContent, cleanMenuJsContent, cleanTrayJsContent, isHanhuaAsar, isValidAsar, normalizeText, detectHanhuaState, resolveMainEntry, hashFile'));

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

const eng = require(MOD_PATH);
const js = eng.generateJs();
const core = eng.generateI18nCoreJs();

(async () => {

// ---------- 0. 独立源文件结构完整性 ----------
console.log('\n[0] 独立源文件结构完整性');
// 注入代码已从模板字面量迁移为独立源文件（正规 JS，天然无模板转义受损问题）。
// 此处校验签名标记与占位符完整性，防止源文件被误改导致生成产物缺损。
const SRC_DIR = path.join(ROOT, 'src');
const rendererSrc = fs.readFileSync(path.join(SRC_DIR, 'renderer_engine.src.js'), 'utf8');
const coreSrc = fs.readFileSync(path.join(SRC_DIR, 'main_core.src.js'), 'utf8');
const kernelSrc = fs.readFileSync(path.join(SRC_DIR, 'translate_kernel.src.js'), 'utf8');
check('渲染层源文件含起止签名标记', rendererSrc.includes('ANTIGRAVITY CHINESE LOCALIZATION START') && rendererSrc.includes('ANTIGRAVITY CHINESE LOCALIZATION END'));
check('渲染层源文件恰含一个内核注入标记且无字典占位符', (rendererSrc.match(/\/\/ __AG_KERNEL__/g) || []).length === 1 && !rendererSrc.includes('DICT_PLACEHOLDER'));
check('主进程源文件恰含一个内核注入标记与一个渲染层注入码占位符', (coreSrc.match(/\/\/ __AG_KERNEL__/g) || []).length === 1 && (coreSrc.match(/RENDERER_CODE_PLACEHOLDER/g) || []).length === 1 && !coreSrc.includes('DICT_PLACEHOLDER'));
check('内核源文件恰含一个字典占位符与一个版本占位符', (kernelSrc.match(/DICT_PLACEHOLDER/g) || []).length === 1 && (kernelSrc.match(/__AG_I18N_VERSION__/g) || []).length === 1);
check('源文件中不存在退格符（\\b 误写回归）', !rendererSrc.includes(String.fromCharCode(8)) && !coreSrc.includes(String.fromCharCode(8)) && !kernelSrc.includes(String.fromCharCode(8)));
check('生成代码中 \b 不是退格符（动作白名单）', !js.includes(String.fromCharCode(8)));
check('生成代码已注入引擎版本号', js.includes('window.__AG_I18N_VERSION__') && !js.includes('__AG_I18N_VERSION__\''));
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
check('严格自外向内铁律：渲染引擎源码不含 .closest( 调用', !/\.closest\s*\(/.test(stripComments(rendererSrc)));
check('严格自外向内铁律：内核源码不含 .closest( 调用', !/\.closest\s*\(/.test(stripComments(kernelSrc)));
check('严格自外向内铁律：生成注入代码不含 .closest( 调用', !/\.closest\s*\(/.test(stripComments(js)));
check('严格自外向内铁律：渲染引擎与内核源码均不含 .parentElement / .parentNode', !/\.(?:parentElement|parentNode)\b/.test(stripComments(rendererSrc)) && !/\.(?:parentElement|parentNode)\b/.test(stripComments(kernelSrc)));
check('严格自外向内铁律：已彻底废弃 TreeWalker FILTER_REJECT', !/FILTER_REJECT/.test(stripComments(rendererSrc)));

// ---------- 1. 生成代码语法 ----------
console.log('\n[1] 生成代码语法检查');
let jsOk = true;
try { new Function(js); } catch (e) { jsOk = false; console.log('  JS 语法错误: ' + e.message); }
check('generateJs 输出为合法 JS', jsOk);
check('输出不再含 REPLACEMENT_ENTRIES_PLACEHOLDER 占位符', !js.includes('REPLACEMENT_ENTRIES_PLACEHOLDER'));
check('输出含 DICT_PLACEHOLDER 已替换', js.includes('new Map(Object.entries('));
let coreOk = true;
try { new Function(core); } catch (e) { coreOk = false; console.log('  core 语法错误: ' + e.message); }
check('generateI18nCoreJs 输出为合法 JS', coreOk);
check('core 含注入代码常量', core.includes('RENDERER_INJECTION_CODE'));
const dictJsonSize = JSON.stringify(eng.loadDictionary(), null, 4).length;
console.log('  (字典 JSON 约 ' + (dictJsonSize / 1024).toFixed(1) + ' KB，注入 JS ' + (js.length / 1024).toFixed(1) + ' KB)');

// ---------- 2. 渲染层行为（jsdom 真实 DOM） ----------
console.log('\n[2] 渲染层行为（jsdom）');
const tick = (ms = 40) => new Promise(r => setTimeout(r, ms));
// 必须等 DOMContentLoaded 之后再 eval：jsdom 构造完成时 readyState 仍是 'loading'，
// 引擎在 loading 状态只注册监听不执行初始扫描，会导致同步断言全部落空
async function runEngine(html, engineJs) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true });
  const doc = dom.window.document;
  if (doc.readyState === 'loading') {
    await new Promise(r => doc.addEventListener('DOMContentLoaded', () => setTimeout(r, 0), { once: true }));
  }
  dom.window.eval(engineJs || js);
  return dom;
}

// 2.1 基础翻译 + 三级边界（禁区/流式区/交互控件）
{
  const dom = await runEngine('<main><div id="plain">Open</div><div id="plainLink">Link</div><div id="plainLinks">Links</div><div id="plainPasskeys">Passkeys</div><div id="plainHigh">High</div><div id="plainSortProjects">Sort Projects</div><button id="btn">Save</button><div class="artifact-preview"><div class="artifact-code"><div class="monaco-editor" data-mode-id="javascript"><div class="lines-content"><div class="view-line"><span id="artCode">replace</span></div></div><div class="glyph-margin"><button id="artBtn" title="Add inline comment">+</button></div></div></div></div><div class="monaco-editor" data-mode-id="javascript"><div class="lines-content"><div class="view-line"><span id="tokenReplace">replace</span><span id="tokenOpen">open</span></div></div><div class="view-lines"><span id="code">Open</span><button id="editorBtn">Open</button></div><div class="glyph-margin"><button id="glyphBtn" title="Add inline comment">+</button><div id="glyphTip">Add inline comment</div></div></div><div class="prose"><span id="prose">Settings</span><button id="proseBtn">Save</button></div><div translate="no"><span id="tno">Open</span></div><svg><text id="svgtext">Open</text></svg><style id="instyle">.active { color: red }</style><p id="longp">Analyzing the spatial relationships observed in the original label compared to the current output</p><div class="editor-pane"><div id="err1">View could not be opened</div><div id="err2">Artifact not found</div></div><div class="step-item"><div id="tip">Open Diff</div></div></main>');
  // $ 接收 CSS 选择器（'#id'），用 querySelector；此前误用 getElementById(id) 却传 '#id'，导致所有元素查不到
  const $ = sel => dom.window.document.querySelector(sel);
  check('普通文本 Open → 打开', $('#plain').textContent === '打开', JSON.stringify($('#plain').textContent));
  check('普通文本 Link → 链接', $('#plainLink').textContent === '链接', JSON.stringify($('#plainLink').textContent));
  check('普通文本 Links → 链接', $('#plainLinks').textContent === '链接', JSON.stringify($('#plainLinks').textContent));
  check('普通文本 Passkeys → 通行密钥', $('#plainPasskeys').textContent === '通行密钥', JSON.stringify($('#plainPasskeys').textContent));
  check('模型推理档位 High 保持英文原样', $('#plainHigh').textContent === 'High', JSON.stringify($('#plainHigh').textContent));
  check('项目排序 Sort Projects → 项目排序', $('#plainSortProjects').textContent === '项目排序', JSON.stringify($('#plainSortProjects').textContent));
  check('button 控件 Save → 保存', $('#btn').textContent === '保存', JSON.stringify($('#btn').textContent));
  check('交付件内部代码 replace 坚决熔断不篡改', $('#artCode').textContent === 'replace', JSON.stringify($('#artCode').textContent));
  check('交付件边距槽加号 title Add inline comment → 添加行内评论', $('#artBtn').getAttribute('title') === '添加行内评论', JSON.stringify($('#artBtn').getAttribute('title')));
  check('代码行 token replace 绝不被篡改为替换', $('#tokenReplace').textContent === 'replace', JSON.stringify($('#tokenReplace').textContent));
  check('代码行 token open 绝不被篡改为打开', $('#tokenOpen').textContent === 'open', JSON.stringify($('#tokenOpen').textContent));
  check('view-lines 代码禁区不翻译', $('#code').textContent === 'Open', JSON.stringify($('#code').textContent));
  check('view-lines 内部 button 绝不开口子', $('#editorBtn').textContent === 'Open', JSON.stringify($('#editorBtn').textContent));
  check('data-mode-id 外壳下边距槽加号 title Add inline comment → 添加行内评论', $('#glyphBtn').getAttribute('title') === '添加行内评论', JSON.stringify($('#glyphBtn').getAttribute('title')));
  check('边距槽加号气泡 Add inline comment → 添加行内评论', $('#glyphTip').textContent === '添加行内评论', JSON.stringify($('#glyphTip').textContent));
  check('AI prose 流式区不翻译', $('#prose').textContent === 'Settings', JSON.stringify($('#prose').textContent));
  check('AI prose 内部 HTML button 绝不开口子', $('#proseBtn').textContent === 'Save', JSON.stringify($('#proseBtn').textContent));
  check('[translate=no] 容器不翻译', $('#tno').textContent === 'Open', JSON.stringify($('#tno').textContent));
  check('SVG <text> 不翻译（标签口齐）', $('#svgtext').textContent === 'Open', JSON.stringify($('#svgtext').textContent));
  check('body 内联 <style> 内容不被篡改', $('#instyle').textContent.includes('.active { color: red }'), JSON.stringify($('#instyle').textContent));
  check('字典未命中的长句保持原样', $('#longp').textContent.includes('Analyzing the spatial'), JSON.stringify($('#longp').textContent));
  check('空状态 View could not be opened → 无法打开视图', $('#err1').textContent === '无法打开视图', JSON.stringify($('#err1').textContent));
  check('空状态 Artifact not found → 未找到交付件', $('#err2').textContent === '未找到交付件', JSON.stringify($('#err2').textContent));
  check('常规UI气泡 Open Diff → 打开差异对比', $('#tip').textContent === '打开差异对比', JSON.stringify($('#tip').textContent));
  // 测试严格自外向内下原生 setter 0 毫秒透明拦截（已挂载态立即翻译；游离态不抢跑，入黑区 0 泄漏）
  const dynamicBtn = dom.window.document.createElement('button');
  dom.window.document.body.appendChild(dynamicBtn);
  dynamicBtn.title = 'Add inline comment';
  check('原生 HTMLElement.prototype.title 动态赋值瞬间拦截', dynamicBtn.title === '添加行内评论', JSON.stringify(dynamicBtn.title));
  const dynamicInput = dom.window.document.createElement('input');
  dom.window.document.body.appendChild(dynamicInput);
  dynamicInput.setAttribute('placeholder', 'Add inline comment');
  check('原生 setAttribute 动态赋值瞬间拦截', dynamicInput.getAttribute('placeholder') === '添加行内评论', JSON.stringify(dynamicInput.getAttribute('placeholder')));
  const detachedBtn = dom.window.document.createElement('button');
  detachedBtn.setAttribute('title', 'Open');
  check('游离态 setAttribute 不抢跑翻译（防止先翻后插进禁区）', detachedBtn.getAttribute('title') === 'Open', JSON.stringify(detachedBtn.getAttribute('title')));
  dom.window.document.querySelector('.prose').appendChild(detachedBtn);
  await tick();
  check('游离态随后挂载进禁区(.prose)保持原样 0 泄漏', detachedBtn.getAttribute('title') === 'Open', JSON.stringify(detachedBtn.getAttribute('title')));
  dom.window.close();
}

// 2.2 动态句式与唯一机制边界（动词步骤摘要的引擎整句支路已移除，字典+分片计数是唯一机制）
{
  const cases = [
    // 实机步骤汇总单节点整句翻译
    ['Explored 2 files', '已探索 2 个文件'],
    ['Explored 1 file', '已探索 1 个文件'],
    ['Analyzed 3 files', 'Analyzed 3 files'],
    ['Edited 1 file', 'Edited 1 file'],
    ['Created 2 folders', 'Created 2 folders'],
    ['Deleted 1 file', 'Deleted 1 file'],
    ['Searching knowledge', 'Searching knowledge'],
    // 引擎独占的动态支路（字典无法以精确键覆盖的模板形态）
    ['All scheduled tasks run as gemini-3-pro.', '所有计划任务均以 gemini-3-pro 模型运行。'],
    ['A scheduled task with ID t1 already exists.', 'ID 为 t1 的任务已存在。'],
    ['+ Skill', '+ 技能'],
    ['Skill (S)', '技能 (S)'],
    ['Timed 3 seconds', '计时 3 秒'],
    ['Status: Fired', '状态：已触发'],
    ['The command exited with code 0. Output: True', '命令已退出，退出码 0。输出：True'],
    ['Verify app.asar extraction finished', '验证 app.asar extraction 已完成'],
    ['Stage and commit all changes', '暂存并提交所有更改'],
    ['Push', '推送'],
    ['No remote configured', '未配置远程仓库'],
    ['Include unstaged changes', '包含未暂存的更改'],
    ['Describe your changes, or leave empty to auto-generate', '描述您的更改，或留空以自动生成'],
    ['Commit 8 file changes to master', '提交 8 个文件更改至 master'],
    ['1,000 files, 2 folders', '1,000 个文件、2 个文件夹'],
    // 共享助手回归：时间段换算（translateTimeSpan）
    ['Refreshes in 2 hours 30 minutes', '2 小时 30 分钟后刷新'],
    ['Refreshes in 1 day, 2 hours', '1 天 2 小时后刷新'],
    ['You have used some of your weekly limit, it will fully refresh in 3 hours.', '您已使用了部分每周限制，将在 3 小时后完全刷新。'],
    // 共享助手回归：动词 + 计数列表（verbCountPhrase，含 Working 运行态）
    ['Ran 3 files Working...', '正在执行 3 个文件 正在处理...'],
    ['Checked 2 tasks', '已检查 2 个任务'],
    ['Killed 2 tasks Working...', '正在终止 2 个任务...'],
    // 共享助手回归：相对时间单位（agoUnitCn，紧凑与完整两形态）
    ['5mo', '5个月前'],
    ['2 weeks ago', '2 周前'],
    ['1 minute ago', '1 分钟前'],
    // 2.27.0 新增 WebAuthn 与 WSL 动态句式
    ['Scan this QR code with the camera on the device that has your passkey for google.com', '使用拥有 google.com 通行密钥的设备相机扫描此二维码'],
    ['Sign in to google.com', '登录到 google.com'],
    ['Installing into Ubuntu…', '正在安装到 Ubuntu…'],
    ['This location cannot be opened in WSL: C:\\Users\\geniu', '无法在 WSL 中打开此位置：C:\\Users\\geniu'],
    ['Agent permissions preset selector, current: Turbo', '智能体权限预设选择器，当前：极速模式 (Turbo)'],
    ['Reading dump_missing.js', '正在读取 dump_missing.js'],
    ['Read package.json', '已读取 package.json'],
  ];
  const html = cases.map((c, i) => '<div id="dyn' + i + '">' + c[0].replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</div>').join('');
  const dom = await runEngine(html);
  cases.forEach((c, i) => {
    const got = dom.window.document.getElementById('dyn' + i).textContent;
    check('动态句式 "' + c[0] + '" → "' + c[1] + '"', got === c[1], '实际: ' + JSON.stringify(got));
  });
  // 唯一机制回归（官方实际渲染形态）：动作词节点走字典、计数节点走分片计数
  const dom2 = await runEngine('<span id="v1">Explored </span><span id="v2">12 files</span>');
  check('拆分节点:动作词走字典', dom2.window.document.getElementById('v1').textContent === '已探索 ', JSON.stringify(dom2.window.document.getElementById('v1').textContent));
  check('拆分节点:计数走分片', dom2.window.document.getElementById('v2').textContent === '12 个文件', JSON.stringify(dom2.window.document.getElementById('v2').textContent));
  const domTh = await runEngine('<span id="th1">Thinking for </span><span id="th2">12</span><span id="th3">s</span>');
  check('拆分节点:Thinking for 走字典', domTh.window.document.getElementById('th1').textContent === '已深度思考 ', JSON.stringify(domTh.window.document.getElementById('th1').textContent));
  // 白名单 \b：仅保证步骤摘要不被误判为代码（整句支路已删，文本原样保留并进入漏译采集）
  const dom3 = await runEngine('<div id="wl">Explored foo.bar()</div>');
  const wl = dom3.window.document.getElementById('wl').textContent;
  check('白名单 \\b：含括号摘要不误判为代码（原样保留）', wl === 'Explored foo.bar()', '实际: ' + JSON.stringify(wl));
  dom.window.close(); dom2.window.close(); dom3.window.close();
}

// 2.3 属性翻译（常规 UI 深层控件属性全覆盖；input placeholder/title 全面汉化；代码禁区深层属性 100% 坚决熔断）
{
  const dom = await runEngine('<div id="attrroot"></div>');
  const doc = dom.window.document;
  const wrap = doc.createElement('div');
  wrap.setAttribute('title', 'Open');
  wrap.innerHTML = '<input id="ip" placeholder="Settings" title="Settings"><button id="btnSettings" title="Settings">S</button><button id="bd" aria-label="Delete">X</button><div class="glyph-margin"><div id="gm" title="Add inline comment">+</div></div><div class="lines-content"><div id="codeAttr" title="Add inline comment">code</div></div>';
  doc.getElementById('attrroot').appendChild(wrap);
  await tick();
  check('子树根 title 翻译', wrap.getAttribute('title') === '打开', JSON.stringify(wrap.getAttribute('title')));
  check('输入框 input 的 placeholder 属性被正确汉化', doc.getElementById('ip').getAttribute('placeholder') === '设置', JSON.stringify(doc.getElementById('ip').getAttribute('placeholder')));
  check('输入框 input 的 title 属性被正确汉化', doc.getElementById('ip').getAttribute('title') === '设置', JSON.stringify(doc.getElementById('ip').getAttribute('title')));
  check('深层常规 UI title 翻译', doc.getElementById('btnSettings').getAttribute('title') === '设置', JSON.stringify(doc.getElementById('btnSettings').getAttribute('title')));
  check('深层常规 UI aria-label 翻译', doc.getElementById('bd').getAttribute('aria-label') === '删除', JSON.stringify(doc.getElementById('bd').getAttribute('aria-label')));
  check('边距槽加号 title Add inline comment 翻译', doc.getElementById('gm').getAttribute('title') === '添加行内评论', JSON.stringify(doc.getElementById('gm').getAttribute('title')));
  check('代码禁区 lines-content 内部属性绝不开口子', doc.getElementById('codeAttr').getAttribute('title') === 'Add inline comment', JSON.stringify(doc.getElementById('codeAttr').getAttribute('title')));
  dom.window.close();
}

// 2.4 Shadow DOM：一律不穿透不翻译（宿主自身属性照常翻译）
{
  const dom = await runEngine('<div id="sh-root"></div>');
  const doc = dom.window.document;
  // 常规宿主：shadow 内容保持原样
  const outer = doc.createElement('div');
  const host = doc.createElement('ag-widget');
  host.attachShadow({ mode: 'open' });
  const s = doc.createElement('span');
  s.textContent = 'Settings';
  host.shadowRoot.appendChild(s);
  outer.appendChild(host);
  doc.getElementById('sh-root').appendChild(outer);
  await tick();
  check('常规宿主 shadow 内容不翻译', s.textContent === 'Settings', JSON.stringify(s.textContent));

  // 终端与代码宿主 shadow：同样不翻译
  const xtermHost = doc.createElement('div');
  xtermHost.className = 'xterm-screen';
  xtermHost.attachShadow({ mode: 'open' });
  const xs = doc.createElement('span');
  xs.textContent = 'Settings';
  xtermHost.shadowRoot.appendChild(xs);
  outer.appendChild(xtermHost);
  await tick();
  check('终端代码宿主 shadow 内容不翻译', xs.textContent === 'Settings', JSON.stringify(xs.textContent));

  // 宿主直插（本身是子树根）：shadow 内容同样不翻译，宿主自身属性照常翻译
  const host2 = doc.createElement('ag-widget2');
  host2.title = 'Open';
  host2.attachShadow({ mode: 'open' });
  const s2 = doc.createElement('span');
  s2.textContent = 'Open';
  host2.shadowRoot.appendChild(s2);
  doc.getElementById('sh-root').appendChild(host2);
  await tick();
  check('宿主直插时 shadowRoot 内容不翻译', s2.textContent === 'Open', JSON.stringify(s2.textContent));
  check('宿主直插时宿主自身属性照常翻译', host2.getAttribute('title') === '打开', JSON.stringify(host2.getAttribute('title')));
  dom.window.close();
}

// 2.5 批量插入走分片队列（250 节点超过 200 上限通过即时兜底全量翻译，绝不漏译）
{
  const dom = await runEngine('<div id="sw"></div>');
  const cont = dom.window.document.getElementById('sw');
  for (let i = 0; i < 250; i++) {
    const d = dom.window.document.createElement('div');
    d.textContent = 'Open';
    cont.appendChild(d);
  }
  await tick(100);
  const texts = Array.from(cont.children).map(c => c.textContent);
  check('突发批量插入 250 节点（超过 200 队列上限）通过兜底机制全量翻译', texts.every(t => t === '打开'), '未翻译 ' + texts.filter(t => t !== '打开').length + ' 个');
  dom.window.close();
}

// 2.6 跨 world 互斥：二次求值直接退出，不产生第二套 observer（由存活的第一个引擎继续翻译）
{
  const dom = await runEngine('<div id="m1">Open</div>');
  dom.window.eval(js);
  check('二次求值后防重标志仍为 1', dom.window.document.documentElement.dataset.agHanhua === '1');
  const n = dom.window.document.createElement('div');
  n.textContent = 'Save';
  dom.window.document.body.appendChild(n);
  await tick();
  check('二次求值不产生双引擎，首个引擎继续翻译新节点', n.textContent === '保存', JSON.stringify(n.textContent));
  dom.window.close();
}

// 2.7 深层嵌套禁区：40 层普通 div 在 view-lines 容器内仍坚决熔断
{
  let html = '<div class="monaco-editor"><div class="view-lines">';
  for (let i = 0; i < 40; i++) html += '<div>';
  html += '<span id="deep">Save</span>';
  for (let i = 0; i < 40; i++) html += '</div>';
  html += '</div></div>';
  const dom = await runEngine(html);
  check('40 层深嵌套禁区不误译', dom.window.document.getElementById('deep').textContent === 'Save', JSON.stringify(dom.window.document.getElementById('deep').textContent));
  dom.window.close();
}

// 2.8 删除确认句式（精确区分 project group / workspace / project / 普通 target）
{
  const cases = [
    ['Are you sure you want to delete this project group backend?', '您确定要删除此项目分组 backend 吗？'],
    ['Are you sure you want to delete the project my-app?', '您确定要删除该项目 my-app 吗？'],
    ['Are you sure you want to delete this workspace core?', '您确定要删除此工作区 core 吗？'],
    ['Are you sure you want to delete this rule?', '您确定要删除此 rule 吗？'],
    ['Are you sure you want to delete config.json?', '您确定要删除 config.json 吗？'],
    // 裸类型句式回归：结尾 "?" 不得被吞进名称捕获
    ['Are you sure you want to delete this project?', '您确定要删除此项目吗？'],
    ['Are you sure you want to delete the project?', '您确定要删除该项目吗？'],
    ['Are you sure you want to delete project?', '您确定要删除项目吗？'],
    ['Are you sure you want to delete this workspace?', '确定要删除此工作区吗？']
  ];
  const html = cases.map((c, i) => '<div id="del' + i + '">' + c[0] + '</div>').join('');
  const dom = await runEngine(html);
  cases.forEach((c, i) => {
    const got = dom.window.document.getElementById('del' + i).textContent;
    check('删除确认句式 "' + c[0] + '"', got === c[1], '实际: ' + JSON.stringify(got));
  });
  dom.window.close();
}

// 2.9 AI 长句/段落安全门禁（宽泛正则不得误篡改英文长句段落）
{
  const longProseCases = [
    'Updated the configuration file according to the user instructions and restarted the server.',
    'Ran the deployment script across multiple environments to verify the build output.',
    'Checked all unit tests and integration tests before submitting the pull request for review.',
    'Killed all background processes that were holding onto the database lock unexpectedly.',
    'Run the provided test suite using npm test to confirm that all 100 cases pass without error.',
    // 门禁完整性补充：其余宽泛句式同样不得改写长句
    'Searched the workspace for all references to the deprecated API before making changes.',
    'A comprehensive analysis of the request across all files finished',
    'Checked task 42: verify all tests pass before merging the feature branch.',
    'Status: all systems operational across the entire deployment fleet',
    'Learn more about whether the agent should run tools in your project workspace'
  ];
  const html = longProseCases.map((c, i) => '<p id="lp' + i + '">' + c + '</p>').join('');
  const dom = await runEngine(html);
  longProseCases.forEach((c, i) => {
    const got = dom.window.document.getElementById('lp' + i).textContent;
    check('AI 长句安全门禁防误篡改 #' + i, got === c, '实际: ' + JSON.stringify(got));
  });
  dom.window.close();
}

// 2.10 document.title 拦截与分段翻译
{
  const dom = await runEngine('<html><head><title>Antigravity</title></head><body></body></html>');
  const doc = dom.window.document;
  doc.title = 'New chat — Antigravity';
  check('document.title 复合标题拆分翻译 (New chat — Antigravity)', doc.title === '新会话 — Antigravity', JSON.stringify(doc.title));
  doc.title = 'Settings - Antigravity';
  check('document.title 复合标题拆分翻译 (Settings - Antigravity)', doc.title === '设置 - Antigravity', JSON.stringify(doc.title));
  // 观察器路径：框架绕过 setter 直接改 <title> 文本（主 world 场景），TITLE 节点分支必须兜住
  doc.querySelector('title').textContent = 'Settings - Antigravity';
  await tick();
  check('document.title（<title> 文本变更经 observer 翻译）', doc.title === '设置 - Antigravity', JSON.stringify(doc.title));
  dom.window.close();
}

// 2.11 用户内容整树隔离（使用字典真词验证真正阻断，禁止用未收录词假通过）
{
  const dom = await runEngine('<div id="u"><div data-message-author="user"><p id="ua">Settings</p><button id="ub">Retry</button></div><div data-turn-role="user"><p id="ut">Save</p></div><div data-testid="conversation-row-sidebar"><div class="grow min-w-0"><span id="ci" class="truncate">Settings</span></div><span id="ct">2 hours ago</span></div><div id="ok">Save</div></div>');
  const doc = dom.window.document;
  check('用户消息正文不翻译（字典真词 Settings 保持原样）', doc.getElementById('ua').textContent === 'Settings', JSON.stringify(doc.getElementById('ua').textContent));
  check('用户消息容器内操作按钮正常翻译', doc.getElementById('ub').textContent === '重试', JSON.stringify(doc.getElementById('ub').textContent));
  check('data-turn-role=user 内容不翻译（字典真词 Save 保持原样）', doc.getElementById('ut').textContent === 'Save', JSON.stringify(doc.getElementById('ut').textContent));
  check('会话行用户标题不翻译（字典真词 Settings 保持原样）', doc.getElementById('ci').textContent === 'Settings', JSON.stringify(doc.getElementById('ci').textContent));
  check('禁区外常规 UI 不受影响', doc.getElementById('ok').textContent === '保存', JSON.stringify(doc.getElementById('ok').textContent));
  dom.window.close();
}

// 2.12 空格保真：首尾多空格不塌缩
{
  const dom = await runEngine('<div id="ws">  Open   </div>');
  check('多空格缩进保真', dom.window.document.getElementById('ws').textContent === '  打开   ', JSON.stringify(dom.window.document.getElementById('ws').textContent));
  dom.window.close();
}

// 2.13 真实 DOM 实证回归：conversation-row-sidebar 行内 truncate 标题隔离（只挡标题，行内时间仍翻译）
{
  const dom = await runEngine('<div data-testid="conversation-list-sidebar"><div data-testid="conversation-row-sidebar"><div><span id="ct" class="truncate">My English Title</span></div><span id="ctime">3 hours ago</span></div></div><div id="ok">Save</div>');
  const d = dom.window.document;
  check('conversation-row-sidebar 内 truncate 标题不翻译', d.getElementById('ct').textContent === 'My English Title', JSON.stringify(d.getElementById('ct').textContent));
  check('行内时间元数据仍翻译', d.getElementById('ctime').textContent === '3 小时前', JSON.stringify(d.getElementById('ctime').textContent));
  check('常规 UI 不受影响', d.getElementById('ok').textContent === '保存', JSON.stringify(d.getElementById('ok').textContent));
  dom.window.close();
}

// 2.13b 实机结构回归（CDP 取证）：分区头 H2/section-header 必翻，标题行 lifted-trigger/headerbtn 必挡
{
  const dom = await runEngine('<div data-testid="conversation-list-sidebar">'
    + '<div data-testid="section-header"><div class="group/section-header"><h2><button><span id="hdr1">Projects</span></button></h2></div></div>'
    + '<div data-testid="section-header"><div class=\"group/section-header\"><h2><button><span id="hdr2">Conversations</span></button></h2></div></div>'
    + '<div data-testid="lifted-context-menu-trigger"><button class="group/headerbtn"><div><div><div><span id="ttl" class="truncate">Save</span></div></div></div></button></div>'
    + '</div>');
  const d = dom.window.document;
  check('分区头 Projects 正常翻译', d.getElementById('hdr1').textContent === '项目列表', JSON.stringify(d.getElementById('hdr1').textContent));
  check('分区头 Conversations 正常翻译', d.getElementById('hdr2').textContent === '会话列表', JSON.stringify(d.getElementById('hdr2').textContent));
  check('标题行 truncate 在 lifted-trigger 内仍被隔离', d.getElementById('ttl').textContent === 'Save', JSON.stringify(d.getElementById('ttl').textContent));
  dom.window.close();
}

// 2.14 identity 键（译值=原文）不进漏译采集池
{
  const dom = await runEngine('<div id="id1">Gemini 3.7 Flash</div><div id="id2">Open</div>');
  const d = dom.window.document;
  check('identity 键保持原样', d.getElementById('id1').textContent === 'Gemini 3.7 Flash', JSON.stringify(d.getElementById('id1').textContent));
  await tick();
  const dump = typeof d.defaultView.__AG_DUMP_MISSING__ === 'function' ? d.defaultView.__AG_DUMP_MISSING__() : [];
  check('identity 键不进漏译池', !dump.includes('Gemini 3.7 Flash'), JSON.stringify(dump.slice(0, 5)));
  dom.window.close();
}

// 2.15 属性漏译采集：未命中的英文属性进入漏译池，可翻译属性不视为漏译
{
  const dom = await runEngine('<div id="am"><button id="b1" title="Translate Me Please">X</button><button id="b2" aria-label="Open">Y</button></div>');
  const d = dom.window.document;
  check('可翻译 aria-label 正常汉化', d.getElementById('b2').getAttribute('aria-label') === '打开', JSON.stringify(d.getElementById('b2').getAttribute('aria-label')));
  await tick();
  const dump = typeof d.defaultView.__AG_DUMP_MISSING__ === 'function' ? d.defaultView.__AG_DUMP_MISSING__() : [];
  check('未命中英文 title 属性进漏译池', dump.includes('Translate Me Please'), JSON.stringify(dump.slice(0, 8)));
  check('已命中字典的属性不进漏译池', !dump.includes('Open'), JSON.stringify(dump.slice(0, 8)));
  dom.window.close();
}

// 2.16 禁区零开口：禁区容器内输入框的属性坚决不翻译（静态/动态/属性赋值/新增节点全路径），宿主 UI 输入框不受影响
{
  const html = '<div id="zr">'
    + '<div class="prose"><input id="zin1" placeholder="Settings" title="Delete" aria-label="Add inline comment"></div>'
    + '<div translate="no"><input id="zin2" placeholder="Open"></div>'
    + '<input id="zok" placeholder="Settings">'
    + '</div>';
  const dom = await runEngine(html);
  const d = dom.window.document;
  // 静态扫描：禁区容器内的输入框属性保持英文
  check('禁区(.prose)内输入框 placeholder 不翻译', d.getElementById('zin1').getAttribute('placeholder') === 'Settings', JSON.stringify(d.getElementById('zin1').getAttribute('placeholder')));
  check('禁区(.prose)内输入框 title 不翻译', d.getElementById('zin1').getAttribute('title') === 'Delete', JSON.stringify(d.getElementById('zin1').getAttribute('title')));
  check('禁区(.prose)内输入框 aria-label 不翻译', d.getElementById('zin1').getAttribute('aria-label') === 'Add inline comment', JSON.stringify(d.getElementById('zin1').getAttribute('aria-label')));
  check('translate=no 内输入框 placeholder 不翻译', d.getElementById('zin2').getAttribute('placeholder') === 'Open', JSON.stringify(d.getElementById('zin2').getAttribute('placeholder')));
  check('宿主 UI 输入框 placeholder 照常翻译', d.getElementById('zok').getAttribute('placeholder') === '设置', JSON.stringify(d.getElementById('zok').getAttribute('placeholder')));
  // 动态 setAttribute：禁区内的开口必须封死
  d.getElementById('zin1').setAttribute('placeholder', 'Delete');
  d.getElementById('zin2').setAttribute('placeholder', 'Delete');
  d.getElementById('zok').setAttribute('placeholder', 'Delete');
  check('禁区内输入框动态 placeholder 坚决不翻译', d.getElementById('zin1').getAttribute('placeholder') === 'Delete', JSON.stringify(d.getElementById('zin1').getAttribute('placeholder')));
  check('translate=no 内输入框动态 placeholder 坚决不翻译', d.getElementById('zin2').getAttribute('placeholder') === 'Delete', JSON.stringify(d.getElementById('zin2').getAttribute('placeholder')));
  check('宿主输入框动态 placeholder 照常翻译', d.getElementById('zok').getAttribute('placeholder') === '删除', JSON.stringify(d.getElementById('zok').getAttribute('placeholder')));
  // 属性赋值器（title）路径：禁区内同样不翻译
  d.getElementById('zin1').title = 'Open';
  check('禁区内输入框 title 属性赋值不翻译', d.getElementById('zin1').getAttribute('title') === 'Open', JSON.stringify(d.getElementById('zin1').getAttribute('title')));
  // addedNodes 路径：禁区容器内新增输入框不翻译
  const lateInput = d.createElement('input');
  d.querySelector('.prose').appendChild(lateInput);
  lateInput.setAttribute('placeholder', 'Open');
  await tick();
  check('禁区内新增输入框（addedNodes + setAttribute）不翻译', lateInput.getAttribute('placeholder') === 'Open', JSON.stringify(lateInput.getAttribute('placeholder')));
  dom.window.close();
}

// 2.17 动态句式规则全量回归：逐条覆盖 translateDynamicText 的全部规则族
// （为后续首词分派重构提供 A/B 等价性护栏：重构前后本节输出必须逐字符一致）
console.log('\n[2.17] 动态句式规则全量覆盖');
{
  const cases = [
    // 词锚定规则
    ['Refreshes in 45 minutes', '45 分钟后刷新'],
    ['Learn more about inherit global', '了解更多关于 继承全局设置'],
    ['Learn more about zzqx', '了解更多关于 zzqx'],
    ['Timed 250ms', '计时 250 毫秒'],
    ['Timed 5 mins', '计时 5 分钟'],
    ['Status: Running', '状态：运行中'],
    ['Status: Failed', '状态：失败'],
    ['The command exited with code 1. Output: Error', '命令已退出，退出码 1。输出：Error'],
    ['The command exited with code 127', '命令已退出，退出码 127'],
    ['zzqx finished', 'zzqx 已完成'],
    ['5 file changes to main', '提交 5 个文件更改至 main'],
    ['file changes to main', '个文件更改至 main'],
    ['Inherits your zzqx settings', '继承您的zzqx设置'],
    ['Inherits your general settings', '继承您的通用设置'],
    ['40% of the customization budget is available', '40% 的定制预算可用。'],
    ['Send feedback as zzqx', '以 zzqx 身份发送反馈'],
    ['Your Plan: zzqx', '您的计划：zzqx'],
    ["Yes, and always allow 'npm install' in this project", "是，且在此项目中始终允许运行 'npm install'"],
    ["Yes, and always allow 'npm install'", "是，且始终允许运行 'npm install'"],
    ['7 tools enabled', '7 个工具已启用'],
    ['Show 5 more...', '显示另外 5 个...'],
    ['Show all 3 breakdowns', '显示全部 3 个细目'],
    ['Hide 2 breakdowns', '隐藏 2 个细目'],
    ['Rules: 1,200 tokens', '规则：1,200 tokens'],
    ['Skills: 800 tokens', '技能：800 tokens'],
    ['Subagents: 67 tokens', '子智能体：67 tokens'],
    ['94% left', '94% 剩余'],
    ['100% left', '100% 剩余'],
    ['5h limit', '5 小时配额限制'],
    ['24h limit', '24 小时配额限制'],
    ['Model unavailable, retrying in 2s (attempt 1/9)', '模型不可用，将在 2 秒后重试 (第 1/9 次尝试)'],
    ['Media (Yesterday 9:45 PM)', '媒体 (昨天 9:45 PM)'],
    ['Select model, current: zzqx', '选择模型，当前：zzqx'],
    ['Refresh MCP servers', '刷新 MCP 服务器'],
    ['Refresh quota and credits data', '刷新配额与额度数据'],
    ['Skills providing tailored instructions for happy path dart and flutter development workflows.', '提供为 Dart 和 Flutter 的顺畅 (Happy Path) 开发流程量身定制的技能指令。'],
    ['Worked for 5s', '已工作 5 秒'],
    ['Working for 3m', '已工作 3 分钟'],
    ['Thinking (12s)', '思考中 (12 秒)…'],
    ['Waiting for tools...', '等待 工具 中...'],
    ['Thinking for 12s', '已思考 12 秒'],
    ['Running for 5m', '已运行 5 分钟'],
    ['Executing for 2h', '已执行 2 小时'],
    ['Compacting', '正在压缩上下文'],
    ['Compacting...', '正在压缩上下文...'],
    ['Compacted', '已压缩上下文'],
    ['Compacting (5s)', '压缩上下文中 (5 秒)'],
    ['Compacted (12s)', '已压缩上下文 (12 秒)'],
    ['Compacting for 5s', '已压缩上下文 5 秒'],
    ['Compacted for 12s', '上下文已压缩 12 秒'],
    ['Thought for 12s', '思考了 12 秒'],
    ['Ran 3 commands', '已运行 3 条命令'],
    ['Running 3 commands', '正在运行 3 条命令'],
    ['Ran 3 files', '已执行 3 个文件'],
    ['Searched 10 results', '已搜索 10 个结果'],
    ['Searched 5 files, 2 folders', '已搜索 5 个文件、2 个文件夹'],
    ['Searching web for Gemini computer use', '正在搜索网页：Gemini computer use'],
    ['No more older messages, showing 10 of 20', '已无更早消息，显示第 10 条，共 20 条'],
    ['Select project, current: antigravity_cn_test', '选择项目，当前：antigravity_cn_test'],
    ['Starting task deploy', '正在启动任务 deploy'],
    ['Sent input to task run-tests', '已向任务发送输入 run-tests'],
    ['Checked task build-site', '已检查任务 build-site'],
    ['Checking 3 files', '正在检查 3 个文件'],
    ['Killed 2 tasks', '已终止 2 个任务'],
    ['Killing 3 tasks', '正在终止 3 个任务'],
    ['Run command finished', '运行命令 已完成'],
    ['Run task finished', 'Run task 已完成'],
    ['Run 2 searches', '运行 2 次搜索'],
    ['Load older messages, showing 10 of 50', '加载更早的消息，当前显示 10 / 50'],
    ['3 files changed +10 -2', '3 个文件已改动 +10 -2'],
    ['3 files changed', '3 个文件已改动'],
    ['3 subagents running', '3 个子智能体正在运行'],
    ['2 tasks running', '2 个任务正在运行'],
    ['3 subagents/tasks running', '3 个子智能体/任务正在运行'],
    ['+5 more lines', '+5 行'],
    ['Showing 20 lines', '显示 20 行'],
    ['Permanently delete my-group, including 3 active conversations.', '永久删除 my-group，包含 3 个活跃会话。'],
    ['including 3 active conversations.', '包含 3 个活跃会话。'],
    ['All changes since v1.2.3', '自 v1.2.3 以来的所有更改'],
    ['See all (12)', '查看全部 (12)'],
    ['Available AI Credits: 100', '可用 AI 额度: 100'],
    ['Version 9.9.9', '版本 9.9.9'],
    ['2h', '2小时前'],
    ['This will permanently delete 3 active conversations within it.', '此操作将永久删除其中的 3 个活跃会话。'],
    ['Get data: context deadline exceeded', 'Get data: 请求超时 (context deadline exceeded)'],
    ['Fetch api: i/o timeout', 'Fetch api: I/O 超时 (i/o timeout)'],
    ['Updated zzqx', '更新于 zzqx'],
    ['Plugin: my-plugin', '插件：my-plugin'],
    ['Toggle sidebar', '切换侧边栏'],
    ['Enter scheduled task name...', '输入计划任务名称...'],
    ['Enter automation name...', '输入自动化名称...'],
    ['Enter a prompt for the agent to run...', '输入供智能体执行的提示词...'],
    ['Trigger', '触发条件'],
    ['Time Zone', '时区'],
    ['Built-in Browser', '内置浏览器'],
    ['External Browser', '外部浏览器'],
    ['Open Links In', '打开链接于'],
    ['Browser Subagent', '浏览器子智能体'],
    ['Choose where links open by default when clicked.', '选择点击链接时默认打开的位置。'],
    ['Configure link opening and built-in browser preferences.', '配置链接打开方式与内置浏览器偏好设置。'],
    ['Search shortcuts', '搜索快捷键'],
    ['Search shortcuts...', '搜索快捷键...'],
    ['Cancel Sending Message', '取消发送消息'],
    ['Conversation turns', '会话轮次'],
    ['Move Conversation Down', '下移会话'],
    ['Move Conversation Up', '上移会话'],
    ['Marketplace notice', '应用市场通知'],
    ['Sign in required', '需要登录'],
    ['Starting terminal…', '正在启动终端…'],
    ['This Computer', '本机'],
    ['Background Commands', '后台命令'],
    ['Local Checkout', '本地检出'],
    ['Download image', '下载图片'],
    ['Shortcut Ctrl+B for Toggle Sidebar', '切换侧边栏 (快捷键 Ctrl+B)'],
    ['Shortcut Alt+Shift+↑ for Move Conversation Up', '上移会话 (快捷键 Alt+Shift+↑)'],
    ['Turn 10 of 21', '第 10 / 21 轮'],
    ['Go to turn 8 of 21', '跳转到第 8 / 21 轮'],
    ['Still thinking, 16 seconds', '正在深入思考，已用时 16 秒'],
    ['Editing README.md', '正在编辑 README.md'],
    ['Analyzing sidebar.dart', '正在分析 sidebar.dart'],
    ['Open image.png', '打开 image.png'],
    ['Remove image.png', '移除 image.png'],
    ['Connection is secure. View site information', '连接安全。查看网站信息'],
    ['View site information', '查看网站信息'],
    ['Full View', '完整视图'],
    // 通用规则（数字/符号/通配开头）与分派负例
    ['12 files', '12 个文件'],
    ['zzqx qwert asdf', 'zzqx qwert asdf'],
    ['42', '42'],
    ['single edit', '单次修改'],
    ['(single edit)', '(单次修改)'],
    ['GEMINI.md (single edit)', 'GEMINI.md (单次修改)'],
    ['all agent edits', '所有智能体修改'],
    ['(all agent edits)', '(所有智能体修改)'],
    ['README.md (all agent edits)', 'README.md (所有智能体修改)'],
    ['Close GEMINI.md (single edit)', '关闭 GEMINI.md (单次修改)'],
    ['Explored 1 search, ran 1 command', '已探索 1 次搜索，已执行 1 个命令'],
    ['Explored 2 files, 22 searches, ran 1 command', '已探索 2 个文件、22 次搜索，已执行 1 个命令'],
    ['Explored 2 searches', '已探索 2 次搜索'],
    ['Explored 4 files, 11 searches', '已探索 4 个文件、11 次搜索'],
    ['Ran node "test.js"', '已执行 node "test.js"'],
    ['Running node "test.js"', '正在执行 node "test.js"'],
    ['Running python "script.py"', '正在执行 python "script.py"'],
    ['Running powershell -Command "dir"', '正在执行 powershell -Command "dir"'],
    ['Running command: npm test', '正在执行命令：npm test'],
    ['Running script: "test.js"', '正在执行脚本："test.js"'],
    ['Running script "test.js"', '正在执行脚本 "test.js"'],
    ['Running script', '正在运行脚本'],
    ['Running script...', '正在运行脚本...'],
    ['Running test script', '正在运行测试脚本'],
    ['Running build script', '正在运行构建脚本'],
    ['Running tests', '正在运行测试'],
    ['Running unit tests', '正在运行单元测试'],
    ['Running task task-123', '正在执行任务 任务 123'],
    ['Ran script: "test.js"', '已执行脚本："test.js"'],
    ['Ran script "test.js"', '已执行脚本 "test.js"'],
    ['Ran build script', '已运行构建脚本'],
    ['Ran unit tests', '已运行单元测试'],
    ['Check Classes, Software, Browser Extensions in Registry finished', '已完成注册表中的类关联项、软件项、浏览器扩展检查'],
    ['Task id "fe2647ca-56aa-4ebb-ad84-4e94b17aa8b8/task-26" finished with result:', '任务 "fe2647ca-56aa-4ebb-ad84-4e94b17aa8b8/task-26" 执行完成，返回结果如下：'],
    ['Task id "task-42" finished with error:', '任务 "task-42" 执行失败，错误信息如下：'],
    ['Run npm test with new tests finished', '运行 npm test with new tests 已完成'],
    ['Verify ESLint passes finished', '验证 ESLint 检查通过 已完成'],
    ['10 seconds', '10 秒'],
    ['5 seconds', '5 秒'],
    ['Wait for test completion: Timer has expired', '等待测试完成：定时器已到期'],
    ['Timer has expired', '定时器已到期'],
    ['Resets in 6d 12h', '6天 12小时后重置'],
    ['Resets in 2h 54m', '2小时 54分钟后重置'],
    ['Resets in <1m', '不到 1 分钟后重置'],
    ['Hide Whitespace Changes', '隐藏空白字符变动'],
    ['Show Whitespace Changes', '显示空白字符变动'],
    ['Amend', '修补提交 (Amend)'],
    ['No commits to push', '没有需要推送的提交'],
    ['Display', '显示'],
    ['Branch', '分支'],
    ['Decorations', '修饰信息'],
    ['Explored 2 tasks', '已探索 2 个任务'],
    ['Exploring 1 file, running 3 commands', '正在探索 1 个文件，正在执行 3 个命令'],
    ['Exploring file', '正在探索文件'],
    ['Explored files', '已探索文件'],
    ['Exploring files, running commands, editing artifact', '正在探索文件，正在执行命令，正在编辑交付件'],
    ['Explored files, ran commands, edited files', '已探索文件，已执行命令，已编辑文件'],
    ['Checked task', '已检查任务'],
    ['Killed task', '已终止任务'],
    ['This folder belongs to the WSL distro "Ubuntu", but this window is connected to "Debian".', '此文件夹属于 WSL 发行版 "Ubuntu"，但当前窗口已连接至 "Debian"。'],
    ['This location cannot be opened in WSL: C:\\invalid\\path', '无法在 WSL 中打开此位置：C:\\invalid\\path'],
    ['Installing into Ubuntu…', '正在安装到 Ubuntu…'],
    ['Setting up WSL: Ubuntu', '正在配置 WSL：Ubuntu'],
    ['Connect to WSL', '连接到 WSL'],
    ['Reopen Locally', '在本地重新打开'],
    ['Downloading the Antigravity binary…', '正在下载 Antigravity 二进制程序…'],
    ['Folder is on the Windows filesystem', '文件夹位于 Windows 文件系统'],
    ['WSL distro not found', '未找到 WSL 发行版'],
    ['WSL setup failed', 'WSL 配置失败'],
    ['Antigravity opened on Windows instead.', 'Antigravity 已改为在 Windows 本地打开。'],
    ['The WSL distro "Ubuntu" is no longer installed.', 'WSL 发行版 "Ubuntu" 已不再安装在系统中。'],
    ['Antigravity has been redesigned to put agents first with new capabilities. If you\'d still like a code editor, you can download it as a separate app named', 'Antigravity 迎来了全新升级，以智能体驱动为核心并赋予了更强大的开发能力。若您仍需要传统的代码编辑器，可单独下载名为'],
    ['Archived Only', '仅显示已归档'],
    ['Mark 1 conversation as read', '将 1 个会话标记为已读'],
    ['Mark all 5 conversations as read', '将全部 5 个会话标记为已读'],
    ['Are you sure you want to mark all 5 conversations as read? This action cannot be undone.', '确定将全部 5 个会话标记为已读吗？此操作无法撤销。'],
    ['Workspace', '工作区'],
    ['Address bar', '地址栏'],
    ['Conversation Telemetry', '会话遥测'],
    ['Web search opencode go api', '网络搜索 opencode go api'],
    ['Web search: claude desktop custom api', '网络搜索：claude desktop custom api'],
    ['Web searching opencode endpoint', '正在网络搜索 opencode endpoint'],
    ['Worked for 5s', '已工作 5 秒'],
    ['Worked for 3m', '已工作 3 分钟'],
    ['2 files changed', '2 个文件已改动'],
    ['Failed to install the server into WSL distro "Ubuntu":\nnetwork error', '无法将服务端安装到 WSL 发行版 "Ubuntu"：\nnetwork error'],
    ['No plugins available', '暂无可用插件'],
    // v44.9.1 新增动态规则
    ['Waiting for command completion (up to 5 seconds)', '等待命令执行完成 (最多 5 秒)'],
    ['Compacting · 1m 22s', '压缩上下文中 · 1 分钟 22 秒'],
    ['Compacted · 5s', '已压缩上下文 · 5 秒'],
    ['5745 lines added, 2964 lines removed', '新增 5745 行、删除 2964 行'],
    ['Explored 12 lines', '已探索 12 行'],
    ['Reading version', '正在读取 version'],
    ['Read Makefile', '已读取 Makefile'],
    ['Editing Dockerfile', '正在编辑 Dockerfile'],
    ['Analyzing version', '正在分析 version'],
    ['Add shortcut for Toggle Side Panel', '为“切换侧边面板”添加快捷键'],
    ['Remove shortcut Ctrl+Shift+B for Toggle Side Panel', '移除快捷键 Ctrl+Shift+B (切换侧边面板)'],
    ['Where the agent runs, current: This Computer', '代理运行位置，当前：本机'],
    ['Forked from my-chat', '派生自 my-chat'],
    ['Hey Hao, what should we build today?', '你好，Hao，今天想构建什么？'],
    ['Hey there, what should we build today?', '你好，今天想构建什么？'],
    ['Welcome back, Hao. Where should we pick up?', '欢迎回来，Hao。我们从哪里继续？'],
    ["Good to see you. What's next?", '很高兴再次见到你。接下来做什么？'],
    ['Claude Opus 5.5 Weekly Limit', 'Claude Opus 5.5 每周限额'],
    ['3h limit', '3 小时配额限制'],
    // 插件市场与个性化定制动态/新增规则
    ['Connect to Google Workspace, including Docs, Sheets, Slides, Drive, Calendar, and Gmail.', '连接 Google Workspace，涵盖 Docs、Sheets、Slides、Drive、Calendar 与 Gmail。'],
    ['Search, read, draft, and send emails in Gmail.', '在 Gmail 中搜索、阅读、起草与发送邮件。'],
    ['Build applications and shell workflows with the Gemini Interactions API, Decisions API, Live API, and Gemini API CLI, including text, image, video, and speech generation, managed agents, and real-time multimodal streaming.', '使用 Gemini Interactions API、Decisions API、Live API 与 Gemini API CLI 构建应用及 Shell 工作流，支持文本、图像、视频与语音生成、托管智能体及实时多模态流式传输。'],
    ['Plugins in Google Workspace', 'Google Workspace 分类下的插件'],
    ['Plugins in More Plugins', '更多插件分类下的插件'],
    ['Details for Gmail', 'Gmail 详情'],
    ['Details for Chrome DevTools', 'Chrome 开发者工具 详情'],
    ['Blocked: Authentication required', '已阻塞：需要进行身份认证'],
    ['No apps found for "github".', '未找到与“github”匹配的应用。'],
    // 自动化与调度页新增及动态规则
    ['Uses your local files and tools. Schedules only.', '使用您的本地文件与工具。仅支持定时调度。'],
    ['Every day', '每天'],
    ['Every weekday', '每个工作日'],
    ['Every week', '每周'],
    ['Every hour', '每小时'],
    ['Custom…', '自定义…'],
    ['Instructions', '执行指令'],
    ['Repeat every', '每'],
    ['on the', '的第'],
    ['No automations yet', '暂无自动化任务'],
    ['No runs yet', '暂无运行记录'],
    ['Daily at 9:00 AM', '每天 9:00 AM'],
    ['Every 2 hours', '每隔 2 小时'],
    ['Every 15 minutes on Monday', '每隔 15 分钟 (周一)'],
    ['Step 1 of 3', '第 1 / 3 步'],
    ['Keep: Custom', '保持：自定义 (Custom)'],
    ['No automations match “daily”.', '未找到匹配“daily”的自动化任务。'],
    ['An automation with the ID “my-job” already exists.', '已存在 ID 为 “my-job” 的自动化任务。'],
    ['Created automation "daily".', '已创建自动化任务 “daily”。'],
    ['Deleted "daily".', '已删除 “daily”。'],
    ['Run daily now', '立即运行 daily'],
    // 全量动态模板字面量与多行/弯引号归一化查找规则
    ['Connect Notion', '连接 Notion'],
    ['Disconnect Notion', '断开连接 Notion'],
    ['Reconnect Notion', '重新连接 Notion'],
    ['Delete side question: Why?', '删除旁路提问：Why?'],
    ['Configure sqlite-mcp', '配置 sqlite-mcp'],
    ['Connected to devbox', '已连接到 devbox'],
    ["Couldn't connect to devbox", '无法连接到 devbox'],
    ['Enabled "github".', '已启用 “github”。'],
    ['Restarted "github".', '已重启 “github”。'],
    ['Started "sync".', '已启动 “sync”。'],
    ['Failed to update "my-task"', '更新 “my-task” 失败'],
    ['Failed to save settings: Permission denied', '保存设置失败：Permission denied'],
    ['Failed to clone project locally', '本地克隆项目失败'],
    ['Cannot add folder: "C:\\bad" is not a valid folder location.', '无法添加文件夹：“C:\\bad”不是有效的文件夹位置。'],
    ['Install folder "D:\\ext" is already in use', '安装文件夹“D:\\ext”已被占用'],
    ['Remove devbox from Recent', '从最近记录中移除 devbox'],
    ['Move to Group: Work', '移动到分组：Work'],
    ['Search Google for "antigravity"', '使用 Google 搜索“antigravity”'],
    ['System default (main)', '系统默认 (main)'],
    ['Preview (Experimental)', '预览 (实验性)'],
    ['my-host (Remote)', 'my-host (远程)'],
    ['Detached at a1b2c3d', '游离于 a1b2c3d'],
    ['Unfold lines 12-30', '展开第 12-30 行'],
    ['Comment on page 3', '第 3 页上的评论'],
    ['Bounding box on page 2', '第 2 页上的边界框'],
    ['3 comments', '3 条评论'],
    ['Show more (12)', '显示更多 (12)'],
    ['Show submitted (4)', '显示已提交 (4)'],
    ['Open flutter skill', '打开 flutter 技能'],
    ['Open the Firebase plugin', '打开 Firebase 插件'],
    ['Build with Google Plugins', '基于 Google 官方插件构建'],
    ['Build with Partner Plugins', '使用 Partner 插件构建'],
    ['A project with this name already exists.', '已存在同名的项目。'],
    ['An automation with this name already exists on this computer. Run it remotely, or go back and rename it.', '本机上已存在同名的自动化任务。请改为远程运行，或返回并重命名。'],
    ['No repositories found', '未找到仓库'],
    ['No matching hosts', '无匹配的主机'],
    ['No comments yet', '暂无评论'],
    ['This page isn’t working', '此页面无法正常工作'],
    ['Controls whether terminal commands require your approval before running.\n\nNote: A change to this setting will only apply to new messages sent to the agent. In-progress responses will use the previous setting value.', '控制终端命令在执行前是否需要您的审批确认。\n\n注意：对此设置的修改仅对后续发送给智能体的新消息生效，进行中的响应将继续沿用原设置。'],
    // 更多插件栏与展开/收起及底部第三方工具免责声明
    ['See more', '查看更多'],
    ['See 5 more Plugins', '显示另外 5 个插件'],
    ['See more in More Plugins', '在更多插件中查看更多'],
    ['See less in More Plugins', '在更多插件中收起'],
    ["Investigate incidents, check who's on call, and query logs, metrics, traces, errors and RUM in Better Stack. Build dashboards and manage uptime monitors.", '在 Better Stack 中排查故障、查看值班人员，并查询日志、指标、链路追踪、报错与 RUM 数据；同时可构建仪表盘并管理可用性监控。'],
    ['The AI notepad for meetings. Connect to your meeting history and use your conversation context to get things done.', 'AI 会议纪要笔记本。关联历史会议记录，结合对话上下文高效推进工作任务。'],
    ['Respond to and investigate incidents, manage on-call schedules and escalations, and write runbooks and skills. Bundles the official incident.io MCP server.', '响应与排查事故、管理值班轮换与升级流程，并编写运维手册 (Runbook) 与技能；内置官方 incident.io MCP 服务器。'],
    ["Connect your agent to invideo's AI-native video editor. It trims, grades and mixes on a real timeline while you watch every change land.", '将您的智能体接入 invideo 原生 AI 视频剪辑器，在真实时间线上完成剪辑、调色与混音，每一处修改实时可见。'],
    ['Real salaries and company levels from Levels.fyi: check if an offer is fair, compare offers, find jobs with pay shown and add your own salary.', '接入 Levels.fyi 真实薪酬与公司职级数据：评估 Offer 薪资是否合理、横向对比多个 Offer、查找标明薪资的职位，并提交您自己的薪酬记录。'],
    ['SonarQube is the AI code quality and security verification platform used by millions of developers to catch bugs, vulnerabilities, and leaked secrets. This plugin enforces those standards in the agent coding loop: 7,500+ distinct issue types, secrets scanning, agentic analysis, and quality gates across 40+ languages.', 'SonarQube 是数百万开发者信赖的 AI 代码质量与安全验证平台，可用于捕获 Bug、安全漏洞与泄露密钥。此插件将在智能体编码闭环中强制执行这些标准：涵盖 40+ 种语言的 7,500+ 类问题检测、密钥扫描、智能体分析与质量门禁。'],
    ['Turn an idea into a website, dashboard, report, or small web tool you can share. Build it in chat or bring your own work, and publish it with Spacefast.', '将灵感转化为可分享的网站、仪表盘、报告或实用小工具；可在对话中直接构建或导入现有作品，通过 Spacefast 一键发布。'],
    ["Web search, content extraction, website crawling, URL discovery, and deep research for Antigravity via Tavily's hosted MCP server and skills.", '通过 Tavily 托管式 MCP 服务器与技能，为 Antigravity 提供网页检索、正文提取、站点抓取、URL 发现与深度研究能力。'],
    ['Develop ideas with context and review documents with fresh eyes.', '依托上下文拓展创意构想，并以全新视角审阅文档内容。'],
    // 单桶模型配额 + 重置倒计时复合文案
    ['Weekly limit, resets in 6d 21h', '每周配额限制，6天 21小时后重置'],
    ['Daily limit, resets in 4h 5m', '每日限额，4小时 5分钟后重置'],
    ['5h limit, resets in 2h 30m', '5 小时配额限制，2小时 30分钟后重置'],
    ['Weekly limit, resets in <1m', '每周配额限制，不到 1 分钟后重置'],
    // 配额分组悬停提示 & Git Push/Amend 动作状态与气泡
    ['Models within this group: Gemini 4 Hydrogen, Gemini 3.8 Flash', '此配额组包含模型：Gemini 4 Hydrogen, Gemini 3.8 Flash'],
    ['Models within this group: Claude Opus 5.5, Claude Sonnet 5.5, GPT-OSS 120B', '此配额组包含模型：Claude Opus 5.5, Claude Sonnet 5.5, GPT-OSS 120B'],
    ['For paid Pro plans, Argon quota is separate. Higher Argon quota (included as part of the larger Gemini quota bucket) is available on Ultra plans.', '对于付费 Pro 方案，Argon 配额独立计算；升级至 Ultra 方案可获得更高的 Argon 配额（计入更大的 Gemini 总配额池）。'],
    ['Pushing...', '正在推送...'],
    ['Push 1 commit to origin/main', '将 1 个提交推送到 origin/main'],
    ['Push 3 commits to origin/feat', '将 3 个提交推送到 origin/feat'],
    ['Pushed 2 commits to origin/main.', '已将 2 个提交推送到 origin/main。'],
    ['Publish feat/i18n to origin', '将 feat/i18n 发布到 origin'],
    ['Committed to main.', '已提交到 main。'],
    ['Amended commit on main.', '已修补 main 上的提交。'],
    ['Amend staged changes into the current commit. This commit is already pushed; amending will require a force push.', '将暂存的更改修补到当前提交。此提交已推送至远程；修补提交将需要强制推送 (force push)。'],
    // 三元条件 UI 属性与动态模板补全回归
    ['Message this chat', '向此会话发送消息'],
    ['Search conversations, commands, and code...', '搜索会话、命令与代码...'],
    ['Pin Tab', '固定标签页'],
    ['Disable Word Wrap (Alt+Z)', '禁用自动换行 (Alt+Z)'],
    ['Hide devbox from this list', '从列表中隐藏 devbox'],
    ['Multiple markers near page 4', '第 4 页附近有多个标记'],
    ['Open Subagent: Helper (Explore)', '打开子智能体：Helper (Explore)'],
    ['Open conversation my-chat', '打开会话 my-chat'],
    ['Open in VS Code', '在 VS Code 中打开'],
    ['Set up GitHub', '配置 GitHub'],
    ['Preview (unavailable)', '预览 (不可用)'],
    ['Gemini (Default)', 'Gemini (默认)']
  ];
  const html = cases.map((c, i) => '<div id="dr' + i + '">' + c[0].replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</div>').join('');
  const dom = await runEngine(html);
  cases.forEach((c, i) => {
    const got = dom.window.document.getElementById('dr' + i).textContent;
    check('规则 #' + (i + 1) + ' "' + c[0] + '" → "' + c[1] + '"', got === c[1], '实际: ' + JSON.stringify(got));
  });
  dom.window.close();

  // 自动化调度编辑器（placeholder + 上下文介词 at/on）验证
  const domAuto = await runEngine(
    '<div data-testid="new-sidecar-modal">' +
    '<input id="atitle" type="text" placeholder="Untitled" aria-label="Name">' +
    '<div data-testid="automation-schedule-editor">' +
    '<button data-testid="schedule-repeat">Every week</button>' +
    '<span id="acon-on">on</span><button data-testid="schedule-weekday">Monday</button>' +
    '<span id="acon-at">at</span><button data-testid="schedule-time">9:00 AM</button>' +
    '</div>' +
    '<textarea id="ainstr" placeholder="What should the agent do on each run? For example: summarize new bugs assigned to me and anything that changed overnight."></textarea>' +
    '</div>' +
    '<span id="plain-at">at</span><span id="plain-on">On</span>'
  );
  const da = domAuto.window.document;
  check('自动化标题 placeholder Untitled → 无标题', da.getElementById('atitle').getAttribute('placeholder') === '无标题');
  check('自动化指令 placeholder 翻译', da.getElementById('ainstr').getAttribute('placeholder') === '智能体在每次运行时应执行什么操作？例如：汇总指派给我的新 Bug 以及夜间发生的所有变更。');
  check('调度行上下文 on → 在', da.getElementById('acon-on').textContent === '在', JSON.stringify(da.getElementById('acon-on').textContent));
  check('调度行上下文 at → 于', da.getElementById('acon-at').textContent === '于', JSON.stringify(da.getElementById('acon-at').textContent));
  check('非调度行孤立 at 保持英文不误伤', da.getElementById('plain-at').textContent === 'at', JSON.stringify(da.getElementById('plain-at').textContent));
  check('常规 On 仍保持 开启', da.getElementById('plain-on').textContent === '开启', JSON.stringify(da.getElementById('plain-on').textContent));
  domAuto.window.close();

  // 差异源标签组件汉化验证
  const domDiff = await runEngine('<span data-testid="diff-source-label">(<span>single edit</span>)</span><div class="whitespace-nowrap italic" title="GEMINI.md (single edit)">GEMINI.md (single edit)</div>');
  check('diff-source-label 差异源标签汉化', domDiff.window.document.querySelector('[data-testid="diff-source-label"]').textContent === '(单次修改)');
  check('tab title 标签页标题差异源汉化', domDiff.window.document.querySelector('div.whitespace-nowrap.italic').textContent === 'GEMINI.md (单次修改)');
  check('tab title 属性差异源汉化', domDiff.window.document.querySelector('div.whitespace-nowrap.italic').getAttribute('title') === 'GEMINI.md (单次修改)');
  domDiff.window.close();

  // 'to' 节点按父级上下文翻译（外层容器自身须含 git 上下文词，由自顶向下传入）
  const domTo = await runEngine('<div id="tohost">Commit 5 file changes <span id="tox">to<b>master</b></span></div>');
  check('独立 to 节点按外层 git 上下文译为 至', domTo.window.document.getElementById('tox').textContent === '至master', JSON.stringify(domTo.window.document.getElementById('tox').textContent));
  domTo.window.close();

  // React 分片纯文本容器自顶向下聚合翻译 & 动态重渲染更新验证
  const domSplit = await runEngine(
    '<p id="co1">No <!-- -->automations<!-- --> yet</p>' +
    '<p id="co2">No <!-- -->automations<!-- --> match “<!-- -->demo<!-- -->”.</p>' +
    '<div id="co-mix">No <strong>Save</strong></div>'
  );
  const ds = domSplit.window.document;
  check('分片纯文本整体聚合: No automations yet → 暂无自动化任务', ds.getElementById('co1').textContent === '暂无自动化任务', JSON.stringify(ds.getElementById('co1').textContent));
  check('分片纯文本整体聚合: No automations match “demo”.', ds.getElementById('co2').textContent === '未找到匹配“demo”的自动化任务。', JSON.stringify(ds.getElementById('co2').textContent));
  // 模拟 React 只更新查询词分片文本节点（demo → prod），其余文本节点沿用原始分段缓存
  const co2Texts = Array.from(ds.getElementById('co2').childNodes).filter(n => n.nodeType === 3);
  co2Texts[co2Texts.length - 2].nodeValue = 'prod';
  await tick();
  check('分片容器单分片动态更新后仍完整重组翻译', ds.getElementById('co2').textContent === '未找到匹配“prod”的自动化任务。', JSON.stringify(ds.getElementById('co2').textContent));
  check('混合容器内带尾空格限定词 "No " 不误翻为 "否 "', ds.getElementById('co-mix').textContent === 'No 保存', JSON.stringify(ds.getElementById('co-mix').textContent));
  domSplit.window.close();

  // 第三方工具底部隐私声明（含内嵌隐私政策 URL 链接）DOM 渲染验证
  const domDisclaimer = await runEngine(
    '<p id="tpd" data-testid="third-party-tools-disclaimer">Google does not control the availability or functionality of third party developer tools. Your data from third party developer tools connected to your Antigravity instance may be shared with Google. Google will protect any such data in accordance with the Google Privacy Policy, found here: <span><a href="https://policies.google.com/privacy">https://policies.google.com/privacy</a></span></p>'
  );
  const tpdText = domDisclaimer.window.document.getElementById('tpd').textContent;
  check(
    '第三方开发工具底部声明与内嵌链接完整渲染',
    tpdText === 'Google 无法控制第三方开发工具的可用性或功能。您从连接到 Antigravity 实例的第三方开发工具产生的相关数据可能会共享给 Google。Google 将按照此处所述的《Google 隐私权政策》保护此类数据： https://policies.google.com/privacy',
    JSON.stringify(tpdText)
  );
  domDisclaimer.window.close();
}

// 2.18 字典精确命中前置：代码样字典键在文本节点路径激活（历史死词条复活）；
//      非字典代码样与大小写变体仍坚决熔断（大小写回退留在代码守卫之后）
{
  const dom = await runEngine('<div id="cd1">/browser</div><div id="cd2">deletions(-)</div><div id="cd3">insertions(+)</div><div id="cd4">main.js</div><div id="cd5">/BROWSER</div><div id="cd6">Save</div>');
  const d = dom.window.document;
  check('代码样字典键激活: /browser → /browser (网页浏览)', d.getElementById('cd1').textContent === '/browser (网页浏览)', JSON.stringify(d.getElementById('cd1').textContent));
  check('代码样字典键激活: deletions(-) → 处删除(-)', d.getElementById('cd2').textContent === '处删除(-)', JSON.stringify(d.getElementById('cd2').textContent));
  check('代码样字典键激活: insertions(+) → 处新增(+)', d.getElementById('cd3').textContent === '处新增(+)', JSON.stringify(d.getElementById('cd3').textContent));
  check('非字典代码样 main.js 坚决熔断', d.getElementById('cd4').textContent === 'main.js', JSON.stringify(d.getElementById('cd4').textContent));
  check('大小写变体仍在代码守卫之后（/BROWSER 不激活）', d.getElementById('cd5').textContent === '/BROWSER', JSON.stringify(d.getElementById('cd5').textContent));
  check('常规字典键不受前置影响', d.getElementById('cd6').textContent === '保存', JSON.stringify(d.getElementById('cd6').textContent));
  dom.window.close();
}

// 2.19 observer 属性变更路径：属性赋值（不经 setAttribute 拦截器）触发变更记录，只翻译被变更的属性
{
  const dom = await runEngine('<div id="op"><input id="opi" placeholder="Open" aria-label="Open"></div>');
  const d = dom.window.document;
  const inp = d.getElementById('opi');
  check('初始扫描属性翻译正常', inp.getAttribute('placeholder') === '打开' && inp.getAttribute('aria-label') === '打开',
    JSON.stringify([inp.getAttribute('placeholder'), inp.getAttribute('aria-label')]));
  inp.placeholder = 'Settings';
  await tick();
  check('属性赋值经 observer 精准翻译被变更属性', inp.getAttribute('placeholder') === '设置', JSON.stringify(inp.getAttribute('placeholder')));
  check('未变更属性不受影响', inp.getAttribute('aria-label') === '打开', JSON.stringify(inp.getAttribute('aria-label')));
  dom.window.close();

  // 禁区输入框：observer 属性变更路径同样坚决熔断
  const dom2 = await runEngine('<div class="prose"><input id="zpi" placeholder="Open"></div>');
  const zp = dom2.window.document.getElementById('zpi');
  zp.placeholder = 'Settings';
  await tick();
  check('禁区内输入框属性变更坚决熔断（observer 路径）', zp.getAttribute('placeholder') === 'Settings', JSON.stringify(zp.getAttribute('placeholder')));
  dom2.window.close();
}

// 2.20 v44.9.1 实机 DOM 层次与严格自外向内熔断回归
console.log('\n[2.20] v44.9.1 DOM 层次与严格自外向内熔断');
{
  const html = [
    '<div id="v44">',
    // AI 回答与思维链边界：外壳按钮/sr-only 标题必翻，Markdown / cursor-edit / preview 内部全切
    '  <div data-testid="agent-response">',
    '    <h6 id="ag-sr" class="sr-only">Agent working</h6>',
    '    <button id="th-btn" data-testid="thinking-collapsible-trigger">Thought for 12s</button>',
    '    <div class="cursor-edit"><button id="ce-btn">Open</button><span id="ce-txt">Settings</span></div>',
    '    <div data-markdown-root="true"><button id="md-btn">Save</button><div data-testid="markdown-code-block-preview"><span id="md-prev">Open</span></div></div>',
    '    <button id="wf-btn" data-testid="worked-for-collapsible">Worked for 5s</button>',
    '  </div>',
    // 用户消息与操作栏边界
    '  <h5 id="u-sr" class="sr-only">You said</h5>',
    '  <div data-testid="user-message-bubble"><span id="ub-txt">Settings</span><div data-testid="user-message-content"><span id="uc-txt">Save</span></div></div>',
    '  <div data-testid="user-message-actions"><button id="ua-retry">Retry</button></div>',
    '  <div data-testid="side-question-followup-user"><span id="sq-txt">Open</span></div>',
    '  <div data-testid="comment-card-text"><span id="cc-txt">Settings</span></div>',
    '  <div data-testid="pill-comment-anchor-text"><span id="pc-txt">Save</span></div>',
    '  <div data-testid="breadcrumb-segment"><span id="bc-txt">Open</span></div>',
    // 侧栏会话行、项目头、悬浮卡、文件树
    '  <div data-testid="conversation-row-sidebar">',
    '    <a id="row-a" aria-label="Settings"><div class="grow min-w-0"><span id="row-title">Save</span></div></a>',
    '    <input id="row-edit" data-testid="inline-edit-input" placeholder="Settings">',
    '    <input id="row-rename" data-testid="rename-conversation-input" placeholder="Save">',
    '    <div class="shrink-0"><button id="row-del">Delete</button><span id="row-time">3h</span></div>',
    '  </div>',
    '  <button data-testid="project-header"><span id="ph-name" class="truncate">Save</span></button>',
    '  <div data-testid="project-selector-item"><span id="psi-name" class="truncate">Open</span><button id="psi-set">Project Settings</button></div>',
    '  <div data-testid="ssh-host-project-item"><span id="ssh-name">Settings</span></div>',
    '  <div data-testid="project-selector-github-repo-item"><span id="gh-repo">Save</span></div>',
    '  <div data-hover-card-popup="true"><div id="hc-title" class="line-clamp-3">Settings</div><div id="hc-title2" data-testid="hover-card-title">Save</div><span id="hc-fork">Forked from my-chat</span></div>',
    '  <div data-testid="tab-file-tree-sidebar"><span id="ft-hdr">Workspace</span><input id="ft-in" placeholder="Search"><div role="tree"><span id="ft-node">Settings</span></div></div>',
    // Diff 行内容与评论按钮共存、命令终端输出与标签页共存
    '  <div class="code-line"><span id="ln-num" class="line-number">12</span><span id="ln-code" class="line-content">Settings</span><button id="ln-cmt" title="Add inline comment">+</button></div>',
    '  <div data-testid="run-command-1"><div id="rc-tabs" role="tablist"><button id="rc-tab" role="tab">Output</button></div><pre id="rc-pre"><span id="rc-out">Save</span></pre></div>',
    '  <div class="group/terminal-card"><div class="border-b font-mono"><span id="tc-cwd">…\\repo</span><span id="tc-cmd">run</span><span id="tc-arg">open</span></div><div class="group-hover/terminal-card"><button id="tc-copy">Copy</button></div><pre id="tc-pre">Save</pre></div>',
    '</div>'
  ].join('');
  const dom = await runEngine(html);
  const d = dom.window.document;
  const $ = id => d.getElementById(id);

  check('agent-response 外层 sr-only 标题翻译', $('ag-sr').textContent === '智能体处理中', $('ag-sr').textContent);
  check('thinking-collapsible-trigger 按钮翻译', $('th-btn').textContent === '思考了 12 秒', $('th-btn').textContent);
  check('.cursor-edit 内部整树切割（连 button 都保留原样）', $('ce-btn').textContent === 'Open' && $('ce-txt').textContent === 'Settings');
  check('[data-markdown-root] 与 code-block-preview 整树切割', $('md-btn').textContent === 'Save' && $('md-prev').textContent === 'Open');
  check('worked-for-collapsible 按钮翻译', $('wf-btn').textContent === '已工作 5 秒', $('wf-btn').textContent);

  check('user-message 外层 You said 翻译', $('u-sr').textContent === '你说', $('u-sr').textContent);
  check('user-message-bubble / user-message-content 整树切割', $('ub-txt').textContent === 'Settings' && $('uc-txt').textContent === 'Save');
  check('user-message-actions 操作栏正常翻译', $('ua-retry').textContent === '重试', $('ua-retry').textContent);
  check('side-question-followup-user / comment-card-text / pill-comment-anchor-text / breadcrumb-segment 全切', $('sq-txt').textContent === 'Open' && $('cc-txt').textContent === 'Settings' && $('pc-txt').textContent === 'Save' && $('bc-txt').textContent === 'Open');

  check('conversation-row <a> 属性与 .grow.min-w-0 全切', $('row-a').getAttribute('aria-label') === 'Settings' && $('row-title').textContent === 'Save');
  check('conversation-row 重命名输入框 inline-edit-input / rename-conversation-input 属性切割', $('row-edit').getAttribute('placeholder') === 'Settings' && $('row-rename').getAttribute('placeholder') === 'Save');
  check('conversation-row 右侧 .shrink-0 按钮与时间仍翻译', $('row-del').textContent === '删除' && $('row-time').textContent === '3小时前');
  check('project-header 内 truncate 项目名不翻译', $('ph-name').textContent === 'Save');
  check('project-selector-item 内 truncate 项目名切割而外层按钮翻译', $('psi-name').textContent === 'Open' && $('psi-set').textContent === '项目设置');
  check('ssh-host / github-repo 条目整树切割', $('ssh-name').textContent === 'Settings' && $('gh-repo').textContent === 'Save');
  check('hover-card-popup 标题不翻译，下方派生状态翻译', $('hc-title').textContent === 'Settings' && $('hc-title2').textContent === 'Save' && $('hc-fork').textContent === '派生自 my-chat');
  check('tab-file-tree-sidebar 头部 Workspace 与筛选框翻译，[role=tree] 全切', $('ft-hdr').textContent === '工作区' && $('ft-in').getAttribute('placeholder') === '搜索' && $('ft-node').textContent === 'Settings');

  check('Diff .line-content 切割，同行行内评论按钮 title 正常翻译', $('ln-code').textContent === 'Settings' && $('ln-cmt').getAttribute('title') === '添加行内评论');
  check('run-command 外侧 Output tab 翻译，<pre> 内命令输出全切', $('rc-tab').textContent === '输出' && $('rc-out').textContent === 'Save');
  check('terminal-card .font-mono 命令头与 cwd 全切，操作按钮 Copy 正常翻译', $('tc-cmd').textContent === 'run' && $('tc-arg').textContent === 'open' && $('tc-copy').textContent === '复制' && $('tc-pre').textContent === 'Save');

  // 动态路径：直接向黑区容器内挂载新节点、调用 setAttribute / title 属性赋值
  const dynInMd = d.createElement('span');
  dynInMd.textContent = 'Save';
  dynInMd.setAttribute('title', 'Open');
  d.querySelector('[data-markdown-root]').appendChild(dynInMd);
  await tick();
  check('动态追加进 [data-markdown-root] 的节点（text + title）0 泄漏', dynInMd.textContent === 'Save' && dynInMd.getAttribute('title') === 'Open');
  dynInMd.setAttribute('title', 'Settings');
  dynInMd.title = 'Delete';
  check('对 [data-markdown-root] 内部节点直接 setAttribute / title 赋值仍被根到叶校验拦截', dynInMd.getAttribute('title') === 'Delete');

  // 动态追加进普通区（游离态预置英文，挂入安全区后自动完整补翻）
  const dynSafe = d.createElement('div');
  dynSafe.setAttribute('title', 'Save');
  dynSafe.innerHTML = '<button>Open</button>';
  d.getElementById('v44').appendChild(dynSafe);
  await tick();
  check('游离预设元素挂入安全区后自顶向下完整补翻（属性+文本）', dynSafe.getAttribute('title') === '保存' && dynSafe.firstChild.textContent === '打开');
  dom.window.close();
}

// ---------- 3. 主进程 core 行为（vm + electron 桩） ----------
console.log('\n[3] 主进程 core 行为（electron 桩）');
{
  const hook = { trayTip: null, dialogOpts: null, errBox: null, appMenu: null };
  function FakeMenu() {}
  FakeMenu.prototype = {
    get items() { return this._items || []; }
  };
  FakeMenu.setApplicationMenu = function (menu) { hook.appMenu = menu; };
  FakeMenu.buildFromTemplate = function (template) { return { items: template.map(t => Object.assign({}, t)) }; };

  const fakeElectron = {
    Menu: FakeMenu,
    Tray: function Tray() {},
    dialog: {
      showMessageBox: function (opts) { hook.dialogOpts = opts; },
      showErrorBox: function (title, content) { hook.errBox = [title, content]; }
    },
    Notification: null,
    BrowserWindow: function () {},
    app: { on: () => {} }
  };
  fakeElectron.Tray.prototype.setToolTip = function (t) { hook.trayTip = t; };
  const sandbox = {
    require: (m) => { if (m === 'electron') return fakeElectron; throw new Error('module not found: ' + m); },
    module: { exports: {} },
    console: { log() {}, warn() {}, error() {} },
    Promise, Map, Object, Array, JSON, String, Proxy, Reflect, Error, setTimeout
  };
  vm.runInNewContext(core, sandbox);

  const tpl = fakeElectron.Menu.buildFromTemplate([
    { label: '&Open', submenu: [{ label: 'Settings' }] },
    { label: 'Quit' }
  ]);
  check('菜单助记键 &Open → 打开(&O)', tpl.items[0].label === '打开(&O)', JSON.stringify(tpl.items[0].label));
  check('菜单子项 Settings → 设置', tpl.items[0].submenu[0].label === '设置', JSON.stringify(tpl.items[0].submenu[0].label));
  check('菜单动态正则 Quit 无需字典也走通（identity 保持）', typeof tpl.items[1].label === 'string');

  const tr = new fakeElectron.Tray();
  tr.setToolTip('Quit');
  check('托盘 tooltip 翻译', hook.trayTip === '退出', JSON.stringify(hook.trayTip));

  fakeElectron.dialog.showMessageBox({
    title: 'Confirm Quit',
    message: 'Are you sure you want to quit?',
    checkboxLabel: 'Do not show again'
  });
  check('对话框 title 翻译', hook.dialogOpts.title === '确认退出', JSON.stringify(hook.dialogOpts.title));
  check('对话框 message 翻译', hook.dialogOpts.message === '您确定要退出吗？', JSON.stringify(hook.dialogOpts.message));
  check('对话框 checkboxLabel 翻译', hook.dialogOpts.checkboxLabel === '不再显示', JSON.stringify(hook.dialogOpts.checkboxLabel));

  fakeElectron.dialog.showErrorBox('Version 1.2.3', '3 running');
  check('core 动态正则 Version', hook.errBox[0] === '版本 1.2.3', JSON.stringify(hook.errBox[0]));
  check('core 动态正则 N running', hook.errBox[1] === '3 个智能体运行中', JSON.stringify(hook.errBox[1]));

  fakeElectron.dialog.showErrorBox('New chat — Antigravity', 'Settings - Antigravity');
  check('core 复合标题分段（全角破折号，经共享内核）', hook.errBox[0] === '新会话 — Antigravity', JSON.stringify(hook.errBox[0]));
  check('core 复合标题分段（半角连字符，经共享内核）', hook.errBox[1] === '设置 - Antigravity', JSON.stringify(hook.errBox[1]));
  fakeElectron.dialog.showErrorBox('New chat — Antigravity (WSL: Ubuntu)', 'Antigravity (WSL: Ubuntu)');
  check('core WSL 窗口标题后缀保留与复合翻译 (New chat — Antigravity (WSL: Ubuntu))', hook.errBox[0] === '新会话 — Antigravity (WSL: Ubuntu)', JSON.stringify(hook.errBox[0]));
  check('core WSL 独立窗口标题保留 (Antigravity (WSL: Ubuntu))', hook.errBox[1] === 'Antigravity (WSL: Ubuntu)', JSON.stringify(hook.errBox[1]));
  check('core 内核版本号已注入', core.includes('AG_I18N_VERSION') && !core.includes("'__AG_I18N_VERSION__'"));

  check('core 含 showErrorBox hook', core.includes('showErrorBox'));
  check('core 含 Menu.prototype.popup hook', core.includes('popup'));
  check('core 含 Menu.prototype.getMenuItemById hook', core.includes("Menu.prototype, 'getMenuItemById'"));
  check('core 含 MenuItem.prototype.label hook', core.includes("MenuItem.prototype, 'label'"));
  check('core 含 BrowserWindow.setTitle hook', core.includes("BrowserWindow.prototype, 'setTitle'"));
  check('core 含窗口标题复合分段', core.includes('translateCompoundTitle'));
  check('core 含 updateActions 同步', core.includes('syncUpdaterActions') && core.includes("require('./updater')"));
  check('core 含 Notification hook', core.includes('HanhuaNotification') && core.includes('electron.Notification'));
  check('渲染引擎 nowrap 注入仅限控件（不再强制 width）', !js.includes("min-width', 'fit-content"));

  const appMenuInst = new FakeMenu();
  appMenuInst._items = [
    { label: '&File', submenu: { items: [{ label: 'New Window' }] } }
  ];
  fakeElectron.Menu.setApplicationMenu(appMenuInst);
  check('setApplicationMenu 汉化菜单项', appMenuInst.items[0].label === '文件(&F)');
  const foundFile = appMenuInst.items.find(item => item.label === 'File');
  check('Menu.prototype.items.find 原始标签回放断言支持（WSL 寻址兼容）', !!foundFile && foundFile.label === '文件(&F)');
}

// ---------- 4. asar 头解析 ----------
console.log('\n[4] asar 头解析');
const ASAR_DIR = path.join(__dirname, '_asar_test');
fs.mkdirSync(ASAR_DIR, { recursive: true });
const header = JSON.stringify({ files: { dist: { files: { 'antigravity_i18n_core.js': { size: 10, offset: '0' } } } } });
const asarBuf = Buffer.alloc(8 + header.length);
asarBuf.writeUInt32LE(4, 0);
asarBuf.writeUInt32LE(header.length, 4);
asarBuf.write(header, 8, 'utf8');
const asarFile = path.join(ASAR_DIR, 'test.asar');
fs.writeFileSync(asarFile, asarBuf);
const junkFile = path.join(ASAR_DIR, 'junk.bin');
fs.writeFileSync(junkFile, Buffer.alloc(100, 0x41));

check('isValidAsar(正常 asar) = true', eng.isValidAsar(asarFile));
check('isHanhuaAsar(含核心模块) = true', eng.isHanhuaAsar(asarFile));
check('isValidAsar(垃圾文件) = false', !eng.isValidAsar(junkFile));
check('isHanhuaAsar(垃圾文件) = false', !eng.isHanhuaAsar(junkFile));
check('isValidAsar(不存在) = false', !eng.isValidAsar(path.join(ASAR_DIR, 'nope.asar')));

const bigHeader = JSON.stringify({ files: { a: { size: 1, offset: '0' } } });
const badBuf = Buffer.alloc(12);
badBuf.writeUInt32LE(4, 0);
badBuf.writeUInt32LE(999999999, 4);
badBuf.write(bigHeader, 8, 'utf8');
const badFile = path.join(ASAR_DIR, 'bad.asar');
fs.writeFileSync(badFile, badBuf);
check('isValidAsar(header 超限) = false', !eng.isValidAsar(badFile));

const crypto = require('crypto');
const testHashPath = path.join(ROOT, 'dicts', 'common.json');
const direct = crypto.createHash('sha256').update(fs.readFileSync(testHashPath)).digest('hex');
check('hashFile 流式结果与全量一致', eng.hashFile(testHashPath) === direct);

// ---------- 5. 字典替换完整性 ----------
console.log('\n[5] 字典替换完整性');
const injectedMapMatch = js.match(/new Map\(Object\.entries\((\{[\s\S]*?\})\)\);/);
let mapOk = false;
if (injectedMapMatch) {
  try { const parsed = JSON.parse(injectedMapMatch[1]); mapOk = parsed && typeof parsed === 'object' && Object.keys(parsed).length > 1000; } catch (e) {}
}
check('注入代码中字典 JSON 完整可解析', mapOk);

// ---------- 6. 汉化状态检测（升级路径防备份污染 + 入口同源对齐） ----------
console.log('\n[6] detectHanhuaState 内容级检测');
const STATE_DIR = path.join(__dirname, '_state_test');
const mk = (rel, content) => { const p = path.join(STATE_DIR, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); return p; };
const rmState = () => fs.rmSync(STATE_DIR, { recursive: true, force: true });
rmState();

// 官方原版
mk('dist/menu.js', '"use strict";\nconst menu = Menu.getApplicationMenu();');
mk('dist/tray.js', '"use strict";\ntray.setToolTip(app.getName());');
mk('dist/main.js', '"use strict";\napp.whenReady();');
check('官方原版 → clean', eng.detectHanhuaState(STATE_DIR) === 'clean');
check('resolveMainEntry 默认 dist/main.js', eng.resolveMainEntry(STATE_DIR).replace(/\\/g, '/').endsWith('dist/main.js'));

// 旧版多点补丁
fs.rmSync(path.join(STATE_DIR, 'dist', 'menu.js'));
mk('dist/menu.js', '// ==========================================\nAntigravity Native Menu Chinese Translation\nconst translations = {};\ntranslateMenu(menu.items);');
check('旧版 menu 补丁 → legacy', eng.detectHanhuaState(STATE_DIR) === 'legacy');
fs.rmSync(path.join(STATE_DIR, 'dist', 'menu.js'));
mk('dist/tray.js', '/* --- TRAY TRANSLATION START --- */\nconst t = {};\n/* --- TRAY TRANSLATION END --- */');
check('旧版 tray 补丁 → legacy', eng.detectHanhuaState(STATE_DIR) === 'legacy');
fs.rmSync(path.join(STATE_DIR, 'dist', 'tray.js'));
mk('dist/antigravity_i18n_core.js', '// core');
check('新版单点 → new', eng.detectHanhuaState(STATE_DIR) === 'new');

// 关键回归：非默认入口（package.json.main 指向 app/main.js）时，core 必须仍被识别为 new，
// 否则已汉化包被误判 clean → hash 对比会拿汉化包覆盖官方备份
rmState();
mk('package.json', JSON.stringify({ name: 'app', main: 'app/main.js' }));
mk('app/main.js', '"use strict";');
check('resolveMainEntry 读取 package.json.main', eng.resolveMainEntry(STATE_DIR).replace(/\\/g, '/').endsWith('app/main.js'));
check('非 dist 入口 + 无 core → clean', eng.detectHanhuaState(STATE_DIR) === 'clean');
mk('app/antigravity_i18n_core.js', '// core');
check('非 dist 入口 + core 在入口同目录 → new（防备份污染）', eng.detectHanhuaState(STATE_DIR) === 'new');
rmState();

// ---------- 7. 品牌模式字典 ----------
console.log('\n[7] 品牌模式（--brand-title）');
function loadDictForBrand(mode) {
  const p = path.join(__dirname, '_brand_' + mode + '.js');
  fs.writeFileSync(p, buildMod('loadDictionary', mode));
  const d = require(p).loadDictionary();
  fs.rmSync(p, { force: true });
  return d;
}
check('english 模式：Antigravity 保持英文原样（identity 键，不进漏译池）', loadDictForBrand('english')['Antigravity'] === 'Antigravity');
check('hidden 模式：Antigravity → 空串', loadDictForBrand('hidden')['Antigravity'] === '');
check('translated 模式：Antigravity → 反重力（选项 3 生效）', loadDictForBrand('translated')['Antigravity'] === '反重力');

// ---------- 7.5 品牌模式运行期回归（hidden 空译值全链路不得被真值判断吞没） ----------
// 历史缺陷：空串译值被 `||` 链与 `if (trans)` 真值判断当作"未命中"吞掉，hidden 模式整体失效
console.log('\n[7.5] 品牌模式运行期（hidden 空译值全链路）');
{
  const hiddenDict = loadDictForBrand('hidden');
  const jsHidden = eng.generateJs(hiddenDict);
  const dom = await runEngine('<div id="hb1">Antigravity</div><div id="hb2">Save</div><input id="hb3" placeholder="Antigravity" title="Open">', jsHidden);
  const d = dom.window.document;
  check('hidden：品牌文本节点译为空串（隐藏生效）', d.getElementById('hb1').textContent === '', JSON.stringify(d.getElementById('hb1').textContent));
  check('hidden：非品牌文本翻译不受影响', d.getElementById('hb2').textContent === '保存', JSON.stringify(d.getElementById('hb2').textContent));
  check('hidden：品牌 placeholder 属性译为空串', d.getElementById('hb3').getAttribute('placeholder') === '', JSON.stringify(d.getElementById('hb3').getAttribute('placeholder')));
  check('hidden：非品牌 title 属性正常翻译', d.getElementById('hb3').getAttribute('title') === '打开', JSON.stringify(d.getElementById('hb3').getAttribute('title')));
  // setAttribute 拦截器路径：已挂载态瞬间拦截；游离态挂入后由顶层扫描兜底
  const dynBtn = d.createElement('button');
  d.body.appendChild(dynBtn);
  dynBtn.setAttribute('title', 'Antigravity');
  check('hidden：setAttribute 拦截器路径品牌译为空串', dynBtn.getAttribute('title') === '', JSON.stringify(dynBtn.getAttribute('title')));
  const dynDetached = d.createElement('button');
  dynDetached.setAttribute('title', 'Antigravity');
  d.body.appendChild(dynDetached);
  await tick();
  check('hidden：游离预设品牌属性挂载后经顶层扫描译为空串', dynDetached.getAttribute('title') === '', JSON.stringify(dynDetached.getAttribute('title')));
  // 动态新增文本节点（observer 路径）
  const late = d.createElement('div');
  late.textContent = 'Antigravity';
  d.body.appendChild(late);
  await tick();
  check('hidden：动态新增品牌文本节点译为空串', late.textContent === '', JSON.stringify(late.textContent));
  // 漏译池不得被品牌词污染
  const dump = typeof d.defaultView.__AG_DUMP_MISSING__ === 'function' ? d.defaultView.__AG_DUMP_MISSING__() : [];
  check('hidden：品牌词不进漏译采集池', !dump.includes('Antigravity'), JSON.stringify(dump.slice(0, 5)));
  // 复合标题：后段为空译值时不得残留悬挂分隔符
  d.title = 'New chat — Antigravity';
  check('hidden：复合标题空段退化为单段（无悬挂分隔符）', d.title === '新会话', JSON.stringify(d.title));
  dom.window.close();

  // 主进程路径：托盘 tooltip 与菜单标签的品牌隐藏
  const coreHidden = eng.generateI18nCoreJs(hiddenDict);
  const hook2 = { trayTip: null };
  const fakeElectron2 = {
    Menu: {
      setApplicationMenu: function () {},
      buildFromTemplate: function (t) { return { items: t }; }
    },
    Tray: function Tray() {},
    dialog: { showMessageBox: function () {}, showErrorBox: function () {} },
    Notification: null,
    BrowserWindow: function () {},
    app: { on: () => {} }
  };
  fakeElectron2.Tray.prototype.setToolTip = function (t) { hook2.trayTip = t; };
  vm.runInNewContext(coreHidden, {
    require: (m) => { if (m === 'electron') return fakeElectron2; throw new Error('module not found: ' + m); },
    module: { exports: {} },
    console: { log() {}, warn() {}, error() {} },
    Promise, Map, Object, Array, JSON, String, Proxy, Reflect, Error, setTimeout
  });
  const tr2 = new fakeElectron2.Tray();
  tr2.setToolTip('Antigravity');
  check('hidden：主进程托盘 tooltip 品牌译为空串', hook2.trayTip === '', JSON.stringify(hook2.trayTip));
  const tpl2 = fakeElectron2.Menu.buildFromTemplate([{ label: 'Antigravity' }, { label: 'Save' }]);
  check('hidden：菜单品牌标签译为空串（无助记键残留）', tpl2.items[0].label === '', JSON.stringify(tpl2.items[0].label));
  check('hidden：菜单常规标签翻译不受影响', tpl2.items[1].label === '保存', JSON.stringify(tpl2.items[1].label));
}

// ---------- 8. 清理函数 ----------
console.log('\n[8] 清理函数');
const sigBlock = '/* --- ANTIGRAVITY CHINESE LOCALIZATION START --- */\ncode();\n/* --- ANTIGRAVITY CHINESE LOCALIZATION END --- */';
const cleaned = eng.cleanJsContent('a();\n' + sigBlock + '\nb();');
check('cleanJsContent 移除签名块', !cleaned.includes('ANTIGRAVITY CHINESE LOCALIZATION') && cleaned.includes('a();') && cleaned.includes('b();'), JSON.stringify(cleaned));

const menuInjected = 'const x = 1;\n// ==========================================\ntranslateMenu(menu.items);\n// ==========================================\nconst y = 2;\n';
const menuCleaned = eng.cleanMenuJsContent(menuInjected);
check('cleanMenuJsContent 移除补丁块', !menuCleaned.includes('translateMenu(menu.items);') && menuCleaned.includes('const x = 1;') && menuCleaned.includes('const y = 2;'), JSON.stringify(menuCleaned));
const menuTrap = '// ==========================================\nconst a = 1;\n// ==========================================\nconst b = 2;\ntranslateMenu(menu.items);\nconst c = 3;\n';
const menuTrapCleaned = eng.cleanMenuJsContent(menuTrap);
check('cleanMenuJsContent 定位最近起始标记', !menuTrapCleaned.includes('translateMenu(menu.items);') && menuTrapCleaned.includes('const a = 1;') && !menuTrapCleaned.includes('const b = 2;') && menuTrapCleaned.includes('const c = 3;'), JSON.stringify(menuTrapCleaned));
check('cleanMainJsContent 移除 require', eng.cleanMainJsContent("'use strict';\nrequire('./antigravity_i18n_core.js');\napp.run();") === "'use strict';\napp.run();");

// ---------- 9. Antigravity 2.33.0 自外向内新边界、分片回滚、Session 隔离与动态规则 ----------
console.log('\n[9] Antigravity 2.33.0 DOM 边界、分片回滚、Session 隔离与动态模板');
{
  const html233 = `
    <div id="v233-lsp" data-testid="lsp-symbol-hover-card">
      <div data-testid="lsp-hover-signature"><span>Cancel</span></div>
      <div data-testid="lsp-hover-body"><span>Settings</span></div>
    </div>
    <ul>
      <li>
        <p id="v233-tr-text" data-testid="transcript-line-text">Save Settings</p>
        <button id="v233-tr-copy" aria-label="Copy transcript">Copy transcript</button>
      </li>
    </ul>
    <div id="v233-branch-wrap">
      <span id="v233-branch-pill" data-testid="branch-pill-label">Settings</span>
      <div id="v233-branch-repo" data-testid="branch-repo-label"><span>Open</span></div>
      <div data-testid="branch-option">
        <span id="v233-branch-opt-name" class="truncate">Save</span>
        <span id="v233-branch-opt-desc">No longer available</span>
      </div>
      <div id="v233-jj-prev" data-testid="jj-previous-worktree-option"><span class="truncate">Settings</span></div>
    </div>
    <div id="v233-file-hdr">
      <span id="v233-file-name" data-testid="file-title-name">Settings</span>
      <span id="v233-file-badge" data-testid="file-title-badge">Modified</span>
    </div>
    <div id="v233-auto-row">
      <div id="v233-auto-name" data-testid="automation-name">Cancel</div>
      <button id="v233-auto-start">Start Automation</button>
    </div>
    <div id="v233-browser">
      <div id="v233-url" data-testid="browser-url-display"><span>https</span><span>://</span><span>example.com</span></div>
      <span id="v233-dl-dir" data-testid="builtin-browser-download-dir-value">Downloads</span>
    </div>
    <div id="v233-quote-pill" data-testid="side-question-quote-pill"><span>Settings</span></div>
    <div id="v233-doc-chip" data-testid="user-message-document-chip"><span>Open</span></div>
    <span id="v233-ssh-lbl" data-testid="ssh-host-label"><span>SSH: Save</span></span>
    <div data-testid="ssh-connect-host-option">
      <span id="v233-ssh-host" class="truncate">Settings</span>
      <span id="v233-ssh-badge">Connected</span>
    </div>
    <span id="v233-term-cwd" data-testid="terminal-cwd-t1"><bdi>Settings</bdi></span>
    <label id="v233-gh-opt" data-testid="github-repo-option-r1"><span class="truncate">Settings</span></label>
    <div id="v233-gcp-opt" data-testid="gcp-project-combobox-option-p1"><span>Settings</span></div>
    <div id="v233-fm" data-testid="markdown-frontmatter"><dt>Settings</dt><dd>Cancel</dd></div>
    <div data-testid="artifact-card">
      <div id="v233-art-hdr" data-testid="artifact-card-header"><span>Settings</span><span class="line-clamp-3">Cancel</span></div>
      <div><button id="v233-art-btn">Open</button></div>
    </div>
    <div id="v233-coord">
      <span id="v233-coord-title" data-testid="coordinator-card-title">Settings</span>
      <div id="v233-coord-line" data-testid="coordinator-card-latest-line">Cancel</div>
      <button id="v233-coord-stop" title="Stop Subagent">Stop</button>
    </div>
    <div data-hover-card-popup="">
      <div id="v233-hc-sub" data-testid="hover-card-subtitle">Settings</div>
      <div id="v233-hc-desc" data-testid="hover-card-description">Cancel</div>
      <a id="v233-hc-link" data-testid="hover-card-link">Open</a>
    </div>
    <div id="v233-cp-title" data-testid="context-provider-hover-card-title">Settings</div>
    <div id="v233-cp-desc" data-testid="context-provider-hover-card-description">Cancel</div>
    <div data-testid="conversation-row-pinned">
      <div id="v233-conv-title" class="grow min-w-0">Settings</div>
      <button id="v233-conv-btn">Pin</button>
    </div>
    <span id="v233-subagent-count"></span>
    <div id="v233-coalesce-rollback"></div>
    <div id="v233-dyn">
      <p id="v233-d1">3 cookies</p>
      <p id="v233-d2">Delete cookies for example.com</p>
      <p id="v233-d3">The preview did not respond on port 3000.</p>
      <p id="v233-d4">Plan, 2 of 5 steps done</p>
      <p id="v233-d5">Message queued. 2 messages in queue.</p>
      <p id="v233-d6">Conflicts with "New Window" (press Enter to replace)</p>
      <p id="v233-d7">Stop the Antigravity server on devbox?</p>
      <p id="v233-d8">devbox is running server 2.32.0; this app is 2.33.0. Restart the server now?</p>
      <p id="v233-d9">Sign in to your organization for corp-box?</p>
      <p id="v233-d10">Yes, allow downloads from example.com in this conversation</p>
      <p id="v233-d11">4 tools disabled</p>
      <p id="v233-d12">Browsing Data</p>
      <p id="v233-d13">Cookies by Site</p>
      <p id="v233-d14">Keybinding Scheme</p>
      <p id="v233-d15">Bundles</p>
      <p id="v233-d16">2/5 steps</p>
      <p id="v233-d17">Show 3 more subagents</p>
      <p id="v233-d18">Model unavailable, retrying (attempt 1/3)</p>
      <p id="v233-d19">12 / 50 rows</p>
      <p id="v233-d20">Fold lines 10-25</p>
      <p id="v233-d21">devbox still runs Antigravity server 2.32.0.</p>
    </div>
  `;
  const dom233 = await runEngine(html233);
  const d = dom233.window.document;

  // 构造 subagent-node 5 分片纯文本容器："(2 subagents)"
  const subCnt = d.getElementById('v233-subagent-count');
  subCnt.appendChild(d.createTextNode('('));
  subCnt.appendChild(d.createTextNode('2'));
  subCnt.appendChild(d.createTextNode(' subagent'));
  subCnt.appendChild(d.createTextNode('s'));
  subCnt.appendChild(d.createTextNode(')'));

  // 构造纯文本分片聚合后回滚场景
  const rb = d.getElementById('v233-coalesce-rollback');
  const rb1 = d.createTextNode('No ');
  const rb2 = d.createTextNode('plugins');
  const rb3 = d.createTextNode(' yet');
  rb.appendChild(rb1);
  rb.appendChild(rb2);
  rb.appendChild(rb3);
  await tick();

  // 校验所有 2.33.0 新增硬熔断容器均完整保留原文
  check('2.33.0 硬切：lsp-symbol-hover-card 整卡免翻', d.getElementById('v233-lsp').textContent.includes('Cancel') && d.getElementById('v233-lsp').textContent.includes('Settings'));
  check('2.33.0 硬切：transcript-line-text 语音转录原文免翻', d.getElementById('v233-tr-text').textContent === 'Save Settings');
  check('2.33.0 放行：transcript 同级复制按钮正常翻译', d.getElementById('v233-tr-copy').textContent === '复制转录文本' && d.getElementById('v233-tr-copy').getAttribute('aria-label') === '复制转录文本');
  check('2.33.0 硬切：branch-pill-label 分支名免翻', d.getElementById('v233-branch-pill').textContent === 'Settings');
  check('2.33.0 硬切：branch-repo-label 仓库名免翻', d.getElementById('v233-branch-repo').textContent === 'Open');
  check('2.33.0 分层下推：branch-option 仅切内部 truncate 分支名，放行 disabledReason', d.getElementById('v233-branch-opt-name').textContent === 'Save' && d.getElementById('v233-branch-opt-desc').textContent === '已下架');
  check('2.33.0 硬切：jj-previous-worktree-option 免翻', d.getElementById('v233-jj-prev').textContent === 'Settings');
  check('2.33.0 硬切/放行：file-title-name 免翻，同级 file-title-badge 正常翻译', d.getElementById('v233-file-name').textContent === 'Settings' && d.getElementById('v233-file-badge').textContent === '已修改');
  check('2.33.0 硬切/放行：automation-name 免翻，同级按钮正常翻译', d.getElementById('v233-auto-name').textContent === 'Cancel' && d.getElementById('v233-auto-start').textContent === '启动自动化');
  check('2.33.0 硬切：browser-url-display 与 download-dir-value 免翻', d.getElementById('v233-url').textContent === 'https://example.com' && d.getElementById('v233-dl-dir').textContent === 'Downloads');
  check('2.33.0 硬切：side-question-quote-pill / user-message-document-chip 免翻', d.getElementById('v233-quote-pill').textContent === 'Settings' && d.getElementById('v233-doc-chip').textContent === 'Open');
  check('2.33.0 硬切/下推：ssh-host-label 与 ssh-connect-host-option 主机名免翻，Connected 放行', d.getElementById('v233-ssh-lbl').textContent === 'SSH: Save' && d.getElementById('v233-ssh-host').textContent === 'Settings' && d.getElementById('v233-ssh-badge').textContent === '已连接');
  check('2.33.0 硬切：terminal-cwd-* / github-repo-option-* / gcp-project-combobox-option-* / markdown-frontmatter 免翻',
    d.getElementById('v233-term-cwd').textContent === 'Settings' &&
    d.getElementById('v233-gh-opt').textContent === 'Settings' &&
    d.getElementById('v233-gcp-opt').textContent === 'Settings' &&
    d.getElementById('v233-fm').textContent === 'SettingsCancel');
  check('2.33.0 硬切/放行：artifact-card-header 免翻，同级 Open 按钮正常翻译', d.getElementById('v233-art-hdr').textContent === 'SettingsCancel' && d.getElementById('v233-art-btn').textContent === '打开');
  check('2.33.0 硬切/放行：coordinator 标题与最新行免翻，停止按钮放行', d.getElementById('v233-coord-title').textContent === 'Settings' && d.getElementById('v233-coord-line').textContent === 'Cancel' && d.getElementById('v233-coord-stop').textContent === '停止');
  check('2.33.0 硬切/放行：hover-card 副标题/描述与 context-provider 卡片免翻，链接放行',
    d.getElementById('v233-hc-sub').textContent === 'Settings' &&
    d.getElementById('v233-hc-desc').textContent === 'Cancel' &&
    d.getElementById('v233-hc-link').textContent === '打开' &&
    d.getElementById('v233-cp-title').textContent === 'Settings' &&
    d.getElementById('v233-cp-desc').textContent === 'Cancel');
  check('2.33.0 通配下推：conversation-row-pinned 标题列切割，按钮放行', d.getElementById('v233-conv-title').textContent === 'Settings' && d.getElementById('v233-conv-btn').textContent === '置顶');

  // 5 分片纯文本聚合校验
  check('2.33.0 分片聚合：subagent-node 5 分片 "(2 subagents)" → "(2 个子智能体)"', subCnt.textContent === '(2 个子智能体)', JSON.stringify(subCnt.textContent));

  // 纯文本分片回滚校验：更新为不可译文本后应完整还原各分片且无旧译文残留
  check('2.33.0 分片聚合初态：No plugins yet 已聚合翻译', /暂无/.test(rb.textContent), JSON.stringify(rb.textContent));
  rb2.nodeValue = 'CustomAlpha';
  rb3.nodeValue = ' unmatched tail';
  await tick();
  check('2.33.0 分片回滚：更新为不可译文本后无损还原 "No CustomAlpha unmatched tail"', rb.textContent === 'No CustomAlpha unmatched tail', JSON.stringify(rb.textContent));
  // 未命中文本节点带首尾空格回归：绝不把首尾空格拼接翻倍
  const wsEl = d.createElement('button');
  wsEl.appendChild(d.createTextNode(' UnmatchedPhraseXYZ '));
  d.body.appendChild(wsEl);
  await tick();
  check('2.33.0 空格保真回归：未命中文本首尾空格不翻倍且不误打 nowrap', wsEl.textContent === ' UnmatchedPhraseXYZ ' && !wsEl.hasAttribute('data-ag-i18n-nowrap'), JSON.stringify(wsEl.textContent));

  // 2.33.0 动态句式与新词条校验
  check('2.33.0 动态：3 cookies', d.getElementById('v233-d1').textContent === '3 个 Cookie', d.getElementById('v233-d1').textContent);
  check('2.33.0 动态：Delete cookies for', d.getElementById('v233-d2').textContent === '删除 example.com 的 Cookie', d.getElementById('v233-d2').textContent);
  check('2.33.0 动态：preview did not respond on port', d.getElementById('v233-d3').textContent === '预览服务未在端口 3000 上响应。', d.getElementById('v233-d3').textContent);
  check('2.33.0 动态：Plan, 2 of 5 steps done', d.getElementById('v233-d4').textContent === '计划，已完成 2 / 5 步', d.getElementById('v233-d4').textContent);
  check('2.33.0 动态：Message queued', d.getElementById('v233-d5').textContent === '消息已加入队列。队列中共有 2 条消息。', d.getElementById('v233-d5').textContent);
  check('2.33.0 动态：Conflicts with ... replace', d.getElementById('v233-d6').textContent === '与“New Window”冲突（按 Enter 替换）', d.getElementById('v233-d6').textContent);
  check('2.33.0 动态：Stop the Antigravity server on', d.getElementById('v233-d7').textContent === '是否停止 devbox 上的 Antigravity 服务？', d.getElementById('v233-d7').textContent);
  check('2.33.0 动态：server version mismatch', d.getElementById('v233-d8').textContent === 'devbox 正在运行服务端 2.32.0；当前应用版本为 2.33.0。是否立即重启服务端？', d.getElementById('v233-d8').textContent);
  check('2.33.0 动态：Sign in to your organization for', d.getElementById('v233-d9').textContent === '是否为 corp-box 登录您的组织账号？', d.getElementById('v233-d9').textContent);
  check('2.33.0 动态：Yes, allow downloads in conversation', d.getElementById('v233-d10').textContent === '是，在此会话中允许从 example.com 下载', d.getElementById('v233-d10').textContent);
  check('2.33.0 动态：4 tools disabled', d.getElementById('v233-d11').textContent === '4 个工具已禁用', d.getElementById('v233-d11').textContent);
  check('2.33.0 静态：Browsing Data / Cookies by Site / Keybinding Scheme / Bundles',
    d.getElementById('v233-d12').textContent === '浏览数据' &&
    d.getElementById('v233-d13').textContent === '按站点管理 Cookie' &&
    d.getElementById('v233-d14').textContent === '快捷键方案' &&
    d.getElementById('v233-d15').textContent === '插件包');
  check('2.33.0 动态：2/5 steps / Show 3 more subagents / Model unavailable / rows / Fold lines / still runs',
    d.getElementById('v233-d16').textContent === '2/5 步' &&
    d.getElementById('v233-d17').textContent === '显示另外 3 个子智能体' &&
    d.getElementById('v233-d18').textContent === '模型不可用，正在重试 (第 1/3 次尝试)' &&
    d.getElementById('v233-d19').textContent === '12 / 50 行' &&
    d.getElementById('v233-d20').textContent === '折叠第 10-25 行' &&
    d.getElementById('v233-d21').textContent === 'devbox 仍在运行 Antigravity 服务端 2.32.0。');

  // 流式硬熔断子树增量剪枝 + 脱树节点预清理回归：先挂载再立即卸载 + 向 markdown-root 持续写文本，不得误翻且不影响同级安全区
  const mdRoot = d.createElement('div');
  mdRoot.setAttribute('data-markdown-root', '');
  const mdSpan = d.createElement('span');
  mdSpan.textContent = 'Settings';
  mdRoot.appendChild(mdSpan);
  const safeSibling = d.createElement('div');
  safeSibling.textContent = 'Save';
  const transient = d.createElement('div');
  transient.textContent = 'Cancel';
  d.body.appendChild(mdRoot);
  d.body.appendChild(transient);
  d.body.removeChild(transient);
  d.body.appendChild(safeSibling);
  mdSpan.firstChild.nodeValue = 'Cancel';
  await tick();
  check('2.33.0 剪枝回归：熔断子树流式变更保持原文且不阻塞同级安全区翻译', mdSpan.textContent === 'Cancel' && safeSibling.textContent === '保存');

  dom233.window.close();

  // 2.33.0 SSH Host 子菜单、连接弹窗、项目选择器与连接进度回归
  {
    const htmlSsh = `
      <div id="ssh-sub-wrap">
        <div data-testid="project-selector-ssh-host-search">
          <input id="ssh-search-inp" type="text" placeholder="Search Hosts\u2026" aria-label="Search Hosts\u2026">
        </div>
        <div id="ssh-empty" class="text-sm px-2 py-2 text-muted-foreground">No hosts in ~/.ssh/config yet</div>
        <button id="ssh-conn-btn" data-testid="project-selector-connect-ssh-host"><span>Connect to SSH Host\u2026</span></button>
        <input id="rem-search-inp" type="text" placeholder="Search Remote\u2026" aria-label="Search Remote\u2026">
        <div id="rem-empty-proj">No remote projects</div>
        <div id="rem-empty-ws">No remote workspaces</div>
        <button id="hid-1">1 hidden host</button>
        <button id="hid-n">3 hidden hosts</button>
        <button id="mach-trig" data-testid="project-selector-machine-trigger-cloud">cloud</button>
      </div>
      <div data-testid="ssh-connect-dialog">
        <p id="ssh-dlg-intro">Enter [user@]host[:port], or pick a host from your SSH config.<!-- --> Then create the project in its window.</p>
        <input id="ssh-host-inp" data-testid="ssh-connect-host-input" placeholder="user@host:port" aria-label="SSH host">
        <p id="ssh-dlg-val" data-testid="ssh-connect-validation">A host can't contain spaces.</p>
        <div data-testid="ssh-config-file">
          <span id="ssh-cfg-def" data-testid="ssh-config-file-name">~/.ssh/config (default)</span>
          <span id="ssh-cfg-cust" data-testid="ssh-config-file-name" tabindex="0">work</span>
        </div>
        <div id="ssh-grp-cust" data-testid="ssh-connect-host-group-label">SSH Config (my_conf)</div>
        <p id="ssh-no-cust">No hosts in <!-- -->my_conf<!-- --> yet. Type one above.</p>
        <div id="ssh-prog-list">
          <span id="p-conn-h">Connecting to devbox\u2026</span>
          <span id="p-conn-s">Connecting to the Antigravity server on devbox\u2026</span>
          <span id="p-up-s">Uploading the Antigravity server to devbox\u2026</span>
          <span id="p-wait-i">Waiting for another window to finish installing on devbox\u2026</span>
          <span id="p-wait-a">Waiting for your answer\u2026</span>
          <span id="p-chk-h">Checking whether another host still runs your Antigravity server\u2026</span>
        </div>
      </div>
    `;
    const domSsh = await runEngine(htmlSsh);
    const sd = domSsh.window.document;
    check('2.33.0 SSH 子菜单：Search Hosts… placeholder/aria-label 翻译',
      sd.getElementById('ssh-search-inp').getAttribute('placeholder') === '搜索主机…' &&
      sd.getElementById('ssh-search-inp').getAttribute('aria-label') === '搜索主机…');
    check('2.33.0 SSH 子菜单：No hosts in ~/.ssh/config yet 翻译',
      sd.getElementById('ssh-empty').textContent === '~/.ssh/config 中暂无主机',
      JSON.stringify(sd.getElementById('ssh-empty').textContent));
    check('2.33.0 SSH 子菜单：Connect to SSH Host… 翻译',
      sd.getElementById('ssh-conn-btn').textContent === '连接到 SSH 主机…');
    check('2.33.0 同源子菜单：Search Remote… / No remote projects / No remote workspaces',
      sd.getElementById('rem-search-inp').getAttribute('placeholder') === '搜索远程项目…' &&
      sd.getElementById('rem-empty-proj').textContent === '暂无远程项目' &&
      sd.getElementById('rem-empty-ws').textContent === '暂无远程工作区');
    check('2.33.0 隐藏主机计数：1 hidden host / 3 hidden hosts',
      sd.getElementById('hid-1').textContent === '1 个隐藏的主机' &&
      sd.getElementById('hid-n').textContent === '3 个隐藏的主机',
      JSON.stringify([sd.getElementById('hid-1').textContent, sd.getElementById('hid-n').textContent]));
    check('2.33.0 硬熔断：project-selector-machine-trigger-* 主机名免翻保留 cloud',
      sd.getElementById('mach-trig').textContent === 'cloud',
      JSON.stringify(sd.getElementById('mach-trig').textContent));
    check('2.33.0 SSH 连接弹窗：默认配置名放行翻译，自定义配置名带 tabindex 硬熔断保原样',
      sd.getElementById('ssh-cfg-def').textContent === '~/.ssh/config (默认)' &&
      sd.getElementById('ssh-cfg-cust').textContent === 'work',
      JSON.stringify([sd.getElementById('ssh-cfg-def').textContent, sd.getElementById('ssh-cfg-cust').textContent]));
    check('2.33.0 SSH 连接弹窗：React 多分片提示文本与自定义配置空状态聚合翻译',
      sd.getElementById('ssh-dlg-intro').textContent === '输入 [user@]host[:port]，或从您的 SSH 配置中选择主机，然后在该主机的窗口中创建项目。' &&
      sd.getElementById('ssh-no-cust').textContent === 'my_conf 中暂无主机，请在上方手动输入。',
      JSON.stringify([sd.getElementById('ssh-dlg-intro').textContent, sd.getElementById('ssh-no-cust').textContent]));
    check('2.33.0 SSH 连接弹窗：SSH Config (my_conf) / 校验错误 / user@host:port 保留',
      sd.getElementById('ssh-grp-cust').textContent === 'SSH 配置 (my_conf)' &&
      sd.getElementById('ssh-dlg-val').textContent === '主机名不能包含空格。' &&
      sd.getElementById('ssh-host-inp').getAttribute('placeholder') === 'user@host:port' &&
      sd.getElementById('ssh-host-inp').getAttribute('aria-label') === 'SSH 主机');
    check('2.33.0 SSH 连接进度：全部进度动态提示（含无中英夹杂 Waiting for another window）',
      sd.getElementById('p-conn-h').textContent === '正在连接到 devbox…' &&
      sd.getElementById('p-conn-s').textContent === '正在连接 devbox 上的 Antigravity 服务端…' &&
      sd.getElementById('p-up-s').textContent === '正在将 Antigravity 服务端上传到 devbox…' &&
      sd.getElementById('p-wait-i').textContent === '正在等待另一个窗口在 devbox 上完成安装…' &&
      sd.getElementById('p-wait-a').textContent === '正在等待您的回复…' &&
      sd.getElementById('p-chk-h').textContent === '正在检查是否有其他主机仍在运行您的 Antigravity 服务端…',
      JSON.stringify([
        sd.getElementById('p-conn-h').textContent,
        sd.getElementById('p-conn-s').textContent,
        sd.getElementById('p-up-s').textContent,
        sd.getElementById('p-wait-i').textContent,
        sd.getElementById('p-wait-a').textContent,
        sd.getElementById('p-chk-h').textContent
      ]));
    domSsh.window.close();
  }

  // 2.33.0 主进程 Session 隔离回归：仅向 defaultSession 本地 Hub 窗口注入，跳过 webview / 内置浏览器分区 / scriptJail / about:blank
  const coreSrc233 = eng.generateI18nCoreJs();
  const defaultSess = { id: 'default' };
  const guestBrowserSess = { id: 'persist:browser-tab-1' };
  const scriptJailSess = { id: 'agy-script-jail-uuid' };
  const injectedUrls = [];
  let onWebContentsCreated = null;
  const fakeElectron233 = {
    session: { defaultSession: defaultSess },
    Menu: { setApplicationMenu() {}, buildFromTemplate(t) { return { items: t }; } },
    Tray: function Tray() {},
    dialog: { showMessageBox() {}, showErrorBox() {} },
    Notification: null,
    BrowserWindow: function () {},
    app: { on(ev, fn) { if (ev === 'web-contents-created') onWebContentsCreated = fn; } }
  };
  vm.runInNewContext(coreSrc233, {
    require: (m) => { if (m === 'electron') return fakeElectron233; throw new Error('module not found: ' + m); },
    module: { exports: {} },
    console: { log() {}, warn() {}, error() {} },
    Promise, Map, Object, Array, JSON, String, Proxy, Reflect, Error, URL, setTimeout
  });
  function fireWc(type, sess, url) {
    let domReadyCb = null;
    const wc = {
      getType: () => type,
      session: sess,
      getURL: () => url,
      on(ev, fn) { if (ev === 'dom-ready') domReadyCb = fn; },
      executeJavaScript() { injectedUrls.push(`${type}:${sess.id}:${url}`); return Promise.resolve(); }
    };
    onWebContentsCreated({}, wc);
    if (domReadyCb) domReadyCb();
  }
  fireWc('window', defaultSess, 'https://127.0.0.1:62300/');
  fireWc('window', defaultSess, 'data:text/html;charset=utf-8,<h1>HUD</h1>');
  fireWc('window', defaultSess, 'about:blank');
  fireWc('window', guestBrowserSess, 'http://localhost:3000/');
  fireWc('window', scriptJailSess, 'about:blank');
  fireWc('webview', defaultSess, 'http://127.0.0.1:8080/');
  fireWc('window', defaultSess, 'https://accounts.google.com/signin');
  check('2.33.0 主进程注入隔离：仅放行 defaultSession 本地 Hub/HUD，拦截 guest 分区/scriptJail/webview/about:blank/外部域',
    injectedUrls.length === 2 &&
    injectedUrls[0] === 'window:default:https://127.0.0.1:62300/' &&
    injectedUrls[1] === 'window:default:data:text/html;charset=utf-8,<h1>HUD</h1>',
    JSON.stringify(injectedUrls));

  // === Antigravity 2.36.0 DOM 熔断、分层下推、属性保护与动态句式全量回归 ===
  {
    const html236 = `
      <div id="root236">
        <!-- 1. CSV 查看器：外层工具栏放行，内部 csv-scroll-viewport 网格整树硬切 -->
        <div data-testid="csv-file-viewer">
          <input id="csv-filter" data-testid="csv-filter-input" placeholder="Filter rows..." aria-label="Filter rows" />
          <span id="csv-count" data-testid="csv-row-count">12 / 100 rows</span>
          <div data-testid="csv-scroll-viewport" role="grid">
            <div role="columnheader" id="csv-h1">Status</div>
            <div role="gridcell" id="csv-c1">Open</div>
            <div role="gridcell" id="csv-c2">High</div>
          </div>
        </div>
        <!-- 2. PDF 查看器：外层按钮放行，内部 pdf-text-layer 整树硬切 -->
        <div data-testid="pdf-viewport">
          <button id="pdf-dl" title="Download">Download</button>
          <div data-testid="pdf-text-layer" class="textLayer">
            <span id="pdf-t1">Open</span>
            <span id="pdf-t2">Settings</span>
          </div>
        </div>
        <!-- 3. 队友消息气泡 / AI 规划正文 / 多选题 / 步骤清单硬切 -->
        <div data-testid="teammate-message-bubble">
          <div id="tm-msg" data-testid="teammate-message-content">Continue</div>
        </div>
        <div id="plan-resp" data-testid="planner-response-text"><span>Open</span></div>
        <div id="prog-resp" data-testid="progress-update-response-text"><span>Cancel</span></div>
        <div data-testid="ask-question-card">
          <div id="aq-hdr" data-testid="ask-question-header-text">Open Settings?</div>
          <div id="aq-opt" data-testid="ask-question-option-text">Cancel</div>
          <div id="aq-ro" data-testid="ask-question-entry-readonly"><span>Open</span></div>
          <button id="aq-cancel" aria-label="Cancel questionnaire">Cancel</button>
        </div>
        <li id="step-item" data-testid="step-plan-item"><span class="truncate">Build and Cancel</span></li>
        <!-- 4. 实时语音转录与摘要：正文/人名硬切，pending 提示放行 -->
        <div id="live-u" data-testid="live-user-turn"><p>Open</p></div>
        <div id="live-a" data-testid="live-agent-turn"><p>Settings</p></div>
        <span data-testid="voice-transcript-summary">
          <span id="vts-lead" data-testid="voice-transcript-summary-lead">Open</span>
          <span id="vts-pt" data-testid="voice-transcript-summary-point"><span>Cancel</span></span>
          <span id="vts-pend" data-testid="voice-transcript-summary-pending">Loading...</span>
        </span>
        <div id="vp-name" data-testid="voice-picker-name">Open</div>
        <!-- 5. 内置浏览器下载/网页弹窗/安全面板/设备选择器/外链硬切，同级按钮放行 -->
        <div data-testid="webview-download-item">
          <span id="dl-fname" data-testid="webview-download-filename">Open</span>
          <span id="dl-badge" data-testid="webview-download-agent-badge">Agent</span>
        </div>
        <div data-testid="webview-prompt-card">
          <div id="wp-orig" data-testid="webview-prompt-origin">Open</div>
          <div id="wp-msg" data-testid="webview-prompt-message">Cancel</div>
          <button id="wp-ok" data-testid="webview-prompt-ok">OK</button>
        </div>
        <span id="url-host" data-testid="url-security-host">Open</span>
        <div id="ext-uri" data-testid="external-link-confirm-uri"><span>Open</span></div>
        <div id="cert-code" data-testid="browser-cert-error-code">Open</div>
        <button id="dev-opt" data-testid="webview-device-chooser-option">Open</button>
        <div id="ac-opt" data-testid="browser-autocomplete-option"><span>Open</span></div>
        <div id="cred-hosts" data-testid="credential-host-chips"><span>Open</span></div>
        <div id="lsp-ref" data-testid="lsp-reference-item"><span>Open</span></div>
        <div id="sess-title" data-testid="session-ref-title">Open</div>
        <div id="sess-snip" data-testid="session-ref-snippet">Cancel</div>
        <div id="sq-hdr-wrap">
          <span id="sq-prefix" data-testid="side-question-tab-header-prefix">Side Question: </span>
          <span id="sq-name" data-testid="side-question-tab-header-name">Open</span>
        </div>
        <!-- 6. 分层下推复合容器（严格自外向内，零 closest） -->
        <li data-testid="browser-site-data-site">
          <div>
            <span id="site-domain" class="truncate">Open</span>
            <span id="site-cookies">3 cookies</span>
          </div>
          <button id="site-del" aria-label="Delete cookies for example.com"></button>
        </li>
        <a data-testid="sidebar-agent-row-a1">
          <span><span id="sa-name" class="truncate">Open</span><span id="sa-st">Running</span></span>
          <span id="sa-wait" aria-label="2 waiting on you">2</span>
        </a>
        <div data-testid="feed-card-body">
          <h3 id="fc-title" class="min-w-0 truncate">Open</h3>
          <span id="fc-sub" class="truncate">Settings</span>
          <span id="fc-badge">Needs you</span>
          <p id="fc-reply" data-testid="feed-card-latest-reply">Cancel</p>
          <span id="fc-doing" data-testid="feed-card-now-doing" class="truncate">Delete</span>
          <div id="fc-prog" data-testid="feed-card-step-progress" aria-label="2 of 5 steps done">2 of 5 steps done</div>
          <div data-testid="feed-card-plan"><div id="fc-plan-name" class="truncate">Open</div><span id="fc-plan-btn">View plan</span></div>
        </div>
        <div data-testid="running-row">
          <span id="rr-title" class="text-foreground truncate">Open</span>
          <span id="rr-st">Still running</span>
          <button id="rr-stop" tooltip="Stop" title="Stop">Stop</button>
        </div>
        <span data-testid="side-question-question">
          <span id="sqq-pre" class="shrink-0">Side Question:</span>
          <span id="sqq-txt" class="truncate">Open</span>
        </span>
        <button data-testid="bottom-terminal-panel-active-shell">
          <span id="bt-shell" class="truncate font-normal">Open</span>
        </button>
        <!-- 7. 排队消息卡片：有正文被 SCOPE_USER_TURN 硬切，空消息放行 -->
        <div data-testid="queued-messages-card">
          <div data-queued-msg-id="q1">
            <div id="qm-text" data-quotable="true" class="whitespace-pre-wrap flex-1 line-clamp-2">Continue</div>
            <button id="qm-del">Delete</button>
          </div>
          <div data-queued-msg-id="q2">
            <span id="qm-empty" class="text-muted-foreground line-clamp-2">Empty message</span>
          </div>
        </div>
        <!-- 8. 权限触发命令行：翻译 Command: 前缀，保护 .font-mono 正文与自身 title -->
        <div id="ptc" data-testid="permission-trigger-command" title="Open">Command: <span id="ptc-cmd" class="font-mono">Open</span></div>
        <!-- 9. 2.36.0 新增静态文案与动态句式 -->
        <div id="dyn236">
          <span id="d-turn">Turn 2 of 5</span>
          <span id="d-qof">Question 1 of 3</span>
          <span id="d-selside">Select Sidebar Item 2</span>
          <span id="d-brcur">Branch, current: main</span>
          <span id="d-resdraft">Resume 1 comment draft</span>
          <span id="d-cplink">Copied link to Demo</span>
          <span id="d-editsq">Edit side question title: Demo</span>
          <span id="d-rmctx">Remove context from app.ts</span>
          <span id="d-failconv">Couldn't archive conversation</span>
          <span id="d-wsl">Setting up WSL: Ubuntu</span>
          <span id="d-ssh">SSH: devbox</span>
          <span id="d-reconn">Reconnecting to devbox…</span>
          <span id="d-disconn">Disconnected from devbox</span>
          <span id="d-ag-unless">Agents keep running on devbox unless its server stopped.</span>
          <span id="d-ag-keep">Agents keep running on devbox.</span>
          <span id="d-trust">Trust devbox?</span>
          <span id="d-connany">Connect to devbox anyway?</span>
          <span id="d-pass">Password for me@devbox</span>
          <span id="d-need">2 needing your input</span>
          <span id="d-plus">+4 more</span>
          <span id="d-voice">Arlo, voice 1 of 8</span>
          <span id="d-allrev">All 3 will be revoked. The plugin will ask before doing this again.</span>
          <span id="s-orch">Orchestrator</span>
          <span id="s-exec">Executor Model</span>
          <span id="s-inbox">Inbox Mode</span>
          <span id="s-nsec">Network Secret</span>
          <span id="s-pperm">Plugin permissions</span>
        </div>
      </div>
    `;
    const dom236 = await runEngine(html236);
    const d2 = dom236.window.document;
    check('2.36.0 CSV 硬切/放行：外层工具栏与行数翻译，csv-scroll-viewport 表格数据保留原文',
      d2.getElementById('csv-filter').getAttribute('placeholder') === '筛选行...' &&
      d2.getElementById('csv-count').textContent === '12 / 100 行' &&
      d2.getElementById('csv-h1').textContent === 'Status' &&
      d2.getElementById('csv-c1').textContent === 'Open' &&
      d2.getElementById('csv-c2').textContent === 'High',
      JSON.stringify([d2.getElementById('csv-filter').getAttribute('placeholder'), d2.getElementById('csv-count').textContent, d2.getElementById('csv-c1').textContent]));
    check('2.36.0 PDF 硬切/放行：外层下载按钮翻译，pdf-text-layer 文档正文保留原文',
      d2.getElementById('pdf-dl').textContent === '下载' &&
      d2.getElementById('pdf-t1').textContent === 'Open' &&
      d2.getElementById('pdf-t2').textContent === 'Settings');
    check('2.36.0 队友消息/AI 规划/多选题/步骤清单硬切，同级取消按钮放行',
      d2.getElementById('tm-msg').textContent === 'Continue' &&
      d2.getElementById('plan-resp').textContent === 'Open' &&
      d2.getElementById('prog-resp').textContent === 'Cancel' &&
      d2.getElementById('aq-hdr').textContent === 'Open Settings?' &&
      d2.getElementById('aq-opt').textContent === 'Cancel' &&
      d2.getElementById('aq-ro').textContent === 'Open' &&
      d2.getElementById('aq-cancel').textContent === '取消' &&
      d2.getElementById('aq-cancel').getAttribute('aria-label') === '取消问卷' &&
      d2.getElementById('step-item').textContent === 'Build and Cancel');
    check('2.36.0 实时语音与摘要硬切：正文与人名免翻，pending 状态放行',
      d2.getElementById('live-u').textContent === 'Open' &&
      d2.getElementById('live-a').textContent === 'Settings' &&
      d2.getElementById('vts-lead').textContent === 'Open' &&
      d2.getElementById('vts-pt').textContent === 'Cancel' &&
      d2.getElementById('vts-pend').textContent === '正在加载...' &&
      d2.getElementById('vp-name').textContent === 'Open');
    check('2.36.0 内置浏览器/凭据/LSP/会话引用/侧栏追问标题硬切，同级 UI 放行',
      d2.getElementById('dl-fname').textContent === 'Open' &&
      d2.getElementById('dl-badge').textContent === '智能体' &&
      d2.getElementById('wp-orig').textContent === 'Open' &&
      d2.getElementById('wp-msg').textContent === 'Cancel' &&
      d2.getElementById('wp-ok').textContent === '确定' &&
      d2.getElementById('url-host').textContent === 'Open' &&
      d2.getElementById('ext-uri').textContent === 'Open' &&
      d2.getElementById('cert-code').textContent === 'Open' &&
      d2.getElementById('dev-opt').textContent === 'Open' &&
      d2.getElementById('ac-opt').textContent === 'Open' &&
      d2.getElementById('cred-hosts').textContent === 'Open' &&
      d2.getElementById('lsp-ref').textContent === 'Open' &&
      d2.getElementById('sess-title').textContent === 'Open' &&
      d2.getElementById('sess-snip').textContent === 'Cancel' &&
      d2.getElementById('sq-prefix').textContent === '侧栏追问： ' &&
      d2.getElementById('sq-name').textContent === 'Open',
      JSON.stringify([d2.getElementById('sq-prefix').textContent, d2.getElementById('dl-badge').textContent]));
    check('2.36.0 分层下推：browser-site-data-site / sidebar-agent-row / feed-card-body / running-row / side-question-question / active-shell',
      d2.getElementById('site-domain').textContent === 'Open' &&
      d2.getElementById('site-cookies').textContent === '3 个 Cookie' &&
      d2.getElementById('site-del').getAttribute('aria-label') === '删除 example.com 的 Cookie' &&
      d2.getElementById('sa-name').textContent === 'Open' &&
      d2.getElementById('sa-st').textContent === '正在运行' &&
      d2.getElementById('sa-wait').getAttribute('aria-label') === '2 项等待您处理' &&
      d2.getElementById('fc-title').textContent === 'Open' &&
      d2.getElementById('fc-sub').textContent === 'Settings' &&
      d2.getElementById('fc-badge').textContent === '需要您处理' &&
      d2.getElementById('fc-reply').textContent === 'Cancel' &&
      d2.getElementById('fc-doing').textContent === 'Delete' &&
      d2.getElementById('fc-prog').textContent === '已完成 2 / 5 步' &&
      d2.getElementById('fc-plan-name').textContent === 'Open' &&
      d2.getElementById('fc-plan-btn').textContent === '查看计划' &&
      d2.getElementById('rr-title').textContent === 'Open' &&
      d2.getElementById('rr-st').textContent === '仍在运行' &&
      d2.getElementById('rr-stop').textContent === '停止' &&
      d2.getElementById('sqq-pre').textContent === '侧栏追问：' &&
      d2.getElementById('sqq-txt').textContent === 'Open' &&
      d2.getElementById('bt-shell').textContent === 'Open',
      JSON.stringify([
        d2.getElementById('site-cookies').textContent,
        d2.getElementById('fc-badge').textContent,
        d2.getElementById('fc-prog').textContent,
        d2.getElementById('sqq-pre').textContent
      ]));
    check('2.36.0 排队消息下推：用户排队文本被 SCOPE_USER_TURN 硬切，空消息与删除按钮放行',
      d2.getElementById('qm-text').textContent === 'Continue' &&
      d2.getElementById('qm-del').textContent === '删除' &&
      d2.getElementById('qm-empty').textContent === '空消息',
      JSON.stringify([d2.getElementById('qm-text').textContent, d2.getElementById('qm-empty').textContent]));
    // 动态属性赋值验证：permission-trigger-command 的 title 不被翻译，.font-mono 命令免翻
    const ptcEl = d2.getElementById('ptc');
    ptcEl.setAttribute('title', 'Cancel');
    const ptcAfterSetAttr = ptcEl.getAttribute('title');
    ptcEl.title = 'Settings';
    const ptcAfterProp = ptcEl.title;
    check('2.36.0 permission-trigger-command：翻译前缀、硬切 .font-mono 命令且保护自身 title（静态+动态）',
      ptcEl.firstChild.nodeValue === '执行命令： ' &&
      d2.getElementById('ptc-cmd').textContent === 'Open' &&
      ptcAfterSetAttr === 'Cancel' &&
      ptcAfterProp === 'Settings',
      JSON.stringify([ptcEl.firstChild.nodeValue, d2.getElementById('ptc-cmd').textContent, ptcAfterSetAttr, ptcAfterProp]));
    check('2.36.0 动态句式全量验证（含 unless 长句不被短句抢先吞掉）',
      d2.getElementById('d-turn').textContent === '第 2 / 5 轮' &&
      d2.getElementById('d-qof').textContent === '第 1 / 3 个问题' &&
      d2.getElementById('d-selside').textContent === '选择侧边栏第 2 项' &&
      d2.getElementById('d-brcur').textContent === '分支，当前：main' &&
      d2.getElementById('d-resdraft').textContent === '继续编辑 1 份批注草稿' &&
      d2.getElementById('d-cplink').textContent === '已复制链接：Demo' &&
      d2.getElementById('d-editsq').textContent === '编辑侧栏追问标题：Demo' &&
      d2.getElementById('d-rmctx').textContent === '移除来自 app.ts 的上下文' &&
      d2.getElementById('d-failconv').textContent === '无法归档会话' &&
      d2.getElementById('d-wsl').textContent === '正在配置 WSL：Ubuntu' &&
      d2.getElementById('d-ssh').textContent === 'SSH：devbox' &&
      d2.getElementById('d-reconn').textContent === '正在重新连接到 devbox…' &&
      d2.getElementById('d-disconn').textContent === '已与 devbox 断开连接' &&
      d2.getElementById('d-ag-unless').textContent === '除非服务端停止，否则智能体仍会在 devbox 上继续运行。' &&
      d2.getElementById('d-ag-keep').textContent === '智能体仍在 devbox 上继续运行。' &&
      d2.getElementById('d-trust').textContent === '是否信任 devbox？' &&
      d2.getElementById('d-connany').textContent === '是否仍要连接到 devbox？' &&
      d2.getElementById('d-pass').textContent === 'me@devbox 的密码' &&
      d2.getElementById('d-need').textContent === '2 项需要您的输入' &&
      d2.getElementById('d-plus').textContent === '还有 +4 项' &&
      d2.getElementById('d-voice').textContent === 'Arlo，第 1 / 8 种语音' &&
      d2.getElementById('d-allrev').textContent === '全部 3 项权限将被撤销。下次执行此操作前插件将重新询问。',
      JSON.stringify([
        d2.getElementById('d-ag-unless').textContent,
        d2.getElementById('d-ag-keep').textContent,
        d2.getElementById('d-pass').textContent,
        d2.getElementById('d-voice').textContent
      ]));
    check('2.36.0 静态字典新增词条验证（编排器/收件箱模式/网络密钥/插件权限）',
      d2.getElementById('s-orch').textContent === '编排器' &&
      d2.getElementById('s-exec').textContent === '执行器模型' &&
      d2.getElementById('s-inbox').textContent === '收件箱模式' &&
      d2.getElementById('s-nsec').textContent === '网络密钥' &&
      d2.getElementById('s-pperm').textContent === '插件权限');
    dom236.window.close();

    // 2.37.0 新增 DOM 隔离边界、分层下推与动态句式全量回归
    const html237 = `
      <div id="ag237">
        <!-- 1. 实时会话思维链：外层折叠按钮放行，内层正文硬熔断 -->
        <div data-testid="session-live-thinking">
          <button id="slt-btn">Thinking...</button>
          <div id="slt-body" data-testid="session-live-thinking-body">Open Settings and Cancel</div>
        </div>
        <!-- 2. 引用消息、回应者、插件作者/标题、Sidecar 项目链接、GitHub 深链、实体芯片、密钥标签、语音气泡、导航分组标题 -->
        <button id="smq" data-testid="session-message-quote-block"><span>Open</span><span>Cancel</span></button>
        <div id="srr" data-testid="session-reaction-reactor-row"><span>Open</span></div>
        <dl><dt id="pfa-dt">Developer</dt><dd id="pfa-dd" data-testid="plugin-detail-footer-author">Open</dd></dl>
        <span id="pvt" data-testid="plugin-view-title-bar-title">Settings</span>
        <span id="mpvt" data-testid="mobile-plugin-view-title">Open</span>
        <span id="cvpt" data-testid="custom-view-pane-title">Cancel</span>
        <span id="spl" data-testid="sidecar-project-link">Open</span>
        <div id="ghdl" data-testid="github-hover-deep-link-target">Delete</div>
        <a id="epill" data-testid="entity-pill">Settings</a>
        <span id="capill" data-testid="credential-auth-pill">Open</span>
        <span id="cppill" data-testid="credential-plugin-pill">Plugin: Cancel</span>
        <div id="vum" data-testid="voice-user-message">Open</div>
        <div id="vam" data-testid="voice-agent-message">Continue</div>
        <button data-testid="conversation-navigator-group-card-header">
          <span id="nav-titled" data-titled="true">Open</span>
          <span id="nav-meta">3 replies</span>
        </button>
        <!-- 3. 2.37.0 分层下推容器：截断内容硬熔断，外层 UI 放行 -->
        <div data-testid="feed-card-gdoc">
          <div id="gdoc-title" class="truncate">Open</div>
          <button id="gdoc-open">Open doc</button>
        </div>
        <div data-testid="cloud-trigger-row">
          <span id="ctr-name" class="text-foreground truncate">Open</span>
          <span id="ctr-status">Triggered</span>
        </div>
        <div data-testid="bottom-terminal-panel-row-t1">
          <button id="btpr-name" class="truncate">Open</button>
          <button id="btpr-del" aria-label="Delete">Delete</button>
        </div>
        <div data-testid="overview-terminal-t1">
          <span id="ot-title" class="truncate">Settings</span>
          <span id="ot-st">Running</span>
        </div>
        <!-- 3.5 精细化硬熔断验证：文件预览器自动换行/非换行/RTL、Diff 裸行与 searchbox/textbox 区分 -->
        <div class="file-viewer-root">
          <!-- 自动换行态：+ 在 .line-content 内，折叠按钮在 code-gutter 内 -->
          <div class="code-line">
            <div data-testid="code-gutter" class="line-number font-mono">
              <button id="fv-fold" data-testid="fold-toggle-18" aria-label="Fold code block" title="Fold lines 19-29">v</button>
              19
            </div>
            <div class="line-content relative flex-grow flex items-center whitespace-pre-wrap">
              <button id="fv-wrap-plus" data-testid="gutter-comment-button" title="Add inline comment">+</button>
              <div data-line-tokens=""><span id="fv-code-1">Open</span><span id="fv-code-2">Cancel</span></div>
              <button id="fv-folded-badge" data-testid="folded-badge-18" title="Unfold lines 19-29">... 10 lines</button>
            </div>
          </div>
          <!-- 非换行 + RTL 态：+ 在 code-gutter 内，[data-line-tokens] 在 div[dir="rtl"] 下 -->
          <div class="code-line">
            <div data-testid="code-gutter" class="line-number font-mono">
              20
              <button id="fv-nowrap-plus" data-testid="gutter-comment-button" title="Add inline comment">+</button>
            </div>
            <div class="line-content relative flex-grow flex items-center whitespace-pre">
              <div dir="rtl">
                <span data-line-tokens="" dir="rtl"><span id="fv-rtl-code">Settings</span></span>
                <button id="fv-rtl-badge" data-testid="folded-badge-20" title="Unfold lines 21-25">... 4 lines</button>
              </div>
            </div>
          </div>
        </div>
        <!-- 非文件预览器的裸 .line-content 与 .line-number 依然 100% 硬熔断 -->
        <div class="code-line">
          <div id="raw-lnum" class="line-number">Open</div>
          <div id="diff-lcnt" class="line-content group/line overflow-y-clip">Cancel</div>
          <div id="raw-lcnt" class="line-content whitespace-pre-wrap"><span>Delete</span></div>
        </div>
        <!-- role="searchbox"/"textbox" 精细区分：原生 input 仅翻属性，富文本 div 全切 -->
        <input id="chat-search" type="text" role="searchbox" data-testid="agent-remote-session-search-input" aria-label="Search messages in this chat" placeholder="Search messages…" value="Open" />
        <div id="rich-tb" role="textbox" aria-label="Open">Cancel</div>
        <div id="rich-ce" contenteditable="true" aria-label="Settings">Delete</div>
        <!-- 4. 2.37.0 新增动态句式与静态词条 -->
        <div id="dyn237">
          <button id="d237-goturn" aria-label="Go to turn 2 of 5">Go to turn 2 of 5</button>
          <span id="d237-dl">Downloads, 42% complete</span>
          <span id="d237-sub">Show 3 more subagents</span>
          <span id="d237-side">Show in Sidebar (2/5)</span>
          <span id="d237-move">Move this conversation to "Demo"?</span>
          <span id="d237-rm">Remove this conversation from its workspace?</span>
          <span id="d237-relaunch">Relaunch Antigravity to finish Screen Recording.</span>
          <span id="d237-trans">Retrying transcription (attempt 2)…</span>
          <span id="d237-reset">Reset 4 overrides</span>
          <span id="d237-push">Push 2 commits to main</span>
          <span id="d237-conn">Connect an account for Gmail so the agent can run automations.</span>
          <span id="d237-noconn">No connectors match “foo”</span>
          <span id="d237-ontop">On top of those defaults, Figma requests the access below.</span>
          <span id="d237-looser">These plugins in DemoPack may have looser code review. Review their contents before adding the bundle.</span>
          <span id="d237-delm">This deletes MyApp (12 MB) from your machine. You can't undo this.</span>
          <span id="d237-updc">You have 2 conversations in progress. Updating will cancel them and you'll need to manually restart them.</span>
          <span id="d237-updi">You have 1 conversation in progress. Updating will interrupt them, and they will automatically resume once the update completes.</span>
          <span id="d237-skip">Skip (S), Skip All (A)</span>
          <span id="d237-cancelq">Cancel Questionnaire and Stop the Agent (Esc)</span>
          <span id="d237-vsp">Voice speed, 1.5x</span>
          <span id="d237-stopsrv">Stop the Antigravity server on devbox?</span>
          <span id="d237-notconn">Not connected to devbox</span>
          <span id="d237-mic">Allow devbox to use your microphone?</span>
          <span id="d237-orgsign">Sign in to your organization for devbox?</span>
          <span id="d237-finsign">Finish this sign-in on devbox?</span>
          <span id="d237-wslgone">The WSL distro "Ubuntu" is no longer installed.</span>
          <span id="d237-quiet">3 agents working quietly in the background. Anything that needs your input will show up here.</span>
          <span id="d237-invf">2 folders in this project could not be loaded because their locations are invalid.</span>
          <span id="d237-rep">4 replies</span>
          <span id="d237-acc">2 accounts</span>
          <span id="d237-rows">10 rows</span>
          <span id="d237-tasks">2 tasks running</span>
          <span id="d237-tools">5 tools enabled</span>
          <span id="d237-psteps">(3 steps)</span>
          <span id="d237-plusall">+2 more (Show all)</span>
          <span id="d237-orgman">DemoBundle. Managed by your organization. Disabling the bundle turns off its plugins.</span>
          <span id="d237-notfind">example.com could not find the requested page.</span>
          <span id="d237-tok">Input: 1,200 tokens</span>
          <span id="d237-line">Line 10 → 25</span>
          <span id="s237-effort">Thinking effort</span>
          <span id="s237-canvas">Canvas · written by your Chief of Staff · display only</span>
          <span id="s237-mark">Mark done</span>
          <span id="s237-aprun">Approve & run</span>
          <span id="s237-dict">Dictation languages</span>
          <span id="s237-nsecs">Network secrets</span>
        </div>
      </div>
    `;
    const dom237 = await runEngine(html237);
    const d3 = dom237.window.document;
    check('2.37.0 实时会话思维链：外层折叠按钮翻译，session-live-thinking-body 正文硬熔断',
      d3.getElementById('slt-btn').textContent === '正在深入思考...' &&
      d3.getElementById('slt-body').textContent === 'Open Settings and Cancel',
      JSON.stringify([d3.getElementById('slt-btn').textContent, d3.getElementById('slt-body').textContent]));
    check('2.37.0 新增单层原子硬熔断容器零泄漏且外层/同级 UI 正常翻译',
      d3.getElementById('smq').textContent === 'OpenCancel' &&
      d3.getElementById('srr').textContent === 'Open' &&
      d3.getElementById('pfa-dt').textContent === '开发者' &&
      d3.getElementById('pfa-dd').textContent === 'Open' &&
      d3.getElementById('pvt').textContent === 'Settings' &&
      d3.getElementById('mpvt').textContent === 'Open' &&
      d3.getElementById('cvpt').textContent === 'Cancel' &&
      d3.getElementById('spl').textContent === 'Open' &&
      d3.getElementById('ghdl').textContent === 'Delete' &&
      d3.getElementById('epill').textContent === 'Settings' &&
      d3.getElementById('capill').textContent === 'Open' &&
      d3.getElementById('cppill').textContent === '插件：Cancel' &&
      d3.getElementById('vum').textContent === 'Open' &&
      d3.getElementById('vam').textContent === 'Continue' &&
      d3.getElementById('nav-titled').textContent === 'Open' &&
      d3.getElementById('nav-meta').textContent === '3 条回复',
      JSON.stringify([d3.getElementById('pfa-dt').textContent, d3.getElementById('nav-titled').textContent, d3.getElementById('nav-meta').textContent]));
    check('2.37.0 新增分层下推容器：隔离截断名称，放行外层按钮与状态',
      d3.getElementById('gdoc-title').textContent === 'Open' &&
      d3.getElementById('gdoc-open').textContent === '打开文档' &&
      d3.getElementById('ctr-name').textContent === 'Open' &&
      d3.getElementById('ctr-status').textContent === '已触发' &&
      d3.getElementById('btpr-name').textContent === 'Open' &&
      d3.getElementById('btpr-del').textContent === '删除' &&
      d3.getElementById('btpr-del').getAttribute('aria-label') === '删除' &&
      d3.getElementById('ot-title').textContent === 'Settings' &&
      d3.getElementById('ot-st').textContent === '正在运行',
      JSON.stringify([d3.getElementById('gdoc-open').textContent, d3.getElementById('ctr-status').textContent, d3.getElementById('ot-st').textContent]));
    check('2.37.0 精细化硬熔断：文件预览器蓝色 + 评论按钮/折叠箭头/折叠徽章正常翻译且代码正文零泄漏',
      d3.getElementById('fv-fold').getAttribute('aria-label') === '折叠代码块' &&
      d3.getElementById('fv-fold').getAttribute('title') === '折叠第 19-29 行' &&
      d3.getElementById('fv-wrap-plus').getAttribute('title') === '添加行内评论' &&
      d3.getElementById('fv-nowrap-plus').getAttribute('title') === '添加行内评论' &&
      d3.getElementById('fv-code-1').textContent === 'Open' &&
      d3.getElementById('fv-code-2').textContent === 'Cancel' &&
      d3.getElementById('fv-folded-badge').textContent === '... 10 行' &&
      d3.getElementById('fv-folded-badge').getAttribute('title') === '展开第 19-29 行' &&
      d3.getElementById('fv-rtl-code').textContent === 'Settings' &&
      d3.getElementById('fv-rtl-badge').textContent === '... 4 行' &&
      d3.getElementById('raw-lnum').textContent === 'Open' &&
      d3.getElementById('diff-lcnt').textContent === 'Cancel' &&
      d3.getElementById('raw-lcnt').textContent === 'Delete',
      JSON.stringify([
        d3.getElementById('fv-wrap-plus').getAttribute('title'),
        d3.getElementById('fv-nowrap-plus').getAttribute('title'),
        d3.getElementById('fv-folded-badge').textContent,
        d3.getElementById('fv-code-1').textContent,
        d3.getElementById('diff-lcnt').textContent
      ]));
    check('2.37.0 精细化硬熔断：原生 input[role=searchbox] 放行 placeholder/aria-label 而不碰 value，富文本 textbox/contenteditable 全切',
      d3.getElementById('chat-search').getAttribute('placeholder') === '搜索消息…' &&
      d3.getElementById('chat-search').getAttribute('aria-label') === '搜索此聊天中的消息' &&
      d3.getElementById('chat-search').value === 'Open' &&
      d3.getElementById('rich-tb').getAttribute('aria-label') === 'Open' &&
      d3.getElementById('rich-tb').textContent === 'Cancel' &&
      d3.getElementById('rich-ce').getAttribute('aria-label') === 'Settings' &&
      d3.getElementById('rich-ce').textContent === 'Delete',
      JSON.stringify([
        d3.getElementById('chat-search').getAttribute('placeholder'),
        d3.getElementById('chat-search').getAttribute('aria-label'),
        d3.getElementById('rich-tb').getAttribute('aria-label')
      ]));
    // 动态场景验证：点击折叠按钮动态切换 title（setAttribute 拦截器自顶向下通路放行）与虚拟列表滚动追加新行
    const foldBtn = d3.getElementById('fv-fold');
    foldBtn.setAttribute('title', 'Unfold lines 19-29');
    foldBtn.setAttribute('aria-label', 'Unfold code block');
    const dynRow = d3.createElement('div');
    dynRow.className = 'code-line';
    dynRow.innerHTML = '<div data-testid="code-gutter" class="line-number font-mono">21</div><div class="line-content relative flex-grow"><button id="fv-dyn-plus" data-testid="gutter-comment-button" title="Add inline comment">+</button><div data-line-tokens=""><span id="fv-dyn-code">Open</span></div></div>';
    d3.querySelector('.file-viewer-root').appendChild(dynRow);
    await new Promise(r => setTimeout(r, 30));
    check('2.37.0 精细化硬熔断（动态场景）：折叠按钮属性即时重译，虚拟滚动新增行蓝色 + 正常翻译且代码免翻',
      foldBtn.getAttribute('title') === '展开第 19-29 行' &&
      foldBtn.getAttribute('aria-label') === '展开代码块' &&
      d3.getElementById('fv-dyn-plus').getAttribute('title') === '添加行内评论' &&
      d3.getElementById('fv-dyn-code').textContent === 'Open',
      JSON.stringify([
        foldBtn.getAttribute('title'),
        d3.getElementById('fv-dyn-plus').getAttribute('title'),
        d3.getElementById('fv-dyn-code').textContent
      ]));
    check('2.37.0 新增动态句式全量验证（含组织登录不被 Sign in to 抢先吞掉）',
      d3.getElementById('d237-goturn').textContent === '跳转到第 2 / 5 轮' &&
      d3.getElementById('d237-goturn').getAttribute('aria-label') === '跳转到第 2 / 5 轮' &&
      d3.getElementById('d237-dl').textContent === '下载进度，已完成 42%' &&
      d3.getElementById('d237-sub').textContent === '显示另外 3 个子智能体' &&
      d3.getElementById('d237-side').textContent === '在侧边栏中显示 (2/5)' &&
      d3.getElementById('d237-move').textContent === '要将此会话移动到“Demo”吗？' &&
      d3.getElementById('d237-rm').textContent === '要将此会话从其工作区中移除吗？' &&
      d3.getElementById('d237-relaunch').textContent === '重新启动 Antigravity 以完成屏幕录制权限配置。' &&
      d3.getElementById('d237-trans').textContent === '正在重试转录（第 2 次尝试）…' &&
      d3.getElementById('d237-reset').textContent === '重置 4 项覆盖设置' &&
      d3.getElementById('d237-push').textContent === '将 2 个提交推送到 main' &&
      d3.getElementById('d237-conn').textContent === '为 Gmail 连接账号，以便智能体运行自动化任务。' &&
      d3.getElementById('d237-noconn').textContent === '没有匹配“foo”的连接器' &&
      d3.getElementById('d237-ontop').textContent === '在默认权限之外，Figma 还请求以下访问权限。' &&
      d3.getElementById('d237-looser').textContent === 'DemoPack 中的这些插件代码审查可能较宽松。添加插件包前请先检查其内容。' &&
      d3.getElementById('d237-delm').textContent === '这将从您的计算机中删除 MyApp（12 MB）。此操作无法撤销。' &&
      d3.getElementById('d237-updc').textContent === '您有 2 个进行中的会话。更新将取消这些会话，您需要手动重新启动它们。' &&
      d3.getElementById('d237-updi').textContent === '您有 1 个进行中的会话。更新将中断这些会话，更新完成后将自动恢复。' &&
      d3.getElementById('d237-skip').textContent === '跳过 (S)，全部跳过 (A)' &&
      d3.getElementById('d237-cancelq').textContent === '取消问卷并停止智能体 (Esc)' &&
      d3.getElementById('d237-vsp').textContent === '语速，1.5x' &&
      d3.getElementById('d237-stopsrv').textContent === '是否停止 devbox 上的 Antigravity 服务？' &&
      d3.getElementById('d237-notconn').textContent === '未连接到 devbox' &&
      d3.getElementById('d237-mic').textContent === '是否允许 devbox 使用您的麦克风？' &&
      d3.getElementById('d237-orgsign').textContent === '是否为 devbox 登录您的组织账号？' &&
      d3.getElementById('d237-finsign').textContent === '是否在 devbox 上完成此次登录？' &&
      d3.getElementById('d237-wslgone').textContent === 'WSL 发行版 "Ubuntu" 已不再安装在系统中。' &&
      d3.getElementById('d237-quiet').textContent === '3 个智能体正在后台静默运行。任何需要您输入的事项都会显示在这里。' &&
      d3.getElementById('d237-invf').textContent === '此项目中有 2 个文件夹因位置无效而无法加载。' &&
      d3.getElementById('d237-rep').textContent === '4 条回复' &&
      d3.getElementById('d237-acc').textContent === '2 个账号' &&
      d3.getElementById('d237-rows').textContent === '10 行' &&
      d3.getElementById('d237-tasks').textContent === '2 个任务正在运行' &&
      d3.getElementById('d237-tools').textContent === '5 个工具已启用' &&
      d3.getElementById('d237-psteps').textContent === '(3 步)' &&
      d3.getElementById('d237-plusall').textContent === '还有 +2 项（显示全部）' &&
      d3.getElementById('d237-orgman').textContent === 'DemoBundle。由您的组织管理。禁用该插件包将关闭其包含的所有插件。' &&
      d3.getElementById('d237-notfind').textContent === 'example.com 未找到请求的页面。' &&
      d3.getElementById('d237-tok').textContent === 'Input：1,200 tokens' &&
      d3.getElementById('d237-line').textContent === '第 10 行 → 第 25 行',
      JSON.stringify([
        d3.getElementById('d237-orgsign').textContent,
        d3.getElementById('d237-tok').textContent,
        d3.getElementById('d237-orgman').textContent,
        d3.getElementById('d237-line').textContent
      ]));
    check('2.37.0 静态字典核心新功能词条验证（思考深度/幕僚长画布/听写语言/网络密钥）',
      d3.getElementById('s237-effort').textContent === '思考深度' &&
      d3.getElementById('s237-canvas').textContent === '画布 · 由您的幕僚长编写 · 仅展示' &&
      d3.getElementById('s237-mark').textContent === '标记完成' &&
      d3.getElementById('s237-aprun').textContent === '批准并运行' &&
      d3.getElementById('s237-dict').textContent === '听写语言' &&
      d3.getElementById('s237-nsecs').textContent === '网络密钥');
    dom237.window.close();
  }
}

fs.rmSync(ASAR_DIR, { recursive: true, force: true });
fs.rmSync(MOD_PATH, { force: true });

console.log('\n========== 结果: ' + pass + ' 通过, ' + fail + ' 失败 ==========');
process.exit(fail ? 1 : 0);

})().catch(e => { console.error('测试套件异常:', e); process.exit(1); });
