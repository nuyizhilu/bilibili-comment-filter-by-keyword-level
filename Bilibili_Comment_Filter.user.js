// ==UserScript==
// @name         哔哩哔哩评论过滤器 v1.0.0（按需过滤楼中楼与每页 10 条）
// @namespace    dreamcenter
// @version      1.0.1
// @description  v1.0.1：等级变更后刷新页面；关键词与最少汉字数保持热更新；点击展开后按需过滤楼中楼，每页显示 10 条有效回复
// @license      MIT
// @homepageURL  https://github.com/nuyizhilu/bilibili-comment-filter-by-keyword-level
// @supportURL   https://github.com/nuyizhilu/bilibili-comment-filter-by-keyword-level/issues
// @downloadURL  https://raw.githubusercontent.com/nuyizhilu/bilibili-comment-filter-by-keyword-level/main/Bilibili_Comment_Filter.user.js
// @updateURL    https://raw.githubusercontent.com/nuyizhilu/bilibili-comment-filter-by-keyword-level/main/Bilibili_Comment_Filter.user.js
// @match        *://*.bilibili.com/video/*
// @match        *://*.bilibili.com/opus/*
// @match        *://space.bilibili.com/*
// @match        *://t.bilibili.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/************************ 可在这里修改过滤规则 ************************/
const BCF_CONFIG = {
    // 关键词屏蔽：沿用你提供的原始关键词
    banMap: [
        'test','随机','恶心','病','纯','ch','CH','op','策划','盘盘','童站','也够','扎啤','神了','炸崩','教育意义','冷知识','受着','戾气','时间排序',
        '笑死','看我升','级这件事','嘉豪','合影','。。。','大学习','😂','华为','华子','时间排序','时间排序',
        '时间排序','时间排序','时间排序','时间排序','时间排序','时间排序'
    ],
    // 屏蔽指定用户名（包含匹配）
    banUser: ['LexBurner'],
    // 表情屏蔽（匹配图片 alt）
    banEmoji: ['呲牙','喜极而泣','吃瓜','星星眼','区宝宝日常_已二世','童站','汤圆'],
    // 屏蔽 @ 某人；填写 @ 表示屏蔽所有 @
    banAt: ['@'],
    // 屏蔽汉字数量少于 N 个的评论；只统计汉字，不统计标点、数字、英文、空白和 emoji；0 表示关闭
    minChineseChars: 10,
    // 是否屏蔽全部笔记/扩展内容
    banExpand: false,
    // 控制台记录被屏蔽内容
    logMode: false,
    // true：标红而不隐藏；false：直接隐藏
    redLine: false,
};

(() => {
    'use strict';

    const STORAGE_KEY = 'dreamcenter_bili_comment_filter_settings_v410';
    const LEVELS = [
        { key: 'level_0', label: 'Lv0' },
        { key: 'level_1', label: 'Lv1' },
        { key: 'level_2', label: 'Lv2' },
        { key: 'level_3', label: 'Lv3' },
        { key: 'level_4', label: 'Lv4' },
        { key: 'level_5', label: 'Lv5' },
        { key: 'level_6', label: 'Lv6' },
        { key: 'level_h', label: 'Lv6⚡' }
    ];
    // 仅用于首次安装时的默认值。之后以本地保存的面板选择为准。
    const DEFAULT_LEVELS = ['level_0','level_1','level_2','level_3','level_4','level_5'];

    let enabledLevels = loadLevelSettings();
    const WORD_KEY = 'dreamcenter_bili_comment_filter_words_v420';
    const MIN_CHINESE_KEY = 'dreamcenter_bili_comment_filter_min_chinese_v440';
    const KEYWORD_MODES = [
        { key: 'prefix', label: '开头' },
        { key: 'contains', label: '包含' },
        { key: 'suffix', label: '结尾' }
    ];
    const MODE_LABEL = Object.fromEntries(KEYWORD_MODES.map(item => [item.key, item.label]));

    let words = loadWords();
    let compiledWords = [];
    let minChineseChars = loadMinChineseChars();
    let wordList, wordCount, wordSearch, selectionButton;
    let selectedWord = '';
    let addWordMode = 'contains';

    function normalizeMode(mode) {
        return KEYWORD_MODES.some(item => item.key === mode) ? mode : 'contains';
    }

    function loadWords() {
        try {
            const saved = JSON.parse(localStorage.getItem(WORD_KEY) || 'null');
            if (Array.isArray(saved)) {
                const migrated = [];
                const seen = new Set();
                for (const item of saved) {
                    const text = typeof item === 'string' ? item.trim() : String(item?.text || '').trim();
                    const mode = typeof item === 'string' ? 'contains' : normalizeMode(item?.mode);
                    if (!text || text.length > 200) continue;
                    const id = `${mode}\u0000${text}`;
                    if (seen.has(id)) continue;
                    seen.add(id);
                    migrated.push({ text, mode });
                }
                return migrated;
            }
        } catch (_) {}
        return [...new Set(BCF_CONFIG.banMap)].filter(Boolean).map(text => ({ text, mode: 'contains' }));
    }

    function saveWords() {
        try { localStorage.setItem(WORD_KEY, JSON.stringify(words)); }
        catch (e) { console.warn('[B站评论过滤] 关键词保存失败：', e); }
    }

    function escapeRegExp(text) {
        return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function rebuildWordMatchers() {
        compiledWords = words.map(entry => {
            const escaped = escapeRegExp(entry.text);
            const source = entry.mode === 'prefix' ? `^${escaped}` : entry.mode === 'suffix' ? `${escaped}$` : escaped;
            try { return { entry, regex: new RegExp(source, 'u') }; }
            catch (_) { return { entry, regex: null }; }
        }).filter(item => item.regex);
    }

    function addWord(word, mode = 'contains') {
        word = String(word || '').trim();
        mode = normalizeMode(mode);
        if (!word || [...word].length > 200) return false;
        if (words.some(item => item.text === word && item.mode === mode)) {
            updateStatus(`规则已存在：${MODE_LABEL[mode]}「${word}」`);
            return false;
        }
        words.push({ text: word, mode });
        saveWords();
        rebuildWordMatchers();
        renderWords();
        updateStatus('关键词已保存，正在热更新…');
        scanAll('manual');
        return true;
    }

    function removeWord(word, mode) {
        words = words.filter(item => !(item.text === word && item.mode === mode));
        saveWords();
        rebuildWordMatchers();
        renderWords();
        updateStatus('关键词已删除，正在重新筛选…');
        scanAll('manual');
    }

    function changeWordMode(word, oldMode, newMode) {
        newMode = normalizeMode(newMode);
        const entry = words.find(item => item.text === word && item.mode === oldMode);
        if (!entry || oldMode === newMode) return;
        if (words.some(item => item !== entry && item.text === word && item.mode === newMode)) {
            words = words.filter(item => item !== entry);
        } else {
            entry.mode = newMode;
        }
        saveWords();
        rebuildWordMatchers();
        renderWords();
        updateStatus('匹配方式已更新，正在热更新…');
        scanAll('manual');
    }

    function renderWords() {
        if (!wordList) return;
        wordCount.textContent = `${words.length} 个`;
        wordList.replaceChildren();
        const query = wordSearch.value.trim();
        for (const entry of words) {
            if (query && !entry.text.includes(query)) continue;
            const row = document.createElement('div');
            row.className = 'bcpf-word';
            const label = document.createElement('span');
            label.textContent = entry.text;
            const mode = document.createElement('select');
            mode.title = '修改关键词匹配方式';
            for (const item of KEYWORD_MODES) {
                const option = document.createElement('option');
                option.value = item.key;
                option.textContent = item.label;
                mode.append(option);
            }
            mode.value = entry.mode;
            mode.addEventListener('change', () => changeWordMode(entry.text, entry.mode, mode.value));
            const del = document.createElement('button');
            del.type = 'button';
            del.textContent = '×';
            del.title = `解除屏蔽：${entry.text}（${MODE_LABEL[entry.mode]}）`;
            del.addEventListener('click', () => removeWord(entry.text, entry.mode));
            row.append(label, mode, del);
            wordList.append(row);
        }
    }

    function loadMinChineseChars() {
        try {
            const saved = localStorage.getItem(MIN_CHINESE_KEY);
            if (saved !== null) {
                const value = Number.parseInt(saved, 10);
                if (Number.isFinite(value)) return Math.max(0, Math.min(500, value));
            }
        } catch (_) {}
        return Math.max(0, Math.min(500, Number(BCF_CONFIG.minChineseChars) || 0));
    }

    function saveMinChineseChars() {
        try { localStorage.setItem(MIN_CHINESE_KEY, String(minChineseChars)); }
        catch (e) { console.warn('[B站评论过滤] 汉字数量设置保存失败：', e); }
    }

    function updateMinChineseChars(value) {
        const parsed = Number.parseInt(value, 10);
        minChineseChars = Number.isFinite(parsed) ? Math.max(0, Math.min(500, parsed)) : 0;
        const input = document.getElementById('bcpf-min-chars');
        if (input) input.value = String(minChineseChars);
        saveMinChineseChars();
        updateStatus(minChineseChars ? `汉字下限已设为 ${minChineseChars}，正在热更新…` : '汉字数量过滤已关闭，正在热更新…');
        scanAll('manual');
    }

    function hideSelection() {
        if (selectionButton) selectionButton.hidden = true;
        selectedWord = '';
    }

    function showSelectionMenu(word, rect, fallbackX, fallbackY) {
        selectedWord = word;
        selectionButton.replaceChildren();
        const title = document.createElement('div');
        title.className = 'bcpf-selection-title';
        title.textContent = `屏蔽「${word.length > 18 ? word.slice(0, 18) + '…' : word}」`;
        const buttons = document.createElement('div');
        buttons.className = 'bcpf-selection-modes';
        for (const item of KEYWORD_MODES) {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.mode = item.key;
            button.textContent = item.label;
            buttons.append(button);
        }
        selectionButton.append(title, buttons);
        selectionButton.hidden = false;
        requestAnimationFrame(() => {
            const width = selectionButton.offsetWidth;
            const height = selectionButton.offsetHeight;
            const left = Math.max(4, Math.min(innerWidth - width - 4, rect?.width ? rect.left : fallbackX));
            const above = (rect?.height ? rect.top : fallbackY) - height - 8;
            const below = rect?.bottom ?? fallbackY + 8;
            const top = above >= 4 ? above : Math.max(4, Math.min(innerHeight - height - 4, below + 8));
            selectionButton.style.left = `${left}px`;
            selectionButton.style.top = `${top}px`;
        });
    }

    function installSelection() {
        selectionButton = document.createElement('div');
        selectionButton.id = 'bcpf-selection';
        selectionButton.hidden = true;
        document.body.append(selectionButton);
        selectionButton.addEventListener('mousedown', e => e.preventDefault());
        selectionButton.addEventListener('click', event => {
            const button = event.target.closest('button[data-mode]');
            if (!button) return;
            const word = selectedWord;
            const mode = button.dataset.mode;
            hideSelection();
            if (word) addWord(word, mode);
        });
        document.addEventListener('pointerdown', e => {
            if (!e.composedPath().includes(selectionButton)) hideSelection();
        }, true);
        document.addEventListener('pointerup', e => {
            if (e.button !== 0 || e.composedPath().includes(selectionButton)) return;
            const path = e.composedPath();
            const rich = path.find(n => n?.localName === 'bili-rich-text');
            if (!rich || !path.some(n => ['bili-comment-renderer','bili-comment-reply-renderer','bili-comment-thread-renderer'].includes(n?.localName))) return;
            const root = rich.shadowRoot;
            const contents = root?.querySelector('#contents');
            if (!contents) return;
            const x = e.clientX, y = e.clientY;
            setTimeout(() => {
                const candidates = [];
                try { if (root.getSelection) candidates.push(root.getSelection()); } catch (_) {}
                candidates.push(window.getSelection());
                for (const sel of candidates) {
                    if (!sel || sel.isCollapsed) continue;
                    let range;
                    try {
                        if (sel.getComposedRanges) {
                            const ranges = sel.getComposedRanges({ shadowRoots: [root] });
                            const r = ranges[0];
                            if (r && contents.contains(r.startContainer) && contents.contains(r.endContainer)) {
                                range = document.createRange();
                                range.setStart(r.startContainer, r.startOffset);
                                range.setEnd(r.endContainer, r.endOffset);
                            }
                        }
                        if (!range && sel.rangeCount) {
                            const r = sel.getRangeAt(0);
                            if (contents.contains(r.startContainer) && contents.contains(r.endContainer)) range = r;
                        }
                    } catch (_) {}
                    if (!range) continue;
                    const word = range.toString().trim();
                    if ([...word].length < 2 || [...word].length > 200) continue;
                    if (KEYWORD_MODES.every(mode => words.some(item => item.text === word && item.mode === mode.key))) continue;
                    showSelectionMenu(word, range.getBoundingClientRect(), x, y);
                    return;
                }
            }, 0);
        }, true);
        document.addEventListener('keydown', e => { if (e.key === 'Escape') hideSelection(); });
        window.addEventListener('scroll', hideSelection, true);
        window.addEventListener('resize', hideSelection);
    }

    rebuildWordMatchers();

    let panel = null;
    let statusNode = null;
    let refreshButton = null;
    const originalDisplay = new WeakMap();
    const originalColor = new WeakMap();

    // v5.2：低优先级预过滤。每批少量处理，并优先利用浏览器空闲时间，避免长任务卡住页面。
    const PREFILTER_MAX_WAIT_MS = 4500;
    const PREFILTER_RETRY_MS = 180;
    const PREFILTER_BATCH_LIMIT = 16;
    const PREFILTER_BUDGET_MS = 6;
    const prefilterPending = new Map();
    const prefilterProcessed = new WeakSet();
    const prefilterObservedRoots = new WeakSet();
    const prefilterOriginalVisibility = new WeakMap();
    const prefilterStats = { checked: 0, hidden: 0, passed: 0, timedOut: 0, unknownLevel: 0, unresolved: 0 };
    let prefilterTimer = null;
    let prefilterIdleHandle = null;
    let prefilterIndicator = null;
    let prefilterIndicatorHideTimer = null;
    let prefilterObserverStarted = false;

    // v5.2：只在用户主动展开某个楼中楼时才读取回复；每 10 条有效回复组成插件的一页。
    const REPLY_DISPLAY_PAGE_SIZE = 10;
    const REPLY_API_PAGE_SIZE = 10; // 沿用 B 站组件自身的默认分页大小，降低接口兼容风险。
    const REPLY_REQUEST_DELAY_MS = 500;
    const REPLY_REQUEST_TIMEOUT_MS = 12000;
    const replySessions = new Map();
    const replyRendererInstallAttempts = new WeakMap();
    let replyTaskChain = Promise.resolve();
    let replyStatusNode = null;

    function loadLevelSettings() {
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
            if (saved && Array.isArray(saved.levels)) {
                return new Set(saved.levels.filter(key => LEVELS.some(level => level.key === key)));
            }
        } catch (error) {
            console.warn('[B站评论过滤] 读取本地设置失败，使用默认等级：', error);
        }
        const initial = new Set(DEFAULT_LEVELS);
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ levels: [...initial] })); } catch (_) {}
        return initial;
    }

    function saveLevelSettings() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ levels: [...enabledLevels] }));
            return true;
        } catch (error) {
            console.warn('[B站评论过滤] 保存等级设置失败：', error);
            return false;
        }
    }

    const textOf = element => (element?.innerText || element?.textContent || '').trim();
    const includesAny = (text, list) => Array.from(list).some(word => word && text.includes(word));

    function getCommentThreads() {
        const hosts = Array.from(document.querySelectorAll('bili-comments'));
        const threads = [];
        for (const host of hosts) {
            const root = host.shadowRoot;
            if (!root) continue;
            // 首选原脚本使用的 feed 直接子节点；同时兼容层级略有变化的结构。
            const found = root.querySelectorAll('#feed > bili-comment-thread-renderer, #feed bili-comment-thread-renderer');
            for (const thread of found) if (!threads.includes(thread)) threads.push(thread);
        }
        return threads;
    }

    function getUserInfoHost(host) {
        const root = host?.shadowRoot;
        if (!root) return null;
        return root.querySelector('#header bili-comment-user-info, #main bili-comment-user-info, bili-comment-user-info');
    }

    function getLevelSource(host) {
        const info = getUserInfoHost(host);
        const root = info?.shadowRoot;
        if (!root) return '';
        const levelNode = root.querySelector('#user-level img, #user-level > img, img');
        if (!levelNode) return '';
        // 把 src、alt、title、class 等信息合并，兼容不同版本的等级图标命名。
        const values = [
            levelNode.getAttribute('src'), levelNode.src,
            levelNode.getAttribute('alt'), levelNode.getAttribute('title'),
            levelNode.className,
            levelNode.parentElement?.className,
            levelNode.parentElement?.getAttribute('title')
        ].filter(Boolean);
        return values.join(' ');
    }

    function getUserName(host) {
        const info = getUserInfoHost(host);
        return textOf(info?.shadowRoot?.querySelector('#user-name'));
    }

    function getMainCommentData(thread) {
        const comment = thread?.shadowRoot?.querySelector('#comment');
        const root = comment?.shadowRoot;
        if (!root) return null;
        const richText = root.querySelector('#content > bili-rich-text, bili-rich-text');
        const content = richText?.shadowRoot?.querySelector('#contents');
        if (!content) return null;
        return {
            element: thread,
            content,
            levelSource: getLevelSource(comment),
            userName: getUserName(comment),
            expand: root.querySelector('#expand')
        };
    }

    function getReplyData(reply) {
        const root = reply?.shadowRoot;
        const main = root?.querySelector('#main');
        if (!main) return null;
        const richText = main.querySelector('bili-rich-text');
        const content = richText?.shadowRoot?.querySelector('#contents');
        if (!content) return null;
        return {
            element: reply,
            content,
            levelSource: getLevelSource(reply),
            userName: getUserName(reply)
        };
    }

    function normalizedLevelKey(source) {
        if (!source) return null;
        const value = String(source).toLowerCase();
        if (/level[_-]?h|level[_-]?6[^\s"']*(?:flash|lightning)|level[_-]?6[^\s"']*h/.test(value)) return 'level_h';
        const match = value.match(/level[_-]?([0-6])(?:\D|$)/);
        if (match) return `level_${match[1]}`;
        // 部分版本可能只在图标属性/类名中写等级数字。
        const altMatch = value.match(/(?:^|\D)lv?\s*([0-6])(?:\D|$)/i);
        if (altMatch) return `level_${altMatch[1]}`;
        return null;
    }

    function isLevelBanned(levelSource) {
        const key = normalizedLevelKey(levelSource);
        return key ? enabledLevels.has(key) : false;
    }

    function stripReplyPrefix(text) {
        return String(text || '').replace(/^回复\s*@[^\s:：]+\s*[:：]\s*/, '').trim();
    }

    function isTextBanned(raw) {
        if (!raw) return false;
        const fullText = textOf(raw);
        const keywordText = stripReplyPrefix(fullText);
        if (compiledWords.some(item => item.regex.test(keywordText))) return true;

        // 表情屏蔽仍按图片 alt 判断。
        const images = [];
        if (raw.matches?.('img')) images.push(raw);
        images.push(...raw.querySelectorAll('img'));
        for (const image of images) {
            if (includesAny(image.alt || '', BCF_CONFIG.banEmoji)) return true;
        }

        // @ 屏蔽保留原行为；回复目标不作为正文中的 @ 关键词处理。
        const replyMatch = fullText.match(/^回复\s*(@[^\s]+)\s*[:：]/);
        let replyTarget = replyMatch ? replyMatch[1] : null;
        for (const link of raw.querySelectorAll('a')) {
            if (link.dataset.type !== 'mention') continue;
            const linkText = textOf(link);
            if (replyTarget && replyTarget === linkText) {
                replyTarget = null;
                continue;
            }
            if (includesAny(linkText, BCF_CONFIG.banAt)) return true;
        }
        return false;
    }

    function isHanCharacter(character) {
        const cp = character.codePointAt(0);
        return cp === 0x3007
            || (cp >= 0x3400 && cp <= 0x4DBF)
            || (cp >= 0x4E00 && cp <= 0x9FFF)
            || (cp >= 0xF900 && cp <= 0xFAFF)
            || (cp >= 0x2F800 && cp <= 0x2FA1F)
            || (cp >= 0x20000 && cp <= 0x2A6DF)
            || (cp >= 0x2A700 && cp <= 0x2B73F)
            || (cp >= 0x2B740 && cp <= 0x2B81F)
            || (cp >= 0x2B820 && cp <= 0x2CEAF)
            || (cp >= 0x2CEB0 && cp <= 0x2EBEF)
            || (cp >= 0x2EBF0 && cp <= 0x2EE5D)
            || (cp >= 0x30000 && cp <= 0x3134F)
            || (cp >= 0x31350 && cp <= 0x323AF);
    }

    function countChineseCharacters(text) {
        let count = 0;
        for (const character of String(text || '')) {
            if (isHanCharacter(character)) count++;
        }
        return count;
    }

    function isShort(raw) {
        if (minChineseChars <= 0 || !raw) return false;
        const bodyText = stripReplyPrefix(textOf(raw));
        return countChineseCharacters(bodyText) < minChineseChars;
    }

    function isUserBanned(userName) {
        return includesAny(userName || '', BCF_CONFIG.banUser);
    }

    function shouldBan(data, isMain) {
        if (!data) return false;
        return isLevelBanned(data.levelSource)
            || isTextBanned(data.content)
            || isUserBanned(data.userName)
            || isShort(data.content)
            || (isMain && BCF_CONFIG.banExpand && !!data.expand);
    }

    // 对接口返回的回复对象应用与 DOM 过滤相同的主要规则。
    // level_h 是特殊等级图标，接口只提供 current_level 数字时无法可靠区分，单独标记为不确定。
    function shouldBanReplyRecord(reply) {
        const member = reply?.member || {};
        const content = reply?.content || {};
        const message = String(content.message || content.content || '');
        const userName = String(member.uname || reply?.uname || '');
        const rawLevelNumber = member.level_info?.current_level;
        const levelNumber = rawLevelNumber === undefined || rawLevelNumber === null || rawLevelNumber === ''
            ? NaN
            : Number(rawLevelNumber);
        const levelKey = Number.isInteger(levelNumber) && levelNumber >= 0 && levelNumber <= 6
            ? `level_${levelNumber}`
            : null;
        // API 只返回数字等级，无法区分普通 Lv6 和 Lv6⚡。只启用其中一种屏蔽时，必须标记为不确定。
        const sixLevelAmbiguous = levelNumber === 6
            && (enabledLevels.has('level_6') !== enabledLevels.has('level_h'));
        const uncertainSpecialLevel = enabledLevels.size > 0 && (!levelKey || sixLevelAmbiguous);
        const levelBanned = !!(levelKey && enabledLevels.has(levelKey) && !sixLevelAmbiguous);

        // 与 DOM 过滤保持一致：回复对象开头的“回复 @某人：”只是回复目标，
        // 不应被 banAt: ['@'] 当成正文中的真实 @ 提及。
        const replyPrefixMatch = message.match(/^回复\s*(@[^\s:：]+)\s*[:：]\s*/);
        const replyTarget = replyPrefixMatch ? replyPrefixMatch[1] : null;
        const keywordText = stripReplyPrefix(message);
        const keywordBanned = compiledWords.some(item => item.regex.test(keywordText));
        const userBanned = isUserBanned(userName);
        const shortBanned = minChineseChars > 0 && countChineseCharacters(keywordText) < minChineseChars;

        const emote = content.emote && typeof content.emote === 'object' ? content.emote : {};
        const emoteText = `${Object.keys(emote).join(' ')} ${JSON.stringify(emote)}`;
        const emojiBanned = includesAny(emoteText, BCF_CONFIG.banEmoji)
            || includesAny(message, BCF_CONFIG.banEmoji.map(item => `[${item}]`));

        const mentionMembers = Array.isArray(content.members) ? content.members : [];
        const mentionTexts = mentionMembers
            .map(item => `@${item?.uname || item?.name || ''}`)
            .filter(text => text && (!replyTarget || text !== replyTarget));
        const atBanned = BCF_CONFIG.banAt.some(rule => {
            if (!rule) return false;
            if (rule === '@') return mentionTexts.length > 0 || keywordText.includes('@');
            return mentionTexts.some(text => text.includes(rule)) || keywordText.includes(rule);
        });

        return {
            banned: levelBanned || keywordBanned || userBanned || shortBanned || emojiBanned || atBanned,
            uncertainLevel: uncertainSpecialLevel && !levelBanned
        };
    }

    function applyFilterState(element, content, banned) {
        if (!element) return;
        if (!originalDisplay.has(element)) originalDisplay.set(element, element.style.display);
        if (content && !originalColor.has(content)) originalColor.set(content, content.style.color);

        // 每次扫描都先根据当前规则设置状态，因此取消等级屏蔽后能恢复之前隐藏的评论。
        if (banned && BCF_CONFIG.redLine) {
            element.style.display = originalDisplay.get(element) || '';
            if (content) content.style.color = 'red';
        } else if (banned) {
            element.style.display = 'none';
            if (content) content.style.color = originalColor.get(content) || '';
        } else {
            element.style.display = originalDisplay.get(element) || '';
            if (content) content.style.color = originalColor.get(content) || '';
        }
    }

    function setPendingVisibility(element) {
        if (!element || !element.style) return;
        if (!prefilterOriginalVisibility.has(element)) {
            prefilterOriginalVisibility.set(element, {
                value: element.style.getPropertyValue('visibility'),
                priority: element.style.getPropertyPriority('visibility')
            });
        }
        element.style.setProperty('visibility', 'hidden', 'important');
    }

    function restorePendingVisibility(element) {
        if (!element || !element.style) return;
        const saved = prefilterOriginalVisibility.get(element);
        if (!saved) return;
        if (saved.value) element.style.setProperty('visibility', saved.value, saved.priority);
        else element.style.removeProperty('visibility');
        prefilterOriginalVisibility.delete(element);
    }

    function ensurePrefilterIndicator() {
        if (prefilterIndicator && prefilterIndicator.isConnected) return prefilterIndicator;
        const parent = document.body || document.documentElement;
        if (!parent) return null;

        const indicator = document.createElement('div');
        indicator.id = 'bcpf-prefilter-indicator';
        indicator.textContent = '正在加载并过滤评论…';
        indicator.style.cssText = [
            'position:fixed',
            'top:12px',
            'left:50%',
            'transform:translateX(-50%)',
            'z-index:2147483647',
            'display:none',
            'padding:7px 13px',
            'border:1px solid rgba(255,255,255,.18)',
            'border-radius:18px',
            'background:rgba(25,29,36,.94)',
            'color:#fff',
            'font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
            'box-shadow:0 3px 14px rgba(0,0,0,.25)',
            'pointer-events:none',
            'white-space:nowrap'
        ].join(';');
        parent.appendChild(indicator);
        prefilterIndicator = indicator;
        return indicator;
    }

    function updatePrefilterIndicator() {
        const count = prefilterPending.size;
        const indicator = ensurePrefilterIndicator();
        if (indicator) {
            if (count > 0) {
                if (prefilterIndicatorHideTimer) {
                    clearTimeout(prefilterIndicatorHideTimer);
                    prefilterIndicatorHideTimer = null;
                }
                indicator.textContent = count > 1
                    ? `正在加载并过滤评论…（${count}）`
                    : '正在加载并过滤评论…';
                indicator.style.display = 'block';
            } else if (indicator.style.display !== 'none') {
                if (prefilterIndicatorHideTimer) clearTimeout(prefilterIndicatorHideTimer);
                prefilterIndicatorHideTimer = setTimeout(() => {
                    if (prefilterPending.size === 0 && prefilterIndicator) {
                        prefilterIndicator.style.display = 'none';
                    }
                    prefilterIndicatorHideTimer = null;
                }, 280);
            }
        }

        if (statusNode) {
            if (count > 0) {
                statusNode.textContent = `正在加载并过滤评论…（${count}）`;
            } else {
                statusNode.textContent =
                    `预过滤 ${prefilterStats.checked} 条｜屏蔽 ${prefilterStats.hidden} 条｜通过 ${prefilterStats.passed} 条`;
            }
        }
    }

    function queuePrefilter(element, kind, force = false) {
        if (!element || prefilterPending.has(element)) return false;
        if (prefilterProcessed.has(element)) {
            if (!force) return false;
            prefilterProcessed.delete(element);
        }
        const wasEmpty = prefilterPending.size === 0;
        setPendingVisibility(element);
        prefilterPending.set(element, { kind, startedAt: Date.now() });
        if (wasEmpty || prefilterPending.size % 10 === 0) updatePrefilterIndicator();
        schedulePrefilterProcessing();
        return true;
    }

    function schedulePrefilterProcessing(delay = 0) {
        if (prefilterTimer || prefilterIdleHandle !== null) return;
        prefilterTimer = setTimeout(() => {
            prefilterTimer = null;
            if (typeof window.requestIdleCallback === 'function') {
                prefilterIdleHandle = window.requestIdleCallback(deadline => {
                    prefilterIdleHandle = null;
                    processPrefilterQueue(deadline);
                }, { timeout: 280 });
            } else {
                processPrefilterQueue(null);
            }
        }, delay);
    }

    function isCommentContentReady(content) {
        if (!content) return false;
        if (String(content.textContent || '').trim()) return true;
        if (content.querySelector && content.querySelector('img, video, audio')) return true;
        return !!(content.children && content.children.length > 0);
    }

    function processPrefilterQueue(deadline = null) {
        const startedAt = performance.now();
        let processedThisBatch = 0;
        const now = Date.now();
        for (const [element, item] of prefilterPending) {
            if (processedThisBatch >= PREFILTER_BATCH_LIMIT) break;
            if (performance.now() - startedAt >= PREFILTER_BUDGET_MS) break;
            if (deadline && !deadline.didTimeout && processedThisBatch > 0 && deadline.timeRemaining() < 1) break;
            processedThisBatch++;

            if (!element.isConnected) {
                restorePendingVisibility(element);
                prefilterPending.delete(element);
                continue;
            }

            let data = null;
            try {
                data = item.kind === 'main'
                    ? getMainCommentData(element)
                    : getReplyData(element);
            } catch (_) {
                data = null;
            }

            const levelKey = data ? normalizedLevelKey(data.levelSource) : null;
            const identityReady = !!(data && data.userName);
            const levelReady = enabledLevels.size === 0 || !!levelKey;
            const contentReady = !!(data && isCommentContentReady(data.content));
            const ready = contentReady && identityReady && levelReady;

            if (ready) {
                const banned = shouldBan(data, item.kind === 'main');
                applyFilterState(element, data.content, banned);
                restorePendingVisibility(element);
                prefilterPending.delete(element);
                prefilterProcessed.add(element);

                prefilterStats.checked++;
                if (banned) {
                    prefilterStats.hidden++;
                    if (BCF_CONFIG.logMode) {
                        console.log(
                            `[B站评论过滤] 预过滤${item.kind === 'main' ? '主评论' : '回复'}：`,
                            textOf(data.content)
                        );
                    }
                } else {
                    prefilterStats.passed++;
                }
                continue;
            }

            if (now - item.startedAt >= PREFILTER_MAX_WAIT_MS) {
                // 结构未及时就绪时采用 fail-open，避免把正常评论永久隐藏。
                if (data && isCommentContentReady(data.content)) {
                    const banned = shouldBan(data, item.kind === 'main');
                    applyFilterState(element, data.content, banned);
                    if (!levelKey && enabledLevels.size > 0) prefilterStats.unknownLevel++;
                } else {
                    prefilterStats.unresolved++;
                }
                restorePendingVisibility(element);
                prefilterPending.delete(element);
                prefilterStats.timedOut++;
            }
        }

        updatePrefilterIndicator();
        if (prefilterPending.size > 0) schedulePrefilterProcessing(PREFILTER_RETRY_MS);
    }

    function getReplySessionMeta(thread, renderer) {
        const data = renderer?.data || thread?.data || {};
        const threadData = thread?.data || {};
        const root = String(data.rpid_str || data.rpid || threadData.rpid_str || threadData.rpid || renderer?.root || '');
        const oid = String(renderer?.oid || thread?.oid || data.oid_str || data.oid || threadData.oid_str || threadData.oid || '');
        const type = String(renderer?.type || thread?.type || data.type || threadData.type || '1');
        const count = Number(data.rcount ?? threadData.rcount ?? 0);
        const initialReplies = Array.isArray(renderer?.list) && (renderer.list.length > 0 || !Array.isArray(data.replies))
            ? renderer.list
            : (Array.isArray(data.replies) ? data.replies : []);
        if (!root || !oid || !Number.isFinite(count) || count <= 0) return null;
        return { root, oid, type, count, initialReplies };
    }

    function findMainThread(node) {
        let current = node && (node.nodeType === 1 || node.host) ? node : node?.parentNode;
        while (current) {
            if (current.nodeType === 1 && current.localName === 'bili-comment-thread-renderer') return current;
            if (current.parentNode) current = current.parentNode;
            else if (current.host) current = current.host;
            else current = null;
        }
        return null;
    }

    function addReplyRendererStyles(root) {
        if (!root || root.querySelector('style[data-bcpf-reply-style="v52"]')) return;
        const style = document.createElement('style');
        style.dataset.bcpfReplyStyle = 'v52';
        style.textContent = `
          #view-more{display:none!important}
          .bcpf-reply-trigger{
            display:inline-flex;align-items:center;justify-content:center;min-height:28px;
            margin:6px 0 4px;padding:4px 12px;border:1px solid rgba(0,161,214,.32);
            border-radius:5px;background:rgba(0,161,214,.08);color:var(--brand_blue,#00a1d6);
            font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;cursor:pointer;
          }
          .bcpf-reply-trigger:hover{background:rgba(0,161,214,.15)}
          .bcpf-reply-trigger:disabled{opacity:.55;cursor:wait}
          .bcpf-reply-pager{
            display:flex;align-items:center;justify-content:flex-start;flex-wrap:wrap;gap:7px;
            margin:8px 0 5px;padding:5px 0;color:var(--text2,#666);
            font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
          }
          .bcpf-reply-pager button{
            min-height:25px;padding:3px 9px;border:1px solid var(--line_regular,#ddd);
            border-radius:4px;background:var(--bg1,#fff);color:var(--text1,#333);
            font:inherit;cursor:pointer;
          }
          .bcpf-reply-pager button:hover:not(:disabled){border-color:var(--brand_blue,#00a1d6);color:var(--brand_blue,#00a1d6)}
          .bcpf-reply-pager button:disabled{opacity:.4;cursor:default}
          .bcpf-reply-pager .bcpf-reply-page-label{color:var(--text2,#666);padding:0 2px}
          .bcpf-reply-pager .bcpf-reply-message{color:var(--text2,#666)}
          .bcpf-reply-pager .bcpf-reply-error{color:#d66}
        `;
        root.appendChild(style);
    }

    function makeReplyControl(label, className, handler, disabled = false) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = className || '';
        button.textContent = label;
        button.disabled = !!disabled;
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            if (!button.disabled && typeof handler === 'function') handler();
        });
        return button;
    }

    function createReplyTrigger(renderer, state) {
        if (state.noValid || !state.hasMore) return null;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'bcpf-reply-trigger';
        button.textContent = state.loading || state.queued ? '正在过滤回复…' : '展开回复';
        button.disabled = !!(state.loading || state.queued);
        if (state.error) button.title = `上次加载失败：${state.error}。点击重新尝试。`;
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            openFilteredReplies(renderer, state);
        });
        return button;
    }

    function createReplyPager(renderer, state) {
        const wrap = document.createElement('div');
        wrap.className = 'bcpf-reply-pager';

        if (state.queued) {
            const message = document.createElement('span');
            message.className = 'bcpf-reply-message';
            message.textContent = '等待其他回复楼层处理…';
            wrap.appendChild(message);
            wrap.appendChild(makeReplyControl('收起', '', () => collapseFilteredReplies(renderer, state)));
            return wrap;
        }

        if (state.loading) {
            const message = document.createElement('span');
            message.className = 'bcpf-reply-message';
            message.textContent = '正在过滤回复…';
            wrap.appendChild(message);
            wrap.appendChild(makeReplyControl('收起', '', () => collapseFilteredReplies(renderer, state)));
            return wrap;
        }

        if (state.error) {
            const message = document.createElement('span');
            message.className = 'bcpf-reply-error';
            message.textContent = `加载失败：${state.error}`;
            wrap.appendChild(message);
            wrap.appendChild(makeReplyControl('重试', '', () => queueReplyPageLoad(renderer, state, state.pendingTargetPage || 0)));
            wrap.appendChild(makeReplyControl('收起', '', () => collapseFilteredReplies(renderer, state)));
            return wrap;
        }

        if (state.message) {
            const message = document.createElement('span');
            message.className = 'bcpf-reply-message';
            message.textContent = state.message;
            wrap.appendChild(message);
        }

        if (state.currentPage > 0) {
            wrap.appendChild(makeReplyControl('上一页', '', () => showFilteredReplyPage(renderer, state, state.currentPage - 1)));
        }

        const pageLabel = document.createElement('span');
        pageLabel.className = 'bcpf-reply-page-label';
        pageLabel.textContent = `第 ${state.currentPage + 1} 页`;
        wrap.appendChild(pageLabel);

        const hasCachedNext = state.validReplies.length > (state.currentPage + 1) * REPLY_DISPLAY_PAGE_SIZE;
        const mayHaveNext = hasCachedNext || !state.exhausted;
        if (mayHaveNext) {
            wrap.appendChild(makeReplyControl('下一页', '', () => requestNextFilteredReplyPage(renderer, state)));
        }

        wrap.appendChild(makeReplyControl('收起', '', () => collapseFilteredReplies(renderer, state)));
        return wrap;
    }

    function isReplyRecordIncluded(reply) {
        return BCF_CONFIG.redLine || !shouldBanReplyRecord(reply).banned;
    }

    function normalizeReplyForRenderer(reply) {
        const normalized = { ...reply };
        if (reply?.translated_content && typeof reply.translated_content === 'object') {
            normalized.content = { ...(reply.content || {}), ...reply.translated_content };
        }
        if (Array.isArray(reply?.replies)) normalized.replies = reply.replies.map(normalizeReplyForRenderer);
        return normalized;
    }

    function replyRecordId(reply) {
        const id = reply?.rpid_str || reply?.rpid;
        if (id !== undefined && id !== null && String(id)) return String(id);
        const member = reply?.member || {};
        const content = reply?.content || {};
        return `${member.mid || ''}|${reply?.ctime || ''}|${String(content.message || '').slice(0, 100)}`;
    }

    function delayReplyRequest(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    async function fetchReplyPage(meta, page, state, generation) {
        const params = new URLSearchParams({
            oid: meta.oid,
            type: meta.type,
            root: meta.root,
            ps: String(REPLY_API_PAGE_SIZE),
            pn: String(page),
            web_location: '333.788'
        });
        const requestUrl = `https://api.bilibili.com/x/v2/reply/reply?${params.toString()}`;
        if (typeof AbortController !== 'function') throw new Error('当前浏览器不支持可取消请求');
        const controller = new AbortController();
        state.abortController = controller;
        const timeout = setTimeout(() => controller.abort(), REPLY_REQUEST_TIMEOUT_MS);
        try {
            const response = await fetch(requestUrl, {
                method: 'GET',
                mode: 'cors',
                credentials: 'include',
                cache: 'no-store',
                signal: controller.signal,
                headers: { Accept: 'application/json, text/plain, */*' }
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const payload = await response.json();
            if (generation !== state.generation) return null;
            if (!payload || payload.code !== 0 || !payload.data || !Array.isArray(payload.data.replies)) {
                const code = payload?.code === undefined ? '未知' : payload.code;
                const message = payload?.message || payload?.msg || '接口没有返回回复数组';
                throw new Error(`接口响应异常（${code}）：${message}`);
            }
            return payload.data;
        } catch (error) {
            if (controller.signal.aborted && generation === state.generation) {                throw new Error('请求超时或已取消');
            }
            throw error;
        } finally {
            clearTimeout(timeout);
            if (state.abortController === controller) state.abortController = null;
        }
    }

    function applyReplyPageToRenderer(renderer, state) {
        const start = state.currentPage * REPLY_DISPLAY_PAGE_SIZE;
        const end = start + REPLY_DISPLAY_PAGE_SIZE;
        renderer.list = state.validReplies.slice(start, end);
        renderer.newItems = [];
        renderer.currentPage = state.currentPage + 1;
        renderer.showSpinner = false;
        renderer.showViewMore = false;
        renderer.showPagination = true;
        renderer.requestUpdate?.();
    }

    function showFilteredReplyPage(renderer, state, page) {
        const maxPage = Math.max(0, Math.ceil(state.validReplies.length / REPLY_DISPLAY_PAGE_SIZE) - 1);
        if (page < 0 || page > maxPage) return;
        state.currentPage = page;
        state.message = '';
        state.error = '';
        applyReplyPageToRenderer(renderer, state);
    }

    function collapseFilteredReplies(renderer, state) {
        state.generation++;
        if (state.abortController) state.abortController.abort();
        state.loading = false;
        state.queued = false;
        state.expanded = false;
        state.error = '';
        state.message = '';
        state.pendingTargetPage = 0;
        renderer.list = state.initialList.slice();
        renderer.newItems = [];
        renderer.currentPage = 1;
        renderer.showSpinner = false;
        renderer.showPagination = false;
        renderer.showViewMore = state.hasMore && !state.noValid;
        renderer.requestUpdate?.();
    }

    async function loadUntilFilteredPage(renderer, state, targetPage, generation) {
        const required = (targetPage + 1) * REPLY_DISPLAY_PAGE_SIZE;
        state.loading = true;
        state.queued = false;
        state.error = '';
        state.message = '';
        state.pendingTargetPage = targetPage;
        renderer.showViewMore = false;
        renderer.showPagination = true;
        renderer.showSpinner = false;
        renderer.list = state.validReplies.slice(
            state.currentPage * REPLY_DISPLAY_PAGE_SIZE,
            (state.currentPage + 1) * REPLY_DISPLAY_PAGE_SIZE
        );
        renderer.newItems = [];
        renderer.requestUpdate?.();

        try {
            while (state.validReplies.length < required && !state.exhausted) {
                if (generation !== state.generation || !renderer.isConnected) return;
                if (document.hidden) throw new Error('页面处于后台，请切回页面后重试');

                const page = state.nextRawPage;
                const data = await fetchReplyPage(state.meta, page, state, generation);
                if (generation !== state.generation || !data) return;

                const apiCountValue = Number(data.page?.count);
                const apiPageSize = Number(data.page?.size) || REPLY_API_PAGE_SIZE;
                if (Number.isFinite(apiCountValue) && apiCountValue >= 0) {
                    state.totalRawCount = apiCountValue;
                    state.totalRawPages = Math.ceil(apiCountValue / apiPageSize);
                }

                const replies = Array.isArray(data.replies) ? data.replies : [];
                if (!replies.length) {
                    if (state.totalRawPages && page < state.totalRawPages) {
                        throw new Error(`第 ${page} 页返回空数据，未确认是否到达末页`);
                    }
                    state.exhausted = true;
                    break;
                }

                for (const reply of replies) {
                    const id = replyRecordId(reply);
                    if (state.seenIds.has(id)) continue;
                    state.seenIds.add(id);
                    state.rawReplies.push(reply);
                    if (isReplyRecordIncluded(reply)) state.validReplies.push(normalizeReplyForRenderer(reply));
                }

                state.nextRawPage = page + 1;
                if (state.totalRawPages > 0) {
                    if (page >= state.totalRawPages) {
                        state.exhausted = true;
                    } else if (replies.length < apiPageSize) {
                        throw new Error(`第 ${page} 页返回数量不足，未确认是否到达末页`);
                    }
                } else if (replies.length < apiPageSize) {
                    state.exhausted = true;
                }

                if (state.validReplies.length < required && !state.exhausted) {
                    await delayReplyRequest(REPLY_REQUEST_DELAY_MS);
                }
            }

            if (generation !== state.generation || !renderer.isConnected) return;
            state.loading = false;
            state.queued = false;
            state.expanded = true;

            if (state.validReplies.length === 0 && state.exhausted) {
                state.noValid = true;
                state.expanded = false;
                state.message = '';
                renderer.list = [];
                renderer.newItems = [];
                renderer.showViewMore = false;
                renderer.showPagination = false;
                renderer.showSpinner = false;
                renderer.requestUpdate?.();
                return;
            }

            if (state.validReplies.length <= targetPage * REPLY_DISPLAY_PAGE_SIZE && state.exhausted) {
                state.currentPage = Math.max(0, Math.ceil(state.validReplies.length / REPLY_DISPLAY_PAGE_SIZE) - 1);
                state.message = '没有更多符合条件的回复';
            } else {
                state.currentPage = targetPage;
                state.message = '';
            }
            applyReplyPageToRenderer(renderer, state);
        } catch (error) {
            if (generation !== state.generation) return;
            state.loading = false;
            state.queued = false;
            state.error = String(error?.message || error);
            renderer.showViewMore = false;
            renderer.showPagination = true;
            renderer.showSpinner = false;
            renderer.requestUpdate?.();
            console.warn('[B站评论过滤] 楼中楼加载失败：', error);
        }
    }

    function enqueueReplyTask(task) {
        const run = replyTaskChain.then(task, task);
        replyTaskChain = run.catch(error => {
            console.warn('[B站评论过滤] 楼中楼任务队列异常：', error);
        });
        return run;
    }

    function queueReplyPageLoad(renderer, state, targetPage) {
        if (state.loading || state.queued) return;
        state.generation++;
        const generation = state.generation;
        state.loading = true;
        state.queued = true;
        state.error = '';
        state.pendingTargetPage = targetPage;
        renderer.showViewMore = false;
        renderer.showPagination = true;
        renderer.showSpinner = false;
        renderer.requestUpdate?.();

        enqueueReplyTask(async () => {
            if (generation !== state.generation || !renderer.isConnected) return;
            await loadUntilFilteredPage(renderer, state, targetPage, generation);
        });
    }

    function openFilteredReplies(renderer, state) {
        if (state.noValid) return;
        state.expanded = true;
        state.currentPage = 0;
        state.message = '';
        if (state.validReplies.length >= REPLY_DISPLAY_PAGE_SIZE || state.exhausted) {
            if (state.validReplies.length === 0 && state.exhausted) {
                state.noValid = true;
                state.expanded = false;
                renderer.showViewMore = false;
                renderer.showPagination = false;
                renderer.list = [];
                renderer.requestUpdate?.();
                return;
            }
            applyReplyPageToRenderer(renderer, state);
            return;
        }
        queueReplyPageLoad(renderer, state, 0);
    }

    function requestNextFilteredReplyPage(renderer, state) {
        const targetPage = state.currentPage + 1;
        const start = targetPage * REPLY_DISPLAY_PAGE_SIZE;
        if (state.validReplies.length >= start + REPLY_DISPLAY_PAGE_SIZE || state.exhausted) {
            if (state.validReplies.length > start) {
                showFilteredReplyPage(renderer, state, targetPage);
                return;
            }
        }
        if (state.exhausted) {
            state.message = '没有更多符合条件的回复';
            renderer.requestUpdate?.();
            return;
        }
        queueReplyPageLoad(renderer, state, targetPage);
    }

    function installReplyRenderer(thread, renderer) {
        if (!thread || !renderer || !renderer.shadowRoot || !renderer.data) return false;
        if (replySessions.has(renderer)) return true;

        const meta = getReplySessionMeta(thread, renderer);
        if (!meta) return false;
        const initialList = meta.initialReplies.slice();
        const hasMore = meta.count > initialList.length;
        const state = {
            thread,
            renderer,
            meta,
            initialList,
            rawReplies: [],
            validReplies: [],
            seenIds: new Set(),
            nextRawPage: 1,
            totalRawCount: meta.count,
            totalRawPages: Math.ceil(meta.count / REPLY_API_PAGE_SIZE),
            exhausted: false,
            hasMore,
            loading: false,
            queued: false,
            expanded: false,
            noValid: false,
            currentPage: 0,
            pendingTargetPage: 0,
            generation: 0,
            abortController: null,
            error: '',
            message: ''
        };

        replySessions.set(renderer, state);
        addReplyRendererStyles(renderer.shadowRoot);

        // Lit 模板会调用实例方法；覆盖这两个方法即可复用 B 站原生回复组件渲染器。
        renderer.viewMoreTemplate = () => createReplyTrigger(renderer, state);
        renderer.paginationTemplate = () => createReplyPager(renderer, state);
        renderer.showSpinner = false;
        renderer.showPagination = false;
        renderer.showViewMore = hasMore;
        renderer.requestUpdate?.();
        return true;
    }

    function scheduleReplyRendererInstall(thread, renderer, attempt = 0) {
        if (!thread || !renderer || replySessions.has(renderer)) return;
        if (installReplyRenderer(thread, renderer)) return;
        if (attempt >= 30) return;
        if (replyRendererInstallAttempts.get(renderer)) return;
        replyRendererInstallAttempts.set(renderer, true);
        setTimeout(() => {
            replyRendererInstallAttempts.delete(renderer);
            scheduleReplyRendererInstall(thread, renderer, attempt + 1);
        }, 120);
    }

    function refreshReplySessions() {
        for (const [renderer, state] of replySessions) {
            if (!renderer?.isConnected || !state.thread?.isConnected) {
                replySessions.delete(renderer);
                continue;
            }
            state.validReplies = state.rawReplies
                .filter(isReplyRecordIncluded)
                .map(normalizeReplyForRenderer);
            state.noValid = state.exhausted && state.validReplies.length === 0;
            if (state.expanded) {
                if (state.noValid) {
                    state.expanded = false;
                    renderer.list = [];
                    renderer.newItems = [];
                    renderer.showPagination = false;
                    renderer.showViewMore = false;
                } else {
                    const maxPage = Math.max(0, Math.ceil(state.validReplies.length / REPLY_DISPLAY_PAGE_SIZE) - 1);
                    state.currentPage = Math.min(state.currentPage, maxPage);
                    renderer.list = state.validReplies.slice(
                        state.currentPage * REPLY_DISPLAY_PAGE_SIZE,
                        (state.currentPage + 1) * REPLY_DISPLAY_PAGE_SIZE
                    );
                    renderer.newItems = [];
                    renderer.showPagination = true;
                    renderer.showViewMore = false;
                    if (!state.loading && !state.exhausted
                        && state.validReplies.length < (state.currentPage + 1) * REPLY_DISPLAY_PAGE_SIZE) {
                        queueReplyPageLoad(renderer, state, state.currentPage);
                    }
                }
            } else {
                renderer.list = state.initialList.slice();
                renderer.newItems = [];
                renderer.showPagination = false;
                renderer.showViewMore = state.hasMore && !state.noValid;
            }
            renderer.requestUpdate?.();
        }
    }

    function updateReplyQueueStatus() {
        if (!replyStatusNode) return;
        replyStatusNode.textContent = '楼中楼：点击展开后才过滤｜每页 10 条有效回复｜单任务加载';
    }

    function findCommentHost(node) {
        let current = node && (node.nodeType === 1 || node.host) ? node : node?.parentNode;
        while (current) {
            if (current.nodeType === 1) {
                const tag = current.localName;
                if (tag === 'bili-comment-thread-renderer') return { element: current, kind: 'main' };
                if (tag === 'bili-comment-reply-renderer') return { element: current, kind: 'reply' };
            }
            if (current.parentNode) {
                current = current.parentNode;
            } else if (current.host) {
                current = current.host;
            } else {
                current = null;
            }
        }
        return null;
    }

    function observePrefilterRoot(root) {
        if (!root || prefilterObservedRoots.has(root)) return;
        prefilterObservedRoots.add(root);

        const observer = new MutationObserver(mutations => {
            for (const mutation of mutations) {
                if (mutation.type === 'childList') {
                    for (const added of mutation.addedNodes) discoverPrefilterTree(added);
                }
                const owner = findCommentHost(mutation.target);
                if (owner) queuePrefilter(owner.element, owner.kind);
                const thread = findMainThread(mutation.target);
                if (thread) {
                    const renderer = thread.shadowRoot?.querySelector('#replies > bili-comment-replies-renderer, #replies bili-comment-replies-renderer');
                    if (renderer) scheduleReplyRendererInstall(thread, renderer);
                }
            }
        });

        try {
            observer.observe(root, {
                childList: true,
                subtree: true,
                characterData: true,
                attributes: true,
                attributeFilter: ['src', 'alt', 'title']
            });
        } catch (error) {
            console.warn('[B站评论过滤] 无法监听评论节点：', error);
        }
    }

    function discoverPrefilterTree(startNode) {
        if (!startNode) return;
        const stack = [startNode];

        while (stack.length) {
            const node = stack.pop();
            if (!node) continue;

            if (node.nodeType === 1) {
                const tag = node.localName;
                if (tag === 'bili-comment-thread-renderer') {
                    queuePrefilter(node, 'main');
                    const replyRenderer = node.shadowRoot?.querySelector('#replies > bili-comment-replies-renderer, #replies bili-comment-replies-renderer');
                    if (replyRenderer) scheduleReplyRendererInstall(node, replyRenderer);
                } else if (tag === 'bili-comment-reply-renderer') {
                    queuePrefilter(node, 'reply');
                } else if (tag === 'bili-comment-replies-renderer') {
                    const thread = findMainThread(node);
                    if (thread) scheduleReplyRendererInstall(thread, node);
                }

                if (node.shadowRoot) {
                    observePrefilterRoot(node.shadowRoot);
                    stack.push(node.shadowRoot);
                }
            }

            if (node.childNodes && node.childNodes.length) {
                for (let index = node.childNodes.length - 1; index >= 0; index--) {
                    stack.push(node.childNodes[index]);
                }
            }
        }
    }

    function startPrefilterObserver() {
        if (prefilterObserverStarted) return;
        prefilterObserverStarted = true;

        // 先监听 document，再递归接入 B 站开放的 Shadow DOM。
        observePrefilterRoot(document);
        discoverPrefilterTree(document);

        if (window.customElements && typeof window.customElements.whenDefined === 'function') {
            const componentNames = [
                'bili-comments',
                'bili-comment-thread-renderer',
                'bili-comment-renderer',
                'bili-comment-user-info',
                'bili-rich-text',
                'bili-comment-replies-renderer',
                'bili-comment-reply-renderer'
            ];
            for (const name of componentNames) {
                window.customElements.whenDefined(name).then(() => {
                    discoverPrefilterTree(document);
                }).catch(() => {});
            }
        }
    }

    function updateStatus(message) {
        if (!statusNode) return;
        if (message) {
            statusNode.textContent = message;
            return;
        }
        statusNode.textContent = prefilterPending.size
            ? `正在加载并过滤评论…（${prefilterPending.size}）`
            : `预过滤 ${prefilterStats.checked} 条｜屏蔽 ${prefilterStats.hidden} 条｜通过 ${prefilterStats.passed} 条`;
    }

    function scanAll(source = 'auto') {
        const force = source === 'manual';
        let queued = 0;
        try {
            const threads = getCommentThreads();
            for (const thread of threads) {
                if (queuePrefilter(thread, 'main', force)) queued++;
                const replyRenderer = thread.shadowRoot?.querySelector('#replies > bili-comment-replies-renderer, #replies bili-comment-replies-renderer');
                if (replyRenderer) scheduleReplyRendererInstall(thread, replyRenderer);
                const replyRoot = replyRenderer?.shadowRoot;
                const replies = replyRoot?.querySelectorAll('#expander-contents > bili-comment-reply-renderer, #expander-contents bili-comment-reply-renderer') || [];
                for (const reply of replies) {
                    if (queuePrefilter(reply, 'reply', force)) queued++;
                }
            }
        } catch (error) {
            console.warn('[B站评论过滤] 安排增量过滤时遇到页面结构变化：', error);
            updateStatus('评论结构正在变化，请稍后重试');
        }

        refreshReplySessions();
        if (prefilterPending.size > 0) schedulePrefilterProcessing();
        if (source === 'manual') {
            updateStatus(`已安排重新检查 ${queued} 条评论，后台分批处理…`);
        } else {
            updateStatus();
        }
        return { queued };
    }

    function renderLevelButtons(container) {
        container.replaceChildren();
        for (const level of LEVELS) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = level.label;
            button.dataset.level = level.key;
            button.setAttribute('aria-pressed', String(enabledLevels.has(level.key)));
            button.addEventListener('click', () => {
                const wasEnabled = enabledLevels.has(level.key);
                if (wasEnabled) enabledLevels.delete(level.key);
                else enabledLevels.add(level.key);

                if (!saveLevelSettings()) {
                    if (wasEnabled) enabledLevels.add(level.key);
                    else enabledLevels.delete(level.key);
                    button.setAttribute('aria-pressed', String(enabledLevels.has(level.key)));
                    updateStatus('等级设置保存失败，未刷新页面');
                    return;
                }

                updateStatus('等级设置已保存，正在刷新页面…');
                window.location.reload();
            });
            container.appendChild(button);
        }
    }

    function handleAddModeClick(event) {
        const button = event.target.closest('button[data-mode]');
        if (!button || !event.currentTarget.contains(button)) return;

        addWordMode = normalizeMode(button.dataset.mode);
        const modeButtons = event.currentTarget.querySelectorAll('button[data-mode]');
        for (const item of modeButtons) {
            item.setAttribute('aria-pressed', String(item === button));
        }
    }

    function makePanel() {
        if (document.getElementById('bili-comment-filter-panel')) return;
        const style = document.createElement('style');
        style.textContent = `
          #bili-comment-filter-panel{
            position:fixed;left:0;top:16%;z-index:2147483646;width:24px;
            box-sizing:border-box;overflow:visible;transition:width .28s cubic-bezier(.2,.75,.25,1);
            color:#f3f4f6;font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
            user-select:none;
          }
          #bili-comment-filter-panel *{box-sizing:border-box}
          #bili-comment-filter-panel .bcpf-tab{
            position:absolute;left:0;top:0;bottom:0;width:24px;z-index:3;
            display:flex;align-items:center;justify-content:center;
            padding:12px 0;border:0;border-radius:0 8px 8px 0;
            background:#00a1d6;color:#fff;font-family:inherit;font-size:13px;font-weight:700;line-height:1.2;
            writing-mode:vertical-rl;text-orientation:mixed;letter-spacing:2px;
            cursor:pointer;box-shadow:2px 2px 10px #0003;opacity:.3;transition:opacity .18s ease;
          }
          #bili-comment-filter-panel .bcpf-content{
            position:relative;margin-left:24px;width:min(264px,calc(100vw - 24px));
            max-height:78vh;overflow:visible;background:#202226;color:#f3f4f6;
            border:1px solid #ffffff20;border-left:0;border-radius:0 9px 9px 0;
            box-shadow:0 5px 22px #0004;backdrop-filter:blur(8px);
            transform:translateX(-100%);opacity:0;visibility:hidden;pointer-events:none;
            transition:transform .28s cubic-bezier(.2,.75,.25,1),opacity .18s ease,visibility 0s linear .28s;
          }
          #bili-comment-filter-panel .bcpf-body{
            max-height:78vh;overflow:auto;padding:11px 13px 12px;scrollbar-width:thin;
          }
          #bili-comment-filter-panel .bcpf-label{
            margin:0 0 6px;color:#c8cbd2;font-size:11px;font-weight:650;letter-spacing:.2px;
          }
          #bili-comment-filter-panel .bcpf-levels{
            display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;
          }
          #bili-comment-filter-panel button{font:inherit;cursor:pointer}
          #bili-comment-filter-panel .bcpf-levels button{
            min-width:0;padding:4px 1px;border:1px solid #ffffff22;border-radius:4px;
            background:#34373d;color:#dfe3e9;font-size:10px;line-height:1.25;
          }
          #bili-comment-filter-panel .bcpf-levels button[aria-pressed="true"]{
            background:#00a1d6;border-color:#00a1d6;color:#fff;font-weight:700;
          }
          #bili-comment-filter-panel .bcpf-refresh{
            width:100%;margin-top:9px;padding:7px 9px;border:0;border-radius:5px;
            background:#00a1d6;color:#fff;font-weight:650;font-size:12px;
          }
          #bili-comment-filter-panel .bcpf-refresh:disabled{opacity:.65;cursor:wait}
          #bili-comment-filter-panel .bcpf-status{
            min-height:14px;margin-top:6px;color:#bfc5ce;font-size:10px;line-height:1.35;word-break:break-word;
          }
          #bili-comment-filter-panel .bcpf-word{
            display:flex;align-items:center;justify-content:space-between;gap:5px;
            padding:3px 0;border-bottom:1px solid #ffffff12;
          }
          #bili-comment-filter-panel .bcpf-word span{min-width:0;flex:1;overflow-wrap:anywhere;font-size:11px}
          #bili-comment-filter-panel .bcpf-word select{
            flex:none;max-width:58px;padding:2px 1px;border:1px solid #ffffff20;border-radius:4px;
            background:#303238;color:#e5e7eb;font-family:inherit;font-size:10px;outline:none;
          }
          #bili-comment-filter-panel .bcpf-word button{
            flex:none;padding:0 3px;border:0;background:transparent;color:#aeb4bd;font-size:16px;line-height:1.2;
          }
          #bili-comment-filter-panel .bcpf-words{max-height:170px;overflow:auto;scrollbar-width:thin}
          #bili-comment-filter-panel input{
            width:100%;padding:6px 7px;border:1px solid #ffffff20;border-radius:5px;
            background:#303238;color:#fff;font-family:inherit;font-size:12px;line-height:1.4;user-select:text;outline:none;
          }
          #bili-comment-filter-panel input:focus{border-color:#00a1d6}
          #bili-comment-filter-panel .bcpf-min-row{display:flex;align-items:center;gap:6px;margin:5px 0 2px;color:#c8cbd2;font-size:10px}
          #bili-comment-filter-panel .bcpf-min-row input{width:54px;padding:4px;text-align:center}
          #bili-comment-filter-panel .bcpf-modebar{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;margin:5px 0 6px}
          #bili-comment-filter-panel .bcpf-modebar button{
            padding:5px 2px;border:1px solid #ffffff20;border-radius:4px;background:#34373d;color:#dfe3e9;font-size:10px
          }
          #bili-comment-filter-panel .bcpf-modebar button[aria-pressed="true"]{background:#00a1d6;border-color:#00a1d6;color:#fff;font-weight:700}
          #bili-comment-filter-panel .bcpf-add{
            width:100%;margin-top:6px;padding:6px;border:0;border-radius:5px;
            background:#383c43;color:#fff;font-size:11px;
          }
          #bili-comment-filter-panel:hover,
          #bili-comment-filter-panel:focus-within{
            width:calc(24px + min(264px,calc(100vw - 24px)));
          }
          #bili-comment-filter-panel:hover .bcpf-tab,
          #bili-comment-filter-panel:focus-within .bcpf-tab{opacity:1}
          #bili-comment-filter-panel:hover .bcpf-content,
          #bili-comment-filter-panel:focus-within .bcpf-content{
            transform:translateX(0);opacity:1;visibility:visible;pointer-events:auto;
            transition:transform .28s cubic-bezier(.2,.75,.25,1),opacity .18s ease,visibility 0s;
          }
          #bcpf-selection{
            position:fixed;z-index:2147483647;display:flex;flex-direction:column;gap:6px;
            background:#202226;color:#fff;border:1px solid #ffffff20;border-radius:7px;padding:7px;
            box-shadow:0 3px 14px #0005;max-width:92vw;font:12px/1.4 sans-serif;
          }
          #bcpf-selection[hidden]{display:none!important}
          #bcpf-selection .bcpf-selection-title{max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#e7e9ed;font-weight:600}
          #bcpf-selection .bcpf-selection-modes{display:flex;gap:4px}
          #bcpf-selection button{flex:1;padding:5px 9px;border:0;border-radius:4px;background:#00a1d6;color:#fff;font:11px/1.3 sans-serif;cursor:pointer}
        `;
        document.head.appendChild(style);

        panel = document.createElement('section');
        panel.id = 'bili-comment-filter-panel';
        panel.innerHTML = `
          <button class="bcpf-tab" type="button" aria-label="评论过滤器">评论过滤器</button>
          <div class="bcpf-content">
            <div class="bcpf-body">
              <div class="bcpf-label">等级屏蔽</div>
              <div class="bcpf-levels" id="bcpf-levels"></div>
              <button class="bcpf-refresh" id="bcpf-refresh" type="button">↻ 立即刷新评论区</button>
              <div class="bcpf-status" id="bcpf-status">等待评论加载…</div>
              <div class="bcpf-status" id="bcpf-reply-status">楼中楼：点击展开后过滤｜每页 10 条有效回复｜单任务加载</div>
              <div class="bcpf-label" style="margin-top:10px">汉字数量过滤</div>
              <div class="bcpf-min-row">
                <span>少于</span><input id="bcpf-min-chars" type="number" min="0" max="500" step="1" aria-label="最少汉字数量">
                <span>个汉字（0 关闭）</span>
              </div>
              <div class="bcpf-label" style="margin-top:12px">关键词 <span id="bcpf-count"></span></div>
              <div class="bcpf-modebar" id="bcpf-add-modes">
                <button type="button" data-mode="prefix" aria-pressed="false">开头</button>
                <button type="button" data-mode="contains" aria-pressed="true">包含</button>
                <button type="button" data-mode="suffix" aria-pressed="false">结尾</button>
              </div>
              <input id="bcpf-search" placeholder="搜索关键词" aria-label="搜索关键词">
              <div class="bcpf-words" id="bcpf-words"></div>
              <input id="bcpf-new" placeholder="添加关键词" aria-label="添加关键词" style="margin-top:7px">
              <button class="bcpf-add" type="button">添加</button>
            </div>
          </div>`;
        document.body.appendChild(panel);

        statusNode = panel.querySelector('#bcpf-status');
        replyStatusNode = panel.querySelector('#bcpf-reply-status');
        updateReplyQueueStatus();
        refreshButton = panel.querySelector('#bcpf-refresh');
        renderLevelButtons(panel.querySelector('#bcpf-levels'));
        wordList = panel.querySelector('#bcpf-words');
        wordCount = panel.querySelector('#bcpf-count');
        wordSearch = panel.querySelector('#bcpf-search');
        wordSearch.addEventListener('input', renderWords);
        const newWord = panel.querySelector('#bcpf-new');
        const minCharsInput = panel.querySelector('#bcpf-min-chars');
        minCharsInput.value = String(minChineseChars);
        minCharsInput.addEventListener('change', () => updateMinChineseChars(minCharsInput.value));
        minCharsInput.addEventListener('keydown', event => {
            if (event.key === 'Enter') { event.preventDefault(); minCharsInput.blur(); }
        });
        const addModeContainer = panel.querySelector('#bcpf-add-modes');
        addModeContainer.addEventListener('click', handleAddModeClick);
        const add = () => {
            if (addWord(newWord.value, addWordMode)) newWord.value = '';
        };
        panel.querySelector('.bcpf-add').addEventListener('click', add);
        newWord.addEventListener('keydown', e => {
            if (e.key === 'Enter') { e.preventDefault(); add(); }
        });
        renderWords();
        installSelection();

        refreshButton.addEventListener('click', () => {
            refreshButton.disabled = true;
            refreshButton.textContent = '正在重新筛选…';
            updateStatus('正在重新检查当前已加载的评论…');
            requestAnimationFrame(() => {
                scanAll('manual');
                refreshButton.disabled = false;
                refreshButton.textContent = '↻ 立即刷新评论区';
            });
        });

        // 鼠标离开时收起；输入框正在编辑时保留面板，避免中断输入。
        panel.addEventListener('pointerleave', () => {
            const active = document.activeElement;
            if (panel.contains(active) && !active.matches('input')) active.blur();
        });
        panel.addEventListener('keydown', event => {
            if (event.key === 'Escape' && panel.contains(document.activeElement)) {
                document.activeElement.blur();
            }
        });
    }

    function init() {
        makePanel();
        discoverPrefilterTree(document);
        scanAll('init');
        schedulePrefilterProcessing();
    }

    // v5.0 在 document-start 阶段先挂接监听，尽量赶在评论首次绘制之前隐藏新节点。
    startPrefilterObserver();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();