// LittleWhiteBox 声明式配置助手：解析正则、清洗、标签抽取、宿主请求映射。
// 仅读取预设 JSON 中的配置字段，不执行任何 commands 代码，不使用 eval / new Function。

export const DEFAULT_TAG_REGEX = /\[([^\s\[\]\/]+)(?:\s[^\[\]]*?)?\]([\s\S]*?)\[\/\1\]/g;
export const CLEAN_FALLBACK = { anchors: ["</think>"], blockTags: ["statusblock", "options", "other"], stripComments: true };

/** 解析原件 extractRegex（形如 "/pat/flags" 或裸 pattern），返回 {pattern, flags}；失败回退内置正则。 */
export function parseTagRegex(input) {
  const raw = String(input || "").trim();
  if (!raw) return { pattern: DEFAULT_TAG_REGEX.source, flags: "g" };
  let pattern = raw;
  let flags = "g";
  if (raw.startsWith("/")) {
    const last = raw.lastIndexOf("/");
    if (last > 0) {
      pattern = raw.slice(1, last);
      flags = raw.slice(last + 1).replace(/[^gimsuy]/g, "");
    }
  }
  if (!flags.includes("g")) flags += "g";
  try {
    new RegExp(pattern, flags);
    return { pattern, flags };
  } catch {
    return { pattern: DEFAULT_TAG_REGEX.source, flags: "g" };
  }
}

export function regexOf(input) {
  if (input instanceof RegExp) {
    let flags = input.flags.replace(/[^gimsuy]/g, "");
    if (!flags.includes("g")) flags += "g";
    return new RegExp(input.source, flags);
  }
  const parsed = parseTagRegex(input);
  return new RegExp(parsed.pattern, parsed.flags);
}

export function escapeRegex(text) {
  return String(text || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 原件 clean 配置：anchors 取最早命中处截断其后；删除成对/自闭合 blockTags；删除 HTML 注释。 */
export function cleanLwb(text, cfg) {
  let s = String(text || "");
  if (!cfg || typeof cfg !== "object") return s;
  const anchors = Array.isArray(cfg.anchors) ? cfg.anchors.filter(Boolean) : [];
  if (anchors.length) {
    const lower = s.toLowerCase();
    let cut = -1;
    for (const raw of anchors) {
      const needle = String(raw || "").toLowerCase();
      if (!needle) continue;
      const pos = lower.indexOf(needle);
      if (pos !== -1) {
        const end = pos + needle.length;
        cut = cut === -1 ? end : Math.min(cut, end);
      }
    }
    if (cut > -1) s = s.slice(cut);
  }
  const blocks = Array.isArray(cfg.blockTags) ? cfg.blockTags : [];
  for (const rawTag of blocks) {
    const tag = escapeRegex(String(rawTag || "").trim());
    if (!tag) continue;
    s = s.replace(new RegExp("<\\s*" + tag + "\\b[\\s\\S]*?<\\s*\\/\\s*" + tag + "\\s*>", "ig"), "");
    s = s.replace(new RegExp("<\\s*" + tag + "\\b[^>]*\\/\\s*>", "ig"), "");
  }
  if (cfg.stripComments) s = s.replace(/<!--[\s\S]*?-->/g, "");
  return s;
}

/** 抽取标签正文：先剥思维块与围栏，再省略 Markdown 强调；LWB clean 在 cleanText 之后施加。 */
export function extractWith(text, regex, cfg, cleanText) {
  const source = String(text || "").replace(/<(think|thinking|script|style)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, " ").replace(/```[\s\S]*?```/g, " ");
  const tags = {};
  const re = regexOf(regex || DEFAULT_TAG_REGEX);
  let match;
  while ((match = re.exec(source)) !== null) {
    if (match[0] === "") { re.lastIndex += 1; continue; }
    const name = String(match[1] || "").trim();
    let body = cleanText(match[2]);
    if (cfg && typeof cfg === "object") body = cleanText(cleanLwb(body, cfg));
    if (!name || !body) continue;
    tags[name] = tags[name] ? tags[name] + "\n" + body : body;
  }
  return tags;
}

/** 模板支撑：取消息纯文本（兼容 mes / content 字符串 / 多段 content 数组）。 */
export function textOfMessage(message) {
  if (!message || typeof message !== "object") return "";
  if (typeof message.mes === "string") return message.mes.replace(/\r\n/g, "\n");
  if (typeof message.content === "string") return message.content.replace(/\r\n/g, "\n");
  if (Array.isArray(message.content)) {
    return message.content.filter((p) => p && p.type === "text" && typeof p.text === "string").map((p) => p.text.replace(/\r\n/g, "\n")).join("\n");
  }
  return "";
}

/** 原件 resolveHistoryPlaceholder：把 {$historyN} 换成末 N 条 "speaker：\n正文"（正文过 clean）。 */
export function renderHistory(ctx, history, depth, cfg, cleanText) {
  const list = Array.isArray(history) ? history : [];
  const count = Math.max(1, Math.min(200, Number.isFinite(Number(depth)) ? Number(depth) : 12));
  const lines = [];
  const start = Math.max(0, list.length - count);
  for (let i = start; i < list.length; i++) {
    const msg = list[i];
    if (!msg || msg.is_system) continue;
    const isUser = !!msg.is_user;
    const name = typeof msg.name === "string" && msg.name.trim() ? msg.name.trim() : "";
    const fallback = isUser ? (ctx && (ctx.name1 || ctx.userName)) || "USER" : (ctx && (ctx.name2 || ctx.charName)) || "ASSISTANT";
    const speaker = name || fallback;
    let content = textOfMessage(msg).trim();
    if (content) { content = cleanText(cleanLwb(content, cfg || CLEAN_FALLBACK)); }
    lines.push(speaker + "：");
    if (content) lines.push(content);
    lines.push("");
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** 把运行时的 generate 请求对象映射为酒馆 ctx.generate 可接受的顶层参数；采样参数为 0 也保留。 */
export function toHostRequest(req, defaults = {}) {
  if (!req || typeof req !== "object") return req;
  const out = { ...defaults };
  for (const key of ["messages", "model", "temperature", "top_p", "top_k", "presence_penalty", "frequency_penalty", "max_tokens", "stream"]) {
    if (req[key] !== undefined && req[key] !== null) out[key] = req[key];
  }
  if (req.gen && typeof req.gen === "object") {
    for (const [key, value] of Object.entries(req.gen)) {
      if (value !== undefined && value !== null) out[key] = value;
    }
  }
  if (req.api && typeof req.api === "object") {
    out.api = { ...req.api };
    for (const key of ["provider", "url", "model"]) {
      if (req.api[key] !== undefined && req.api[key] !== null && out[key] === undefined) out[key] = req.api[key];
    }
  }
  // 兼容：若只有 messages 没有 prompt，仍带上 prompt 名称供只认 prompt 的宿主使用。
  if (out.prompt === undefined && req.name) out.prompt = req.name;
  return out;
}

/** 把 Ny 内部请求（messages / prompt / 采样覆盖）转换为 TavernHelper.generateRaw 的静默配置。
 *  关键：ordered_prompts 全量给出，不走酒馆当前聊天历史；should_silence=true 不占发送按钮；
 *  不把原件 api.url / api.model 元数据当真实连接，当前连接由宿主管理。 */
export function toQuietConfig(req, defaults = {}) {
  const src = req && typeof req === "object" ? req : {};
  const raw = Array.isArray(src.messages) ? src.messages : null;
  let ordered;
  if (raw) {
    ordered = [];
    for (const m of raw) {
      if (!m || typeof m !== "object") continue;
      const role = m.role === "assistant" || m.role === "system" ? m.role : "user";
      let content = m.content;
      if (Array.isArray(content)) content = content.filter((p) => p && typeof p.text === "string").map((p) => p.text).join("\n");
      if (typeof content !== "string") content = typeof m.text === "string" ? m.text : "";
      if (!content) continue;
      ordered.push({ role, content });
    }
  } else {
    const text = typeof src.prompt === "string" ? src.prompt : typeof src.user_input === "string" ? src.user_input : Array.isArray(defaults.ordered_prompts) ? null : "";
    ordered = Array.isArray(defaults.ordered_prompts) ? defaults.ordered_prompts.map((p) => ({ ...p })) : [{ role: "user", content: text || "" }];
  }
  const config = { ordered_prompts: ordered, should_silence: true, should_stream: false };
  const generationId = src.generation_id ?? defaults.generation_id;
  if (generationId) config.generation_id = String(generationId);
  const numeric = {
    temperature: ["temperature", (v) => v >= 0],
    top_p: ["top_p", (v) => v > 0 && v <= 1],
    top_k: ["top_k", (v) => Number.isInteger(v) && v >= 1],
    max_tokens: ["max_tokens", (v) => Number.isInteger(v) && v >= 1],
    presence_penalty: ["presence_penalty", (v) => v >= -2 && v <= 2],
    frequency_penalty: ["frequency_penalty", (v) => v >= -2 && v <= 2],
  };
  const alias = { topP: "top_p", topK: "top_k", maxTokens: "max_tokens", presencePenalty: "presence_penalty", frequencyPenalty: "frequency_penalty", repetitionPenalty: "repetition_penalty" };
  const pick = (key) => {
    // 顶层字段（面板调参覆盖）优先于原件 gen；0 是有意义的值，但不能越界。
    for (const k of [key, Object.keys(alias).find((a) => alias[a] === key)]) {
      if (k && src[k] !== undefined && src[k] !== null) return src[k];
    }
    if (src.gen && typeof src.gen === "object" && src.gen[key] !== undefined && src.gen[key] !== null) return src.gen[key];
    return undefined;
  };
  const api = {};
  for (const [key, [outKey, ok]] of Object.entries(numeric)) {
    const v = pick(key);
    if (typeof v === "number" && Number.isFinite(v) && ok(v)) api[outKey] = v;
  }
  if (Object.keys(api).length) config.custom_api = api;
  return config;
}

export default { DEFAULT_TAG_REGEX, CLEAN_FALLBACK, parseTagRegex, regexOf, escapeRegex, cleanLwb, extractWith, textOfMessage, renderHistory, toHostRequest, toQuietConfig };
