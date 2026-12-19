import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as model from "../src/model.js";
import { compilePreset } from "../src/options.js";

const files = fs.readdirSync("presets").filter(name => name.endsWith(".json"));
const presets = files.map(name => ({ name, preset: model.parsePreset(fs.readFileSync("presets/" + name, "utf8")) }));
const claude = presets.find(item => item.name.includes("Claude"));
const gemini = presets.find(item => item.name.includes("Gemini"));

test("双模型覆盖清单：条目、启用、休眠、正则与采样参数", () => {
  for (const { name, preset } of presets) {
    const gem = name.includes("Gemini");
    const report = model.coverage(preset);
    assert.equal(report.model, gem ? "gemini" : "claude");
    assert.equal(report.prompts, gem ? 104 : 87);
    assert.equal(report.order, gem ? 96 : 79);
    assert.equal(report.enabled, gem ? 38 : 36);
    assert.equal(report.dormant, 8);
    assert.equal(report.regex, 7);
    assert.equal(report.entries.length, report.prompts);
    assert.equal(report.entries.filter(entry => entry.dormant).length, 8);
    assert.equal(model.optionGroups(preset).length, 11);
    assert.equal(report.groups.reduce((sum, group) => sum + group.count, 0), report.prompts);
    assert.equal(report.groups.at(-1).id, "extra");
    assert.equal(report.groups.reduce((sum, group) => sum + group.dormant, 0), 8);
    assert.deepEqual(Object.keys(report.sampling).sort(), Object.keys(model.samplingOf(preset)).sort());
    assert.equal(report.sampling.temperature, gem ? 2 : 1);
    assert.equal(report.sampling.top_k, gem ? 64 : 0);
    assert.equal(report.sampling.openai_max_tokens, gem ? 20000 : 30000);
  }
  const report = model.coverageReport([claude.preset, gemini.preset]);
  assert.equal(report.models.length, 2);
  assert.deepEqual(report.models.map(item => item.model).sort(), ["claude", "gemini"]);
});

test("休眠条目默认不启用，启用后按原件锚点插入双容器", () => {
  for (const { preset } of presets) {
    const dormant = model.promptEntries(preset).filter(entry => entry.dormant);
    assert.equal(dormant.length, 8);
    assert.ok(dormant.every(entry => entry.enabled === false && entry.orderIndex === -1));
    for (const target of dormant) {
      const next = model.setPromptEnabled(preset, target.id, true);
      const entry = model.promptEntries(next).find(item => item.id === target.id);
      assert.equal(entry.enabled, true);
      assert.equal(entry.dormant, false);
      assert.ok(entry.orderIndex >= 0);
      for (const group of next.prompt_order) {
        const hits = group.order.filter(item => item.identifier === target.id);
        assert.equal(hits.length, 1, `character_id ${group.character_id} 写入休眠条目次数异常`);
        assert.equal(hits[0].enabled, true);
      }
      // 其余条目保持原件开关。
      const before = model.promptEntries(preset).filter(item => item.id !== target.id);
      const after = model.promptEntries(next).filter(item => item.id !== target.id);
      assert.deepEqual(after.map(item => item.enabled), before.map(item => item.enabled));
      // 关闭后条目留在排序表但 enabled=false。
      const off = model.setPromptEnabled(next, target.id, false);
      assert.equal(model.promptEntries(off).find(item => item.id === target.id).enabled, false);
    }
  }
});

test("手选分组：人称单选、全量兜底与关闭语义", () => {
  for (const { preset } of presets) {
    const groups = model.optionGroups(preset);
    const voice = groups.find(group => group.id === "voice");
    assert.ok(voice.exclusive);
    assert.ok(voice.options.length >= 4);
    const active = voice.options.find(option => option.enabled);
    assert.ok(active);
    const other = voice.options.find(option => !option.enabled);
    assert.throws(() => model.applyChoicePreset(preset, { voice: [active.id, other.id] }));
    const off = model.applyChoicePreset(preset, { voice: [] });
    assert.ok(!model.optionGroups(off).find(group => group.id === "voice").options.some(option => option.enabled));
    const switched = model.applyChoicePreset(preset, { voice: [other.id] });
    assert.deepEqual(model.optionGroups(switched).find(group => group.id === "voice").options.filter(option => option.enabled).map(option => option.id), [other.id]);
    const extra = groups.find(group => group.id === "extra");
    assert.equal(extra.exclusive, false);
    assert.ok(extra.options.some(option => option.dormant));
    const on = model.applyChoicePreset(preset, { extra: [extra.options[0].id] });
    assert.equal(model.promptEntries(on).find(item => item.id === extra.options[0].id).enabled, true);
  }
});

test("composePreset：双容器同序且保留各容器的小白盒任务", () => {
  for (const { preset } of presets) {
    const tasksBefore = preset.prompt_order.map(group => group.xiaobai_ext?.scheduledTasks?.length || 0);
    const out = model.composePreset(preset, { replyMode: "atMost", replyValue: 900 });
    const main = model.mainOrderOf(out);
    assert.equal(model.mainOrderOf(out).order.length, main.order.length);
    for (const group of out.prompt_order) assert.deepEqual(group.order, main.order);
    assert.deepEqual(out.prompt_order.map(group => group.xiaobai_ext?.scheduledTasks?.length || 0), tasksBefore);
    assert.equal(out.prompts.length, preset.prompts.length);
    assert.deepEqual(out.extensions.regex_scripts, preset.extensions.regex_scripts);
    assert.equal(model.bounds(out).prompt.content.includes("正文长度不大于900字"), true);
  }
});

test("detectModel 按内容指纹区分双模型", () => {
  assert.equal(model.detectModel(claude.preset), "claude");
  assert.equal(model.detectModel(gemini.preset), "gemini");
  const bare = model.copy(gemini.preset);
  bare.name = "";
  assert.equal(model.detectModel(bare), "gemini");
  assert.equal(model.detectModel({ prompts: [], prompt_order: [] }), "custom");
});

test("compilePreset：全条目 / 正则 / 采样保留，字数注记可重复应用", () => {
  for (const { preset } of presets) {
    const body = compilePreset(preset, { replyMode: "approx", replyValue: 2345, clean: true });
    assert.equal(body.prompts.length, preset.prompts.length);
    assert.deepEqual(body.prompts.map(item => item.identifier), preset.prompts.map(item => item.identifier));
    assert.equal(body.extensions.regex_scripts.length, 10);
    assert.deepEqual(body.extensions.regex_scripts.slice(0, 7), preset.extensions.regex_scripts);
    assert.equal(body.extensions.tavern_helper, preset.extensions.tavern_helper);
    assert.deepEqual(model.samplingOf(body), model.samplingOf(preset));
    assert.equal(model.detectModel(body), model.detectModel(preset));
    const target = model.bounds(body).prompt;
    assert.match(target.content, /word[_-]count[:：]\s*min:\s*\d+\s+max:\s*\d+/i);
    assert.equal(target.content.includes("正文长度约等于2345字"), true);
    model.applyLength(body, "atLeast", 3456);
    model.applyLength(body, "atLeast", 3456);
    assert.equal((target.content.match(/正文长度/g) || []).length, 1);
    assert.equal(target.content.includes("正文长度不小于3456字"), true);
    const containers = body.prompt_order.map(group => group.order.length);
    assert.equal(new Set(containers).size, 1);
    assert.equal(containers[0], model.mainOrderOf(body).order.length);
  }
});

test("旧 API 默认行为不变", () => {
  for (const { preset } of presets) {
    assert.equal(model.bounds(preset).min, preset.prompts.length === 87 ? 1200 : 800);
    const q = model.copy(preset);
    model.applyLength(q, "none", 500);
    assert.deepEqual(q, preset);
    assert.throws(() => model.changeRange(q, 800, 500));
    model.changeRange(q, 600, 900);
    assert.equal(model.bounds(q).max, 900);
  }
});
