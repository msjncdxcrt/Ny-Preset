import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as host from '../src/host.js';
import { boot, dispose, isBooted } from '../src/bootstrap.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeManager({ presets = {}, selected = 'ExternalPreset', refreshTicks = 0 } = {}) {
  const store = new Map(Object.entries(presets));
  const calls = { saves: [], selects: [], finds: 0 };
  let finds = 0;
  const manager = {
    calls,
    store,
    selected,
    getSelectedPresetName() { return this.selected; },
    getPresetNames() { return [...store.keys()]; },
    getPreset(name) { return store.has(name) ? store.get(name) : undefined; },
    async savePreset(name, body) { calls.saves.push(name); store.set(name, JSON.parse(JSON.stringify(body))); return true; },
    findPreset(name) { calls.finds += 1; finds += 1; return store.has(name) && finds > refreshTicks ? name : undefined; },
    async selectPreset(value) { calls.selects.push(value); this.selected = value; },
  };
  return manager;
}

function useContext(manager, extra = {}) {
  const ctx = {
    extensionSettings: {},
    saved: 0,
    saveSettingsDebounced() { ctx.saved += 1; },
    getPresetManager(kind) { return !kind || kind === 'openai' ? manager : null; },
    ...extra,
  };
  host.setHostContext(ctx);
  return ctx;
}

test('库默认值与持久化不碰其他设置', () => {
  host.__resetHost();
  const ctx = useContext(makeManager(), { extensionSettings: { other: { keep: true } } });
  const empty = host.loadLibrary();
  assert.deepEqual(empty.presets, []);
  assert.deepEqual(empty.scripts, []);
  assert.equal(empty.selectedId, null);
  const saved = host.saveLibrary({ presets: [], selectedId: null, scripts: [] });
  assert.ok(saved.updatedAt);
  assert.equal(ctx.extensionSettings.other.keep, true);
  assert.equal(ctx.extensionSettings.nyPreset.updatedAt, saved.updatedAt);
  assert.equal(ctx.saved, 1);
  assert.equal(host.loadLibrary().updatedAt, saved.updatedAt);
});

test('首次应用：列表刷新滞后也能单选并校验', async () => {
  host.__resetHost();
  const manager = makeManager({ refreshTicks: 2 });
  useContext(manager);
  await host.activate(manager, 'Ny · A', { prompts: [] });
  assert.deepEqual(manager.calls.saves, ['Ny · A']);
  assert.deepEqual(manager.calls.selects, ['Ny · A']);
  assert.equal(manager.getSelectedPresetName(), 'Ny · A');
  assert.equal(host.loadLibrary().appliedPresetName, 'Ny · A');
  assert.ok(host.loadLibrary().applied['Ny · A']);
});

test('同名外部预设拒绝覆盖', async () => {
  host.__resetHost();
  const manager = makeManager({ presets: { 'Ny · A': { name: 'Ny · A', prompts: [], extensions: {} } } });
  useContext(manager);
  await assert.rejects(() => host.activate(manager, 'Ny · A', { prompts: [] }), /同名预设/);
  assert.deepEqual(manager.calls.saves, []);
  assert.deepEqual(manager.calls.selects, []);
});

test('本插件旧副本带 owner 标记可重复应用', async () => {
  host.__resetHost();
  const manager = makeManager({ presets: { 'Ny · A': { name: 'Ny · A', prompts: [], extensions: { [host.OWNER_TAG]: { owner: 'Ny-Preset', name: 'Ny · A' } } } } });
  useContext(manager);
  await host.activate(manager, 'Ny · A', { prompts: [{ identifier: 'x' }] });
  assert.deepEqual(manager.calls.saves, ['Ny · A']);
  assert.equal(manager.store.get('Ny · A').extensions[host.OWNER_TAG].owner, 'Ny-Preset');
  assert.equal(manager.getSelectedPresetName(), 'Ny · A');
});

test('已选中时不重复 select', async () => {
  host.__resetHost();
  const manager = makeManager({ presets: { 'Ny · A': { prompts: [], extensions: { [host.OWNER_TAG]: { owner: 'Ny-Preset' } } } }, selected: 'Ny · A' });
  useContext(manager);
  await host.activate(manager, 'Ny · A', { prompts: [] });
  assert.deepEqual(manager.calls.selects, []);
});

test('TT 形态：getPresetManager 只认 textgenerationwebui', () => {
  host.__resetHost();
  const manager = makeManager();
  const ctx = { extensionSettings: {}, main_api: 'textgenerationwebui', getPresetManager(kind) { return kind === 'textgenerationwebui' ? manager : null; } };
  globalThis.TT = { getContext: () => ctx };
  try {
    assert.equal(host.st(), ctx);
    assert.equal(host.resolveManager(), manager);
    assert.equal(host.resolveManager('openai'), null);
    assert.equal(host.resolveManager('textgenerationwebui'), manager);
  } finally { delete globalThis.TT; }
});

test('无宿主时落内存缓存，恢复宿主后读回', () => {
  host.__resetHost();
  host.saveLibrary({ presets: [], scripts: [], applied: { 'Ny · A': { budget: 400 } } });
  assert.deepEqual(host.loadLibrary().applied, { 'Ny · A': { budget: 400 } });
  const ctx = useContext(makeManager());
  assert.deepEqual(host.loadLibrary().applied, { 'Ny · A': { budget: 400 } });
  assert.equal(ctx.extensionSettings.nyPreset, undefined);
  host.saveLibrary(host.loadLibrary());
  assert.equal(ctx.extensionSettings.nyPreset.applied['Ny · A'].budget, 400);
});

test('撤销应用回到上一个预设', async () => {
  host.__resetHost();
  const manager = makeManager({ presets: { ExternalPreset: { prompts: [] }, 'Ny · A': { prompts: [], extensions: { [host.OWNER_TAG]: { owner: 'Ny-Preset' } } } }, selected: 'ExternalPreset' });
  useContext(manager);
  await host.activate(manager, 'Ny · A', { prompts: [] });
  assert.equal(manager.getSelectedPresetName(), 'Ny · A');
  assert.equal(await host.undoActivate(), true);
  assert.equal(manager.getSelectedPresetName(), 'ExternalPreset');
  assert.equal(await host.undoActivate(), false);
});

test('announce 走 toastr 并回退 console', () => {
  host.__resetHost();
  const seen = [];
  globalThis.toastr = { info: (t) => seen.push(t), success: (t) => seen.push(t), error: (t) => seen.push(t) };
  const log = console.log;
  const lines = [];
  console.log = (...args) => lines.push(args.join(' '));
  try {
    host.announce('success', '已应用');
    delete globalThis.toastr;
    host.announce('info', '无 toastr');
  } finally { console.log = log; delete globalThis.toastr; }
  assert.deepEqual(seen, ['已应用']);
  assert.match(lines.join('\n'), /无 toastr/);
});

test('bootstrap 迟加载只初始化一次并可卸载', async () => {
  host.__resetHost();
  let calls = 0;
  const manager = makeManager();
  dispose();
  boot(() => { calls += 1; });
  assert.equal(isBooted(), false);
  useContext(manager);
  await sleep(400);
  assert.equal(isBooted(), true);
  assert.equal(calls, 1);
  dispose();
  assert.equal(isBooted(), false);
  host.__resetHost();
});

test('resolveManager(kind, ctx) 使用显式上下文，不依赖全局宿主', () => {
  host.__resetHost();
  const manager = makeManager({ selected: 'Ny · TT' });
  const tt = { main_api: 'textgenerationwebui', getPresetManager(kind) { return kind === 'textgenerationwebui' ? manager : null; } };
  assert.equal(host.st(), null);
  assert.equal(host.resolveManager(null, tt), manager);
  assert.equal(host.resolveManager('textgenerationwebui', tt), manager);
  assert.equal(host.resolveManager('openai', tt), null);
  assert.equal(host.resolveManager(null), null);
  const other = makeManager({ selected: 'Other' });
  useContext(other, { getPresetManager(kind) { return !kind || kind === 'openai' ? other : null; } });
  assert.equal(host.resolveManager(), other, '省略 ctx 仍取注入的宿主');
  assert.equal(host.resolveManager(null, tt), manager, '显式 ctx 优先于注入宿主');
  const legacy = { getPresetManager: () => manager };
  assert.equal(host.resolveManager(null, legacy), manager, '无参 getPresetManager 仍可解析');
});

test('selectedName 覆盖 ST/TT 形态并安全返回空串', () => {
  host.__resetHost();
  assert.equal(host.selectedName(), '');
  const manager = makeManager({ selected: 'Ny · A' });
  const tt = { main_api: 'textgenerationwebui', getPresetManager(kind) { return kind === 'textgenerationwebui' ? manager : null; } };
  assert.equal(host.selectedName(tt), 'Ny · A');
  assert.equal(host.selectedName({ getPresetManager: () => manager }), 'Ny · A');
  assert.equal(host.selectedName({}), '');
  const ctx = { extensionSettings: {}, main_api: 'textgenerationwebui', getPresetManager(kind) { return kind === 'textgenerationwebui' ? manager : null; } };
  host.setHostContext(ctx);
  assert.equal(host.selectedName(), 'Ny · A');
  manager.getSelectedPresetName = () => { throw new Error('boo'); };
  assert.equal(host.selectedName(tt), '');
  assert.equal(host.selectedName(), '');
});

test('selectPreset 抛错时恢复旧选择、原样抛错且保留已保存副本', async () => {
  host.__resetHost();
  const manager = makeManager({ presets: { ExternalPreset: { prompts: [] } }, selected: 'ExternalPreset' });
  const failure = new Error('宿主拒绝切换');
  manager.selectPreset = async function (value) {
    manager.calls.selects.push(value);
    this.selected = value;
    if (value === 'Ny · A') throw failure;
  };
  useContext(manager);
  await assert.rejects(() => host.activate(manager, 'Ny · A', { prompts: [] }), (error) => error === failure);
  assert.deepEqual(manager.calls.selects, ['Ny · A', 'ExternalPreset'], '失败后应尝试切回旧预设');
  assert.equal(manager.getSelectedPresetName(), 'ExternalPreset');
  assert.equal(manager.store.has('Ny · A'), true, '已保存预设不删除');
  assert.equal(manager.store.get('Ny · A').extensions[host.OWNER_TAG].owner, 'Ny-Preset');
  assert.equal(host.loadLibrary().appliedPresetName, null);
  assert.equal(host.loadLibrary().applied['Ny · A'], undefined);
  assert.equal(await host.undoActivate(), false, '失败的激活不写入撤销快照');
  assert.deepEqual(manager.calls.saves, ['Ny · A'], '只保存一次');
});

test('selectPreset 未生效时恢复旧选择并抛校验错误', async () => {
  host.__resetHost();
  const manager = makeManager({ presets: { ExternalPreset: { prompts: [] } }, selected: 'ExternalPreset' });
  const original = manager.selectPreset.bind(manager);
  manager.selectPreset = async function (value) {
    if (value === 'Ny · A') { manager.calls.selects.push(value); return; }
    return original(value);
  };
  useContext(manager);
  await assert.rejects(() => host.activate(manager, 'Ny · A', { prompts: [] }), /请在酒馆检查预设选择状态/);
  assert.equal(manager.getSelectedPresetName(), 'ExternalPreset');
  assert.deepEqual(manager.calls.selects, ['Ny · A'], '旧选择仍在时无需重复 select');
  assert.equal(manager.store.has('Ny · A'), true);
  assert.equal(host.loadLibrary().appliedPresetName, null);
  assert.equal(await host.undoActivate(), false);
});

test('恢复旧选择本身失败时吞掉恢复错误并抛原始错误', async () => {
  host.__resetHost();
  const manager = makeManager({ presets: { ExternalPreset: { prompts: [] } }, selected: 'ExternalPreset' });
  const failure = new Error('原始切换错误');
  const restoreFailure = new Error('恢复也失败');
  manager.selectPreset = async function (value) {
    manager.calls.selects.push(value);
    this.selected = value;
    if (value === 'Ny · A') throw failure;
    throw restoreFailure;
  };
  useContext(manager);
  await assert.rejects(() => host.activate(manager, 'Ny · A', { prompts: [] }), (error) => error === failure);
  assert.deepEqual(manager.calls.selects, ['Ny · A', 'ExternalPreset']);
  assert.equal(manager.store.has('Ny · A'), true);
  assert.equal(host.loadLibrary().appliedPresetName, null);
});

