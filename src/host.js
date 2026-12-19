// Ny Preset · 宿主适配层（SillyTavern ST / TT 同形前端）
// 对外契约（integrator 只依赖本文件，勿在别处直接读写 extensionSettings）：
//   st()                        当前酒馆上下文，未就绪返回 null
//   loadLibrary()               读库，缺字段自动补全，永不返回 null
//   saveLibrary(lib)            写库（带 updatedAt），无宿主时落内存缓存
//   announce(kind, text)        提示，toastr 优先
//   activate(manager, name, body)  保存 + 单选 + 校验，首次应用同样立即选中
//   resolveManager(kind?, ctx?) 解析预设管理器（ST 双接口 / TT 单管理器），可显式传入上下文
//   selectedName(ctx?)          当前管理器选中的预设名，找不到返回空串
//   selectPreset(manager, name) 只选一次，已选中则不动
//   captureSelection() / restoreSelection(snap) / undoActivate()  撤销上一次应用
//   onHostReady(fn)             迟加载等待（APP_READY 或轮询）
//   isOwnedPreset(name, body)   同名预设是否本插件产物，用于避免覆写外部预设
export const EXTENSION_KEY = 'nyPreset';
export const OWNER_TAG = 'nyPresetOwner';
export const OWNER_VALUE = 'Ny-Preset';
export const MANAGER_IDS = ['openai', 'textgenerationwebui'];
const HOST_ROOTS = ['SillyTavern', 'TT', 'TavernTalk', 'Tavern', 'tavern'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let hostContext = null;
let memoryLibrary = null;
let lastSelection = null;
const readyHooks = new Set();
let readyWatch = null;

function contextOf(root) {
  if (!root || (typeof root !== 'object' && typeof root !== 'function')) return null;
  let ctx = null;
  try { ctx = typeof root.getContext === 'function' ? root.getContext() : root; } catch { ctx = null; }
  return ctx && typeof ctx === 'object' ? ctx : null;
}

/** 测试/嵌入时注入上下文；传 null 清除。 */
export function setHostContext(ctx) { hostContext = ctx && typeof ctx === 'object' ? ctx : null; return hostContext; }

export function st() {
  if (hostContext) return hostContext;
  for (const key of HOST_ROOTS) {
    const ctx = contextOf(globalThis[key]);
    if (ctx) return ctx;
  }
  return null;
}

function managerFrom(ctx, id) {
  if (!ctx) return null;
  if (typeof ctx.getPresetManager === 'function') {
    try { const manager = ctx.getPresetManager(id); if (manager) return manager; } catch { /* 老版本或 TT 只接受无参调用 */ }
  }
  if (ctx.presetManagerMap && ctx.presetManagerMap[id]) return ctx.presetManagerMap[id];
  return null;
}

/** kind 省略时按当前接口优先，ST 的 openai / textgenerationwebui 都覆盖，TT 回退到单管理器。 */
export function resolveManager(kind, ctx = st()) {
  const context = ctx || st();
  if (!context) return null;
  if (kind) return managerFrom(context, kind);
  const api = String(context.main_api || context.api || '');
  const order = api && MANAGER_IDS.includes(api) ? [api, ...MANAGER_IDS.filter((id) => id !== api)] : [...MANAGER_IDS];
  for (const id of order) { const manager = managerFrom(context, id); if (manager) return manager; }
  if (context.presetManager) return context.presetManager;
  if (typeof context.getPresetManager === 'function') {
    try { return context.getPresetManager() || null; } catch { return null; }
  }
  return null;
}

/** 当前管理器选中的预设名；管理器缺失、接口抛错或名称非字符串时统一返回空串。 */
export function selectedName(ctx = st()) {
  const manager = resolveManager(null, ctx || st());
  if (!manager || typeof manager.getSelectedPresetName !== 'function') return '';
  try {
    const name = manager.getSelectedPresetName();
    return typeof name === 'string' ? name : name === undefined || name === null ? '' : String(name);
  } catch { return ''; }
}

const emptyLibrary = () => ({ version: 3, presets: [], selectedId: null, scripts: [], appliedPresetName: null, applied: {}, updatedAt: null });

export function normalizeLibrary(raw) {
  const lib = raw && typeof raw === 'object' ? { ...raw } : emptyLibrary();
  if (!Array.isArray(lib.presets)) lib.presets = [];
  if (!Array.isArray(lib.scripts)) lib.scripts = [];
  if (!lib.applied || typeof lib.applied !== 'object') lib.applied = {};
  if (lib.selectedId === undefined) lib.selectedId = null;
  if (lib.appliedPresetName === undefined) lib.appliedPresetName = null;
  return lib;
}

export function loadLibrary() {
  const ctx = st();
  const raw = ctx && ctx.extensionSettings ? ctx.extensionSettings[EXTENSION_KEY] : null;
  if (raw && typeof raw === 'object') { memoryLibrary = normalizeLibrary(raw); return memoryLibrary; }
  if (memoryLibrary) return normalizeLibrary(memoryLibrary);
  return emptyLibrary();
}

export function saveLibrary(library) {
  const lib = normalizeLibrary({ ...(library || {}), updatedAt: new Date().toISOString() });
  memoryLibrary = lib;
  const ctx = st();
  if (!ctx) return lib;
  ctx.extensionSettings = ctx.extensionSettings && typeof ctx.extensionSettings === 'object' ? ctx.extensionSettings : {};
  ctx.extensionSettings[EXTENSION_KEY] = lib;
  try {
    if (typeof ctx.saveSettingsDebounced === 'function') ctx.saveSettingsDebounced();
    else if (typeof ctx.saveSettings === 'function') ctx.saveSettings();
  } catch (error) { console.warn('[Ny Preset] 设置保存失败', error); }
  return lib;
}

export function announce(kind, text) {
  const method = kind === 'error' ? 'error' : kind === 'success' ? 'success' : kind === 'warning' ? 'warning' : 'info';
  const toastr = globalThis.toastr;
  if (toastr && typeof toastr[method] === 'function') {
    try { toastr[method](String(text), 'Ny Preset', { escapeHtml: true }); return; } catch { /* 落到 console */ }
  }
  const log = method === 'error' ? console.error : method === 'warning' ? console.warn : console.log;
  log('[Ny Preset] ' + text);
}

export function markOwned(body, name) {
  if (!body || typeof body !== 'object') return body;
  body.extensions = body.extensions && typeof body.extensions === 'object' ? body.extensions : {};
  body.extensions[OWNER_TAG] = { owner: OWNER_VALUE, name: String(name) };
  return body;
}

export function isOwnedPreset(name, body) {
  const marker = body && body.extensions ? body.extensions[OWNER_TAG] : null;
  if (marker && typeof marker === 'object' && marker.owner === OWNER_VALUE) return true;
  const applied = loadLibrary().applied || {};
  return Object.prototype.hasOwnProperty.call(applied, name);
}

export async function readPreset(manager, name) {
  if (!manager) return null;
  if (typeof manager.getPreset === 'function') { try { return await manager.getPreset(name); } catch { return null; } }
  if (manager.presets && typeof manager.presets.get === 'function') return manager.presets.get(name) || null;
  return null;
}

function usableValue(value) { return value !== undefined && value !== null && value !== -1 && value !== '' && value !== false; }

async function locateValue(manager, name, tries = 8, step = 50) {
  for (let i = 0; i < tries; i += 1) {
    if (typeof manager.findPreset === 'function') {
      const value = await manager.findPreset(name);
      if (usableValue(value)) return value;
    }
    if (typeof manager.getPresetList === 'function') {
      const list = await manager.getPresetList({ noCache: true });
      const index = Array.isArray(list) ? list.findIndex((item) => (typeof item === 'string' ? item : item && item.name) === name) : -1;
      if (index >= 0) return index;
    }
    if (typeof manager.findPreset !== 'function' && typeof manager.getPresetNames === 'function') {
      const names = await manager.getPresetNames();
      const index = Array.isArray(names) ? names.indexOf(name) : -1;
      if (index >= 0) return index;
    }
    await sleep(step);
  }
  return undefined;
}

async function currentName(manager) {
  if (!manager || typeof manager.getSelectedPresetName !== 'function') return null;
  try { return await manager.getSelectedPresetName(); } catch { return null; }
}

export async function selectPreset(manager, name) {
  if (!manager) throw Error('未找到预设管理器');
  if ((await currentName(manager)) === name) return name;
  const value = await locateValue(manager, name);
  if (value === undefined) throw Error('酒馆预设列表中没有「' + name + '」');
  if (typeof manager.selectPreset !== 'function') throw Error('当前酒馆版本不支持选择预设');
  await manager.selectPreset(value);
  let selected = await currentName(manager);
  for (let i = 0; i < 10 && selected !== name; i += 1) { await sleep(30); selected = await currentName(manager); }
  if (selected !== name) throw Error('请在酒馆检查预设选择状态');
  return name;
}

/** 保存并选中；首次应用时 findPreset 可能尚未刷新，这里会等待列表更新。 */
export async function activate(manager, name, body) {
  const mgr = manager && typeof manager.savePreset === 'function' ? manager : resolveManager();
  if (!mgr) throw Error('请切换到聊天补全接口');
  const previous = await currentName(mgr);
  const priorSelection = lastSelection;
  if (previous && previous !== name) lastSelection = { manager: mgr, name: previous };
  const existing = await readPreset(mgr, name);
  if (existing && !isOwnedPreset(name, existing)) throw Error('酒馆已有同名预设「' + name + '」，为避免覆盖外部预设请先改名或删除');
  const saved = await mgr.savePreset(name, markOwned(body && typeof body === 'object' ? body : {}, name));
  if (saved === false) throw Error('保存失败');
  try {
    await selectPreset(mgr, name);
  } catch (error) {
    // 保存已成功但切换失败：尽量把选择恢复回原预设，不删除刚保存的副本，原样抛出切换错误。
    if (previous && previous !== name) {
      try { await selectPreset(mgr, previous); } catch { /* 恢复失败不覆盖原始错误 */ }
    }
    lastSelection = priorSelection;
    throw error;
  }
  const lib = loadLibrary();
  if (!lib.applied[name]) lib.applied[name] = {};
  lib.appliedPresetName = name;
  saveLibrary(lib);
  return name;
}

export async function captureSelection(manager) {
  const mgr = manager || resolveManager();
  return { manager: mgr, name: await currentName(mgr) };
}

export async function restoreSelection(snapshot) {
  if (!snapshot || !snapshot.manager || !snapshot.name) return false;
  await selectPreset(snapshot.manager, snapshot.name);
  return true;
}

export async function undoActivate() {
  const previous = lastSelection;
  lastSelection = null;
  if (!previous) return false;
  return restoreSelection(previous);
}

function flushReady() {
  if (readyHooks.size === 0) return false;
  const ctx = st();
  if (!ctx || !resolveManager()) return false;
  const hooks = [...readyHooks];
  readyHooks.clear();
  stopReadyWatch();
  for (const hook of hooks) {
    try { hook(ctx); } catch (error) { console.error('[Ny Preset] 初始化回调失败', error); }
  }
  return true;
}

function stopReadyWatch() {
  if (!readyWatch) return;
  if (readyWatch.timer) clearInterval(readyWatch.timer);
  if (readyWatch.off) readyWatch.off();
  readyWatch = null;
}

function startReadyWatch(interval, timeout) {
  if (readyWatch) return;
  const startedAt = Date.now();
  const watch = { timer: null, off: null };
  readyWatch = watch;
  watch.timer = setInterval(() => {
    if (Date.now() - startedAt > timeout) { stopReadyWatch(); return; }
    flushReady();
  }, interval);
  const ctx = st();
  const bus = ctx && ctx.eventSource;
  const type = (ctx && ctx.eventTypes && ctx.eventTypes.APP_READY) || 'APP_READY';
  if (bus && typeof bus.on === 'function') {
    const handler = () => flushReady();
    bus.on(type, handler);
    watch.off = () => { if (typeof bus.removeListener === 'function') bus.removeListener(type, handler); else if (typeof bus.off === 'function') bus.off(type, handler); };
  }
}

export function onHostReady(callback, options = {}) {
  if (typeof callback !== 'function') return () => {};
  const interval = options.interval || 300;
  const timeout = options.timeout || 20000;
  const ctx = st();
  if (ctx && resolveManager()) {
    try { callback(ctx); } catch (error) { console.error('[Ny Preset] 初始化回调失败', error); }
    return () => {};
  }
  readyHooks.add(callback);
  startReadyWatch(interval, timeout);
  return () => { readyHooks.delete(callback); };
}

export async function hostReady(options = {}) {
  const interval = options.interval || 100;
  const timeout = options.timeout || 20000;
  const startedAt = Date.now();
  while (Date.now() - startedAt <= timeout) {
    const ctx = st();
    if (ctx && resolveManager()) return ctx;
    await sleep(interval);
  }
  return null;
}

/** 仅供测试：清空模块内缓存。 */
export function __resetHost() {
  hostContext = null;
  memoryLibrary = null;
  lastSelection = null;
  readyHooks.clear();
  stopReadyWatch();
}
