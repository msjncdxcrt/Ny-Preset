// Ny Preset 原生任务按钮条（0.7.0）：不依赖 LittleWhiteBox / TavernHelper 全局对象。
// 挂载优先级：#send_form 之前 → #chat 末尾 → body 浮动兜底。
// 按钮状态来自 runtime 的任务记录：点击运行，运行中再点取消（取消后迟到结果按 runId 丢弃）。
import { ROLES } from "./runtime.js";

export const TASK_BAR_ID = "ny-task-bar";
export const TASK_BUTTON_IDS = { sigon: "ny-task-sigon", sogon: "ny-task-sogon", archive: "ny-task-archive" };
export const DEFAULT_LABELS = { sigon: "Ny-Sigon", sogon: "Ny-Sogon", archive: "Ny-档案馆" };
const STATUS_TEXT = { idle: "待命", running: "运行中", ok: "完成", error: "失败", cancelled: "已取消" };

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function clockOf(ms) {
  if (!Number.isFinite(Number(ms))) return "";
  const d = new Date(Number(ms));
  try { return d.toLocaleTimeString("zh-CN", { hour12: false }); } catch (e) { return d.toISOString().slice(11, 19); }
}

/**
 * 挂载原生任务按钮条。
 * controller: { run(role), cancel(role), statuses(), available?(), subscribe?(fn) }
 * 返回 { root, update, place, destroy }。
 */
export function mountTaskBar(options = {}) {
  const doc = options.document ?? globalThis.document;
  const controller = options.controller || null;
  const roles = (Array.isArray(options.roles) && options.roles.length ? options.roles : ROLES).filter((r) => TASK_BUTTON_IDS[r]);
  const labels = { ...DEFAULT_LABELS, ...(options.labels || {}) };
  const onOpen = typeof options.onOpen === "function" ? options.onOpen : null;
  // 与 Ny 原件一致：角色按钮是各任务面板的入口，打开只显示界面，不自动发起模型请求。
  const onOpenRole = typeof options.onOpenRole === "function" ? options.onOpenRole : null;
  const onOutput = typeof options.onOutput === "function" ? options.onOutput : null;
  if (!doc || !doc.createElement) return { root: null, update() {}, place() {}, destroy() {} };

  const root = doc.createElement("div");
  root.id = TASK_BAR_ID;
  root.className = "ny-task-bar";
  root.setAttribute("role", "toolbar");
  root.setAttribute("aria-label", "Ny 任务与面板");
  const buttons = roles.map((role) =>
    `<button type="button" class="ny-task-btn" id="${TASK_BUTTON_IDS[role]}" data-role="${esc(role)}" data-status="idle" title="打开 ${esc(labels[role] || role)} 面板"><span class="ny-task-dot" aria-hidden="true"></span><span class="ny-task-label">${esc(labels[role] || role)}</span><span class="ny-task-state">待命</span></button>`
  ).join("");
  root.innerHTML = `<div class="ny-task-row">${buttons}<button type="button" class="ny-task-btn ny-task-open" id="ny-task-open-panel" title="打开 Ny Preset 面板"><span class="ny-task-label">Ny 面板</span></button></div><div class="ny-task-line"><span id="ny-task-status" class="ny-task-status" role="status" aria-live="polite">运行时待命</span><button type="button" class="ny-task-more" id="ny-task-output-toggle" aria-expanded="false">最近输出</button></div><div class="ny-task-output" id="ny-task-output" hidden><pre id="ny-task-output-text"></pre><div id="ny-task-history"></div></div>`;
  const statusLine = root.querySelector("#ny-task-status");
  const outputBox = root.querySelector("#ny-task-output");
  const outputText = root.querySelector("#ny-task-output-text");
  const historyBox = root.querySelector("#ny-task-history");
  const toggle = root.querySelector("#ny-task-output-toggle");
  const lastStartedAt = new Map();
  const timers = new Set();
  let unsubscribe = null;
  let observer = null;
  let destroyed = false;

  function place() {
    if (destroyed || !root) return;
    const form = doc.getElementById("send_form");
    if (form && form.parentNode) {
      root.dataset.placement = "above-send-form";
      root.classList.remove("ny-task-floating");
      if (root.parentNode !== form.parentNode || root.nextSibling !== form) form.parentNode.insertBefore(root, form);
      return;
    }
    const chat = doc.getElementById("chat");
    if (chat) {
      root.dataset.placement = "chat-end";
      root.classList.remove("ny-task-floating");
      if (root.parentNode !== chat) chat.append(root);
      return;
    }
    const body = doc.body;
    if (body) {
      root.dataset.placement = "floating";
      root.classList.add("ny-task-floating");
      if (root.parentNode !== body) body.append(root);
    }
  }

  function readStatuses() {
    let map = {};
    try {
      const list = controller && typeof controller.statuses === "function" ? controller.statuses() : [];
      if (Array.isArray(list)) for (const item of list) if (item && item.role) map[item.role] = item;
    } catch (e) {}
    for (const role of roles) if (!map[role]) map[role] = { role, status: "idle", history: [] };
    return map;
  }

  function readAvailable() {
    try {
      const list = controller && typeof controller.available === "function" ? controller.available() : null;
      if (Array.isArray(list)) return new Set(list);
    } catch (e) {}
    return null;
  }

  function update() {
    if (destroyed) return;
    place();
    const map = readStatuses();
    const available = readAvailable();
    for (const role of roles) {
      const btn = root.querySelector("#" + TASK_BUTTON_IDS[role]);
      if (!btn) continue;
      const record = map[role] || {};
      const status = record.status || "idle";
      const usable = !!controller && (!available || available.has(role));
      btn.dataset.status = status;
      btn.disabled = !usable;
      btn.setAttribute("aria-pressed", status === "running" ? "true" : "false");
      btn.title = !usable ? "当前预设没有该任务" : "打开 " + (labels[role] || role) + " 面板" + (status === "running" ? "（当前运行中）" : "");
      const state = btn.querySelector(".ny-task-state");
      if (state) state.textContent = STATUS_TEXT[status] || "待命";
    }
    const running = roles.filter((role) => map[role] && map[role].status === "running");
    const recent = roles.map((role) => map[role]).filter((r) => r && r.status && r.status !== "idle").sort((a, b) => Number(b.endedAt ?? b.startedAt ?? 0) - Number(a.endedAt ?? a.startedAt ?? 0));
    if (statusLine) {
      if (!controller) statusLine.textContent = "运行时未连接";
      else if (running.length) statusLine.textContent = "运行中：" + running.map((r) => labels[r.role] || r.role).join("、");
      else if (recent.length) {
        const r = recent[0];
        const detail = r.status === "error" ? "：" + String(r.error || "未知错误") : "";
        statusLine.textContent = (STATUS_TEXT[r.status] || r.status) + " · " + (labels[r.role] || r.role) + detail + (r.endedAt ? " · " + clockOf(r.endedAt) : "");
      } else statusLine.textContent = "运行时待命";
    }
    const latestOk = recent.find((r) => r.status === "ok" && r.output);
    const latestError = recent.find((r) => r.status === "error" || r.status === "cancelled");
    if (outputText) outputText.textContent = latestOk ? String(latestOk.output.text || "") : latestError ? String(latestError.error || "任务未产生输出") : "暂无输出";
    if (historyBox) {
      const entries = [];
      for (const role of roles) for (const item of (Array.isArray(map[role]?.history) ? map[role].history : [])) entries.push({ ...item, role: item.role || role });
      entries.sort((a, b) => Number(b.endedAt ?? 0) - Number(a.endedAt ?? 0));
      historyBox.innerHTML = entries.slice(0, 6).map((item) => `<div class="ny-task-hist" data-status="${esc(item.status)}"><span>${esc(labels[item.role] || item.role)}</span><span>${esc(STATUS_TEXT[item.status] || item.status || "")}</span><span>${item.endedAt ? esc(clockOf(item.endedAt)) : ""}</span>${item.error ? `<span class="ny-task-hist-err">${esc(item.error)}</span>` : ""}</div>`).join("") || `<p class="ny-task-empty">暂无历史</p>`;
    }
    if (typeof onOutput === "function") { try { onOutput({ map, latestOk }); } catch (e) {} }
  }

  function flash(message) { if (statusLine) statusLine.textContent = String(message || ""); }

  const onClick = (event) => {
    const btn = event.target && event.target.closest ? event.target.closest("button") : null;
    if (!btn || !root.contains(btn)) return;
    if (btn.id === "ny-task-open-panel") {
      if (onOpen) { try { onOpen(); } catch (error) { flash("打开面板失败：" + (error && error.message ? error.message : error)); } }
      return;
    }
    if (btn.id === "ny-task-output-toggle") {
      const open = outputBox ? outputBox.hidden === true : false;
      if (outputBox) outputBox.hidden = !open;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      btn.textContent = open ? "收起输出" : "最近输出";
      return;
    }
    const role = btn.dataset && btn.dataset.role;
    if (!role || btn.disabled) return;
    if (onOpenRole) {
      try { onOpenRole(role); } catch (error) { flash("打开 " + (labels[role] || role) + " 失败：" + (error && error.message ? error.message : error)); }
      return;
    }
    if (!controller) return;
    const record = readStatuses()[role] || {};
    if (record.status === "running") {
      if (Date.now() - Number(lastStartedAt.get(role) || 0) < 300) return;
      try { controller.cancel(role); } catch (error) { flash("取消失败：" + (error && error.message ? error.message : error)); }
      update();
      return;
    }
    lastStartedAt.set(role, Date.now());
    try {
      const pending = controller.run(role);
      if (pending && typeof pending.catch === "function") pending.catch((error) => { flash("运行失败：" + (error && error.message ? error.message : error)); update(); });
    } catch (error) { flash("运行失败：" + (error && error.message ? error.message : error)); }
    // runtime 在首个 await 前同步写入 running 记录；立即重绘，不等待生成结束。
    update();
  };
  root.addEventListener("click", onClick);

  place();
  try {
    if (controller && typeof controller.subscribe === "function") unsubscribe = controller.subscribe(() => update());
  } catch (e) {}
  update();
  try {
    const MO = doc.defaultView?.MutationObserver ?? globalThis.MutationObserver;
    if (MO && doc.body) {
      observer = new MO(() => {
        if (destroyed) return;
        const wantForm = !!doc.getElementById("send_form");
        const wantChat = !!doc.getElementById("chat");
        if (!root.isConnected) { place(); return; }
        if (root.dataset.placement === "floating" && (wantForm || wantChat)) place();
        if (root.dataset.placement === "chat-end" && wantForm) place();
      });
      observer.observe(doc.body, { childList: true, subtree: true });
    }
  } catch (e) {}

  return {
    root,
    update,
    place,
    /** 供调试：按角色取任务记录（只读副本）。 */
    statuses: readStatuses,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      try { observer?.disconnect(); } catch (e) {}
      observer = null;
      for (const timer of timers) { try { clearTimeout(timer); } catch (e) {} }
      timers.clear();
      try { unsubscribe?.(); } catch (e) {}
      unsubscribe = null;
      try { root.removeEventListener("click", onClick); root.remove(); } catch (e) {}
    },
  };
}

export default { mountTaskBar, TASK_BAR_ID, TASK_BUTTON_IDS, DEFAULT_LABELS };
