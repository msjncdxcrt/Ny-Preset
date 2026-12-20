import {test} from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULTS, INJECT_POSITIONS, apply, attach, captureOriginal, configure, coverage, createLoom, dumpStore, estimateTokens, fingerprint, floorsOf, fitBudget,
  getLoom, inspect, isStale, keyForCtx, listSnapshots, loadStore, packBudget, planLevels, previewInjection, promptFor, redo, resetLoom, restore, revertRaw, segmentsOf, setGenerator, sigOf, snapshotState, undo,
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


// ── P1.1 / P1.3：原生织机配置、只读预览、快照栈、原文还原 ───────────────────────
const ctxOf = (chatId, presetName, extra = {}) => ({
  chatId, presetName,
  extensionSettings: { nyPreset: { applied: { [presetName]: { mode: "preset", ...extra } } } },
});

test("P1.1 config: mergeEvery/l2Every shape L2/L3; levels/keepLastAi/coverageMin/budget/auto persisted and effective", async () => {
  const segChat = [usr("u0")];
  for (let i = 0; i < 7; i++) segChat.push(ai("a" + i), usr("u" + (i + 1)));
  const segs = segmentsOf(floorsOf(segChat));
  assert.equal(segs.length, 7);
  const plan = planLevels(segs, { levels: 3, mergeEvery: 2, l2Every: 3 });
  assert.deepEqual(plan.l2.map(n => n.children.length), [2, 2, 2, 1], "mergeEvery=2 groups L1 into L2 by twos");
  assert.deepEqual(plan.l3.map(n => n.children.length), [3, 1], "l2Every=3 groups L2 into L3 by threes");
  assert.deepEqual(plan.l3.map(n => n.children), [["L2-0", "L2-1", "L2-2"], ["L2-3"]]);
  const custom = createLoom({ generate: async () => null, opts: { levels: 2, mergeEvery: 2, l2Every: 3, keepLastAi: 2, keepFirst: 0, coverageMin: 0.4, budget: 333, injectAt: "system-start", auto: false } });
  assert.equal(custom.opts.levels, 2);
  assert.equal(custom.opts.mergeEvery, 2);
  assert.equal(custom.opts.l2Every, 3);
  assert.equal(custom.opts.keepLastAi, 2);
  assert.equal(custom.opts.coverageMin, 0.4);
  assert.equal(custom.opts.budget, 333);
  assert.equal(custom.opts.injectAt, "system-start");
  assert.equal(custom.opts.auto, false);
  custom.setOpts({ injectAt: "not-a-position" });
  assert.equal(custom.opts.injectAt, DEFAULTS.injectAt, "invalid injectAt falls back to legacy system-end");
  assert.deepEqual([...INJECT_POSITIONS], ["system-start", "system-end"]);
  assert.equal(DEFAULTS.auto, true);
  assert.equal(DEFAULTS.injectAt, "system-end");

  resetLoom();
  configure({ levels: 1, keepLastAi: 1, coverageMin: 0.6, auto: false, injectAt: "system-start" });
  let generated = 0;
  setGenerator(async (p, meta) => { generated++; return (meta.level || meta.levels || "x") + "-" + meta.level + "-" + (meta.segmentId ?? meta.node.id); });
  const chat = clone(chat6);
  const r = apply(chat, ctxOf("auto-chat", "Ny"));
  assert.equal(r.injected, false);
  assert.equal(r.reason, "keep_raw");
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(generated, 0, "auto:false suppresses background warm scheduled by apply");
  assert.equal(getLoom().stats().pending, 0);
  assert.deepEqual(chat, chat6);
  await getLoom().warm(chat6, { chatId: "auto-off", presetName: "Ny" });
  assert.equal(generated, 2, "explicit warm still runs once per segment when auto is off");
  assert.equal(getLoom().opts.auto, false);
  assert.equal(getLoom().opts.injectAt, "system-start");

  resetLoom();
  let calls = 0;
  setGenerator(async () => { calls++; return "x"; });
  const inst = createLoom({ generate: async () => { calls++; return "x"; }, opts: { levels: 1 } });
  const libCtx = { chatId: "lib-chat", presetName: "Ny · A", extensionSettings: { nyPreset: {
    loomEnabled: true,
    presets: [{ id: "p", name: "A.json", localMode: true, budget: 333, mergeEvery: 2, l2Every: 3, levels: 2, keepLastAi: 2, coverageMin: 0.5, injectAt: "system-start", auto: false }],
    selectedId: "p", applied: { "Ny · A": { mode: "preset", budget: 444 } },
  } } };
  const rLib = inst.apply(clone(chat6), libCtx);
  assert.equal(rLib.reason, "keep_raw");
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(calls, 0, "auto:false from the persisted library preset suppresses auto warm");
  assert.equal(inst.opts.budget, 444, "applied runtime budget overrides the base item");
  assert.equal(inst.opts.levels, 2);
  assert.equal(inst.opts.mergeEvery, 2);
  assert.equal(inst.opts.l2Every, 3);
  assert.equal(inst.opts.keepLastAi, 2);
  assert.equal(inst.opts.coverageMin, 0.5);
  assert.equal(inst.opts.injectAt, "system-start");
  assert.equal(inst.opts.auto, false);
});

test("P1.1 snapshot stack: warm captures snapshots, undo/redo/restore move pointer without deleting any", async () => {
  let version = "甲";
  const gen = async (p, meta) => "摘要" + version + "-L" + meta.level + "-" + meta.segmentId + "：" + String(p).slice(6, 18);
  const loom = createLoom({ generate: gen, opts: { levels: 1, keepLastAi: 1, coverageMin: 0.6, budget: 500, auto: false } });
  const meta = { chatId: "snap-chat", presetName: "Ny · Snap" };
  const key = loom.keyOf(meta.chatId, meta.presetName);
  const rawA = clone(chat6);
  await loom.warm(rawA, meta);
  version = "乙";
  const rawB = chat6.map(m => m.role === "assistant" ? { ...m, content: m.content + "·乙版" } : { ...m });
  await loom.warm(rawB, meta);
  const snaps = loom.listSnapshots(key);
  assert.equal(snaps.length, 2);
  const [s1, s2] = snaps;
  for (const s of snaps) {
    assert.equal(s.v, 1);
    assert.equal(s.chatKey, key);
    assert.ok(Number.isInteger(s.at) && s.at > 0);
    assert.equal(s.floor, 8);
    assert.equal(s.entries.length, 2);
    assert.ok(s.entries.every(e => e.level === 1 && typeof e.fp === "string" && e.fp.length > 0));
  }
  assert.deepEqual(s1.entries.map(e => e.covers), [[1, 2, 3], [5, 6]]);
  assert.ok(s1.entries.every(e => e.text.includes("甲")));
  assert.equal(s1.injected.floor, 4);
  assert.equal(s1.injected.level, 1);
  assert.ok(s1.injected.text.startsWith("<前情提要>\n") && s1.injected.text.endsWith("\n</前情提要>") && s1.injected.text.includes("甲"));
  assert.ok(s2.injected.text.includes("乙") && !s2.injected.text.includes("甲"));
  assert.ok(s2.entries.every(e => e.text.includes("乙")));
  assert.ok(s2.entries[0].fp !== s1.entries[0].fp, "changed floor content changes entry fingerprint");
  assert.deepEqual(snaps.map(s => [s.seq, s.active]), [[s1.seq, false], [s2.seq, true]]);
  const before = loom.snapshotState(key);
  assert.equal(before.index, 1);
  assert.equal(before.total, 2);
  assert.equal(before.canUndo, true);
  assert.equal(before.canRedo, false);

  const u = loom.undo();
  assert.equal(u.ok, true);
  assert.equal(u.snapshot.seq, s1.seq);
  assert.equal(u.index, 0);
  assert.equal(u.canUndo, false);
  assert.equal(u.canRedo, true);
  assert.deepEqual(u.injected, s1.injected);
  assert.deepEqual(loom.listSnapshots(key).map(s => [s.seq, s.active]), [[s1.seq, true], [s2.seq, false]]);
  const u0 = loom.undo();
  assert.equal(u0.ok, false);
  assert.equal(u0.reason, "no-undo");
  assert.equal(loom.listSnapshots(key).length, 2, "undo never deletes snapshots");
  assert.deepEqual(loom._store.get(key).injected, s1.injected);

  const r = loom.redo();
  assert.equal(r.ok, true);
  assert.equal(r.snapshot.seq, s2.seq);
  assert.equal(r.index, 1);
  assert.deepEqual(r.injected, s2.injected);
  assert.equal(loom.redo().ok, false, "no redo past newest");
  assert.equal(loom.listSnapshots(key).length, 2);

  const rs = loom.restore(key, s1.seq);
  assert.equal(rs.ok, true);
  assert.equal(rs.index, 0);
  assert.equal(loom.snapshotState(key).seq, s1.seq);
  assert.equal(loom.listSnapshots(key).length, 2);
  assert.equal(loom.restore(key, 999).ok, false);
  assert.equal(loom.restore("missing::key", s1.seq).ok, false);
  assert.equal(loom.listSnapshots(key).length, 2);

  // 随 library.loomStore 持久化：JSON 往返后快照、指针、恢复摘要都在，且不调用生成器
  const disk = JSON.parse(JSON.stringify(dumpStore(loom._store)));
  const loaded = createLoom({ generate: async () => { throw new Error("restore must not regenerate"); }, opts: loom.opts, store: loadStore(disk) });
  assert.equal(loaded.listSnapshots(key).length, 2);
  const st = loaded.snapshotState(key);
  assert.equal(st.index, 0);
  assert.equal(st.seq, s1.seq);
  assert.equal(st.canRedo, true);
  assert.deepEqual(st.snapshots.map(s => s.injected.text), [s1.injected.text, s2.injected.text]);
  const rj = loaded.redo(key);
  assert.equal(rj.ok, true);
  assert.equal(rj.snapshot.seq, s2.seq);
  assert.equal(loaded.listSnapshots(key).length, 2);
});

test("P1.1 rollback injection: apply after restore/undo uses restored summary; redo uses newer; insufficient coverage keeps raw byte-identical", async () => {
  let version = "甲";
  let generated = 0;
  const gen = async (p, meta) => { generated++; return "摘要" + version + "-L" + meta.level + "-" + meta.segmentId + "：" + String(p).slice(6, 18); };
  const opts = { levels: 1, keepLastAi: 1, coverageMin: 0.6, budget: 500, auto: false };
  const loom = createLoom({ generate: gen, opts });
  const meta = { chatId: "rollback", presetName: "Ny · Snap" };
  const key = loom.keyOf(meta.chatId, meta.presetName);
  const ctx = ctxOf(meta.chatId, meta.presetName);
  const rawA = clone(chat6);
  await loom.warm(rawA, meta);
  generated = 0;
  // 第 1 轮 apply：使用刚整理的甲版摘要并落到快照 1
  const c1 = clone(rawA);
  const r1 = loom.apply(c1, ctx);
  assert.equal(r1.injected, true);
  assert.equal(r1.seq, loom.listSnapshots(key)[0].seq);
  assert.equal(c1.find(m => m.nyLoom).content, loom.listSnapshots(key)[0].injected.text);
  assert.equal(generated, 0);
  assert.ok(c1.find(m => m.nyLoom).content.includes("甲"));
  // 内容漂移后的第 2 轮整理与 apply：乙版摘要，快照 2
  version = "乙";
  const rawB = chat6.map(m => m.role === "assistant" ? { ...m, content: m.content + "·乙版" } : { ...m });
  await loom.warm(rawB, meta);
  const c2 = clone(rawB);
  const r2 = loom.apply(c2, ctx);
  assert.equal(r2.injected, true);
  assert.equal(r2.seq, loom.listSnapshots(key)[1].seq);
  assert.equal(c2.find(m => m.nyLoom).content, loom.listSnapshots(key)[1].injected.text);
  const [s1, s2] = loom.listSnapshots(key);
  generated = 0;
  version = "丙";
  assert.deepEqual(loom.listSnapshots(key).map(s => s.seq), [s1.seq, s2.seq]);

  // 回到旧快照，再下一轮装配必须注入旧摘要（不是最新乙版，也不触发重生成）
  const back = loom.restore(key, s1.seq);
  assert.equal(back.ok, true);
  assert.equal(loom.undo().ok, false);
  assert.equal(loom.redo().snapshot.seq, s2.seq);
  const u = loom.undo();
  assert.equal(u.snapshot.seq, s1.seq);
  assert.deepEqual(u.injected, s1.injected);
  assert.deepEqual(loom._store.get(key).injected, s1.injected, "loomStore bucket injected follows the restored snapshot");
  const c3 = clone(rawA);
  const r3 = loom.apply(c3, ctx);
  assert.equal(r3.injected, true);
  assert.equal(r3.seq, s1.seq);
  assert.equal(r3.trimmed, 5);
  assert.equal(r3.floor, s1.injected.floor);
  assert.equal(r3.at, 1);
  assert.equal(c3[1].nyLoom, true);
  assert.equal(c3[1].role, "system");
  assert.equal(c3[1].content, s1.injected.text);
  assert.ok(c3[1].content.includes("甲") && !c3[1].content.includes("乙") && !c3[1].content.includes("丙"));
  assert.equal(c3.length, 4);
  assert.deepEqual(c3.filter(m => !m.nyLoom).map(m => m.content), ["开场", "追问", "第二段三"]);
  assert.equal(c3.filter(m => m.nyLoom).length, 1);
  assert.equal(generated, 0, "restored cache used; no call to the 丙 generator");
  assert.deepEqual(loom.listSnapshots(key).map(s => s.seq), [s1.seq, s2.seq]);
  assert.equal(loom.snapshotState(key).seq, s1.seq);

  // redo 指针到乙版快照：下一轮注入乙版
  const red = loom.redo();
  assert.equal(red.snapshot.seq, s2.seq);
  const c4 = clone(rawB);
  const r4 = loom.apply(c4, ctx);
  assert.equal(r4.injected, true);
  assert.equal(r4.seq, s2.seq);
  assert.equal(c4[1].content, s2.injected.text);
  assert.ok(c4[1].content.includes("乙"));
  assert.equal(generated, 0);

  // 回到旧快照；聊天已增长到新摘要覆盖不足 → keep_raw，数组与每个对象逐字不动
  assert.equal(loom.undo().snapshot.seq, s1.seq);
  const longChat = clone(rawA);
  for (let i = 0; i < 7; i++) longChat.push(ai("新增长楼层" + i));
  const beforeLong = clone(longChat);
  const rLong = loom.apply(longChat, ctx);
  assert.equal(rLong.injected, false);
  assert.equal(rLong.reason, "keep_raw");
  assert.equal(rLong.trimmed, 0);
  assert.ok(rLong.ratio < 0.6);
  assert.deepEqual(longChat, beforeLong);
  assert.equal(JSON.stringify(longChat), JSON.stringify(beforeLong));
  assert.equal(longChat.filter(m => m.nyLoom).length, 0);
  assert.equal(loom.snapshotState(key).seq, s1.seq);
  assert.equal(loom.listSnapshots(key).length, 2);
});

test("P1.1 revertRaw: trims then restores every trimmed floor verbatim; original survives persistence and explicit capture", async () => {
  let version = "原";
  const gen = async (p, meta) => "摘要" + version + "-" + meta.segmentId + "：" + String(p).slice(0, 10);
  const opts = { levels: 1, keepLastAi: 1, coverageMin: 0.6, budget: 500, auto: false };
  const loom = createLoom({ generate: gen, opts });
  const meta = { chatId: "revert-chat", presetName: "Ny · Raw" };
  const key = loom.keyOf(meta.chatId, meta.presetName);
  const ctx = ctxOf(meta.chatId, meta.presetName);
  const raw = chat6.map((m, i) => ({ ...m, extra: { id: i, nested: [i] }, content: m.content + (i === 1 ? "\n  保留空格与🐉 emoji  " : "") }));
  await loom.warm(raw, meta);
  const chat = clone(raw);
  const r = loom.apply(chat, ctx);
  assert.equal(r.injected, true);
  assert.equal(r.trimmed, 5);
  assert.equal(chat.length, 4);
  assert.equal(chat.filter(m => m.nyLoom).length, 1);
  assert.notEqual(JSON.stringify(chat), JSON.stringify(raw));
  const rev = loom.revertRaw(key, chat);
  assert.equal(rev.ok, true);
  assert.equal(rev.restored, true);
  assert.equal(rev.changed, true);
  assert.equal(rev.count, raw.length);
  assert.deepEqual(chat, raw, "all trimmed floors restored verbatim including whitespace, emoji and extra fields");
  assert.equal(JSON.stringify(chat), JSON.stringify(raw));
  assert.equal(loom._store.get(key).injected, null);
  assert.deepEqual(loom.listSnapshots(key).map(s => s.seq), [r.seq], "revertRaw does not delete snapshots");
  const copy = loom.revertRaw(key);
  assert.equal(copy.ok, true);
  assert.equal(copy.restored, false);
  assert.deepEqual(copy.chat, raw);

  // 再次注入后持久化，load 出的新实例仍可一键还原
  const again = clone(raw);
  assert.equal(loom.apply(again, ctx).injected, true);
  const disk = JSON.parse(JSON.stringify(dumpStore(loom._store)));
  const loaded = createLoom({ generate: async () => { throw new Error("no generation during revert"); }, opts: loom.opts, store: loadStore(disk) });
  const trimmed = clone(raw);
  assert.equal(loaded.apply(trimmed, ctx).injected, true);
  assert.equal(trimmed.length, 4);
  const revLoaded = loaded.revertRaw(key, trimmed);
  assert.equal(revLoaded.ok, true);
  assert.deepEqual(trimmed, raw);
  assert.deepEqual(loom.revertRaw("none::key", []), { ok: false, restored: false, changed: false, count: 0, reason: "no-original", chatKey: "none::key" });

  const manual = clone(raw);
  const cap1 = loom.captureOriginal(manual, "manual::key");
  assert.deepEqual(cap1, { ok: true, captured: true, count: raw.length, chatKey: "manual::key" });
  manual.push(usr("之后新增，不覆盖首次原文"));
  const cap2 = loom.captureOriginal(manual, "manual::key");
  assert.equal(cap2.ok, true);
  assert.equal(cap2.captured, false);
  assert.equal(cap2.count, raw.length);
  assert.equal(loom.revertRaw("manual::key", manual).restored, true);
  assert.deepEqual(manual, raw);
});

test("P1.1 idempotent apply: applying twice to the same mutated array strips the old nyLoom block and never duplicates it", async () => {
  const gen = async (p, meta) => "幂等摘要-" + meta.segmentId + "：" + String(p).slice(0, 8);
  const loom = createLoom({ generate: gen, opts: { levels: 1, keepLastAi: 1, coverageMin: 0.6, budget: 500, auto: false } });
  const meta = { chatId: "idem", presetName: "Ny · Idem" };
  const key = loom.keyOf(meta.chatId, meta.presetName);
  const ctx = ctxOf(meta.chatId, meta.presetName);
  const raw = clone(chat6);
  await loom.warm(raw, meta);
  const chat = clone(raw);
  const r1 = loom.apply(chat, ctx);
  assert.equal(r1.injected, true);
  assert.equal(r1.trimmed, 5);
  assert.equal(chat.length, 4);
  const first = clone(chat);
  const r2 = loom.apply(chat, ctx);
  assert.equal(r2.injected, true);
  assert.equal(r2.trimmed, 5);
  assert.equal(r2.seq, r1.seq);
  assert.equal(chat.length, 4);
  assert.equal(chat.filter(m => m.nyLoom).length, 1, "only one injected block after repeated apply on same array");
  assert.deepEqual(chat, first);
  assert.equal(chat[1].content, chat.find(m => m.nyLoom).content);
  assert.equal(loom.listSnapshots(key).length, 1);
  assert.equal(loom.revertRaw(key, chat).ok, true);
  assert.deepEqual(chat, raw, "remembered raw is the clean pre-injection chat, not a duplicate-block chat");
});

test("P1.3 budget priority: summaries are admitted whole in order; first too-large stops later smaller ones; only admitted entries trim floors", async () => {
  const genA = async (p, meta) => meta.level === 1 ? (meta.segmentId === 1 ? "甲".repeat(8) : "乙" + "长".repeat(49)) : "上层";
  const meta = { chatId: "budget-order", presetName: "优先" };
  const ctx = ctxOf(meta.chatId, meta.presetName);
  const a = createLoom({ generate: genA, opts: { levels: 1, keepLastAi: 1, coverageMin: 0.3, budget: 12, auto: false } });
  const rawA = clone(chat6);
  await a.warm(rawA, meta);
  const d = await a.analyze(rawA, meta);
  assert.equal(d.level, 1);
  assert.equal(d.fallback, null);
  assert.equal(d.entries, 1, "budget 12 fits only the first 8-char summary");
  assert.equal(d.text, "甲".repeat(8));
  assert.equal(d.covered, 3);
  assert.equal(d.ratio, 0.5);
  assert.deepEqual(d.trimmed, [1, 2, 3], "only segment 1 floors are eligible for trimming; last AI stays raw");
  const chatA = clone(rawA);
  const r = a.apply(chatA, ctx);
  assert.equal(r.injected, true);
  assert.equal(r.trimmed, 3);
  const blockA = chatA.find(m => m.nyLoom).content;
  assert.equal(blockA, "<前情提要>\n" + "甲".repeat(8) + "\n</前情提要>");
  assert.ok(!blockA.includes("乙"));
  assert.deepEqual(chatA.filter(m => !m.nyLoom).map(m => m.content), ["开场", "追问", "第二段一", "第二段二", "第二段三"]);
  const snapA = a.listSnapshots(a.keyOf(meta.chatId, meta.presetName))[0];
  assert.equal(snapA.entries.length, 1);
  assert.deepEqual(snapA.entries[0].covers, [1, 2, 3]);

  // 三段各自隔开：第一条超预算，后面即使有短摘要也不得跳过第一条择优，整轮 keep_raw
  const multi = [];
  for (let i = 1; i <= 3; i++) multi.push(usr("问" + i), ai("回" + i));
  const genB = async (p, meta2) => "摘要" + meta2.segmentId + (meta2.segmentId === 1 ? "长".repeat(30) : meta2.segmentId === 2 ? "短小" : "微");
  const b = createLoom({ generate: genB, opts: { levels: 1, keepLastAi: 1, coverageMin: 0, budget: 10, auto: false } });
  const metaB = { chatId: "budget-stop", presetName: "优先" };
  const rawB = multi.map(m => ({ ...m }));
  await b.warm(rawB, metaB);
  const db = await b.analyze(rawB, metaB);
  assert.equal(db.fallback, "keep_raw");
  assert.equal(db.entries, 0);
  assert.ok(db.partial, "first oversized summary is only a truncated preview");
  assert.equal(db.text, fitBudget("摘要1" + "长".repeat(30), 10));
  assert.equal(db.covered, 0);
  assert.deepEqual(db.trimmed, []);
  const chatB = rawB.map(m => ({ ...m }));
  const rb = b.apply(chatB, ctxOf(metaB.chatId, metaB.presetName));
  assert.equal(rb.injected, false);
  assert.equal(rb.reason, "keep_raw");
  assert.deepEqual(chatB, rawB);
  assert.equal(b.listSnapshots(b.keyOf(metaB.chatId, metaB.presetName)).length, 0);
  // 放宽到恰好容纳第一条后：只纳入第一条并只裁它覆盖的楼层
  b.setOpts({ budget: 34 }); // 第一条 33 码点整条纳入；加第二条需再 +6，超出即停
  const chatB2 = rawB.map(m => ({ ...m }));
  const rb2 = b.apply(chatB2, ctxOf(metaB.chatId, metaB.presetName));
  assert.equal(rb2.injected, true);
  assert.equal(rb2.trimmed, 1);
  const blockB = chatB2.find(m => m.nyLoom).content;
  assert.ok(blockB.includes("摘要1" + "长".repeat(30)));
  assert.ok(!blockB.includes("短小") && !blockB.includes("微"));
  assert.deepEqual(chatB2.filter(m => !m.nyLoom).map(m => m.content), ["问1", "问2", "回2", "问3", "回3"]);
});

test("P1.1 injectAt: system-end keeps legacy before-last-user position; system-start inserts at very front; profile overrides opts", async () => {
  const gen = async (p, meta) => meta.level === 1 ? "段摘要" + meta.segmentId + "：正文" : "上层";
  const raw = [{ role: "system", content: "全局规则" }, ...clone(chat6)];
  const seeded = async (injectAt) => {
    const loom = createLoom({ generate: gen, opts: { levels: 1, keepLastAi: 1, coverageMin: 0.6, budget: 500, auto: false, injectAt } });
    const meta = { chatId: "pos", presetName: "位置" };
    await loom.warm(raw, meta);
    return loom;
  };
  const ctx = ctxOf("pos", "位置");

  const end = await seeded("system-end");
  const ce = clone(raw);
  const re = end.apply(ce, ctx);
  assert.equal(re.injected, true);
  assert.equal(re.trimmed, 5);
  assert.equal(re.floor, 5);
  assert.equal(re.at, 2);
  assert.equal(ce.length, 5);
  assert.equal(ce[0].role, "system");
  assert.equal(ce[0].content, "全局规则");
  assert.equal(ce[1].content, "开场");
  assert.equal(ce[2].nyLoom, true);
  assert.equal(ce[2].role, "system");
  assert.equal(ce[3].content, "追问");
  assert.equal(ce[4].content, "第二段三");
  assert.equal(ce.filter(m => m.nyLoom).length, 1);

  const start = await seeded("system-start");
  const cs = clone(raw);
  const rs = start.apply(cs, ctx);
  assert.equal(rs.injected, true);
  assert.equal(rs.trimmed, 5);
  assert.equal(rs.floor, 0);
  assert.equal(rs.at, 0);
  assert.equal(cs.length, 5);
  assert.equal(cs[0].nyLoom, true);
  assert.equal(cs[0].role, "system");
  assert.equal(cs[1].role, "system");
  assert.equal(cs[1].content, "全局规则");
  assert.equal(cs[2].content, "开场");
  assert.equal(cs[3].content, "追问");
  assert.equal(cs[4].content, "第二段三");
  assert.equal(cs.filter(m => m.nyLoom).length, 1);
  assert.notEqual(ce[2].content, "");

  // opts 是 system-end，但持久化 applied 配置写 system-start：apply 读后者并生效
  const override = await seeded("system-end");
  override.setOpts({ injectAt: "system-end" });
  const co = clone(raw);
  const ro = override.apply(co, ctxOf("pos", "位置", { injectAt: "system-start" }));
  assert.equal(ro.injected, true);
  assert.equal(override.opts.injectAt, "system-start");
  assert.equal(ro.floor, 0);
  assert.equal(co[0].nyLoom, true);
  assert.equal(co[1].content, "全局规则");
});

test("P1.1 previewInjection/inspect: read-only text + token estimate + tree status; cold preview does not create buckets or warm", async () => {
  resetLoom();
  configure({ levels: 1, keepLastAi: 1, coverageMin: 0.6, budget: 500, auto: false, injectAt: "system-end" });
  let generated = 0;
  setGenerator(async (p, meta) => { generated++; return "摘要-" + meta.segmentId + "：预览正文"; });
  const meta = { chatId: "pv", presetName: "Ny · Preview" };
  const raw = clone(chat6);
  const loom = getLoom();
  await loom.warm(raw, meta);
  const key = keyForCtx({ chatId: "pv", presetName: "Ny · Preview" });
  assert.equal(key, loom.keyOf(meta.chatId, meta.presetName));
  const b = loom._store.get(key);
  const chatBefore = clone(raw);
  const jsonBefore = JSON.stringify(raw);
  const dumpBefore = JSON.stringify(dumpStore(loom._store));
  const callsBefore = loom.stats().calls;
  const warmBefore = b.warmAt;
  const l1Before = b.l1;
  const fpBefore = b.chatFp;
  assert.ok(warmBefore > 0);
  assert.equal(generated, 2);
  assert.equal(listSnapshots(key).length, 1);

  const pv = previewInjection(raw, meta);
  assert.equal(pv.ok, true);
  assert.equal(pv.inject, true);
  assert.equal(pv.key, key);
  assert.ok(pv.text.startsWith("<前情提要>\n"));
  assert.ok(pv.text.includes("摘要-1：预览正文") && pv.text.includes("摘要-2：预览正文"));
  assert.ok(pv.text.endsWith("\n</前情提要>"));
  assert.equal(pv.body, fitBudget("摘要-1：预览正文\n摘要-2：预览正文", pv.budget));
  assert.ok(!pv.body.includes("<前情提要>"));
  assert.equal(pv.tokens, estimateTokens(pv.text));
  assert.ok(Number.isInteger(pv.tokens) && pv.tokens > 0);
  assert.equal(pv.bodyTokens, estimateTokens(pv.body));
  assert.equal(pv.chars, Array.from(pv.text).length);
  assert.equal(pv.budget, 500);
  assert.equal(pv.level, 1);
  assert.equal(pv.ratio, 5 / 6);
  assert.equal(pv.covered, 5);
  assert.equal(pv.total, 6);
  assert.equal(pv.floor, 4);
  assert.equal(pv.at, 1);
  assert.deepEqual(pv.trimmed, [1, 2, 3, 5, 6]);
  assert.equal(pv.entries.length, 2);
  assert.deepEqual(pv.entries.map(e => e.covers), [[1, 2, 3], [5, 6]]);
  assert.deepEqual(pv.layers, { l1: { fresh: 2, total: 2 }, l2: { fresh: 0, total: 0 }, l3: { fresh: 0, total: 0 } });
  assert.equal(pv.fresh, true);
  assert.equal(pv.cacheFresh, true);
  assert.equal(pv.reason, "ok");
  assert.equal(pv.warmAt, warmBefore);
  assert.deepEqual(raw, chatBefore);
  assert.equal(JSON.stringify(raw), jsonBefore);
  assert.equal(JSON.stringify(dumpStore(loom._store)), dumpBefore, "preview leaves chat, cache, chatFp, snapshots and timestamps untouched");
  assert.equal(loom.stats().calls, callsBefore);
  assert.equal(b.l1, l1Before);
  assert.equal(b.chatFp, fpBefore);
  assert.equal(inspect(raw, meta).text, pv.text);
  assert.equal(listSnapshots(key).length, 1);

  const rawText = JSON.stringify(raw);
  const pvCold = previewInjection(raw, { chatId: "pv-cold", presetName: "X" });
  assert.equal(pvCold.ok, true);
  assert.equal(pvCold.inject, false);
  assert.equal(pvCold.reason, "keep_raw");
  assert.equal(pvCold.fallback, "keep_raw");
  assert.equal(pvCold.text, "");
  assert.equal(pvCold.body, "");
  assert.equal(pvCold.tokens, 0);
  assert.equal(pvCold.layers.l1.fresh, 0);
  assert.equal(loom._store.has("pv-cold::X"), false, "preview does not create a cache bucket");
  assert.equal(loom.stats().pending, 0, "preview never schedules warm");
  assert.equal(JSON.stringify(raw), rawText);
  assert.equal((await previewInjection(null, meta)).reason, "no-chat");
  assert.equal(generated, 2);
  assert.ok(estimateTokens("前情提要是中文") > 0);
  assert.equal(estimateTokens(""), 0);
  assert.ok(estimateTokens("中文中文") > estimateTokens("abcd"));
});

test("P1.3 failed warm rolls back stale regeneration and fresh no-op warm keeps persisted cache byte-identical", async () => {
  resetLoom();
  configure({ levels: 1, keepLastAi: 1, coverageMin: 0.6, budget: 500, auto: false });
  let fail = false, calls = 0;
  setGenerator(async (p, meta) => {
    calls++;
    if (fail) throw new Error("离线");
    return "稳定摘要-L" + meta.level + "-" + meta.segmentId;
  });
  const meta = { chatId: "cache-safe", presetName: "Ny" };
  const loom = getLoom();
  const raw = clone(chat6);
  await loom.warm(raw, meta);
  assert.ok(loom._store.get(loom.keyOf("cache-safe", "Ny")).warmAt > 0);
  const before = JSON.stringify(dumpStore(loom._store));
  const callsBefore = calls;
  // 新鲜缓存 + 生成器故障：warm 不需要调用模型，store（含 warmAt/快照/检查点）完全不变
  fail = true;
  await loom.warm(raw, meta);
  assert.equal(calls, callsBefore, "fresh cache never calls generator");
  assert.equal(JSON.stringify(dumpStore(loom._store)), before);
  // 原文漂移需要重生成，但模型失败：本次生成的中间结果/计数整批回滚，旧缓存仍逐字不变
  const drifted = raw.map(m => m.role === "assistant" ? { ...m, content: m.content + "·漂移" } : { ...m });
  await loom.warm(drifted, meta);
  assert.equal(calls, callsBefore + 2, "two stale segments were attempted");
  assert.equal(JSON.stringify(dumpStore(loom._store)), before, "failed regeneration leaves old cache untouched");
  const peeked = loom.peek(raw, meta);
  assert.equal(peeked.fallback, null, "old summaries still injectable for original chat");
  // 恢复后重新显式整理，可以正常产生新快照并前进
  fail = false;
  const d = await loom.analyze(drifted, meta);
  assert.equal(d.fallback, null);
  assert.ok(loom.listSnapshots(loom.keyOf("cache-safe", "Ny")).length >= 2);
});
