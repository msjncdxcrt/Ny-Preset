import test from 'node:test';
import assert from 'node:assert/strict';
import { wrapIsolated, injectHeadPadding, stripLeakedInjected, stripFence, recoverTextToolCall, dedupeSessionId } from '../src/twin-tail.js';

test('垫片注入：首个 system 尾部与首条 user 头部，重复调用幂等', () => {
  const m = [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }];
  injectHeadPadding(m, { systemText: 'pad', userText: 'upad' });
  injectHeadPadding(m, { systemText: 'pad', userText: 'upad' });
  assert.equal((m[0].content.match(/inert_lexical_entropy_buffer/g) || []).length, 2);
  assert.equal(m[0].content, 'S\n\n' + wrapIsolated('inert_lexical_entropy_buffer', 'pad'));
  assert.equal(m[1].content, wrapIsolated('inert_reference_padding', 'upad') + '\n\nU');
});
test('垫片注入：空文本返回原数组不变', () => {
  const m = [{ role: 'system', content: 'S' }];
  assert.equal(injectHeadPadding(m, {}), m);
  assert.equal(m[0].content, 'S');
});
test('输出清洗：零宽删掉，成对垫片删掉，普通回复原样同一字符串', () => {
  assert.equal(stripLeakedInjected('正文' + String.fromCharCode(0x200b) + '继续'), '正文继续');
  assert.equal(stripLeakedInjected('<inert_reference_padding>\nxxx\n</inert_reference_padding>正文'), '正文');
  const plain = '普通回复';
  assert.equal(stripLeakedInjected(plain), plain);
});
test('文本工具调用恢复：裸 JSON / 中文壳 / 多键业务 JSON 不拆', () => {
  assert.deepEqual(recoverTextToolCall('{"content":"正文"}'), { content: '正文', partial: false });
  assert.deepEqual(recoverTextToolCall('调用：submit_story_output(参数：{"content":"乙"}'), { content: '乙', partial: false });
  assert.equal(recoverTextToolCall('{"a":1,"b":2}'), null);
});
test('stripFence 去掉 json 围栏', () => {
  assert.equal(stripFence('```json\n{"content":"x"}\n```'), '{"content":"x"}');
});
test('SESSION-ID 去重：只留第一处并挪到算力头下一行，幂等', () => {
  const twice = '[Reasoning effort: high]\n[Session-ID: SID_a]\n正文\n[Session-ID: SID_b]';
  assert.equal(dedupeSessionId(twice), '[Reasoning effort: high]\n[Session-ID: SID_a]\n正文');
  assert.equal(dedupeSessionId(dedupeSessionId(twice)), dedupeSessionId(twice));
  assert.equal(dedupeSessionId('正文'), '正文');
});

test('applyTwinTail：四个开关全开时，请求的 messages 被垫片/清洗/恢复/去重', async () => {
  const { applyTwinTail } = await import('../index.js');
  const out = { messages: [
    { role: 'system', content: 'S' },
    { role: 'user', content: 'U' },
    { role: 'assistant', content: '[Session-ID: A]\n{"content":"正文"}\n[Session-ID: B]' },
  ] };
  applyTwinTail(out, { padding: true, paddingText: 'pad', cleaning: true, recovery: true, dedupe: true });
  assert.ok(out.messages[0].content.includes('inert_lexical_entropy_buffer'));
  assert.ok(out.messages[1].content.includes('inert_reference_padding'));
  assert.equal(out.messages[2].content.includes('[Session-ID: B]'), false);
  assert.ok(out.messages[2].content.includes('正文'));
});
test('applyTwinTail：关闭时不改 out', async () => {
  const { applyTwinTail } = await import('../index.js');
  const out = { messages: [{ role: 'assistant', content: 'x' + String.fromCharCode(0x200b) }] };
  const before = JSON.stringify(out);
  applyTwinTail(out, { padding: false, cleaning: false, recovery: false, dedupe: false });
  assert.equal(JSON.stringify(out), before);
});