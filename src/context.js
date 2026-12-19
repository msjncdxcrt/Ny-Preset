// Ny Preset · 独立上下文（不依赖小白盒运行时）
import { inject } from "./memory.js";
import { SLOT_KEYS, readRuntime } from "./runtime.js";
import { resolveManager } from "./host.js";

// 槽位顺序唯一来源是 runtime.SLOT_KEYS，避免两份常量漂移。
export const slots = SLOT_KEYS;

// 可选扩展点：织机（三级归纳）与卡片渲染，未提供时保持原行为。
const hooks = { loom: null, cards: null, runtime: null, tasks: null };
export function setHooks(next = {}) {
  for (const key of Object.keys(hooks)) if (key in next) hooks[key] = next[key] ?? null;
  return { ...hooks };
}
export function getHooks() { return { ...hooks }; }

const macroOf = (key) => "{{xbgetvar::NY-" + key.replace(".", "主程序.") + "}}";

/** 把小白盒变量宏替换成 NyLocalV3 占位符，并移除副本里的任务脚本挂载。 */
export function convert(p, options = {}) {
  if (!p || !Array.isArray(p.prompts)) return p;
  for (const q of p.prompts) {
    if (q.role !== "system" || typeof q.content !== "string") continue;
    for (const [i, key] of slots.entries()) {
      q.content = q.content.replaceAll(macroOf(key), `[[NyLocalV3:${i}]]`);
    }
  }
  for (const group of p.prompt_order ?? []) if (group?.xiaobai_ext) delete group.xiaobai_ext.scheduledTasks;
  return p;
}

export function extract(history = []) {
  const tags = new Map();
  for (const m of history.slice(-40)) {
    if (!m || m.is_user || m.is_system || typeof m.mes !== "string") continue;
    const text = m.mes.slice(-32000);
    for (const tag of new Set([...slots, ...slots.map((k) => k.split(".")[1])])) {
      const open = `[${tag}]`, close = `[/${tag}]`;
      const end = text.lastIndexOf(close); if (end < 0) continue;
      const start = text.lastIndexOf(open, end); if (start < 0) continue;
      tags.set(tag, text.slice(start + open.length, end).trim().slice(0, 1800));
    }
  }
  return slots.map((k) => tags.get(k) ?? tags.get(k.split(".")[1]) ?? "");
}

export function fill(chat, history, overrides = []) {
  const values = extract(history);
  for (const m of chat) {
    if (m?.role !== "system" || typeof m.content !== "string") continue;
    m.content = m.content.replace(/\[\[NyLocalV3:([0-6])\]\]/g, (_, i) => overrides[i]?.trim() || values[i]);
  }
  return chat;
}

let registered = false;
let offChat = null;

export function register(get) {
  if (registered) return true;
  const c = get(), types = c?.eventTypes ?? {}, bus = c?.eventSource;
  const event = types.CHAT_COMPLETION_PROMPT_READY;
  if (!event || !bus?.on) return false;
  bus.on(event, (payload) => {
    const ctx = get();
    const name = resolveManager(null, ctx)?.getSelectedPresetName?.();
    if (!name?.startsWith("Ny · ") || !Array.isArray(payload?.chat)) return;
    // 优先级：运行时任务变量 > 旧版 nyLocalV3 存档 > 历史扫描（fill 内部）。
    const legacy = ctx.chatMetadata?.nyLocalV3?.[name] ?? [];
    let overrides = legacy;
    try {
      const tasks = typeof hooks.tasks === "function" ? hooks.tasks() : null;
      const generated = readRuntime(ctx, name, tasks).slots;
      overrides = generated.map((value, i) => value || legacy[i] || "");
    } catch (e) { console.error("[Ny Preset] runtime slots", e); }
    fill(payload.chat, ctx.chat, overrides);
    if (hooks.loom?.apply) { try { hooks.loom.apply(payload.chat, ctx, overrides); } catch (e) { console.error("[Ny Preset] loom", e); } }
    inject(payload.chat, ctx.chat, ctx.extensionSettings?.nyPreset?.applied?.[name]);
  });
  registered = true;
  if (types.CHAT_CHANGED && !offChat) {
    offChat = bus.on(types.CHAT_CHANGED, () => { try { hooks.cards?.cleanup?.(); } catch (e) { console.error("[Ny Preset] cards", e); } });
  }
  return true;
}

export function unregister() {
  registered = false;
  if (typeof offChat === "function") { try { offChat(); } catch {} }
  offChat = null;
}

/** 渲染 AI 楼层里的 Ny 标签为可点击卡片；无 cards 模块时为 no-op。 */
export function renderCards(element, payload = {}) {
  if (!hooks.cards?.render) return false;
  try { hooks.cards.render(element, payload); return true; } catch (e) { console.error("[Ny Preset] cards", e); return false; }
}
