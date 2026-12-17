export const STORAGE_KEY = "ny-preset.library.v1";

export const GROUPS = [
  { id: "voice", label: "人称 / 视角", exclusive: true, patterns: [/^👤/] },
  { id: "length", label: "字数", exclusive: true, patterns: [/字数/] },
  { id: "paragraph", label: "段落", exclusive: true, patterns: [/^本体-/] },
  { id: "style", label: "文风", exclusive: true, patterns: [/文风|专属定制文风/] },
  {id:"mode",label:"扩写 / 续写",exclusive:true,patterns:[/^[✮▪](扩写|续写模式)/]},
  {id:"parallel",label:"平行故事",exclusive:true,patterns:[/平行故事/]},
  {id:"language",label:"双语输出",exclusive:true,patterns:[/双语输出/]},
  {id:"time",label:"时间框",exclusive:true,patterns:[/时间框/]},
  {id:"summary",label:"总结",exclusive:true,patterns:[/^▪(总结-|全篇实时总结)/]},
  {id:"speech",label:"代写控制",exclusive:true,patterns:[/防抢话|^➡️抢话/]},
  {id:"extra",label:"辅助开关",exclusive:false,patterns:[/心理透视|格式加强|user视角的四个选项|防重复|防全知|^↪️转述|^📌衔接加强|动态状态栏|续写自带抗截断/]},
];

export const copy = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const matches = (group, prompt) => group.patterns.some((rx) => rx.test(String(prompt?.name || "")));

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
  // Ny keeps dormant prompts outside the order. Preserve these verbatim.
  if (![...orderIds].some(id => seen.has(id))) throw new Error("排序表与提示词没有匹配项");
  return copy(raw);
}

export function detectModel(preset, filename = "") {
  const input = `${filename} ${preset?.name || ""} ${(preset?.prompts || []).map((item) => item.name || "").slice(0, 20).join(" ")}`.toLowerCase();
  return /gemini|gimini|google/.test(input) ? "gemini" : /claude|anthropic/.test(input) ? "claude" : "custom";
}

export function optionGroups(preset) {
  const order = preset.prompt_order.find(g => Number(g.character_id) === 100001)?.order ?? preset.prompt_order[0].order;
  const enabled = new Map(order.map(item => [item.identifier, item.enabled]));
  return GROUPS.map((group) => ({
    id: group.id, label: group.label, exclusive: group.exclusive,
    options: (preset.prompts || []).filter((prompt) => enabled.has(prompt.identifier) && matches(group, prompt)).map((prompt) => ({
      id: prompt.identifier, name: String(prompt.name || prompt.identifier), enabled: enabled.get(prompt.identifier) ?? prompt.enabled === true,
    })),
  })).filter((group) => group.options.length > 0);
}

function selectedIds(group, selected) {
  if (selected === undefined) return null;
  const values = Array.isArray(selected) ? selected : [selected];
  const names = new Set(values.map((value) => String(value)));
  return new Set(group.options.filter((item) => names.has(item.id) || names.has(item.name)).map((item) => item.id));
}

export function applyChoicePreset(preset, selections = {}) {
  const out = copy(preset);
  const updates = new Map();
  for (const group of optionGroups(out)) {
    const ids = selectedIds(group, selections[group.id]);
    if (ids === null) continue;
    if (group.exclusive && ids.size > 1) throw Error("请选择单项");
    for (const option of group.options) updates.set(option.id, ids.has(option.id));
  }
  for (const prompt of out.prompts) if (updates.has(prompt.identifier)) prompt.enabled = updates.get(prompt.identifier);
  for (const group of out.prompt_order) for (const item of group.order) if (updates.has(item.identifier)) item.enabled = updates.get(item.identifier);
  return out;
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

export function samplingOf(preset) {
  const keys = ["temperature", "top_p", "top_k", "top_a", "min_p", "repetition_penalty", "frequency_penalty", "presence_penalty", "openai_max_context", "openai_max_tokens", "seed"];
  return Object.fromEntries(keys.filter((key) => preset[key] !== undefined).map((key) => [key, preset[key]]));
}
const rangePattern = /(word[_-]count[:：]\s*min:\s*)(\d+)(\s+max:\s*)(\d+)/i;
export function bounds(p) {
  const id = optionGroups(p).find(g=>g.id==="length")?.options.find(x=>x.enabled)?.id;
  const prompt=p.prompts.find(q=>q.identifier===id);
  const hit=prompt?.content?.match(rangePattern);
  return hit && {prompt,min:Number(hit[2]),max:Number(hit[4])};
}
export function changeRange(p,min,max){
  const b=bounds(p);
  if(!b || ![min,max].every(Number.isSafeInteger) || min<1 || max<min) throw Error("请输入有效字数范围，最小值须小于或等于最大值");
  b.prompt.content=b.prompt.content.replace(rangePattern,(_,a,n,c)=>a+min+c+max);
}
export function applyLength(p,mode,n){
  const b=bounds(p);if(!b||!mode||mode==="none")return;
  const op={approx:"约等于",atLeast:"不小于",atMost:"不大于"}[mode];
  if(!op||!Number.isSafeInteger(n)||n<1)throw Error("请检查回复长度");
  b.prompt.content=b.prompt.content.replace(rangePattern,(_,a)=>a.split("min:")[0]+`正文长度${op}${n}字`);
}
