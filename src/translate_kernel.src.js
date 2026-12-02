/*
 * Antigravity 共享翻译内核（渲染层与主进程同源）
 * 宿主在生成时注入字典 JSON 与引擎版本号，请勿直接运行本文件。
 */
const AG_I18N_VERSION = '__AG_I18N_VERSION__';

    const rawMap = new Map(Object.entries(DICT_PLACEHOLDER));

    // 归一化前置探测：无弯引号、无非空格空白、无连续空白、无首尾空白时归一化为恒等变换，
    // 直接返回原串跳过 3 次 replace + trim 的完整正则链（高频路径每文本节点执行）
    const NEEDS_NORM_RE = /[\u2018\u2019\u201C\u201D]|[^\S ]|\s\s|^\s|\s$/;
    function norm(s) {
        if (!s || typeof s !== 'string') return '';
        if (!NEEDS_NORM_RE.test(s)) return s;
        return s.replace(/\s+/g, ' ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').trim();
    }

    // 建表时同步归一化字典键（包含多行换行与弯引号键），与 lookup/lookupExact 的 norm(s) 严格对齐
    const map = new Map();
    const lowerMap = new Map();
    for (const [k, v] of rawMap.entries()) {
        const nk = norm(k);
        if (!nk) continue;
        map.set(nk, v);
        lowerMap.set(nk.toLowerCase(), v);
    }

    function lookup(s) {
        if (!s) return null;
        const n = norm(s);
        if (!n) return null;
        // 用 has 显式区分"未命中"与"空串译值"：品牌隐藏（--brand-title hidden）模式注入空译值，
        // 不能被真值判断吞掉，否则隐藏功能在运行期整体失效
        if (map.has(n)) return map.get(n);
        const lower = n.toLowerCase();
        if (lowerMap.has(lower)) return lowerMap.get(lower);
        return null;
    }

    // 精确表直查（跳过内部 norm 与 lowerMap）：供渲染层文本节点热路径做字典精确前置命中。
    // 仅信任大小写敏感的精确键，大小写不敏感回退留在代码特征守卫之后
    function lookupExact(n) {
        if (!n) return null;
        if (map.has(n)) return map.get(n);
        return null;
    }

    function unitToCn(unit) {
        if (!unit) return '';
        const u = unit.toLowerCase();
        if (u === 's') return '秒';
        if (u === 'm') return '分钟';
        if (u === 'h') return '小时';
        if (u === 'd') return '天';
        if (u === 'w') return '周';
        if (u === 'mo') return '月';
        if (u === 'yr') return '年';
        return unit;
    }

    // 紧凑多段时长换算：将 "30s"、"1m 22s"、"2h 5m" 等分段转换为中文
    function translateCompactDuration(str) {
        return String(str || '').trim()
            .replace(/(\d+)\s*(yr|mo|w|d|h|m|s)\b/gi, (_, n, u) => n + ' ' + unitToCn(u))
            .replace(/\s+/g, ' ');
    }

    // 常见无扩展名技术文件名白名单：仅供 Reading/Read/Editing/Analyzing 安全放行，避免误翻英文长短语
    const EXTENSIONLESS_FILE_NAMES = new Set([
        'version', 'makefile', 'dockerfile', 'gemfile', 'procfile', 'rakefile',
        'license', 'readme', 'changelog', 'contributors', 'authors', 'cmakelists',
        'jenkinsfile', 'vagrantfile', 'podfile', 'brewfile', 'fastfile', 'cname', 'hosts'
    ]);

    function isLikelyFileTarget(target) {
        if (!target || /\s/.test(target)) return false;
        if (/[a-zA-Z0-9_\-./\\]+\.[a-zA-Z0-9_]+$/.test(target)) return true;
        if (/[\\/]/.test(target)) return true;
        return EXTENSIONLESS_FILE_NAMES.has(target.toLowerCase());
    }

    function translateActionLabel(action) {
        const clean = (action || '').trim();
        return lookup(clean) || translateDynamicText(clean, clean) || clean;
    }

    // 时间段换算：把 "2 hours 30 minutes" 之类的英文时长统一换算为中文（供刷新倒计时与额度提示共用）
    function translateTimeSpan(timeStr) {
        return String(timeStr || '').trim()
            .replace(/(\d+)\s*days?/gi, '$1 天')
            .replace(/(\d+)\s*hours?/gi, '$1 小时')
            .replace(/(\d+)\s*minutes?/gi, '$1 分钟')
            .replace(/(\d+)\s*seconds?/gi, '$1 秒')
            .replace(/,\s*/g, ' ')
            .replace(/\s+/g, ' ');
    }

    // 重置倒计时换算：供 "Resets in 6d 21h" 与 "<配额>, resets in 6d 21h" 复合文案复用
    function translateResetDuration(durStr) {
        const s = String(durStr || '').trim();
        if (/^<1m$/i.test(s)) return '不到 1 分钟后重置';
        const m = s.match(/^(?:(\d+)\s*d)?\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?$/i);
        if (m && (m[1] || m[2] || m[3])) {
            let timeStr = '';
            if (m[1]) timeStr += m[1] + '天';
            if (m[2]) timeStr += (timeStr ? ' ' : '') + m[2] + '小时';
            if (m[3]) timeStr += (timeStr ? ' ' : '') + m[3] + '分钟';
            if (timeStr) return timeStr + '后重置';
        }
        return null;
    }

    // 相对时间单位 → 中文（不含尾部"前"字）：统一紧凑形式 (s/m/h/…) 与完整单词 (seconds/…) 两套映射
    function agoUnitCn(unit) {
        const u = String(unit || '').toLowerCase();
        if (u === 's' || u.startsWith('second')) return '秒';
        if (u === 'm' || u.startsWith('minute')) return '分钟';
        if (u === 'h' || u.startsWith('hour')) return '小时';
        if (u === 'd' || u.startsWith('day')) return '天';
        if (u === 'w' || u.startsWith('week')) return '周';
        if (u === 'mo' || u.startsWith('month')) return '个月';
        if (u === 'yr' || u.startsWith('year')) return '年';
        return '';
    }

    function translateCountItem(itemStr) {
        if (!itemStr) return '';
        const trimmed = itemStr.trim();
        const m = trimmed.match(/^([\d,.]+)\s+([a-zA-Z\s]+)$/);
        if (m) {
            const num = m[1];
            const unit = m[2].trim().toLowerCase();
            if (/^files?$/.test(unit)) return num + ' 个文件';
            if (/^folders?$/.test(unit)) return num + ' 个文件夹';
            if (/^search(es)?$/.test(unit)) return num + ' 次搜索';
            if (/^pages?$/.test(unit)) return num + ' 个页面';
            if (/^urls?$/.test(unit)) return num + ' 个网址';
            if (/^domains?$/.test(unit)) return num + ' 个域名';
            if (/^actions?$/.test(unit)) return num + ' 个操作';
            if (/^tools?$/.test(unit)) return num + ' 个工具';
            if (/^subagents?$/.test(unit)) return num + ' 个子智能体';
            if (/^tasks?$/.test(unit)) return num + ' 个任务';
            if (/^commands?$/.test(unit)) return num + ' 个命令';
            if (/^plugins?$/.test(unit)) return num + ' 个插件';
            if (/^skills?$/.test(unit)) return num + ' 个技能';
            if (/^rules?$/.test(unit)) return num + ' 条规则';
            if (/^active\s+conversations?$/.test(unit)) return num + ' 个活跃会话';
            if (/^conversations?$/.test(unit)) return num + ' 个会话';
            if (/^image\s+attachments?$/.test(unit)) return num + ' 个图片附件';
            if (/^artifacts?$/.test(unit)) return num + ' 个交付件';
            if (/^lines?\s+added$/.test(unit)) return '新增 ' + num + ' 行';
            if (/^lines?\s+removed$/.test(unit)) return '删除 ' + num + ' 行';
            if (/^lines?$/.test(unit)) return num + ' 行';
            return itemStr;
        }
        // 无数字单复数名词兜底映射
        const bare = trimmed.toLowerCase();
        if (/^files?$/.test(bare)) return '文件';
        if (/^folders?$/.test(bare)) return '文件夹';
        if (/^search(es)?$/.test(bare)) return '搜索';
        if (/^pages?$/.test(bare)) return '页面';
        if (/^urls?$/.test(bare)) return '网址';
        if (/^domains?$/.test(bare)) return '域名';
        if (/^actions?$/.test(bare)) return '操作';
        if (/^tools?$/.test(bare)) return '工具';
        if (/^subagents?$/.test(bare)) return '子智能体';
        if (/^tasks?$/.test(bare)) return '任务';
        if (/^commands?$/.test(bare)) return '命令';
        if (/^plugins?$/.test(bare)) return '插件';
        if (/^skills?$/.test(bare)) return '技能';
        if (/^rules?$/.test(bare)) return '规则';
        if (/^active\s+conversations?$/.test(bare)) return '活跃会话';
        if (/^conversations?$/.test(bare)) return '会话';
        if (/^image\s+attachments?$/.test(bare)) return '图片附件';
        if (/^artifacts?$/.test(bare)) return '交付件';
        return itemStr;
    }

    function translateCountList(listStr) {
        if (!listStr) return '';
        const items = listStr.split(/,\s+(?=\d|[a-zA-Z])/);
        return items.map(s => translateCountItem(s.trim())).join('、');
    }

    // 动词 + 计数列表摘要：统一处理结尾 " Working..." 运行态、剥离后换算计数并按完成/进行态组装
    // （供 Ran / Checked / Killed 三个支路共用，避免同一段逻辑复制三份）
    function verbCountPhrase(body, donePrefix, doingPrefix, workingSuffix) {
        const isWorking = / Working\.\.\.$/i.test(body);
        const cleanBody = body.replace(/ Working\.\.\.$/i, '');
        const trans = translateCountList(cleanBody);
        return (isWorking ? doingPrefix : donePrefix) + trans + (isWorking ? workingSuffix : "");
    }

    function translateTaskTarget(target) {
        if (!target) return '';
        const trans = lookup(target);
        if (trans) return trans;
        const normT = norm(target);
        const taskMatch = normT.match(/^task-([a-zA-Z0-9_-]+)$/i);
        if (taskMatch) return '任务 ' + taskMatch[1];
        return target;
    }

    function translateWithShortcut(val) {
        if (!val) return null;
        const match = val.match(/^(.+?)\s*\((Ctrl|Cmd|Alt|Shift|⌘|⌥|⇧|⌃)\+?([^)]*)\)$/i);
        if (match) {
            const transPref = lookup(match[1]);
            if (transPref) return transPref + " (" + match[2] + (match[3] ? "+" + match[3] : "") + ")";
        }
        const countMatch = val.match(/^(.+?)\s*\(([0-9]+)\)$/);
        if (countMatch) {
            const transPref = lookup(countMatch[1]);
            if (transPref) return transPref + " (" + countMatch[2] + ")";
        }
        // 单字母缩写后缀：如 "Medium (M)" / "Low (L)" / "High (H)"
        const letterMatch = val.match(/^(.+?)\s*\(([A-Za-z]{1,2})\)$/);
        if (letterMatch) {
            const transPref = lookup(letterMatch[1]);
            if (transPref) return transPref + " (" + letterMatch[2] + ")";
        }
        // 差异对比源标签后缀：如 "README.md (single edit)" / "GEMINI.md (single edit)" / "App.tsx (uncommitted)"
        const diffSourceMatch = val.match(/^(.+?)\s*\((single edit|all agent edits|uncommitted|staged|branch changes|commit)\)$/i);
        if (diffSourceMatch) {
            const targetPrefix = diffSourceMatch[1].trim();
            const suffixKey = diffSourceMatch[2].toLowerCase();
            const transSuffix = lookup(suffixKey) || suffixKey;
            const isClose = /^Close\s+(.+)$/i.exec(targetPrefix);
            if (isClose) {
                const subTarget = isClose[1].trim();
                const subTrans = lookup(subTarget) || subTarget;
                return "关闭 " + subTrans + " (" + transSuffix + ")";
            }
            const transPref = lookup(targetPrefix);
            return (transPref || targetPrefix) + " (" + transSuffix + ")";
        }
        const symbolMatch = val.match(/^([+•*>-])\s+(.+)$/);
        if (symbolMatch) {
            const transContent = lookup(symbolMatch[2]);
            if (transContent) return symbolMatch[1] + " " + transContent;
        }
        return null;
    }

    // Task 状态动作前缀映射表：用于匹配并转换任务状态机动作词
    const TASK_VERB_ACTIONS = {
        'checked': '已检查任务 ',
        'checking': '正在检查任务 ',
        'killed': '已终止任务 ',
        'killing': '正在终止任务 ',
        'started': '已启动任务 ',
        'starting': '正在启动任务 ',
        'paused': '已暂停任务 ',
        'pausing': '正在暂停任务 ',
        'resumed': '已恢复任务 ',
        'resuming': '正在恢复任务 ',
        'created': '已创建任务 ',
        'creating': '正在创建任务 ',
        'sent input to': '已向任务发送输入 ',
        'sending input to': '正在向任务发送输入 '
    };

    // 安全门禁：判断是否属于 AI 长句正文或英文段落（防止宽泛动态正则暴力改写 AI 输出）
    function isLongProse(s) {
        if (!s || typeof s !== 'string') return false;
        if (s.length > 70) return true;
        const spaces = (s.match(/ /g) || []).length;
        if (spaces > 6) return true;
        return false;
    }

    // 动态句式规则表：每条规则含 words（可分派首词集合）与 run 执行器（返回译文或 null 表示未命中）。
    // generic: true 的规则可匹配非字母开头（数字/符号/通配前缀）的字符串，参与无首词分派；
    // 声明顺序即匹配优先级，分派时词桶与通用规则按全局序号归并，语义与顺序 if 链完全一致。
    const DYNAMIC_RULES = [
        {
            words: ['agent'],
            run(v) {
                if (/^Agent permissions preset selector, current:\s*(.+)$/i.test(v)) {
                    return v.replace(/^Agent permissions preset selector, current:\s*(.+)$/i, (m, preset) => {
                        const trans = lookup(preset) || preset;
                        return `智能体权限预设选择器，当前：${trans}`;
                    });
                }
                return null;
            }
        },
        {
            words: ['reading', 'read'],
            run(v) {
                const m = v.match(/^(Reading|Read)\s+(\S+)$/i);
                if (m && isLikelyFileTarget(m[2])) {
                    return (m[1].toLowerCase() === 'reading' ? '正在读取 ' : '已读取 ') + m[2];
                }
                return null;
            }
        },
        {
            words: ['scan'],
            run(v) {
                if (/^Scan this QR code with the camera on the device that has your passkey for\s+(.+)$/i.test(v)) {
                    return v.replace(/^Scan this QR code with the camera on the device that has your passkey for\s+(.+)$/i, (m, rp) => {
                        return `使用拥有 ${rp} 通行密钥的设备相机扫描此二维码`;
                    });
                }
                return null;
            }
        },
        {
            words: ['sign'],
            run(v) {
                const mOrg = v.match(/^Sign in to your organization for\s+(.+?)\?$/i);
                if (mOrg) return `是否为 ${mOrg[1]} 登录您的组织账号？`;
                const mCloud = v.match(/^Sign-ins to (.+?) are kept in the cloud with your account\.?$/i);
                if (mCloud) return `${mCloud[1]} 的登录凭据会随您的账号保存在云端。`;
                if (/^Sign in to\s+(.+)$/i.test(v) && !isLongProse(v)) {
                    return v.replace(/^Sign in to\s+(.+)$/i, '登录到 $1');
                }
                return null;
            }
        },
        {
            words: ['refreshes'],
            run(v) {
                if (/^Refreshes in (.+?)$/i.test(v)) {
                    return v.replace(/^Refreshes in (.+?)$/i, (match, timeStr) => {
                        return translateTimeSpan(timeStr) + "后刷新";
                    });
                }
                return null;
            }
        },
        {
            words: ['resets'],
            run(v) {
                const m = v.match(/^Resets\s+in\s+(.+)$/i);
                if (m) return translateResetDuration(m[1]);
                return null;
            }
        },
        {
            words: ['you'],
            run(v) {
                if (/^You have used some of your (.+?) limit, it will fully refresh in (.+?)\.?$/i.test(v)) {
                    return v.replace(/^You have used some of your (.+?) limit, it will fully refresh in (.+?)\.?$/i, (match, limitType, timeStr) => {
                        let lType = limitType.trim().toLowerCase();
                        let lTrans = limitType.trim();
                        if (lType === 'weekly') lTrans = '每周';
                        else if (lType === 'daily') lTrans = '每日';
                        else if (lType === 'monthly') lTrans = '每月';
                        else if (lType.includes('5-hour') || lType.includes('5 hour')) lTrans = '5 小时';
                        else {
                            lTrans = lType.replace(/(\d+)-hour/g, '$1 小时').replace(/(\d+)\s*hours?/g, '$1 小时');
                        }
                        const tTrans = translateTimeSpan(timeStr);
                        let prefix = "您已使用了部分";
                        if (lTrans === "每周" || lTrans === "每日" || lTrans === "每月") prefix += lTrans;
                        else prefix += " " + lTrans;
                        return prefix + "限制，将在 " + tTrans + "后完全刷新。";
                    });
                }
                return null;
            }
        },
        {
            words: ['learn'],
            run(v) {
                if (/^Learn more about (.+)$/i.test(v) && !isLongProse(v)) {
                    return v.replace(/^Learn more about (.+)$/i, (match, p) => {
                        const trans = lookup(p);
                        if (trans) return "了解更多关于 " + trans;
                        const pLower = p.toLowerCase();
                        let translatedPreset = p;
                        if (pLower.includes('inherit general')) translatedPreset = "继承通用设置 (Inherit General)";
                        else if (pLower.includes('inherit project')) translatedPreset = "继承项目设置 (Inherit Project)";
                        else if (pLower.includes('inherit global')) translatedPreset = "继承全局设置 (Inherit Global)";
                        return "了解更多关于 " + translatedPreset;
                    });
                }
                return null;
            }
        },
        {
            words: ['timed'],
            run(v) {
                if (/^Timed\s+(\d+)\s*(seconds?|minutes?|hours?|s|mins?|hrs?|ms)$/i.test(v)) {
                    return v.replace(/^Timed\s+(\d+)\s*(seconds?|minutes?|hours?|s|mins?|hrs?|ms)$/i, (m, num, unit) => {
                        let uCn = '秒';
                        const uLower = unit.toLowerCase();
                        if (uLower.startsWith('m') && !uLower.startsWith('ms')) uCn = '分钟';
                        else if (uLower.startsWith('h')) uCn = '小时';
                        else if (uLower === 'ms') uCn = '毫秒';
                        return '计时 ' + num + ' ' + uCn;
                    });
                }
                return null;
            }
        },
        {
            words: ['status'],
            run(v) {
                if (/^Status:\s*(.+)$/i.test(v) && !isLongProse(v)) {
                    return v.replace(/^Status:\s*(.+)$/i, (m, st) => {
                        const stNorm = norm(st);
                        let stCn = lookup(stNorm) || st;
                        const stLower = stNorm.toLowerCase();
                        if (stLower === 'fired') stCn = '已触发';
                        else if (stLower === 'running') stCn = '运行中';
                        else if (stLower === 'completed') stCn = '已完成';
                        else if (stLower === 'cancelled') stCn = '已取消';
                        else if (stLower === 'failed') stCn = '失败';
                        return '状态：' + stCn;
                    });
                }
                return null;
            }
        },
        {
            words: ['the'],
            run(v) {
                if (/^The command exited with code\s+(\d+)(?:\.\s*Output:\s*(.*))?$/i.test(v)) {
                    return v.replace(/^The command exited with code\s+(\d+)(?:\.\s*Output:\s*(.*))?$/i, (m, code, out) => {
                        if (out !== undefined) return '命令已退出，退出码 ' + code + '。输出：' + out;
                        return '命令已退出，退出码 ' + code;
                    });
                }
                return null;
            }
        },
        {
            words: ['task'],
            run(v) {
                const m = v.match(/^Task(?:\s+id)?\s+["']?([^"']+)["']?\s+(finished|failed)(?:\s+with\s+(result|error))?:?$/i);
                if (m) {
                    const taskId = m[1];
                    const isFailed = m[2].toLowerCase() === 'failed';
                    const withWhat = (m[3] || '').toLowerCase();
                    let desc = '执行完成';
                    if (isFailed || withWhat === 'error') desc = '执行失败';
                    let suffix = '，返回结果如下：';
                    if (withWhat === 'error') suffix = '，错误信息如下：';
                    else if (!withWhat) suffix = '：';
                    return `任务 "${taskId}" ${desc}${suffix}`;
                }
                return null;
            }
        },
        {
            words: null,
            run(v) {
                const m = v.match(/^(.+?)\s+finished\.?$/i);
                if (!m) return null;
                const prefix = m[1].trim();

                // 排除英文长句/段落（如 "A comprehensive analysis of the request across all files finished"）
                if (isLongProse(v)) {
                    // 若符合长句特征，仅当明确为工具动作句式（以常见动词开头且包含结构化目标）时方可放行，否则遵循长句门禁保持英文
                    const isActionHeader = /^(Check|Checking|Search|Searching|Analyze|Analyzing|Verify|Verifying|Scan|Scanning|Clean|Cleaning|Cleanup|Remove|Removing|Delete|Deleting|Query|Querying|Inspect|Inspecting)\s+/i.test(prefix);
                    if (!isActionHeader) return null;
                }

                // 1. 字典完整匹配优先
                const exact = lookup(prefix);
                if (exact) return exact + ' 已完成';

                // 2. 结构化短语：如 "Check Classes, Software, Browser Extensions in Registry"
                const placeMatch = prefix.match(/^(.+?)\s+in\s+(Registry|Workspace|Codebase|Directory|Terminal|Project)$/i);
                if (placeMatch) {
                    const baseAction = placeMatch[1].trim();
                    const placeMap = {
                        'registry': '注册表', 'workspace': '工作区', 'codebase': '代码库',
                        'directory': '目录', 'terminal': '终端', 'project': '项目'
                    };
                    const placeCn = placeMap[placeMatch[2].toLowerCase()] || placeMatch[2];
                    const verbMatch = baseAction.match(/^(Check|Checking|Search|Searching|Analyze|Analyzing|Verify|Verifying|Scan|Scanning|Clean|Cleaning|Cleanup|Remove|Removing|Delete|Deleting|Query|Querying|Inspect|Inspecting)\s+(.+)$/i);
                    if (verbMatch) {
                        const verbMap = {
                            'check': '检查', 'checking': '检查', 'search': '搜索', 'searching': '搜索',
                            'analyze': '分析', 'analyzing': '分析', 'verify': '验证', 'verifying': '验证',
                            'scan': '扫描', 'scanning': '扫描', 'clean': '清理', 'cleaning': '清理',
                            'cleanup': '清理', 'remove': '移除', 'removing': '移除', 'delete': '删除',
                            'deleting': '删除', 'query': '查询', 'querying': '查询', 'inspect': '排查',
                            'inspecting': '排查'
                        };
                        const verbCn = verbMap[verbMatch[1].toLowerCase()] || verbMatch[1];
                        let obj = verbMatch[2].trim();
                        const objTransMap = {
                            'classes': '类关联项',
                            'software': '软件项',
                            'browser extensions': '浏览器扩展',
                            'extensions': '扩展',
                            'registry keys': '注册表键',
                            'environment variables': '环境变量',
                            'dependencies': '依赖项',
                            'packages': '软件包',
                            'processes': '进程',
                            'services': '服务',
                            'temporary files': '临时文件',
                            'temp files': '临时文件',
                            'files': '文件',
                            'folders': '文件夹',
                            'directories': '目录',
                            'tasks': '任务',
                            'commands': '命令'
                        };
                        let objCn = obj;
                        for (const [enKey, cnVal] of Object.entries(objTransMap)) {
                            objCn = objCn.replace(new RegExp('\\b' + enKey + '\\b', 'gi'), cnVal);
                        }
                        objCn = objCn.replace(/,\s*/g, '、');
                        return `已完成${placeCn}中的${objCn}${verbCn}`;
                    }
                    return `已完成${placeCn}中的${baseAction}`;
                }

                // 3. 常见动词开头的动作短语（无 in Place）：如 "Run npm test with new tests", "Verify ESLint passes"
                const simpleVerbMatch = prefix.match(/^(Check|Checking|Search|Searching|Analyze|Analyzing|Verify|Verifying|Scan|Scanning|Clean|Cleaning|Cleanup|Remove|Removing|Delete|Deleting|Query|Querying|Inspect|Inspecting|Run|Running|Test|Testing)\s+(.+)$/i);
                if (simpleVerbMatch) {
                    const verbKey = simpleVerbMatch[1].toLowerCase();
                    let rest = simpleVerbMatch[2].trim();
                    if (verbKey === 'run' && rest.toLowerCase() === 'task') {
                        return prefix + ' 已完成';
                    }
                    const verbMap = {
                        'check': '检查', 'checking': '检查', 'search': '搜索', 'searching': '搜索',
                        'analyze': '分析', 'analyzing': '分析', 'verify': '验证', 'verifying': '验证',
                        'scan': '扫描', 'scanning': '扫描', 'clean': '清理', 'cleaning': '清理',
                        'cleanup': '清理', 'remove': '移除', 'removing': '移除', 'delete': '删除',
                        'deleting': '删除', 'query': '查询', 'querying': '查询', 'inspect': '排查',
                        'inspecting': '排查', 'run': '运行', 'running': '运行', 'test': '测试', 'testing': '测试'
                    };
                    const verbCn = verbMap[verbKey] || simpleVerbMatch[1];
                    rest = rest.replace(/\bpasses\b/gi, '检查通过');
                    return `${verbCn} ${rest} 已完成`;
                }

                // 4. 通用兜底：保留前缀原词或已翻译词，加上"已完成"
                return prefix + ' 已完成';
            }
        },
        {
            // 可选 Commit 前缀：既能匹配 "Commit N file changes..."（首词 commit），也能匹配 "N file changes..."（数字开头）
            words: ['commit'],
            generic: true,
            run(v) {
                if (/^(?:Commit\s+)?(\d+)\s+file\s+changes\s+to(?:\s+(.*))?$/i.test(v)) {
                    return v.replace(/^(?:Commit\s+)?(\d+)\s+file\s+changes\s+to(?:\s+(.*))?$/i, (m, count, branch) => {
                        if (branch) return '提交 ' + count + ' 个文件更改至 ' + branch;
                        return '提交 ' + count + ' 个文件更改至';
                    });
                }
                return null;
            }
        },
        {
            words: ['file'],
            run(v) {
                if (/^file\s+changes\s+to(?:\s+(.*))?$/i.test(v)) {
                    return v.replace(/^file\s+changes\s+to(?:\s+(.*))?$/i, (m, branch) => {
                        if (branch) return '个文件更改至 ' + branch;
                        return '个文件更改至';
                    });
                }
                return null;
            }
        },
        {
            // 上下文依赖分支：独立 "to" 文本节点按外层下传容器文本的 git 上下文翻译（零 parentElement 回溯）
            words: ['to'],
            run(v, o, containerEl) {
                if (v.toLowerCase() === 'to' && containerEl) {
                    const pText = containerEl.textContent || '';
                    if (/master|main|branch|changes|commit|更改|提交/i.test(pText)) {
                        return (o || 'to').replace(/\bto\b/i, '至');
                    }
                }
                return null;
            }
        },
        {
            words: ['inherits'],
            run(v) {
                if (/^Inherits your (.+?) settings(.*)$/i.test(v)) {
                    return v.replace(/^Inherits your (.+?) settings(.*)$/i, (match, cat, rest) => {
                        let cLower = cat.toLowerCase().trim();
                        let catTrans = cat;
                        if (cLower === 'general') catTrans = '通用';
                        else if (cLower === 'project') catTrans = '项目';
                        else if (cLower === 'global') catTrans = '全局';
                        let restTrans = rest ? rest.trim() : '';
                        if (restTrans.includes('effective in this project') || restTrans.includes('在此项目中生效')) {
                            restTrans = ' (在此项目中生效)。';
                        } else if (/^when working in this project\.?$/i.test(restTrans)) {
                            restTrans = '（在此项目中工作时）';
                        } else if (restTrans) {
                            restTrans = ' ' + restTrans;
                        }
                        return "继承您的" + catTrans + "设置" + restTrans;
                    });
                }
                return null;
            }
        },
        {
            words: null,
            run(v, orig, containerEl, scope) {
                if (/^(\d+)% of the customization budget is available\.?$/i.test(v)) {
                    return v.replace(/^(\d+)% of the customization budget is available\.?$/i, '$1% 的定制预算可用。');
                }
                if (/^([\d.]+)%\s+left$/i.test(v)) {
                    return v.replace(/^([\d.]+)%\s+left$/i, '$1% 剩余');
                }
                const limMatch = v.match(/^(\d+)(s|m|h|d)\s+limit$/i);
                if (limMatch) {
                    return `${limMatch[1]} ${unitToCn(limMatch[2])}配额限制`;
                }
                const resetMix = v.match(/^(.{1,120}?),\s*resets\s+in\s+(.+)$/i);
                if (resetMix) {
                    const resetCn = translateResetDuration(resetMix[2]);
                    if (resetCn) {
                        const head = resetMix[1].trim();
                        const headCn = translateString(head, containerEl, scope) || head;
                        return `${headCn}，${resetCn}`;
                    }
                }
                return null;
            }
        },
        {
            words: ['model'],
            run(v) {
                const m = v.match(/^Model unavailable,\s*retrying(?:\s+in\s+(\d+)s)?(?:\s*\(attempt (\d+)\/(\d+)\))?$/i);
                if (m) {
                    const waitPart = m[1] ? `将在 ${m[1]} 秒后重试` : '正在重试';
                    const attPart = m[2] ? ` (第 ${m[2]}/${m[3]} 次尝试)` : '';
                    return `模型不可用，${waitPart}${attPart}`;
                }
                return null;
            }
        },
        {
            words: ['send'],
            run(v) {
                if (/^Send feedback as (.+)$/i.test(v)) {
                    return v.replace(/^Send feedback as (.+)$/i, '以 $1 身份发送反馈');
                }
                const mAll = v.match(/^Send all \((\d+)\)$/i);
                if (mAll) return `全部发送 (${mAll[1]})`;
                const mNow = v.match(/^Send now:\s*(.+)$/i);
                if (mNow) return `立即发送：${mNow[1]}`;
                return null;
            }
        },
        {
            words: ['your'],
            run(v) {
                if (/^Your Plan:\s*(.+)$/i.test(v)) {
                    return v.replace(/^Your Plan:\s*(.+)$/i, '您的计划：$1');
                }
                const mQReset = v.match(/^Your quota for (.+?) will reset on (.+?)\. Switch to another available model to continue\.?$/i);
                if (mQReset) return `您的 ${mQReset[1]} 配额将在 ${mQReset[2]} 重置。请切换至其他可用模型以继续。`;
                const mQReach = v.match(/^Your quota for (.+?) has been reached\. Switch to another available model to continue\.?$/i);
                if (mQReach) return `您的 ${mQReach[1]} 配额已用尽。请切换至其他可用模型以继续。`;
                const mBase = v.match(/^Your plan's baseline quota will refresh on (.+?)\.?$/i);
                if (mBase) return `您订阅计划的基础配额将在 ${mBase[1]} 刷新。`;
                return null;
            }
        },
        {
            // 合并：Yes, ... 权限确认选项（项目/会话/全局/下载）
            words: ['yes'],
            run(v) {
                const mAlways = v.match(/^Yes, and always allow '(.+?)'( in this project| in this conversation)?$/i);
                if (mAlways) {
                    const scopeStr = mAlways[2]
                        ? (mAlways[2].toLowerCase().includes('conversation') ? '在此会话中始终允许运行 \'' : '在此项目中始终允许运行 \'')
                        : '始终允许运行 \'';
                    return '是，且' + scopeStr + mAlways[1] + "'";
                }
                const mDlRun = v.match(/^Yes, allow downloads from (.+?) for this run$/i);
                if (mDlRun) return `是，本次运行允许从 ${mDlRun[1]} 下载`;
                const mDlConv = v.match(/^Yes, allow downloads from (.+?) in this conversation$/i);
                if (mDlConv) return `是，在此会话中允许从 ${mDlConv[1]} 下载`;
                const mDlAlways = v.match(/^Yes, always allow downloads from (.+)$/i);
                if (mDlAlways) return `是，始终允许从 ${mDlAlways[1]} 下载`;
                const mSaveConv = v.match(/^Yes, save rule for '(.+?)' in this conversation$/i);
                if (mSaveConv) return `是，在此会话中为 '${mSaveConv[1]}' 保存规则`;
                const mSaveGlob = v.match(/^Yes, save rule for '(.+?)' globally$/i);
                if (mSaveGlob) return `是，在全局为 '${mSaveGlob[1]}' 保存规则`;
                const mAllowConv = v.match(/^Yes, allow (.+?) in this conversation$/i);
                if (mAllowConv) return `是，在此会话中允许 ${mAllowConv[1]}`;
                const mAllowAlways = v.match(/^Yes, always allow (.+)$/i);
                if (mAllowAlways) return `是，始终允许 ${mAllowAlways[1]}`;
                return null;
            }
        },
        {
            words: null,
            run(v) {
                const mTools = v.match(/^(\d+)\s+tools?\s+(enabled|disabled|excluded)$/i);
                if (mTools) {
                    const st = mTools[2].toLowerCase();
                    const cn = st === 'enabled' ? '已启用' : (st === 'disabled' ? '已禁用' : '已排除');
                    return `${mTools[1]} 个工具${cn}`;
                }
                return null;
            }
        },
        {
            // 托盘/状态栏智能体运行计数（与主进程 translateText 内建规则同源，供渲染层复用）：
            // "No agents running" / "No agent running" / "N agent(s) running"
            words: ['no'],
            run(v) {
                if (/^No agents? running$/i.test(v)) {
                    return '无运行中的智能体';
                }
                return null;
            }
        },
        {
            words: null,
            generic: true,
            run(v) {
                if (/^(\d+)\s+agents?\s+running$/i.test(v)) {
                    return v.replace(/^(\d+)\s+agents?\s+running$/i, '$1 个智能体运行中');
                }
                return null;
            }
        },
        {
            words: ['show'],
            run(v) {
                if (/^Show (\d+) more(\.\.\.|…)?$/i.test(v)) {
                    return v.replace(/^Show (\d+) more(\.\.\.|…)?$/i, '显示另外 $1 个...');
                }
                const mCnt = v.match(/^Show (more|submitted) \((\d+)\)$/i);
                if (mCnt) {
                    return (mCnt[1].toLowerCase() === 'more' ? '显示更多 (' : '显示已提交 (') + mCnt[2] + ')';
                }
                return null;
            }
        },
        {
            // 合并：Show / Hide (all) N breakdowns
            words: ['show', 'hide'],
            run(v) {
                if (/^(Show|Hide)(?:\s+(all))?\s+(\d+)\s+breakdowns?$/i.test(v)) {
                    return v.replace(/^(Show|Hide)(?:\s+(all))?\s+(\d+)\s+breakdowns?$/i, (match, action, all, num) => {
                        const isShow = action.toLowerCase() === 'show';
                        return (isShow ? '显示' : '隐藏') + (all ? '全部 ' : ' ') + num + ' 个细目';
                    });
                }
                return null;
            }
        },
        {
            words: ['rules', 'skills', 'subagents'],
            run(v) {
                if (/^(Rules|Skills|Subagents):\s*([\d,]+)\s*tokens$/i.test(v)) {
                    return v.replace(/^(Rules|Skills|Subagents):\s*([\d,]+)\s*tokens$/i, (m, type, num) => {
                        const low = type.toLowerCase();
                        const t = low === 'rules' ? '规则' : (low === 'skills' ? '技能' : '子智能体');
                        return t + '：' + num + ' tokens';
                    });
                }
                return null;
            }
        },
        {
            words: ['media'],
            run(v) {
                if (/^Media \((Today|Yesterday)\s+(\d{1,2}:\d{2})\s*(AM|PM)?\)$/i.test(v)) {
                    return v.replace(/^Media \((Today|Yesterday)\s+(\d{1,2}:\d{2})\s*(AM|PM)?\)$/i, (m, day, time, ap) => {
                        const d = day.toLowerCase() === 'today' ? '今天' : '昨天';
                        return '媒体 (' + d + ' ' + time + (ap ? ' ' + ap : '') + ')';
                    });
                }
                // 带日期的媒体时间戳："Media (Sep 10 10:50 PM)"
                const dm = v.match(/^Media \(([A-Za-z]{3,9})\s+(\d{1,2})(?:\s+(\d{1,2}:\d{2})\s*(AM|PM)?)?\)$/i);
                if (dm) {
                    const monMap = { jan: '1月', feb: '2月', mar: '3月', apr: '4月', may: '5月', jun: '6月', jul: '7月', aug: '8月', sep: '9月', oct: '10月', nov: '11月', dec: '12月' };
                    const mon = monMap[dm[1].toLowerCase().slice(0, 3)] || dm[1];
                    return '媒体 (' + mon + dm[2] + '日' + (dm[3] ? ' ' + dm[3] + (dm[4] ? ' ' + dm[4] : '') : '') + ')';
                }
                return null;
            }
        },
        {
            words: ['select'],
            run(v) {
                if (/^Select model, current: (.+)$/i.test(v)) {
                    return v.replace(/^Select model, current: (.+)$/i, '选择模型，当前：$1');
                }
                return null;
            }
        },
        {
            // 商店列表项操作入口："More actions for <插件名>"
            words: ['more'],
            run(v) {
                if (/^More actions for (.+)$/i.test(v)) {
                    return v.replace(/^More actions for (.+)$/i, '$1 的更多操作');
                }
                return null;
            }
        },
        {
            // 全局自定义状态（含可变路径）："Global: Installed in <path>"
            words: ['global'],
            run(v) {
                if (/^Global:\s*Installed in (.+)$/i.test(v)) {
                    return v.replace(/^Global:\s*Installed in (.+)$/i, '全局：已安装于 $1');
                }
                return null;
            }
        },
        {
            // 技能/规则筛选器："Filter skills and rules: All"
            words: ['filter'],
            run(v) {
                if (/^Filter skills and rules:\s*(.+)$/i.test(v)) {
                    return v.replace(/^Filter skills and rules:\s*(.+)$/i, (m, val) => {
                        if (val.trim().toLowerCase() === 'all') return '筛选技能和规则：全部';
                        return '筛选技能和规则：' + val.trim();
                    });
                }
                return null;
            }
        },
        {
            words: ['refresh'],
            run(v) {
                if (/^Refresh (MCP servers|quota and credits data)$/i.test(v)) {
                    return v.replace(/^Refresh (MCP servers|quota and credits data)$/i, (m, t) => {
                        if (t.toLowerCase() === 'mcp servers') return '刷新 MCP 服务器';
                        return '刷新配额与额度数据';
                    });
                }
                return null;
            }
        },
        {
            words: ['skills'],
            run(v) {
                if (/^Skills providing tailored instructions for happy path (.+?) development workflows\.?$/i.test(v)) {
                    return v.replace(/^Skills providing tailored instructions for happy path (.+?) development workflows\.?$/i, (match, lang) => {
                        let translatedLang = lang;
                        if (lang.toLowerCase() === 'dart and flutter') translatedLang = "Dart 和 Flutter";
                        return "提供为 " + translatedLang + " 的顺畅 (Happy Path) 开发流程量身定制的技能指令。";
                    });
                }
                return null;
            }
        },
        {
            words: ['worked', 'working'],
            run(v) {
                if (/^(Worked|Working) for (\d+)(s|m|h|d|w|mo|yr)?$/i.test(v)) {
                    return v.replace(/^(Worked|Working) for (\d+)(s|m|h|d|w|mo|yr)?$/i, (match, verb, num, unit) => {
                        return "已工作 " + num + " " + unitToCn(unit);
                    });
                }
                return null;
            }
        },
        {
            words: ['thinking'],
            run(v) {
                if (/^Thinking \(?(\d+)(s|m|h|d|w|mo|yr)?\)?(\.{1,3}|…)?$/i.test(v)) {
                    return v.replace(/^Thinking \(?(\d+)(s|m|h|d|w|mo|yr)?\)?(\.{1,3}|…)?$/i, (match, num, unit, dots) => {
                        return "思考中 (" + num + " " + unitToCn(unit) + ")" + (dots || "…");
                    });
                }
                return null;
            }
        },
        {
            words: ['waiting'],
            run(v) {
                const cmdWait = v.match(/^Waiting for command completion \(up to (\d+) seconds?\)$/i);
                if (cmdWait) {
                    return `等待命令执行完成 (最多 ${cmdWait[1]} 秒)`;
                }
                const sshWaitInst = v.match(/^Waiting for another window to finish installing on (.+?)(?:\.{3}|…)?$/i);
                if (sshWaitInst) {
                    return `正在等待另一个窗口在 ${sshWaitInst[1]} 上完成安装…`;
                }
                if (/^Waiting for (.+?)(\.{1,3}|…)?$/i.test(v)) {
                    return v.replace(/^Waiting for (.+?)(\.{1,3}|…)?$/i, (match, target) => {
                        let t = target.trim().toLowerCase();
                        let trans = target;
                        if (t === 'input') trans = "输入";
                        else if (t === 'user') trans = "用户";
                        else if (t === 'tool' || t === 'tools') trans = "工具";
                        else if (t === 'agent' || t === 'agents') trans = "智能体";
                        return "等待 " + trans + " 中...";
                    });
                }
                return null;
            }
        },
        {
            words: ['thinking'],
            run(v) {
                if (/^Thinking for (\d+)(s|m|h|d|w|mo|yr)?(\.{0,3}|…)?$/i.test(v)) {
                    return v.replace(/^Thinking for (\d+)(s|m|h|d|w|mo|yr)?(\.{0,3}|…)?$/i, (match, num, unit, dots) => {
                        return "已思考 " + num + " " + unitToCn(unit) + (dots || "");
                    });
                }
                if (/^Thinking for$/i.test(v)) {
                    return "已思考 ";
                }
                return null;
            }
        },
        {
            words: ['running'],
            run(v) {
                if (/^Running for (\d+)(s|m|h|d|w|mo|yr)?$/i.test(v)) {
                    return v.replace(/^Running for (\d+)(s|m|h|d|w|mo|yr)?$/i, (match, num, unit) => {
                        return "已运行 " + num + " " + unitToCn(unit);
                    });
                }
                if (/^Running for$/i.test(v)) {
                    return "已运行 ";
                }
                return null;
            }
        },
        {
            words: ['executing'],
            run(v) {
                if (/^Executing for (\d+)(s|m|h|d|w|mo|yr)?$/i.test(v)) {
                    return v.replace(/^Executing for (\d+)(s|m|h|d|w|mo|yr)?$/i, (match, num, unit) => {
                        return "已执行 " + num + " " + unitToCn(unit);
                    });
                }
                if (/^Executing for$/i.test(v)) {
                    return "已执行 ";
                }
                return null;
            }
        },
        {
            words: ['compacting', 'compacted'],
            run(v) {
                const dotMatch = v.match(/^(Compacting|Compacted)\s*[·・]\s*(.+)$/i);
                if (dotMatch) {
                    const prefix = dotMatch[1].toLowerCase() === 'compacted' ? '已压缩上下文 · ' : '压缩上下文中 · ';
                    return prefix + translateCompactDuration(dotMatch[2]);
                }
                if (/^(Compacting|Compacted)\s*\(?(\d+)(s|m|h|d|w|mo|yr)?\)?(\.{0,3}|…)?$/i.test(v)) {
                    return v.replace(/^(Compacting|Compacted)\s*\(?(\d+)(s|m|h|d|w|mo|yr)?\)?(\.{0,3}|…)?$/i, (match, verb, num, unit, dots) => {
                        const isDone = verb.toLowerCase() === 'compacted';
                        const prefix = isDone ? "已压缩上下文 (" : "压缩上下文中 (";
                        return prefix + num + " " + unitToCn(unit) + ")" + (dots || "");
                    });
                }
                if (/^(Compacting|Compacted)\s+for\s+(\d+)(s|m|h|d|w|mo|yr)?(\.{0,3}|…)?$/i.test(v)) {
                    return v.replace(/^(Compacting|Compacted)\s+for\s+(\d+)(s|m|h|d|w|mo|yr)?(\.{0,3}|…)?$/i, (match, verb, num, unit, dots) => {
                        const isDone = verb.toLowerCase() === 'compacted';
                        const prefix = isDone ? "上下文已压缩 " : "已压缩上下文 ";
                        return prefix + num + " " + unitToCn(unit) + (dots || "");
                    });
                }
                return null;
            }
        },
        {
            words: ['thought'],
            run(v) {
                if (/^Thought for (\d+)(s|m|h)?$/i.test(v)) {
                    return v.replace(/^Thought for (\d+)(s|m|h)?$/i, (match, num, unit) => {
                        return "思考了 " + num + " " + unitToCn(unit);
                    });
                }
                return null;
            }
        },
        {
            words: ['ran', 'running'],
            run(v) {
                if (/^(?:Ran|Running)\s+(\d+)\s+commands?$/i.test(v)) {
                    return v.replace(/^(Ran|Running)\s+(\d+)\s+commands?$/i, (m, verb, num) => {
                        return (verb.toLowerCase() === 'running' ? "正在运行 " : "已运行 ") + num + " 条命令";
                    });
                }
                return null;
            }
        },
        {
            words: ['explored', 'exploring'],
            run(v) {
                if (/[a-zA-Z0-9_$]+\.[a-zA-Z0-9_$]+\(/.test(v)) return null;

                // 多动作分句摘要：以 , (ran|running|edited|editing) 分隔动词子句（不破坏宾语内部的逗号列表）
                const clauseParts = v.split(/,\s+(?=(?:ran|running|edited|editing)\b)/i);
                if (clauseParts.length > 1) {
                    const translatedParts = [];
                    let hasMatch = true;
                    for (const clause of clauseParts) {
                        const m = clause.match(/^(explored|exploring|ran|running|edited|editing)\s+(.+)$/i);
                        if (!m) {
                            hasMatch = false;
                            break;
                        }
                        const verb = m[1].toLowerCase();
                        const obj = m[2].trim();
                        let prefix = '';
                        if (verb === 'explored') prefix = '已探索';
                        else if (verb === 'exploring') prefix = '正在探索';
                        else if (verb === 'ran') prefix = '已执行';
                        else if (verb === 'running') prefix = '正在执行';
                        else if (verb === 'edited') prefix = '已编辑';
                        else if (verb === 'editing') prefix = '正在编辑';

                        const transObj = translateCountList(obj);
                        const finalObj = (transObj && transObj !== obj) ? transObj : obj;
                        const needSpace = /^[\d]/.test(finalObj);
                        translatedParts.push(prefix + (needSpace ? ' ' : '') + finalObj);
                    }
                    if (hasMatch && translatedParts.length > 0) {
                        return translatedParts.join('，');
                    }
                }

                // 单项摘要：如 "Exploring file" / "Explored 1 file" / "Explored 2 tasks" / "Explored files"
                const countMatch = v.match(/^(Explored|Exploring)\s+(.+)$/i);
                if (countMatch) {
                    const trans = translateCountList(countMatch[2]);
                    if (trans && trans !== countMatch[2]) {
                        const isExploring = countMatch[1].toLowerCase() === 'exploring';
                        const prefix = isExploring ? "正在探索" : "已探索";
                        const needSpace = /^[\d]/.test(trans);
                        return prefix + (needSpace ? ' ' : '') + trans;
                    }
                }
                return null;
            }
        },
        {
            words: ['ran', 'running'],
            run(v) {
                const m = v.match(/^(Ran|Running)(?::\s*|\s+)(.+)$/i);
                if (!m) return null;

                const verb = m[1].toLowerCase();
                const isRunning = verb === 'running';
                const body = m[2].trim();

                // 1. 处理冒号前缀结构：如 "Running command: ...", "Running script: ...", "Running test: ..."
                const subPrefMatch = body.match(/^(command|script|test|task)s?:\s*(.+)$/i);
                if (subPrefMatch) {
                    const kind = subPrefMatch[1].toLowerCase();
                    const kindCn = kind === 'command' ? '命令' : (kind === 'script' ? '脚本' : (kind === 'test' ? '测试' : '任务'));
                    const prefixCn = isRunning ? `正在执行${kindCn}：` : `已执行${kindCn}：`;
                    let target = subPrefMatch[2];
                    if (kind === 'task') target = translateTaskTarget(target);
                    return prefixCn + target;
                }

                // 2. 处理纯特定动词目标：如 "Running tests", "Running tests...", "Running script", "Running script..."
                if (/^tests?(\.{3})?$/i.test(body)) {
                    return (isRunning ? "正在运行测试" : "已运行测试") + (body.endsWith('...') ? "..." : "");
                }
                if (/^scripts?(\.{3})?$/i.test(body)) {
                    return (isRunning ? "正在运行脚本" : "已运行脚本") + (body.endsWith('...') ? "..." : "");
                }
                if (/^commands?(\.{3})?$/i.test(body)) {
                    return (isRunning ? "正在运行命令" : "已运行命令") + (body.endsWith('...') ? "..." : "");
                }

                // 3. 处理带类型的脚本短语：如 "Running test script", "Running build script", "Ran python script"
                const scriptTypeMatch = body.match(/^(?:the\s+)?([a-zA-Z0-9_\- ]+?)\s+scripts?(\.{3})?$/i);
                if (scriptTypeMatch && !isLongProse(body)) {
                    const rawType = scriptTypeMatch[1].trim().toLowerCase();
                    const typeMap = {
                        'test': '测试', 'tests': '测试', 'testing': '测试',
                        'unit test': '单元测试', 'unit tests': '单元测试',
                        'integration test': '集成测试', 'integration tests': '集成测试',
                        'build': '构建', 'cleanup': '清理', 'clean': '清理',
                        'deployment': '部署', 'deploy': '部署',
                        'migration': '迁移', 'migrate': '迁移',
                        'validation': '验证', 'validate': '验证',
                        'verification': '验证', 'verify': '验证',
                        'helper': '辅助', 'scratch': '临时', 'temp': '临时',
                        'setup': '安装配置', 'install': '安装',
                        'node': 'Node', 'python': 'Python', 'powershell': 'PowerShell',
                        'bash': 'Bash', 'shell': 'Shell'
                    };
                    const typeCn = typeMap[rawType] || scriptTypeMatch[1].trim();
                    const dots = scriptTypeMatch[2] || '';
                    return (isRunning ? "正在运行" : "已运行") + typeCn + "脚本" + dots;
                }

                // 4. 处理带类型的测试短语：如 "Running unit tests", "Running integration tests"
                const testTypeMatch = body.match(/^(?:the\s+)?([a-zA-Z0-9_\- ]+?)\s+tests?(\.{3})?$/i);
                if (testTypeMatch && !isLongProse(body)) {
                    const rawType = testTypeMatch[1].trim().toLowerCase();
                    const testTypeMap = {
                        'unit': '单元', 'integration': '集成', 'e2e': '端到端',
                        'smoke': '冒烟', 'regression': '回归'
                    };
                    if (testTypeMap[rawType]) {
                        const dots = testTypeMatch[2] || '';
                        return (isRunning ? "正在运行" : "已运行") + testTypeMap[rawType] + "测试" + dots;
                    }
                }

                // 5. 处理 script / task 直接修饰目标：如 "Running script \"test.js\"", "Running script ./build.sh", "Running task task-123"
                const scriptMatch = body.match(/^scripts?\s+(.+)$/i);
                if (scriptMatch) {
                    const prefixCn = isRunning ? "正在执行脚本 " : "已执行脚本 ";
                    return prefixCn + scriptMatch[1];
                }
                const taskMatch = body.match(/^tasks?\s+(.+)$/i);
                if (taskMatch) {
                    const prefixCn = isRunning ? "正在执行任务 " : "已执行任务 ";
                    return prefixCn + translateTaskTarget(taskMatch[1]);
                }

                // 6. 处理命令与脚本执行目标识别（CLI 解释器/工具、路径、脚本扩展名、引号、参数）
                const isCmd = /^(node|python[0-9.]*|npm|npx|git|cargo|go|docker|pnpm|yarn|bun|deno|curl|powershell|pwsh|bash|sh|cmd|pip[0-9.]*|pytest|make|mvn|gradle)\b/i.test(body)
                           || /^(\.[\\/]|\/|[a-zA-Z]:[\\/])/i.test(body)
                           || /\.(js|mjs|cjs|ts|py|sh|bash|ps1|bat|cmd|rb|php|pl|lua|r|go|rs)\b/i.test(body)
                           || /["'`\\]/.test(body)
                           || /--?[a-z0-9]/i.test(body);

                if (isCmd) {
                    const isWorking = / Working\.\.\.$/i.test(body);
                    const cleanBody = body.replace(/ Working\.\.\.$/i, '');
                    return (isRunning || isWorking ? "正在执行 " : "已执行 ") + cleanBody + (isWorking ? " 正在处理..." : "");
                }

                // 7. 计数列表或短文本（如 "Ran 3 files", "Ran 3 files Working...", "Running 2 files"）
                if (!isLongProse(v)) {
                    const isWorking = / Working\.\.\.$/i.test(body);
                    const cleanBody = body.replace(/ Working\.\.\.$/i, '');
                    const trans = translateCountList(cleanBody);
                    return (isRunning || isWorking ? "正在执行 " : "已执行 ") + trans + (isWorking ? " 正在处理..." : "");
                }

                return null;
            }
        },
        {
            words: ['searched'],
            run(v) {
                if (/^Searched\s+(.+)$/i.test(v) && !isLongProse(v)) {
                    return v.replace(/^Searched\s+(.+)$/i, (match, body) => {
                        let res = body.replace(/(\d+)\s+results?/i, '$1 个结果');
                        const countList = translateCountList(res);
                        return "已搜索 " + (countList !== res ? countList : res);
                    });
                }
                return null;
            }
        },
        {
            words: ['searching'],
            run(v) {
                if (/^Searching\s+web\s+for\s+(.+)$/i.test(v) && !isLongProse(v)) {
                    return v.replace(/^Searching\s+web\s+for\s+(.+)$/i, '正在搜索网页：$1');
                }
                return null;
            }
        },
        {
            words: ['web'],
            run(v) {
                // 网页搜索动作摘要：如 "Web search opencode go api" / "Web search: ..."
                const m = v.match(/^Web\s+search(ed|ing)?(?::\s*|\s+)(.+)$/i);
                if (m && !isLongProse(v)) {
                    const form = (m[1] || '').toLowerCase();
                    const action = form === 'ing' ? '正在网络搜索' : (form === 'ed' ? '已网络搜索' : '网络搜索');
                    const sep = m[0].includes(':') ? '：' : ' ';
                    return action + sep + m[2].trim();
                }
                return null;
            }
        },
        {
            words: ['no'],
            run(v) {
                if (/^No\s+more\s+older\s+messages,\s+showing\s+(\d+)\s+of\s+(\d+)$/i.test(v)) {
                    return v.replace(/^No\s+more\s+older\s+messages,\s+showing\s+(\d+)\s+of\s+(\d+)$/i, '已无更早消息，显示第 $1 条，共 $2 条');
                }
                return null;
            }
        },
        {
            words: ['select'],
            run(v) {
                if (/^Select\s+project,\s+current:\s*(.+)$/i.test(v) && !isLongProse(v)) {
                    return v.replace(/^Select\s+project,\s+current:\s*(.+)$/i, (m, proj) => {
                        const pCn = lookup(proj) || proj;
                        return '选择项目，当前：' + pCn;
                    });
                }
                return null;
            }
        },
        {
            // 任务状态动词：14 个分支统一合并
            words: ['checked', 'checking', 'killed', 'killing', 'started', 'starting', 'paused', 'pausing', 'resumed', 'resuming', 'created', 'creating', 'sent', 'sending'],
            run(v) {
                const taskVerbMatch = v.match(/^(Checked|Checking|Killed|Killing|Started|Starting|Paused|Pausing|Resumed|Resuming|Created|Creating|Sent input to|Sending input to)\s+task(?:\s+(.+))?$/i);
                if (taskVerbMatch && !isLongProse(v)) {
                    const actionKey = taskVerbMatch[1].toLowerCase();
                    const prefix = TASK_VERB_ACTIONS[actionKey] || (taskVerbMatch[1] + ' task ');
                    if (taskVerbMatch[2]) {
                        return prefix + translateTaskTarget(taskVerbMatch[2]);
                    }
                    return prefix.trim();
                }
                return null;
            }
        },
        {
            words: ['checked'],
            run(v) {
                if (/^Checked (.+)$/i.test(v) && !isLongProse(v)) {
                    return v.replace(/^Checked (.+)$/i, (match, prefix) => {
                        return verbCountPhrase(prefix, "已检查 ", "正在检查 ", "...");
                    });
                }
                return null;
            }
        },
        {
            words: ['checking'],
            run(v) {
                if (/^Checking (.+)$/i.test(v) && !isLongProse(v)) {
                    return v.replace(/^Checking (.+)$/i, (match, prefix) => {
                        return "正在检查 " + translateCountList(prefix);
                    });
                }
                return null;
            }
        },
        {
            words: ['killed'],
            run(v) {
                if (/^Killed (.+)$/i.test(v) && !isLongProse(v)) {
                    return v.replace(/^Killed (.+)$/i, (match, prefix) => {
                        return verbCountPhrase(prefix, "已终止 ", "正在终止 ", "...");
                    });
                }
                return null;
            }
        },
        {
            words: ['killing'],
            run(v) {
                if (/^Killing (.+)$/i.test(v) && !isLongProse(v)) {
                    return v.replace(/^Killing (.+)$/i, (match, prefix) => {
                        return "正在终止 " + translateCountList(prefix);
                    });
                }
                return null;
            }
        },
        {
            words: ['run'],
            run(v) {
                if (/^Run (.+)$/i.test(v) && !isLongProse(v)) {
                    return v.replace(/^Run (.+)$/i, (match, prefix) => {
                        if (/^command finished$/i.test(prefix)) return "命令执行完成";
                        if (/^task finished$/i.test(prefix)) return "任务执行完成";
                        const mNow = prefix.match(/^(.+?)\s+now$/i);
                        if (mNow) return "立即运行 " + mNow[1];
                        let trans = translateCountList(prefix);
                        if (trans !== prefix) return "运行 " + trans;
                        return "运行 " + translateTaskTarget(prefix);
                    });
                }
                return null;
            }
        },
        {
            words: ['load'],
            run(v) {
                if (/^Load older messages, showing (\d+) of (\d+)$/i.test(v)) {
                    return v.replace(/^Load older messages, showing (\d+) of (\d+)$/i, '加载更早的消息，当前显示 $1 / $2');
                }
                return null;
            }
        },
        {
            words: null,
            run(v) {
                if (/^(\d+) files? changed(\s*\+\d+\s*-\d+)?$/i.test(v)) {
                    return v.replace(/^(\d+) files? changed(\s*\+\d+\s*-\d+)?$/i, (match, num, diff) => {
                        return num + " 个文件已改动" + (diff || "");
                    });
                }
                return null;
            }
        },
        {
            // 合并：subagents / tasks running
            words: null,
            run(v) {
                const subagentsMatch = v.match(/^(\d+)\s+(subagents?\/tasks?|subagents?|tasks?)\s+running$/i);
                if (subagentsMatch) {
                    const num = subagentsMatch[1];
                    const targetType = subagentsMatch[2].toLowerCase();
                    let typeCn = '个任务';
                    if (targetType.startsWith('subagent') && targetType.includes('/')) typeCn = '个子智能体/任务';
                    else if (targetType.startsWith('subagent')) typeCn = '个子智能体';
                    return num + ' ' + typeCn + '正在运行';
                }
                return null;
            }
        },
        {
            words: null,
            run(v) {
                if (/^([\d,.]+\s+[a-zA-Z\s]+)(?:,\s*[\d,.]+\s+[a-zA-Z\s]+)*$/i.test(v)) {
                    const trans = translateCountList(v);
                    if (trans !== v) return trans;
                }
                return null;
            }
        },
        {
            words: null,
            run(v) {
                if (/^\+(\d+)\s+more\s+lines?$/i.test(v)) {
                    return v.replace(/^\+(\d+)\s+more\s+lines?$/i, '+$1 行');
                }
                return null;
            }
        },
        {
            words: ['showing'],
            run(v) {
                if (/^Showing\s+(\d+)\s+lines?$/i.test(v)) {
                    return v.replace(/^Showing\s+(\d+)\s+lines?$/i, '显示 $1 行');
                }
                return null;
            }
        },
        {
            words: ['permanently'],
            run(v) {
                if (/^Permanently delete (.+?), including (\d+) active conversations?\.?$/i.test(v)) {
                    return v.replace(/^Permanently delete (.+?), including (\d+) active conversations?\.?$/i, '永久删除 $1，包含 $2 个活跃会话。');
                }
                return null;
            }
        },
        {
            words: ['including'],
            run(v) {
                if (/^including (\d+) active conversations?\.?$/i.test(v)) {
                    return v.replace(/^including (\d+) active conversations?\.?$/i, "包含 $1 个活跃会话。");
                }
                return null;
            }
        },
        {
            words: ['all'],
            run(v) {
                if (/^All changes since (.+)$/i.test(v)) {
                    return v.replace(/^All changes since (.+)$/i, '自 $1 以来的所有更改');
                }
                return null;
            }
        },
        {
            words: ['all'],
            run(v) {
                if (/^All\s+(?:scheduled tasks?|automations?)\s+run\s+as\s+(.+?)\.?$/i.test(v)) {
                    return v.replace(/^All\s+(?:scheduled tasks?|automations?)\s+run\s+as\s+(.+?)\.?$/i, '所有计划任务均以 $1 模型运行。');
                }
                return null;
            }
        },
        {
            words: ['a'],
            run(v) {
                if (/^A\s+(?:scheduled task|automation)\s+with\s+ID\s+(.+?)\s+already\s+exists\.?$/i.test(v)) {
                    return v.replace(/^A\s+(?:scheduled task|automation)\s+with\s+ID\s+(.+?)\s+already\s+exists\.?$/i, 'ID 为 $1 的任务已存在。');
                }
                return null;
            }
        },
        {
            words: ['see'],
            run(v, orig, containerEl, scope) {
                if (/^See all \((\d+)\)$/i.test(v)) {
                    return v.replace(/^See all \((\d+)\)$/i, '显示全部 ($1)');
                }
                const mMoreType = v.match(/^See (\d+) more\s+(.+)$/i);
                if (mMoreType) {
                    const kind = mMoreType[2].trim();
                    const kindCn = translateString(kind, containerEl, scope) || kind;
                    const sep = /^[\u4e00-\u9fff]/.test(kindCn) ? '' : ' ';
                    return `显示另外 ${mMoreType[1]} 个${sep}${kindCn}`;
                }
                if (/^See (\d+) more$/i.test(v)) {
                    return v.replace(/^See (\d+) more$/i, '显示另外 $1 个...');
                }
                const mInShelf = v.match(/^See (more|less) in (.+)$/i);
                if (mInShelf) {
                    const where = mInShelf[2].trim();
                    const whereCn = translateString(where, containerEl, scope) || where;
                    const lead = /^[\u4e00-\u9fff]/.test(whereCn) ? '' : ' ';
                    const tail = /[\u4e00-\u9fff]$/.test(whereCn) ? '' : ' ';
                    return mInShelf[1].toLowerCase() === 'more'
                        ? `在${lead}${whereCn}${tail}中查看更多`
                        : `在${lead}${whereCn}${tail}中收起`;
                }
                const mMoreKind = v.match(/^See more\s+(.+)$/i);
                if (mMoreKind && !isLongProse(v)) {
                    const kind = mMoreKind[1].trim();
                    const kindCn = translateString(kind, containerEl, scope) || kind;
                    const sep = /^[\u4e00-\u9fff]/.test(kindCn) ? '' : ' ';
                    return `查看更多${sep}${kindCn}`;
                }
                return null;
            }
        },
        {
            words: ['available'],
            run(v) {
                if (/^Available AI Credits: (\d+)$/i.test(v)) {
                    return v.replace(/^Available AI Credits: (\d+)$/i, '可用 AI 额度: $1');
                }
                return null;
            }
        },
        {
            words: ['version'],
            run(v) {
                if (/^Version\s+([\d.]+)$/i.test(v)) {
                    return v.replace(/^Version\s+([\d.]+)$/i, '版本 $1');
                }
                return null;
            }
        },
        {
            words: null,
            run(v) {
                if (/^(\d+)(s|m|h|d|w|mo|yr)$/i.test(v)) {
                    return v.replace(/^(\d+)(s|m|h|d|w|mo|yr)$/i, (match, num, unit) => {
                        return num + agoUnitCn(unit) + "前";
                    });
                }
                return null;
            }
        },
        {
            // 紧凑相对时间 + ago："7h ago" / "1mo ago"（完整单词式由下条覆盖）
            words: null,
            run(v) {
                if (/^(\d+)\s*(s|m|h|d|w|mo|yr)\s+ago$/i.test(v)) {
                    return v.replace(/^(\d+)\s*(s|m|h|d|w|mo|yr)\s+ago$/i, (match, num, unit) => {
                        return num + ' ' + agoUnitCn(unit) + '前';
                    });
                }
                return null;
            }
        },
        {
            // 完整时间戳句式："3 hours ago" / "1 minute ago"（单节点形态；客户端拆分渲染时由字典分片键兜底）
            words: null,
            run(v) {
                if (/^(\d+)\s+(seconds?|minutes?|hours?|days?|weeks?|months?|years?)\s+ago$/i.test(v)) {
                    return v.replace(/^(\d+)\s+(seconds?|minutes?|hours?|days?|weeks?|months?|years?)\s+ago$/i, (m, num, unit) => {
                        return num + " " + agoUnitCn(unit) + "前";
                    });
                }
                return null;
            }
        },
        {
            // 纯时间数字与单位独立跨度：如 "10 seconds", "5 seconds", "3 minutes", "2 hours"
            words: null,
            generic: true,
            run(v) {
                const durationMatch = v.match(/^(\d+)\s*(seconds?|minutes?|hours?|days?|weeks?|months?|years?|mins?|hrs?|sec|ms)$/i);
                if (durationMatch) {
                    const num = durationMatch[1];
                    const unit = durationMatch[2].toLowerCase();
                    const unitMap = {
                        's': '秒', 'sec': '秒', 'second': '秒', 'seconds': '秒',
                        'm': '分钟', 'min': '分钟', 'mins': '分钟', 'minute': '分钟', 'minutes': '分钟',
                        'h': '小时', 'hr': '小时', 'hrs': '小时', 'hour': '小时', 'hours': '小时',
                        'd': '天', 'day': '天', 'days': '天',
                        'w': '周', 'week': '周', 'weeks': '周',
                        'month': '个月', 'months': '个月',
                        'year': '年', 'years': '年',
                        'ms': '毫秒'
                    };
                    const unitCn = unitMap[unit] || unit;
                    return num + ' ' + unitCn;
                }
                return null;
            }
        },
        {
            words: ['wait', 'timer'],
            generic: true,
            run(v) {
                // 1. 带 Prompt 前缀的定时器到期：如 "Wait for test completion: Timer has expired"
                const promptTimerMatch = v.match(/^(.+?):\s*Timer\s+has\s+expired\.?$/i);
                if (promptTimerMatch) {
                    let prompt = promptTimerMatch[1].trim();
                    const waitMatch = prompt.match(/^Wait\s+for\s+(.+)$/i);
                    if (waitMatch) {
                        const target = waitMatch[1].trim();
                        const targetMap = {
                            'test completion': '测试完成',
                            'task completion': '任务完成',
                            'command completion': '命令完成',
                            'lint to complete': '代码检查完成',
                            'tests to complete': '测试完成'
                        };
                        const targetCn = targetMap[target.toLowerCase()] || target;
                        prompt = '等待' + targetCn;
                    } else {
                        prompt = lookup(prompt) || prompt;
                    }
                    return prompt + '：定时器已到期';
                }
                // 2. 纯到期提示：如 "Timer has expired"
                if (/^Timer\s+has\s+expired\.?$/i.test(v)) {
                    return '定时器已到期';
                }
                return null;
            }
        },
        {
            words: ['are'],
            run(v) {
                if (/^Are you sure you want to delete (the |this )?(project group|project|workspace)?\s*(.+?)\??$/i.test(v)) {
                    return v.replace(/^Are you sure you want to delete (the |this )?(project group|project|workspace)?\s*(.+?)\??$/i, (match, article, type, name) => {
                        let typeStr = "";
                        if (type) {
                            const tLower = type.toLowerCase().trim();
                            if (tLower.includes('group')) typeStr = "项目分组";
                            else if (tLower === 'workspace') typeStr = "工作区";
                            else if (tLower === 'project') typeStr = "项目";
                        }
                        let artStr = "";
                        if (article) {
                            artStr = article.toLowerCase().startsWith('this') ? "此" : "该";
                        }
                        const prefixTarget = artStr + typeStr;
                        // 清洗结尾问号吞噬：裸类型句式（如 "…delete this project?"）中 "?" 会被 (.+?)\??$ 吞进名称捕获
                        const cleanName = String(name || '').replace(/\?+$/, '').trim();
                        return "您确定要删除" + prefixTarget + (cleanName ? " " + cleanName : "") + (cleanName ? " 吗？" : "吗？");
                    });
                }
                return null;
            }
        },
        {
            words: ['this'],
            run(v) {
                if (/^This will permanently delete (\d+) active conversations? within it\.?$/i.test(v)) {
                    return v.replace(/^This will permanently delete (\d+) active conversations? within it\.?$/i, '此操作将永久删除其中的 $1 个活跃会话。');
                }
                return null;
            }
        },
        {
            words: ['this'],
            run(v) {
                if (/^This will permanently delete (.+?) within it\.?$/i.test(v)) {
                    return v.replace(/^This will permanently delete (.+?) within it\.?$/i, '此操作将永久删除其中的 $1。');
                }
                return null;
            }
        },
        {
            words: null,
            run(v) {
                if (/^(.+?): context deadline exceeded$/i.test(v)) {
                    return v.replace(/^(.+?): context deadline exceeded$/i, '$1: 请求超时 (context deadline exceeded)');
                }
                return null;
            }
        },
        {
            words: null,
            run(v) {
                if (/^(.+?): i\/o timeout$/i.test(v)) {
                    return v.replace(/^(.+?): i\/o timeout$/i, '$1: I/O 超时 (i/o timeout)');
                }
                return null;
            }
        },
        {
            words: ['updated'],
            run(v) {
                if (/^Updated (.+)$/i.test(v) && !isLongProse(v)) {
                    return v.replace(/^Updated (.+)$/i, '更新于 $1');
                }
                return null;
            }
        },
        // 动态属性与控件正则
        {
            words: ['plugin'],
            run(v) {
                if (/^Plugin:\s*(.+)$/i.test(v)) {
                    return v.replace(/^Plugin:\s*(.+)$/i, '插件：$1');
                }
                return null;
            }
        },
        {
            words: ['plugins'],
            run(v, orig, node) {
                const m = v.match(/^Plugins in (.+)$/i);
                if (m) {
                    const shelf = m[1].trim();
                    const shelfTrans = translateString(shelf, node) || shelf;
                    const sep = /[\u4e00-\u9fff]$/.test(shelfTrans) ? '' : ' ';
                    return shelfTrans + sep + '分类下的插件';
                }
                return null;
            }
        },
        {
            words: ['details'],
            run(v, orig, node) {
                const m = v.match(/^Details for (.+)$/i);
                if (m) {
                    const item = m[1].trim();
                    const itemTrans = translateString(item, node) || item;
                    return itemTrans + ' 详情';
                }
                return null;
            }
        },
        {
            words: ['blocked'],
            run(v, orig, node) {
                const m = v.match(/^Blocked:\s*(.+)$/i);
                if (m) {
                    const reason = m[1].trim();
                    const reasonTrans = translateString(reason, node) || reason;
                    return '已阻塞：' + reasonTrans;
                }
                return null;
            }
        },
        {
            words: ['no'],
            run(v, orig, containerEl) {
                const mApps = v.match(/^No apps found for\s+"(.+)"\.?$/i);
                if (mApps) {
                    return `未找到与“${mApps[1]}”匹配的应用。`;
                }
                const mAuto = v.match(/^No (automations|scheduled tasks) match\s+[“"](.+)[”"]\.?$/i);
                if (mAuto) {
                    const kindCn = mAuto[1].toLowerCase() === 'automations' ? '自动化任务' : '计划任务';
                    return `未找到匹配“${mAuto[2]}”的${kindCn}。`;
                }
                const NOUN_MAP = {
                    automations: '自动化任务', automation: '自动化任务',
                    'scheduled tasks': '计划任务', 'scheduled task': '计划任务',
                    repositories: '仓库', hosts: '主机', skills: '技能', rules: '规则',
                    resources: '资源', environments: '环境', results: '结果', matches: '匹配项',
                    workspaces: '工作区', projects: '项目', extensions: '扩展', plugins: '插件',
                    coordinators: '协调器', instances: '实例', runs: '运行记录', comments: '评论',
                    handlers: '处理器', events: '事件', files: '文件', folders: '文件夹'
                };
                const trNoun = raw => NOUN_MAP[raw.toLowerCase()] || translateString(raw, containerEl, 0) || raw;
                const mMatch = v.match(/^No matching\s+([a-zA-Z0-9 _-]{2,40})\.?$/i);
                if (mMatch && !isCodeLikeText(mMatch[1])) {
                    return '无匹配的' + trNoun(mMatch[1].trim());
                }
                const mFound = v.match(/^No\s+([a-zA-Z0-9 _-]{2,40})\s+found\.?$/i);
                if (mFound && !isCodeLikeText(mFound[1])) {
                    return '未找到' + trNoun(mFound[1].trim());
                }
                const mYet = v.match(/^No\s+([a-zA-Z0-9 _-]{2,40})\s+yet\.?$/i);
                if (mYet && !isCodeLikeText(mYet[1])) {
                    return '暂无' + trNoun(mYet[1].trim());
                }
                return null;
            }
        },
        // 自动化调度与实体提示动态规则
        {
            words: ['daily', 'keep', 'step', 'an', 'a', 'created', 'deleted'],
            run(v, orig, containerEl, scope) {
                const mDaily = v.match(/^Daily at\s+(.+)$/i);
                if (mDaily) return `每天 ${mDaily[1]}`;
                const mKeep = v.match(/^Keep:\s*(.+)$/i);
                if (mKeep) {
                    const inner = mKeep[1].trim();
                    return '保持：' + (translateString(inner, containerEl, scope) || inner);
                }
                const mStep = v.match(/^Step (\d+) of (\d+)$/i);
                if (mStep) return `第 ${mStep[1]} / ${mStep[2]} 步`;
                const KIND_MAP = {
                    automation: '自动化任务',
                    'scheduled task': '计划任务',
                    coordinator: '协调器',
                    project: '项目',
                    workspace: '工作区',
                    rule: '规则',
                    skill: '技能'
                };
                const trKind = raw => KIND_MAP[raw.toLowerCase()] || translateString(raw, containerEl, scope) || raw;
                const mIdExists = v.match(/^An? (automation|scheduled task) with the ID\s+[“"](.+)[”"]\s+already exists\.?$/i);
                if (mIdExists) {
                    return `已存在 ID 为 “${mIdExists[2]}” 的${trKind(mIdExists[1])}。`;
                }
                const mNameRemote = v.match(/^An?\s+(.+?)\s+with this name already exists on this computer\. Run it remotely, or go back and rename it\.?$/i);
                if (mNameRemote) {
                    return `本机上已存在同名的${trKind(mNameRemote[1].trim())}。请改为远程运行，或返回并重命名。`;
                }
                const mNameExists = v.match(/^An?\s+([a-zA-Z _-]{2,30})\s+with this name already exists\.?$/i);
                if (mNameExists) {
                    return `已存在同名的${trKind(mNameExists[1].trim())}。`;
                }
                const mCreated = v.match(/^Created automation\s+[“"](.+)[”"]\.?$/i);
                if (mCreated) return `已创建自动化任务 “${mCreated[1]}”。`;
                const mDeleted = v.match(/^Deleted\s+[“"](.+)[”"]\.?$/i);
                if (mDeleted) return `已删除 “${mDeleted[1]}”。`;
                return null;
            }
        },
        {
            words: ['sonarqube', 'google'],
            run(v) {
                if (/^SonarQube is the AI code quality and security verification platform used by millions of developers to catch bugs, vulnerabilities, and leaked secrets\. This plugin enforces those standards in the agent coding loop:/i.test(v)) {
                    return 'SonarQube 是数百万开发者信赖的 AI 代码质量与安全验证平台，可用于捕获 Bug、安全漏洞与泄露密钥。此插件将在智能体编码闭环中强制执行这些标准：涵盖 40+ 种语言的 7,500+ 类问题检测、密钥扫描、智能体分析与质量门禁。';
                }
                if (/^Google does not control the availability or functionality of third party developer tools\. Your data from third party developer tools connected to your Antigravity instance may be shared with Google\..*found here:$/i.test(v)) {
                    return 'Google 无法控制第三方开发工具的可用性或功能。您从连接到 Antigravity 实例的第三方开发工具产生的相关数据可能会共享给 Google。Google 将按照此处所述的《Google 隐私权政策》保护此类数据：';
                }
                return null;
            }
        },
        // 模板字面量全覆盖扩展规则（连接、服务、状态变更与分页/行展开）
        {
            words: ['connect', 'disconnect', 'reconnect'],
            run(v, orig, containerEl, scope) {
                const mConnAny = v.match(/^Connect to\s+(.+?)\s+anyway\?$/i);
                if (mConnAny) return `是否仍要连接到 ${mConnAny[1]}？`;
                const mTo = v.match(/^Connect to\s+(.{2,50})$/i);
                if (mTo && !isLongProse(v) && !v.includes(',')) {
                    const target = mTo[1].trim();
                    return '连接到 ' + (lookup(target) || target);
                }
                const mApp = v.match(/^(Connect|Disconnect|Reconnect)\s+([A-Z0-9][A-Za-z0-9._ -]{1,50})$/);
                if (mApp && !isLongProse(v)) {
                    const actMap = { Connect: '连接 ', Disconnect: '断开连接 ', Reconnect: '重新连接 ' };
                    const target = mApp[2].trim();
                    return actMap[mApp[1]] + (translateString(target, containerEl, scope) || target);
                }
                return null;
            }
        },
        {
            words: ['models', 'push', 'pushed', 'publish', 'published', 'committed', 'amended'],
            run(v) {
                const mModels = v.match(/^Models within this group:\s*(.+)$/i);
                if (mModels) return `此配额组包含模型：${mModels[1]}`;
                const mPushN = v.match(/^Push (\d+) commits? to\s+(.+)$/i);
                if (mPushN) return `将 ${mPushN[1]} 个提交推送到 ${mPushN[2]}`;
                const mPushedN = v.match(/^Pushed (\d+) commits? to\s+(.+?)\.?$/i);
                if (mPushedN) return `已将 ${mPushedN[1]} 个提交推送到 ${mPushedN[2]}。`;
                const mPushedTo = v.match(/^Pushed to\s+(.+?)\.?$/i);
                if (mPushedTo) return `已推送到 ${mPushedTo[1]}。`;
                const mPub = v.match(/^Publish\s+(.+?)\s+to\s+([^\s]+)$/i);
                if (mPub) return `将 ${mPub[1]} 发布到 ${mPub[2]}`;
                const mPubed = v.match(/^Published\s+(.+?)\s+to\s+([^\s.]+)\.?$/i);
                if (mPubed) return `已将 ${mPubed[1]} 发布到 ${mPubed[2]}。`;
                const mCommitted = v.match(/^Committed to\s+(.+?)\.?$/i);
                if (mCommitted) return `已提交到 ${mCommitted[1]}。`;
                const mAmended = v.match(/^Amended commit on\s+(.+?)\.?$/i);
                if (mAmended) return `已修补 ${mAmended[1]} 上的提交。`;
                return null;
            }
        },
        {
            words: ['delete', 'configure', 'connected', 'couldn', 'enabled', 'restarted', 'started', 'cannot', 'install', 'move', 'search', 'system', 'detached', 'unfold', 'comment', 'bounding', 'build'],
            run(v, orig, containerEl, scope) {
                const mDelSq = v.match(/^Delete side question:\s*(.+)$/i);
                if (mDelSq) return `删除旁路提问：${mDelSq[1]}`;
                const mCfg = v.match(/^Configure\s+(.{1,80})$/i);
                if (mCfg && !isLongProse(v)) return `配置 ${mCfg[1]}`;
                const mConnTo = v.match(/^Connected to\s+(.+)$/i);
                if (mConnTo && !isLongProse(v)) return `已连接到 ${mConnTo[1]}`;
                const mCouldntConn = v.match(/^Couldn't connect to\s+(.+)$/i);
                if (mCouldntConn) return `无法连接到 ${mCouldntConn[1]}`;
                const mStateQuoted = v.match(/^(Enabled|Restarted|Started)\s+[“"](.+)[”"]\.?$/i);
                if (mStateQuoted) {
                    const stMap = { enabled: '已启用', restarted: '已重启', started: '已启动' };
                    return `${stMap[mStateQuoted[1].toLowerCase()]} “${mStateQuoted[2]}”。`;
                }
                const mInvalidFolder = v.match(/^Cannot add folder:\s*[“"](.+)[”"]\s+is not a valid folder location\.?$/i);
                if (mInvalidFolder) return `无法添加文件夹：“${mInvalidFolder[1]}”不是有效的文件夹位置。`;
                const mInUse = v.match(/^Install folder\s+[“"](.+)[”"]\s+is already in use\.?$/i);
                if (mInUse) return `安装文件夹“${mInUse[1]}”已被占用`;
                const mMove = v.match(/^Move to Group:\s*(.+)$/i);
                if (mMove) return `移动到分组：${mMove[1]}`;
                const mSearchG = v.match(/^Search Google for\s+[“"](.+)[”"]$/i);
                if (mSearchG) return `使用 Google 搜索“${mSearchG[1]}”`;
                const mSysDef = v.match(/^System default \((.+)\)$/i);
                if (mSysDef) return `系统默认 (${mSysDef[1]})`;
                const mDetached = v.match(/^Detached at ([0-9a-f]{6,40})$/i);
                if (mDetached) return `游离于 ${mDetached[1]}`;
                const mUnfold = v.match(/^Unfold lines (\d+)-(\d+)$/i);
                if (mUnfold) return `展开第 ${mUnfold[1]}-${mUnfold[2]} 行`;
                const mOnPage = v.match(/^(Comment|Bounding box|Search match) on page (\d+)$/i);
                if (mOnPage) {
                    const kindMap = { comment: '评论', 'bounding box': '边界框', 'search match': '搜索匹配项' };
                    return `第 ${mOnPage[2]} 页上的${kindMap[mOnPage[1].toLowerCase()]}`;
                }
                const mBuildWith = v.match(/^Build with\s+(.+?)\s+Plugins$/i);
                if (mBuildWith) {
                    const p = mBuildWith[1].trim();
                    return `使用 ${lookup(p) || p} 插件构建`;
                }
                return null;
            }
        },
        {
            words: null,
            generic: true,
            run(v, orig, containerEl, scope) {
                const mComments = v.match(/^(\d+)\s+comments?$/i);
                if (mComments) return `${mComments[1]} 条评论`;
                const mForcePush = v.match(/^(.+)\.\s+This commit is already pushed; amending will require a force push\.?$/i);
                if (mForcePush) {
                    const inner = mForcePush[1].trim();
                    const innerCn = translateString(inner, containerEl, scope) || inner;
                    return `${innerCn}。此提交已推送至远程；修补提交将需要强制推送 (force push)。`;
                }
                if (!isLongProse(v)) {
                    const mExp = v.match(/^(.{1,80})\s+\(Experimental\)$/i);
                    if (mExp) {
                        const inner = mExp[1].trim();
                        return (translateString(inner, containerEl, scope) || inner) + ' (实验性)';
                    }
                    const mRemote = v.match(/^(.{1,80})\s+\(Remote\)$/i);
                    if (mRemote) {
                        const inner = mRemote[1].trim();
                        return (translateString(inner, containerEl, scope) || inner) + ' (远程)';
                    }
                    const mUnavail = v.match(/^(.{1,80})\s+\(unavailable\)$/i);
                    if (mUnavail) {
                        const inner = mUnavail[1].trim();
                        return (translateString(inner, containerEl, scope) || inner) + ' (不可用)';
                    }
                    const mDef = v.match(/^(.{1,80})\s+\(Default\)$/i);
                    if (mDef) {
                        const inner = mDef[1].trim();
                        return (translateString(inner, containerEl, scope) || inner) + ' (默认)';
                    }
                }
                return null;
            }
        },
        {
            words: ['hide', 'multiple', 'set'],
            run(v) {
                const mHide = v.match(/^Hide\s+(.+?)\s+from this list$/i);
                if (mHide) return `从列表中隐藏 ${mHide[1]}`;
                const mMult = v.match(/^Multiple (markers|search matches) near page (\d+)$/i);
                if (mMult) {
                    const kindCn = mMult[1].toLowerCase() === 'markers' ? '标记' : '搜索匹配项';
                    return `第 ${mMult[2]} 页附近有多个${kindCn}`;
                }
                const mSetUp = v.match(/^Set up\s+(.{1,40})$/i);
                if (mSetUp && !isLongProse(v)) {
                    const t = mSetUp[1].trim();
                    return '配置 ' + (lookup(t) || t);
                }
                return null;
            }
        },
        {
            words: ['every'],
            run(v, orig, node) {
                const m = v.match(/^Every (\d+) (minutes|hours)(?: on (.+))?$/i);
                if (m) {
                    const unitCn = m[2].toLowerCase() === 'minutes' ? '分钟' : '小时';
                    if (m[3]) {
                        const day = translateString(m[3].trim(), node) || m[3].trim();
                        return `每隔 ${m[1]} ${unitCn} (${day})`;
                    }
                    return `每隔 ${m[1]} ${unitCn}`;
                }
                return null;
            }
        },
        {
            words: ['toggle'],
            run(v) {
                if (/^Toggle\s+(.+)$/i.test(v)) {
                    return v.replace(/^Toggle\s+(.+)$/i, '切换 $1');
                }
                return null;
            }
        },
        {
            words: ['enter'],
            run(v) {
                if (/^Enter\s+(.+?)\s+name\.\.\.$/i.test(v)) {
                    return v.replace(/^Enter\s+(.+?)\s+name\.\.\.$/i, (m, name) => {
                        const nameCn = name === 'scheduled task' ? '计划任务' : (name === 'automation' ? '自动化' : name);
                        return '输入' + nameCn + '名称...';
                    });
                }
                return null;
            }
        },
        {
            words: ['enter'],
            run(v) {
                if (/^Enter a prompt for the agent to run\.\.\.$/i.test(v)) {
                    return '输入供智能体执行的提示词...';
                }
                return null;
            }
        },
        {
            words: ['close'],
            run(v, orig, node) {
                const m = v.match(/^Close\s+(.+)$/i);
                if (m) {
                    const target = m[1].trim();
                    const targetTrans = translateString(target, node) || target;
                    return '关闭 ' + targetTrans;
                }
                return null;
            }
        },
        // WSL 动态提示规则
        {
            words: ['this'],
            run(v) {
                const m = v.match(/^This folder belongs to the WSL distro "([^"]+)", but this window is connected to "([^"]+)"\.?$/i);
                if (m) {
                    return `此文件夹属于 WSL 发行版 "${m[1]}"，但当前窗口已连接至 "${m[2]}"。`;
                }
                return null;
            }
        },
        {
            words: ['this'],
            run(v) {
                const m = v.match(/^This location cannot be opened in WSL:\s*(.*)$/i);
                if (m) {
                    return '无法在 WSL 中打开此位置：' + m[1];
                }
                return null;
            }
        },
        {
            words: ['installing'],
            run(v) {
                const m = v.match(/^Installing into (.+?)(…|\.\.\.)$/i);
                if (m) {
                    return '正在安装到 ' + m[1] + m[2];
                }
                return null;
            }
        },
        {
            words: ['setting'],
            run(v) {
                const m = v.match(/^Setting up WSL:\s*(.+)$/i);
                if (m) {
                    return '正在配置 WSL：' + m[1];
                }
                return null;
            }
        },
        {
            words: ['the'],
            run(v) {
                const m = v.match(/^The WSL distro "([^"]+)" is no longer installed\.?$/i);
                if (m) {
                    return `WSL 发行版 "${m[1]}" 已不再安装在系统中。`;
                }
                return null;
            }
        },
        {
            words: ['failed'],
            run(v, orig, containerEl, scope) {
                const m = v.match(/^Failed to install the server into WSL distro "([^"]+)":(?:\s*(.*))?$/i);
                if (m) {
                    const sep = (orig && orig.includes('\n')) ? '\n' : ' ';
                    const rest = m[2] ? (sep + m[2]) : '';
                    return `无法将服务端安装到 WSL 发行版 "${m[1]}"：${rest}`;
                }
                const mQuoted = v.match(/^Failed to (start|save|update|delete|create|archive)\s+[“"](.+)[”"]\.?$/i);
                if (mQuoted) {
                    const vMap = { start: '启动', save: '保存', update: '更新', delete: '删除', create: '创建', archive: '归档' };
                    return `${vMap[mQuoted[1].toLowerCase()]} “${mQuoted[2]}” 失败`;
                }
                const mSaveDetail = v.match(/^Failed to save (settings|project|project settings|project permissions|cloud permission settings|project Google3 configuration):\s*(.+)$/i);
                if (mSaveDetail) {
                    const sMap = {
                        settings: '设置',
                        project: '项目',
                        'project settings': '项目设置',
                        'project permissions': '项目权限',
                        'cloud permission settings': '云端权限设置',
                        'project google3 configuration': '项目 Google3 配置'
                    };
                    return `保存${sMap[mSaveDetail[1].toLowerCase()]}失败：${mSaveDetail[2]}`;
                }
                const mActDetail = v.match(/^Failed to (resolve folder|select workspace|delete recordings|remove plugin|toggle plugin|update agent|remove agent|save configuration|create project|unarchive project|load PDF|write MCP config):\s*(.+)$/i);
                if (mActDetail) {
                    const aMap = {
                        'resolve folder': '解析文件夹',
                        'select workspace': '选择工作区',
                        'delete recordings': '删除录制记录',
                        'remove plugin': '移除插件',
                        'toggle plugin': '切换插件状态',
                        'update agent': '更新智能体',
                        'remove agent': '移除智能体',
                        'save configuration': '保存配置',
                        'create project': '创建项目',
                        'unarchive project': '取消归档项目',
                        'load pdf': '加载 PDF',
                        'write mcp config': '写入 MCP 配置'
                    };
                    return `${aMap[mActDetail[1].toLowerCase()]}失败：${mActDetail[2]}`;
                }
                const mEnablePlug = v.match(/^Failed to enable plugin\s+(.+)$/i);
                if (mEnablePlug) return `启用插件 ${mEnablePlug[1]} 失败`;
                const mKind = v.match(/^Failed to (create|delete|archive|unarchive|update)\s+([^:]{2,50}?)\.?$/i);
                if (mKind && !isLongProse(v)) {
                    const kMap = { create: '创建', delete: '删除', archive: '归档', unarchive: '取消归档', update: '更新' };
                    const noun = mKind[2].trim();
                    const nounCn = translateString(noun, containerEl, scope) || noun;
                    return `${kMap[mKind[1].toLowerCase()]}${nounCn}失败`;
                }
                return null;
            }
        },
        {
            words: ['mark'],
            run(v) {
                const m = v.match(/^Mark (?:all )?(\d+) conversations? as read$/i);
                if (m) {
                    return m[0].toLowerCase().includes('all')
                        ? `将全部 ${m[1]} 个会话标记为已读`
                        : `将 ${m[1]} 个会话标记为已读`;
                }
                return null;
            }
        },
        {
            words: ['are'],
            run(v) {
                const m = v.match(/^Are you sure you want to mark (?:all )?(\d+) conversations? as read\? This action cannot be undone\.$/i);
                if (m) {
                    return m[0].toLowerCase().includes('all')
                        ? `确定将全部 ${m[1]} 个会话标记为已读吗？此操作无法撤销。`
                        : `确定将 ${m[1]} 个会话标记为已读吗？此操作无法撤销。`;
                }
                return null;
            }
        },
        {
            words: ['shortcut'],
            run(v) {
                const m = v.match(/^Shortcut\s+(.+?)\s+for\s+(.+)$/i);
                if (m) {
                    const key = m[1].trim();
                    const actionCn = translateActionLabel(m[2]);
                    return `${actionCn} (快捷键 ${key})`;
                }
                return null;
            }
        },
        {
            words: ['add'],
            run(v) {
                const m = v.match(/^Add shortcut for\s+(.+)$/i);
                if (m) {
                    return `为“${translateActionLabel(m[1])}”添加快捷键`;
                }
                return null;
            }
        },
        {
            words: ['turn'],
            run(v) {
                const m = v.match(/^Turn\s+(\d+)\s+of\s+(\d+)$/i);
                if (m) {
                    return `第 ${m[1]} / ${m[2]} 轮`;
                }
                return null;
            }
        },
        {
            words: ['go'],
            run(v) {
                const m = v.match(/^Go to turn\s+(\d+)\s+of\s+(\d+)$/i);
                if (m) {
                    return `跳转到第 ${m[1]} / ${m[2]} 轮`;
                }
                return null;
            }
        },
        {
            words: ['still'],
            run(v) {
                const m = v.match(/^Still thinking(?:,\s*(\d+)\s*(?:seconds?|s))?$/i);
                if (m) {
                    return m[1] ? `正在深入思考，已用时 ${m[1]} 秒` : `正在深入思考...`;
                }
                return null;
            }
        },
        {
            words: ['editing'],
            run(v) {
                const m = v.match(/^Editing\s+([^\s]+)$/i);
                if (m && isLikelyFileTarget(m[1])) {
                    return `正在编辑 ${m[1]}`;
                }
                return null;
            }
        },
        {
            words: ['analyzing'],
            run(v) {
                const m = v.match(/^Analyzing\s+([^\s]+)$/i);
                if (m && isLikelyFileTarget(m[1])) {
                    return `正在分析 ${m[1]}`;
                }
                return null;
            }
        },
        {
            words: ['open', 'remove'],
            run(v) {
                const mImg = v.match(/^(Open|Remove)\s+(.+\.(?:png|jpg|jpeg|gif|webp|svg|bmp|ico))$/i);
                if (mImg) {
                    return (mImg[1].toLowerCase() === 'open' ? '打开 ' : '移除 ') + mImg[2];
                }
                const mSkill = v.match(/^Open\s+(.+?)\s+skill$/i);
                if (mSkill) return `打开 ${mSkill[1]} 技能`;
                const mPlugin = v.match(/^Open the\s+(.+?)\s+plugin$/i);
                if (mPlugin) return `打开 ${mPlugin[1]} 插件`;
                const mSub = v.match(/^Open Subagent:\s*(.+?)\s+\((.+)\)$/i);
                if (mSub) return `打开子智能体：${mSub[1]} (${mSub[2]})`;
                const mSubSimple = v.match(/^Open Subagent:\s*(.+)$/i);
                if (mSubSimple) return `打开子智能体：${mSubSimple[1]}`;
                const mConv = v.match(/^Open conversation\s+(.{1,60})$/i);
                if (mConv) return `打开会话 ${mConv[1]}`;
                const mInApp = v.match(/^Open in\s+(.{1,40})$/i);
                if (mInApp && !isLongProse(v)) {
                    const app = mInApp[1].trim();
                    return `在 ${lookup(app) || app} 中打开`;
                }
                const mRecent = v.match(/^Remove\s+(.+?)\s+from Recent$/i);
                if (mRecent) return `从最近记录中移除 ${mRecent[1]}`;
                const mFromList = v.match(/^Remove\s+(.+?)\s+from list$/i);
                if (mFromList) return `从列表中移除 ${mFromList[1]}`;
                const mCtx = v.match(/^Remove context from\s+(.+)$/i);
                if (mCtx) return `移除来自 ${mCtx[1]} 的上下文`;
                const mRm = v.match(/^Remove shortcut\s+(.+?)\s+for\s+(.+)$/i);
                if (mRm) {
                    return `移除快捷键 ${mRm[1].trim()} (${translateActionLabel(mRm[2])})`;
                }
                return null;
            }
        },
        {
            words: ['where'],
            run(v) {
                const m = v.match(/^Where the agent runs,\s*current:\s*(.+)$/i);
                if (m) {
                    const val = m[1].trim();
                    const valCn = lookup(val) || translateDynamicText(val, val) || val;
                    return `代理运行位置，当前：${valCn}`;
                }
                return null;
            }
        },
        {
            words: ['forked'],
            run(v) {
                const m = v.match(/^Forked from\s+(.+)$/i);
                if (m) {
                    return `派生自 ${m[1]}`;
                }
                return null;
            }
        },
        {
            words: ['hey'],
            run(v) {
                const mBuild = v.match(/^Hey\s+(.+?),\s+what should we build today\?$/i);
                if (mBuild) {
                    return mBuild[1].trim().toLowerCase() === 'there'
                        ? '你好，今天想构建什么？'
                        : `你好，${mBuild[1].trim()}，今天想构建什么？`;
                }
                const mBang = v.match(/^Hey\s+([^\s!]{1,32})!$/i);
                if (mBang) {
                    return mBang[1].toLowerCase() === 'there' ? '你好！' : `你好，${mBang[1]}！`;
                }
                return null;
            }
        },
        {
            words: ['welcome'],
            run(v) {
                const m = v.match(/^Welcome back(?:,\s+(.+?))?\.\s+Where should we pick up\?$/i);
                if (m) {
                    return `欢迎回来${m[1] ? '，' + m[1].trim() : ''}。我们从哪里继续？`;
                }
                return null;
            }
        },
        {
            words: ['good'],
            run(v) {
                const m = v.match(/^Good to see you(?:,\s+(.+?))?\.\s+What's next\?$/i);
                if (m) {
                    return `很高兴再次见到你${m[1] ? '，' + m[1].trim() : ''}。接下来做什么？`;
                }
                return null;
            }
        },
        {
            words: ['gemini', 'claude', 'gpt', 'openai', 'anthropic'],
            run(v) {
                const m = v.match(/^(Gemini|Claude|GPT|OpenAI|Anthropic)(.*?)\s+(Daily|Weekly)\s+Limit$/i);
                if (m) {
                    const kind = m[3].toLowerCase() === 'daily' ? '每日限额' : '每周限额';
                    return `${m[1]}${m[2]} ${kind}`;
                }
                return null;
            }
        },
        // 2.33.0 内置浏览器浏览数据、端口预览、证书与设备连接动态提示
        {
            words: ['delete', 'deleted', 'the', 'nothing', 'resume', 'no', 'check', 'an', 'this'],
            run(v) {
                const mDelCk = v.match(/^Delete cookies for (.+)$/i);
                if (mDelCk) return `删除 ${mDelCk[1]} 的 Cookie`;
                const mDeldCk = v.match(/^Deleted cookies for (.+)$/i);
                if (mDeldCk) return `已删除 ${mDeldCk[1]} 的 Cookie`;
                const mPrevPort = v.match(/^The preview did not respond on port (\d+)\.?$/i);
                if (mPrevPort) return `预览服务未在端口 ${mPrevPort[1]} 上响应。`;
                const mNoPort = v.match(/^Nothing is running on port (\d+)\.?$/i);
                if (mNoPort) return `端口 ${mNoPort[1]} 上没有运行中的服务`;
                const mResPort = v.match(/^Resume the conversation to start its workspace again, then start the server on port (\d+) and retry\.?$/i);
                if (mResPort) return `请恢复会话以重新启动其工作区，然后在端口 ${mResPort[1]} 上启动服务并重试。`;
                const mNoSrv = v.match(/^No server is listening on port (\d+) inside the remote workspace\. Start it, or ask the agent to, then retry\.?$/i);
                if (mNoSrv) return `远程工作区内的端口 ${mNoSrv[1]} 上没有服务在监听。请启动服务（或让智能体启动）后重试。`;
                const mCert = v.match(/^The certificate was rejected \((.+)\)\.?$/i);
                if (mCert) return `证书已被拒绝（${mCert[1]}）。`;
                const mTypo = v.match(/^Check if there is a typo in (.+), or open the page in your external browser\.?$/i);
                if (mTypo) {
                    const target = mTypo[1] === 'the address' ? '地址' : mTypo[1];
                    return `请检查${target}是否有拼写错误，或在外部浏览器中打开该页面。`;
                }
                const mEmbSays = v.match(/^An embedded page at (.+) says$/i);
                if (mEmbSays) return `位于 ${mEmbSays[1]} 的嵌入页面显示`;
                const mDev = v.match(/^(This page|An embedded page on this page|An embedded page at .+) wants to connect to (a HID device|a USB device|a serial port)$/i);
                if (mDev) {
                    const devMap = { 'a hid device': 'HID 设备', 'a usb device': 'USB 设备', 'a serial port': '串口设备' };
                    const devCn = devMap[mDev[2].toLowerCase()] || mDev[2];
                    const src = mDev[1];
                    if (/^This page$/i.test(src)) return `此页面想要连接到 ${devCn}`;
                    if (/^An embedded page on this page$/i.test(src)) return `此页面上的嵌入页面想要连接到 ${devCn}`;
                    const host = src.replace(/^An embedded page at\s+/i, '');
                    return `位于 ${host} 的嵌入页面想要连接到 ${devCn}`;
                }
                const mMcpCfg = v.match(/^The (.+?) MCP server requires configuration parameters before it can be started\.?$/i);
                if (mMcpCfg) return `${mMcpCfg[1]} MCP 服务器需要先配置参数才能启动。`;
                const mNoPlug = v.match(/^No plugins found for "(.+)"\.?$/i);
                if (mNoPlug) return `未找到与“${mNoPlug[1]}”匹配的插件。`;
                const mNoMcp = v.match(/^No MCP servers found for "(.+)"$/i);
                if (mNoMcp) return `未找到与“${mNoMcp[1]}”匹配的 MCP 服务器`;
                const mNoAud = v.match(/^No audio from (.+)$/i);
                if (mNoAud) return `未检测到来自 ${mNoAud[1]} 的音频`;
                const mNoHostsIn = v.match(/^No hosts in (.+?) yet(\.\s*Type one above\.)?$/i);
                if (mNoHostsIn) return mNoHostsIn[2] ? `${mNoHostsIn[1]} 中暂无主机，请在上方手动输入。` : `${mNoHostsIn[1]} 中暂无主机`;
                const mWinHost = v.match(/^This window's agents, files, and terminals are on (.+?)\.?$/i);
                if (mWinHost) return `此窗口的智能体、文件和终端均位于 ${mWinHost[1]}。`;
                return null;
            }
        },
        // 2.33.0 子智能体、计划、队列、批注、侧栏追问与快捷键冲突规则
        {
            words: ['show', 'showing', 'plan', 'question', 'message', 'view', 'side', 'edit', 'sort', 'marked', 'turn', 'stop', 'proceed', 'fold', 'conflicts', 'conflict', 'recording', 'reset'],
            run(v) {
                const mMoreSub = v.match(/^Show (\d+) more subagents?$/i);
                if (mMoreSub) return `显示另外 ${mMoreSub[1]} 个子智能体`;
                const mEarlier = v.match(/^Show (\d+) earlier steps?$/i);
                if (mEarlier) return `显示更早的 ${mEarlier[1]} 个步骤`;
                const mShowAgain = v.match(/^Show (.+?) in the list again$/i);
                if (mShowAgain) return `在列表中重新显示 ${mShowAgain[1]}`;
                const mLatestBr = v.match(/^Showing latest (\d+) browser steps?$/i);
                if (mLatestBr) return `正在显示最近 ${mLatestBr[1]} 个浏览器步骤`;
                const mFirstRef = v.match(/^Showing first (\d+) references?$/i);
                if (mFirstRef) return `显示前 ${mFirstRef[1]} 处引用`;
                const mShowingAgain = v.match(/^Showing (.+?) again$/i);
                if (mShowingAgain) return `已重新显示 ${mShowingAgain[1]}`;
                const mPlan = v.match(/^Plan,\s*(\d+)\s+of\s+(\d+)\s+steps done$/i);
                if (mPlan) return `计划，已完成 ${mPlan[1]} / ${mPlan[2]} 步`;
                const mQ = v.match(/^Question\s+(\d+)\s+of\s+(\d+)$/i);
                if (mQ) return `第 ${mQ[1]} / ${mQ[2]} 个问题`;
                const mQueue = v.match(/^Message queued\.\s*(\d+)\s+messages? in queue\.?$/i);
                if (mQueue) return `消息已加入队列。队列中共有 ${mQueue[1]} 条消息。`;
                const mViewBoth = v.match(/^View (\d+) help(?: items?)? and (\d+) side questions?$/i);
                if (mViewBoth) return `查看 ${mViewBoth[1]} 条帮助和 ${mViewBoth[2]} 个侧栏追问`;
                const mViewHelp = v.match(/^View (\d+) help(?: items?)?$/i);
                if (mViewHelp) return `查看 ${mViewHelp[1]} 条帮助`;
                const mViewSq = v.match(/^View (\d+) side questions?$/i);
                if (mViewSq) return `查看 ${mViewSq[1]} 个侧栏追问`;
                const mSqTitle = v.match(/^Side Question:\s*(.+)$/i);
                if (mSqTitle) return `侧栏追问：${mSqTitle[1]}`;
                const mEditSq = v.match(/^Edit side question title:\s*(.+)$/i);
                if (mEditSq) return `编辑侧栏追问标题：${mEditSq[1]}`;
                const mSortAct = v.match(/^Sort and filter conversations \((\d+) active\)$/i);
                if (mSortAct) return `排序和筛选会话（已启用 ${mSortAct[1]} 项）`;
                const mMarked = v.match(/^Marked (\d+) conversations? as read$/i);
                if (mMarked) return `已将 ${mMarked[1]} 个会话标记为已读`;
                const mTurn = v.match(/^Turn\s+(\d+)$/i);
                if (mTurn) return `第 ${mTurn[1]} 轮`;
                const mStopSel = v.match(/^Stop (\d+) selected$/i);
                if (mStopSel) return `停止已选的 ${mStopSel[1]} 项`;
                const mStopSrv = v.match(/^Stop the Antigravity server on (.+?)\?$/i);
                if (mStopSrv) return `是否停止 ${mStopSrv[1]} 上的 Antigravity 服务？`;
                const mProceed = v.match(/^Proceed with implementation plan and (\d+) comments?$/i);
                if (mProceed) return `带着 ${mProceed[1]} 条批注继续实施计划`;
                const mFold = v.match(/^Fold lines (\d+)-(\d+)$/i);
                if (mFold) return `折叠第 ${mFold[1]}-${mFold[2]} 行`;
                const mConfRep = v.match(/^Conflicts with "(.+)" \(press Enter to replace\)$/i);
                if (mConfRep) return `与“${mConfRep[1]}”冲突（按 Enter 替换）`;
                const mConfMenu = v.match(/^Conflicts with "(.+)" \(managed by application menu\)$/i);
                if (mConfMenu) return `与“${mConfMenu[1]}”冲突（由应用菜单管理）`;
                const mConfAsk = v.match(/^Conflicts with your configured Ask permission:\s*(.+)$/i);
                if (mConfAsk) return `与您配置的询问权限冲突：${mConfAsk[1]}`;
                const mConf = v.match(/^Conflicts with "(.+)"$/i);
                if (mConf) return `与“${mConf[1]}”冲突`;
                const mConfAlso = v.match(/^Conflict:\s*also assigned to (.+)$/i);
                if (mConfAlso) return `冲突：也已分配给 ${mConfAlso[1]}`;
                const mRecKey = v.match(/^Recording shortcut for (.+?)\. Press keys to bind, Enter to save, Escape to cancel\.?$/i);
                if (mRecKey) return `正在为“${translateActionLabel(mRecKey[1])}”录制快捷键。请按下组合键进行绑定，按 Enter 保存，按 Esc 取消。`;
                const mRecLim = v.match(/^Recording exceeds ([\d.]+)MB limit \(([\d.]+)MB\)$/i);
                if (mRecLim) return `录音超出 ${mRecLim[1]}MB 上限（${mRecLim[2]}MB）`;
                const mResetDef = v.match(/^Reset (.+?) to default$/i);
                if (mResetDef) return `将 ${translateActionLabel(mResetDef[1])} 重置为默认`;
                const mResetOvr = v.match(/^Reset (\d+) overrides?$/i);
                if (mResetOvr) return `重置 ${mResetOvr[1]} 项覆盖设置`;
                return null;
            }
        },
        // 2.33.0 插件包 Bundles、上下文预算、MCP 认证、权限与远程 SSH 动态提示
        {
            words: ['exceeded', 'all', 'add', 'adding', 'review', 'search', 'mcp', 'auth', 'authorization', 'label', 'secret', 'new', 'make', 'account', 'included', 'installed', 'save', 'requesting', 'requires', 'microphone', 'voice', 'playback', 'zoom', 'go', 'page', 'branch', 'couldn', 'you', 'removed', 'hid', 'credentials', 'runs', 'using', 'file', 'total', 'exited', 'process', 'select', 'switch', 'manage', 'when', 'receive', 'welcome', 'sorry', 'further', 'choose', 'environment', 'compare', 'not', 'allow', 'finish', 'ssh', 'connecting', 'downloading', 'moving', 'replacing', 'restarting', 'starting', 'uploading'],
            run(v) {
                const mRuleBud = v.match(/^Exceeded the rules token budget\. Full rule content \(([\d,]+) tokens\) was replaced with a lightweight file-path pointer in context\.?$/i);
                if (mRuleBud) return `超出规则 Token 预算。完整规则内容（${mRuleBud[1]} tokens）已在上下文中替换为轻量级文件路径指针。`;
                const mCustBud = v.match(/^Exceeded the customization token budget \(([\d,]+) tokens\) and was excluded from context\.?$/i);
                if (mCustBud) return `超出自定义 Token 预算（${mCustBud[1]} tokens），已从上下文中排除。`;
                const mAllMcpBud = v.match(/^All tools in this MCP server \(([\d,]+) tokens\) exceeded the customization budget and were excluded from context\.?$/i);
                if (mAllMcpBud) return `此 MCP 服务器中的所有工具（${mAllMcpBud[1]} tokens）超出自定义预算，已从上下文中排除。`;
                const mAddBundle = v.match(/^Add bundle (.+)$/i);
                if (mAddBundle) return `添加插件包 ${mAddBundle[1]}`;
                const mAddingPlug = v.match(/^Adding plugins from (.+)$/i);
                if (mAddingPlug) return `正在从 ${mAddingPlug[1]} 添加插件`;
                const mRevInst = v.match(/^Review (.+?) before installing$/i);
                if (mRevInst) return `安装前审查 ${mRevInst[1]}`;
                const mRevPerm = v.match(/^Review permissions for (.+)$/i);
                if (mRevPerm) return `审查 ${mRevPerm[1]} 的权限`;
                const mSearchMkt = v.match(/^Search for "(.+)" in the Marketplace$/i);
                if (mSearchMkt) return `在插件市场中搜索“${mSearchMkt[1]}”`;
                const mMcpAuth = v.match(/^MCP server (.+?) requires authentication$/i);
                if (mMcpAuth) return `MCP 服务器 ${mMcpAuth[1]} 需要身份验证`;
                const mAuthCode = v.match(/^Auth(?:orization)? code for (.+)$/i);
                if (mAuthCode) return `${mAuthCode[1]} 的授权码`;
                const mLabelFor = v.match(/^Label for (.+)$/i);
                if (mLabelFor) return `${mLabelFor[1]} 的标签`;
                const mNewSec = v.match(/^Secret for a new (.+?) account$/i);
                if (mNewSec) return `新 ${mNewSec[1]} 账号的密钥`;
                const mSec = v.match(/^Secret for (.+)$/i);
                if (mSec) return `${mSec[1]} 的密钥`;
                const mNewSecFor = v.match(/^New secret for (.+)$/i);
                if (mNewSecFor) return `${mNewSecFor[1]} 的新密钥`;
                const mMakeDef = v.match(/^Make (.+?) the default (.+?) account$/i);
                if (mMakeDef) return `将 ${mMakeDef[1]} 设为默认 ${mMakeDef[2]} 账号`;
                const mAccMcp = v.match(/^Account this MCP server uses:\s*(.+)$/i);
                if (mAccMcp) return `此 MCP 服务器使用的账号：${mAccMcp[1]}`;
                const mIncInst = v.match(/^(Included by|Installed in)\s+(.+)$/i);
                if (mIncInst) return (mIncInst[1].toLowerCase() === 'included by' ? '包含于 ' : '安装于 ') + mIncInst[2];
                const mSaveRule = v.match(/^Save rule to always allow (.+?)\?$/i);
                if (mSaveRule) return `是否保存规则以始终允许 ${mSaveRule[1]}？`;
                const mReqPerm = v.match(/^Requesting permission to ([a-z]+)\s+(.+)$/i);
                if (mReqPerm) {
                    const actMap = { access: '访问', read: '读取', write: '写入', run: '运行', execute: '执行', download: '下载', connect: '连接' };
                    const actCn = actMap[mReqPerm[1].toLowerCase()] || mReqPerm[1];
                    return `正在请求${actCn} ${mReqPerm[2]} 的权限`;
                }
                const mReqMan = v.match(/^Requires manual confirmation:\s*(.+)$/i);
                if (mReqMan) return `需要手动确认：${mReqMan[1]}`;
                const mMicBlk = v.match(/^Microphone blocked\. Allow in (.+?)\.?$/i);
                if (mMicBlk) return `麦克风已被阻止。请在 ${lookup(mMicBlk[1]) || mMicBlk[1]} 中允许访问。`;
                const mMicDen = v.match(/^Microphone access for (.+?) was denied\. Quit and reopen the app to be asked again\.?$/i);
                if (mMicDen) return `${mMicDen[1]} 的麦克风访问权限已被拒绝。请退出并重新打开应用以再次请求授权。`;
                const mMicNo = v.match(/^Microphone access for (.+?) wasn't allowed\.?$/i);
                if (mMicNo) return `未允许 ${mMicNo[1]} 访问麦克风。`;
                const mVoiceSpd = v.match(/^Voice speed,\s*([\d.]+)x$/i);
                if (mVoiceSpd) return `语速，${mVoiceSpd[1]}x`;
                const mPlaySpd = v.match(/^Playback speed ([\d.]+)x$/i);
                if (mPlaySpd) return `播放速度 ${mPlaySpd[1]}x`;
                const mZoom = v.match(/^Zoom (\d+)%, reset to fit$/i);
                if (mZoom) return `缩放 ${mZoom[1]}%，点击重置为适应窗口`;
                const mGoSlide = v.match(/^Go to slide (\d+)$/i);
                if (mGoSlide) return `跳转到第 ${mGoSlide[1]} 张幻灯片`;
                const mGoPage = v.match(/^Go to page (\d+)$/i);
                if (mGoPage) return `跳转到第 ${mGoPage[1]} 页`;
                const mPageFail = v.match(/^Page (\d+) failed to load$/i);
                if (mPageFail) return `第 ${mPageFail[1]} 页加载失败`;
                const mBrGone = v.match(/^Branch (.+?) no longer exists$/i);
                if (mBrGone) return `分支 ${mBrGone[1]} 已不存在`;
                const mCouldSw = v.match(/^Couldn't switch to (.+?):\s*(.+)$/i);
                if (mCouldSw) return `无法切换到 ${mCouldSw[1]}：${mCouldSw[2]}`;
                const mCouldBr = v.match(/^Couldn't save base branch:\s*(.+)$/i);
                if (mCouldBr) return `无法保存基础分支：${mCouldBr[1]}`;
                const mCouldRmRec = v.match(/^Couldn't remove (.+?) from Recent$/i);
                if (mCouldRmRec) return `无法从最近记录中移除 ${mCouldRmRec[1]}`;
                const mSignOn = v.match(/^You're signing in on (.+?)\. Your sign-in stays on that machine\.?$/i);
                if (mSignOn) return `您正在 ${mSignOn[1]} 上登录。登录状态仅保存在该机器上。`;
                const mNeedCr = v.match(/^You need (at least [\d,.]+|more) AI Credits to send messages\. To continue using (.+?) now, purchase more AI Credits\.?$/i);
                if (mNeedCr) {
                    const amt = /^more$/i.test(mNeedCr[1]) ? '更多' : mNeedCr[1].replace(/^at least\s+/i, '至少 ');
                    const mdl = mNeedCr[2] === 'this model' ? '此模型' : mNeedCr[2];
                    return `您需要${amt} AI 额度才能发送消息。要立即继续使用${mdl}，请购买更多 AI 额度。`;
                }
                const mRmRec = v.match(/^Removed (.+?) from Recent$/i);
                if (mRmRec) return `已从最近记录中移除 ${mRmRec[1]}`;
                const mHid = v.match(/^Hid (.+)$/i);
                if (mHid && !isLongProse(v)) return `已隐藏 ${mHid[1]}`;
                const mCredExp = v.match(/^Credentials expire in (.+?)\. Refresh credentials to keep this automation running\.?$/i);
                if (mCredExp) return `凭据将在 ${translateTimeSpan(mCredExp[1])} 后过期。请刷新凭据以保持此自动化正常运行。`;
                const mRunsOff = v.match(/^Runs even when your computer is off\.\s*(Schedules and events\.|Schedules only\.)$/i);
                if (mRunsOff) {
                    const tail = /events/i.test(mRunsOff[1]) ? '支持定时计划与事件触发。' : '仅支持定时计划。';
                    return `即使电脑关机也会运行。${tail}`;
                }
                const mUsingBr = v.match(/^Using browser \((\d+)s\)$/i);
                if (mUsingBr) return `正在使用浏览器 (${mUsingBr[1]} 秒)`;
                const mFileLim = v.match(/^File exceeds the ([\d.]+)MB display limit \(([\d.]+)MB\), so it can't be opened or downloaded here\.?$/i);
                if (mFileLim) return `文件超出 ${mFileLim[1]}MB 显示上限（${mFileLim[2]}MB），无法在此处打开或下载。`;
                const mMediaLim = v.match(/^Total media size exceeds ([\d.]+)MB limit$/i);
                if (mMediaLim) return `媒体总大小超出 ${mMediaLim[1]}MB 上限`;
                const mExit = v.match(/^(?:Process )?[Ee]xited with code (-?\d+)\.?$/);
                if (mExit) return `进程已退出，退出码 ${mExit[1]}。`;
                const mSelTheme = v.match(/^Select (.+?) Theme$/i);
                if (mSelTheme) return `选择 ${mSelTheme[1]} 主题`;
                const mSwEnv = v.match(/^Switch environment \((.+)\)$/i);
                if (mSwEnv) return `切换环境（${mSwEnv[1]}）`;
                const mMgrApp = v.match(/^Manage (.+?) app settings\.?$/i);
                if (mMgrApp) return `管理 ${mMgrApp[1]} 应用设置。`;
                const mWhenTel = v.match(/^When toggled on, (.+?) collects usage data to help Google enhance performance and features\.?$/i);
                if (mWhenTel) return `开启后，${mWhenTel[1]} 会收集使用数据，帮助 Google 改进性能和功能。`;
                const mWhenCr = v.match(/^When toggled on, (.+?) will use your AI credits to fulfill model requests once you're out of model quota\. \1 will always use your model quota first before using AI credits\.?$/i);
                if (mWhenCr) return `开启后，当模型配额耗尽时，${mWhenCr[1]} 将使用您的 AI 额度来响应模型请求。${mWhenCr[1]} 始终会优先消耗模型配额，再使用 AI 额度。`;
                const mRecvEmail = v.match(/^Receive product updates, tips, and promotions from Google (.+?) via email\.?$/i);
                if (mRecvEmail) return `通过电子邮件接收来自 Google ${mRecvEmail[1]} 的产品更新、技巧与优惠信息。`;
                const mWel = v.match(/^Welcome to (.+?)!$/i);
                if (mWel) return `欢迎使用 ${mWel[1]}！`;
                const mInel = v.match(/^Sorry, this account is ineligible to use (.+)$/i);
                if (mInel) return `抱歉，此账号暂无资格使用 ${mInel[1]}`;
                const mFurther = v.match(/^Further action is required to use (.+)$/i);
                if (mFurther) return `需要进一步操作才能使用 ${mFurther[1]}`;
                const mVoiceCh = v.match(/^Choose (Antigravity|Jetski)'s Voice$/i);
                if (mVoiceCh) return `选择 ${mVoiceCh[1]} 的语音`;
                const mEnvPaused = v.match(/^Environment paused\. Click to resume it and load the (image|video)\.?$/i);
                if (mEnvPaused) return `环境已暂停。点击以恢复环境并加载该${mEnvPaused[1].toLowerCase() === 'video' ? '视频' : '图片'}。`;
                const mCmp = v.match(/^Compare responses from (\d+) models side-by-side to find the best result\.?$/i);
                if (mCmp) return `并排对比 ${mCmp[1]} 个模型的回复，找出最佳结果。`;
                const mNotConn = v.match(/^Not connected to (.+)$/i);
                if (mNotConn) return `未连接到 ${mNotConn[1]}`;
                const mAllowMic = v.match(/^Allow (.+?) to use your microphone\?$/i);
                if (mAllowMic) return `是否允许 ${mAllowMic[1]} 使用您的麦克风？`;
                const mFinSign = v.match(/^Finish this sign-in on (.+?)\?$/i);
                if (mFinSign) return `是否在 ${mFinSign[1]} 上完成此次登录？`;
                const mSshCfgParen = v.match(/^SSH Config \((.+)\)$/i);
                if (mSshCfgParen) return `SSH 配置 (${mSshCfgParen[1]})`;
                const mConnSrv = v.match(/^Connecting to the Antigravity server on (.+?)(?:\.{3}|…)?$/i);
                if (mConnSrv) return `正在连接 ${mConnSrv[1]} 上的 Antigravity 服务端…`;
                const mConnRun = v.match(/^Connecting to the running server on (.+?)(?:\.{3}|…)?$/i);
                if (mConnRun) return `正在连接 ${mConnRun[1]} 上运行中的服务端…`;
                const mConnHost = v.match(/^Connecting to (.+?)(?:\.{3}|…)$/i);
                if (mConnHost && !isLongProse(v)) return `正在连接到 ${mConnHost[1]}…`;
                const mDlSrv = v.match(/^Downloading the Antigravity server on (.+?)(?:\.{3}|…)?$/i);
                if (mDlSrv) return `正在 ${mDlSrv[1]} 上下载 Antigravity 服务端…`;
                const mMvSrv = v.match(/^Moving the Antigravity server to (.+?)(?:\.{3}|…)?$/i);
                if (mMvSrv) return `正在将 Antigravity 服务端移动到 ${mMvSrv[1]}…`;
                const mRepSrv = v.match(/^Replacing an invalid server binary on (.+?)(?:\.{3}|…)?$/i);
                if (mRepSrv) return `正在替换 ${mRepSrv[1]} 上无效的服务端程序…`;
                const mRestSrv = v.match(/^Restarting the Antigravity server on (.+?)(?:\.{3}|…)?$/i);
                if (mRestSrv) return `正在重启 ${mRestSrv[1]} 上的 Antigravity 服务端…`;
                const mStartSrv = v.match(/^Starting the Antigravity server on (.+?)(?:\.{3}|…)?$/i);
                if (mStartSrv) return `正在启动 ${mStartSrv[1]} 上的 Antigravity 服务端…`;
                const mUpSrv = v.match(/^Uploading the Antigravity server to (.+?)(?:\.{3}|…)?$/i);
                if (mUpSrv) return `正在将 Antigravity 服务端上传到 ${mUpSrv[1]}…`;
                return null;
            }
        },
        // 2.33.0 数字/括号开头与变量前缀通用动态规则（词桶为 null）
        {
            words: null,
            generic: true,
            run(v) {
                const mCookies = v.match(/^(\d+)\s+cookies?$/i);
                if (mCookies) return `${mCookies[1]} 个 Cookie`;
                const mHidHosts = v.match(/^(\d+)\s+hidden hosts?$/i);
                if (mHidHosts) return `${mHidHosts[1]} 个隐藏的主机`;
                const mParenSub = v.match(/^\((\d+)\s+subagents?\)$/i);
                if (mParenSub) return `(${mParenSub[1]} 个子智能体)`;
                const mSubBlk = v.match(/^(\d+)\s+subagents?\s+blocked$/i);
                if (mSubBlk) return `${mSubBlk[1]} 个子智能体受阻`;
                const mStepsFrac = v.match(/^(\d+)\/(\d+)\s+steps$/i);
                if (mStepsFrac) return `${mStepsFrac[1]}/${mStepsFrac[2]} 步`;
                const mParenSteps = v.match(/^\((\d+)\s+steps?\)$/i);
                if (mParenSteps) return `(${mParenSteps[1]} 步)`;
                const mQs = v.match(/^(\d+)\s+questions?$/i);
                if (mQs) return `${mQs[1]} 个问题`;
                const mFilesChg = v.match(/^(\d+)\s+files?\s+changed$/i);
                if (mFilesChg) return `已更改 ${mFilesChg[1]} 个文件`;
                const mFilesWithChg = v.match(/^(\d+)\s+Files?\s+With Changes$/i);
                if (mFilesWithChg) return `${mFilesWithChg[1]} 个已更改的文件`;
                const mSq = v.match(/^(\d+)\s+Side Questions?$/i);
                if (mSq) return `${mSq[1]} 个侧栏追问`;
                const mTurns = v.match(/^(\d+)\s+turns?$/i);
                if (mTurns) return `${mTurns[1]} 轮`;
                const mTasksRun = v.match(/^(\d+)\s+tasks?\s+running$/i);
                if (mTasksRun) return `${mTasksRun[1]} 个任务运行中`;
                const mCmtIn = v.match(/^(\d+)\s+comments?\s+in\s+(.+)$/i);
                if (mCmtIn) return `${mCmtIn[2]} 中有 ${mCmtIn[1]} 条批注`;
                const mRefs = v.match(/^(\d+)\s+references?$/i);
                if (mRefs) return `${mRefs[1]} 处引用`;
                const mPlugs = v.match(/^(\d+)\s+plugins?$/i);
                if (mPlugs) return `${mPlugs[1]} 个插件`;
                const mRows = v.match(/^(\d+)\s*\/\s*(\d+)\s+rows$/i);
                if (mRows) return `${mRows[1]} / ${mRows[2]} 行`;
                const mRulesDem = v.match(/^(\d+)\s+rules? exceeded the rules budget and (?:was|were) demoted from full inline content to a file-path pointer\.?$/i);
                if (mRulesDem) return `${mRulesDem[1]} 条规则超出规则预算，已从完整内联内容降级为文件路径指针。`;
                const mMcpToolsBud = v.match(/^(\d+)\s+tools? in this MCP server \(([\d,]+) tokens\) exceeded the customization budget and were excluded from context\.?$/i);
                if (mMcpToolsBud) return `此 MCP 服务器中的 ${mMcpToolsBud[1]} 个工具（${mMcpToolsBud[2]} tokens）超出自定义预算，已从上下文中排除。`;
                const mWantsDev = v.match(/^(.+?)\s+wants to connect to (a HID device|a USB device|a serial port)$/i);
                if (mWantsDev) {
                    const devMap = { 'a hid device': 'HID 设备', 'a usb device': 'USB 设备', 'a serial port': '串口设备' };
                    return `${mWantsDev[1]} 想要连接到 ${devMap[mWantsDev[2].toLowerCase()] || mWantsDev[2]}`;
                }
                const mSrvMismatch = v.match(/^(.+?)\s+is running server ([^\s;]+); this app is (\S+?)\. Restart the server now\?$/i);
                if (mSrvMismatch) return `${mSrvMismatch[1]} 正在运行服务端 ${mSrvMismatch[2]}；当前应用版本为 ${mSrvMismatch[3]}。是否立即重启服务端？`;
                const mSrvStill = v.match(/^(.+?)\s+still runs Antigravity server (\S+?)\.?$/i);
                if (mSrvStill) return `${mSrvStill[1]} 仍在运行 Antigravity 服务端 ${mSrvStill[2]}。`;
                const mBadSshCfg = v.match(/^(.+?)\s+can't be the SSH config file$/i);
                if (mBadSshCfg) return `${mBadSshCfg[1]} 不能作为 SSH 配置文件`;
                return null;
            }
        },
        // 2.36.0 Feed、语音、媒体预览、权限、侧栏与 SSH/WSL 动态提示
        {
            words: ['send', 'view', 'preview', 'app', 'scroll', 'no', 'this', 'low', 'enable', 'disable', 'all', 'revoke', 'permission', 'fix', 'cost', 'detached', 'reading', 'read', 'reply', 'message', 'started', 'open', 'show', 'retry', 'upload', 'uploading', 'more', 'dismiss', 'project', 'help', 'triggered', 'setting', 'ssh', 'reconnecting', 'disconnected', 'its', 'agents', 'trust', 'connect', 'add', 'question', 'verification', 'current', 'new', 'confirm', 'password', 'passphrase', 'pin', 'sign', 'the', 'continue', 'turn', 'branch', 'resume', 'copied', 'copy', 'edit', 'select', 'couldn', 'failed', 'remove', 'error'],
            run(v) {
                const mTurnOf = v.match(/^Turn (\d+) of (\d+)$/i);
                if (mTurnOf) return `第 ${mTurnOf[1]} / ${mTurnOf[2]} 轮`;
                const mQOf = v.match(/^Question (\d+) of (\d+)$/i);
                if (mQOf) return `第 ${mQOf[1]} / ${mQOf[2]} 个问题`;
                const mSelSide = v.match(/^Select Sidebar Item ([1-9])$/i);
                if (mSelSide) return `选择侧边栏第 ${mSelSide[1]} 项`;
                const mBrCur = v.match(/^Branch,\s*current:\s*(.+)$/i);
                if (mBrCur) return `分支，当前：${mBrCur[1]}`;
                const mResDraft = v.match(/^Resume (\d+) comment drafts?$/i);
                if (mResDraft) return `继续编辑 ${mResDraft[1]} 份批注草稿`;
                const mCopyLink = v.match(/^(Copied|Copy) link to (.+)$/i);
                if (mCopyLink) return (mCopyLink[1].toLowerCase() === 'copied' ? '已复制链接：' : '复制链接：') + mCopyLink[2];
                const mEditSq = v.match(/^Edit side question title:\s*(.+)$/i);
                if (mEditSq) return `编辑侧栏追问标题：${mEditSq[1]}`;
                const mRmCtx = v.match(/^Remove context from (.+)$/i);
                if (mRmCtx) return `移除来自 ${mRmCtx[1]} 的上下文`;
                const mConvActFail = v.match(/^(Couldn't|Failed to)\s+(archive|unarchive|delete|pin|unpin|rename|resolve|restore)\s+conversation$/i);
                if (mConvActFail) {
                    const verbMap = { archive: '归档', unarchive: '取消归档', delete: '删除', pin: '置顶', unpin: '取消置顶', rename: '重命名', resolve: '解决', restore: '恢复' };
                    const verbCn = verbMap[mConvActFail[2].toLowerCase()] || mConvActFail[2];
                    return mConvActFail[1].toLowerCase() === "couldn't" ? `无法${verbCn}会话` : `${verbCn}会话失败`;
                }
                const mErrColon = v.match(/^Error:\s*(.+)$/i);
                if (mErrColon && !isLongProse(v)) return `错误：${lookup(mErrColon[1]) || mErrColon[1]}`;
                const mSendAll = v.match(/^Send all \((\d+)\)$/i);
                if (mSendAll) return `全部发送 (${mSendAll[1]})`;
                const mViewFs = v.match(/^View (.+?) full screen$/i);
                if (mViewFs) return `全屏查看 ${mViewFs[1]}`;
                const mViewDiff = v.match(/^View Diff for (.+)$/i);
                if (mViewDiff) return `查看 ${mViewDiff[1]} 的差异对比`;
                const mPrevUnav = v.match(/^Preview unavailable\s*[—–-]\s*(.+)$/i);
                if (mPrevUnav) return `预览不可用 — ${lookup(mPrevUnav[1]) || mPrevUnav[1]}`;
                const mAppView = v.match(/^App view for (.+)$/i);
                if (mAppView) return mAppView[1] === 'tool' ? '工具的应用视图' : `${mAppView[1]} 的应用视图`;
                const mScrollTo = v.match(/^Scroll to:\s*(.+?) on page (\d+)$/i);
                if (mScrollTo) return `滚动到第 ${mScrollTo[2]} 页的 ${mScrollTo[1]}`;
                const mNoLang = v.match(/^No matching languages for "(.+)"$/i);
                if (mNoLang) return `未找到匹配“${mNoLang[1]}”的语言`;
                const mDelRec = v.match(/^This deletes (\d+) call recordings? \((.+)\)$/i);
                if (mDelRec) return `这将删除 ${mDelRec[1]} 条通话录音（${mDelRec[2]}）`;
                const mLowCtr = v.match(/^Low contrast ratio \(([\d.]+:1)\)\. Text may be hard to read\.?$/i);
                if (mLowCtr) return `对比度较低（${mLowCtr[1]}），文字可能难以阅读。`;
                const mToolFor = v.match(/^(Enable|Disable) (.+?) tool for (.+)$/i);
                if (mToolFor) return `为 ${mToolFor[3]} ${mToolFor[1].toLowerCase() === 'enable' ? '启用' : '禁用'} ${mToolFor[2]} 工具`;
                const mAllRev = v.match(/^All (\d+) will be revoked\. The plugin will ask before doing this again\.?$/i);
                if (mAllRev) return `全部 ${mAllRev[1]} 项权限将被撤销。下次执行此操作前插件将重新询问。`;
                const mRevAll = v.match(/^Revoke all:\s*(.+)$/i);
                if (mRevAll) return `全部撤销：${mRevAll[1]}`;
                const mRev = v.match(/^Revoke:\s*(.+)$/i);
                if (mRev) return `撤销：${mRev[1]}`;
                const mPerm = v.match(/^Permission:\s*(.+)$/i);
                if (mPerm) return `权限：${lookup(mPerm[1]) || mPerm[1]}`;
                const mFixAg = v.match(/^Fix with Agent:\s*(.+)$/i);
                if (mFixAg) return `使用智能体修复：${mFixAg[1]}`;
                const mCost = v.match(/^Cost summary:\s*(.+)$/i);
                if (mCost) return `费用摘要：${mCost[1]}`;
                const mDet = v.match(/^Detached at ([0-9a-f]{7,40})$/i);
                if (mDet) return `分离头指针于 ${mDet[1]}`;
                const mReadTerm = v.match(/^(Reading|Read) terminal:\s*(.*)$/i);
                if (mReadTerm) return (mReadTerm[1].toLowerCase() === 'reading' ? '正在读取终端：' : '已读取终端：') + mReadTerm[2];
                const mReplyThr = v.match(/^Reply in thread to (.+)$/i);
                if (mReplyThr) return `在话题中回复 ${mReplyThr[1]}`;
                const mMsgFrom = v.match(/^Message from (.+)$/i);
                if (mMsgFrom && !isLongProse(v)) return `来自 ${mMsgFrom[1]} 的消息`;
                const mStarted = v.match(/^Started (during|from)\s+(.+)$/i);
                if (mStarted && !isLongProse(v)) {
                    const origTarget = /^main conversation$/i.test(mStarted[2]) ? '主会话' : mStarted[2];
                    return (mStarted[1].toLowerCase() === 'during' ? '发起于对话期间：' : '发起自 ') + origTarget;
                }
                const mOpenSys = v.match(/^Open URL in system browser:\s*(.+)$/i);
                if (mOpenSys) return `在系统浏览器中打开链接：${mOpenSys[1]}`;
                const mShowDir = v.match(/^Show (.+?) in folder$/i);
                if (mShowDir) return `在文件夹中显示 ${mShowDir[1]}`;
                const mRetryUp = v.match(/^Retry uploading (.+)$/i);
                if (mRetryUp) return `重试上传 ${mRetryUp[1]}`;
                const mUpFail = v.match(/^Upload failed for (.+)$/i);
                if (mUpFail) return `${mUpFail[1]} 上传失败`;
                const mUploading = v.match(/^Uploading (.+)$/i);
                if (mUploading && !isLongProse(v)) return `正在上传 ${mUploading[1]}`;
                const mMoreOpt = v.match(/^More options for (.+)$/i);
                if (mMoreOpt) return `${mMoreOpt[1]} 的更多选项`;
                const mMoreFor = v.match(/^More for (.+)$/i);
                if (mMoreFor) return `${mMoreFor[1]} 的更多内容`;
                const mDismiss = v.match(/^Dismiss:\s*(.+)$/i);
                if (mDismiss) return `忽略：${mDismiss[1]}`;
                const mProj = v.match(/^Project:\s*(.+)$/i);
                if (mProj) return `项目：${mProj[1]}`;
                const mHelpImp = v.match(/^Help us improve (.+?)\.?$/i);
                if (mHelpImp) return `帮助我们改进 ${mHelpImp[1]}。`;
                const mTrig = v.match(/^Triggered (.+)$/i);
                if (mTrig && !isLongProse(v)) {
                    const tSub = translateDynamicText(mTrig[1], mTrig[1]) || lookup(mTrig[1]) || mTrig[1];
                    return `触发于 ${tSub}`;
                }
                const mWslSet = v.match(/^Setting up WSL:\s*(.+)$/i);
                if (mWslSet) return `正在配置 WSL：${mWslSet[1]}`;
                const mSshTitle = v.match(/^SSH:\s*(.+)$/i);
                if (mSshTitle) return `SSH：${mSshTitle[1]}`;
                const mReconn = v.match(/^Reconnecting to (.+?)(?:\.{3}|…)?$/i);
                if (mReconn) return `正在重新连接到 ${mReconn[1]}…`;
                const mDisconn = v.match(/^Disconnected from (.+)$/i);
                if (mDisconn) return `已与 ${mDisconn[1]} 断开连接`;
                const mSrvStop = v.match(/^Its server on (.+?) stopped, and its agents with it\.?$/i);
                if (mSrvStop) return `${mSrvStop[1]} 上的服务端已停止，其上的智能体也已随之停止。`;
                // 更具体的 unless 句式必须在短句之前判定，防止被 (.+?)\.?$ 抢先吞掉
                const mAgUnless = v.match(/^Agents keep running on (.+?) unless its server stopped\.?$/i);
                if (mAgUnless) return `除非服务端停止，否则智能体仍会在 ${mAgUnless[1]} 上继续运行。`;
                const mAgKeep = v.match(/^Agents keep running on (.+?)\.?$/i);
                if (mAgKeep) return `智能体仍在 ${mAgKeep[1]} 上继续运行。`;
                const mAgStop = v.match(/^Its agents on (.+?) stopped with it\.?$/i);
                if (mAgStop) return `${mAgStop[1]} 上的智能体已随之停止。`;
                const mTrust = v.match(/^Trust (.+?)\?$/i);
                if (mTrust && !isLongProse(v)) return `是否信任 ${mTrust[1]}？`;
                const mAddAgent = v.match(/^Add (.+?) to ssh-agent\?$/i);
                if (mAddAgent) return `是否将 ${mAddAgent[1]} 添加到 ssh-agent？`;
                const mQFrom = v.match(/^Question from (.+)$/i);
                if (mQFrom && !isLongProse(v)) return `来自 ${mQFrom[1]} 的询问`;
                const mVerCode = v.match(/^Verification code for (.+)$/i);
                if (mVerCode) return `${mVerCode[1]} 的验证码`;
                const mSshSec = v.match(/^(Current password|New password|Confirm new password|Password|Passphrase|PIN) for (.+)$/i);
                if (mSshSec) {
                    const secMap = { 'current password': '当前密码', 'new password': '新密码', 'confirm new password': '确认新密码', 'password': '密码', 'passphrase': '密码短语', 'pin': ' PIN 码' };
                    return `${mSshSec[2]} 的${secMap[mSshSec[1].toLowerCase()] || mSshSec[1]}`;
                }
                const mSignIn = v.match(/^Sign in to (.+)$/i);
                if (mSignIn && !isLongProse(v)) return `登录到 ${mSignIn[1]}`;
                const mMicWin = v.match(/^The page in this window comes from (.+?)\. If you allow it, that host can use this computer's microphone for voice whenever one of its windows is open\. Antigravity asks again after you quit it\.?$/i);
                if (mMicWin) return `此窗口中的页面来自 ${mMicWin[1]}。如果允许，只要该主机的任意窗口处于打开状态，它就可以使用此计算机的麦克风进行语音交互。退出 Antigravity 后将再次询问。`;
                const mSignWin = v.match(/^Continue only if you just chose to sign in from the (.+?) window\. Your browser opens the sign-in page; once you sign in, (.+?) gets access to that account\.?(?:\s*Sign-in page:\s*(.+))?$/i);
                if (mSignWin) return `仅在您刚选择从 ${mSignWin[1]} 窗口登录时才继续。您的浏览器将打开登录页面；登录后，${mSignWin[2]} 将获得该账号的访问权限。${mSignWin[3] ? '\n登录页面：' + mSignWin[3] : ''}`;
                const mSignOrg = v.match(/^Continue only if you just chose to sign in with your organization in this window\. (.+?) will get access to your organization's Google Cloud account\.?(?:\s*Sign-in page:\s*(.+))?$/i);
                if (mSignOrg) return `仅在您刚选择在此窗口中使用组织账号登录时才继续。${mSignOrg[1]} 将获得您组织的 Google Cloud 账号访问权限。${mSignOrg[2] ? '\n登录页面：' + mSignOrg[2] : ''}`;
                return null;
            }
        },
        // 2.36.0 数字/符号/变量前缀通用动态规则
        {
            words: null,
            generic: true,
            run(v) {
                const mStepsDone = v.match(/^(\d+) of (\d+) steps done$/i);
                if (mStepsDone) return `已完成 ${mStepsDone[1]} / ${mStepsDone[2]} 步`;
                const mNeedIn = v.match(/^(\d+) needing your input$/i);
                if (mNeedIn) return `${mNeedIn[1]} 项需要您的输入`;
                const mWaitOn = v.match(/^(\d+) waiting on you$/i);
                if (mWaitOn) return `${mWaitOn[1]} 项等待您处理`;
                const mPlusMore = v.match(/^\+(\d+) more$/i);
                if (mPlusMore) return `还有 +${mPlusMore[1]} 项`;
                const mCelVals = v.match(/^(\d+) CEL values?$/i);
                if (mCelVals) return `${mCelVals[1]} 个 CEL 值`;
                const mShowingOf = v.match(/^(.+?),\s*showing (\d+) of (\d+)$/i);
                if (mShowingOf) return `${lookup(mShowingOf[1]) || mShowingOf[1]}，显示 ${mShowingOf[2]} / ${mShowingOf[3]}`;
                const mVoiceOf = v.match(/^(.+?),\s*voice (\d+) of (\d+)$/i);
                if (mVoiceOf) return `${mVoiceOf[1]}，第 ${mVoiceOf[2]} / ${mVoiceOf[3]} 种语音`;
                const mSplitRes = v.match(/^(.+?)\s*[—–-]\s*restore split view$/i);
                if (mSplitRes) return `${lookup(mSplitRes[1]) || mSplitRes[1]} — 恢复分屏视图`;
                const mDlProg = v.match(/^(.+?) download progress$/i);
                if (mDlProg) return `${mDlProg[1]} 下载进度`;
                const mPlanTog = v.match(/^(.+?)\.\s*(Hide|Show) plan$/i);
                if (mPlanTog) return `${mPlanTog[1]}。${mPlanTog[2].toLowerCase() === 'hide' ? '隐藏' : '显示'}计划`;
                const mSwMic = v.match(/^(.+?)\.\s*Switch mic$/i);
                if (mSwMic) return `${mSwMic[1]}。切换麦克风`;
                const mSiteInfo = v.match(/^(.+?)\.\s*View site information$/i);
                if (mSiteInfo) return `${lookup(mSiteInfo[1]) || mSiteInfo[1]}。查看站点信息`;
                const mColPick = v.match(/^(.+?) color picker$/i);
                if (mColPick) return `${lookup(mColPick[1]) || mColPick[1]} 颜色选择器`;
                return null;
            }
        },
        // 2.37.0 Canvas、导航、语音转写、自动化、插件包与新增 UI 动态规则（严禁与既有规则重复）
        {
            words: ['downloads', 'show', 'move', 'remove', 'relaunch', 'retrying', 'connect', 'no', 'on', 'this', 'these', 'you', 'agent', 'skip', 'cancel', 'choose', 'sign', 'opens', 'any', 'thread', 'edit', 'environment', 'retry', 'github', 'open', 'line'],
            run(v) {
                const mDlPct = v.match(/^Downloads,\s*(\d+)% complete$/i);
                if (mDlPct) return `下载进度，已完成 ${mDlPct[1]}%`;
                const mShowSide = v.match(/^Show in Sidebar \((\d+)\/(\d+)\)$/i);
                if (mShowSide) return `在侧边栏中显示 (${mShowSide[1]}/${mShowSide[2]})`;
                const mMoveConv = v.match(/^Move this conversation to "(.+)"\?$/i);
                if (mMoveConv) return `要将此会话移动到“${mMoveConv[1]}”吗？`;
                const mRmConv = v.match(/^Remove this conversation from its (project|workspace|group)\?$/i);
                if (mRmConv) {
                    const kindMap = { project: '项目', workspace: '工作区', group: '分组' };
                    return `要将此会话从其${kindMap[mRmConv[1].toLowerCase()] || mRmConv[1]}中移除吗？`;
                }
                const mRelaunch = v.match(/^Relaunch (.+?) to finish Screen Recording\.?$/i);
                if (mRelaunch) return `重新启动 ${mRelaunch[1]} 以完成屏幕录制权限配置。`;
                const mRetryTr = v.match(/^Retrying transcription \(attempt (\d+)\)(?:\.{3}|…)?$/i);
                if (mRetryTr) return `正在重试转录（第 ${mRetryTr[1]} 次尝试）…`;
                const mConnAuto = v.match(/^Connect an account for (.+?) so the agent can run automations\.?$/i);
                if (mConnAuto) return `为 ${mConnAuto[1]} 连接账号，以便智能体运行自动化任务。`;
                const mConnGh = v.match(/^Connect GitHub:\s*(.+)$/i);
                if (mConnGh) return `连接 GitHub：${lookup(mConnGh[1]) || mConnGh[1]}`;
                const mNoConn = v.match(/^No connectors match "(.+)"$/i);
                if (mNoConn) return `没有匹配“${mNoConn[1]}”的连接器`;
                const mOnTop = v.match(/^On top of those defaults,\s*(.+?) requests the access below\.?$/i);
                if (mOnTop) return `在默认权限之外，${mOnTop[1]} 还请求以下访问权限。`;
                const mLooser = v.match(/^(This plugin|These plugins) in (.+?) may have looser code review\. Review their contents before adding the bundle\.?$/i);
                if (mLooser) return `${mLooser[2]} 中的${mLooser[1].toLowerCase() === 'this plugin' ? '此插件' : '这些插件'}代码审查可能较宽松。添加插件包前请先检查其内容。`;
                const mDelMach = v.match(/^This deletes (.+?) \((.+?)\) from your machine\. You can't undo this\.?$/i);
                if (mDelMach) return `这将从您的计算机中删除 ${mDelMach[1]}（${mDelMach[2]}）。此操作无法撤销。`;
                const mUpdCancel = v.match(/^You have (\d+) conversations? in progress\. Updating will cancel them and you'll need to manually restart them\.?$/i);
                if (mUpdCancel) return `您有 ${mUpdCancel[1]} 个进行中的会话。更新将取消这些会话，您需要手动重新启动它们。`;
                const mUpdInter = v.match(/^You have (\d+) conversations? in progress\. Updating will interrupt them, and they will automatically resume once the update completes\.?$/i);
                if (mUpdInter) return `您有 ${mUpdInter[1]} 个进行中的会话。更新将中断这些会话，更新完成后将自动恢复。`;
                const mPermPre = v.match(/^Agent permissions preset:\s*(.+?),\s*(.+)$/i);
                if (mPermPre) return `智能体权限预设：${lookup(mPermPre[1]) || mPermPre[1]}，${lookup(mPermPre[2]) || mPermPre[2]}`;
                const mAgMenu = v.match(/^Agent:\s*(.+?)\.\s*Change it in the model menu\.?$/i);
                if (mAgMenu) return `智能体：${mAgMenu[1]}。可在模型菜单中更改。`;
                const mSkipAll = v.match(/^Skip \((.+?)\),\s*Skip All \((.+?)\)$/i);
                if (mSkipAll) return `跳过 (${mSkipAll[1]})，全部跳过 (${mSkipAll[2]})`;
                const mCancelQ = v.match(/^Cancel Questionnaire and Stop the Agent \((.+?)\)$/i);
                if (mCancelQ) return `取消问卷并停止智能体 (${mCancelQ[1]})`;
                const mChooseV = v.match(/^Choose (.+?)'s Voice$/i);
                if (mChooseV) return `选择 ${mChooseV[1]} 的语音`;
                const mSignPanel = v.match(/^Sign in from the (.+?) panel\.?$/i);
                if (mSignPanel) return `从 ${lookup(mSignPanel[1]) || mSignPanel[1]} 面板登录。`;
                const mOpenNew = v.match(/^Opens the New Conversation screen for this (project|workspace|agent|coordinator|group)$/i);
                if (mOpenNew) {
                    const kindMap = { project: '项目', workspace: '工作区', agent: '智能体', coordinator: '协调器', group: '分组' };
                    return `为此${kindMap[mOpenNew[1].toLowerCase()] || mOpenNew[1]}打开新建会话页面`;
                }
                const mAnyStop = v.match(/^Any (.+?) still running on it stops\. The server starts again with this app's version\.?$/i);
                if (mAnyStop) return `其上仍在运行的任何${lookup(mAnyStop[1]) || mAnyStop[1]}都将停止。服务端将使用当前应用版本重新启动。`;
                const mThread = v.match(/^Thread:\s*(.+)$/i);
                if (mThread && !isLongProse(v)) return `话题：${mThread[1]}`;
                const mEditChat = v.match(/^Edit (.+?) in chat$/i);
                if (mEditChat && !isLongProse(v)) return `在聊天中编辑 ${mEditChat[1]}`;
                const mEditCmt = v.match(/^Edit comment:\s*(.+)$/i);
                if (mEditCmt && !isLongProse(v)) return `编辑批注：${mEditCmt[1]}`;
                const mEnvCol = v.match(/^Environment:\s*(.+)$/i);
                if (mEnvCol && !isLongProse(v)) return `环境：${lookup(mEnvCol[1]) || mEnvCol[1]}`;
                const mRetryCfg = v.match(/^Retry loading (.+?) configuration$/i);
                if (mRetryCfg) return `重试加载 ${mRetryCfg[1]} 配置`;
                const mRetrySign = v.match(/^Retry loading sign-in for (.+)$/i);
                if (mRetrySign) return `重试加载 ${mRetrySign[1]} 的登录信息`;
                const mGhCol = v.match(/^GitHub:\s*(.+)$/i);
                if (mGhCol && !isLongProse(v)) return `GitHub：${lookup(mGhCol[1]) || mGhCol[1]}`;
                const mOpenSum = v.match(/^Open (.+?),\s*(.+?)\.\s*Summarizing call$/i);
                if (mOpenSum) return `打开 ${mOpenSum[1]}，${lookup(mOpenSum[2]) || mOpenSum[2]}。正在总结通话`;
                const mLineTo = v.match(/^Line (\d+)\s*→\s*(\d+)$/i);
                if (mLineTo) return `第 ${mLineTo[1]} 行 → 第 ${mLineTo[2]} 行`;
                return null;
            }
        },
        // 2.37.0 数字/符号/变量前缀通用动态规则
        {
            words: null,
            generic: true,
            run(v) {
                const mAgQuiet = v.match(/^(\d+) agents? working quietly in the background\. Anything that needs your input will show up here\.?$/i);
                if (mAgQuiet) return `${mAgQuiet[1]} 个智能体正在后台静默运行。任何需要您输入的事项都会显示在这里。`;
                const mInvFold = v.match(/^(\d+) folders? in this project could not be loaded because their locations are invalid\.?$/i);
                if (mInvFold) return `此项目中有 ${mInvFold[1]} 个文件夹因位置无效而无法加载。`;
                const mReplies = v.match(/^(\d+) repl(?:y|ies)$/i);
                if (mReplies) return `${mReplies[1]} 条回复`;
                const mAccts = v.match(/^(\d+) accounts?$/i);
                if (mAccts) return `${mAccts[1]} 个账号`;
                const mRowsOnly = v.match(/^(\d+) rows?$/i);
                if (mRowsOnly) return `${mRowsOnly[1]} 行`;
                const mFoldBadge = v.match(/^\.\.\.\s*(\d+)\s+lines?$/i);
                if (mFoldBadge) return `... ${mFoldBadge[1]} 行`;
                const mPlusAll = v.match(/^\+(\d+) more \(Show all\)$/i);
                if (mPlusAll) return `还有 +${mPlusAll[1]} 项（显示全部）`;
                const mDotPlus = v.match(/^·\s*\+(\d+) more$/i);
                if (mDotPlus) return `· 还有 +${mDotPlus[1]} 项`;
                const mOrgDis = v.match(/^(.+?)\.\s*Managed by your organization\. Disabling the bundle turns off its plugins\.?$/i);
                if (mOrgDis) return `${lookup(mOrgDis[1]) || mOrgDis[1]}。由您的组织管理。禁用该插件包将关闭其包含的所有插件。`;
                const mOrgMan = v.match(/^(.+?)\.\s*Managed by your organization\.?$/i);
                if (mOrgMan) return `${lookup(mOrgMan[1]) || mOrgMan[1]}。由您的组织管理。`;
                const mBundApp = v.match(/^(.+?)\.\s*Disabling or removing the bundle applies only to the ones it installed\.?$/i);
                if (mBundApp) return `${lookup(mBundApp[1]) || mBundApp[1]}。禁用或移除该插件包仅作用于由其安装的插件。`;
                const mSwMicFull = v.match(/^(.+?)\.\s*Switch microphone\.?$/i);
                if (mSwMicFull) return `${mSwMicFull[1]}。切换麦克风。`;
                const mNotFind = v.match(/^(.+?) could not find the requested page\.?$/i);
                if (mNotFind) return `${mNotFind[1]} 未找到请求的页面。`;
                const mUnableReq = v.match(/^(.+?) is currently unable to handle this request\.?$/i);
                if (mUnableReq) return `${mUnableReq[1]} 当前无法处理此请求。`;
                const mDisTag = v.match(/^(.+?)\s*\(Disabled\)$/);
                if (mDisTag && !isLongProse(v)) return `${lookup(mDisTag[1]) || mDisTag[1]}（已禁用）`;
                const mExclFilt = v.match(/^(.+?)\s*\(excluded by current filter\)$/i);
                if (mExclFilt) return `${lookup(mExclFilt[1]) || mExclFilt[1]}（已被当前筛选条件排除）`;
                const mIncompFilt = v.match(/^(.+?)\s*\(incompatible with current filter\)$/i);
                if (mIncompFilt) return `${lookup(mIncompFilt[1]) || mIncompFilt[1]}（与当前筛选条件不兼容）`;
                const mLatestTag = v.match(/^(.+?)\s*\(latest\)$/i);
                if (mLatestTag && !isLongProse(v)) return `${mLatestTag[1]}（最新）`;
                const mTokCol = v.match(/^(.+?):\s*([\d,]+)\s+tokens$/i);
                if (mTokCol && !isLongProse(v)) return `${lookup(mTokCol[1]) || mTokCol[1]}：${mTokCol[2]} tokens`;
                const mConnGhSuf = v.match(/^(.+?):\s*Connect GitHub$/i);
                if (mConnGhSuf && !isLongProse(v)) return `${mConnGhSuf[1]}：连接 GitHub`;
                return null;
            }
        }
    ];

    // 全局序号即原声明顺序；词桶与通用规则按序号归并后与顺序 if 链的匹配优先级完全一致
    for (let i = 0; i < DYNAMIC_RULES.length; i++) DYNAMIC_RULES[i].seq = i;
    const GENERIC_DYNAMIC_RULES = DYNAMIC_RULES.filter(r => !r.words || r.generic);
    const WORD_DYNAMIC_RULES = new Map();
    for (const rule of DYNAMIC_RULES) {
        if (!rule.words) continue;
        for (const w of rule.words) {
            if (!WORD_DYNAMIC_RULES.has(w)) WORD_DYNAMIC_RULES.set(w, []);
            WORD_DYNAMIC_RULES.get(w).push(rule);
        }
    }
    // 分派缓存：每个首词只需归并一次，运行期直接命中已排序列表
    const DYNAMIC_DISPATCH_CACHE = new Map();
    function dynamicRulesFor(firstWord) {
        if (!firstWord) return GENERIC_DYNAMIC_RULES;
        let merged = DYNAMIC_DISPATCH_CACHE.get(firstWord);
        if (!merged) {
            const wordRules = WORD_DYNAMIC_RULES.get(firstWord) || [];
            merged = wordRules.concat(GENERIC_DYNAMIC_RULES).sort((a, b) => a.seq - b.seq);
            DYNAMIC_DISPATCH_CACHE.set(firstWord, merged);
        }
        return merged;
    }

    // 动态句式翻译器：按首词分派候选规则集。仅未命中字典的字符串会到达此处，
    // 分派把 50+ 个顺序正则的逐条尝试缩减为常数条（词桶 + 通用规则）。
    function translateDynamicText(valNorm, originalVal, containerEl, scope) {
        const firstWordMatch = /^[A-Za-z]+/.exec(valNorm);
        const rules = dynamicRulesFor(firstWordMatch ? firstWordMatch[0].toLowerCase() : null);
        for (const rule of rules) {
            const result = rule.run(valNorm, originalVal, containerEl, scope);
            if (result !== null && result !== undefined) return result;
        }
        return null;
    }

    // 自动化调度行中的上下文介词（<span>at</span> / <span>on</span>），由自外向内下传的容器及 scope 直接判定（零 parentElement 回溯）
    function isScheduleConnector(containerEl, scope, word) {
        if (!containerEl || containerEl.tagName !== 'SPAN') return false;
        if (scope && !(scope & 128)) return false;
        const next = containerEl.nextElementSibling;
        if (!next) return false;
        const tid = next.getAttribute('data-testid') || '';
        if (word === 'at') return tid === 'schedule-time';
        if (word === 'on') {
            const aria = next.getAttribute('aria-label') || '';
            return tid === 'schedule-weekday' || aria === 'Days' || aria === '天';
        }
        return false;
    }

    // 通用底层字符串翻译入口（文本节点与元素属性共用）
    function translateString(text, containerEl, scope) {
        if (!text || typeof text !== 'string') return null;
        const valNorm = norm(text);
        if (!valNorm) return null;
        if (valNorm === 'at' && isScheduleConnector(containerEl, scope, 'at')) return '于';
        if (valNorm === 'on' && isScheduleConnector(containerEl, scope, 'on')) return '在';
        // 字典精确命中优先于快捷键正则剥离：绝大多数字符串为字典键，
        // O(1) 查表前置可跳过 4 个快捷键正则（已核查字典唯一可双命中的
        // "Previous match (Shift+Enter)" 其快捷键支路因裸键缺失必然返回 null，调换零行为差异）
        const exactTrans = lookup(valNorm);
        if (exactTrans !== null) return exactTrans;
        const shortcutTrans = translateWithShortcut(valNorm);
        if (shortcutTrans) return shortcutTrans;
        const dynamicTrans = translateDynamicText(valNorm, text, containerEl, scope);
        if (dynamicTrans && dynamicTrans !== valNorm) return dynamicTrans;
        return null;
    }


    // 文本物理特征与代码语法防御：识别路径、网址、扩展名、UUID/Hash、邮箱、像素值、CLI 参数与代码调用，一律保持原样
    function isCodeLikeText(valNorm) {
        if (/^(https?:\/\/|[a-zA-Z]:[\\/]|[\\/][a-zA-Z0-9_.-]|\.[\\/]|\.\.[\\/])/.test(valNorm)) return true;
        if (/^[a-zA-Z0-9_\-.]+\.(js|ts|jsx|tsx|json|py|go|rs|cpp|c|h|hpp|java|kt|dart|html|css|scss|md|mdx|yaml|yml|toml|xml|sql|sh|bat|ps1|asar|exe|dll|zip|tar|gz|png|jpg|svg|ico|txt|log|env)$/i.test(valNorm)) return true;
        if (/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(valNorm)) return true;
        if (/^\d+(?:\.\d+)?px$/i.test(valNorm)) return true;
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valNorm)) return true;
        if (/^[0-9a-f]{7,40}$/i.test(valNorm)) return true;
        if (/^--?[a-zA-Z0-9_-]+(=.*)?$/.test(valNorm)) return true;
        // 纯代码语法特征过滤：放行动作步骤标题（如 Ran node ...），跳过代码调用特征
        if (!/^(Ran|Running|Explored|Exploring|Analyzed|Analyzing|Searched|Searching|Web search|Edited|Editing|Read|Reading|Thought for|Worked for|Checked|Checking|Killed|Killing|Starting|Started|Timed|Status|The command exited|Verify|Commit|Shortcut|Add shortcut|Remove shortcut|Where the agent runs|Waiting for command completion|Turn|Go to turn|Still thinking)\b/i.test(valNorm)) {
            if (/[a-zA-Z0-9_$]+\.[a-zA-Z0-9_$]+\(/.test(valNorm) || /^[a-zA-Z0-9_$]+\(.*\)$/.test(valNorm)) return true;
        }
        return false;
    }

    // 复合标题分段翻译：按破折号/连字符拆分为前后两段分别翻译后重组（如 "New chat — Antigravity"）
    function translateCompoundTitle(title, translatePart) {
        const valNorm = norm(title);
        if (!valNorm) return null;
        const compoundMatch = valNorm.match(/^(.+?)\s*([—–-])\s*(.+)$/);
        if (!compoundMatch) return null;
        const prefix = compoundMatch[1].trim();
        const sep = compoundMatch[2];
        const suffix = compoundMatch[3].trim();
        const prefixCn = translatePart(prefix);
        const suffixCn = translatePart(suffix);
        if (prefixCn !== prefix || suffixCn !== suffix) {
            // 任一段译值为空串（品牌隐藏模式）：直接退化为另一段，避免残留悬挂分隔符
            if (prefixCn === '' || suffixCn === '') {
                return prefixCn === '' ? suffixCn : prefixCn;
            }
            return prefixCn + ' ' + sep + ' ' + suffixCn;
        }
        return null;
    }

