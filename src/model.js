export const STORAGE_KEY = "ny-preset.library.v1";

// 手选分组：前 10 组为 AP 式单选/多选，最后一组做全量兜底（含休眠条目）。
export const GROUPS = [
  { id: "voice", label: "人称 / 视角", exclusive: true, patterns: [/^👤/] },
  { id: "length", label: "字数", exclusive: true, patterns: [/字数/] },
  { id: "paragraph", label: "段落", exclusive: true, patterns: [/^本体-/] },
  { id: "style", label: "文风", exclusive: true, patterns: [/文风|专属定制文风/] },
  { id: "mode", label: "扩写 / 续写", exclusive: true, patterns: [/^[✮▪](扩写|续写模式)/] },
  { id: "parallel", label: "平行故事", exclusive: true, patterns: [/平行故事/] },
  { id: "language", label: "双语输出", exclusive: true, patterns: [/双语输出/] },
  { id: "time", label: "时间框", exclusive: true, patterns: [/时间框/] },
  { id: "summary", label: "总结", exclusive: true, patterns: [/^▪(总结-|全篇实时总结)/] },
  { id: "speech", label: "代写控制", exclusive: true, patterns: [/防抢话|^➡️抢话/] },
  { id: "extra", label: "辅助开关", exclusive: false, patterns: [] },
];

export const copy = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const matches = (group, prompt) => group.patterns.some((rx) => rx.test(String(prompt?.name || "")));
const groupOf = (prompt) => GROUPS.find((group) => matches(group, prompt))?.id || "extra";
const MAIN_CID = 100001;
const LEGACY_CID = 100000;

export function parsePreset(input) {
  let raw = typeof input === "string" ? JSON.parse(input.replace(/^\uFEFF/, "")) : input;
  if (raw?.preset && typeof raw.preset === "object") raw = raw.preset;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.prompts) || !Array.isArray(raw.prompt_order)) throw new Error("这不是有效的 Ny / Chat Completion 预设 JSON");
  const seen = new Set();
  for (const prompt of raw.prompts) {
    if (!prompt || typeof prompt.identifier !== "string" || !prompt.identifier) throw new Error("预设提示词缺少 identifier，无法安全导入");
    if (seen.has(prompt.identifier)) throw new Error(`提示词 identifier 重复: ${prompt.identifier}`);
    seen.add(prompt.identifier);
  }
  const orderIds = new Set();
  for (const group of raw.prompt_order) {
    if (!group || !Array.isArray(group.order)) throw new Error("预设 prompt_order 格式无效");
    for (const item of group.order) {
      if (!item || typeof item.identifier !== "string") throw new Error("预设排序项缺少 identifier");
      orderIds.add(item.identifier);
    }
  }
  // Ny 把休眠提示词留在 prompts 中但不放入排序表；这里原样保留。
  if (![...orderIds].some(id => seen.has(id))) throw new Error("排序表与提示词没有匹配项");
  return copy(raw);
}

// 真实启用状态只认 prompt_order.enabled；prompts[].enabled 在 Ny 原件中不可靠。
export function mainOrderOf(preset) {
  const groups = Array.isArray(preset?.prompt_order) ? preset.prompt_order : [];
  return groups.find(group => Number(group.character_id) === MAIN_CID)
    || groups.find(group => Number(group.character_id) === LEGACY_CID)
    || groups[0] || null;
}

export function detectModel(preset, filename = "") {
  const names = (preset?.prompts || []).slice(0, 40).map(item => String(item?.name || ""));
  const text = [filename, preset?.name, preset?.filename, ...names].filter(Boolean).join(" ").toLowerCase();
  let gemini = 0, claude = 0;
  if (/gemini|gimini|google/.test(text)) gemini += 80;
  if (/claude|anthropic/.test(text)) claude += 80;
  const count = (preset?.prompts || []).length;
  if (count >= 104) gemini += 50;
  else if (count === 87) claude += 50;
  if (Number(preset?.temperature) === 2) gemini += 25;
  else if (Number(preset?.temperature) === 1) claude += 25;
  if (Number(preset?.top_k) === 64) gemini += 20;
  else if (Number(preset?.top_k) === 0) claude += 20;
  if (Number(preset?.openai_max_tokens) === 20000) gemini += 15;
  else if (Number(preset?.openai_max_tokens) === 30000) claude += 15;
  if (names.some(name => /🔑Ny-超强越狱/.test(name))) gemini += 30;
  if (names.some(name => /▪全篇实时总结（压缩）|▪总结（压缩）/.test(name))) claude += 10;
  if (gemini === claude) return "custom";
  return gemini > claude ? "gemini" : "claude";
}

// 完整条目清单：含休眠项、排序位置、真实开关与所属分组。
export function promptEntries(preset) {
  const main = mainOrderOf(preset);
  const positions = new Map((main?.order || []).map((item, index) => [item.identifier, { index, enabled: item.enabled === true }]));
  return (preset?.prompts || []).map((prompt) => {
    const hit = positions.get(prompt.identifier);
    return {
      id: prompt.identifier,
      name: String(prompt.name || prompt.identifier),
      group: groupOf(prompt),
      role: prompt.role || "system",
      enabled: hit ? hit.enabled : false,
      dormant: !hit,
      orderIndex: hit ? hit.index : -1,
      contentLength: String(prompt.content || "").length,
    };
  });
}

export function optionGroups(preset) {
  const entries = promptEntries(preset);
  const state = new Map(entries.map(entry => [entry.id, entry]));
  return GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    exclusive: group.exclusive,
    options: entries.filter(entry => entry.group === group.id).map(entry => ({
      id: entry.id,
      name: entry.name,
      enabled: entry.enabled,
      dormant: entry.dormant,
      orderIndex: entry.orderIndex,
    })),
  })).filter((group) => group.options.length > 0);
}

function selectedIds(group, selected) {
  if (selected === undefined) return null;
  const values = Array.isArray(selected) ? selected : [selected];
  const names = new Set(values.map((value) => String(value)));
  return new Set(group.options.filter((item) => names.has(item.id) || names.has(item.name)).map((item) => item.id));
}

// 休眠项按原件 prompts 顺序就近插入：前一个已在排序表中的条目之后。
function anchorIndex(preset, order, identifier) {
  const prompts = preset.prompts || [];
  const at = prompts.findIndex(prompt => prompt.identifier === identifier);
  for (let i = at - 1; i >= 0; i -= 1) {
    const hit = order.findIndex(item => item.identifier === prompts[i].identifier);
    if (hit >= 0) return hit + 1;
  }
  for (let i = at + 1; i < prompts.length; i += 1) {
    const hit = order.findIndex(item => item.identifier === prompts[i].identifier);
    if (hit >= 0) return hit;
  }
  return order.length;
}

function setEnabled(out, identifier, enabled) {
  const prompt = (out.prompts || []).find(item => item.identifier === identifier);
  if (prompt) prompt.enabled = enabled;
  for (const group of out.prompt_order || []) {
    const hit = group.order.findIndex(item => item.identifier === identifier);
    if (hit >= 0) {
      group.order[hit].enabled = enabled;
      continue;
    }
    if (enabled) group.order.splice(anchorIndex(out, group.order, identifier), 0, { identifier, enabled: true });
  }
}

export function setPromptEnabled(preset, identifier, enabled) {
  if (typeof identifier !== "string" || !identifier) throw new Error("缺少提示词 identifier");
  const out = copy(preset);
  if (!(out.prompts || []).some(item => item.identifier === identifier)) throw new Error(`提示词不存在: ${identifier}`);
  setEnabled(out, identifier, enabled === true);
  return out;
}

export function applyChoicePreset(preset, selections = {}) {
  const out = copy(preset);
  for (const group of optionGroups(out)) {
    const ids = selectedIds(group, selections[group.id]);
    if (ids === null) continue;
    if (group.exclusive && ids.size > 1) throw Error("请选择单项");
    for (const option of group.options) setEnabled(out, option.id, ids.has(option.id));
  }
  return out;
}

// 双容器同序：SillyTavern 可能用 100000 或 100001 取序，两份都写完整主顺序。
export function syncOrderContainers(preset) {
  const main = mainOrderOf(preset);
  if (!main) return preset;
  const canonical = copy(main.order);
  for (const group of preset.prompt_order) group.order = copy(canonical);
  for (const cid of [LEGACY_CID, MAIN_CID]) {
    if (!preset.prompt_order.some(group => Number(group.character_id) === cid)) preset.prompt_order.push({ character_id: cid, order: copy(canonical) });
  }
  return preset;
}

export function composePreset(preset, config = {}) {
  const selections = config.selections || config.choices || {};
  let out = applyChoicePreset(preset, selections);
  const mode = config.replyMode ?? config.lengthMode;
  const value = config.replyValue ?? config.lengthValue;
  if (mode && mode !== "none") applyLength(out, mode, value);
  syncOrderContainers(out);
  return out;
}

export function samplingOf(preset) {
  return Object.fromEntries(Object.entries(preset || {}).filter(([, value]) => value === null || ["string", "number", "boolean"].includes(typeof value)));
}

const rangePattern = /(word[_-]count[:：]\s*min:\s*)(\d+)(\s+max:\s*)(\d+)/i;
const notePattern = /\s*[，,]?\s*正文长度(?:约等于|不小于|不大于)\d+字/g;
export function bounds(p) {
  const id = optionGroups(p).find(group => group.id === "length")?.options.find(option => option.enabled)?.id;
  const prompt = (p.prompts || []).find(item => item.identifier === id);
  const hit = prompt?.content?.match(rangePattern);
  return hit && { prompt, min: Number(hit[2]), max: Number(hit[4]) };
}
export function changeRange(p, min, max) {
  const b = bounds(p);
  if (!b || ![min, max].every(Number.isSafeInteger) || min < 1 || max < min) throw Error("请输入有效字数范围，最小值须小于或等于最大值");
  b.prompt.content = b.prompt.content.replace(rangePattern, (_, a, n, c) => a + min + c + max);
}
// 保留原件 word_count 范围，只追加“正文长度”注记；重复应用不叠加。
export function applyLength(p, mode, n) {
  const b = bounds(p);
  if (!b || !mode || mode === "none") return;
  const op = { approx: "约等于", atLeast: "不小于", atMost: "不大于" }[mode];
  if (!op || !Number.isSafeInteger(n) || n < 1) throw Error("请检查回复长度");
  const cleaned = b.prompt.content.replace(notePattern, "");
  b.prompt.content = cleaned.replace(rangePattern, (_, a, min, c, max) => `${a}${min}${c}${max}，正文长度${op}${n}字`);
}

export function coverage(preset) {
  const entries = promptEntries(preset);
  const main = mainOrderOf(preset);
  return {
    name: String(preset?.name || ""),
    model: detectModel(preset, preset?.filename || ""),
    prompts: entries.length,
    order: main?.order?.length || 0,
    enabled: entries.filter(entry => entry.enabled).length,
    dormant: entries.filter(entry => entry.dormant).length,
    regex: Array.isArray(preset?.extensions?.regex_scripts) ? preset.extensions.regex_scripts.length : 0,
    sampling: samplingOf(preset),
    groups: optionGroups(preset).map(group => ({ id: group.id, label: group.label, count: group.options.length, enabled: group.options.filter(option => option.enabled).length, dormant: group.options.filter(option => option.dormant).length })),
    entries,
  };
}

export function coverageReport(presets = []) {
  return { generatedAt: new Date().toISOString(), models: presets.map(item => coverage(item)) };
}

function uuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `ny-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function makeHelperScript(file, payload) {
  if (payload?.type !== "script" || typeof payload.content !== "string") throw new Error("只识别 type=script 且含 content 字段的酒馆助手脚本 JSON");
  const fileName = typeof file === "string" ? file : file?.name;
  const button = payload.button && typeof payload.button === "object" ? copy(payload.button) : { enabled: false, buttons: [] };
  button.enabled = false;
  const script = { type: "script", enabled: false, name: String(payload.name || fileName || "语境织机"), id: typeof payload.id === "string" && payload.id ? payload.id : uuid(), content: payload.content, info: String(payload.info || "从 Ny Preset 导入的用户脚本"), button, data: payload.data && typeof payload.data === "object" ? copy(payload.data) : {}, export_with: payload.export_with && typeof payload.export_with === "object" ? copy(payload.export_with) : { data: false, button: false } };
  const gzipShell = /__SaussureGzipBootstrap__/.test(payload.content) && /DecompressionStream\s*\(\s*["\']gzip/.test(payload.content);
  return { script, gzipShell };
}

export function attachHelperScripts(preset, importedScripts = []) {
  const out = copy(preset);
  const extensions = out.extensions && typeof out.extensions === "object" ? out.extensions : {};
  const old = extensions.tavern_helper && typeof extensions.tavern_helper === "object" ? extensions.tavern_helper : {};
  const scripts = Array.isArray(old.scripts) ? copy(old.scripts) : [];
  const ids = new Set();
  for (const item of scripts) {
    if (item?.id) ids.add(item.id);
    for (const child of item?.type === "folder" && Array.isArray(item.scripts) ? item.scripts : []) if (child?.id) ids.add(child.id);
  }
  for (const original of importedScripts) {
    const item = copy(original);
    if (!item || typeof item.content !== "string") continue;
    if (ids.has(item.id)) continue;
    if (!item.id) item.id = uuid();
    ids.add(item.id); item.enabled = false;
    scripts.push(item);
  }
  out.extensions = { ...extensions, tavern_helper: { ...old, scripts, variables: old.variables || {} } };
  return out;
}
