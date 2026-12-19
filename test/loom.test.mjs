import {test} from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULTS, apply, attach, configure, coverage, createLoom, dumpStore, fingerprint, floorsOf, fitBudget,
  getLoom, isStale, loadStore, packBudget, planLevels, promptFor, resetLoom, segmentsOf, setGenerator, sigOf,
} from "../src/loom.js";

const ai = (text) => ({ role: "assistant", content: text });
const usr = (text) => ({ role: "user", content: text });
const chat6 = [
  usr("开场"),
  ai("第一段一"), ai("第一段二"), ai("第一段三"),
  usr("追问"),
  ai("第二段一"), ai("第二段二"), ai("第二段三"),
];
const clone = (chat) => chat.map(m => ({ ...m }));
const mockGen = (log) => async (prompt, meta) => {
  log.push({ level: meta.level, id: meta.segmentId ?? meta.node?.id ?? "", prompt });
  return "摘要-L" + meta.level + "-" + (meta.segmentId ?? (meta.node && meta.node.id) ?? "x") + "：" + String(prompt).slice(0, 12);
};

function host(opts) {
  const o = opts || {};
  resetLoom();
  configure({ levels: 1, keepLastAi: 1, coverageMin: 0.6, ...(o.loom || {}) });
  const log = [];
  setGenerator(mockGen(log));
  const ctx = {
    presetName: o.name || "Ny",
    chatId: o.chatId || "chat-1",
    extensionSettings: { nyPreset: { applied: { [o.name || "Ny"]: { mode: "preset", budget: 400, ...(o.profile || {}) } } } },
  };
  return { log, ctx, loom: getLoom() };
}

test("floors and segments normalize both message shapes", () => {
  const floors = floorsOf([{ mes: "甲", is_user: true }, { mes: "乙" }, { content: [{ type: "text", text: "丙" }] }, { content: "" }]);
  assert.equal(floors.length, 3);
  assert.deepEqual(floors.map(f => f.kind), ["user", "ai", "ai"]);
  assert.equal(floors[2].text, "丙");
  const segs = segmentsOf(floors);
  assert.equal(segs.length, 1);
  assert.equal(segs[0].count, 2);
  assert.equal(segmentsOf(floorsOf(chat6)).length, 2);
});

test("level-1 summaries inject and trim covered floors", async () => {
  const log = [];
  const loom = createLoom({ generate: mockGen(log), opts: { levels: 1, keepLastAi: 1, coverageMin: 0.6 } });
  const r = await loom.run(chat6, { chatId: "c1", presetName: "Ny · A" });
  assert.ok(r.includes("<前情提要>") && r.includes("</前情提要>"));
  assert.ok(r.includes("摘要-L1-1") && r.includes("摘要-L1-2"));
  const d = await loom.analyze(chat6, { chatId: "c1", presetName: "Ny · A" });
  assert.equal(d.level, 1);
  assert.equal(d.fallback, null);
  assert.equal(d.total, 6);
  assert.equal(d.covered, 5, "tail AI floor stays raw");
  assert.deepEqual(d.keep.map(f => f.text), ["开场", "第二段三"]);
  assert.equal(log.length, 2, "one summary per segment");
  assert.ok(log.every(x => x.level === 1));
});

test("cache reuses segments; only drifted segment regenerates", async () => {
  const log = [];
  const loom = createLoom({ generate: mockGen(log), opts: { levels: 1, keepLastAi: 0 } });
  await loom.analyze(chat6, { chatId: "c1", presetName: "A" });
  assert.equal(log.length, 2);
  const firstSeg = loom._store.get(loom.keyOf("c1", "A")).l1.get(1);
  await loom.analyze(chat6, { chatId: "c1", presetName: "A" });
  assert.equal(log.length, 2, "unchanged chat reuses summaries");
  const longer = chat6.concat([ai("续写新楼层")]);
  const d = await loom.analyze(longer, { chatId: "c1", presetName: "A" });
  assert.equal(log.length, 3, "only the extended segment regenerates");
  const bucket = loom._store.get(loom.keyOf("c1", "A"));
  assert.equal(bucket.l1.get(1), firstSeg, "untouched segment keeps its summary object");
  assert.ok(d.covered >= 1);
  assert.equal(d.total, 7);
  loom.invalidate("c1", "A");
  assert.equal(loom._store.size, 0);
});

test("level-2 merges segment summaries", async () => {
  const log = [];
  const loom = createLoom({ generate: mockGen(log), opts: { levels: 2, mergeEvery: 1, keepLastAi: 0 } });
  const d = await loom.analyze(chat6, { chatId: "c2", presetName: "A" });
  assert.equal(d.level, 2);
  assert.equal(d.fallback, null);
  assert.ok(d.text.includes("摘要-L2-L2-0"));
  assert.deepEqual(log.filter(x => x.level === 2).length, 2, "one stage summary per single-segment group");
  const plan = planLevels(segmentsOf(floorsOf(chat6)), { levels: 2, mergeEvery: 1 });
  assert.equal(plan.l2.length, 2);
  assert.deepEqual(plan.l2[0].children, [1]);
});

test("level-3 needs full L2 coverage", async () => {
  const log = [];
  const loom = createLoom({ generate: mockGen(log), opts: { levels: 3, mergeEvery: 1, l2Every: 1, keepLastAi: 0 } });
  const d = await loom.analyze(chat6, { chatId: "c3", presetName: "A" });
  assert.equal(d.level, 3);
  assert.ok(d.text.includes("摘要-L3-L3-0"));
  assert.equal(d.covered, 6);
  assert.equal(log.filter(x => x.level === 3).length, 2);
  const partial = createLoom({
    generate: async (p, m) => (m.level === 3 ? "" : "s" + m.level + String(m.segmentId ?? (m.node && m.node.id))),
    opts: { levels: 3, mergeEvery: 1, l2Every: 1, keepLastAi: 0 },
  });
  const d2 = await partial.analyze(chat6, { chatId: "c3b", presetName: "A" });
  assert.equal(d2.level, 2, "missing L3 node falls back to L2 text");
});

test("insufficient coverage keeps raw history", async () => {
  const loom = createLoom({
    generate: async (p, m) => (m.segmentId === 2 ? "" : "只有第一段"),
    opts: { levels: 1, keepLastAi: 1, coverageMin: 0.8 },
  });
  const d = await loom.analyze(chat6, { chatId: "c4", presetName: "A" });
  assert.equal(d.fallback, "keep_raw");
  assert.ok(d.ratio < 0.8);
  assert.equal(d.trimmed.length, 0);
  assert.equal(await loom.run(chat6, { chatId: "c4", presetName: "A" }), null);
  const none = createLoom({ generate: async () => "", opts: { keepLastAi: 1 } });
  assert.equal(await none.run(chat6, { chatId: "c5", presetName: "A" }), null);
});

test("budget clamps summary body", async () => {
  const long = "很长的摘要".repeat(200);
  const one = [usr("开场"), ai(long), usr("追问")];
  const loom = createLoom({ generate: async () => long, opts: { levels: 1, keepLastAi: 0, budget: 40 } });
  const d = await loom.analyze(one, { chatId: "c6", presetName: "A" });
  assert.equal(d.level, 1);
  assert.equal(d.partial, true, "single oversized summary only yields a preview");
  assert.equal(d.fallback, "keep_raw", "a truncated summary cannot justify trimming");
  assert.equal(d.trimmed.length, 0);
  assert.ok(Array.from(d.text).length <= 40, "preview within budget: " + Array.from(d.text).length);
  assert.ok(d.text.endsWith("…"));
  assert.equal(await loom.run(one, { chatId: "c6", presetName: "A" }), null);
  assert.equal(fitBudget("abc", 10), "abc");
  assert.equal(Array.from(fitBudget("abcdef", 4)).length, 4);
  const packed = packBudget([{ key: 1, text: "AAAA" }, { key: 2, text: "BBBB" }], 9);
  assert.deepEqual(packed.full.map((x) => x.key), [1, 2]);
  assert.equal(packed.text, "AAAA\nBBBB");
  assert.equal(packBudget([{ key: 1, text: "AAAA" }, { key: 2, text: "BBBB" }], 8).full.length, 1, "no half summary");
  assert.equal(packBudget([], 8).text, "");
});

test("chat isolation keeps separate caches", async () => {
  const log = [];
  const loom = createLoom({ generate: mockGen(log), opts: { levels: 1, keepLastAi: 1 } });
  await loom.analyze(chat6, { chatId: "chat-A", presetName: "A" });
  const afterA = log.length;
  await loom.analyze(chat6, { chatId: "chat-B", presetName: "A" });
  assert.ok(log.length > afterA, "different chat regenerates");
  assert.equal(loom._store.size, 2);
  const before = log.length;
  await loom.analyze(chat6, { chatId: "chat-A", presetName: "A" });
  assert.equal(log.length, before, "chat-A cache untouched by chat-B");
  assert.equal(loom.stats().keys, 2);
});

test("fingerprint and staleness track floor drift", () => {
  const floors = floorsOf(chat6);
  const fp = fingerprint(floors);
  assert.equal(fp, fingerprint(floorsOf(chat6)));
  assert.ok(isStale({ fp: "old" }, floors));
  assert.ok(!isStale({ fp }, floors));
  assert.ok(fp !== fingerprint(floorsOf(chat6.concat([ai("新")]))));
  assert.ok(coverage(new Map([[1, { stale: false }]]), segmentsOf(floors)) > 0);
});

test("prompt and defaults expose contract fields", () => {
  const p = promptFor(1, floorsOf(chat6).slice(1, 2));
  assert.ok(p.includes("[#2 ai]"));
  assert.ok(p.includes("摘要"));
  assert.equal(DEFAULTS.wrapOpen, "<前情提要>");
  assert.ok(promptFor(3, []).includes("全局概览"));
});

test("attach adds a disabled loom script without mutating input", () => {
  const preset = { name: "Ny", prompts: [], extensions: { tavern_helper: { scripts: [{ id: "keep", content: "x" }] } } };
  const out = attach(preset, { type: "script", name: "语境织机", content: "gzip" });
  assert.equal(out.extensions.tavern_helper.scripts.length, 2);
  assert.equal(out.extensions.tavern_helper.scripts[1].enabled, false);
  assert.equal(preset.extensions.tavern_helper.scripts.length, 1, "input untouched");
  const again = attach(out, { type: "script", id: out.extensions.tavern_helper.scripts[1].id, content: "gzip" });
  assert.equal(again.extensions.tavern_helper.scripts.length, 2, "idempotent by id");
  const bare = attach(undefined, undefined);
  assert.equal(bare.extensions.tavern_helper.scripts.length, 1);
});

test("disabled loom and missing generator return null", async () => {
  const off = createLoom({ generate: async () => "x", opts: { enabled: false } });
  assert.equal(await off.run(chat6, { chatId: "z", presetName: "A" }), null);
  const noGen = createLoom({});
  assert.equal(await noGen.run(chat6, { chatId: "z", presetName: "A" }), null);
});

test("store dump/load round-trips without regenerating", async () => {
  const log = [];
  const store = new Map();
  const loom = createLoom({ generate: mockGen(log), store, opts: { levels: 1, keepLastAi: 0 } });
  await loom.analyze(chat6, { chatId: "c9", presetName: "A" });
  const calls = log.length;
  const saved = JSON.parse(JSON.stringify(dumpStore(store)));
  const restored = createLoom({ generate: mockGen(log), store: loadStore(saved), opts: { levels: 1, keepLastAi: 0 } });
  const d = await restored.analyze(chat6, { chatId: "c9", presetName: "A" });
  assert.equal(log.length, calls, "hydrated summaries are reused");
  assert.equal(d.level, 1);
  assert.equal(loadStore(null).size, 0);
  assert.deepEqual(dumpStore(null), {});
});

test("useGenerate swaps the generator at runtime", async () => {
  const loom = createLoom({ opts: { levels: 1, keepLastAi: 0, coverageMin: 0.1 } });
  assert.equal(await loom.run(chat6, { chatId: "u1", presetName: "A" }), null);
  loom.useGenerate(async () => "后期注入的摘要");
  const text = await loom.run(chat6, { chatId: "u1", presetName: "A" });
  assert.ok(text.includes("后期注入的摘要"));
});

test("apply is synchronous: cold cache keeps raw and warms in background", async () => {
  const h = host({});
  setGenerator(async (prompt, meta) => {
    await new Promise(r => setTimeout(r, 5));
    return mockGen(h.log)(prompt, meta);
  });
  const chat = clone(chat6);
  const r = apply(chat, h.ctx);
  assert.equal(r.injected, false);
  assert.equal(r.reason, "keep_raw");
  assert.equal(r.trimmed, 0);
  assert.equal(chat.length, chat6.length, "chat untouched on fallback");
  assert.equal(h.log.length, 0, "no await inside the hook");
  await h.loom.warm(chat6, { chatId: "chat-1", presetName: "Ny" });
  assert.equal(h.log.length, 2, "background generation ran once per segment");
  const warmAgain = await h.loom.warm(chat6, { chatId: "chat-1", presetName: "Ny" });
  assert.equal(warmAgain, null);
  assert.equal(h.log.length, 2, "second warm reuses cache");
  const chat2 = clone(chat6);
  const r2 = apply(chat2, h.ctx);
  assert.equal(r2.injected, true);
  assert.equal(r2.reason, "ok");
  assert.equal(r2.level, 1);
  assert.equal(r2.trimmed, 5);
  assert.equal(chat2.length, 4, "five covered AI floors trimmed, user floor kept, summary inserted");
  assert.equal(chat2[1].role, "system");
  assert.equal(chat2[1].nyLoom, true);
  assert.ok(chat2[1].content.includes("<前情提要>"));
  assert.equal(chat2[2].role, "user", "summary sits before the last user turn");
  assert.equal(chat2[2].content, "追问");
  assert.equal(chat2[0].content, "开场", "keepFirst floor stays raw");
  assert.equal(chat2[3].content, "第二段三", "keepLastAi floor stays raw");
  assert.equal(h.log.length, 2, "cached summaries reused, no regeneration");
});

test("apply respects profile switches and trim:false", async () => {
  const h = host({});
  await h.loom.warm(chat6, { chatId: "chat-1", presetName: "Ny" });
  const off = clone(chat6);
  assert.equal(apply(off, { presetName: "Ny", chatId: "chat-2", extensionSettings: { nyPreset: { applied: { Ny: { mode: "none" } } } } }).reason, "off");
  assert.equal(apply(off, { presetName: "Ny", chatId: "chat-2", extensionSettings: {} }).reason, "no-profile");
  assert.equal(apply(off, { presetName: "Other", chatId: "chat-2", extensionSettings: { nyPreset: { applied: { Ny: { mode: "preset" } } } } }).reason, "no-profile");
  assert.equal(apply([], h.ctx).reason, "no-chat");
  assert.equal(apply(null, h.ctx).reason, "no-chat");
  assert.equal(off.length, chat6.length, "no mutation on skipped branches");
  h.loom.setOpts({ trim: false });
  const keep = clone(chat6);
  const r = apply(keep, h.ctx);
  assert.equal(r.injected, true);
  assert.equal(r.trimmed, 0, "trim:false keeps every floor");
  assert.equal(keep.filter(m => m.nyLoom).length, 1);
  h.loom.setOpts({ trim: DEFAULTS.trim });
});

test("apply budget cap and override argument are tolerated", async () => {
  const h = host({ profile: { budget: 60 } });
  await h.loom.warm(chat6, { chatId: "chat-1", presetName: "Ny" });
  const chat = clone(chat6);
  const r = apply(chat, h.ctx, { anything: true });
  assert.equal(r.injected, true);
  const body = chat.find(m => m.nyLoom).content.replace("<前情提要>\n", "").replace("\n</前情提要>", "");
  assert.ok(Array.from(body).length <= 60, "body respects preset budget: " + Array.from(body).length);
});

test("instance apply is drop-in for index.js library shape", async () => {
  const log = [];
  const loom = createLoom({ generate: mockGen(log), opts: { levels: 1, keepLastAi: 1 } });
  const lib = {
    loomEnabled: true,
    presets: [{ id: "p1", name: "Ny-A.json", budget: 500, localMode: true }],
    selectedId: "p1",
  };
  const ctx = { chatId: "idx-1", presetName: "Ny · Ny-A", extensionSettings: { nyPreset: lib } };
  assert.equal(loom.apply(clone(chat6), ctx).reason, "keep_raw");
  await loom.warm(chat6, { chatId: "idx-1", presetName: "Ny · Ny-A" });
  const chat = clone(chat6);
  const r = loom.apply(chat, ctx);
  assert.equal(r.injected, true);
  assert.equal(r.trimmed, 5);
  assert.ok(chat.find((m) => m.nyLoom).content.includes("摘要-L1"));
  const offCtx = { chatId: "idx-1", presetName: "Ny · Ny-A", extensionSettings: { nyPreset: { ...lib, loomEnabled: false } } };
  assert.equal(loom.apply(clone(chat6), offCtx).reason, "off", "library switch wins over cached summaries");
  const noMode = { chatId: "idx-2", presetName: "Ny · Ny-A", extensionSettings: { nyPreset: { loomEnabled: true, presets: [{ id: "p1", name: "Ny-A.json", localMode: false }], selectedId: "p1" } } };
  assert.equal(loom.apply(clone(chat6), noMode).reason, "off", "localMode:false disables the loom");
});

test("generator failure degrades to keep_raw without losing history", async () => {
  resetLoom();
  configure({ levels: 1, keepLastAi: 1 });
  setGenerator(async () => { throw new Error("模型离线"); });
  const ctx = { presetName: "Ny", chatId: "chat-x", extensionSettings: { nyPreset: { applied: { Ny: { mode: "preset" } } } } };
  const chat = clone(chat6);
  const r = apply(chat, ctx);
  assert.equal(r.injected, false);
  assert.equal(r.reason, "keep_raw");
  await getLoom().warm(chat6, { chatId: "chat-x", presetName: "Ny" });
  assert.equal(apply(clone(chat6), ctx).reason, "keep_raw", "still raw after a failed generation");
  assert.equal(chat.length, chat6.length);
});
test("full-text fingerprint catches same-length edits beyond 32 chars", async () => {
  const base = [usr("开场"), ai("A".repeat(200))];
  const edited = [usr("开场"), ai("A".repeat(60) + "B" + "A".repeat(139))];
  assert.equal(floorsOf(base)[1].text.length, floorsOf(edited)[1].text.length, "same length");
  assert.notEqual(fingerprint(floorsOf(base)), fingerprint(floorsOf(edited)));
  assert.ok(isStale({ fp: fingerprint(floorsOf(base)) }, floorsOf(edited)), "late edit invalidates");
  const log = [];
  const loom = createLoom({ generate: mockGen(log), opts: { levels: 1, keepLastAi: 0 } });
  const meta = { chatId: "fp-1", presetName: "A" };
  await loom.analyze(base, meta);
  assert.equal(log.length, 1);
  const d = await loom.analyze(edited, meta);
  assert.equal(log.length, 2, "edited floor regenerates");
  assert.equal(d.level, 1);
  assert.equal(d.fallback, null);
  assert.ok(log[0].prompt !== log[1].prompt, "regeneration prompt follows the edited floor");
  assert.ok(log[1].prompt.includes("B"), "edited character reaches the generator");
});

test("peek never trims from a stale cache", async () => {
  const log = [];
  const loom = createLoom({ generate: mockGen(log), opts: { levels: 1, keepLastAi: 0 } });
  const meta = { chatId: "st-1", presetName: "A" };
  await loom.analyze(chat6, meta);
  assert.equal(log.length, 2);
  const edited = chat6.map((m, i) => (i === 2 ? ai("第一段二（改写后仍同段）") : { ...m }));
  const d = loom.peek(edited, meta);
  assert.equal(d.level, 1, "the untouched segment is still usable");
  assert.equal(d.covered, 3, "only the fresh segment counts as covered");
  assert.equal(d.trimmed.length, 0, "stale segment never trims");
  assert.equal(d.fallback, "keep_raw", "partial freshness cannot pass the gate");
  const ctx = { chatId: "st-1", presetName: "A", extensionSettings: { nyPreset: { applied: { A: { mode: "preset" } } } } };
  const chat = clone(edited);
  const before = JSON.stringify(chat);
  assert.equal(loom.apply(chat, ctx).injected, false);
  assert.equal(JSON.stringify(chat), before, "chat byte-identical while stale");
  await loom.warm(edited, meta);
  assert.equal(log.length, 3, "only the drifted segment regenerated");
  const chat2 = clone(edited);
  const r2 = loom.apply(chat2, ctx);
  assert.equal(r2.injected, true);
  assert.equal(r2.trimmed, 6, "fully refreshed cache trims every AI floor");
});

test("budget smaller than summary keeps chat byte-identical", async () => {
  const long = "很长的摘要".repeat(300);
  const one = [usr("开场"), ai(long), usr("追问")];
  const loom = createLoom({ generate: async () => long, opts: { levels: 1, keepLastAi: 0, budget: 8 } });
  const ctx = { chatId: "bz-1", presetName: "A", extensionSettings: { nyPreset: { applied: { A: { mode: "preset", budget: 8 } } } } };
  const chat = clone(one);
  const before = JSON.stringify(chat);
  const res = loom.apply(chat, ctx);
  assert.equal(res.injected, false);
  assert.equal(res.trimmed, 0);
  assert.equal(JSON.stringify(chat), before, "原文逐字不变");
  await loom.warm(one, { chatId: "bz-1", presetName: "A" });
  const chat2 = clone(one);
  assert.equal(loom.apply(chat2, ctx).injected, false, "cached but oversized summary still cannot trim");
  assert.equal(JSON.stringify(chat2), before);
  const d = await loom.analyze(one, { chatId: "bz-1", presetName: "A" });
  assert.equal(d.level, 1);
  assert.equal(d.partial, true);
  assert.ok(Array.from(d.text).length <= 8, "preview stays within budget");
  assert.equal(await loom.run(one, { chatId: "bz-1", presetName: "A" }), null);
});

test("budget admits only the first summary and trims exactly its floors", async () => {
  const loom = createLoom({
    generate: async (p, m) => (m.level === 1 && m.segmentId === 2 ? "第二节".repeat(60) : "短摘要"),
    opts: { levels: 1, keepLastAi: 0, budget: 20, coverageMin: 0.1 },
  });
  const meta = { chatId: "bz-2", presetName: "A" };
  await loom.warm(chat6, meta);
  const d = loom.peek(chat6, meta);
  assert.equal(d.level, 1);
  assert.equal(d.entries, 1, "only the summary that fits the budget is trusted");
  assert.equal(d.truncated, true);
  assert.deepEqual(d.trimmed, [1, 2, 3], "trims only the fully included segment");
  assert.equal(d.total, 6);
  const ctx = { chatId: "bz-2", presetName: "A", extensionSettings: { nyPreset: { applied: { A: { mode: "preset", budget: 20, coverageMin: 0.1 } } } } };
  const chat = clone(chat6);
  const res = loom.apply(chat, ctx);
  assert.equal(res.injected, true);
  assert.equal(res.trimmed, 3);
  assert.deepEqual(chat.map((m) => m.content), ["开场", "<前情提要>\n短摘要\n</前情提要>", "追问", "第二段一", "第二段二", "第二段三"]);
});

test("sigOf tracks child summaries", () => {
  const a = sigOf([1, 2], [{ text: "甲" }, { text: "乙" }]);
  assert.equal(a, sigOf([1, 2], [{ text: "甲" }, { text: "乙" }]));
  assert.notEqual(a, sigOf([1, 2], [{ text: "甲" }, { text: "丙" }]));
  assert.notEqual(a, sigOf([1], [{ text: "甲" }]));
});

test("apply resolves the selected preset through resolveManager instead of a hardcoded openai manager", async () => {
  resetLoom();
  configure({ levels: 1, keepLastAi: 1, coverageMin: 0.6 });
  const log = [];
  setGenerator(mockGen(log));
  const seen = [];
  const mkCtx = (extra, names) => ({ chatId: "rm-1", extensionSettings: { nyPreset: { applied: names } }, ...extra });
  const stCtx = mkCtx({
    presetName: "wrong-fallback",
    main_api: "textgenerationwebui",
    getPresetManager(id) {
      seen.push(id);
      if (id === "openai") throw new Error("openai manager not available");
      if (id === "textgenerationwebui") return { getSelectedPresetName: () => "Ny · 双管理器" };
      return null;
    },
  }, { "Ny · 双管理器": { mode: "preset", budget: 400 } });
  await getLoom().warm(chat6, { chatId: "rm-1", presetName: "Ny · 双管理器" });
  assert.equal(log.length, 2);
  const chat1 = clone(chat6);
  const r1 = getLoom().apply(chat1, stCtx);
  assert.equal(r1.injected, true, "ST secondary manager selection drives the profile");
  assert.equal(r1.trimmed, 5);
  assert.ok(!seen.includes("openai"), "hardcoded openai manager must not be queried when main_api is another manager");
  assert.ok(chat1[1].content.includes("摘要-L1-1") && chat1[1].content.includes("摘要-L1-2"));
  assert.equal(chat1[0].content, "开场");
  assert.equal(log.length, 2, "warm after apply reuses the fresh cache");
  // 保留原回退链路：管理器缺失时退回 ctx.presetName
  const fbCtx = mkCtx({ presetName: "Ny · 回退", getPresetManager: () => null }, { "Ny · 回退": { mode: "preset", budget: 400 } });
  await getLoom().warm(chat6, { chatId: "rm-1", presetName: "Ny · 回退" });
  assert.equal(log.length, 4);
  const chat2 = clone(chat6);
  const r2 = getLoom().apply(chat2, fbCtx);
  assert.equal(r2.injected, true, "falls back to ctx.presetName when no manager resolves");
  assert.ok(chat2[1].content.includes("摘要-L1-1："));
  // TT 风格：只有单管理器 presetManager
  const ttCtx = mkCtx({ presetName: "wrong", presetManager: { getSelectedPresetName: () => "Ny · 单管理器" } }, { "Ny · 单管理器": { mode: "preset", budget: 400 } });
  await getLoom().warm(chat6, { chatId: "rm-1", presetName: "Ny · 单管理器" });
  assert.equal(log.length, 6);
  const chat3 = clone(chat6);
  const r3 = getLoom().apply(chat3, ttCtx);
  assert.equal(r3.injected, true, "single-manager host resolves through presetManager");
  assert.ok(chat3[1].content.includes("摘要-L1-2："));
  assert.equal(log.length, 6);
});

test("getLoom hydrates persisted summaries after resetLoom and only fills missing keys", async () => {
  resetLoom();
  configure({ levels: 1, keepLastAi: 1, coverageMin: 0.6 });
  const logA = [];
  setGenerator(mockGen(logA));
  const meta = { chatId: "persist-1", presetName: "Ny" };
  await getLoom().warm(chat6, meta);
  assert.equal(logA.length, 2);
  const disk = JSON.parse(JSON.stringify(dumpStore(getLoom()._store)));
  assert.ok(disk["persist-1::Ny"] && disk["persist-1::Ny"].l1.length === 2);
  const ctxFor = (chatId) => ({ chatId, presetName: "Ny", extensionSettings: { nyPreset: { applied: { Ny: { mode: "preset", budget: 400 } } } } });

  // 新进程模拟：清空单例，仅从持久化产物恢复
  resetLoom();
  const logB = [];
  setGenerator(async () => { logB.push("called"); return "新生成不应被调用"; });
  const restored = getLoom(loadStore(disk));
  const chat1 = clone(chat6);
  const r1 = restored.apply(chat1, ctxFor("persist-1"));
  assert.equal(r1.injected, true, "restored summaries inject without a warm-up round");
  assert.equal(r1.level, 1);
  assert.equal(r1.trimmed, 5);
  assert.equal(logB.length, 0, "no generation happens when the persisted cache is fresh");
  assert.equal(chat1[0].content, "开场");
  assert.equal(chat1[1].role, "system");
  assert.ok(chat1[1].content.includes("摘要-L1-1") && chat1[1].content.includes("摘要-L1-2"));
  assert.equal(chat1.length, 4, "five covered AI floors removed, one summary block inserted");
  const disk2 = JSON.parse(JSON.stringify(dumpStore(restored._store)));

  // 同一进程已有更新的内存条目：hydrate 不得覆盖，只补缺失 key
  resetLoom();
  configure({ levels: 1, keepLastAi: 1, coverageMin: 0.6 });
  const logC = [];
  setGenerator(async (p, m) => { logC.push(m.level); return "内存新版-L" + m.level + "-" + m.segmentId; });
  const mem = getLoom();
  await mem.warm(chat6, meta);
  assert.equal(logC.length, 2);
  const bucketBefore = mem._store.get("persist-1::Ny");
  const hybrid = { ...disk2, "persist-9::Ny": JSON.parse(JSON.stringify(disk2["persist-1::Ny"])) };
  const loaded = loadStore(hybrid);
  assert.equal(getLoom(loaded), mem, "getLoom keeps the existing singleton");
  assert.equal(mem._store.get("persist-1::Ny"), bucketBefore, "existing in-memory bucket stays untouched");
  assert.equal(mem.peek(chat6, meta).text, "内存新版-L1-1\n内存新版-L1-2");
  assert.ok(mem._store.has("persist-9::Ny"), "missing key from persisted store is merged in");
  assert.ok(mem.peek(chat6, { chatId: "persist-9", presetName: "Ny" }).text.includes("摘要-L1-1"));
  const merged = mem._store.get("persist-9::Ny");
  assert.notEqual(merged, loaded.get("persist-9::Ny"), "hydrated bucket is copied, not aliased to the saved Map");
  loaded.get("persist-9::Ny").l1.set(1, { text: "外部篡改", fp: "x", level: 1 });
  assert.ok(mem.peek(chat6, { chatId: "persist-9", presetName: "Ny" }).text.includes("摘要-L1-1"), "mutating the saved Map never leaks into memory");
  const chat9 = clone(chat6);
  const r9 = mem.apply(chat9, ctxFor("persist-9"));
  assert.equal(r9.injected, true);
  assert.equal(r9.trimmed, 5);
  assert.ok(chat9[1].content.includes("摘要-L1-1") && chat9[1].content.includes("摘要-L1-2"));
  assert.equal(logC.length, 2, "hydrated summaries are reused without regeneration");
  const chatMem = clone(chat6);
  const rMem = mem.apply(chatMem, ctxFor("persist-1"));
  assert.equal(rMem.injected, true);
  assert.ok(chatMem[1].content.includes("内存新版-L1-1"), "newer in-memory summary is still the one injected");
  assert.ok(!chatMem[1].content.includes("摘要-L1"));
  assert.equal(logC.length, 2);

  // 直接传 dump 产物对象（未经 loadStore）同样可按缺失 key 合并
  resetLoom();
  setGenerator(async () => { throw new Error("dry generator"); });
  const plain = getLoom(disk);
  const chatP = clone(chat6);
  const rp = plain.apply(chatP, ctxFor("persist-1"));
  assert.equal(rp.injected, true);
  assert.equal(rp.trimmed, 5);
  assert.ok(chatP[1].content.includes("摘要-L1-2"));
});
