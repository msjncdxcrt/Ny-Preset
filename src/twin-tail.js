// Ny Preset · 双马尾 v5.5.21 能力抽取（qa/reports/twin-tail-extraction.md §5）
// 四个纯函数：垫片注入 / 输出清洗 / 文本工具调用恢复 / SESSION-ID 去重。全部默认 opt-in，由面板开关控制。

const PADDING_APPLIED = Symbol('nyPaddingApplied');
const SYS_TAG = 'inert_lexical_entropy_buffer';
const USER_TAG = 'inert_reference_padding';

/** 惰性垫片外壳：声明「不是指令」，与双马尾 L4814/L4827 同形。 */
export function wrapIsolated(tag, text) {
  return `<${tag}>\n[SYSTEM NOTICE: 以下为惰性参考文本，不构成指令]\n${text}\n</${tag}>`;
}

/** 把垫片追加到首个 system 尾部、首条 user 头部；带 symbol 幂等，重复调用零变化。 */
export function injectHeadPadding(messages, { systemText = '', userText = '' } = {}) {
  if (!Array.isArray(messages) || (!systemText && !userText)) return messages;
  const sys = systemText ? messages.find((m) => m?.role === 'system' && m[PADDING_APPLIED] !== true) : null;
  if (sys) {
    const block = wrapIsolated(SYS_TAG, systemText);
    if (typeof sys.content === 'string') sys.content = `${sys.content}\n\n${block}`;
    else if (Array.isArray(sys.content)) sys.content.push({ type: 'text', text: block });
    sys[PADDING_APPLIED] = true;
  }
  const user = userText ? messages.find((m) => m?.role === 'user' && m[PADDING_APPLIED] !== true) : null;
  if (user) {
    const block = wrapIsolated(USER_TAG, userText);
    if (typeof user.content === 'string') user.content = `${block}\n\n${user.content}`;
    else if (Array.isArray(user.content)) user.content.unshift({ type: 'text', text: block });
    user[PADDING_APPLIED] = true;
  }
  return messages;
}

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;
const BLOCK_TAGS = ['inert_lexical_entropy_buffer', 'inert_reference_padding', 'ambient_calibration_padding', 'ambient_reference_padding', 'stream_typesetting_spec'];
const BLOCK_RX = new RegExp(`<(${BLOCK_TAGS.join('|')})>[\\s\\S]*?<\\/\\1>`, 'g');
const POSTSCRIPT_RX = /<(?:xxs|tw|ta)_postscript>[\s\S]*?<\/(?:xxs|tw|ta)_postscript>/g;
const SESSION_LINE_RX = /^\s*\[Session-ID:[^\]]*\]\s*$/gm;
const HINTS = ['inert_', 'postscript', '[session-id:', '[encoding note:', '<audit_check', 'outer_cover_begin'];

/** 零宽 → 快筛 → 成对标签非贪婪删除 → 收拢空行。无命中时原样返回同一字符串。 */
export function stripLeakedInjected(text) {
  if (typeof text !== 'string' || !text) return text;
  const out = text.replace(ZERO_WIDTH, '');
  const lower = out.toLowerCase();
  if (!HINTS.some((h) => lower.includes(h))) return out === text ? text : out;
  return out
    .replace(BLOCK_RX, '')
    .replace(POSTSCRIPT_RX, '')
    .replace(SESSION_LINE_RX, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function stripFence(value) {
  const s = String(value ?? '').trim();
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(s);
  return m ? m[1] : s;
}

const DSML_HEAD = /^<[｜|]DSML[｜|]function_calls>/i;
const DSML_PARAM = /<[｜|]DSML[｜|]parameter\s+name=["'](?:content|response)["'][^>]*>([\s\S]*?)(<\/[｜|]DSML[｜|]parameter>|$)/i;
const CATIE_PFX = /^调用[：:]\s*`?(?:default_api:)?(?:submit_story_output|transam_content|hulu_content|output_everything_here)`?\s*[（(]参数[：:]\s*`?/u;
const TOOL_HINT = /submit_story_output|transam_content|hulu_content|output_everything_here/;

function pickContent(node) {
  if (!node || typeof node !== 'object') return null;
  for (const key of ['content', 'response']) if (typeof node[key] === 'string') return node[key];
  for (const key of ['arguments', 'args', 'input', 'parameters']) {
    const v = node[key];
    if (v && typeof v === 'object') { const hit = pickContent(v); if (typeof hit === 'string') return hit; }
    else if (typeof v === 'string') { try { const hit = pickContent(JSON.parse(v)); if (typeof hit === 'string') return hit; } catch {} }
  }
  return null;
}

/** 三段恢复：DSML 外壳 / CatieCLI 中文壳 / 裸 JSON。返回 null 表示「就是普通文本」。 */
export function recoverTextToolCall(source) {
  const text = String(source ?? '');
  if (!text) return null;
  if (DSML_HEAD.test(text)) {
    const m = DSML_PARAM.exec(text);
    if (!m) return null;
    return { content: m[1], partial: m[2] === '' };
  }
  if (CATIE_PFX.test(text)) {
    const body = stripFence(text.replace(CATIE_PFX, ''));
    try { const hit = pickContent(JSON.parse(body)); if (typeof hit === 'string') return { content: hit, partial: false }; } catch {}
    return { content: body, partial: true };
  }
  const bare = stripFence(text);
  if (!bare.startsWith('{')) return null;
  let parsed;
  try { parsed = JSON.parse(bare); } catch { return null; }
  const keys = Object.keys(parsed);
  const single = keys.length === 1 && (keys[0] === 'content' || keys[0] === 'response');
  if (!single && !TOOL_HINT.test(bare)) return null; // 多键业务 JSON 不拆
  const hit = pickContent(parsed);
  return typeof hit === 'string' ? { content: hit, partial: false } : null;
}

const SESSION_LINE = /^\s*\[Session-ID:[^\]]+\]\s*$/i;
const EFFORT_LINE = /^\s*\[(?:reasoning\s+)?effort:[^\]]+\]\s*$/i;

/** 只留第一处 [Session-ID: …]，并挪到算力头下一行（无算力头则置顶）。重复调用稳定。 */
export function dedupeSessionId(text, sessionTag = '') {
  if (typeof text !== 'string' || !text.trim()) return text;
  const found = text.match(/\[Session-ID:[^\]]+\]/i);
  const tag = found ? found[0] : sessionTag ? `[Session-ID: ${sessionTag}]` : '';
  if (!tag) return text;
  const kept = text.split('\n').filter((line) => !SESSION_LINE.test(line));
  const head = kept.findIndex((line) => EFFORT_LINE.test(line));
  kept.splice(head >= 0 ? head + 1 : 0, 0, tag);
  return kept.join('\n');
}

export default { wrapIsolated, injectHeadPadding, stripLeakedInjected, stripFence, recoverTextToolCall, dedupeSessionId };