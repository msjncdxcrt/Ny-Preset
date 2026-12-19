// Ny Preset · AP 式面板
// 由 index.js 调用 mount(hostEl) 注入；内部不直接依赖 SillyTavern。
import { optionGroups, applyChoicePreset, bounds, changeRange, parsePreset, detectModel, makeHelperScript, attachHelperScripts, applyLength, samplingOf } from "./model.js";
import { tasks, compilePreset, compileRules, defaults } from "./options.js";
import { slots, convert, extract } from "./context.js";
import { archive, weave } from "./memory.js";
import { activate, announce, loadLibrary, resolveManager, saveLibrary, st, undoActivate } from "./host.js";
import { compileTasks, applyTasks } from "./runtime.js";

const bundled = ["Ny-Gemini-1.4.5_SogonSigon_1.json", "Ny-Claude-1.6.8_SogonSigon.json"];
const labels = { none: "不设置", approx: "约等于", atLeast: "不小于", atMost: "不大于" };
const esc = (v) => String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] || c));
const $ = (sel, root = document) => (root || document).querySelector(sel);
const TASK_ROLES = ["sigon", "sogon", "archive"];

/** 面板任务视图：原件 tasks() 逐项经 compileTasks(overrides) 对应到角色/kind 与勾选态；不改任何输入。 */
export function taskRows(item) {
  const list = tasks(item?.preset);
  const compiled = compileTasks(item?.preset, item?.tasks && typeof item.tasks === "object" ? item.tasks : {});
  const index = new Map();
  for (const role of TASK_ROLES) {
    const entry = compiled?.[role]; if (!entry) continue;
    if (entry.id) index.set(String(entry.id), { role, kind: "main", entry });
    if (entry.buttonId) index.set(String(entry.buttonId), { role, kind: "button", entry });
  }
  return list.map((task, i) => {
    const hit = index.get(String(task.id ?? ""));
    if (!hit) return { index: i, id: String(task.id ?? ""), name: task.name, managed: false, checked: task.disabled !== true };
    return { index: i, id: String(task.id ?? ""), name: task.name, managed: true, role: hit.role, kind: hit.kind, interval: hit.entry.interval, checked: hit.kind === "main" ? hit.entry.enabled === true : hit.entry.buttonEnabled === true };
  });
}
/** 勾选任务只写 item.tasks 覆盖，原件 prompt_order 的 scheduledTasks 一字不动。 */
export function setTaskOverride(item, role, kind, checked) {
  if (!item || typeof item !== "object" || !TASK_ROLES.includes(role) || (kind !== "main" && kind !== "button")) throw Error("该任务未接入本插件运行时");
  item.tasks ??= {};
  const slot = (item.tasks[role] ??= {});
  slot[kind === "main" ? "enabled" : "buttonEnabled"] = !!checked;
  return item;
}
/** 应用成功后合并 applied 记录：保留 commit 写入的 at，仅用当前 profile 更新预算/模式。 */
export function mergeApplied(lib, name, profile, now = new Date().toISOString()) {
  const cur = (lib.applied ??= {})[name];
  lib.applied[name] = { ...(cur || {}), ...profile, at: cur?.at ?? now };
  return lib.applied[name];
}

export function createPanel({ onApply, onImportPreset, onImportScript, getLibrary, persist, announce, compose = null, tasksOf = null, baseUrl = null }) {
  const asset = (path) => baseUrl ? new URL(path, baseUrl) : new URL(path, import.meta.url);
  let state = { library: getLibrary(), current: null, selections: {} };
  let root = null;

  function ensureLibrary() {
    if (!state.library || typeof state.library !== "object") state.library = { presets: [], selectedId: null, scripts: [], appliedPresetName: null };
    if (!Array.isArray(state.library.presets)) state.library.presets = [];
    if (!Array.isArray(state.library.scripts)) state.library.scripts = [];
    return state.library;
  }
  function persistNow() { persist(state.library); }
  function selectedItem() { ensureLibrary(); return state.current || state.library.presets.find(e => e.id === state.library.selectedId) || state.library.presets[0] || null; }
  const presetName = item => "Ny · " + item.name.replace(/.json$/i, "");

  function lengthPicker(id, title, mode, n, disabled = false) {
    const lock = disabled ? "disabled" : "";
    return `<div class="ny-row" style="flex-wrap:wrap"><label>${title} <select id="ny-${id}-mode" ${lock}>${Object.entries(labels).map(([v, s]) => `<option value="${v}" ${v === mode ? "selected" : ""}>${s}</option>`).join("")}</select></label><label><input id="ny-${id}-value" type="number" min="1" step="1" list="ny-sizes" style="width:8em" aria-label="${title}字数" value="${Number(n)}" ${lock} ${mode === "none" ? "disabled" : ""}> 字</label></div>`;
  }

  function renderPresets() {
    const target = $("#ny-presets", root); if (!target) return;
    ensureLibrary();
    target.innerHTML = state.library.presets.length
      ? state.library.presets.map(item => `<button type="button" class="ny-preset-choice ${selectedItem()?.id === item.id ? "is-selected" : ""}" data-id="${esc(item.id)}"><b>${esc(item.name)}</b><small>${esc(item.model)}</small></button>`).join("")
      : '<p class="ny-note">尚未导入预设。</p>';
    target.querySelectorAll("[data-id]").forEach(btn => btn.addEventListener("click", () => {
      state.current = state.library.presets.find(i => i.id === btn.dataset.id) || null;
      state.library.selectedId = state.current?.id || null;
      state.selections = {};
      persistNow(); render();
    }));
  }

  function renderScripts() {
    const target = $("#ny-scripts", root); if (!target) return;
    const item = selectedItem();
    target.innerHTML = state.library.scripts.map((s, i) => `<label class="ny-field"><input type="checkbox" data-script="${i}" ${item?.attachments?.includes(s.id) ? "checked" : ""} ${item ? "" : "disabled"}>${esc(s.name)}</label>`).join("");
  }

  function renderStatus(text = "") { const node = $("#ny-status", root); if (node) node.textContent = text; }

  function renderGroups() {
    const item = selectedItem(); const target = $("#ny-options", root); if (!target) return;
    if (!item) { target.innerHTML = '<p class="ny-note">先导入或选择一份 Ny 预设。</p>'; return; }
    state.current = item;
    item.localMode ??= true;
    const b = bounds(item.preset);
    target.innerHTML = optionGroups(item.preset).map(group =>
      `<section class="ny-card"><h3>${esc(group.label)}</h3><div class="ny-grid">${(group.exclusive ? [...group.options, { id: "", name: "关闭", enabled: !group.options.some(o => o.enabled) }] : group.options).map(opt =>
        `<label class="ny-field"><input type="${group.exclusive ? "radio" : "checkbox"}" name="ny-${esc(group.id)}" value="${esc(opt.id)}" ${opt.enabled ? "checked" : ""}><span>${esc(opt.name)}</span></label>`).join("")}</div>${
        group.id === "length" && b ? `${lengthPicker("reply", "回复长度", item.replyMode ?? "none", item.replyValue ?? Math.round((b.min + b.max) / 2))}<div class="ny-row" style="${item.replyMode && item.replyMode !== "none" ? "display:none" : ""}"><label>最少 <input id="ny-min" type="number" min="1" value="${b.min}"></label><label>最多 <input id="ny-max" type="number" min="1" value="${b.max}"></label> 字</div>` : ""}</section>`).join("");

    const context = st();
    const values = extract(context?.chat);
    const overrides = context?.chatMetadata?.nyLocalV3?.[presetName(item)] ?? [];
    target.insertAdjacentHTML("afterbegin", `<details class="ny-card"><summary>独立上下文 · ${item.localMode ? "开启" : "关闭"}</summary>
      <label class="ny-field"><input type="checkbox" id="ny-local" ${item.localMode ? "checked" : ""}>应用时替换小白盒变量，移除副本中的脚本任务</label>
      <p>以下覆盖值仅保存到当前聊天，留空自动读取最近 40 条消息内的 AI 标签。只在相应提示词启用时生效。</p>
      ${slots.map((key, i) => `<label>${key}<textarea class="text_pole" maxlength="1800" data-memory="${i}" placeholder="${esc(values[i] || "暂无标签")}">${esc(overrides[i] ?? "")}</textarea></label>`).join("")}</details>`);
    target.dataset.chat = String(context?.chatId ?? context?.getCurrentChatId?.() ?? "");

    const list = tasks(item.preset);
    const rows = archive(context?.chat);
    const budget = item.budget || 800, mode = item.budgetMode ?? (item.budget === 0 ? "none" : "atMost");
    target.insertAdjacentHTML("afterbegin", `<details class="ny-card" id="ny-archive"><summary>档案馆 · ${rows.length} 条摘录 · ${item.localMode ? (mode === "none" ? "不设置" : labels[mode] + budget + " 字") : "兼容模式"}</summary>
      ${lengthPicker("budget", "上下文召回", mode, budget, !item.localMode)}
      <datalist id="ny-sizes">${[400, 800, 1200, 1800, 2400, 3200, 5000].map(n => `<option value="${n}"></option>`).join("")}</datalist>
      <p>应用后，按最近用户消息召回旧线索并附带近期摘录。预览：</p><pre id="ny-preview"></pre>
      <input id="ny-search" class="text_pole" placeholder="查找楼层或关键词"><div id="ny-results"></div></details>`);
    const search = $("#ny-search", target);
    search.oninput = () => {
      const q = search.value.trim().toLowerCase();
      $("#ny-results", target).textContent = rows.filter(r => (r.floor + " " + r.text.toLowerCase()).includes(q)).map(r => `#${r.floor} ${r.text}`).join("\n") || "暂无匹配";
    };
    search.oninput();
    $("#ny-preview", target).textContent = item.localMode ? weave(context?.chat, budget, mode) || "暂无摘录" : "请开启独立上下文";

    target.insertAdjacentHTML("beforeend", `<section class="ny-card"><h3>去八股 · 显示精简</h3>
      <label class="ny-field"><input type="checkbox" id="ny-clean" ${item.clean ? "checked" : ""}>仅处理 AI 回复显示（需开启预设正则）</label>
      <textarea class="text_pole" rows="4" id="ny-rules" aria-label="替换规则">${esc(item.rules ?? defaults)}</textarea>
      <small>每行 原词=>替换词，右侧留空表示删除。</small></section>`);
    if (list.length) {
      // 独立运行：任务由本插件自带运行时执行；勾选态来自 compileTasks 按 item.tasks 覆盖后的条目。
      const timingLabel = (t) => ({ any_message: "任意消息", after_ai: "回复后", chat_changed: "切换聊天" })[t.triggerTiming] ?? t.triggerTiming;
      const rowsHtml = taskRows(item).map((r) => {
        if (!r.managed) return `<label class="ny-field ny-task-off" title="未匹配到本插件运行时的角色"><input type="checkbox" disabled ${r.checked ? "checked" : ""}>${esc(r.name)} · 未接入本插件运行时</label>`;
        const tag = r.kind === "main" ? `主程序 · 每 ${r.interval} 条` : "按钮";
        return `<label class="ny-field"><input type="checkbox" data-task="${r.index}" data-role="${r.role}" data-kind="${r.kind}" ${r.checked ? "checked" : ""}>${esc(r.name)} · ${esc(tag)} · ${esc(timingLabel(r))}</label>`;
      }).join("");
      target.insertAdjacentHTML("beforeend", `<details class="ny-card" id="ny-tasks"><summary>Ny 任务 · ${list.length} 项｜由本插件运行时执行</summary><p>勾选写入当前预设的草稿覆盖，应用后由本插件运行时执行，不改动预设原件。</p>${rowsHtml}</details>`);
    }
  }

  async function editDraft({ target: t }) {
    const item = selectedItem(); if (!item) return;
    try {
      if (t.dataset.memory != null) {
        const c = st(), id = c?.chatId ?? c?.getCurrentChatId?.();
        if (!id || String(id) !== $("#ny-options", root).dataset.chat || !c.chatMetadata || !c.saveMetadata) throw Error("请打开聊天并重新选择预设");
        const memory = c.chatMetadata.nyLocalV3 ??= {};
        (memory[presetName(item)] ??= [])[Number(t.dataset.memory)] = t.value;
        await c.saveMetadata(); renderStatus("已保存至当前聊天"); return;
      }
      if (t.id === "ny-search") return;
      const field = /^ny-(budget|reply)-(mode|value)$/.exec(t.id);
      if (field) {
        const [, key, kind] = field;
        const n = $("#ny-" + key + "-value", root).valueAsNumber;
        if (!Number.isSafeInteger(n) || n < 1) throw Error("字数必须是正整数");
        item[key + "Mode"] = $("#ny-" + key + "-mode", root).value;
        item[key === "budget" ? key : "replyValue"] = n;
        renderGroups(); if (key === "budget") $("#ny-archive", root).open = true;
      }
      else if (t.id === "ny-local") { item.localMode = t.checked; renderGroups(); $("#ny-local", root).closest("details").open = true; }
      else if (t.dataset.task != null) {
        // 只写草稿覆盖 item.tasks，预设原件（含 scheduledTasks.disabled）保持不动。
        setTaskOverride(item, t.dataset.role, t.dataset.kind, t.checked);
        renderGroups();
        const box = $("#ny-tasks", root); if (box) box.open = true;
      }
      else if (t.id === "ny-clean") item.clean = t.checked;
      else if (t.id === "ny-rules") { compileRules(t.value); item.rules = t.value; }
      else if (t.dataset.script != null) {
        const ids = new Set(item.attachments); const id = state.library.scripts[t.dataset.script].id;
        if (t.checked) ids.add(id); else ids.delete(id); item.attachments = [...ids];
      } else if (t.type === "number") {
        changeRange(item.preset, $("#ny-min", root).valueAsNumber, $("#ny-max", root).valueAsNumber);
      } else {
        const key = t.name.slice(3);
        const ids = [...$("#ny-options", root).querySelectorAll(`[name="ny-${key}"]:checked`)].map(n => n.value).filter(Boolean);
        item.preset = applyChoicePreset(item.preset, { [key]: ids });
        if (key === "length") renderGroups();
      }
      persistNow(); renderStatus("草稿已保存 · 点击应用后生效");
    } catch (e) { renderGroups(); renderStatus(e.message); }
  }

  async function applyCurrent() {
    const item = selectedItem(); if (!item) return announce("error", "请先选择预设");
    const scripts = state.library.scripts.filter(s => item.attachments?.includes(s.id));
    const name = presetName(item);
    // 合成只有一条路径：优先用入口注入的 composePreset，保证面板与 applyToHost 完全一致。
    const body = compose ? compose(item, scripts) : (() => {
      const copy = scripts.length ? attachHelperScripts(item.preset, scripts) : structuredClone(item.preset);
      const built0 = compilePreset(copy, item);
      const built = item.tasks && typeof item.tasks === "object" && Object.keys(item.tasks).length ? applyTasks(built0, item.tasks) : built0;
      if (item.localMode) convert(built);
      return built;
    })();
    const profile = { budget: item.localMode ? (item.budget ?? 800) : 0, mode: item.budgetMode ?? "atMost" };
    await onApply(name, body, profile);
    // commit 已把带 at 的记录写进库；这里重读并合并，保留 at，不用局部 profile 覆盖整条。
    state.library = getLibrary();
    mergeApplied(state.library, name, profile);
    persistNow();
    render(); renderStatus(`已应用：${name}（酒馆当前：${resolveManager()?.getSelectedPresetName?.() ?? "未知"}）`);
  }

  function open() {
    if ($(".ny-preset-modal")) return;
    state.library = getLibrary(); state.current = null; ensureLibrary();
    const modal = document.createElement("div");
    modal.className = "ny-preset-modal";
    modal.innerHTML = `<main id="ny-preset" role="dialog" aria-label="Ny Preset"><div class="ny-head"><div><h2>Ny Preset</h2><div class="ny-note">选择草稿 · Gemini / Claude</div></div><button type="button" data-close>×</button></div><div class="ny-layout"><aside class="ny-sidebar"><h3>预设库</h3><button type="button" id="ny-built">添加内置双预设</button><div id="ny-presets" class="ny-list"></div><label class="ny-action">导入 Ny JSON<input id="ny-preset-file" type="file" accept="application/json,.json" hidden></label><h3>附件 · 按预设勾选</h3><button type="button" id="ny-loom">添加语境织机 1.3</button><label class="ny-action">导入语境织机 / 助手脚本<input id="ny-script-file" type="file" accept="application/json,.json" hidden></label><div id="ny-scripts"></div></aside><section><div id="ny-options"></div><div class="ny-card"><h3>语境织机 · 本地回退</h3><label class="ny-field"><input type="checkbox" id="ny-loom-local" ${state.library.loomEnabled ? "checked" : ""}>启用本插件自带的本地三级摘要（不依赖酒馆助手）</label><p class="ny-note">勾选后按段落生成一级摘要、按块生成二/三级摘要，覆盖不足时保留原文。附件脚本仍写入所选预设的 <code>extensions.tavern_helper.scripts</code>，默认禁用，由 Tavern Helper 自行管理。</p></div></section></div><div class="ny-footer"><span id="ny-status" class="ny-status"></span><button type="button" data-close>关闭</button><button type="button" id="ny-undo">撤销应用</button><button type="button" id="ny-apply">应用到酒馆</button></div></main>`;
    document.body.append(modal);
    root = $("#ny-preset", modal);
    modal.addEventListener("click", e => { if (e.target === modal || e.target.closest("[data-close]")) { modal.remove(); root = null; } });
    $("#ny-preset-file", modal).addEventListener("change", e => e.target.files[0] && onImportPreset(e.target.files[0]).catch(err => announce("error", err.message)));
    $("#ny-script-file", modal).addEventListener("change", e => e.target.files[0] && onImportScript(e.target.files[0]).catch(err => announce("error", err.message)));
    $("#ny-options").onchange = editDraft;
    $("#ny-scripts").onchange = editDraft;
    function bind(selector, action) {
      $(selector).onclick = async e => { const btn = e.currentTarget; btn.disabled = true; try { await action(); } catch (err) { renderStatus(err.message); } finally { btn.disabled = false; } };
    }
    bind("#ny-built", async () => {
      for (const name of bundled) {
        if (!state.library.presets.some(p => p.filename === name)) {
          const res = await fetch(asset("presets/" + name));
          if (!res.ok) throw Error(`资源读取失败 ${res.status}`);
          const preset = parsePreset(await res.text());
          const id = detectModel(preset, name) + ":" + name;
          // 内置预设入库时就把任务周期编译好，面板与运行时都能直接读 tasks。
          state.library.presets.push({ id, name: name.replace(/.json$/i, ""), model: detectModel(preset, name), preset, filename: name, tasks: tasksOf ? tasksOf(preset) : {}, localMode: true });
        }
      }
      state.library.selectedId = state.library.presets[0]?.id || null;
      persistNow(); render();
    });
    bind("#ny-loom", async () => {
      const res = await fetch(asset("scripts/saussure-context-loom-v1.3.0.json"));
      if (!res.ok) throw Error(`资源读取失败 ${res.status}`);
      const payload = JSON.parse(await res.text());
      const { script, gzipShell } = makeHelperScript("saussure-context-loom-v1.3.0.json", payload);
      state.library.scripts = [...(state.library.scripts || []).filter(s => s.id !== script.id && s.content !== script.content), { ...script, gzipShell }];
      persistNow(); renderScripts(); renderStatus(gzipShell ? "已导入 Gzip 自解压语境织机（请勾选附件，默认禁用）" : "已导入助手脚本（默认禁用）");
    });
    bind("#ny-undo", async () => {
      const ok = await undoActivate();
      state.library = getLibrary();
      render();
      renderStatus(ok ? "已撤销，回选到上一个预设" : "没有可撤销的应用记录");
    });
    bind("#ny-apply", applyCurrent);
    $("#ny-loom-local", modal).addEventListener("change", e => {
      state.library.loomEnabled = e.target.checked;
      persistNow();
      renderStatus(e.target.checked ? "已启用本地三级摘要（下一轮生成后生效）" : "已停用本地三级摘要");
    });
    render();
  }

  function render() { renderPresets(); renderGroups(); renderScripts(); const live = resolveManager()?.getSelectedPresetName?.(); renderStatus(`草稿：${selectedItem()?.model ?? "未选择"} · 酒馆：${live || "未知"}`); }

  return { open, render, applyCurrent, get state() { return state; }, set state(v) { state = v; } };
}
