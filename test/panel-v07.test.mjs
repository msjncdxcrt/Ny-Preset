import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { diag, summarizeRequest, recallArchive, archiveRecallText, RULE_TEMPLATES, applyCustomParams, recallTerms, duplicatePreset, renamePreset, deletePreset, archiveEntries } from '../src/panel.js';
import { startStaticServer, withEdgePage } from '../qa/browser-harness.mjs';
import { pageHtml } from '../qa/mock-host.mjs';

test('P2 纯函数：请求摘要 / 诊断环 / 档案召回 / 自定义参数 / 预设保护', () => {
  const long = '星'.repeat(100) + 'TAIL';
  const sum = summarizeRequest({ messages: [{ role: 'system', content: '规则' }, { role: 'assistant', name: '旁白', content: long }] }, { preset: 'Ny · QA' });
  assert.equal(sum.totalChars, long.length + 2); assert.equal(sum.messages[1].length, long.length);
  assert.equal(sum.messages[1].preview, '星'.repeat(80)); assert.equal(sum.messages[1].role, 'assistant');
  assert.equal(summarizeRequest({ prompt: 'abc' }).messages[0].preview, 'abc'); assert.equal(summarizeRequest(null), null);
  diag.reset(); for (let i = 0; i < 130; i++) diag.event('e' + i); assert.equal(diag.events.length, 100); assert.equal(diag.events[0].type, 'e30');
  for (let i = 0; i < 125; i++) diag.error('范围', new Error('bad' + i)); assert.equal(diag.errors.length, 100); assert.ok(diag.events.length <= 100); assert.match(diag.errors.at(-1).text, /bad124/);
  diag.reset(); assert.equal(diag.events.length, 0); assert.equal(diag.lastRequest, null);
  const entries = [{ at: 1, text: '星图仪校准日志', tags: ['机械'] }, { at: 3, text: '星港天气晴朗', tags: ['日常'] }, { at: 2, text: '阿澄将星图仪带到星港', tags: ['人物'] }];
  const hit = recallArchive(entries, '星图仪 校准', 1000); assert.equal(hit[0], entries[0].text); assert.equal(hit.length, 2);
  assert.deepEqual(recallArchive(entries, '完全无关银河量子', 1000, 'none'), []);
  assert.deepEqual(recallArchive(entries, '完全无关银河量子', 1000), [entries[1].text, entries[2].text, entries[0].text]);
  assert.equal(Array.from(hit[0]).length <= 100, true); assert.match(archiveRecallText(entries, '校准', 4), /档案 1：星图仪…/);
  assert.ok(recallTerms('星图仪beta42').has('星图') && recallTerms('beta42').has('beta42'));
  assert.equal(RULE_TEMPLATES.length, 4); for (const t of RULE_TEMPLATES) { assert.ok(t.id && t.label && t.text.includes('=>')); }
  const req = applyCustomParams({ messages: ['keep'], extensions: { old: true } }, [{ key: 'seed', value: '42' }, { key: 'flag', value: 'true' }, { key: 'note', value: 'hello' }, { key: 'obj', value: '{"a":1}' }, { key: 'messages', value: 'bad' }, { key: 'extensions', value: 'bad' }, { key: '__proto__', value: 'bad' }, { key: 'polluted', value: 'no' }]);
  assert.equal(req.seed, 42); assert.equal(req.flag, true); assert.deepEqual(req.obj, { a: 1 }); assert.deepEqual(req.messages, ['keep']); assert.deepEqual(req.extensions, { old: true }); assert.equal(({}).polluted, undefined);
  assert.equal(archiveEntries({ archive: { 'Ny · a::c': [{ text: ' x ' }, { text: '' }] } }, 'Ny · a', 'c').length, 1);
  const lib = { presets: [{ id: 'p:one', name: '原件', model: 'p', filename: 'Ny-Gemini-1.4.5_SogonSigon_1.json', origin: 'bundled', preset: {} }], archive: { 'Ny · 原件::c': [{ text: 'a' }] }, archiveSeen: { 'Ny · 原件::c': { 标签: 'a' } } };
  const copy = duplicatePreset(lib, 'p:one', 100); assert.equal(copy.origin, 'custom'); assert.equal(copy.filename, ''); assert.notEqual(copy.id, 'p:one'); assert.notEqual(copy.preset, lib.presets[0].preset);
  assert.equal(renamePreset(lib, copy.id, '新名').name, '新名'); assert.throws(() => renamePreset(lib, copy.id, ' ')); assert.throws(() => renamePreset(lib, 'p:one', '篡改')); assert.throws(() => deletePreset(lib, 'p:one'));
  deletePreset(lib, copy.id); assert.equal(lib.presets.length, 1); assert.equal(lib.archive['Ny · 原件::c'].length, 1);
});

async function pageChecks() {
  const out = { stages: [], report: {} }; let stage = 'boot';
  const panel = await import('/src/panel.js'); const diag = panel.diag;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const mark = (s) => { stage = s; out.stages.push(s); };
  const $ = (q, base = document) => base.querySelector(q); const $$ = (q, base = document) => [...base.querySelectorAll(q)];
  const clickEl = (el) => { if (!el) throw Error('missing element'); if (el.disabled) throw Error('disabled button ' + (el.id || el.dataset.loomAction || el.textContent)); el.click(); };
  const click = (q) => clickEl(typeof q === 'string' ? $(q) : q);
  const until = async (fn, label) => { for (let i = 0; i < 220; i++) { const v = fn(); if (v) return v; await sleep(50); } const rt = await import('/src/runtime.js'); const rtTasks = window.__panelQaApi?.tasksOf(window.__panelQaApi?.activeItem()?.preset); const rtd = rt.readRuntime(window.__qaContext(), window.__qaPanelPname, rtTasks); const same = window.__qaContext().chatMetadata === __qaStore.chatMetadata; throw Error('timeout ' + label + ' direct=' + JSON.stringify({ slots: rtd.slots, keys: Object.keys(rtd.state.vars), scoped: Object.keys(__qaStore.chatMetadata?.nyRuntime?.presets || {}), same }) + ' status=' + $('#ny-status')?.textContent + ' slots=' + JSON.stringify($$('#ny-context [id^="ny-slot-live-"]').map((el) => el.textContent)) + ' tasks=' + JSON.stringify(window.__panelQaApi?.tasksOf(window.__panelQaApi?.activeItem()?.preset)) + ' runtime=' + JSON.stringify(__qaStore.chatMetadata.nyRuntime?.presets?.[window.__qaPanelPname]?.vars) + ' diag=' + JSON.stringify(diag.errors.slice(-4))); };
  const put = (sel, value) => { const el = typeof sel === 'string' ? $(sel) : sel; if (!el) throw Error('missing input ' + sel); if (el.type === 'checkbox') el.checked = !!value; else el.value = String(value); el.dispatchEvent(new Event('change', { bubbles: true })); };
  const tab = async (name) => { click('.ny-tab[data-tab="' + name + '"]'); await until(() => $('.ny-tab[data-tab="' + name + '"].on') && !$('#ny-tabpanel-' + name).hidden, 'tab ' + name); };
  try {
    // 本文件是 0.7 自写运行时/自绘画面的历史回归，显式切到 legacy 路线；0.8.0 默认原界面路线另测。
    __qaStore.extensionSettings.nyPreset = { version: 3, engine: 'legacy' };
    const api = (await import('/index.js')).default; window.__panelQaApi = api; window.__qaPanelPname = 'Ny · 星港自建';
    await until(() => $('#ny-preset-open'), 'menu open button'); click('#ny-preset-open');
    await until(() => $('#ny-preset') && $('#ny-preset').dataset.mount === 'drawer' && $('#left-nav-panel').contains($('#ny-preset')) && $$('.ny-tab').length === 7, 'mounted drawer panel');
    click('#ny-built'); await until(() => api.getLibrary().presets.length === 2, 'two builtin presets');
    mark('builtin populated');
    const lib = () => api.getLibrary(); const active = () => api.activeItem(); const first = lib().presets[0]; const originals = JSON.stringify(lib().presets.slice(0, 2));
    if (!$('#ny-rename').disabled || !$('#ny-delete').disabled || !$('#ny-preset-name').disabled) throw Error('builtin controls must be protected');
    let blobs = []; let downloads = []; const oldCreate = URL.createObjectURL, oldRevoke = URL.revokeObjectURL, oldAnchor = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (b) => { blobs.push(b); return 'blob:qa'; }; URL.revokeObjectURL = () => {}; HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
    try {
      click('#ny-export'); await until(() => blobs.length === 1, 'builtin export'); let text = await blobs.at(-1).text(); let body = JSON.parse(text);
      if (!Array.isArray(body.prompts) || !downloads[0].endsWith('.json')) throw Error('bad export payload'); out.report.exportBuiltin = downloads[0];
      click('#ny-copy'); await until(() => lib().presets.length === 3 && lib().selectedId !== first.id, 'copy custom'); const copyId = lib().selectedId;
      if (lib().presets.find((p) => p.id === copyId).origin !== 'custom') throw Error('copy origin');
      put('#ny-preset-name', '星港自建'); click('#ny-rename'); await until(() => lib().presets.some((p) => p.name === '星港自建'), 'rename custom');
      const item = lib().presets.find((p) => p.id === copyId); if (JSON.stringify(lib().presets.slice(0, 2)) !== originals) throw Error('builtin originals mutated');
      if (item.id !== copyId || item.filename !== '') throw Error('custom identity changed');
      click('#ny-apply'); await until(() => lib().applied?.['Ny · 星港自建'] && __qaManager.getSelectedPresetName() === 'Ny · 星港自建', 'apply named preset');
      blobs = []; downloads = []; click('#ny-export'); await until(() => blobs.length === 1, 'export applied'); body = JSON.parse(await blobs.at(-1).text());
      const appliedBody = structuredClone(__qaManager.getPreset('Ny · 星港自建')); if (appliedBody.extensions?.nyPresetOwner && !body.extensions?.nyPresetOwner) { out.report.ownerTag = 'activation adds extensions.nyPresetOwner; export omits host ownership marker'; delete appliedBody.extensions.nyPresetOwner; } const expS = JSON.stringify(body), appS = JSON.stringify(appliedBody); if (expS !== appS) { let at = 0; while (at < expS.length && expS[at] === appS[at]) at++; throw Error('export differs from applied composed preset @' + at + ' export=' + expS.slice(Math.max(0, at - 100), at + 240) + ' applied=' + appS.slice(Math.max(0, at - 100), at + 240)); }
      if (!JSON.stringify(__qaStore.extensionSettings).includes('星港自建')) throw Error('library not persisted');
      out.report.presets = { exported: blobs.length, applied: true, originalsUntouched: true };
    } finally { URL.createObjectURL = oldCreate; URL.revokeObjectURL = oldRevoke; HTMLAnchorElement.prototype.click = oldAnchor; }
    mark('presets');

    // 运行时槽位 → 档案入库 → 检索 → 删除不复活 → 新产出再入库 → 清空不复活
    const chat = []; for (let i = 1; i <= 12; i++) { chat.push({ is_user: true, mes: '第' + i + '轮用户：请核对星图仪与星港航标' }); chat.push({ is_user: false, name: '阿澄', mes: '第' + i + '轮回复：星图仪校准记录已更新' }); }
    __qaSetChat(chat, 'chat-qa'); const pname = 'Ny · 星港自建';
    const runtimeBag = { 世界观全书: '星港由七座浮岛构成', 同人角色卡集: '角色阿澄会修理星图仪', 标签: '星图仪' };
    __qaStore.chatMetadata.nyRuntime = { v: 2, presets: { [pname]: { roles: {}, floors: {}, vars: { 'NY-Sigon主程序': { summary: '运行时摘要-SIGON', '剧情建议': '继续检查星港灯', 'WritingStyle': '克制叙述', 'Matrix': 'A1' }, 'NY-Sogon主程序': { summary: '运行时摘要-SOGON', '角色补丁': '阿澄在场', '状态贴片': '灯塔待启动', '关系进展': '信任上升' }, 'NY-档案馆主程序': runtimeBag } } } };
    await tab('memory'); await until(() => $$('#ny-memory-pane [id^="ny-slot-live-"]').some((el) => el.textContent.includes('运行时摘要-')), 'live runtime slot');
    const liveSlots = $$('#ny-context [id^="ny-slot-live-"]').map((el, i) => [i, el.textContent]); if (!liveSlots.some((s) => String(s[1]).includes('运行时摘要-'))) throw Error('runtime slot mismatch ' + JSON.stringify(liveSlots));
    const akey = pname + '::chat-qa'; const stored = () => lib().archive?.[akey] || [];
    await until(() => stored().length === 3, 'archive ingested from runtime');
    let rows = $$('#ny-results .ny-archive-row'); if (rows.length < 3 || $$('#ny-results [data-archive-delete]').length !== 3) throw Error('archive result rows missing');
    const search = $('#ny-search'); search.value = '浮岛'; search.dispatchEvent(new Event('input', { bubbles: true })); if ($$('#ny-results .ny-archive-row').length !== 1 || !$('#ny-results').textContent.includes('七座浮岛')) throw Error('archive search'); search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true }));
    const wanted = $$('#ny-results .ny-archive-row').find((r) => r.textContent.includes('角色阿澄会修理星图仪')); clickEl($('[data-archive-delete]', wanted)); await until(() => stored().length === 2, 'delete archive row');
    await tab('presets'); await tab('memory'); if (stored().length !== 2 || $$('#ny-results .ny-archive-row').length < 2) throw Error('deleted archive resurrected'); if (stored().some((e) => e.field === '同人角色卡集')) throw Error('deleted field still present');
    __qaStore.chatMetadata.nyRuntime.presets[pname].vars['NY-档案馆主程序'].标签 = '星图仪，浮岛，新任务产出校准'; await tab('rules'); await tab('memory'); await until(() => stored().some((e) => e.text.includes('新任务产出校准')), 'new runtime output ingested'); if (stored().some((e) => e.field === '同人角色卡集')) throw Error('deleted entry returned after new output');
    click('#ny-archive-clear'); await until(() => stored().length === 0, 'clear archive'); await tab('presets'); await tab('memory'); if (stored().length !== 0) throw Error('cleared archive resurrected');
    __qaStore.chatMetadata.nyRuntime.presets[pname].vars['NY-档案馆主程序'].世界观全书 = '新章节：星港灯塔启动'; await tab('rules'); await tab('memory'); await until(() => stored().length === 1 && stored()[0].text.includes('星港灯塔启动'), 'new output after clear');
    out.report.memory = { liveSlots, archiveAfterClearAndNewOutput: stored().length };
    mark('memory');

    // 去八股模板 / 导入导出
    await tab('rules'); let rules = () => active().rules; const initialRules = rules(); put('#ny-rule-template', 0); click('#ny-rule-append'); await until(() => rules() !== initialRules && rules().includes('总的来说，=>'), 'append template');
    blobs = []; downloads = []; const oldC = URL.createObjectURL, oldR = URL.revokeObjectURL, oldA = HTMLAnchorElement.prototype.click; URL.createObjectURL = (b) => { blobs.push(b); return 'blob:qa'; }; URL.revokeObjectURL = () => {}; HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
    try { click('#ny-rule-export'); await until(() => blobs.length === 1, 'rule export'); if (await blobs[0].text() !== rules() || !downloads[0].endsWith('.txt')) throw Error('rule export mismatch'); } finally { URL.createObjectURL = oldC; URL.revokeObjectURL = oldR; HTMLAnchorElement.prototype.click = oldA; }
    const dropFile = (file) => { const input = $('#ny-rule-file'); const dt = new DataTransfer(); dt.items.add(file); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); };
    dropFile(new File(['自定义冗词=>'], 'mine.txt', { type: 'text/plain' })); await until(() => rules() === '自定义冗词=>', 'import txt rules');
    dropFile(new File(['{"rules":"十分非常=>非常\\n总之呢=>"}'], 'mine.json', { type: 'application/json' })); await until(() => rules().includes('十分非常=>非常'), 'import json rules');
    const validRules = rules(); dropFile(new File(['{not json'], 'bad.json', { type: 'application/json' })); await until(() => $('#ny-status').textContent.includes('解析失败'), 'reject malformed rules'); if (rules() !== validRules) throw Error('invalid import overwrote valid rules');
    put('#ny-rule-template', 1); click('#ny-rule-append'); await until(() => rules().startsWith(validRules) && rules().includes('作为一个AI语言模型，=>'), 'append keeps imported rules');
    click('#ny-rule-reset'); await until(() => rules() !== validRules && !rules().includes('作为一个AI语言模型，=>'), 'reset rules');
    out.report.rules = { importedTxtJson: true, invalidProtected: true, exported: true }; mark('rules');

    // 高级调参：写草稿 → 持久化 → 实际 tuneRequest 与静默生成 raw 配置
    await tab('config'); let t = () => active().tuning;
    put('#ny-tune-sampling-temperature', 0.73); await until(() => t().sampling.temperature === 0.73, 'sampling');
    put('#ny-tune-custom-params', '# QA 自定义\nseed=4207\nfrequency_penalty=0.25\nqa_flag=true\nmessages=hack\ntemperature=0.1'); await until(() => t().customParams.length === 5, 'custom params');
    put('#ny-tune-meta-text', 'QA-META：只输出事实。'); put('#ny-tune-meta-pos', 'system-start'); put('#ny-tune-meta', true); await until(() => t().meta.enabled === true && t().meta.position === 'system-start', 'meta enabled');
    put('#ny-tune-history', true); put('#ny-tune-keep-last', 3); put('#ny-tune-history-max', 100); await until(() => t().history.keepLast === 3 && t().history.maxChars === 100, 'history fields');
    put('#ny-tune-keep-last', 0); await until(() => $('#ny-tuning-error')?.textContent.includes('正整数'), 'invalid keepLast error'); if (t().history.keepLast !== 3 || !diag.errors.some((e) => e.scope === '保存草稿')) throw Error('invalid field was written or not logged');
    put('#ny-tune-cache', true); await until(() => t().cache.enabled === true && !$('#ny-tuning-error'), 'cache flag');
    click('#ny-tune-tw-enable'); await until(() => t().twinTail.padding && t().twinTail.cleaning && t().twinTail.recovery && t().twinTail.dedupe && t().twinTail.paddingText === '。', 'enable twin tail');
    click('#ny-tune-tw-disable'); await until(() => !t().twinTail.padding && !t().twinTail.dedupe, 'disable twin tail'); click('#ny-tune-tw-enable'); await until(() => t().twinTail.dedupe && t().twinTail.recovery, 're-enable twin tail');
    click('#ny-apply'); await until(() => $('#ny-status').textContent.includes('已应用：Ny · 星港自建'), 'reapply tuning'); await sleep(80);
    const persisted = __qaStore.extensionSettings.nyPreset; if (!persisted?.presets?.find((p) => p.name === '星港自建')?.tuning?.twinTail?.dedupe) throw Error('tuning not persisted');
    const msgs = [{ role: 'system', content: 'SYS' }, ...[1, 2, 3, 4].map((i) => ({ role: i % 2 ? 'user' : 'assistant', content: 'history-' + i + '-' + 'x'.repeat(30) })), { role: 'assistant', content: '[Session-ID:abc]\n正文\u200b\n[Session-ID:abc]' }, { role: 'assistant', content: '{"content":"恢复后的正文"}' }];
    const tuned = api.tuneRequest({ messages: structuredClone(msgs), temperature: 0.99 }, active());
    if (tuned.temperature !== 0.73 || tuned.seed !== 4207 || tuned.frequency_penalty !== 0.25 || tuned.qa_flag !== true || !Array.isArray(tuned.messages)) throw Error('tuning not applied to request ' + JSON.stringify({ temperature: tuned.temperature, seed: tuned.seed, flag: tuned.qa_flag }));
    if (tuned.messages.some((m) => JSON.stringify(m).includes('hack'))) throw Error('reserved messages overwritten');
    if (!tuned.extensions?.nyCache?.enabled || !tuned.messages[0].content.includes('QA-META')) throw Error('meta/cache missing ' + JSON.stringify({ ext: tuned.extensions, m0: tuned.messages[0] }));
    const nonSys = tuned.messages.filter((m) => m.role !== 'system'); const cleaned = tuned.messages.find((m) => m.content.includes('正文')); if (nonSys.length >= 6 || !nonSys.at(-1).content.includes('恢复后的正文') || cleaned.content.includes('\u200b') || !tuned.messages[0].content.includes('inert_lexical_entropy_buffer') || tuned.messages.some((m) => m.content.includes('inert_reference_padding'))) throw Error('history/twin tail in request failed ' + JSON.stringify({ nonSys: nonSys.map((m) => m.content), sys: tuned.messages[0] }));
    out.report.tuning = { internal: { sampling: tuned.temperature, seed: tuned.seed, frequency_penalty: tuned.frequency_penalty, meta: true, cache: tuned.extensions.nyCache.enabled, twinTailPadding: true, cleaned: true, recovered: true, nonSystemMessages: nonSys.length } };
    mark('tuning');

    // 织机：真实静默整理 → 快照 → 只读预览 → 撤销/重做/回滚 → 原文还原
    await tab('loom'); put('#ny-loom-local', true); await until(() => lib().loomEnabled === true, 'enable native loom');
    put('#ny-loom-budget', 1); await until(() => $('#ny-loom-settings') && diag.errors.some((e) => e.scope === '织机配置'), 'invalid loom budget'); if (active().budget === 1) throw Error('invalid loom budget persisted');
    put('#ny-loom-budget', 600); put('#ny-loom-injectAt', 'system-start'); await until(() => active().budget === 600 && active().injectAt === 'system-start', 'loom config saved');
    put('#ny-loom-auto', false); await until(() => active().auto === false, 'loom auto off'); put('#ny-loom-auto', true); await until(() => active().auto === true, 'loom auto on');
    let calls = 0; __qa.generateImpl = (args) => 'QA摘要-' + (++calls) + '：星图仪校准与星港航标。'; __qa.lastGenerate = null;
    const organize = async (count) => { click('[data-loom-action="organize"]'); await until(() => diag.events.some((e) => e.type === '织机立即整理') || diag.errors.some((e) => e.scope === '织机organize'), 'organize result'); const e = diag.errors.find((e) => e.scope === '织机organize'); if (e) throw Error('organize: ' + e.text); await until(() => !$('[data-loom-action="organize"]').disabled, 'organize done'); return count; };
    await organize(1); const core = api.loomController(); if (!core) throw Error('loomController unavailable'); const key = 'chat-qa::' + pname; let snap = core.snapshotState(key);
    const raw = __qa.lastGenerate; if (!raw || raw.should_silence !== true || raw.custom_api?.temperature !== 0.73 || raw.custom_api?.frequency_penalty !== 0.25 || raw.custom_api?.temperature === 0.1) throw Error('raw generate tuning mismatch ' + JSON.stringify(raw));
    if (!raw.ordered_prompts?.length || __qa.unsafeGenerate) throw Error('not silent raw transport');
    if (!stored().length) throw Error('archive missing before loom');
    if (!snap || !snap.snapshots?.length || !$('#ny-loom-snapshots .ny-snap-row')) throw Error('no snapshots/cache after organize');
    let preview = $('#ny-loom-preview-text').textContent; if (!preview || preview.includes('尚无')) throw Error('organize preview missing ' + preview);
    await tab('debug'); await until(() => $('#ny-debug-last-request') && $$('.ny-req-msg').length > 0, 'debug last request'); const reqUi = $('.ny-req-msg'); if (!reqUi.querySelector('b')?.textContent || !reqUi.querySelector('span')?.textContent.includes('字') || !reqUi.querySelector('p')?.textContent) throw Error('debug message render'); if (!$('#ny-debug-loom').textContent.includes('累计生成') || !$$('#ny-debug-events .ny-event').length || !$$('#ny-debug-error-list li').length) throw Error('debug sections missing data'); if (!$('#ny-debug-errors').textContent.includes('正整数')) throw Error('diag errors UI missing error'); click('[data-debug-clear="errors"]'); await until(() => diag.errors.length === 0 && $$('#ny-debug-error-list .ny-event').length === 0 && $('#ny-debug-error-list').textContent.includes('暂无错误记录'), 'clear debug errors'); click('[data-debug-clear="events"]'); await until(() => diag.events.length === 0, 'clear debug events');
    out.report.debug = { requestPreview: reqUi.querySelector('p').textContent.slice(0, 24), cleared: true };
    await tab('loom');
    __qa.chat.push({ is_user: true, mes: '第13轮用户：继续检查灯塔。' }, { is_user: false, mes: '第13轮回复：灯塔已启动。' }); await organize(2); snap = core.snapshotState(key); if (snap.snapshots.length < 2) throw Error('second organize did not create distinct snapshot ' + JSON.stringify(snap));
    const previewBefore = core.previewInjection(__qa.chat, key); const chatBeforePreview = JSON.stringify(__qa.chat); const seqBeforePreview = snap.seq;
    click('[data-loom-action="preview"]'); await until(() => $('#ny-loom-result').textContent.includes('只读预览'), 'preview status'); const snapAfterPreview = core.snapshotState(key); if (snapAfterPreview.seq !== seqBeforePreview || JSON.stringify(__qa.chat) !== chatBeforePreview) throw Error('preview mutated cache/chat'); const previewNow = core.previewInjection(__qa.chat, key); if (previewNow.inject && !$('#ny-loom-preview-text').textContent.includes(previewNow.text.slice(0, 12))) throw Error('preview UI out of sync');
    const beforeRestore = core.snapshotState(key); const target = beforeRestore.snapshots.find((s) => s.seq !== beforeRestore.seq) || beforeRestore.snapshots[0]; const btn = $('#ny-loom-snapshots [data-loom-action="restore"]:not([disabled])'); if (!btn) throw Error('no enabled snapshot restore button'); const chosen = Number(btn.dataset.loomSeq); clickEl(btn); await until(() => $('#ny-status').textContent.includes('已回滚到快照 #' + chosen), 'restore snapshot'); const afterRestore = core.snapshotState(key); if (afterRestore.seq !== chosen) throw Error('restore did not move active seq ' + JSON.stringify({ beforeRestore, afterRestore }));
const canUndo = afterRestore.canUndo === true, canRedo = afterRestore.canRedo === true;
    if (canUndo || canRedo) {
      let forward, backward;
      if (canRedo) { click('[data-loom-action="redo"]'); await until(() => $('#ny-status').textContent.includes('已重做到快照'), 'redo'); forward = core.snapshotState(key); click('[data-loom-action="undo"]'); await until(() => $('#ny-status').textContent.includes('已撤销到快照'), 'undo'); backward = core.snapshotState(key); }
      else { click('[data-loom-action="undo"]'); await until(() => $('#ny-status').textContent.includes('已撤销到快照'), 'undo'); forward = core.snapshotState(key); click('[data-loom-action="redo"]'); await until(() => $('#ny-status').textContent.includes('已重做到快照'), 'redo'); backward = core.snapshotState(key); }
      if (forward.seq === afterRestore.seq || backward.seq !== afterRestore.seq) throw Error('snapshot pointer history mismatch ' + JSON.stringify({ restored: afterRestore.seq, forward: forward.seq, backward: backward.seq }));
      out.report.loom = { snapshots: backward.snapshots.length, restored: afterRestore.seq, undoRedo: true, generatedSilently: __qa.generated, rawTemp: raw.custom_api.temperature };
    }
    else throw Error('expected undo or redo available after restore; state=' + JSON.stringify(afterRestore));
    const baseline = JSON.parse(JSON.stringify(__qa.chat)); const cap = core.captureOriginal(__qa.chat, key); __qa.chat.splice(__qa.chat.length - 2, 2); click('[data-loom-action="revert"]'); await until(() => $('#ny-status').textContent.includes('恢复为首次注入前捕获的原文') || diag.errors.some((e) => e.scope === '织机revert'), 'revert raw'); const revErr = diag.errors.find((e) => e.scope === '织机revert'); if (revErr) throw Error(revErr.text); if (JSON.stringify(__qa.chat) !== JSON.stringify(baseline)) throw Error('raw revert mismatch ' + JSON.stringify({ cap, now: __qa.chat.length, baseline: baseline.length }));
    out.report.loom = { ...out.report.loom, rawReverted: true, previewChanged: preview !== $('#ny-loom-preview-text').textContent }; mark('loom');

    // 删除自建副本与档案清理；内置原件保持
    await tab('presets'); click('.ny-preset-choice[data-id="' + lib().selectedId + '"]'); await until(() => $('#ny-preset-name') && !$('#ny-preset-name').disabled, 'select custom for delete');
    const oldConfirm = window.confirm; window.confirm = () => false; click('#ny-delete'); await sleep(100); if (!lib().presets.some((p) => p.name === '星港自建')) throw Error('delete cancel ignored'); window.confirm = () => true; click('#ny-delete'); await until(() => !lib().presets.some((p) => p.name === '星港自建'), 'delete custom'); window.confirm = oldConfirm;
    if (lib().archive?.[akey] || lib().archiveSeen?.[akey]) throw Error('custom archive not cleaned'); const baselinePayloads = JSON.stringify(JSON.parse(originals).map((p) => p.preset)); if (JSON.stringify(lib().presets.slice(0, 2).map((p) => p.preset)) !== baselinePayloads) throw Error('builtin payloads changed after delete'); if (__qaManager.getSelectedPresetName() !== 'Ny · 星港自建') out.report.deleteLeftHostCopy = true;
    out.report.deleted = true; mark('delete');

    // 330px 抽屉：可见正文内容不产生横向溢出
    await tab('loom'); const d = $('#left-nav-panel'); d.style.cssText = 'position:fixed;left:0;top:0;width:330px;height:900px;max-width:330px;overflow:hidden;display:flex;flex-direction:column;background:#111'; const rect = d.getBoundingClientRect(); const root = $('#ny-preset'); const body = $('#ny-body', root); const offenders = []; for (const el of $$('#ny-tabpanel-loom *, #ny-preset .ny-panel-head, #ny-preset .ny-tabs', root)) { const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue; if (r.right > rect.right + 1.5 || r.left < rect.left - 1.5) offenders.push({ tag: el.tagName, id: el.id, cls: String(el.className).slice(0, 45), left: Math.round(r.left), right: Math.round(r.right), text: String(el.textContent || '').slice(0, 24) }); } out.report.narrow = { drawerWidth: Math.round(rect.width), rootWidth: Math.round(root.getBoundingClientRect().width), bodyScroll: body.scrollWidth, bodyClient: body.clientWidth, offenders: offenders.slice(0, 12) }; if (root.getBoundingClientRect().width > rect.width + 1 || body.scrollWidth > body.clientWidth + 2 || offenders.length) throw Error('narrow overflow ' + JSON.stringify(out.report.narrow));
    mark('done'); out.ok = true; return out;
  } catch (e) { out.ok = false; out.stage = stage; out.error = String(e.stack || e); return out; }
}

test('v0.7 面板真实浏览器：预设/记忆/规则/调参持久化/织机/调试/330px', { timeout: 120000 }, async () => {
  const ROOT = path.resolve(import.meta.dirname, '..');
  const { server, baseUrl } = await startStaticServer(ROOT, { '/panel-qa.html': pageHtml({ modules: ['/index.js'], extraScript: "__qaStore.extensionSettings.nyPreset = { version: 3, engine: 'legacy' };" }) });
  try {
    const result = await withEdgePage(baseUrl + '/panel-qa.html', ({ evalJS }) => evalJS('(' + pageChecks.toString() + ')()'));
    console.log('PANEL_QA ' + JSON.stringify(result));
    assert.equal(result.ok, true, 'stage=' + result.stage + ' error=' + result.error);
    assert.ok(result.report.memory.liveSlots.some((s) => String(s[1]).includes('运行时摘要-'))); assert.equal(result.report.memory.archiveAfterClearAndNewOutput, 1); assert.equal(result.report.narrow.offenders.length, 0);
  } finally { server.close(); }
});
