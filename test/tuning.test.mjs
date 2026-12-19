// Ny Preset · 高级调参（AP 面板能力）纯逻辑 + 请求接线测试
import test from "node:test";
import assert from "node:assert/strict";
import {
  CACHE_MARKER, META_POSITIONS, SAMPLING_KEYS, TWIN_TAIL_SECTION,
  applyMetaInstruction, applyRequestOverrides, applyTuning, defaultTuning, mergeTuning,
  normalizeSampling, parseCustomParams, stringifyCustomParams, trimHistory,
} from "../src/tuning.js";
import { compilePreset } from "../src/options.js";
import { migrateLibrary, tuneRequest } from "../index.js";

test("normalizeSampling：只留白名单里有限数字，NaN / 字符串 / 未知键全部丢弃", () => {
  const out = normalizeSampling({ temperature: 0.7, topP: "0.9", topK: NaN, maxTokens: 2048, seed: 7, frequencyPenalty: Infinity });
  assert.deepEqual(out, { temperature: 0.7, maxTokens: 2048 });
  assert.deepEqual(normalizeSampling(null), {});
  assert.deepEqual(normalizeSampling([1, 2]), {});
});

test("mergeTuning：缺字段补齐、非法值回落默认、采样与自定义参数各自归一化", () => {
  const merged = mergeTuning({ sampling: { temperature: 0.3, topP: "x" }, customParams: [{ key: " top_p ", value: 9 }, { key: "" }], meta: { enabled: 1, position: "nope" }, history: { keepLast: 0 }, cache: { enabled: "yes" } });
  assert.deepEqual(merged.sampling, { temperature: 0.3 });
  assert.deepEqual(merged.customParams, [{ key: "top_p", value: "9" }]);
  assert.deepEqual(merged.meta, { enabled: false, position: META_POSITIONS[0], text: "" });
  assert.deepEqual(merged.history, { enabled: false, keepLast: 20, maxChars: null });
  assert.deepEqual(merged.cache, { enabled: false });
  assert.deepEqual(mergeTuning(null), defaultTuning());
  assert.deepEqual(mergeTuning(undefined), defaultTuning());
});

test("parseCustomParams ↔ stringifyCustomParams：往返稳定，注释与空行跳过", () => {
  const text = "# 注释\n\ntop_k=40\nstop=[\"###\"]\nbad-line\nkey_with_eq=a=b";
  const list = parseCustomParams(text);
  assert.deepEqual(list, [{ key: "top_k", value: "40" }, { key: "stop", value: "[\"###\"]" }, { key: "key_with_eq", value: "a=b" }]);
  assert.equal(stringifyCustomParams(list), "top_k=40\nstop=[\"###\"]\nkey_with_eq=a=b");
  assert.deepEqual(parseCustomParams(stringifyCustomParams(list)), list);
  assert.equal(stringifyCustomParams([{ key: " " }]), "");
});

test("applyMetaInstruction：关闭或空文本返回同一引用；system-start 前置、system-end 追加", () => {
  const body = { prompts: [{ role: "user", content: "u" }, { role: "system", content: "s" }] };
  assert.equal(applyMetaInstruction(body, { enabled: false, text: "x" }), body);
  assert.equal(applyMetaInstruction(body, { enabled: true, text: "   " }), body);
  const start = applyMetaInstruction({ prompts: [{ role: "system", content: "s" }] }, { enabled: true, position: "system-start", text: "M" });
  assert.equal(start.prompts[0].content, "M\n\ns");
  const end = applyMetaInstruction({ prompts: [{ role: "system", content: "s" }] }, { enabled: true, position: "system-end", text: "M" });
  assert.equal(end.prompts[0].content, "s\n\nM");
  const fresh = applyMetaInstruction({ prompts: [] }, { enabled: true, position: "system-end", text: "M" });
  assert.deepEqual(fresh.prompts, [{ role: "system", content: "M" }]);
});

test("applyMetaInstruction：没有 prompts 时改 messages 的首/末条 system", () => {
  const front = applyMetaInstruction({ messages: [{ role: "user", content: "u" }, { role: "system", content: "s" }] }, { enabled: true, position: "system-start", text: "M" });
  assert.equal(front.messages[1].content, "M\n\ns");
  const back = applyMetaInstruction({ messages: [{ role: "system", content: [{ type: "text", text: "s" }] }] }, { enabled: true, position: "system-end", text: "M" });
  assert.deepEqual(back.messages[0].content, [{ type: "text", text: "s" }, { type: "text", text: "M" }]);
  const added = applyMetaInstruction({ messages: [{ role: "user", content: "u" }] }, { enabled: true, position: "system-end", text: "M" });
  assert.deepEqual(added.messages.at(-1), { role: "system", content: "M" });
  const bare = { temperature: 1 };
  assert.equal(applyMetaInstruction(bare, { enabled: true, text: "M" }), bare);
});

test("trimHistory：关闭返回同一数组；启用保留全部 system 与非 system 末 keepLast 条", () => {
  const messages = [{ role: "system", content: "s0" }, { role: "user", content: "u1" }, { role: "assistant", content: "a1" }, { role: "system", content: "s1" }, { role: "user", content: "u2" }];
  assert.equal(trimHistory(messages, { enabled: false, keepLast: 1 }), messages);
  const kept = trimHistory(messages, { enabled: true, keepLast: 2 });
  assert.deepEqual(kept.map((m) => m.content), ["s0", "a1", "s1", "u2"]);
  // maxChars 只从最旧的非 system 起丢弃，system 永远保留；至少留最后 1 条非 system。
  const byChars = trimHistory(messages, { enabled: true, keepLast: 10, maxChars: 2 });
  assert.deepEqual(byChars.map((m) => m.content), ["s0", "s1", "u2"]);
});

test("applyRequestOverrides：只写数字采样键，字符串值与非对象原样放过", () => {
  const request = { prompt: "p", temperature: 1 };
  applyRequestOverrides(request, { sampling: { temperature: 0.2, topK: "8", maxTokens: 512 } });
  assert.deepEqual(request, { prompt: "p", temperature: 0.2, maxTokens: 512 });
  const text = "prompt";
  assert.equal(applyRequestOverrides(text, { sampling: { temperature: 0.2 } }), text);
});

test("applyTuning：缓存开启写 extensions[CACHE_MARKER]，关闭时零改动（同一引用）", () => {
  const body = { prompts: [] };
  assert.equal(applyTuning(body, defaultTuning()), body);
  const on = applyTuning({ prompts: [] }, { cache: { enabled: true } });
  assert.deepEqual(on.extensions[CACHE_MARKER], { enabled: true });
  assert.equal(CACHE_MARKER, "nyCache");
});

test("tuneRequest：草稿没有 tuning 或调参全关时，请求字符串逐字节不变", () => {
  const request = { prompt: "hi", temperature: 1, messages: [{ role: "system", content: "s" }, { role: "user", content: "u" }] };
  const before = JSON.stringify(request);
  assert.equal(JSON.stringify(tuneRequest(request, {})), before);
  assert.equal(JSON.stringify(tuneRequest(request, { tuning: defaultTuning() })), before);
  assert.equal(tuneRequest(null, { tuning: defaultTuning() }), null);
});

test("tuneRequest：采样覆盖 / 元指令 / 历史裁剪 / 缓存标记一起生效", () => {
  const request = {
    temperature: 1,
    messages: [{ role: "system", content: "s" }, { role: "user", content: "u1" }, { role: "assistant", content: "a1" }, { role: "user", content: "u2" }],
  };
  const item = { tuning: mergeTuning({ sampling: { temperature: 0.4 }, meta: { enabled: true, position: "system-end", text: "M" }, history: { enabled: true, keepLast: 1 }, cache: { enabled: true } }) };
  const out = tuneRequest(request, item);
  assert.equal(out.temperature, 0.4);
  assert.equal(out.messages[0].content, "s\n\nM");
  assert.deepEqual(out.messages.map((m) => m.content), ["s\n\nM", "u2"]);
  assert.deepEqual(out.extensions[CACHE_MARKER], { enabled: true });
});

test("compilePreset：tuning 随预设编译落成完整形状，旧预设得到默认值", () => {
  const preset = { prompts: [{ identifier: "main", role: "system", content: "s" }], prompt_order: [{ character_id: 100000, order: [{ identifier: "main", enabled: true }] }], extensions: {} };
  const fresh = compilePreset(preset, {});
  assert.deepEqual(fresh.tuning, defaultTuning());
  const tuned = compilePreset(preset, { tuning: { sampling: { temperature: 0.5 } } });
  assert.deepEqual(tuned.tuning.sampling, { temperature: 0.5 });
  assert.deepEqual(tuned.tuning.history, defaultTuning().history);
});

test("migrateLibrary：预设迁移保留 tuning，缺失时补默认值", () => {
  const preset = { prompts: [{ identifier: "main", role: "system", content: "s" }], prompt_order: [{ character_id: 100000, order: [{ identifier: "main", enabled: true }] }], extensions: {} };
  const raw = { version: 3, presets: [{ id: "a", name: "a", preset, tuning: { sampling: { topK: 40 }, cache: { enabled: true } } }, { id: "b", name: "b", preset }] };
  const lib = migrateLibrary(raw).library;
  assert.deepEqual(lib.presets[0].tuning.sampling, { topK: 40 });
  assert.equal(lib.presets[0].tuning.cache.enabled, true);
  assert.deepEqual(lib.presets[1].tuning, defaultTuning());
});

test("TWIN_TAIL_SECTION：四类双马尾能力的登记名稳定", () => {
  assert.deepEqual(Object.keys(TWIN_TAIL_SECTION), ["padding", "cleaning", "recovery", "dedupe"]);
  assert.deepEqual(Object.values(TWIN_TAIL_SECTION), ["injectHeadPadding", "stripLeakedInjected", "recoverTextToolCall", "dedupeSessionId"]);
  assert.equal(SAMPLING_KEYS.length, 7);
});
