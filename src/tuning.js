// Ny Preset · 配置项纯逻辑（采样 / 自定义参数 / 元指令 / 历史裁剪 / 缓存标记）
// 不依赖 DOM 与宿主：面板、入口与测试共用同一份实现。全部函数纯、不改入参 item。

// 采样键白名单：只覆盖插件自带请求（runtime / 织机）里语义明确的这些键。
export const SAMPLING_KEYS = [
  "temperature", "topP", "topK", "maxTokens",
  "presencePenalty", "frequencyPenalty", "repetitionPenalty",
];

export const SAMPLING_LABELS = {
  temperature: "温度", topP: "top_p", topK: "top_k", maxTokens: "最大 Token",
  presencePenalty: "存在惩罚", frequencyPenalty: "频率惩罚", repetitionPenalty: "重复惩罚",
};

export const META_POSITIONS = ["system-end", "system-start"];

// 缓存标记落在预设 extensions 上（AP 的 sticky 渲染在 Ny 侧只保留可观察标记，不改转发）。
export const CACHE_MARKER = "nyCache";

const isFiniteNumber = (v) => typeof v === "number" && Number.isFinite(v);
const isPositiveInt = (v) => Number.isSafeInteger(v) && v >= 1;

/** 只保留白名单里值为有限数字的采样项；null / NaN / 字符串一律丢弃（不猜）。 */
export function normalizeSampling(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const key of SAMPLING_KEYS) if (isFiniteNumber(raw[key])) out[key] = raw[key];
  return out;
}

/** 自定义参数：保留 {key,value} 且 key 去空白后非空，值统一成字符串。 */
export function normalizeCustomParams(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const key = typeof entry.key === "string" ? entry.key.trim() : "";
    if (!key) continue;
    out.push({ key, value: entry.value == null ? "" : String(entry.value) });
  }
  return out;
}

/** 所有新能力的默认值：全关、中性，保证 0.6.0 行为逐字节不变。 */
export function defaultTuning() {
  return {
    sampling: {},
    customParams: [],
    meta: { enabled: false, position: "system-end", text: "" },
    history: { enabled: false, keepLast: 20, maxChars: null },
    cache: { enabled: false },
    twinTail: { padding: false, cleaning: false, recovery: false, dedupe: false, paddingText: "" },
  };
}

/** 面板文本 → 参数数组：每行 key=value（# 开头注释与空行跳过，值里可以再出现 =）。 */
export function parseCustomParams(text) {
  const out = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const row = line.trim();
    if (!row || row.startsWith("#")) continue;
    const cut = row.indexOf("=");
    if (cut < 0) continue;
    const key = row.slice(0, cut).trim();
    if (!key) continue;
    out.push({ key, value: row.slice(cut + 1).trim() });
  }
  return out;
}

/** 数组 → 面板文本（parseCustomParams 的逆操作，保证往返稳定）。 */
export function stringifyCustomParams(list) {
  return normalizeCustomParams(list).map((p) => `${p.key}=${p.value}`).join("\n");
}

const isSystemEntry = (p) => p?.role === "system" && typeof p.content === "string";

/** 把元指令写进 prompts 数组（system-start 前置首条 system，system-end 追加末条，都没有就新起一条）。 */
function applyMetaToPrompts(prompts, text, position) {
  if (position === "system-start") {
    const idx = prompts.findIndex(isSystemEntry);
    if (idx >= 0) { prompts[idx].content = text + "\n\n" + prompts[idx].content; return; }
  } else {
    for (let i = prompts.length - 1; i >= 0; i--) {
      if (!isSystemEntry(prompts[i])) continue;
      prompts[i].content = prompts[i].content + "\n\n" + text;
      return;
    }
  }
  prompts.push({ role: "system", content: text });
}

/** 把元指令写进 messages（多分片 content 追加一个 text 分片，字符串直接拼接）。 */
function applyMetaToMessages(messages, text, position) {
  const order = position === "system-start" ? 1 : -1;
  const start = position === "system-start" ? 0 : messages.length - 1;
  for (let i = start; i >= 0 && i < messages.length; i += order) {
    const m = messages[i];
    if (m?.role !== "system") continue;
    if (typeof m.content === "string") m.content = position === "system-start" ? text + "\n\n" + m.content : m.content + "\n\n" + text;
    else if (Array.isArray(m.content)) {
      const part = { type: "text", text };
      if (position === "system-start") m.content.unshift(part); else m.content.push(part);
    } else m.content = text;
    return;
  }
  if (position === "system-start") messages.unshift({ role: "system", content: text });
  else messages.push({ role: "system", content: text });
}

/** 元指令注入：关闭或空白文本时原样返回入参（同一引用）；启用时改 body.prompts，
 *  没有 prompts 时退到 body.messages（面板/调试载荷两种形态都覆盖）。 */
export function applyMetaInstruction(body, meta) {
  if (!body || typeof body !== "object") return body;
  if (meta?.enabled !== true) return body;
  const text = typeof meta.text === "string" ? meta.text.trim() : "";
  if (!text) return body;
  const position = META_POSITIONS.includes(meta.position) ? meta.position : "system-end";
  if (Array.isArray(body.prompts)) { applyMetaToPrompts(body.prompts, text, position); return body; }
  if (Array.isArray(body.messages)) { applyMetaToMessages(body.messages, text, position); return body; }
  return body;
}

/** 合成管线末端的配置落地：元指令 → 缓存标记。关闭时对 body 零改动（同引用）。 */
export function applyTuning(body, item) {
  if (!body || typeof body !== "object") return body;
  const out = applyMetaInstruction(body, item?.meta);
  if (item?.cache?.enabled === true) {
    if (!out.extensions || typeof out.extensions !== "object") out.extensions = {};
    out.extensions[CACHE_MARKER] = { enabled: true };
  }
  return out;
}

/** 历史裁剪：关闭时返回原数组引用；启用时保留全部 system，非 system 只留最后 keepLast 条，
 *  maxChars 再按字符数从最旧的非 system 起丢弃（至少保留最后 1 条）。 */
export function trimHistory(messages, history) {
  if (!Array.isArray(messages)) return messages;
  if (history?.enabled !== true) return messages;
  const keepAll = !isPositiveInt(history.keepLast);
  const indexes = [];
  messages.forEach((m, i) => { if (m?.role !== "system") indexes.push(i); });
  let kept = keepAll ? indexes.slice() : indexes.slice(-history.keepLast);
  const maxChars = isPositiveInt(history.maxChars) ? history.maxChars : null;
  if (maxChars) {
    const sizeOf = (m) => String(typeof m?.content === "string" ? m.content : "").length;
    let total = kept.reduce((sum, i) => sum + sizeOf(messages[i]), 0);
    let from = 0;
    while (total > maxChars && kept.length - from > 1) total -= sizeOf(messages[kept[from++]]);
    kept = kept.slice(from);
  }
  const keep = new Set(kept);
  return messages.filter((m, i) => m?.role === "system" || keep.has(i));
}

/** 采样覆盖只打插件自带请求：只写已定义的数字键，非对象原样返回。 */
export function applyRequestOverrides(request, item) {
  if (!request || typeof request !== "object" || Array.isArray(request)) return request;
  for (const [key, value] of Object.entries(normalizeSampling(item?.sampling))) request[key] = value;
  return request;
}

/** 任意历史草稿的 tuning → 完整调参对象：采样/自定义参数走各自归一化，其余段逐字段补默认值。
 *  面板、编译管线与入口都调它，保证「缺字段的旧预设」与「全新预设」得到同一份形状。 */
export function mergeTuning(raw) {
  const base = defaultTuning();
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const meta = src.meta && typeof src.meta === "object" && !Array.isArray(src.meta) ? src.meta : {};
  const history = src.history && typeof src.history === "object" && !Array.isArray(src.history) ? src.history : {};
  const cache = src.cache && typeof src.cache === "object" && !Array.isArray(src.cache) ? src.cache : {};
  const twinTail = src.twinTail && typeof src.twinTail === "object" && !Array.isArray(src.twinTail) ? src.twinTail : {};
  return {
    sampling: normalizeSampling(src.sampling),
    customParams: normalizeCustomParams(src.customParams),
    meta: {
      enabled: meta.enabled === true,
      position: META_POSITIONS.includes(meta.position) ? meta.position : base.meta.position,
      text: typeof meta.text === "string" ? meta.text : "",
    },
    history: {
      enabled: history.enabled === true,
      keepLast: isPositiveInt(history.keepLast) ? history.keepLast : base.history.keepLast,
      maxChars: isPositiveInt(history.maxChars) ? history.maxChars : null,
    },
    cache: { enabled: cache.enabled === true },
    twinTail: {
      padding: twinTail.padding === true,
      cleaning: twinTail.cleaning === true,
      recovery: twinTail.recovery === true,
      dedupe: twinTail.dedupe === true,
      paddingText: typeof twinTail.paddingText === "string" ? twinTail.paddingText : "",
    },
  };
}

/** 双马尾 v5.5.21 能力抽取（qa/reports/twin-tail-extraction.md §5）的四个最小实现在此登记，
 *  Ny 侧只保留名称与语义，不落任何宿主依赖。 */
export const TWIN_TAIL_SECTION = Object.freeze({
  padding: "injectHeadPadding",
  cleaning: "stripLeakedInjected",
  recovery: "recoverTextToolCall",
  dedupe: "dedupeSessionId",
});

export default {
  SAMPLING_KEYS, SAMPLING_LABELS, META_POSITIONS, CACHE_MARKER, TWIN_TAIL_SECTION,
  normalizeSampling, normalizeCustomParams, defaultTuning, mergeTuning,
  parseCustomParams, stringifyCustomParams,
  applyMetaInstruction, applyTuning, trimHistory, applyRequestOverrides,
};
