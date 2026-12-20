import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as rt from "../src/runtime.js";
import * as lwb from "../src/lwb.js";

const load = (file) => JSON.parse(fs.readFileSync("presets/" + file, "utf8").replace(/^\uFEFF/, ""));
const claude = load("Ny-Claude-1.6.8_SogonSigon.json");
const gemini = load("Ny-Gemini-1.4.5_SogonSigon_1.json");

const SIGON = "[summary]S[/summary][Matrix]M[/Matrix][WritingStyle]W[/WritingStyle][剧情建议]P[/剧情建议]";
const SOGON_A = "[summary]SS[/summary][角色补丁]CP[/角色补丁]";
const SOGON_B = "[状态贴片]ST[/状态贴片][关系进展]RP[/关系进展]";
const ARCHIVE = "[世界观全书]书[/世界观全书][同人角色卡集]卡[/同人角色卡集][标签]标[/标签]";

function makeCtx() {
  return {
    name1: "甲",
    name2: "乙",
    chat: [{ is_user: true, mes: "你好" }, { is_user: false, mes: "回应" }],
    chatMetadata: {},
    saves: 0,
    saveMetadata() { this.saves += 1; },
  };
}

const flatTasks = (preset) => preset.prompt_order.flatMap((g) => (g && g.xiaobai_ext ? g.xiaobai_ext.scheduledTasks : []));
const byName = (preset, name) => flatTasks(preset).find((t) => t.name === name);

test("compileTasks 读取两份预设的原生周期", () => {
  const c = rt.compileTasks(claude);
  assert.deepEqual([c.sigon.interval, c.sogon.interval, c.archive.interval], [20, 20, 25]);
  assert.equal(c.sigon.timing, "any_message");
  assert.equal(c.sogon.timing, "any_message");
  assert.equal(c.sigon.floorType, "all");
  assert.equal(c.sigon.enabled, true);
  assert.equal(c.sigon.buttonName, "NY-Sigon");
  assert.equal(c.sogon.buttonName, "NY-Sogon");
  assert.equal(c.archive.buttonName, "NY-档案馆");
  assert.equal(c.archive.enabled, true);
  assert.ok(c.sigon.scaffold.length > 0, "应带出 scaffold 模板");
  assert.ok(c.sigon.scaffold.every((b) => typeof b.text === "string" && typeof b.role === "string"));
  const g = rt.compileTasks(gemini);
  assert.deepEqual([g.sigon.interval, g.sogon.interval, g.archive.interval], [10, 11, 25]);
  assert.ok(g.other.some((x) => x.name.indexOf("小白x") >= 0), "Gemini 的小白x 任务应归入 other");
  assert.ok(g.other.every((x) => typeof x.interval === "number" && typeof x.timing === "string"));
  assert.equal(c.other.length, 0, "Claude 预设没有多余任务");
});

test("compileTasks 支持面板覆盖且不污染原件", () => {
  const before = JSON.stringify(claude);
  const t = rt.compileTasks(claude, { sigon: { enabled: false, interval: 7 }, archive: { interval: 0 } });
  assert.equal(t.sigon.enabled, false);
  assert.equal(t.sigon.interval, 7);
  assert.equal(t.archive.interval, 0);
  assert.equal(t.sogon.interval, 20);
  assert.equal(t.sogon.enabled, true);
  const byTaskName = rt.compileTasks(claude, { "NY-Sogon主程序": { enabled: false } });
  assert.equal(byTaskName.sogon.enabled, false);
  assert.equal(JSON.stringify(claude), before, "compileTasks 不得修改原件");
});

test("applyTasks 返回副本，写回 interval/disabled，且从不执行 commands", () => {
  const preset = JSON.parse(JSON.stringify(claude));
  const list = preset.prompt_order[0].xiaobai_ext.scheduledTasks;
  list.push({
    id: "evil",
    name: "evil task",
    interval: 1,
    floorType: "all",
    triggerTiming: "any_message",
    disabled: false,
    commands: "globalThis.__nyExecuted = true;",
    x: { LittleWhiteBox: { tpl: { scaffold: [{ role: "user", text: "x" }] } } },
  });
  const before = JSON.stringify(preset);
  globalThis.__nyExecuted = false;
  const applied = rt.applyTasks(preset, { sigon: { interval: 3, enabled: false }, sogon: { enabled: false } });
  assert.equal(JSON.stringify(preset), before, "原件必须保持字节不变");
  assert.notEqual(applied, preset);
  assert.equal(byName(applied, "NY-Sigon主程序").interval, 3);
  assert.equal(byName(applied, "NY-Sigon主程序").disabled, true);
  assert.equal(byName(applied, "NY-Sogon主程序").disabled, true);
  assert.equal(byName(applied, "NY-Sogon主程序").interval, 20, "未覆盖的 interval 保持不变");
  assert.equal(byName(preset, "NY-Sigon主程序").interval, 20);
  assert.equal(byName(applied, "NY-Sigon").disabled, false);
  assert.equal(globalThis.__nyExecuted, false);
  rt.compileTasks(preset);
  rt.applyTasks(preset, { sigon: { interval: 1 } });
  assert.equal(globalThis.__nyExecuted, false, "commands 永不执行");
});

test("compileTasks 映射原件 LittleWhiteBox 声明式字段（两份预设）", () => {
  for (const preset of [claude, gemini]) {
    const isGemini = preset === gemini;
    const c = rt.compileTasks(preset);
    for (const role of ["sigon", "sogon", "archive"]) {
      const e = c[role];
      assert.ok(e.clean && Array.isArray(e.clean.anchors) && e.clean.anchors.includes("</think>"), role + " clean");
      assert.ok(e.extractRegex && e.extractRegex.startsWith("/") && e.extractRegex.endsWith("/g"), role + " extractRegex");
      assert.ok(e.gen && typeof e.gen === "object", role + " gen");
      if (role !== "archive") assert.ok(Object.prototype.hasOwnProperty.call(e.gen, "temperature"), role + " gen 含 temperature");
      assert.equal(e.gen.temperature, role === "archive" ? undefined : 0, role + " 采样 0 值保留");
      assert.equal(e.api.stream, true, role + " api");
      assert.ok(e.userPref && typeof e.userPref === "object", role + " userPref");
      assert.equal(e.userPref.enabled, role === "sogon" ? false : true, role + " userPref.enabled");
      assert.equal(e.specialIndex, 2, role + " specialIndex");
      assert.equal(e.specialRoleType, "user", role + " specialRoleType");
      assert.equal(e.historyDepth, role === "archive" ? 50 : 30, role + " historyDepth");
      assert.equal(typeof e.includeWorldInfo, "boolean", role + " includeWorldInfo");
      assert.ok(Array.isArray(e.scaffold) && e.scaffold.length >= 7, role + " scaffold");
    }
    assert.equal(c.sigon.autoEnabled, isGemini ? undefined : false, "Gemini Sigon 原件没有 autoEnabled，不伪造；Claude 为 false");
    assert.equal(c.sogon.autoEnabled, false, "Gemini Sogon/档案馆 autoEnabled=false 只记录");
    assert.deepEqual(c.archive.outputWhitelist, ["世界观", "main_char", "support_chars", "主线剧情", "支线剧情", "当前主线进度", "设定偏离与修正"]);
    assert.ok(c.archive.archiveCall && c.archive.archiveCall.entries && c.archive.archiveCall.entries["世界观"], "archiveCall 读取");
  }
  const c = rt.compileTasks(claude);
  assert.equal(c.sigon.autoEnabled, false, "Claude 原件 autoEnabled=false 只记录，不改面板默认开关");
  assert.equal(c.sogon.includeWorldInfo, true, "Claude Sogon 原件 includeWorldInfo=true 如实读取");
  assert.equal(c.sigon.includeWorldInfo, false);
  assert.equal(c.archive.includeWorldInfo, false, "档案馆原件不注入世界书");
  assert.equal(c.sigon.enabled, true, "开关仍由插件面板 enabled 控制");
  assert.equal(c.sogon.api.model, "gemini-3.1-pro-preview");
  assert.equal(c.sogon.api.provider, "openai");
  assert.equal(c.sigon.api.provider, "st");
});

test("cleanLwb：思维锚点截断、blockTags 成对/自闭合、HTML 注释、锚点优先于同名正文", () => {
  const cfg = { anchors: ["</think>"], blockTags: ["statusblock", "options", "other"], stripComments: true };
  assert.equal(lwb.cleanLwb("草稿</think>正文<!-- 秘密 --><statusblock>状态</statusblock>尾<options>甲</options>终", cfg), "正文尾终");
  assert.equal(lwb.cleanLwb("a<options/>b<OTHER>c</other>d", cfg), "abd", "自闭合与大小写/嵌套成对都要删");
  assert.equal(lwb.cleanLwb("无锚点<options>选项</options>保留", cfg), "无锚点保留");
  assert.equal(lwb.cleanLwb("正文", cfg), "正文");
  assert.equal(lwb.cleanLwb("</thought>保留</think>删掉", cfg), "删掉", "只截断实际配置的锚点");
  assert.ok(lwb.cleanLwb("多锚点</think>一</end>二", { anchors: ["</end>", "</think>"] }) === "一</end>二", "取最早命中处截断");
});

test("parseTagsWith：原件 extractRegex 抽取、同名合并保序、clean 后处理", () => {
  const entry = rt.compileTasks(claude).sogon;
  const text = "[summary]甲[/summary]中间[summary]乙[/summary]<thought>草稿</think>[角色补丁]**加粗**内容[/角色补丁]";
  const tags = rt.parseTagsWith(text, entry);
  assert.equal(tags.summary, "甲\n乙");
  assert.equal(tags["角色补丁"], "加粗内容", "cleanText 仍去 Markdown 强调");
  assert.deepEqual(Object.keys(tags), ["summary", "角色补丁"], "键序保持出现顺序");
  const custom = rt.parseTagsWith("<A>一</A><A>二<B>三</B></A>", { extractRegex: "/<([A-Z]+)>([\\s\\S]*?)<\\/\\1>/g", clean: { anchors: [], blockTags: ["B"], stripComments: false } });
  assert.deepEqual(custom, { A: "一\n二" });
  const bad = rt.parseTagsWith("[summary]仍可解析[/summary]", { extractRegex: "/(未闭合", clean: null });
  assert.equal(bad.summary, "仍可解析", "非法正则回退默认抽取");
  assert.deepEqual(rt.parseTags("[summary]旧接口[/summary]"), { summary: "旧接口" });
});

test("buildMessages 经 runTask：特殊历史段、speaker 名称与 historyDepth、不含旧互动文本尾巴", async () => {
  const ctx = makeCtx();
  ctx.chat = [
    { is_user: true, mes: "第1条" },
    { is_user: false, mes: "第2条<statusblock>隐藏</statusblock>正文" },
    { is_user: true, mes: "第3条", name: "阿甲" },
    { is_user: false, mes: "第4条</think>最终" },
  ];
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const entry = tasks.sigon;
  const calls = [];
  const generate = async (req) => { calls.push(req); return SIGON; };
  await rt.runTask(ctx, "Ny-Claude", tasks, "sigon", { generate, floor: 4, now: 1 });
  const msgs = calls[0].messages;
  assert.equal(msgs.length, entry.scaffold.length + 1, "scaffold 块 + specialIndex 历史段");
  assert.equal(msgs[entry.specialIndex].role, "user");
  const hist = msgs[entry.specialIndex].text;
  for (const line of ["第1条", "第2条", "正文", "阿甲：", "第3条", "最终"]) assert.ok(hist.includes(line), line + " 应在历史段中");
  assert.ok(!hist.includes("隐藏") && !hist.includes("草稿"), "blockTags 隐藏状态与 think 锚点之前的内容不进历史");
  assert.ok(hist.includes("乙："), "无 name 的角色用 name2");
  assert.ok(hist.includes("甲："), "无 name 的用户用 name1");
  assert.ok(!JSON.stringify(msgs).includes("【用户】"), "有 specialIndex 时不再追加旧尾巴（旧尾巴由【用户】段落标识；scaffold 自带的 <互动文本> 字样不算）");
  const depth3 = rt.compileTasks(claude);
  depth3.sigon.historyDepth = 2;
  const calls2 = [];
  await rt.runTask(ctx, "Ny-Claude", depth3, "sigon", { generate: async (req) => { calls2.push(req); return SIGON; }, floor: 4, now: 2 });
  const h2 = calls2[0].messages[entry.specialIndex].text;
  assert.ok(h2.includes("阿甲") && h2.includes("最终") && !h2.includes("第1条"), "historyDepth 只取末 N 条");
  assert.equal(calls2[0].messages[0].text, msgs[0].text, "scaffold 内容与宏替换一致");
  const custom = rt.compileTasks(claude);
  custom.sigon.historyDepth = 3;
  const calls3 = [];
  await rt.runTask(ctx, "Ny-Claude", custom, "sigon", { generate: async (req) => { calls3.push(req); return SIGON; }, floor: 4, now: 3 });
  assert.ok(calls3[0].messages[entry.specialIndex].text.includes("第2条"), "historyDepth=3 包含倒数第三条");
});

test("userPref：enabled 且有正文才注入、insertAt 定位、空 text 只留前后缀、关闭时无影响", async () => {
  const ctx = makeCtx();
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const entry = tasks.sigon;
  assert.equal(entry.userPref.enabled, true);
  assert.ok(entry.userPref.before.includes("<user_preference>"));
  let last = null;
  const generate = async (req) => { last = req; return SIGON; };
  await rt.runTask(ctx, "Ny-Claude", tasks, "sogon", { generate, floor: 2, now: 1 });
  assert.ok(!JSON.stringify(last.messages).includes("<user_preference>"), "Sogon userPref.enabled=false 不注入");
  // 改原件模板配置为测试夹具：text 填内容并确认插入位置在 specialIndex 之前
  const fixture = rt.compileTasks(claude);
  fixture.sigon.userPref = { enabled: true, role: "user", before: "<pref>", after: "</pref>", insertAt: 1, text: "偏好内容" };
  await rt.runTask(ctx, "Ny-Claude", fixture, "sigon", { generate, floor: 2, now: 2 });
  const msgs = last.messages;
  assert.equal(msgs.length, entry.scaffold.length + 2, "scaffold + 历史段 + 偏好段");
  assert.equal(msgs[1].text, "<pref>偏好内容</pref>");
  assert.equal(msgs[1].role, "user");
  fixture.sigon.userPref.enabled = false;
  await rt.runTask(ctx, "Ny-Claude", fixture, "sigon", { generate, floor: 2, now: 3 });
  assert.ok(!JSON.stringify(last.messages).includes("<pref>"));
  fixture.sigon.userPref = { enabled: true, before: "前缀", after: "后缀", insertAt: 999, text: "   " };
  await rt.runTask(ctx, "Ny-Claude", fixture, "sigon", { generate, floor: 2, now: 4 });
  assert.equal(last.messages.length, entry.scaffold.length + 1, "正文为空（含纯空白）不注入仅含前后缀的噪声段");
  fixture.sigon.userPref = { enabled: true, before: "", after: "", insertAt: 0, text: "" };
  await rt.runTask(ctx, "Ny-Claude", fixture, "sigon", { generate, floor: 2, now: 5 });
  assert.equal(last.messages.length, entry.scaffold.length + 1, "空前后缀与空 text 不产生空段");
});

test("runTask 透传 gen 采样参数与 api（保留 0 值），toHostRequest 展开为宿主顶层请求", async () => {
  const ctx = makeCtx();
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const calls = [];
  const generate = async (req) => { calls.push(req); return req.role === "sogon" ? SOGON_A : SIGON; };
  await rt.runTask(ctx, "Ny-Claude", tasks, "sigon", { generate, floor: 2, now: 1 });
  await rt.runTask(ctx, "Ny-Claude", tasks, "sogon", { generate, floor: 2, now: 1 });
  const s = calls[0];
  assert.equal(s.temperature, 0);
  assert.equal(s.top_p, 0);
  assert.equal(s.top_k, 0);
  assert.equal(s.presence_penalty, 0);
  assert.equal(s.frequency_penalty, 0);
  assert.equal(s.api.provider, "st");
  assert.ok(Array.isArray(s.messages) && s.messages.length > 0);
  const sg = calls.find((c) => c.role === "sogon");
  assert.equal(sg.model, "gemini-3.1-pro-preview", "api.model 提升为顶层 model");
  assert.equal(sg.api.url, "https://sunlea.de/v1");
  assert.equal(sg.api.provider, "openai");
  assert.equal(sg.temperature, 0, "多轮续写请求同样带采样参数");
  const hostReq = rt.toHostRequest(s);
  assert.ok(Array.isArray(hostReq.messages));
  assert.equal(hostReq.temperature, 0);
  assert.equal(hostReq.top_k, 0);
  assert.ok(!("gen" in hostReq), "宿主不收到 gen 包装");
  assert.equal(hostReq.api.provider, "st");
  assert.equal(rt.toHostRequest(sg).model, "gemini-3.1-pro-preview");
  const archive = rt.compileTasks(claude).archive;
  const archCalls = [];
  await rt.runTask(ctx, "Ny-Claude", rt.compileTasks(claude), "archive", { generate: async (req) => { archCalls.push(req); return ARCHIVE; }, floor: 2, now: 1 });
  assert.deepEqual(archive.gen, {}, "archive gen 原件为空对象");
  assert.equal(archCalls[0].temperature, undefined, "archive 未配置采样参数时不伪造 0");
});

test("archive：outputWhitelist 额外字段写回寄存器，但七槽位/基线 archive 渲染保持", async () => {
  const ctx = makeCtx();
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const raw = "[世界观全书]书[/世界观全书][标签]标[/标签][main_char]主角甲[/main_char][主线剧情]启程[/主线剧情][未授权字段]应被忽略[/未授权字段]";
  const out = await rt.runTask(ctx, "Ny-Claude", tasks, "archive", { generate: async () => raw, floor: 2, now: 1 });
  assert.equal(out.tags["世界观全书"], "书");
  assert.equal(out.tags["标签"], "标");
  assert.equal(out.tags["未授权字段"], undefined, "白名单外标签不写入 picked");
  const bag = ctx.chatMetadata.nyRuntime.presets["Ny-Claude"].vars["NY-档案馆主程序"];
  assert.equal(bag["main_char"], "主角甲");
  assert.equal(bag["主线剧情"], "启程");
  assert.equal(bag["未授权字段"], undefined);
  const view = rt.readRuntime(ctx, "Ny-Claude", tasks);
  assert.ok(view.archive.includes("[标签]"));
  assert.equal(view.slots.length, 7);
  assert.ok(!view.archive.includes("unused"));
  assert.equal(view.state.roles.archive.tags["main_char"], "主角甲", "额外白名单字段写回状态，但 slots 仍只取核心七槽");
});

test("planRuns 楼层间隔、间隔开关与重生成", () => {
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const empty = rt.emptyState("Ny-Claude");
  assert.deepEqual(rt.planRuns(empty, tasks, { floor: 0, role: "assistant", kind: "message" }), ["sigon", "sogon", "archive"]);
  const s = { v: 1, preset: "", roles: { sigon: { lastFloor: 0 } }, floors: {}, vars: {} };
  assert.ok(!rt.planRuns(s, tasks, { floor: 19, role: "assistant", kind: "message" }).includes("sigon"));
  assert.ok(rt.planRuns(s, tasks, { floor: 20, role: "assistant", kind: "message" }).includes("sigon"));
  const same = { v: 1, preset: "", roles: { sigon: { lastFloor: 20 } }, floors: {}, vars: {} };
  assert.ok(!rt.planRuns(same, tasks, { floor: 20, role: "assistant", kind: "message" }).includes("sigon"), "同楼层重复事件必须幂等");
  assert.ok(rt.planRuns(same, tasks, { floor: 20, role: "assistant", kind: "message", regenerate: true }).includes("sigon"), "重生成允许同楼层重跑");
  const zero = rt.compileTasks(claude, { sigon: { enabled: true, interval: 0 }, sogon: { enabled: true }, archive: { enabled: true } });
  assert.ok(rt.planRuns(same, zero, { floor: 21, role: "assistant", kind: "message" }).includes("sigon"), "interval=0 每个新楼层运行");
  assert.ok(!rt.planRuns(same, zero, { floor: 20, role: "assistant", kind: "message" }).includes("sigon"));
  assert.deepEqual(rt.planRuns(empty, tasks, { floor: 1, role: "assistant", kind: "chat_changed" }), [], "普通事件不触发 chat_changed 任务");
  const off = rt.compileTasks(claude, { sogon: { enabled: false } });
  assert.ok(!rt.planRuns(empty, off, { floor: 0, role: "assistant", kind: "message" }).includes("sogon"), "开关关闭后不运行");
  assert.ok(rt.planRuns(same, tasks, { floor: 20, kind: "manual" }).includes("sigon"), "手动触发绕过间隔");
});

test("parseTags 剔除思维块并渲染七个字段", () => {
  const text = "前言<think>[summary]忽略[/summary]</think>[summary]主线推进[/summary]\n[Matrix]A=1[/Matrix]\n[WritingStyle]冷静[/WritingStyle]\n[剧情建议]让角色X登场[/剧情建议]";
  const tags = rt.parseTags(text);
  assert.equal(tags.summary, "主线推进");
  assert.equal(tags.Matrix, "A=1");
  assert.equal(tags["剧情建议"], "让角色X登场");
  const all = rt.renderAll(tags, rt.SPECS.sigon);
  assert.ok(all.includes("[summary]") && all.includes("[剧情建议]"));
  assert.ok(!all.includes("角色补丁"));
  assert.deepEqual(rt.parseTags("没有标签"), {});
});

test("runTask 生产七个字段、多轮补全并跨轮持久化", async () => {
  const ctx = makeCtx();
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const calls = [];
  const generate = async (req) => {
    calls.push(req);
    if (req.role === "sigon") return SIGON;
    if (req.role === "sogon") return req.round === 1 ? SOGON_A : SOGON_B;
    return ARCHIVE;
  };
  const s = await rt.runTask(ctx, "Ny-Claude", tasks, "sigon", { generate, floor: 2, now: 1 });
  assert.equal(s.rounds, 1);
  assert.equal(s.tags.summary, "S");
  assert.equal(s.saved, true);
  const g = await rt.runTask(ctx, "Ny-Claude", tasks, "sogon", { generate, floor: 2, now: 1 });
  assert.equal(g.rounds, 2, "Sogon 缺 [关系进展] 时应补一轮");
  const sogonCalls = calls.filter((c) => c.role === "sogon");
  assert.equal(sogonCalls.length, 2);
  assert.ok(sogonCalls[1].messages[sogonCalls[1].messages.length - 1].text.includes("关系进展"));
  const a = await rt.runTask(ctx, "Ny-Claude", tasks, "archive", { generate, floor: 2, now: 1 });
  assert.equal(a.tags["标签"], "标");
  const view = rt.readRuntime(ctx, "Ny-Claude", tasks);
  assert.equal(view.slots.length, 7);
  assert.deepEqual(view.slots, ["S", "SS", "P", "W", "CP", "ST", "RP"]);
  assert.ok(view.archive.includes("[标签]"));
  assert.equal(ctx.saves, 3);
  await rt.runTask(ctx, "Ny-Claude", tasks, "sigon", { generate, floor: 2, now: 2 });
  const again = rt.readRuntime(ctx, "Ny-Claude", tasks);
  assert.equal(again.slots[0], "S", "同楼层重跑不累加");
  assert.equal(Object.keys(again.state.floors.sigon).length, 1, "同楼层只保留一条快照");
});

test("runTask 在生成器缺席或被禁用时安全返回", async () => {
  const ctx = makeCtx();
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  assert.deepEqual(await rt.runTask(ctx, "Ny-Claude", tasks, "sigon", {}), { role: "sigon", floor: 0, skipped: "no-generator" });
  const off = rt.compileTasks(claude, { sigon: { enabled: false, buttonEnabled: false } });
  assert.equal(await rt.runTask(ctx, "Ny-Claude", off, "sigon", { generate: async () => SIGON }), null);
  assert.equal(await rt.runTask(ctx, "Ny-Claude", tasks, "nope", { generate: async () => "" }), null);
});

test("跨聊天、跨预设隔离", async () => {
  const a = makeCtx();
  const b = makeCtx();
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const generate = async () => SIGON;
  await rt.runTask(a, "Ny-Claude", tasks, "sigon", { generate, floor: 1 });
  assert.deepEqual(rt.readRuntime(b, "Ny-Claude", tasks).slots.slice(0, 4), ["", "", "", ""], "另一个聊天不得读到本聊天状态");
  assert.deepEqual(rt.readRuntime(a, "Ny-Gemini", tasks).slots.slice(0, 4), ["", "", "", ""], "同聊天不同预设互不污染");
  assert.equal(rt.readRuntime(a, "Ny-Claude", tasks).slots[0], "S");
  assert.equal(rt.stateKey("c1", "Ny"), rt.stateKey("c1", "Ny"));
  assert.notEqual(rt.stateKey("c1", "Ny"), rt.stateKey("c2", "Ny"));
  assert.notEqual(rt.stateKey("c1", "Ny"), rt.stateKey("c1", "Ny2"));
});

test("禁用角色清空字段，历史标签回退", () => {
  const ctx = makeCtx();
  ctx.chat.push({ is_user: false, mes: "[Sigon.summary]历史摘要[/Sigon.summary][Sogon.角色补丁]旧补丁[/Sogon.角色补丁]" });
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const before = rt.readRuntime(ctx, "Ny-Claude", tasks);
  assert.equal(before.slots[0], "历史摘要");
  assert.equal(before.slots[4], "旧补丁");
  const off = rt.compileTasks(claude, { sigon: { enabled: false } });
  const after = rt.readRuntime(ctx, "Ny-Claude", off);
  assert.equal(after.slots[0], "", "禁用后该角色字段为空");
  assert.equal(after.slots[4], "旧补丁");
});

test("变量扁平化与 xbgetvar 替换", async () => {
  const ctx = makeCtx();
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  await rt.runTask(ctx, "Ny-Claude", tasks, "sigon", { generate: async () => SIGON, floor: 1 });
  const state = rt.loadState(ctx, "Ny-Claude");
  const vars = rt.flattenVars(state, tasks);
  assert.equal(vars["NY-Sigon主程序.summary"], "S");
  assert.ok(vars["NY-Sigon.All"].includes("[summary]"));
  assert.equal(rt.substituteVars("{{xbgetvar::NY-Sigon主程序.summary}}", vars), "S");
  assert.equal(rt.substituteVars("{{xbgetvar::缺失}}", vars), "{{xbgetvar::缺失}}");
  assert.ok(rt.substituteVars("{{xbgetvar::NY-Sigon.}}", vars).includes("summary"));
  const off = rt.compileTasks(claude, { sigon: { enabled: false } });
  assert.equal(rt.flattenVars(state, off)["NY-Sigon主程序.summary"], undefined);
});

test("registerRuntime 事件驱动、幂等与释放", async () => {
  const handlers = new Map();
  const bus = {
    on(name, handler) { handlers.set(name, (handlers.get(name) || []).concat(handler)); },
    removeListener(name, handler) { handlers.set(name, (handlers.get(name) || []).filter((h) => h !== handler)); },
  };
  const ctx = makeCtx();
  ctx.eventSource = bus;
  ctx.eventTypes = { MESSAGE_SENT: "message_sent", MESSAGE_RECEIVED: "message_received", GENERATION_ENDED: "generation_ended", CHAT_CHANGED: "chat_changed" };
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const seen = [];
  const generate = async (req) => { seen.push(req.role); return req.role === "archive" ? ARCHIVE : req.role === "sogon" ? SOGON_A : SIGON; };
  const api = rt.registerRuntime(() => ctx, { profile: () => tasks, generate, name: () => "Ny-Claude" });
  const fire = (name) => { const list = handlers.get(name) || []; for (const h of list) h(); };
  const settle = async () => { let prev = -1; for (let i = 0; i < 60; i += 1) { if (seen.length === prev) return; prev = seen.length; await new Promise((r) => setTimeout(r, 10)); } };
  fire("message_sent");
  await settle();
  assert.ok(seen.length >= 3, "首轮应触发三个角色");
  const first = seen.length;
  fire("message_sent");
  await settle();
  assert.equal(seen.length, first, "同楼层重复事件不重复生成");
  assert.ok(seen.includes("sigon") && seen.includes("sogon") && seen.includes("archive"));
  api.dispose();
  assert.equal((handlers.get("message_sent") || []).length, 0, "释放后不残留监听");
  fire("message_sent");
  await settle();
  assert.equal(seen.length, first, "释放后不再生成");
});

test("registerRuntime 重生成：同楼层内容变化后重跑，内容不变则不动", async () => {
  const handlers = new Map();
  const bus = { on(n, h) { handlers.set(n, (handlers.get(n) || []).concat(h)); }, removeListener() {} };
  const ctx = makeCtx();
  ctx.eventSource = bus;
  ctx.eventTypes = { MESSAGE_SENT: "message_sent" };
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const seen = [];
  const generate = async (req) => { seen.push(req.role); return req.role === "archive" ? ARCHIVE : req.role === "sogon" ? SOGON_A : SIGON; };
  const api = rt.registerRuntime(() => ctx, { profile: () => tasks, generate, name: () => "Ny-Claude" });
  const fire = () => { for (const h of handlers.get("message_sent") || []) h(); };
  const settle = async () => { let prev = -1; for (let i = 0; i < 60; i += 1) { if (seen.length === prev) return; prev = seen.length; await new Promise((r) => setTimeout(r, 10)); } };
  fire();
  await settle();
  const first = seen.length;
  assert.ok(first >= 3);
  fire();
  await settle();
  assert.equal(seen.length, first, "内容不变不重跑");
  ctx.chat[ctx.chat.length - 1].mes = "回应（已重生成）";
  fire();
  await settle();
  assert.equal(seen.length, first * 2, "同楼层内容变化触发重生成");
  api.dispose();
});

test("registerRuntime 预设名守卫", async () => {
  const handlers = new Map();
  const bus = { on(n, h) { handlers.set(n, (handlers.get(n) || []).concat(h)); }, removeListener() {} };
  const ctx = makeCtx();
  ctx.eventSource = bus;
  ctx.eventTypes = { MESSAGE_SENT: "message_sent" };
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  let count = 0;
  const api = rt.registerRuntime(() => ctx, { profile: () => tasks, generate: async () => { count += 1; return SIGON; }, name: () => "Claude 默认预设" });
  for (const h of handlers.get("message_sent") || []) h();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(count, 0, "非 Ny 预设不触发");
  api.dispose();
});

test("legacy v1 状态可读", () => {
  const ctx = makeCtx();
  ctx.chatMetadata.nyRuntime = { v: 1, preset: "Ny-Claude", roles: {}, floors: {}, vars: { "NY-Sigon主程序": { summary: "旧" } } };
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  assert.equal(rt.readRuntime(ctx, "Ny-Claude", tasks).slots[0], "旧");
  assert.equal(rt.readRuntime(ctx, "Ny-Gemini", tasks).slots[0], "");
});

test("registerRuntime 在 TT 形态下经宿主解析选中名，并保留 options.name 优先与空值回退", async () => {
  const handlers = new Map();
  const bus = {
    on(name, handler) { handlers.set(name, (handlers.get(name) || []).concat(handler)); },
    removeListener(name, handler) { handlers.set(name, (handlers.get(name) || []).filter((h) => h !== handler)); },
  };
  const manager = { getSelectedPresetName: () => "Ny-TT" };
  const ctx = makeCtx();
  ctx.main_api = "textgenerationwebui";
  ctx.getPresetManager = (kind) => (kind === "textgenerationwebui" ? manager : null);
  ctx.eventSource = bus;
  ctx.eventTypes = { MESSAGE_SENT: "message_sent" };
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const fire = () => { for (const h of handlers.get("message_sent") || []) h(); };
  const settle = async (arr) => { let prev = -1; for (let i = 0; i < 80; i += 1) { if (arr.length === prev) return; prev = arr.length; await new Promise((r) => setTimeout(r, 10)); } };

  const guarded = [];
  const seen = [];
  const api = rt.registerRuntime(() => ctx, {
    profile: () => tasks,
    generate: async (req) => { seen.push(req.role); return SIGON; },
    guard: (name) => { guarded.push(name); return /ny/i.test(name); },
  });
  fire();
  await settle(seen);
  assert.deepEqual(guarded, ["Ny-TT"], "应从 TT 的 textgenerationwebui 管理器取得选中名");
  assert.ok(seen.includes("sigon") && seen.includes("sogon") && seen.includes("archive"), "Ny-TT 命中守卫后应触发任务");
  assert.ok(rt.readRuntime(ctx, "Ny-TT", tasks).slots[0], "运行态应持久化在解析出的预设名之下");
  api.dispose();

  const explicit = [];
  let count = 0;
  const apiName = rt.registerRuntime(() => ctx, {
    profile: () => tasks,
    generate: async () => { count += 1; return SIGON; },
    name: () => "Claude 默认预设",
    guard: (name) => { explicit.push(name); return /ny/i.test(name); },
  });
  fire();
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(explicit, ["Claude 默认预设"], "options.name 优先于管理器选中名");
  assert.equal(count, 0, "显式非 Ny 名称不触发任务");
  apiName.dispose();

  const fallbackGuard = [];
  const fallbackSeen = [];
  const fresh = makeCtx();
  fresh.main_api = "textgenerationwebui";
  fresh.getPresetManager = ctx.getPresetManager;
  fresh.eventSource = bus;
  fresh.eventTypes = { MESSAGE_SENT: "message_sent" };
  const apiFallback = rt.registerRuntime(() => fresh, {
    profile: () => tasks,
    generate: async (req) => { fallbackSeen.push(req.role); return SIGON; },
    name: () => "",
    guard: (name) => { fallbackGuard.push(name); return /ny/i.test(name); },
  });
  fire();
  await settle(fallbackSeen);
  assert.deepEqual(fallbackGuard, ["Ny-TT"], "options.name 返回空串时回退到管理器选中名");
  assert.ok(fallbackSeen.includes("sigon"), "回退后 Ny-TT 应触发任务");
  apiFallback.dispose();
});

// ── 0.7.0 P0：任务状态机 / 手动运行 / 取消 / 防重入 / 历史 ─────────────────────

test("runTask 记录状态/输出/历史，清空历史不抹掉最近输出", async () => {
  const ctx = makeCtx(); rt.resetTaskBoard(ctx);
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  let seen;
  const res = await rt.runTask(ctx, "Ny-Manual", tasks, "sigon", { generate: async (req) => { seen = req; return SIGON; }, floor: 2, now: 100 });
  assert.equal(res.status, "ok");
  assert.ok(seen.signal && typeof seen.signal.aborted === "boolean", "生成请求应带 AbortSignal");
  const st = rt.getTaskStatus("sigon", ctx);
  assert.equal(st.status, "ok"); assert.equal(st.id, res.runId);
  assert.equal(st.output.text, res.all); assert.deepEqual(st.output.tags, res.tags);
  assert.equal(st.history.length, 1); assert.equal(st.history[0].status, "ok"); assert.equal(st.history[0].rounds, 1);
  assert.equal(st.startedAt > 0, true); assert.equal(st.endedAt >= st.startedAt, true);
  rt.clearTaskHistory("sigon", ctx);
  assert.equal(rt.getTaskHistory("sigon", ctx).length, 0);
  assert.equal(rt.getTaskStatus("sigon", ctx).status, "ok");
  assert.equal(rt.getTaskStatus("sigon", ctx).output.text, res.all, "清空历史不应丢失最近输出");
  assert.equal(rt.listTaskStatuses(ctx).length, 3);
});

test("force 绕过间隔但保留同角色防重入，完成后可再次手动运行", async () => {
  const ctx = makeCtx(); rt.resetTaskBoard(ctx);
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  let release; const gate = new Promise((r) => { release = r; });
  let calls = 0; const SOGON_ALL = SOGON_A + SOGON_B;
  const generate = async () => { calls += 1; if (calls === 1) await gate; return SOGON_ALL; };
  const p1 = rt.runTask(ctx, "Ny-Manual", tasks, "sogon", { generate, force: true, floor: 1 });
  assert.equal(rt.getTaskStatus("sogon", ctx).status, "running");
  assert.equal(calls, 1);
  const replay = await rt.runTask(ctx, "Ny-Manual", tasks, "sogon", { generate, force: true, floor: 2 });
  assert.equal(replay.skipped, "running"); assert.equal(calls, 1, "防重入：第二次调用不得启动新的生成");
  release();
  const done = await p1;
  assert.equal(done.status, "ok"); assert.equal(done.tags.summary, "SS");
  const st = rt.getTaskStatus("sogon", ctx);
  assert.equal(st.status, "ok"); assert.equal(st.rounds, 1); assert.equal(st.history.length, 1);
  const again = await rt.runTask(ctx, "Ny-Manual", tasks, "sogon", { generate, force: true, floor: 2 });
  assert.equal(again.status, "ok"); assert.equal(calls, 2, "完成后可再次手动运行（force 不受间隔限制）");
  assert.equal(rt.getTaskStatus("sogon", ctx).history.length, 2);
});

test("取消任务：立即 abort、迟到结果按 runId 丢弃、可马上重新运行", async () => {
  const ctx = makeCtx(); rt.resetTaskBoard(ctx);
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  let releaseFirst; const gate = new Promise((r) => { releaseFirst = r; });
  let calls = 0; let firstSignal;
  const generate = async (req) => { calls += 1; if (calls === 1) { firstSignal = req.signal; await gate; return "[summary]迟到[/summary][剧情建议]迟到[/剧情建议]"; } return SIGON; };
  const p1 = rt.runTask(ctx, "Ny-Cancel", tasks, "sigon", { generate, floor: 1 });
  assert.equal(rt.getTaskStatus("sigon", ctx).status, "running");
  assert.equal(rt.cancelTask("sigon", ctx), true);
  assert.equal(firstSignal.aborted, true, "取消应立即 abort 传给生成器的信号");
  const r1 = await p1;
  assert.equal(r1.status, "cancelled"); assert.equal(r1.cancelled, true);
  let st = rt.getTaskStatus("sigon", ctx);
  assert.equal(st.status, "cancelled"); assert.equal(st.output, null); assert.equal(rt.loadState(ctx, "Ny-Cancel").vars["NY-Sigon主程序"], undefined, "取消不得写入任务变量");
  const rs = await rt.runTask(ctx, "Ny-Cancel", tasks, "sigon", { generate, floor: 1 });
  assert.equal(rs.status, "ok");
  releaseFirst(); await new Promise((r) => setTimeout(r, 15));
  assert.equal(calls, 2);
  st = rt.getTaskStatus("sigon", ctx);
  assert.equal(st.status, "ok"); assert.equal(st.id, rs.runId); assert.equal(st.output.text, rs.all, "迟到的旧结果不得覆盖新运行输出");
  assert.equal(st.output.text.includes("迟到"), false);
  assert.equal(st.history.map((h) => h.status).join(","), "cancelled,ok");
  assert.equal(rt.getTaskHistory("sigon", ctx)[0].error, null, "取消不是失败：error 保持 null，由 status=cancelled 表达");
  assert.equal(rt.cancelTask("sigon", ctx), false, "无在途任务时取消失败而非抛错");
});

test("外部 AbortSignal 联动取消；生成失败记录 error 并保留上次成功输出", async () => {
  const ctx = makeCtx(); rt.resetTaskBoard(ctx);
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  let mode = "ok";
  const generate = async () => { if (mode === "fail") throw Error("模拟摘要失败"); return SIGON; };
  const ok = await rt.runTask(ctx, "Ny-Err", tasks, "sigon", { generate, floor: 1 });
  assert.equal(ok.status, "ok");
  mode = "fail";
  const bad = await rt.runTask(ctx, "Ny-Err", tasks, "sigon", { generate, floor: 2 });
  assert.equal(bad.status, "error"); assert.match(bad.error, /模拟摘要失败/);
  let st = rt.getTaskStatus("sigon", ctx);
  assert.equal(st.status, "error"); assert.match(st.error, /模拟摘要失败/);
  assert.equal(st.output.text, ok.all, "失败时保留上次成功输出供对照");
  assert.equal(st.history.map((h) => h.status).join(","), "ok,error");
  const external = new AbortController();
  let seenSignal;
  const p = rt.runTask(ctx, "Ny-Err", tasks, "sogon", { generate: (req) => { seenSignal = req.signal; return new Promise(() => {}); }, floor: 3, signal: external.signal });
  assert.equal(rt.getTaskStatus("sogon", ctx).status, "running");
  external.abort();
  const r = await p;
  assert.equal(r.status, "cancelled"); assert.equal(seenSignal.aborted, true);
  assert.equal(rt.getTaskStatus("sogon", ctx).status, "cancelled");
});

test("registerRuntime 控制器：runManual 绕过禁用/间隔，带守卫、订阅、历史与释放", async () => {
  const ctx = makeCtx(); rt.resetTaskBoard(ctx);
  const tasks = rt.compileTasks(claude, { sigon: { enabled: false, interval: 0 } });
  let calls = 0; let seenChars = "";
  const api = rt.registerRuntime(() => ctx, { profile: () => tasks, generate: async (req) => { calls += 1; seenChars = req.messages.map((m) => m.text).join("\n"); return SIGON; }, name: () => "Ny-Claude" });
  api.subscribe(() => {});
  assert.deepEqual(api.available(), ["sigon", "sogon", "archive"]);
  let notes = 0; const unsub = api.subscribe(() => { notes += 1; });
  const res = await api.runManual("sigon");
  assert.equal(res.status, "ok"); assert.equal(calls, 1);
  assert.equal(api.status("sigon").status, "ok"); assert.equal(api.statuses().find((r) => r.role === "sigon").output.text, res.all);
  assert.equal(api.history("sigon").length, 1); assert.ok(notes >= 2, "运行开始与完成都应通知订阅者");
  assert.equal(seenChars.includes("互动文本"), true, "真实预设 scaffold 被用于手动运行");
  unsub();
  api.clearHistory("sigon"); assert.equal(api.history("sigon").length, 0);
  assert.deepEqual(await api.runManual("nope"), { role: "nope", skipped: "no-task" });
  assert.equal(api.cancel("sigon"), false);
  api.dispose();

  const ctx2 = makeCtx(); rt.resetTaskBoard(ctx2);
  const noProfile = rt.registerRuntime(() => ctx2, { profile: () => null, generate: async () => SIGON, name: () => "Ny-Claude" });
  assert.deepEqual(await noProfile.runManual("sigon"), { role: "sigon", skipped: "no-profile" });
  noProfile.dispose();
  const other = rt.registerRuntime(() => ctx2, { profile: () => tasks, generate: async () => SIGON, name: () => "Other" });
  assert.deepEqual(await other.runManual("sigon"), { role: "sigon", skipped: "guard" });
  other.dispose();
});

test("registerRuntime 对每次返回新包装对象的 getContext 仍以稳定 boardKey 记录状态", async () => {
  const backing = makeCtx();
  let calls = 0;
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const api = rt.registerRuntime(() => { calls += 1; return { ...backing }; }, { profile: () => tasks, generate: async () => SIGON, name: () => "Ny-Claude" });
  let notes = 0;
  const stop = api.subscribe(() => { notes += 1; });
  const res = await api.runManual("sigon");
  assert.ok(calls >= 2, "getContext 被多次调用且每次返回新对象");
  assert.equal(res.status, "ok");
  assert.equal(api.status("sigon").status, "ok", "状态查询必须命中运行写入的同一任务板");
  assert.equal(api.statuses().find((r) => r.role === "sigon").output.text, res.all);
  assert.ok(notes >= 2, "开始与完成通知到达订阅者");
  stop();
  api.dispose();
});

test("registerRuntime 切换聊天或预设后任务板和历史彼此隔离", async () => {
  rt.resetAllTaskBoards();
  const backing = makeCtx(); let chatId = "chat-A"; let preset = "Ny-Alpha";
  const tasks = rt.compileTasks(claude, { sigon: { enabled: true }, sogon: { enabled: true }, archive: { enabled: true } });
  const api = rt.registerRuntime(() => ({ ...backing, chatId }), { profile: () => tasks, generate: async () => SIGON, name: () => preset });
  let notes = 0; const stop = api.subscribe(() => { notes += 1; });
  const a = await api.runManual("sigon");
  assert.equal(a.status, "ok"); assert.equal(api.status("sigon").status, "ok"); assert.equal(api.history("sigon").length, 1);
  chatId = "chat-B"; let s = api.status("sigon");
  assert.equal(s.status, "idle"); assert.equal(s.output, null); assert.equal(api.history("sigon").length, 0);
  const before = notes; await api.runManual("sigon");
  assert.equal(api.status("sigon").status, "ok"); assert.equal(api.history("sigon").length, 1); assert.ok(notes > before);
  chatId = "chat-A";
  assert.equal(api.status("sigon").status, "ok"); assert.equal(api.history("sigon").length, 1); assert.equal(api.status("sigon").output.text, a.all);
  chatId = "chat-B"; preset = "Ny-Beta";
  assert.equal(api.status("sigon").status, "idle"); assert.equal(api.history("sigon").length, 0);
  preset = "Ny-Alpha";
  assert.equal(api.status("sigon").status, "ok"); assert.equal(api.history("sigon").length, 1);
  stop(); api.dispose(); rt.resetAllTaskBoards();
});

test("runTask 与 registerRuntime 将 null/undefined/空白响应记为可读错误而不写入槽位", async () => {
  rt.resetAllTaskBoards(); const tasks = rt.compileTasks(claude);
  for (const value of [null, undefined, "   "]) {
    const ctx = makeCtx();
    const api = rt.registerRuntime(() => ctx, { profile: () => tasks, generate: async () => value, name: () => "Ny-Alpha" });
    const res = await api.runManual("sigon");
    assert.equal(res.status, "error"); assert.match(res.error, /生成器返回空响应/);
    assert.equal(api.status("sigon").status, "error"); assert.equal(api.status("sigon").output, null); assert.equal(api.history("sigon")[0].status, "error");
    assert.deepEqual(rt.readRuntime(ctx, "Ny-Alpha", tasks).slots, ["", "", "", "", "", "", ""]);
    api.dispose(); rt.resetAllTaskBoards();
  }
});

test('原件 autoEnabled=false 仅禁自动调度；手动入口及显式启用仍工作', () => {
  const native = rt.compileTasks(claude);
  assert.deepEqual(['sigon','sogon','archive'].map(k => native[k].auto), [false,false,false]);
  assert.deepEqual(rt.planRuns(rt.emptyState('Ny-Claude'), native, {floor:0,role:'assistant',kind:'message'}), []);
  assert.deepEqual(rt.planRuns(rt.emptyState('Ny-Claude'), native, {floor:0,role:'assistant',kind:'manual'}), ['sigon','sogon','archive']);
  const enabled = rt.compileTasks(claude,{sigon:{enabled:true},sogon:{enabled:true},archive:{enabled:true}});
  assert.deepEqual(['sigon','sogon','archive'].map(k => enabled[k].auto), [true,true,true]);
  assert.deepEqual(rt.planRuns(rt.emptyState('Ny-Claude'), enabled, {floor:0,role:'assistant',kind:'message'}), ['sigon','sogon','archive']);
});

test('saveOutput 合并多轮字段并刷新最近输出；无标签文本不污染状态', async () => {
  const ctx = makeCtx(); const tasks = rt.compileTasks(claude,{sogon:{enabled:true}});
  let n = 0; const api = rt.registerRuntime(() => ({...ctx, chatMetadata:ctx.chatMetadata}), {profile:()=>tasks, name:()=> 'Ny-Claude', generate:async()=> { n++; return SOGON_A; }});
  const first = await api.runManual('sogon');
  assert.equal(first.status,'ok'); assert.equal(first.partial,true); assert.match(first.notice,/分析未完全完成至\[关系进展\]/);
  assert.equal(api.status('sogon').partial,true); assert.match(api.status('sogon').output.text,/SS/);
  assert.equal(first.rounds,3,'三轮均缺少最终字段时保存部分结果，并明确标记未完全完成'); assert.equal(n,3);
  const saved = api.saveOutput('sogon', SOGON_B + '[summary]人工修订摘要[/summary][角色补丁]人工修订补丁[/角色补丁][状态贴片]新状态[/状态贴片][关系进展]新关系[/关系进展]');
  assert.equal(saved.ok,true); assert.equal(api.status('sogon').status,'ok'); assert.equal(api.status('sogon').partial,false);
  const view = rt.readRuntime(ctx,'Ny-Claude',tasks);   const joined = view.slots.join('\n'); assert.ok(view.slots[1].includes('人工修订摘要')); assert.ok(joined.includes('人工修订补丁')); assert.ok(joined.includes('新状态')); assert.ok(joined.includes('新关系'));
  const before = JSON.stringify(rt.readRuntime(ctx,'Ny-Claude',tasks).slots.concat(rt.readRuntime(ctx,'Ny-Claude',tasks).archive));
  const bad = api.saveOutput('sogon','没有槽位标签的自由文本，不应覆盖已经保存的结果。');
  assert.equal(bad.ok,false); assert.match(bad.error,/没有找到可保存的标签/);
  const after = JSON.stringify(rt.readRuntime(ctx,'Ny-Claude',tasks).slots.concat(rt.readRuntime(ctx,'Ny-Claude',tasks).archive)); assert.equal(after,before);
  assert.equal(api.history('sogon').length,1,'保存修订不篡改运行历史条数');
  api.dispose(); rt.resetAllTaskBoards();
});

