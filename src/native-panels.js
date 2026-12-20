// Ny Preset · 原生式任务面板（独立实现，不依赖 LittleWhiteBox / 宿主旧面板样式）
// 打开面板只显示界面，绝不触发 controller.run；运行/停止只能由用户点击触发。
// mountNativePanel({ document, role, controller, getTask, updateConfig, onChanged })
// controller 约定：run(role)、cancel(role)、subscribe(fn)，以及可选的 status(role)/statuses()、getTask(role)、
// updateConfig(role, patch)、saveOutput(role, text, tags)。getTask/updateConfig 也可由 options 显式传入。

export const NATIVE_PANELS = Object.freeze({
  sigon: Object.freeze({ role: "sigon", rootId: "xb_task_panel", title: "NY-Sigon", subtitle: "统计、文风与剧情建议", tabLabel: "SIGON" }),
  sogon: Object.freeze({ role: "sogon", rootId: "xb_task_panel_sogon", title: "SOGON / 真实情感引擎", subtitle: "角色补丁、状态贴片与关系进展", tabLabel: "SOGON" }),
  archive: Object.freeze({ role: "archive", rootId: "xb_task_panel_archive_naiya", title: "NY-档案馆", subtitle: "世界观、角色卡与剧情归档", tabLabel: "档案馆" }),
});

export const TASK_PANEL_TABS = Object.freeze([
  Object.freeze({ id: "overview", label: "总览" }),
  Object.freeze({ id: "output", label: "输出" }),
  Object.freeze({ id: "settings", label: "设置" }),
]);

const ROLE_OUTPUTS = Object.freeze({
  sigon: Object.freeze(["summary", "剧情建议", "WritingStyle", "Matrix"]),
  sogon: Object.freeze(["summary", "角色补丁", "状态贴片", "关系进展"]),
  archive: Object.freeze(["世界观全书", "同人角色卡集", "标签"]),
});
const STATUS_TEXT = Object.freeze({ idle: "待命", running: "运行中", ok: "已完成", error: "失败", cancelled: "已取消" });
const TIMING_TEXT = Object.freeze({ any_message: "任意消息", after_ai: "AI 回复后", chat_changed: "切换聊天时" });
const AUTOMATION_NOTE = Object.freeze({
  sigon: "开启后主程序按周期自动运行；关闭只停止自动调度，面板入口与手动运行仍然保留。",
  sogon: "开启后按周期自动分析；关闭不影响面板入口、输出查看和手动运行。",
  archive: "开启后按周期自动归档；关闭不影响手动归档，也不会删除已有输出。",
});
const STYLE = `
:host{all:initial;font-family:"Segoe UI","Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif;color:#ece8f2;font-size:14px;line-height:1.55}
*,*:before,*:after{box-sizing:border-box}
.nnp-layer{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:20px}
.nnp-scrim{position:absolute;inset:0;background:rgba(9,7,13,.62);backdrop-filter:blur(3px)}
.nnp-dialog{position:relative;display:flex;flex-direction:column;width:min(860px,100%);height:min(780px,92dvh);overflow:hidden;border:1px solid rgba(255,255,255,.12);border-radius:15px;background:#17151d;box-shadow:0 28px 90px rgba(0,0,0,.6);outline:none}
.nnp-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:22px 24px 16px;border-bottom:1px solid rgba(255,255,255,.08);background:#1d1a24}
.nnp-eyebrow{margin:0 0 4px;color:#c4a7e7;font-size:10px;font-weight:700;letter-spacing:.16em;text-transform:uppercase}
.nnp-title{margin:0;color:#f6f2fa;font-size:21px;line-height:1.25;font-weight:700;letter-spacing:.01em}
.nnp-sub{margin:5px 0 0;color:#aaa0b7;font-size:12px}
.nnp-head-actions{display:flex;align-items:center;gap:12px;flex:none}
.nnp-state{display:inline-flex;align-items:center;gap:7px;padding:5px 10px;border:1px solid rgba(255,255,255,.1);border-radius:999px;color:#b8adc5;font-size:11px;font-weight:650;white-space:nowrap}
.nnp-state:before{content:"";width:7px;height:7px;border-radius:50%;background:#8f8799}
.nnp-state[data-status=running]{color:#f5d488}.nnp-state[data-status=running]:before{background:#e6b450;box-shadow:0 0 0 3px rgba(230,180,80,.14)}
.nnp-state[data-status=ok]{color:#9be3b5}.nnp-state[data-status=ok]:before{background:#54c784}
.nnp-state[data-status=error]{color:#f2a4a4}.nnp-state[data-status=error]:before{background:#df6b6b}
.nnp-state[data-status=cancelled]{color:#bdb4c7}.nnp-state[data-status=cancelled]:before{background:#9d94a6}
.nnp-close{border:1px solid transparent;border-radius:8px;background:transparent;color:#bbb1c7;padding:6px 9px;font:inherit;font-size:12px;cursor:pointer}
.nnp-close:hover{background:rgba(255,255,255,.06);color:#fff}
.nnp-tabs{display:flex;gap:4px;padding:0 20px;border-bottom:1px solid rgba(255,255,255,.08);background:#17151d;flex:none}
.nnp-tab{appearance:none;border:0;border-bottom:2px solid transparent;background:transparent;color:#9e94aa;padding:11px 14px 10px;font:inherit;font-size:12px;font-weight:650;cursor:pointer}
.nnp-tab:hover{color:#e5dded}.nnp-tab[aria-selected=true]{color:#f3e9fc;border-bottom-color:#bd8ae6}
.nnp-body{flex:1;min-height:0;overflow:auto;padding:20px 22px 24px;display:flex;flex-direction:column;gap:15px}
.nnp-pane{display:flex;flex-direction:column;gap:15px}[hidden]{display:none!important}
.nnp-card{border:1px solid rgba(255,255,255,.08);border-radius:11px;background:#1d1a24;padding:16px}
.nnp-card h3{margin:0 0 8px;color:#eee8f5;font-size:13px;font-weight:700}
.nnp-muted{color:#a79db4;font-size:12px;line-height:1.7}
.nnp-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.nnp-actions{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.nnp-btn{appearance:none;border:1px solid rgba(255,255,255,.13);border-radius:8px;background:#25212e;color:#ede7f3;padding:8px 13px;font:inherit;font-size:12px;font-weight:650;cursor:pointer}
.nnp-btn:hover:not(:disabled){background:#2e2839}.nnp-btn:disabled{opacity:.4;cursor:not-allowed}
.nnp-btn.primary{border-color:transparent;background:#b87bdf;color:#1a1022}.nnp-btn.primary:hover:not(:disabled){background:#c891ed}
.nnp-btn.danger{border-color:rgba(224,107,107,.4);background:rgba(224,107,107,.1);color:#f0b1b1}
.nnp-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.nnp-stat{border:1px solid rgba(255,255,255,.07);border-radius:9px;background:#19161f;padding:12px}
.nnp-stat .k{color:#91869f;font-size:10px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;margin-bottom:5px}
.nnp-stat .v{color:#f0eaf6;font-size:14px;font-weight:650;overflow-wrap:anywhere}
.nnp-stat .s{color:#93899f;font-size:11px;margin-top:4px}
.nnp-switch{display:flex;align-items:flex-start;gap:10px;cursor:pointer;color:#e9e2f0;font-size:13px;font-weight:600}
.nnp-switch input{width:16px;height:16px;margin:2px 0 0;accent-color:#bc82e2;cursor:pointer;flex:none}
.nnp-note{margin:8px 0 0;color:#a79db4;font-size:12px;line-height:1.65}
.nnp-alert{border:1px solid rgba(224,107,107,.35);border-radius:8px;background:rgba(224,107,107,.08);color:#f2b5b5;padding:10px 12px;font-size:12px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}
.nnp-alert.cancelled{border-color:rgba(255,255,255,.1);background:rgba(255,255,255,.035);color:#b7adc3}
.nnp-notice{border:1px solid rgba(184,123,223,.3);border-radius:8px;background:rgba(184,123,223,.08);color:#dcc5ed;padding:9px 11px;font-size:12px;line-height:1.6;white-space:pre-wrap}
.nnp-notice[data-kind=error]{border-color:rgba(224,107,107,.35);background:rgba(224,107,107,.08);color:#f2b5b5}
.nnp-empty{border:1px dashed rgba(255,255,255,.13);border-radius:9px;padding:18px;color:#9f94ac;font-size:12px;text-align:center}
.nnp-field{display:flex;flex-direction:column;gap:6px;margin-bottom:12px}
.nnp-field:last-child{margin-bottom:0}.nnp-field span{color:#a99db7;font-size:11px;font-weight:650}
.nnp-input,.nnp-select,.nnp-textarea{width:100%;border:1px solid rgba(255,255,255,.13);border-radius:7px;background:#110f16;color:#eee9f3;font:inherit;font-size:12px;padding:8px 9px;outline:none}
.nnp-input:focus,.nnp-select:focus,.nnp-textarea:focus{border-color:#b97ce0;box-shadow:0 0 0 2px rgba(185,124,224,.18)}
.nnp-textarea{min-height:78px;resize:vertical;line-height:1.65;font-family:"Cascadia Code",Consolas,"Microsoft YaHei",monospace}
.nnp-output-fields{display:flex;flex-direction:column;gap:12px}
.nnp-scaffold{display:flex;flex-direction:column;gap:13px}
.nnp-scaffold-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:5px;color:#a99db7;font-size:11px}
.nnp-code{white-space:pre-wrap;overflow-wrap:anywhere;border:1px solid rgba(255,255,255,.08);border-radius:7px;background:#100e15;color:#c9bed6;padding:9px 10px;font:11px/1.65 "Cascadia Code",Consolas,monospace;max-height:170px;overflow:auto}
.nnp-footer{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 22px;border-top:1px solid rgba(255,255,255,.08);color:#81778d;font-size:11px;background:#17151d}
.nnp-footer .dotline{display:inline-flex;align-items:center;gap:6px}
@media(max-width:680px){.nnp-layer{padding:8px}.nnp-dialog{height:95dvh}.nnp-head{padding:16px 15px 13px}.nnp-tabs{padding:0 10px}.nnp-body{padding:14px 14px 18px}.nnp-grid{grid-template-columns:1fr}.nnp-sub{max-width:52vw}.nnp-head-actions{gap:7px}.nnp-footer{padding:9px 14px}}
`;

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const isObj = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const stamp = (ms) => { if (!Number.isFinite(Number(ms)) || !ms) return "—"; try { return new Date(Number(ms)).toLocaleString("zh-CN", { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }); } catch (e) { return new Date(Number(ms)).toISOString(); } };
const statusText = (status) => STATUS_TEXT[status] || STATUS_TEXT.idle;
const outputFieldsFor = (role, task) => {
  const keys = [];
  const add = (key) => { if (typeof key === "string" && key && !keys.includes(key)) keys.push(key); };
  for (const key of ROLE_OUTPUTS[role] || []) add(key);
  if (task && Array.isArray(task.outputs)) task.outputs.forEach(add);
  if (task && Array.isArray(task.outputWhitelist)) task.outputWhitelist.forEach(add);
  return keys;
};
const clone = (value) => { try { return value == null ? value : JSON.parse(JSON.stringify(value)); } catch (e) { return value; } };

const registries = new WeakMap();

function registryFor(doc) {
  let map = registries.get(doc);
  if (!map) { map = new Map(); registries.set(doc, map); }
  return map;
}

function unwrapTask(raw) {
  if (!raw) return null;
  if (isObj(raw.entry)) return raw.entry;
  if (isObj(raw.task) && !raw.interval && !raw.scaffold) return raw.task;
  return raw;
}

function readEmbeddedStatus(task) {
  if (!isObj(task)) return null;
  if (isObj(task.record)) return task.record;
  if (isObj(task.statusRecord)) return task.statusRecord;
  if (isObj(task.status) && typeof task.status.status === "string") return task.status;
  return null;
}

export function mountNativePanel(options = {}) {
  const doc = options.document || (typeof document !== "undefined" ? document : null);
  const role = String(options.role || "");
  const meta = NATIVE_PANELS[role];
  if (!doc || !doc.body) throw new Error("mountNativePanel: document.body 不可用");
  if (!meta) throw new Error("mountNativePanel: 未知角色 " + role);
  const reg = registryFor(doc);
  if (reg.has(role)) return reg.get(role);

  const controller = options.controller || null;
  const providedGetTask = typeof options.getTask === "function" ? options.getTask : null;
  const providedUpdate = typeof options.updateConfig === "function" ? options.updateConfig : null;
  const onChanged = typeof options.onChanged === "function" ? options.onChanged : null;
  const root = doc.createElement("div");
  root.id = meta.rootId;
  root.dataset.role = role;
  root.dataset.open = "false";
  root.style.setProperty("position", "fixed", "important");
  root.style.setProperty("inset", "0", "important");
  root.style.setProperty("z-index", "2147483000", "important");
  root.style.setProperty("display", "block", "important");
  const shadow = root.attachShadow({ mode: "open" });

  const tabButtons = TASK_PANEL_TABS.map((tab) => `<button type="button" class="nnp-tab" role="tab" id="${meta.rootId}-tab-${tab.id}" data-tab="${tab.id}" aria-selected="${tab.id === "overview" ? "true" : "false"}" tabindex="${tab.id === "overview" ? "0" : "-1"}">${esc(tab.label)}</button>`).join("");
  const panes = TASK_PANEL_TABS.map((tab) => `<section class="nnp-pane" data-pane="${tab.id}" role="tabpanel" aria-labelledby="${meta.rootId}-tab-${tab.id}"${tab.id === "overview" ? "" : " hidden"}></section>`).join("");
  shadow.innerHTML = [
    `<style>${STYLE}</style>`,
    `<div class="nnp-layer">`,
    `  <button type="button" class="nnp-scrim" data-action="close" aria-label="关闭 ${esc(meta.title)}"></button>`,
    `  <section class="nnp-dialog" role="dialog" aria-modal="true" aria-labelledby="${meta.rootId}-title" tabindex="-1">`,
    `    <header class="nnp-head"><div><p class="nnp-eyebrow">Ny Native Task · ${esc(meta.tabLabel)}</p><h2 class="nnp-title" id="${meta.rootId}-title">${esc(meta.title)}</h2><p class="nnp-sub">${esc(meta.subtitle)}</p></div><div class="nnp-head-actions"><span class="nnp-state" data-state data-status="idle">待命</span><button type="button" class="nnp-close" data-action="close">关闭</button></div></header>`,
    `    <nav class="nnp-tabs" role="tablist" aria-label="${esc(meta.title)} 页签">${tabButtons}</nav>`,
    `    <main class="nnp-body">${panes}</main>`,
    `    <footer class="nnp-footer"><span class="dotline">Ny 独立任务运行时</span><span data-footer>打开面板不会生成内容</span></footer>`,
    `  </section>`,
    `</div>`,
  ].join("");

  const $ = (sel) => shadow.querySelector(sel);
  const $$ = (sel) => Array.from(shadow.querySelectorAll(sel));
  const pane = (id) => $(`[data-pane="${id}"]`);
  let opened = false;
  let destroyed = false;
  let activeTab = "overview";
  let previousFocus = null;
  let unsubscribe = null;
  let localRecord = null;
  let configOverride = {};
  let notice = null;
  let outputDirty = false;
  let settingsDirty = false;
  let runningAction = false;

  function taskRaw() {
    try {
      if (providedGetTask) return providedGetTask(role);
      if (controller && typeof controller.getTask === "function") return controller.getTask(role);
    } catch (error) {
      setNotice("读取任务配置失败：" + errorText(error), "error");
    }
    return null;
  }
  function task() {
    const raw = unwrapTask(taskRaw());
    return raw && isObj(raw) ? { ...raw, ...configOverride } : (Object.keys(configOverride).length ? { ...configOverride } : null);
  }
  function readStatus() {
    let actual = null;
    try {
      if (controller && typeof controller.status === "function") actual = controller.status(role);
      if ((!actual || !isObj(actual)) && controller && typeof controller.statuses === "function") {
        const list = controller.statuses();
        if (Array.isArray(list)) actual = list.find((item) => item && item.role === role) || null;
      }
      if (!actual) actual = readEmbeddedStatus(taskRaw());
    } catch (error) {
      actual = { role, status: "idle", error: errorText(error), history: [], output: null };
    }
    actual = isObj(actual) ? actual : { role, status: "idle", history: [], output: null };
    if (localRecord && (!actual.status || actual.status === "idle")) return { ...actual, ...localRecord };
    return actual;
  }
  function errorText(error) { return String(error && (error.message || error.error || error) || "未知错误"); }
  function currentStatus(record) { return record && typeof record.status === "string" ? record.status : "idle"; }
  function isRunning(record) { return currentStatus(record) === "running"; }
  function setNotice(text, kind = "info") { notice = text ? { text: String(text), kind } : null; renderNotice(); }
  function renderNotice() { const el = $("[data-notice]"); if (el) { el.hidden = !notice; el.textContent = notice ? notice.text : ""; el.dataset.kind = notice ? notice.kind : "info"; } }
  function setActiveTab(id) {
    if (!TASK_PANEL_TABS.some((tab) => tab.id === id)) return;
    activeTab = id;
    for (const button of $$("[data-tab]")) {
      const on = button.dataset.tab === id;
      button.setAttribute("aria-selected", on ? "true" : "false");
      button.tabIndex = on ? 0 : -1;
    }
    for (const section of $$("[data-pane]")) section.hidden = section.dataset.pane !== id;
    if (id === "overview") renderOverview();
    if (id === "output") { outputDirty = false; renderOutput(); }
    if (id === "settings") { settingsDirty = false; renderSettings(); }
  }
  function updateChrome(record) {
    const status = currentStatus(record);
    const badge = $("[data-state]");
    if (badge) { badge.dataset.status = status; badge.textContent = statusText(status); }
    const footer = $("[data-footer]");
    if (footer) footer.textContent = status === "running" ? "任务运行中，可点击停止" : record.endedAt ? "上次结束：" + stamp(record.endedAt) : "打开面板不会生成内容";
    root.dataset.status = status;
  }
  function renderOverview() {
    const t = task(); const record = readStatus(); const status = currentStatus(record); const running = status === "running";
    const enabled = !!(t && t.enabled !== false);
    const interval = t && Number.isFinite(Number(t.interval)) ? Number(t.interval) : 0;
    const timing = t && (t.timing || t.triggerTiming) ? String(t.timing || t.triggerTiming) : "any_message";
    const floor = Number.isFinite(Number(record.floor)) ? Number(record.floor) : (t && Number.isFinite(Number(t.lastFloor)) ? Number(t.lastFloor) : null);
    const lastAt = Number.isFinite(Number(record.endedAt)) ? Number(record.endedAt) : (t && Number.isFinite(Number(t.lastOutputAt)) ? Number(t.lastOutputAt) : null);
    const output = record.output && typeof record.output.text === "string" ? record.output.text : "";
    const hist = Array.isArray(record.history) ? record.history : [];
    pane("overview").innerHTML = [
      `<div class="nnp-grid">`,
      `  <div class="nnp-stat"><div class="k">状态</div><div class="v">${esc(statusText(status))}</div><div class="s">${running ? "可停止本次任务" : "面板待命"}</div></div>`,
      `  <div class="nnp-stat"><div class="k">当前楼层</div><div class="v">${floor == null ? "—" : esc(floor)}</div><div class="s">来自最近任务记录</div></div>`,
      `  <div class="nnp-stat"><div class="k">上次输出</div><div class="v">${esc(stamp(lastAt))}</div><div class="s">${hist.length ? "保留 " + esc(hist.length) + " 条历史" : "暂无历史"}</div></div>`,
      `</div>`,
      record.error ? `<div class="nnp-alert" role="alert">${esc(record.error)}</div>` : "",
      status === "cancelled" ? `<div class="nnp-alert cancelled">本次任务已取消，旧结果保留。</div>` : "",
      `<div class="nnp-card"><div class="nnp-row"><div><h3>自动运行</h3><p class="nnp-muted">当前${enabled ? "已开启" : "已关闭"}；周期 ${interval > 0 ? "每 " + esc(interval) + " 层" : "仅手动"} · 触发：${esc(TIMING_TEXT[timing] || timing)}</p></div><label class="nnp-switch"><input type="checkbox" data-field="auto"${enabled ? " checked" : ""}${!t ? " disabled" : ""}><span>开启自动</span></label></div><p class="nnp-note">${esc(AUTOMATION_NOTE[role])}</p></div>`,
      `<div class="nnp-card"><div class="nnp-row"><div><h3>手动操作</h3><p class="nnp-muted">${output ? "最近结果 " + esc(stamp(lastAt)) : "尚无输出；运行完成后可在「输出」页查看和编辑。"}</p></div><div class="nnp-actions"><button type="button" class="nnp-btn primary" data-action="run"${running || !t || !controller ? " disabled" : ""}>立即运行</button><button type="button" class="nnp-btn danger" data-action="cancel"${running ? "" : " disabled"}>停止</button></div></div><p class="nnp-note">运行只调用当前任务的控制器；不会顺带改变自动开关。</p></div>`,
      `<div data-notice class="nnp-notice" data-kind="${esc(notice ? notice.kind : "info")}"${notice ? "" : " hidden"}>${esc(notice ? notice.text : "")}</div>`,
      output ? `<div class="nnp-card"><h3>最近结果</h3><div class="nnp-code">${esc(output.slice(0, 2400))}${output.length > 2400 ? "\n…" : ""}</div></div>` : `<div class="nnp-empty">暂无输出。打开面板不会自动生成；点击「立即运行」后显示。</div>``,
    ].join("");
    updateChrome(record);
  }
  function renderOutput() {
    const t = task(); const record = readStatus(); const status = currentStatus(record); const running = status === "running";
    const out = record.output && typeof record.output === "object" ? record.output : (t && t.output && typeof t.output === "object" ? t.output : null);
    const tags = out && isObj(out.tags) ? out.tags : {};
    const text = out && typeof out.text === "string" ? out.text : "";
    const keys = Object.keys(tags);
    const declared = outputFieldsFor(role, t);
    const fieldList = keys.length ? keys : (text ? [] : declared);
    const fields = fieldList.map((key) => `<label class="nnp-field"><span>${esc(key)}</span><textarea class="nnp-textarea" data-output-field="${esc(key)}" rows="4" spellcheck="false">${esc(tags[key] ?? "")}</textarea></label>`).join("");
    const fullField = !keys.length && text ? `<label class="nnp-field"><span>完整输出</span><textarea class="nnp-textarea" data-output-field="__text" rows="10" spellcheck="false">${esc(text)}</textarea></label>` : "";
    const error = record.error ? `<div class="nnp-alert" role="alert">${esc(record.error)}</div>` : "";
    const cancelled = status === "cancelled" ? `<div class="nnp-alert cancelled">本次任务已取消，没有新的输出写回。</div>` : "";
    const hasContent = fields || fullField;
    pane("output").innerHTML = [
      `<div class="nnp-card"><div class="nnp-row"><div><h3>最近产出</h3><p class="nnp-muted">${esc(record.endedAt ? stamp(record.endedAt) : "该角色尚无输出")} · ${esc(statusText(status))}</p></div><span class="nnp-muted">${keys.length ? "实际字段 " + esc(keys.length) + " 个" : text ? "完整文本" : "空"}</span></div>`,
      error, cancelled,
      hasContent ? `<div class="nnp-output-fields">${fullField}${fields}</div>` : `<div class="nnp-empty">暂无输出。${running ? "任务运行中，完成后会显示在这里。" : "运行完成后会显示在这里。"}</div>`,
      `<div class="nnp-row" style="margin-top:13px"><div class="nnp-actions"><button type="button" class="nnp-btn primary" data-action="save-output"${!hasContent || running ? " disabled" : ""}>保存编辑</button><button type="button" class="nnp-btn" data-action="reset-output"${!hasContent ? " disabled" : ""}>撤销编辑</button></div><span class="nnp-muted" data-output-msg>${controller && typeof controller.saveOutput === "function" ? "保存会写回该角色的真实输出。" : "当前运行时未提供 saveOutput。"}</span></div>`,
      `<div data-notice class="nnp-notice" data-kind="${esc(notice ? notice.kind : "info")}"${notice ? "" : " hidden"}>${esc(notice ? notice.text : "")}</div>`,
    ].join("");
    updateChrome(record);
  }
  function renderSettings() {
    const t = task();
    if (!t) { pane("settings").innerHTML = `<div class="nnp-empty">当前没有可编辑的任务配置。面板不会伪造 interval、脚手架或采样值。</div>`; return; }
    const interval = Number.isFinite(Number(t.interval)) ? Number(t.interval) : 0;
    const timing = String(t.timing || t.triggerTiming || "any_message");
    const timingOptions = ["any_message", "after_ai", "chat_changed"];
    if (!timingOptions.includes(timing)) timingOptions.push(timing);
    const scaffold = Array.isArray(t.scaffold) ? t.scaffold : (t.tpl && Array.isArray(t.tpl.scaffold) ? t.tpl.scaffold : []);
    const scaffoldHtml = scaffold.length ? scaffold.map((seg, index) => `<div class="nnp-field"><div class="nnp-scaffold-head"><span>第 ${index + 1} 段 · ${esc(seg && seg.role || "user")}</span><span>${esc(String(seg && seg.text || "").length)} 字</span></div><textarea class="nnp-textarea" data-scaffold="${index}" rows="4" spellcheck="false">${esc(seg && seg.text || "")}</textarea></div>`).join("") : `<div class="nnp-empty">该任务没有声明脚手架。</div>`;
    const clean = t.clean;
    const anchors = clean && Array.isArray(clean.anchors) ? clean.anchors : [];
    const gen = t.gen && isObj(t.gen) ? t.gen : null;
    const userPref = t.userPref && isObj(t.userPref) ? t.userPref : null;
    const genHtml = gen ? Object.entries(gen).map(([key, value]) => `<div class="nnp-stat" style="padding:9px 10px"><div class="k">${esc(key)}</div><div class="v">${esc(typeof value === "object" ? JSON.stringify(value) : value)}</div></div>`).join("") : `<div class="nnp-empty">该任务没有声明 gen 采样覆盖。</div>`;
    pane("settings").innerHTML = [
      `<div class="nnp-card"><h3>周期与触发</h3><div class="nnp-grid" style="grid-template-columns:1fr 1fr auto;align-items:end"><label class="nnp-field"><span>周期（楼层）</span><input class="nnp-input" type="number" min="0" step="1" data-setting="interval" value="${esc(interval)}"></label><label class="nnp-field"><span>触发时机</span><select class="nnp-select" data-setting="timing">${timingOptions.map((key) => `<option value="${esc(key)}"${key === timing ? " selected" : ""}>${esc(TIMING_TEXT[key] || key)}</option>`).join("")}</select></label><button type="button" class="nnp-btn primary" data-action="save-settings">保存设置</button></div><p class="nnp-note">修改 interval、触发时机和脚手架不会改写下载的原件；保存走当前控制器的 updateConfig。</p></div>`,
      `<div class="nnp-card"><h3>角色脚手架</h3>${scaffoldHtml}</div>`,
      `<div class="nnp-card"><h3>清理与抽取</h3><div class="nnp-field"><span>clean anchors</span><div class="nnp-code">${esc(anchors.length ? anchors.join("\n") : "未声明")}</div></div><div class="nnp-field"><span>extractRegex</span><div class="nnp-code">${esc(t.extractRegex || "未声明")}</div></div></div>`,
      `<div class="nnp-card"><h3>采样参数（只读真实值）</h3><div class="nnp-grid">${genHtml}</div></div>`,
      `<div class="nnp-card"><h3>用户偏好（只读真实值）</h3><div class="nnp-code">${esc(userPref ? JSON.stringify(userPref, null, 2) : "未声明")}</div></div>`,
      `<div data-notice class="nnp-notice" data-kind="${esc(notice ? notice.kind : "info")}"${notice ? "" : " hidden"}>${esc(notice ? notice.text : "")}</div>`,
    ].join("");
  }
  function refresh() {
    if (!opened || destroyed) return;
    const record = readStatus();
    updateChrome(record);
    if (activeTab === "overview") renderOverview();
    else if (activeTab === "output" && !outputDirty) renderOutput();
    else if (activeTab === "settings" && !settingsDirty) renderSettings();
  }
  function readTaskForConfig() {
    const raw = taskRaw();
    return unwrapTask(raw);
  }
  async function saveConfig(patch, message) {
    const fn = providedUpdate || (controller && typeof controller.updateConfig === "function" ? controller.updateConfig.bind(controller) : null);
    if (!fn) { setNotice("当前控制器没有 updateConfig，配置未保存。", "error"); return false; }
    try {
      const result = await fn(role, patch);
      if (result === false || (result && result.ok === false)) throw new Error(result && result.error || "保存失败");
      configOverride = { ...configOverride, ...patch };
      setNotice(message || "设置已保存。");
      if (onChanged) { try { onChanged({ role, patch }); } catch (e) {} }
      if (activeTab === "overview") renderOverview(); else if (activeTab === "settings") renderSettings();
      return true;
    } catch (error) {
      setNotice("保存失败：" + errorText(error), "error");
      if (activeTab === "overview") renderOverview(); else renderSettings();
      return false;
    }
  }
  async function saveAuto(checked) {
    await saveConfig({ enabled: !!checked }, checked ? "自动运行已开启。" : "自动运行已关闭，手动运行仍可用。");
  }
  async function runNow() {
    if (!controller || typeof controller.run !== "function") { setNotice("当前控制器没有 run，无法运行。", "error"); return; }
    if (isRunning(readStatus()) || runningAction) return;
    runningAction = true;
    localRecord = { ...readStatus(), role, status: "running", startedAt: Date.now(), endedAt: null, error: null };
    setNotice("已请求运行，等待任务返回…");
    refresh();
    try {
      const result = await controller.run(role);
      if (result && result.skipped) { localRecord = null; setNotice("未启动：" + String(result.skipped), "error"); }
      else if (result && result.status === "error") { localRecord = { ...localRecord, status: "error", endedAt: Date.now(), error: result.error || "任务失败" }; setNotice("运行失败：" + errorText(result.error || "任务失败"), "error"); }
      else {
        localRecord = { ...localRecord, status: result && result.status ? result.status : "ok", endedAt: Date.now(), floor: result && Number.isFinite(Number(result.floor)) ? Number(result.floor) : localRecord.floor, output: result && result.output ? result.output : localRecord.output };
        setNotice(result && result.status === "cancelled" ? "任务已取消。" : "运行完成。");
      }
    } catch (error) {
      localRecord = { ...localRecord, status: "error", endedAt: Date.now(), error: errorText(error) };
      setNotice("运行失败：" + errorText(error), "error");
    } finally { runningAction = false; refresh(); if (onChanged) { try { onChanged({ role, kind: "run" }); } catch (e) {} } }
  }
  async function cancelNow() {
    if (!controller || typeof controller.cancel !== "function") { setNotice("当前控制器没有 cancel。", "error"); return; }
    try {
      const result = await controller.cancel(role);
      if (result === false) { localRecord = null; setNotice("当前没有可停止的任务。", "error"); }
      else { localRecord = { ...readStatus(), role, status: "cancelled", endedAt: Date.now(), error: null }; setNotice("已发出停止请求。"); }
    } catch (error) { setNotice("停止失败：" + errorText(error), "error"); }
    refresh();
    if (onChanged) { try { onChanged({ role, kind: "cancel" }); } catch (e) {} }
  }
  async function saveOutput() {
    const outputMsg = $("[data-output-msg]");
    const fields = $$("[data-output-field]");
    if (!fields.length) { setNotice("没有可保存的输出字段。", "error"); return; }
    if (!controller || typeof controller.saveOutput !== "function") {
      const msg = "当前运行时没有 saveOutput，本次编辑未保存，也不会假装保存成功。";
      setNotice(msg, "error");
      if (outputMsg) outputMsg.textContent = msg;
      return;
    }
    const tags = {};
    let full = "";
    for (const field of fields) {
      if (field.dataset.outputField === "__text") full = field.value;
      else tags[field.dataset.outputField] = field.value;
    }
    const text = full || Object.entries(tags).filter(([, value]) => String(value).trim()).map(([key, value]) => `[${key}]${value}[/${key}]`).join("\n");
    try {
      const result = await controller.saveOutput(role, text, tags);
      if (result === false || (result && result.ok === false)) throw new Error(result && result.error || "保存失败");
      localRecord = { ...readStatus(), role, output: { text, tags } };
      outputDirty = false;
      setNotice("输出已保存。");
      if (outputMsg) outputMsg.textContent = "已保存并更新该角色的输出。";
      if (onChanged) { try { onChanged({ role, kind: "output", text, tags }); } catch (e) {} }
    } catch (error) {
      const msg = "输出保存失败：" + errorText(error);
      setNotice(msg, "error");
      if (outputMsg) outputMsg.textContent = msg;
    }
  }
  async function saveSettings() {
    const t = readTaskForConfig();
    if (!t) { setNotice("没有可保存的任务配置。", "error"); return; }
    const intervalInput = $("[data-setting=interval]");
    const timingInput = $("[data-setting=timing]");
    const interval = Number(intervalInput ? intervalInput.value : NaN);
    if (!Number.isFinite(interval) || interval < 0) { setNotice("周期必须是不小于 0 的数字。", "error"); return; }
    const timing = String(timingInput ? timingInput.value : (t.timing || "any_message"));
    const scaffold = $$("[data-scaffold]").map((el) => ({ role: "user", text: el.value }));
    const patch = { interval, timing, scaffold };
    await saveConfig(patch, "周期、触发与脚手架已保存。");
  }
  function onInput(event) {
    if (event.target && event.target.matches("[data-output-field]")) { outputDirty = true; return; }
    if (event.target && event.target.matches("[data-scaffold], [data-setting]")) settingsDirty = true;
  }
  function onChange(event) {
    const target = event.target;
    if (!target) return;
    if (target.matches("[data-field=auto]")) { void saveAuto(target.checked); return; }
    if (target.matches("[data-scaffold], [data-setting]")) settingsDirty = true;
  }
  async function onClick(event) {
    const target = event.target && event.target.closest ? event.target.closest("[data-action], [data-tab]") : null;
    if (!target || !shadow.contains(target)) return;
    if (target.dataset.tab) { setActiveTab(target.dataset.tab); return; }
    const action = target.dataset.action;
    if (action === "close") { close(); return; }
    if (action === "run") { await runNow(); return; }
    if (action === "cancel") { await cancelNow(); return; }
    if (action === "save-settings") { await saveSettings(); return; }
    if (action === "save-output") { await saveOutput(); return; }
    if (action === "reset-output") { outputDirty = false; renderOutput(); return; }
  }
  function onKeydown(event) {
    if (!opened) return;
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
    const tab = event.target && event.target.closest ? event.target.closest("[data-tab]") : null;
    if (!tab) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const buttons = $$("[data-tab]");
    const index = buttons.indexOf(tab);
    let next = index;
    if (event.key === "ArrowLeft") next = (index - 1 + buttons.length) % buttons.length;
    else if (event.key === "ArrowRight") next = (index + 1) % buttons.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = buttons.length - 1;
    const dest = buttons[next];
    if (dest) { setActiveTab(dest.dataset.tab); dest.focus({ preventScroll: true }); }
  }
  function onSubscribe() { if (opened && !destroyed) refresh(); }
  function open() {
    if (opened || destroyed) return instance;
    for (const [otherRole, other] of registryFor(doc)) if (otherRole !== role && other && other.isOpen()) other.close({ restoreFocus: false });
    previousFocus = doc.activeElement;
    localRecord = null;
    configOverride = {};
    notice = null;
    outputDirty = false;
    settingsDirty = false;
    root.dataset.open = "true";
    if (root.parentNode !== doc.body) doc.body.appendChild(root);
    opened = true;
    doc.addEventListener("keydown", onKeydown, true);
    setActiveTab("overview");
    refresh();
    const closeButton = $(".nnp-close");
    if (closeButton) closeButton.focus({ preventScroll: true });
    return instance;
  }
  function close(options = {}) {
    if (!opened) return;
    opened = false;
    root.dataset.open = "false";
    doc.removeEventListener("keydown", onKeydown, true);
    if (root.parentNode) root.parentNode.removeChild(root);
    if (options.restoreFocus !== false && previousFocus && previousFocus.isConnected !== false && typeof previousFocus.focus === "function") {
      try { previousFocus.focus({ preventScroll: true }); } catch (e) { try { previousFocus.focus(); } catch (e2) {} }
    }
    previousFocus = null;
  }
  function destroy() {
    if (destroyed) return;
    close({ restoreFocus: false });
    destroyed = true;
    if (unsubscribe) { try { unsubscribe(); } catch (e) {} unsubscribe = null; }
    shadow.removeEventListener("click", onClick);
    shadow.removeEventListener("input", onInput);
    shadow.removeEventListener("change", onChange);
    if (root.parentNode) root.parentNode.removeChild(root);
    registryFor(doc).delete(role);
  }
  shadow.addEventListener("click", onClick);
  shadow.addEventListener("input", onInput);
  shadow.addEventListener("change", onChange);
  if (controller && typeof controller.subscribe === "function") {
    try { unsubscribe = controller.subscribe(onSubscribe); } catch (e) { unsubscribe = null; }
  }
  const instance = {
    role,
    meta,
    get root() { return root; },
    open,
    close,
    destroy,
    isOpen: () => opened,
    refresh,
    get task() { return task(); },
  };
  reg.set(role, instance);
  return instance;
}

export default { NATIVE_PANELS, TASK_PANEL_TABS, mountNativePanel };