// Ny Preset · 原生卡片渲染（四选项 / 平行故事 / 状态栏 / 自由前端）
// 目标：单插件独立运行时替代小白盒（LittleWhiteBox）iframe 渲染：不把原始 HTML/CSS/JS 直接暴露在楼层里，
// 不依赖任何外部扩展，切换聊天或重绘时可彻底清理。
// 分工：卡片相关宿主正则（四选项沉浸式互动、点击输入、去除旧选项、去除平行故事）由本模块接管，
// 其余正则（越狱结构辅助、预设一步、尾部总结裁剪等）仍由宿主执行。

import { st as hostSt } from "./host.js";

export const NS = "ny-cards";
export const HOST_NS = "ny-cards-host";
export const FENCE = String.fromCharCode(96, 96, 96);
const FENCE_RE = new RegExp(FENCE + "(?:html)?[ \\t]*\\r?\\n([\\s\\S]*?)" + FENCE, "gi");
const KEY_RE = /([1-4])\uFE0F?\u20E3/g;
const TIPS_RE = /tips?\s*[:：]\s*([^\n]*)/i;
const STATUS_HTML_RE = /(?:class|id)\s*=\s*["'][^"']*(?:status|状态)[^"']*["']/i;
const STATUS_KEYS = ["姓名", "想法", "当前形象", "状态", "地点", "时间", "关系", "心情", "目标", "行动"];
const STORY_OPEN = "<平行故事>";
const STORY_CLOSE = "</平行故事>";
const STORY_OPEN_W = "【平行故事】";
const STORY_CLOSE_W = "【/平行故事】";

/** 稳定短哈希：用于重绘去重与帧 id。 */
export function hash(text) {
  const input = String(text ?? "");
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

function lineStartOf(text, index) {
  const at = text.lastIndexOf("\n", Math.max(0, index - 1));
  return at < 0 ? 0 : at + 1;
}

function cleanLabel(raw) {
  return String(raw ?? "")
    .replace(/tips?\s*[:：][\s\S]*$/i, "")
    .replace(/^[\s、．.,，;；:：\-—]+/, "")
    .replace(/[\s|｜]+$/, "")
    .trim();
}

/** 解析 1️⃣..4️⃣ 四选项块；返回原文区间、选项与 tips。 */
export function parseOptions(text) {
  const source = String(text ?? "");
  const hits = [];
  KEY_RE.lastIndex = 0;
  let match;
  while ((match = KEY_RE.exec(source)) !== null) {
    hits.push({ n: Number(match[1]), index: match.index, end: match.index + match[0].length });
  }
  if (hits.length < 2) return null;
  for (let i = 1; i < hits.length; i++) if (hits[i].n !== hits[i - 1].n + 1) return null;
  const first = hits[0];
  const last = hits[hits.length - 1];
  let start = lineStartOf(source, first.index);
  const open = source.lastIndexOf("<small>", first.index);
  if (open >= 0) {
    const closeBefore = source.indexOf("</small>", open);
    if (closeBefore < 0 || closeBefore > last.end) start = open;
  }
  const after = source.slice(last.end);
  const tipsMatch = TIPS_RE.exec(after);
  const blockEnd = tipsMatch ? last.end + tipsMatch.index + tipsMatch[0].length : source.length;
  const options = [];
  for (let i = 0; i < hits.length; i++) {
    const stop = i + 1 < hits.length ? hits[i + 1].index : blockEnd;
    const label = cleanLabel(source.slice(hits[i].end, stop));
    if (!label) continue;
    options.push({ key: hits[i].n, emoji: String(hits[i].n) + "\uFE0F\u20E3", label, raw: source.slice(hits[i].index, stop).trim() });
  }
  if (options.length < 2) return null;
  let end = blockEnd;
  if (start === open && open >= 0) {
    const closeAfter = source.indexOf("</small>", end);
    if (closeAfter >= 0 && closeAfter - end < 600) end = closeAfter + "</small>".length;
  }
  let title = source.slice(start, first.index).replace(/<[^>]+>/g, "").replace(/\r/g, "").trim();
  if (title.length > 300) title = title.slice(-300);
  return {
    kind: "options",
    start,
    end,
    title,
    options,
    tips: tipsMatch ? tipsMatch[1].trim() : "",
    needleStart: options[0].emoji,
    needleEnd: options[options.length - 1].label,
  };
}

function splitStory(body) {
  const text = String(body ?? "").replace(/\r\n?/g, "\n").trim();
  if (!text) return [];
  const blocks = [];
  let current = { title: "", lines: [] };
  for (const line of text.split("\n")) {
    const heading = /^#{1,6}\s+(.*)$/.exec(line.trim());
    if (heading) {
      if (current.lines.join("").trim() || current.title) blocks.push(current);
      current = { title: heading[1].trim(), lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.lines.join("").trim() || current.title) blocks.push(current);
  return blocks
    .map((block) => ({ title: block.title, body: block.lines.join("\n").trim() }))
    .filter((block) => block.body || block.title)
    .slice(0, 8);
}

/** 解析 <平行故事>…</平行故事>（兼容全角方括号），按 ### 小标题切成 1~2 段。 */
export function parseParallel(text) {
  const source = String(text ?? "");
  let open = source.indexOf(STORY_OPEN);
  let openLen = STORY_OPEN.length;
  if (open < 0) {
    open = source.indexOf(STORY_OPEN_W);
    openLen = STORY_OPEN_W.length;
  }
  if (open < 0) return null;
  const bodyStart = open + openLen;
  let close = source.indexOf(STORY_CLOSE, bodyStart);
  let end;
  let body;
  if (close >= 0) {
    body = source.slice(bodyStart, close);
    end = close + STORY_CLOSE.length;
  } else {
    const wide = source.indexOf(STORY_CLOSE_W, bodyStart);
    if (wide >= 0) {
      body = source.slice(bodyStart, wide);
      end = wide + STORY_CLOSE_W.length;
    } else {
      body = source.slice(bodyStart);
      end = source.length;
    }
  }
  const items = splitStory(body);
  if (!items.length) return null;
  const trimmed = body.trim();
  return {
    kind: "parallel",
    start: open,
    end,
    body: trimmed,
    items,
    needleStart: items[0].title || trimmed.slice(0, 12),
    needleEnd: items[items.length - 1].body.slice(-8),
  };
}

/** 解析纯文本状态栏（姓名：… / |想法：…）。HTML 状态栏交给 planCards 的 html 段处理。 */
export function parseStatus(text) {
  const source = String(text ?? "");
  const fields = [];
  for (const line of source.split(/\r?\n/)) {
    const found = /^[\s|｜]*([^\s:：|｜]{1,16})\s*[:：]\s*(.+)$/.exec(line);
    if (!found) continue;
    const key = found[1].trim();
    if (!STATUS_KEYS.includes(key)) continue;
    fields.push({ key, value: found[2].trim() });
  }
  if (fields.length < 2) return null;
  const start = source.indexOf(fields[0].key);
  const lastValue = fields[fields.length - 1].value;
  const end = source.lastIndexOf(lastValue) + lastValue.length;
  if (start < 0 || end <= start) return null;
  return {
    kind: "status",
    start,
    end,
    fields,
    needleStart: fields[0].key + source.slice(start + fields[0].key.length, start + fields[0].key.length + 1),
    needleEnd: lastValue.slice(-8),
  };
}

/** 判断围栏 HTML 属于状态栏还是自由前端。 */
export function classifyHtml(html) {
  return STATUS_HTML_RE.test(String(html ?? "")) ? "status-html" : "app";
}

/** 提取围栏里的 HTML 段（状态栏 / 自由前端）。 */
export function parseApps(text) {
  const source = String(text ?? "");
  const out = [];
  FENCE_RE.lastIndex = 0;
  let match;
  while ((match = FENCE_RE.exec(source)) !== null) {
    const code = match[1];
    if (!code || !code.trim() || !/<[a-z][\s\S]*>/i.test(code)) continue;
    out.push({ start: match.index, end: match.index + match[0].length, html: code.trim(), kind: classifyHtml(code) });
  }
  return out;
}

/** 统一计划：把一条楼层文本切成有序卡片段，重叠段只保留先出现的。 */
export function planCards(text, options = {}) {
  const source = String(text ?? "");
  const found = [];
  const optionBlock = options.options === false ? null : parseOptions(source);
  if (optionBlock) found.push(optionBlock);
  const story = options.parallel === false ? null : parseParallel(source);
  if (story) found.push(story);
  if (options.apps !== false) {
    for (const app of parseApps(source)) {
      found.push({
        kind: app.kind,
        start: app.start,
        end: app.end,
        html: app.html,
        needleStart: app.html.slice(0, 16),
        needleEnd: "",
      });
    }
  }
  const status = options.status === false ? null : parseStatus(source);
  if (status) found.push(status);
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const segments = [];
  for (const segment of found) {
    if (segments.some((kept) => segment.start < kept.end && segment.end > kept.start)) continue;
    segments.push(segment);
  }
  return {
    text: source,
    segments,
    flags: {
      options: Boolean(optionBlock),
      parallel: Boolean(story),
      status: Boolean(status) || segments.some((segment) => segment.kind === "status-html"),
      app: segments.some((segment) => segment.kind === "app" || segment.kind === "status-html"),
    },
  };
}

/** 非脚本卡片用：去掉脚本、事件属性与 javascript: 协议。 */
export function sanitizeHtml(html, options = {}) {
  let out = String(html ?? "");
  if (options.scripts !== true) {
    out = out
      .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
      .replace(/<(iframe|object|embed|link|meta|base)\b[\s\S]*?>/gi, "")
      .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  }
  out = out.replace(/(href|src)\s*=\s*("|')\s*javascript:[^"']*("|')/gi, '$1="#"');
  out = out.replace(/(href|src)\s*=\s*javascript:[^\s>]+/gi, '$1="#"');
  return out;
}

function frameCss() {
  return [
    ":root{color-scheme:dark light}",
    "html,body{margin:0;padding:0;background:transparent;color:inherit;font:inherit}",
    "body{padding:2px}",
    "a{color:#8ab4f8}",
    "table{border-collapse:collapse}",
    "td,th{padding:2px 6px}",
  ].join("\n");
}

/** iframe 内的桥接脚本：提供 STscript()、上报高度、回传链接打开请求。 */
export function bridgeScript(frameId, options = {}) {
  const ns = options.ns || NS;
  const host = options.hostNs || HOST_NS;
  const lines = [];
  lines.push("(function(){");
  lines.push("var FRAME=" + JSON.stringify(String(frameId || "")) + ";");
  lines.push("var NS=" + JSON.stringify(ns) + ",HOST=" + JSON.stringify(host) + ";");
  lines.push("var pending={},seq=0;");
  lines.push("function post(m){try{parent.postMessage(m,\"*\")}catch(e){}}");
  lines.push("function height(){var d=document.documentElement,b=document.body;var h=Math.max(d?d.scrollHeight:0,b?b.scrollHeight:0,b?b.offsetHeight:0);post({source:NS,type:\"ny-height\",frame:FRAME,height:h})}");
  lines.push("window.STscript=function(command){return new Promise(function(resolve,reject){var id=++seq;pending[id]={resolve:resolve,reject:reject};post({source:NS,type:\"runCommand\",frame:FRAME,id:id,command:String(command==null?\"\":command)})})};");
  lines.push("window.addEventListener(\"message\",function(e){var d=e&&e.data;if(!d||d.source!==HOST)return;if(d.type===\"commandResult\"||d.type===\"commandError\"){var p=pending[d.id];if(!p)return;delete pending[d.id];if(d.type===\"commandResult\")p.resolve(d.result);else p.reject(new Error(d.error||\"STscript failed\"))}else if(d.type===\"ny-measure\"){height()}});");
  lines.push("var timer=0;function schedule(){clearTimeout(timer);timer=setTimeout(height,50)}");
  lines.push("window.addEventListener(\"load\",height);window.addEventListener(\"resize\",schedule);");
  lines.push("if(window.MutationObserver&&document.documentElement){try{new MutationObserver(schedule).observe(document.documentElement,{childList:true,subtree:true,attributes:true})}catch(e){}}");
  lines.push("document.addEventListener(\"click\",function(e){var t=e.target;var a=t&&t.closest?t.closest(\"a[href]\"):null;if(!a)return;var href=a.getAttribute(\"href\")||\"\";if(!/^https?:/i.test(href))return;e.preventDefault();post({source:NS,type:\"openLink\",frame:FRAME,href:href})},true);");
  lines.push("schedule();");
  lines.push("})();");
  return lines.join("\n");
}

/** 组装 iframe 文档（srcdoc）：默认沙箱执行脚本，但不允许 same-origin。 */
export function appDocument(html, options = {}) {
  const body = String(html ?? "");
  const css = options.css || frameCss();
  const closing = "<" + "/script>";
  return [
    "<!DOCTYPE html>",
    "<html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">",
    "<style>" + css + "</style></head><body>",
    body,
    "<script>" + bridgeScript(options.frameId || "", options) + closing,
    "</body></html>",
  ].join("\n");
}

/** 卡片样式：玻璃质感，贴合 Ny 的排版。 */
export function cardCss() {
  return [
    ".ny-cards-root{display:flex;flex-direction:column;gap:10px;margin:10px 0}",
    ".ny-cards-card{border:1px solid rgba(255,255,255,.18);border-radius:12px;padding:10px 12px;background:rgba(20,22,28,.55);backdrop-filter:blur(6px)}",
    ".ny-cards-title{margin:0 0 8px;font-weight:600;font-size:.95em;opacity:.9}",
    ".ny-cards-opt{display:block;width:100%;text-align:left;margin:6px 0;padding:8px 10px;border-radius:9px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.06);color:inherit;cursor:pointer;transition:transform .12s ease,opacity .2s ease}",
    ".ny-cards-opt:hover:not([disabled]){transform:translateX(2px);background:rgba(255,255,255,.12)}",
    ".ny-cards-opt[disabled]{cursor:default}",
    ".ny-cards-opt.is-chosen{border-color:rgba(140,200,255,.65);background:rgba(140,200,255,.16)}",
    ".ny-cards-opt.is-dim{opacity:.35}",
    ".ny-cards-done{margin:6px 0 0;font-size:.85em;opacity:.85;min-height:0}",
    ".ny-cards-tips{margin:6px 0 0;font-size:.8em;opacity:.6}",
    ".ny-cards-story h4{margin:0 0 4px;font-size:.92em}",
    ".ny-cards-story p{margin:0 0 6px;white-space:pre-wrap}",
    ".ny-cards-status dl{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin:0}",
    ".ny-cards-status dt{opacity:.7;font-size:.85em}",
    ".ny-cards-status dd{margin:0}",
    ".ny-cards-frame{width:100%;border:0;display:block;min-height:40px;background:transparent}",
  ].join("\n");
}

/** 幂等注入样式。 */
export function ensureStyles(doc) {
  if (!doc || !doc.createElement) return null;
  const exists = typeof doc.getElementById === "function" ? doc.getElementById("ny-cards-style") : null;
  if (exists) return exists;
  const style = doc.createElement("style");
  style.id = "ny-cards-style";
  if (style.setAttribute) style.setAttribute("id", "ny-cards-style");
  style.textContent = cardCss();
  const head = doc.head || doc.body || doc.documentElement;
  if (head) {
    if (typeof head.append === "function") head.append(style);
    else if (typeof head.appendChild === "function") head.appendChild(style);
  }
  return style;
}

export function textOf(element) {
  if (!element) return "";
  return typeof element.textContent === "string" ? element.textContent : "";
}

/** 只读原始消息文本：跳过已注入的卡片子树，避免重绘时把按钮文字当原文。 */
export function rawTextOf(element) {
  if (!element) return "";
  const parts = [];
  const walk = (node) => {
    const kids = node && node.childNodes ? Array.from(node.childNodes) : [];
    for (const kid of kids) {
      if (!kid) continue;
      if (kid.nodeType === 3) parts.push(String(kid.nodeValue ?? ""));
      else if (kid.nodeType === 1) {
        const classes = String(kid.className || "").split(/\s+/);
        if (classes.includes("ny-cards-root")) continue;
        walk(kid);
      }
    }
  };
  walk(element);
  if (parts.length) return parts.join("");
  return textOf(element);
}

function hostOf(element) {
  return (element && element.querySelector && element.querySelector(".mes_text")) || element;
}

/** 深度优先收集文本节点（真实 DOM 与测试用假 DOM 都适用）。 */
export function textNodesOf(root) {
  const out = [];
  const walk = (node) => {
    const kids = node && node.childNodes ? Array.from(node.childNodes) : [];
    for (const child of kids) {
      if (child.nodeType === 3) out.push(child);
      else if (child.nodeType === 1) walk(child);
    }
  };
  if (root) walk(root);
  return out;
}

/** 从容器里抹掉被卡片取代的原文区间，返回锚点。 */
export function concealRanges(root, ranges) {
  if (!root || !Array.isArray(ranges) || !ranges.length) return [];
  const nodes = textNodesOf(root);
  const out = [];
  let offset = 0;
  for (const node of nodes) {
    const value = String(node.nodeValue ?? "");
    const start = offset;
    const end = offset + value.length;
    offset = end;
    const hits = ranges.filter((range) => range.start < end && range.end > start);
    if (!hits.length) continue;
    let kept = "";
    for (let i = 0; i < value.length; i++) {
      const pos = start + i;
      if (!hits.some((range) => pos >= range.start && pos < range.end)) kept += value[i];
    }
    if (kept !== value) node.nodeValue = kept;
    for (const range of hits) if (!out.some((item) => item.range === range)) out.push({ range, node });
  }
  return out;
}

function locate(container, source, segment) {
  const start = Math.max(0, segment.start);
  const end = Math.max(start, segment.end);
  if (container.slice(start, end) === source.slice(start, end)) return { start, end };
  const needle = segment.needleStart;
  if (!needle) return null;
  const at = container.indexOf(needle, Math.max(0, start - 400));
  if (at < 0) return null;
  let stop = at + needle.length;
  if (segment.needleEnd) {
    const tail = container.indexOf(segment.needleEnd, stop);
    if (tail >= 0) stop = tail + segment.needleEnd.length;
  }
  return { start: at, end: Math.max(stop, at + 1) };
}

/** 选项文本 → STscript 载荷：去竖线、折叠换行、trim。 */
export function commandText(option) {
  const raw = String((option && (option.label ?? option.text ?? option.raw)) ?? "");
  return raw.replace(/[|｜]/g, "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

function execSlash(ctx, command, options) {
  if (typeof options.exec === "function") return options.exec(command);
  const executor = ctx && (ctx.executeSlashCommandsWithOptions || ctx.executeSlashCommands);
  if (typeof executor === "function") return executor.call(ctx, command, { quiet: "true" });
  const parser = globalThis.SlashCommandParser;
  if (parser && typeof parser.run === "function") return parser.run(command);
  throw new Error("当前环境不支持执行 STscript：" + String(command).slice(0, 32));
}

/** 卡片控制器：render(element, payload) / cleanup(element?) / choose(element, index)。 */
export function createCards(options = {}) {
  const ns = options.ns || NS;
  const hostNs = options.hostNs || HOST_NS;
  const getDoc = () => options.document || globalThis.document || null;
  const getSt = typeof options.st === "function"
    ? options.st
    : () => {
      try {
        const direct = globalThis.SillyTavern?.getContext?.();
        if (direct) return direct;
      } catch (error) { /* 宿主全局异常时继续走 host 回退 */ }
      return hostSt() ?? null;
    };
  const runCommand = typeof options.runCommand === "function"
    ? options.runCommand
    : (command) => execSlash(getSt(), command, options);
  const timers = options.timers || {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
  };
  const name = String(options.name || "Ny");
  const mode = options.mode === "fill" ? "fill" : "immersive";
  const wait = Number.isFinite(options.triggerDelay) ? Math.max(0, options.triggerDelay) : 500;
  const bindings = new Map();
  const frames = new Map();
  let listening = false;
  let view = null;

  function add(parent, child) {
    if (!parent || !child) return child;
    if (typeof parent.append === "function") parent.append(child);
    else if (typeof parent.appendChild === "function") parent.appendChild(child);
    return child;
  }

  function paint(state) {
    state.buttons.forEach((button, index) => {
      const chosen = state.chosen === index;
      button.disabled = state.chosen !== null;
      button.className = "ny-cards-opt" + (chosen ? " is-chosen" : state.chosen !== null ? " is-dim" : "");
      if (button.setAttribute) button.setAttribute("aria-pressed", chosen ? "true" : "false");
    });
    if (state.done) {
      state.done.className = "ny-cards-done" + (state.error ? " is-error" : "");
      if (state.error) state.done.textContent = String(state.error.message || state.error);
      else if (state.chosen === null) state.done.textContent = "";
      else state.done.textContent = mode === "fill" ? "✏️ 已填入输入框" : "⚓ 世界线的分支已经选定";
    }
    if (state.tips) state.tips.style.display = state.chosen === null ? "" : "none";
  }

  function replyFrame(frameId, message) {
    const frame = frames.get(String(frameId));
    const target = frame && frame.contentWindow;
    if (!target || typeof target.postMessage !== "function") return false;
    try {
      target.postMessage(message, "*");
      return true;
    } catch (error) {
      return false;
    }
  }

  function onMessage(event) {
    const data = event && event.data;
    if (!data || typeof data !== "object" || data.source !== ns) return;
    if (data.type === "ny-height") {
      const frame = frames.get(String(data.frame));
      const height = Math.max(0, Math.min(6000, Number(data.height) || 0));
      if (frame && frame.style && height > 0) frame.style.height = height + "px";
      return;
    }
    if (data.type === "runCommand") {
      Promise.resolve()
        .then(() => runCommand(String(data.command || ""), { origin: "frame", frame: data.frame }))
        .then(
          (result) => replyFrame(data.frame, { source: hostNs, type: "commandResult", id: data.id, result: result === undefined ? null : String(result) }),
          (error) => replyFrame(data.frame, { source: hostNs, type: "commandError", id: data.id, error: String((error && error.message) || error) })
        );
      return;
    }
    if (data.type === "openLink") {
      const href = String(data.href || "");
      if (/^https?:/i.test(href) && typeof globalThis.open === "function") globalThis.open(href, "_blank", "noopener");
    }
  }

  function listen() {
    if (listening) return;
    const doc = getDoc();
    view = (doc && doc.defaultView) || globalThis;
    if (!view || typeof view.addEventListener !== "function") return;
    view.addEventListener("message", onMessage);
    listening = true;
  }

  function unlisten() {
    if (!listening) return;
    if (view && typeof view.removeEventListener === "function") view.removeEventListener("message", onMessage);
    listening = false;
    view = null;
  }

  function buildOptions(state, doc, card, segment) {
    const title = doc.createElement("p");
    title.className = "ny-cards-title";
    title.textContent = segment.title || "选择下一步";
    add(card, title);
    segment.options.forEach((option, index) => {
      const button = doc.createElement("button");
      button.className = "ny-cards-opt";
      button.setAttribute("type", "button");
      button.textContent = String(index + 1) + "\uFE0F\u20E3 " + option.label;
      const handler = (event) => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        choose(state, index).catch(() => {});
      };
      button.addEventListener("click", handler);
      button.__nyHandler = handler;
      state.buttons.push(button);
      add(card, button);
    });
    const done = doc.createElement("p");
    done.className = "ny-cards-done";
    add(card, done);
    state.done = done;
    if (segment.tips) {
      const tips = doc.createElement("p");
      tips.className = "ny-cards-tips";
      tips.textContent = "tips：" + segment.tips;
      add(card, tips);
      state.tips = tips;
    }
    return card;
  }

  function buildParallel(state, doc, card, segment) {
    card.className += " ny-cards-story";
    for (const item of segment.items) {
      if (item.title) {
        const heading = doc.createElement("h4");
        heading.textContent = item.title;
        add(card, heading);
      }
      if (item.body) {
        const body = doc.createElement("p");
        body.textContent = item.body;
        add(card, body);
      }
    }
    return card;
  }

  function buildStatus(state, doc, card, segment) {
    const list = doc.createElement("dl");
    for (const field of segment.fields) {
      const term = doc.createElement("dt");
      term.textContent = field.key;
      const value = doc.createElement("dd");
      value.textContent = field.value;
      add(list, term);
      add(list, value);
    }
    add(card, list);
    return card;
  }

  function buildFrame(state, doc, card, segment) {
    const frame = doc.createElement("iframe");
    const frameId = ns + "-" + hash(state.sig + ":" + segment.start + ":" + state.nodes.length);
    frame.className = "ny-cards-frame";
    frame.__nyFrameId = frameId;
    frame.setAttribute("sandbox", "allow-scripts allow-forms allow-popups allow-modals");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("loading", "lazy");
    frame.setAttribute("title", segment.kind === "status-html" ? "Ny 状态栏" : "Ny 自由前端");
    frame.setAttribute("srcdoc", appDocument(segment.html || "", { frameId, ns, hostNs }));
    frames.set(frameId, frame);
    state.nodes.push(frame);
    card.className += " ny-cards-frame-card";
    add(card, frame);
    listen();
    return card;
  }

  function buildCard(state, segment) {
    const doc = state.element.ownerDocument || getDoc();
    if (!doc) return null;
    const card = doc.createElement("section");
    card.className = "ny-cards-card ny-cards-" + segment.kind;
    if (segment.kind === "options") return buildOptions(state, doc, card, segment);
    if (segment.kind === "parallel") return buildParallel(state, doc, card, segment);
    if (segment.kind === "status") return buildStatus(state, doc, card, segment);
    return buildFrame(state, doc, card, segment);
  }

  function mount(state, element) {
    const doc = element.ownerDocument || getDoc();
    if (!doc) return;
    ensureStyles(doc);
    const host = hostOf(element);
    const containerText = rawTextOf(host);
    const ranges = [];
    for (const segment of state.plan.segments) {
      const range = locate(containerText, state.plan.text, segment);
      if (range) ranges.push(range);
    }
    concealRanges(host, ranges);
    const root = doc.createElement("div");
    root.className = "ny-cards-root";
    for (const segment of state.plan.segments) {
      const card = buildCard(state, segment);
      if (card) add(root, card);
    }
    state.root = root;
    add(host, root);
    state.nodes.push(root);
    if (state.buttons.length) paint(state);
  }

  function teardown(state) {
    if (!state) return false;
    state.dead = true;
    if (state.timer) {
      try { timers.clearTimeout(state.timer); } catch (error) {}
      state.timer = 0;
    }
    for (const button of state.buttons) {
      if (button && button.__nyHandler) {
        if (typeof button.removeEventListener === "function") button.removeEventListener("click", button.__nyHandler);
        button.__nyHandler = null;
      }
    }
    for (const node of state.nodes) {
      if (node && node.__nyFrameId) frames.delete(String(node.__nyFrameId));
      if (node && String(node.tagName || "").toUpperCase() === "IFRAME") {
        try {
          node.setAttribute("srcdoc", "");
          if ("srcdoc" in node) node.srcdoc = "";
        } catch (error) {}
      }
      if (node && typeof node.remove === "function") node.remove();
      else if (node && node.parentNode) node.parentNode.removeChild(node);
    }
    state.nodes.length = 0;
    return true;
  }

  function cleanup(element) {
    let count = 0;
    if (element) {
      const state = bindings.get(element);
      if (state) {
        teardown(state);
        bindings.delete(element);
        count = 1;
      }
    } else {
      for (const [key, state] of Array.from(bindings.entries())) {
        teardown(state);
        bindings.delete(key);
        count += 1;
      }
    }
    if (!bindings.size) {
      frames.clear();
      unlisten();
    }
    return count;
  }

  function choose(state, index) {
    if (!state || state.dead || state.chosen !== null) return Promise.resolve(false);
    const segment = state.plan.segments.find((item) => item.kind === "options");
    const option = segment && segment.options[index];
    if (!option) return Promise.resolve(false);
    state.chosen = index;
    state.error = null;
    paint(state);
    const text = commandText(option);
    const command = mode === "fill"
      ? "/setinput " + text
      : "/sendas name=" + name + " compact=true " + text;
    return Promise.resolve()
      .then(() => runCommand(command, { option, index, mode, text }))
      .then((result) => {
        state.sent = true;
        if (mode === "fill") return result;
        state.timer = timers.setTimeout(() => {
          state.timer = 0;
          if (state.dead) return;
          Promise.resolve()
            .then(() => runCommand("/trigger", { mode, index }))
            .catch(() => {});
        }, wait);
        return result;
      })
      .catch((error) => {
        state.chosen = null;
        state.error = error;
        paint(state);
        throw error;
      });
  }

  function render(element, payload = {}) {
    if (!element) return null;
    const host = hostOf(element);
    const text = String(payload.text ?? payload.mes ?? rawTextOf(host) ?? "");
    const plan = planCards(text, payload);
    const sig = hash(text) + ":" + plan.segments.length;
    const previous = bindings.get(element);
    if (previous && previous.sig === sig && !previous.dead && (!previous.root || previous.root.parentNode || previous.root.isConnected)) return previous;
    if (!plan.segments.length) {
      // 原文已被卡片隐藏或本就是纯叙事：保留现有卡片，只有原文变成无可渲染内容时才清理。
      if (previous && !previous.dead && (!text.trim() || previous.root)) return previous;
      if (previous) {
        teardown(previous);
        bindings.delete(element);
      }
      return null;
    }
    if (previous) {
      teardown(previous);
      bindings.delete(element);
    }
    const state = {
      element,
      plan,
      sig,
      chosen: null,
      error: null,
      sent: false,
      timer: 0,
      dead: false,
      buttons: [],
      nodes: [],
      root: null,
      done: null,
      tips: null,
    };
    bindings.set(element, state);
    mount(state, element);
    return state;
  }

  return {
    render,
    cleanup,
    choose: (element, index) => choose(bindings.get(element), index),
    get size() { return bindings.size; },
    get instances() { return Array.from(bindings.values()); },
    reset() { return cleanup(); },
    get mode() { return mode; },
  };
}

let shared = null;

/** 全局共享控制器（context.js 的 cards 钩子用它）。 */
export function getCards(options) {
  if (!shared) shared = createCards(options);
  return shared;
}

export function renderCards(element, payload = {}, options) {
  return getCards(options).render(element, payload);
}

export function cleanup(element) {
  return shared ? shared.cleanup(element) : 0;
}

export function resetCards() {
  if (shared) shared.reset();
  shared = null;
}

/** 宿主正则分工：这些规则由本模块接管。 */
export const NATIVE_RULES = [
  { id: "options", test: /^Ny-4个选项沉浸式互动/ },
  { id: "fill", test: /^Ny-4个选项点击输入/ },
  { id: "strip-options", test: /^Ny-去除之前的四个选项/ },
  { id: "strip-parallel", test: /^Ny-去除平行故事/ },
];

export function isHostRenderRule(rule) {
  const label = String((rule && (rule.scriptName ?? rule.name)) ?? "");
  return NATIVE_RULES.find((item) => item.test.test(label)) || null;
}

export function splitHostRules(rules = []) {
  const native = [];
  const host = [];
  for (const rule of Array.isArray(rules) ? rules : []) {
    const hit = isHostRenderRule(rule);
    if (hit) native.push({ rule, capability: hit.id });
    else host.push(rule);
  }
  return { native, host, capabilities: native.map((item) => item.capability) };
}

/**
 * 在原预设副本上关闭被原生渲染取代的宿主规则（其余规则保持原状态）。
 * enabled 可逐项关闭接管，例如 { fill: false } 时保留宿主点击输入规则。
 */
export function planHostRules(preset, options = {}) {
  const enabled = options.enabled || {};
  const rules = preset && preset.extensions && Array.isArray(preset.extensions.regex_scripts)
    ? preset.extensions.regex_scripts
    : [];
  const report = { disabled: [], kept: [], missing: [] };
  for (const item of NATIVE_RULES) {
    if (!rules.some((rule) => isHostRenderRule(rule) && isHostRenderRule(rule).id === item.id)) report.missing.push(item.id);
  }
  for (const rule of rules) {
    const hit = isHostRenderRule(rule);
    if (!hit) {
      report.kept.push(String(rule.scriptName || ""));
      continue;
    }
    if (enabled[hit.id] === false) {
      report.kept.push(String(rule.scriptName || hit.id));
      continue;
    }
    rule.disabled = true;
    report.disabled.push(String(rule.scriptName || hit.id));
  }
  return report;
}

export const hooks = { render: renderCards, cleanup };

export default {
  createCards,
  renderCards,
  cleanup,
  planCards,
  parseOptions,
  parseParallel,
  parseStatus,
  parseApps,
  classifyHtml,
  sanitizeHtml,
  appDocument,
  bridgeScript,
  cardCss,
  ensureStyles,
  concealRanges,
  rawTextOf,
  commandText,
  planHostRules,
  splitHostRules,
  isHostRenderRule,
  hooks,
};
