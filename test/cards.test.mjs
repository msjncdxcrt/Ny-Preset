import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  FENCE,
  NS,
  HOST_NS,
  parseOptions,
  parseParallel,
  parseStatus,
  parseApps,
  classifyHtml,
  planCards,
  rawTextOf,
  textNodesOf,
  sanitizeHtml,
  appDocument,
  bridgeScript,
  cardCss,
  commandText,
  concealRanges,
  createCards,
  getCards,
  resetCards,
  renderCards,
  cleanup,
  planHostRules,
  splitHostRules,
  isHostRenderRule,
  hooks,
} from "../src/cards.js";

/* ---------- 极简假 DOM：只实现 cards.js 用到的子集 ---------- */
class FakeNode {
  constructor(doc, type, name) {
    this.ownerDocument = doc;
    this.nodeType = type;
    this.nodeName = name;
    this.childNodes = [];
    this.parentNode = null;
    this._l = {};
  }
  append(...kids) { for (const kid of kids) if (kid) this.appendChild(kid); }
  appendChild(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  removeChild(node) {
    const i = this.childNodes.indexOf(node);
    if (i >= 0) { this.childNodes.splice(i, 1); node.parentNode = null; }
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  addEventListener(type, fn) { (this._l[type] || (this._l[type] = [])).push(fn); }
  removeEventListener(type, fn) { const a = this._l[type] || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); }
  dispatchEvent(event) { for (const fn of [...(this._l[event.type] || [])]) fn(event); return true; }
  get nextSibling() {
    const parent = this.parentNode;
    if (!parent) return null;
    const i = parent.childNodes.indexOf(this);
    return parent.childNodes[i + 1] || null;
  }
}
class FakeText extends FakeNode {
  constructor(doc, value) { super(doc, 3, "#text"); this.nodeValue = String(value); }
  get textContent() { return this.nodeValue; }
  set textContent(value) { this.nodeValue = String(value); }
}
class FakeElement extends FakeNode {
  constructor(doc, tag) {
    super(doc, 1, String(tag).toUpperCase());
    this.tagName = String(tag).toUpperCase();
    this.attributes = new Map();
    this.style = {};
    this.dataset = {};
    this.className = "";
    this.id = "";
    this.value = "";
    this.disabled = false;
  }
  setAttribute(key, value) { this.attributes.set(key, String(value)); if (key === "id") this.id = String(value); }
  getAttribute(key) { return this.attributes.has(key) ? this.attributes.get(key) : null; }
  get textContent() { return this.childNodes.map((c) => (c.nodeValue !== undefined ? c.nodeValue : c.textContent)).join(""); }
  set textContent(value) {
    for (const kid of [...this.childNodes]) kid.parentNode = null;
    this.childNodes = [];
    if (value !== "" && value !== null && value !== undefined) this.appendChild(new FakeText(this.ownerDocument, String(value)));
  }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  matches(selector) {
    const sel = String(selector).trim();
    if (sel.startsWith(".")) return this.className.split(/\s+/).includes(sel.slice(1));
    if (sel.startsWith("#")) return this.id === sel.slice(1);
    return this.tagName === sel.toUpperCase();
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const kid of node.childNodes) {
        if (kid.nodeType !== 1) continue;
        if (kid.matches(selector)) out.push(kid);
        walk(kid);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
class FakeWindow {
  constructor() { this._l = {}; }
  addEventListener(type, fn) { (this._l[type] || (this._l[type] = [])).push(fn); }
  removeEventListener(type, fn) { const a = this._l[type] || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); }
  dispatch(data) { for (const fn of [...(this._l.message || [])]) fn({ data }); }
  get listenerCount() { return (this._l.message || []).length; }
}
class FakeDocument {
  constructor() {
    this.head = new FakeElement(this, "head");
    this.body = new FakeElement(this, "body");
    this.documentElement = this.body;
    this.defaultView = new FakeWindow();
  }
  createElement(tag) {
    const el = new FakeElement(this, tag);
    if (String(tag).toLowerCase() === "iframe") el.contentWindow = { postMessage: (message) => (el.__posted || (el.__posted = [])).push(message) };
    return el;
  }
  createTextNode(value) { return new FakeText(this, value); }
  getElementById(id) {
    return this.head.querySelector("#" + id) || this.body.querySelector("#" + id);
  }
  querySelector(selector) { return this.body.querySelector(selector); }
}

function makeMessage(doc, text) {
  const element = doc.createElement("div");
  element.className = "mes";
  const body = doc.createElement("div");
  body.className = "mes_text";
  body.textContent = text;
  element.append(body);
  doc.body.append(element);
  return element;
}

function fakeTimers() {
  const calls = [];
  const cleared = [];
  let seq = 0;
  return {
    calls,
    cleared,
    setTimeout(fn, ms) { const handle = ++seq; calls.push({ handle, fn, ms }); return handle; },
    clearTimeout(handle) { cleared.push(handle); },
  };
}

function controller(doc, extra = {}) {
  const commands = [];
  const timers = fakeTimers();
  const cards = createCards({
    document: doc,
    runCommand: (command) => { commands.push(command); return Promise.resolve("ok"); },
    timers,
    ...extra,
  });
  return { cards, commands, timers };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const optionSample = [
  "<small>请选择{{user}}的下一步行动：",
  "1️⃣ 追问她的过去",
  "2️⃣ 转身离开",
  "3️⃣ 递上那封信",
  "4️⃣ 沉默地握住她的手",
  "tips: 也可以直接输入自定义行动",
  "</small>",
].join("\n");

const storySample = [
  "<平行故事>",
  "### 另一边",
  "她在雨里等了很久。",
  "### 再一边",
  "他把伞留在了门口。",
  "</平行故事>",
].join("\n");

/* ---------- 解析 ---------- */
test("parseOptions 提取四选项与 tips", () => {
  const parsed = parseOptions(optionSample);
  assert.ok(parsed);
  assert.equal(parsed.options.length, 4);
  assert.deepEqual(parsed.options.map((o) => o.label), ["追问她的过去", "转身离开", "递上那封信", "沉默地握住她的手"]);
  assert.equal(parsed.tips, "也可以直接输入自定义行动");
  const slice = optionSample.slice(parsed.start, parsed.end);
  assert.ok(slice.startsWith("<small>"));
  assert.ok(slice.endsWith("</small>"));
  assert.ok(parsed.title.includes("请选择"));
});

test("parseOptions 拒绝残缺或乱序选项", () => {
  assert.equal(parseOptions("1️⃣ 只有一个"), null);
  assert.equal(parseOptions("选择：\n1️⃣ 甲\n3️⃣ 丙"), null);
  assert.equal(parseOptions("没有选项"), null);
});

test("commandText 去竖线与换行", () => {
  assert.equal(commandText({ label: " 追问 | 她的\n过去 " }), "追问 她的 过去");
});

test("parseParallel 按小标题切段", () => {
  const parsed = parseParallel(storySample);
  assert.ok(parsed);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].title, "另一边");
  assert.ok(parsed.items[0].body.includes("雨里"));
  assert.equal(storySample.slice(parsed.start, parsed.end), storySample);
});

test("parseStatus 读取纯文本状态栏", () => {
  const parsed = parseStatus(["姓名：绫", "|想法：她应该不会来了", "|当前形象：湿透的风衣"].join("\n"));
  assert.ok(parsed);
  assert.equal(parsed.fields.length, 3);
  assert.deepEqual(parsed.fields[0], { key: "姓名", value: "绫" });
  assert.equal(parseStatus("普通叙述，没有字段"), null);
});

test("parseApps 抓取围栏并分类", () => {
  const statusHtml = FENCE + 'html\n<div id="status-bar">HP 10</div>\n' + FENCE;
  const freeHtml = FENCE + 'html\n<div class="free">自由前端</div>\n' + FENCE;
  const parsed = parseApps(statusHtml + "\n" + freeHtml);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].kind, "status-html");
  assert.equal(parsed[1].kind, "app");
  assert.equal(classifyHtml('<div id="状态">x</div>'), "status-html");
  assert.equal(classifyHtml("<div class=x>y</div>"), "app");
  assert.equal(parseApps("没有围栏").length, 0);
});

test("planCards 去重并按顺序分段", () => {
  const freeHtml = FENCE + 'html\n<div class="free">面板</div>\n' + FENCE;
  const plan = planCards(optionSample + "\n" + storySample + "\n" + freeHtml);
  assert.deepEqual(plan.segments.map((s) => s.kind), ["options", "parallel", "app"]);
  assert.equal(plan.flags.options, true);
  assert.equal(plan.flags.parallel, true);
  assert.equal(plan.flags.app, true);
  for (let i = 1; i < plan.segments.length; i++) assert.ok(plan.segments[i].start >= plan.segments[i - 1].end);
  assert.equal(planCards("纯叙事文本").segments.length, 0);
});

/* ---------- 清洗与沙箱 ---------- */
test("sanitizeHtml 去掉脚本与事件属性", () => {
  const out = sanitizeHtml('<div onclick="x()"><script>alert(1)</scr' + 'ipt><a href="javascript:alert(1)">a</a></div>');
  assert.ok(!/script/i.test(out));
  assert.ok(!/onclick/i.test(out));
  assert.ok(!/javascript:/i.test(out));
  assert.ok(out.includes("<a"));
  const kept = sanitizeHtml("<div><script>1</script></div>", { scripts: true });
  assert.ok(kept.includes("script"));
});

test("appDocument 注入桥接但不放行 same-origin", () => {
  const doc = appDocument('<div id="x">hi</div>', { frameId: "f1" });
  assert.ok(doc.includes("STscript"));
  assert.ok(doc.includes("ny-height"));
  assert.ok(doc.includes(NS));
  assert.ok(doc.includes("runCommand"));
  assert.ok(!doc.includes("allow-same-origin"));
  assert.ok(bridgeScript("f2").includes("f2"));
  assert.ok(cardCss().includes(".ny-cards-opt"));
  assert.ok(cardCss().includes(".ny-cards-frame"));
});

/* ---------- 隐藏原文 ---------- */
test("concealRanges 只抹掉卡片覆盖的区间", () => {
  const doc = new FakeDocument();
  const host = doc.createElement("div");
  host.textContent = "前言 " + optionSample + " 后记";
  const plan = planCards(host.textContent);
  const parsed = plan.segments[0];
  const anchors = concealRanges(host, [{ start: parsed.start, end: parsed.end }]);
  assert.equal(anchors.length, 1);
  assert.equal(host.textContent, "前言  后记");
});

/* ---------- 渲染与交互 ---------- */
test("render 生成四选项卡片并隐藏原始代码", () => {
  const doc = new FakeDocument();
  const element = makeMessage(doc, optionSample);
  const { cards } = controller(doc);
  const state = cards.render(element);
  assert.ok(state);
  assert.equal(element.querySelectorAll(".ny-cards-root").length, 1);
  const buttons = element.querySelectorAll(".ny-cards-opt");
  assert.equal(buttons.length, 4);
  assert.equal(buttons[0].textContent, "1️⃣ 追问她的过去");
  assert.ok(element.querySelector(".ny-cards-tips").textContent.includes("自定义行动"));
  const host = element.querySelector(".mes_text");
  assert.equal(rawTextOf(host), "");
  assert.equal(textNodesOf(host).filter((node) => node.parentNode && node.parentNode.className === "mes_text").map((node) => String(node.nodeValue ?? "")).join(""), "");
  assert.ok(!host.textContent.includes("<small>"));
  assert.ok(host.textContent.includes("追问她的过去"));
  assert.equal(cards.size, 1);
});

test("点击选项写入 sendas 并延时 trigger", async () => {
  const doc = new FakeDocument();
  const element = makeMessage(doc, optionSample);
  const { cards, commands, timers } = controller(doc);
  cards.render(element);
  const buttons = element.querySelectorAll(".ny-cards-opt");
  buttons[1].dispatchEvent({ type: "click", preventDefault() {} });
  await flush();
  assert.equal(commands.length, 1);
  assert.equal(commands[0], "/sendas name=Ny compact=true 转身离开");
  assert.equal(buttons.every((b) => b.disabled), true);
  assert.equal(buttons[1].className, "ny-cards-opt is-chosen");
  assert.equal(buttons[0].className, "ny-cards-opt is-dim");
  assert.equal(element.querySelector(".ny-cards-done").textContent, "⚓ 世界线的分支已经选定");
  assert.equal(element.querySelector(".ny-cards-tips").style.display, "none");
  assert.equal(timers.calls.length, 1);
  assert.equal(timers.calls[0].ms, 500);
  timers.calls[0].fn();
  await flush();
  assert.deepEqual(commands, ["/sendas name=Ny compact=true 转身离开", "/trigger"]);
});

test("fill 模式只回填输入框", async () => {
  const doc = new FakeDocument();
  const element = makeMessage(doc, optionSample);
  const { cards, commands, timers } = controller(doc, { mode: "fill" });
  cards.render(element);
  element.querySelectorAll(".ny-cards-opt")[2].dispatchEvent({ type: "click", preventDefault() {} });
  await flush();
  assert.deepEqual(commands, ["/setinput 递上那封信"]);
  assert.equal(element.querySelector(".ny-cards-done").textContent, "✏️ 已填入输入框");
  assert.equal(timers.calls.length, 0);
});

test("重复渲染与重复点击幂等", async () => {
  const doc = new FakeDocument();
  const element = makeMessage(doc, optionSample);
  const { cards, commands } = controller(doc);
  cards.render(element);
  cards.render(element);
  assert.equal(element.querySelectorAll(".ny-cards-root").length, 1);
  const buttons = element.querySelectorAll(".ny-cards-opt");
  buttons[0].dispatchEvent({ type: "click", preventDefault() {} });
  buttons[2].dispatchEvent({ type: "click", preventDefault() {} });
  await flush();
  assert.equal(commands.length, 1);
  assert.equal(commands[0], "/sendas name=Ny compact=true 追问她的过去");
});

test("执行失败回滚选中态并可重试", async () => {
  const doc = new FakeDocument();
  const element = makeMessage(doc, optionSample);
  let fail = true;
  const commands = [];
  const cards = createCards({
    document: doc,
    timers: fakeTimers(),
    runCommand: (command) => { commands.push(command); return fail ? Promise.reject(new Error("宿主拒绝")) : Promise.resolve("ok"); },
  });
  cards.render(element);
  const buttons = element.querySelectorAll(".ny-cards-opt");
  buttons[0].dispatchEvent({ type: "click", preventDefault() {} });
  await flush();
  assert.equal(buttons[0].disabled, false);
  assert.equal(element.querySelector(".ny-cards-done").textContent, "宿主拒绝");
  fail = false;
  buttons[0].dispatchEvent({ type: "click", preventDefault() {} });
  await flush();
  assert.deepEqual(commands, ["/sendas name=Ny compact=true 追问她的过去", "/sendas name=Ny compact=true 追问她的过去"]);
  assert.equal(buttons[0].className, "ny-cards-opt is-chosen");
});

test("切换聊天 cleanup 清空卡片并取消定时器", async () => {
  const doc = new FakeDocument();
  const element = makeMessage(doc, optionSample);
  const { cards, commands, timers } = controller(doc);
  cards.render(element);
  element.querySelectorAll(".ny-cards-opt")[0].dispatchEvent({ type: "click", preventDefault() {} });
  await flush();
  const pending = timers.calls[0];
  assert.equal(cards.cleanup(), 1);
  assert.equal(element.querySelectorAll(".ny-cards-root").length, 0);
  assert.equal(timers.cleared.length, 1);
  pending.fn();
  await flush();
  assert.deepEqual(commands, ["/sendas name=Ny compact=true 追问她的过去"]);
  assert.equal(cards.size, 0);
  assert.equal(doc.defaultView.listenerCount, 0);
});

test("状态栏与平行故事渲染为卡片", () => {
  const doc = new FakeDocument();
  const element = makeMessage(doc, ["姓名：绫", "|想法：她应该不会来了", "|当前形象：湿透的风衣"].join("\n") + "\n" + storySample);
  const { cards } = controller(doc);
  cards.render(element);
  assert.equal(element.querySelectorAll(".ny-cards-status").length, 1);
  assert.equal(element.querySelector(".ny-cards-status").querySelectorAll("dt").length, 3);
  const story = element.querySelector(".ny-cards-story");
  assert.equal(story.querySelectorAll("h4").length, 2);
  assert.ok(story.querySelectorAll("p")[0].textContent.includes("雨里"));
});

test("围栏 HTML 进沙箱 iframe 并回报高度", async () => {
  const doc = new FakeDocument();
  const html = FENCE + 'html\n<div id="status-bar">HP 10</div>\n' + FENCE;
  const element = makeMessage(doc, html);
  const { cards } = controller(doc);
  cards.render(element);
  const frame = element.querySelector("iframe");
  assert.ok(frame);
  assert.ok(frame.getAttribute("sandbox").includes("allow-scripts"));
  assert.ok(!frame.getAttribute("sandbox").includes("allow-same-origin"));
  const docHtml = frame.getAttribute("srcdoc");
  assert.ok(docHtml.includes("STscript"));
  assert.ok(docHtml.includes("status-bar"));
  assert.ok(!element.querySelector(".mes_text").textContent.includes("<div"));
  const frameId = frame.__nyFrameId;
  doc.defaultView.dispatch({ source: NS, type: "ny-height", frame: frameId, height: 240 });
  assert.equal(frame.style.height, "240px");
  doc.defaultView.dispatch({ source: NS, type: "runCommand", frame: frameId, id: 7, command: "/sendas name=Ny hi" });
  await flush();
  const reply = (frame.__posted || []).find((message) => message.type === "commandResult");
  assert.ok(reply);
  assert.equal(reply.id, 7);
  assert.equal(reply.source, HOST_NS);
});

test("共享控制器与 hooks 形状", () => {
  resetCards();
  const doc = new FakeDocument();
  const element = makeMessage(doc, optionSample);
  // 共享控制器没有 document，这里只验证渲染入口存在且 hooks 形状符合 context.js 约定
  assert.equal(typeof hooks.render, "function");
  assert.equal(typeof hooks.cleanup, "function");
  const cards = getCards({ document: doc, runCommand: () => Promise.resolve("ok") });
  assert.ok(cards.render(element));
  assert.equal(cleanup(element), 1);
  assert.equal(renderCards(element, { text: optionSample }, { document: doc, runCommand: () => Promise.resolve("ok") }) !== undefined, true);
  resetCards();
});


test("默认执行器经 host.st 回退到 TT.getContext，且 options.st 优先", async () => {
  const savedTT = globalThis.TT;
  const savedST = globalThis.SillyTavern;
  const calls = [];
  const ctx = {
    executeSlashCommandsWithOptions(command, options) { calls.push({ command, options, self: this }); return Promise.resolve(); },
  };
  delete globalThis.SillyTavern;
  globalThis.TT = { getContext: () => ctx };
  try {
    const doc = new FakeDocument();
    const element = makeMessage(doc, optionSample);
    const cards = createCards({ document: doc, timers: fakeTimers() });
    cards.render(element);
    element.querySelectorAll(".ny-cards-opt")[0].dispatchEvent({ type: "click", preventDefault() {} });
    await flush();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].command, "/sendas name=Ny compact=true 追问她的过去");
    assert.equal(calls[0].self, ctx);
    assert.equal(calls[0].options.quiet, "true");
    cards.cleanup();
    // options.st 显式注入时优先于全局 TT
    const own = [];
    const ownCtx = { executeSlashCommands(command) { own.push(command); return Promise.resolve(); } };
    const custom = createCards({ document: doc, timers: fakeTimers(), st: () => ownCtx });
    const second = makeMessage(doc, optionSample);
    custom.render(second);
    second.querySelectorAll(".ny-cards-opt")[1].dispatchEvent({ type: "click", preventDefault() {} });
    await flush();
    assert.deepEqual(own, ["/sendas name=Ny compact=true 转身离开"]);
    assert.equal(calls.length, 1);
    custom.cleanup();
  } finally {
    delete globalThis.TT;
    if (savedTT !== undefined) globalThis.TT = savedTT;
    if (savedST !== undefined) globalThis.SillyTavern = savedST;
  }
});
/* ---------- 宿主正则分工 ---------- */
const presetPath = "presets/Ny-Claude-1.6.8_SogonSigon.json";

test("isHostRenderRule 只认卡片相关规则", () => {
  assert.ok(isHostRenderRule({ scriptName: "Ny-4个选项沉浸式互动（需小白x渲染)" }));
  assert.ok(isHostRenderRule({ scriptName: "Ny-4个选项点击输入" }));
  assert.ok(isHostRenderRule({ scriptName: "Ny-去除之前的四个选项" }));
  assert.equal(isHostRenderRule({ scriptName: "Ny-越狱结构辅助" }), null);
  assert.equal(isHostRenderRule({}), null);
});

test("planHostRules 关闭被接管的规则且不动其它规则", () => {
  const preset = JSON.parse(fs.readFileSync(presetPath, "utf8"));
  const before = structuredClone(preset);
  const report = planHostRules(preset);
  const rules = preset.extensions.regex_scripts;
  assert.equal(rules.length, before.extensions.regex_scripts.length);
  const immersive = rules.find((r) => /^Ny-4个选项沉浸式互动/.test(r.scriptName));
  assert.equal(immersive.disabled, true);
  assert.ok(report.disabled.length >= 3);
  assert.ok(report.kept.some((name) => name === "Ny-越狱结构辅助"));
  const jail = rules.find((r) => r.scriptName === "Ny-越狱结构辅助");
  assert.equal(jail.disabled, before.extensions.regex_scripts.find((r) => r.scriptName === "Ny-越狱结构辅助").disabled);
  const split = splitHostRules(rules);
  assert.ok(split.capabilities.includes("options"));
  assert.ok(split.host.some((rule) => rule.scriptName === "Ny-越狱结构辅助"));
});

test("planHostRules 允许逐项退回宿主规则", () => {
  const preset = JSON.parse(fs.readFileSync(presetPath, "utf8"));
  const fill = preset.extensions.regex_scripts.find((r) => /^Ny-4个选项点击输入/.test(r.scriptName));
  const wasDisabled = fill.disabled;
  planHostRules(preset, { enabled: { fill: false } });
  assert.equal(fill.disabled, wasDisabled);
});
