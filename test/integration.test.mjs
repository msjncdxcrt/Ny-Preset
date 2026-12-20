// 集成用例：入口 → 编译 → 宿主动作 → 选中校验 → 槽位填充（不触碰真实酒馆）。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as entry from '../index.js';
import fs from 'node:fs';
import { fill } from '../src/context.js';
import { toQuietConfig } from '../src/lwb.js';
import { undoActivate } from '../src/host.js';
import { __resetHost } from '../src/host.js';
import { createPanel, taskRows, setTaskOverride, mergeApplied } from '../src/panel.js';

const prompt = (identifier, content, enabled = true) => ({ identifier, name: identifier, role: 'system', content, enabled, injection_position: 0, injection_depth: 4 });
const miniPreset = () => ({
  prompts: [
    prompt('main', '你是 Ny。{{xbgetvar::NY-Sigon主程序.summary}}'),
    prompt('style', '文风：冷静'),
    prompt('sleeping', '休眠片段', false),
  ],
  prompt_order: [{ character_id: 100000, order: [{ identifier: 'main', enabled: true }, { identifier: 'style', enabled: true }] }],
  temperature: 0.9,
  extensions: { regex_scripts: [] },
});

function makeHost({ from = 'ExternalPreset', failSelect = false, existing = null } = {}) {
  __resetHost();
  const presets = new Map();
  presets.set('ExternalPreset', { prompts: [], prompt_order: [] });
  if (existing) presets.set(existing.name, existing.body);
  const selected = { name: from };
  const manager = {
    getSelectedPresetName: () => selected.name,
    findPreset: async (name) => (presets.has(name) ? name : undefined),
    getPresetList: async () => [...presets.keys()],
    getPresetNames: async () => [...presets.keys()],
    getPreset: async (name) => presets.get(name) ?? null,
    savePreset: async (name, body) => { presets.set(name, body); return true; },
    selectPreset: async (value) => { if (!failSelect) selected.name = value; },
  };
  const ctx = {
    main_api: 'openai',
    getPresetManager: (id) => (id === 'openai' ? manager : null),
    presetManager: manager,
    extensionSettings: {},
    saveSettingsDebounced() {},
    eventSource: { on: () => () => {} },
    eventTypes: {},
    chat: [],
    chatMetadata: {},
    saveMetadata: async () => true,
  };
  globalThis.SillyTavern = { getContext: () => ctx };
  return { ctx, manager, presets, selected };
}

const item = (over = {}) => ({ ...entry.migrateLibrary({}).library.presets[0], id: 'gemini:测试.json', name: '测试预设', model: 'gemini', preset: miniPreset(), ...over });

test('库迁移幂等且补默认字段', () => {
  const raw = { version: 1, presets: [{ id: 'a', name: 'A', preset: miniPreset() }, { id: 'a', name: 'A2', preset: miniPreset() }] };
  const first = entry.migrateLibrary(raw);
  assert.equal(first.migrated, true);
  assert.equal(first.to, entry.SCHEMA);
  assert.equal(first.library.presets.length, 1, '重复 id 应去重');
  assert.equal(first.library.selectedId, 'a');
  assert.equal(first.library.loomEnabled, false);
  assert.equal(first.library.presets[0].localMode, true);
  const second = entry.migrateLibrary(first.library);
  assert.equal(second.migrated, false);
  assert.deepEqual(second.library, first.library);
});

test('composePreset 写满两个顺序容器并转本地占位符（legacy 路线）', () => {
  const body = entry.composePreset(item(), [], { engine: 'legacy' });
  const groups = body.prompt_order;
  const ids = groups.map((g) => g.order.map((o) => o.identifier));
  assert.equal(ids.length >= 2, true);
  assert.deepEqual(ids[0], ids[1]);
  assert.deepEqual(ids[0], ['main', 'style']);
  assert.match(body.prompts.find((p) => p.identifier === 'main').content, /\[\[NyLocalV3:0\]\]/);
  assert.equal(body.prompts.find((p) => p.identifier === 'sleeping').enabled, false, '休眠项不应被打开');
});

test('首应用即选中 Ny · 文件名，并写 owner 标记与 applied', async () => {
  const host = makeHost();
  const it0 = item();
  host.ctx.extensionSettings.nyPreset = { version: entry.SCHEMA, presets: [it0], selectedId: it0.id, scripts: [] };
  const res = await entry.applyToHost(it0, []);
  assert.equal(res.name, 'Ny · 测试预设');
  assert.equal(host.selected.name, 'Ny · 测试预设', '首次点击就必须选中');
  const saved = host.presets.get(res.name);
  assert.equal(saved.extensions.nyPresetOwner.owner, 'Ny-Preset');
  assert.equal(host.ctx.extensionSettings.nyPreset.applied[res.name].budget, 800);
  assert.equal(host.ctx.extensionSettings.nyPreset.appliedPresetName, res.name);
});

test('同名外部预设拒绝覆盖', async () => {
  const host = makeHost({ existing: { name: 'Ny · 测试预设', body: { prompts: [], prompt_order: [] } } });
  await assert.rejects(() => entry.applyToHost(item(), []), /同名预设/);
  assert.equal(host.selected.name, 'ExternalPreset');
});

test('选中失败抛出可读错误', async () => {
  makeHost({ failSelect: true });
  await assert.rejects(() => entry.applyToHost(item(), []), /请(在酒馆检查预设选择状态|先切换到聊天补全)/);
});

test('撤销应用回选上一个预设', async () => {
  const host = makeHost();
  const it0 = item();
  host.ctx.extensionSettings.nyPreset = { version: entry.SCHEMA, presets: [it0], selectedId: it0.id, scripts: [] };
  await entry.applyToHost(it0, []);
  assert.equal(host.selected.name, 'Ny · 测试预设');
  assert.equal(await undoActivate(), true);
  assert.equal(host.selected.name, 'ExternalPreset');
});

test('context.fill 用 runtime 槽位覆盖历史扫描', () => {
  const chat = [{ role: 'system', content: '摘要=[[NyLocalV3:0]]|建议=[[NyLocalV3:2]]' }];
  fill(chat, [], ['任务生成的摘要', '', '', '', '', '', '']);
  assert.match(chat[0].content, /摘要=任务生成的摘要/);
  assert.match(chat[0].content, /建议=$/, '空槽位与空历史都为空时清空占位符');
});

test('织机关闭时不改动 chat', () => {
  const host = makeHost();
  host.ctx.extensionSettings.nyPreset = { version: entry.SCHEMA, presets: [item()], selectedId: 'gemini:测试.json', scripts: [], loomEnabled: false };
  host.selected.name = 'Ny · 测试预设';
  const chat = [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'ok' }];
  const before = JSON.stringify(chat);
  assert.equal(entry.applyLoom(chat, host.ctx), false);
  assert.equal(JSON.stringify(chat), before);
});

test('内置双预设自动编译任务周期', () => {
  const read = (file) => JSON.parse(fs.readFileSync('presets/' + file, 'utf8'));
  const g = entry.migrateLibrary({ presets: [{ id: 'g', name: 'G', preset: read('Ny-Gemini-1.4.5_SogonSigon_1.json') }] }).library.presets[0];
  assert.deepEqual(
    [g.tasks.sigon.interval, g.tasks.sogon.interval, g.tasks.archive.interval],
    [10, 11, 25],
    'Gemini 原件周期应被编译进库',
  );
  const c = entry.migrateLibrary({ presets: [{ id: 'c', name: 'C', preset: read('Ny-Claude-1.6.8_SogonSigon.json') }] }).library.presets[0];
  assert.deepEqual([c.tasks.sigon.interval, c.tasks.sogon.interval, c.tasks.archive.interval], [20, 20, 25]);
  assert.equal(entry.tasksOf(miniPreset()).archive, undefined, '无任务段的预编译为空');
});

test('真实入口 wire 把 cards 钩子接到 renderCards/cleanup', async () => {
  const host = makeHost();
  globalThis.document = { readyState: 'complete', querySelector: () => null, getElementById: () => null, addEventListener() {} };
  try {
    const claude = JSON.parse(fs.readFileSync('presets/Ny-Claude-1.6.8_SogonSigon.json', 'utf8'));
    host.ctx.extensionSettings.nyPreset = entry.migrateLibrary({ presets: [{ id: 'c', name: 'C', preset: claude }] }).library;
    host.ctx.extensionSettings.nyPreset.engine = 'legacy'; // 旧 wire 自写钩子的回归
    // 模拟酒馆里当前选中该 Ny 预设，并刷新入口模块的库缓存（前面的用例可能已改过它）。
    host.selected.name = 'Ny · C';
    await entry.commit('Ny · C', { prompts: [], prompt_order: [] }, {}, { st: host.ctx });
    const info = await entry.wire();
    assert.equal(info.cards, true);
    const { getHooks } = await import('../src/context.js');
    const cards = await import('../src/cards.js');
    assert.equal(getHooks().cards.render, cards.renderCards, 'render 必须指向真实导出');
    assert.equal(getHooks().cards.cleanup, cards.cleanup);
    assert.equal(entry.renderMessageCards(3), 0, '无对应楼层时安全返回 0');
    // 接线后的任务编译：hooks.tasks 返回带 scaffold / timing / LWB 字段的完整条目。
    const hooksTasks = getHooks().tasks();
    assert.ok(hooksTasks && hooksTasks.sigon && hooksTasks.sogon && hooksTasks.archive, '三个有主程序的角色都要在 hooks.tasks 里');
    assert.ok(hooksTasks.sigon.scaffold.length >= 7 && hooksTasks.sigon.extractRegex && hooksTasks.sigon.historyDepth === 30);
    assert.equal(hooksTasks.sigon.clean.anchors[0], '</think>');
    assert.equal(hooksTasks.sogon.includeWorldInfo, true);
    assert.deepEqual(hooksTasks.archive.gen, {});
  } finally { delete globalThis.document; }
});

test('guardedGenerate：只走静默 generateRaw，任务转 ordered_prompts，织机字符串作为唯一 user 消息，原生 ctx.generate 永不被调用', async () => {
  const host = makeHost();
  const seen = [];
  host.ctx.generate = async () => { throw new Error('不得调用普通聊天生成'); };
  const prev = globalThis.TavernHelper;
  globalThis.TavernHelper = { async generateRaw(config) { seen.push(config); return 'ok'; }, stopGenerationById() { return true; } };
  try {
    const { guarded } = entry.debugAdapters();
    const gen = guarded(host.ctx);
    await gen({ role: 'sigon', messages: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'yo' }], temperature: 0, top_p: 0, top_k: 0, plus: undefined, api: { provider: 'st', model: '点赞了', url: '点赞了吗' } });
    await gen('织机提示词', { level: 1, segmentId: 's1' });
    assert.deepEqual(seen[0].ordered_prompts, [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo' }]);
    assert.equal(seen[0].should_silence, true);
    assert.equal(seen[0].should_stream, false);
    assert.deepEqual(seen[0].custom_api, { temperature: 0 }, 'top_p/top_k 的 0 是非法占位，不转发');
    assert.equal(seen[0].model, undefined, '原件 api.model 元数据不能充作真实模型');
    assert.ok(String(seen[0].generation_id).startsWith('ny-'));
    assert.deepEqual(seen[1].ordered_prompts, [{ role: 'user', content: '织机提示词' }]);
    assert.equal(seen[1].should_silence, true);
    assert.equal(seen[1].level, undefined, '织机元数据不混入宿主生成配置');
    // 无静默接口时必须拒绝，不能退回会写聊天的 ctx.generate。
    delete globalThis.TavernHelper;
    await assert.rejects(() => guarded(host.ctx)({ role: 'sigon', messages: [{ role: 'user', text: 'x' }] }), /静默生成接口/);
  } finally { if (prev === undefined) delete globalThis.TavernHelper; else globalThis.TavernHelper = prev; }
});
test('toQuietConfig：只产出静默原始消息与合法采样，不泄露原件假连接元数据', () => {
  const c = toQuietConfig({ messages: [{ role: 'tool', content: 'ignored-role' }, { role: 'assistant', content: [{ text: 'a' }, { text: 'b' }] }, { role: 'user', text: 'yo' }, null], topP: 0.8, top_p: 0.3, top_k: 0, temperature: 1, max_tokens: 500, presence_penalty: 9, repetitionPenalty: 1.1, api: { provider: 'openai', url: 'https://not-real.invalid', model: 'fake' } }, { generation_id: 'ny-x' });
  assert.deepEqual(c.ordered_prompts, [{ role: 'user', content: 'ignored-role' }, { role: 'assistant', content: 'a\nb' }, { role: 'user', content: 'yo' }]);
  assert.deepEqual(c.custom_api, { temperature: 1, top_p: 0.3, max_tokens: 500 });
  assert.equal(c.should_silence, true);
  assert.equal(c.should_stream, false);
  assert.equal(c.generation_id, 'ny-x');
  assert.equal(c.model, undefined);
  assert.equal(c.api, undefined);
  assert.ok(!JSON.stringify(c).includes('not-real.invalid'));
});

test('guardedGenerate：取消可中止真实静默请求，迟到响应被拒绝', async () => {
  const host = makeHost();
  const seen = [];
  const stops = [];
  let release;
  const prev = globalThis.TavernHelper;
  globalThis.TavernHelper = {
    generateRaw(config) { seen.push(config); return new Promise((resolve) => { release = () => resolve('迟到结果'); }); },
    stopGenerationById(id) { stops.push(id); release?.(); return true; },
  };
  try {
    const gen = entry.debugAdapters().guarded(host.ctx);
    const ac = new AbortController();
    const pending = gen('长文', { signal: ac.signal });
    while (!seen.length) await new Promise((r) => setTimeout(r, 1));
    ac.abort();
    await assert.rejects(pending, (err) => err.name === 'AbortError');
    assert.deepEqual(stops, [seen[0].generation_id]);
  } finally { if (prev === undefined) delete globalThis.TavernHelper; else globalThis.TavernHelper = prev; }
});

test('itemDefaults 保留织机六字段且二次迁移幂等', () => {
  const raw = { version: 3, presets: [{ id: 'loomcfg', name: 'Loom', preset: miniPreset(), levels: 5, keepLastAi: 2, coverageMin: 0.8, trim: false, mergeEvery: 6, l2Every: 3 }] };
  const first = entry.migrateLibrary(raw);
  const it = first.library.presets[0];
  assert.deepEqual([it.levels, it.keepLastAi, it.coverageMin, it.trim, it.mergeEvery, it.l2Every], [5, 2, 0.8, false, 6, 3]);
  const again = entry.migrateLibrary(first.library);
  assert.deepEqual(again.library.presets[0], it, '二次迁移不应丢字段');
  assert.equal(again.migrated, false);
  const blank = entry.migrateLibrary({ version: 3, presets: [{ id: 'b', name: 'B', preset: miniPreset() }] }).library.presets[0];
  assert.deepEqual([blank.levels, blank.keepLastAi, blank.coverageMin, blank.trim, blank.mergeEvery, blank.l2Every], [3, 4, 0.6, true, 4, 2]);
});

test('activeItem 经 resolveManager 取当前预设名，不硬编码 openai 管理器', async () => {
  const host = makeHost();
  // TT 式宿主：没有 getPresetManager，只有单管理器 presetManager。
  delete host.ctx.getPresetManager;
  host.ctx.presetManager = host.manager;
  host.ctx.extensionSettings.nyPreset = entry.migrateLibrary({ presets: [item()], selectedId: 'gemini:测试.json' }).library;
  await entry.commit('Ny · 测试预设', { prompts: [], prompt_order: [] }, {}, { st: host.ctx });
  assert.equal(host.selected.name, 'Ny · 测试预设');
  const active = entry.activeItem();
  assert.ok(active, '仅靠 presetManager 的宿主也应识别当前 Ny 预设');
  assert.equal(active.id, 'gemini:测试.json');
});

test('任务开关写 item.tasks 覆盖、不污染预设原件，编译后 disabled 反映覆盖', () => {
  const gemini = JSON.parse(fs.readFileSync('presets/Ny-Gemini-1.4.5_SogonSigon_1.json', 'utf8'));
  const rawTasks = (p) => p.prompt_order.flatMap(g => g.xiaobai_ext?.scheduledTasks || []);
  const before = JSON.stringify(gemini);
  const it = entry.migrateLibrary({ presets: [{ id: 'g', name: 'Gemini', preset: gemini }] }).library.presets[0];
  const rows = taskRows(it);
  assert.equal(rows.length, rawTasks(gemini).length, '列表来自原件 tasks()');
  assert.equal(rows.filter(r => r.managed).length, 6, 'Gemini 三个主程序 + 三个按钮映射到运行时');
  assert.ok(rows.every(r => r.managed ? (['sigon', 'sogon', 'archive'].includes(r.role) && ['main', 'button'].includes(r.kind)) : r.managed === false));
  assert.deepEqual(rows.filter(r => r.managed && r.kind === 'main').map(r => [r.role, r.interval]), [['sigon', 10], ['sogon', 11], ['archive', 25]]);
  assert.ok(rows.filter(r => r.managed).every(r => r.checked === true), '原件全部启用时勾选态为 true');
  assert.equal(rows.find(r => !r.managed).name, 'Ny-Gemini-小白x', '未匹配角色的任务标为未接入');
  setTaskOverride(it, 'sigon', 'main', false);
  setTaskOverride(it, 'sogon', 'button', false);
  // 迁移时已写入默认周期（enabled:true, interval:10/11/25），覆盖只改开关并保留周期。
  assert.equal(it.tasks.sigon.enabled, false);
  assert.equal(it.tasks.sigon.interval, 10);
  assert.equal(it.tasks.sogon.buttonEnabled, false);
  assert.equal(it.tasks.sigon.buttonEnabled, undefined, '未改的按钮字段不被顺手写入');
  assert.equal(it.tasks.archive.enabled, true);
  assert.equal(JSON.stringify(gemini), before, '原件（含 scheduledTasks.disabled）不应被改写');
  assert.equal(JSON.stringify(it.preset), before, 'item.preset 仍指向未被污染的原件');
  const after = taskRows(it);
  assert.equal(after.find(r => r.role === 'sigon' && r.kind === 'main').checked, false);
  assert.equal(after.find(r => r.role === 'sogon' && r.kind === 'button').checked, false);
  assert.equal(after.find(r => r.role === 'sigon' && r.kind === 'button').checked, true, '同角色按钮不被主程序覆盖牵连');
  assert.equal(after.find(r => r.role === 'archive' && r.kind === 'main').checked, true);
  // 独立模式（localMode:true）的副本会被 convertForLocal 删掉 scheduledTasks；
  // 宿主保留任务段的兼容模式（localMode:false）下直接检查编译副本的 disabled/interval。
  const body = entry.composePreset({ ...it, localMode: false }, [], { engine: 'legacy' });
  const pick = (p, name) => rawTasks(p).find(t => t.name === name);
  assert.equal(pick(body, 'NY-Sigon主程序').disabled, true);
  assert.equal(pick(body, 'NY-Sogon').disabled, true);
  assert.equal(pick(body, 'NY-Sogon主程序').disabled, false);
  assert.equal(pick(body, 'NY-Sigon').disabled, false);
  assert.equal(pick(body, 'NY-Sigon主程序').interval, 10);
  const plain = entry.composePreset({ ...it, tasks: {}, localMode: false }, [], { engine: 'legacy' });
  assert.equal(pick(plain, 'NY-Sigon主程序').disabled, false, '无覆盖时沿用原件');
  // 0.8.0 默认原界面路线：同一带覆盖的 item 编译后不改写任务启用状态与周期，任务原样留在副本中。
  const original = entry.composePreset({ ...it, localMode: false }, [], { engine: 'original' });
  assert.equal(pick(original, 'NY-Sigon主程序').disabled, false, '原界面路线不套用自写 task 覆盖');
  assert.equal(pick(original, 'NY-Sigon主程序').interval, 10);
  assert.equal(pick(original, 'NY-Sigon').disabled, false);
  assert.equal(Array.isArray(original.prompts), true);
  assert.equal(pick(gemini, 'NY-Sigon主程序').disabled, false, '多次编译后原件仍启用');
  assert.throws(() => setTaskOverride(it, 'bogus', 'main', true));
  assert.throws(() => setTaskOverride(it, 'sigon', 'other', true));
  assert.throws(() => setTaskOverride({}, undefined, 'main', true));
});

test('applyCurrent 合并 applied：保留 commit 写入的 at，并用当前 profile 更新', async () => {
  const host = makeHost();
  const at = '2026-01-01T00:00:00.000Z';
  let stored = { version: entry.SCHEMA, presets: [item({ localMode: true, budget: 800, budgetMode: 'atMost' })], selectedId: 'gemini:测试.json', scripts: [], applied: {}, appliedPresetName: null };
  const persisted = [];
  globalThis.document = { querySelector: () => null, getElementById: () => null };
  try {
    const panel = createPanel({
      getLibrary: () => stored,
      persist: (lib) => { stored = lib; persisted.push(lib); },
      announce: () => {},
      compose: () => ({ prompts: [], prompt_order: [] }),
      onApply: async (name, body, profile) => {
        // 模拟入口 commit：写入带 at 的 applied 并持久化，随后 getLibrary 读到的就是这份。
        stored = { ...stored, applied: { ...(stored.applied || {}), [name]: { ...profile, at } }, appliedPresetName: name };
        persisted.push(stored);
      },
    });
    panel.state.library = stored;
    await panel.applyCurrent();
    const rec = stored.applied['Ny · 测试预设'];
    assert.ok(rec, '应用后应有 applied 记录');
    assert.equal(rec.at, at, 'at 必须保留 commit 写入值');
    assert.deepEqual([rec.budget, rec.mode], [800, 'atMost']);
    assert.equal(stored.appliedPresetName, 'Ny · 测试预设');
    assert.equal(panel.state.library, stored, '面板状态刷新为 getLibrary 返回的库');
    assert.ok(persisted.length >= 2, '合并后的记录已持久化');
    // 直接验证合并函数：已有 at 不被 now 覆盖，新条目用 now 补 at。
    const lib = { applied: { 'Ny · X': { budget: 800, mode: 'atMost', at } } };
    mergeApplied(lib, 'Ny · X', { budget: 400, mode: 'atLeast' }, '2099-01-01T00:00:00.000Z');
    assert.deepEqual(lib.applied['Ny · X'], { budget: 400, mode: 'atLeast', at });
    mergeApplied(lib, 'Ny · Y', { budget: 800 }, '2099-01-01T00:00:00.000Z');
    assert.equal(lib.applied['Ny · Y'].at, '2099-01-01T00:00:00.000Z');
    assert.equal(lib.applied['Ny · X'].at, at, '其它条目不受影响');
  } finally { delete globalThis.document; }
});
