// Ny Preset · 入口引导：迟加载宿主、单次初始化、撤销注册。
// 用法（integrator）：
//   import { boot } from './src/bootstrap.js';
//   const dispose = boot(init);            // 宿主未就绪时挂起，APP_READY 或轮询后执行一次
//   dispose();                            // 卸载：移除监听，之后可再次 boot
import { st, resolveManager, onHostReady, announce } from './host.js';
const state = { started: false, ready: false, disposers: [], offReady: null };

export function isBooted() { return state.ready; }

function cleanup() {
  for (const off of state.disposers.splice(0)) { try { off(); } catch { /* 忽略 */ } }
  state.offReady = null;
}

export function boot(init, options = {}) {
  if (state.started) return dispose;
  state.started = true;
  const timeout = options.timeout || 20000;
  const run = (ctx) => {
    if (state.ready || !state.started) return;
    try {
      init(ctx);
      state.ready = true;
    } catch (error) {
      state.started = false;
      if (typeof options.onError === 'function') options.onError(error);
      else { console.error('[Ny Preset] 初始化失败', error); announce('error', 'Ny Preset 初始化失败：' + (error && error.message ? error.message : error)); }
    }
  };
  if (st() && resolveManager()) { run(st()); return dispose; }
  const off = onHostReady(run, { timeout });
  state.disposers.push(off);
  return dispose;
}

export function dispose() {
  state.started = false;
  state.ready = false;
  cleanup();
}
