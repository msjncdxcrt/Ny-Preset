// Ny Preset · 原版 LittleWhiteBox 3.4.2 的装载与单一权威选择。
// 发行物在项目 dist/，保留原版脚本相对宿主导入所需目录深度；只重定位资源路径，不改任务/界面实现。
export const UPSTREAM = Object.freeze({ name: 'LittleWhiteBox', version: '3.4.2', commit: 'ef6e89842ca775ddd526cfc74f30b3440e62c20f', upstream: 'https://github.com/RT15548/LittleWhiteBox' });
export const BUNDLED_ENTRY = 'dist/host/plugin.js';
export const BUNDLED_ASSET_BASE = 'vendor/lwb';
const STATE_KEY = Symbol.for('ny-preset.legacy-engine.v1');
const store = () => (globalThis[STATE_KEY] ??= { status: 'idle', mode: null, imported: false, promise: null, error: null, importedAt: null, url: null, readyAt: null });
// 一旦本模块 import 过内置上游，该窗口上的 XBTasks/streaming 全局就属于内置副本；
// 不能因为 reset 或后续检测把它们误判成外部引擎而跳过初始化。上游没有卸载函数，集合不随 reset 清空。
const BUNDLED_WINDOWS = new WeakSet();

/** 只检查宿主可观察事实。外部已启用但尚未完成异步初始化时也判为外部权威，避免抢先加载第二套。 */
export function inspectOriginalEngine(win = globalThis) {
  const w = win || {};
  const enabledFlag = w.isXiaobaixEnabled === true;
  const tasks = typeof w.XBTasks?.find === 'function';
  const streaming = typeof w.xiaobaixStreamingGeneration?.xbgenrawCommand === 'function';
  const initialized = w.__XB_TASKS_INITIALIZED__ === true;
  return { enabledFlag, tasks, streaming, initialized, externalReady: enabledFlag && tasks && streaming && initialized };
}

/** 外部启用或已持有 API → external；外部关闭/缺失 → bundled。 */
export function chooseOriginalEngine(win = globalThis) {
  const facts = inspectOriginalEngine(win);
  if (win && typeof win === 'object' && BUNDLED_WINDOWS.has(win)) return { mode: 'bundled', reason: 'bundled-active', facts };
  if (facts.enabledFlag || facts.tasks || facts.streaming) return { mode: 'external', reason: facts.initialized ? 'external-ready' : 'external-initializing', facts };
  return { mode: 'bundled', reason: 'external-disabled-or-missing', facts };
}

export function originalEngineEntryURL(moduleURL = import.meta.url) {
  const u = new URL('../dist/host/plugin.js', moduleURL);
  // 原版模块含 ../../../../../../script.js 等相对导入；仅允许真实扩展目录下的标准 URL。
  if (!/\/scripts\/extensions\/third-party\/[^/]+\/dist\/host\/plugin\.js$/.test(u.pathname)) throw new Error('内嵌引擎入口不在酒馆扩展目录，已停止加载');
  return u.href;
}

export function getOriginalEngineState() { const s = store(); return { status: s.status, mode: s.mode, imported: s.imported, error: s.error, importedAt: s.importedAt, readyAt: s.readyAt, url: s.url, version: UPSTREAM.version }; }

function externalPresent(win) { const f = inspectOriginalEngine(win); return f.enabledFlag || f.tasks || f.streaming; }
function isLiveHost(win) { return !!(win && (win.jQuery || win.SillyTavern || win.extension_settings)); }
const defaultImporter = (url) => import(url);
const defaultWait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 按需装载。并发调用共用同一个 Promise；外部可用时绝不 import 内置副本。 */
export function activateOriginalEngine(options = {}) {
  const win = options.window ?? globalThis;
  const s = store();
  if (s.status === 'ready' || s.status === 'external') return Promise.resolve(getOriginalEngineState());
  if (s.promise) return s.promise;
  const chosen = chooseOriginalEngine(win);
  if (chosen.mode === 'external') {
    Object.assign(s, { status: 'external', mode: 'external', imported: false, error: null, readyAt: null });
    return Promise.resolve(getOriginalEngineState());
  }
  const importer = options.importer ?? defaultImporter;
  const wait = options.wait ?? defaultWait;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(0, options.timeoutMs) : 12000;
  const pollMs = Number.isFinite(options.pollMs) ? Math.max(1, options.pollMs) : 50;
  // 外部 LWB 可能还在异步初始化：真实宿主里先给它一个短宽限期；一旦发现外部痕迹就立即让位。
  const graceMs = options.externalWaitMs != null ? Math.max(0, Number(options.externalWaitMs) || 0) : (isLiveHost(win) ? 1500 : 0);
  Object.assign(s, { status: 'loading', mode: 'bundled', imported: false, error: null, readyAt: null });
  s.promise = (async () => {
    try {
      let waited = 0;
      while (!externalPresent(win) && waited < graceMs) {
        if (options.externalExpected === false) break;
        await wait(pollMs); waited += pollMs;
        if (options.signal?.aborted) throw new Error('内嵌引擎装载已取消');
      }
      if (externalPresent(win)) {
        Object.assign(s, { status: 'external', mode: 'external', imported: false, error: null, readyAt: new Date().toISOString(), promise: null });
        return getOriginalEngineState();
      }
      const url = options.url ?? originalEngineEntryURL(options.moduleURL ?? import.meta.url);
      s.url = url;
      const mod = await importer(url);
      if (win && typeof win === 'object') BUNDLED_WINDOWS.add(win);
      s.imported = true; s.importedAt = new Date().toISOString();
      // 原版 plugin.js 的 import 只挂门面与未 init 的 streaming 单例；任务注册/调度/设置页绑定在 activate() 内。
      // 酒馆加载扩展时会按 manifest 调 activate；内置装载必须等价调用，否则 __XB_TASKS_INITIALIZED__ 永远为 false。
      if (typeof mod?.activate === 'function' && !inspectOriginalEngine(win).initialized) {
        await mod.activate();
      }
      let elapsed = 0;
      while (!inspectOriginalEngine(win).externalReady && elapsed < timeoutMs) {
        await wait(pollMs); elapsed += pollMs;
        if (options.signal?.aborted) throw new Error('内嵌引擎装载已取消');
      }
      const facts = inspectOriginalEngine(win);
      if (facts.externalReady) {
        Object.assign(s, { status: 'ready', mode: 'bundled', readyAt: new Date().toISOString(), module: mod ?? null });
        options.onReady?.(getOriginalEngineState(), facts);
      } else {
        const missing = ['tasks','streaming','initialized'].filter((k) => !facts[k]);
        Object.assign(s, { status: 'error', mode: 'bundled', error: '内嵌原版引擎未完成初始化（缺少 ' + missing.join(', ') + '）' });
      }
    } catch (error) {
      // 本地化错误，避免把大段上游栈或环境细节直接灌进聊天界面。
      Object.assign(s, { status: 'error', mode: 'bundled', error: String(error?.message || error) });
      options.onError?.(getOriginalEngineState(), error);
    } finally { s.promise = null; }
    return getOriginalEngineState();
  })();
  return s.promise;
}

/** 仅测试隔离用：不尝试卸载已执行的上游模块，不声称清理了上游监听。 */
export function resetOriginalEngineForTests() { globalThis[STATE_KEY] = { status: 'idle', mode: null, imported: false, promise: null, error: null, importedAt: null, url: null, readyAt: null }; }
