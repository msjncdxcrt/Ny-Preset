export const st = () => globalThis.SillyTavern?.getContext?.() ?? null;
export function saveLibrary(library) { const context = st(); if (!context) return; context.extensionSettings = context.extensionSettings || {}; context.extensionSettings.nyPreset = { ...library, updatedAt: new Date().toISOString() }; context.saveSettingsDebounced?.(); }
export function loadLibrary() { return st()?.extensionSettings?.nyPreset || { presets: [], selectedId: null, scripts: [], appliedPresetName: null }; }
export function announce(kind, text) { const method = kind === "error" ? "error" : kind === "success" ? "success" : "info"; if (typeof globalThis.toastr?.[method] === "function") globalThis.toastr[method](text, "Ny Preset", {escapeHtml:true}); else console[method === "error" ? "error" : "log"](`[Ny Preset] ${text}`); }
export async function activate(manager,name,body){
  if (!manager?.savePreset) throw Error("请切换到聊天补全接口");
  if (await manager.savePreset(name,body) === false) throw Error("保存失败");
  const current=()=>manager.getSelectedPresetName?.();
  const value=manager.findPreset?.(name);
  if(value!=null && value!==-1 && value!=="" && manager.selectPreset) await manager.selectPreset(value);
  else if(current()!==name) throw Error("未找到保存后的预设");
  if(manager.getSelectedPresetName && current()!==name) throw Error("请在酒馆检查预设选择状态");
}
