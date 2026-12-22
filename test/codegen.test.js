import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { colour, generate, LANGUAGES } from '../public/codegen.js';

const RAW = '{"id":12345678901234567890,"price":0.00000001,"name":"کیف \\"پول\\" $x ${y} \'q\' `b` \\\\n","class":null,"items":[{"user-id":1,"tags":["a"]},{"user-id":2,"tags":[],"extra":true}],"mixed":[1,"a"],"empty":{},"none":[]}';
export const ENTRY = { method: 'POST', url: 'https://api.test/v1/users/42/orders?page=2&token=abc&q=%D8%B3', status: 201, startedAt: 1, request: { headers: { Authorization: 'Bearer secret-token-1', 'content-type': 'application/json', 'X-Name': "it's $5" }, text: RAW }, response: { headers: { 'content-type': 'application/json' }, text: RAW } };

test('every language leaves secrets out by default, and has them when asked', () => {
  for (const id of Object.keys(LANGUAGES)) assert.ok(!generate(id, ENTRY).code.includes('secret-token-1'), id);
  assert.match(generate('curl', ENTRY, { redact: false }).code, /secret-token-1/);
  assert.match(generate('curl', ENTRY).code, /YOUR_AUTHORIZATION/);
});
test('numbers and text keep their exact form', () => {
  for (const id of ['fetch', 'axios', 'python', 'go', 'php-curl', 'okhttp', 'curl', 'http']) assert.ok(generate(id, ENTRY).code.includes('12345678901234567890') && generate(id, ENTRY).code.includes('0.00000001') && generate(id, ENTRY).code.includes('کیف'), id);
  assert.match(generate('kotlin-serialization', ENTRY).code, /val price: JsonPrimitive,/);
  assert.match(generate('kotlin-data', ENTRY).code, /val id: BigInteger,\n    val price: BigDecimal,/);
  assert.match(generate('kotlin-data', ENTRY).code, /val `class`: Any\? = null/);
  assert.match(generate('ts-interface', ENTRY).code, /"user-id": number;[\s\S]*extra\?: boolean;/);
});
test('JavaScript, TypeScript and JSON output parse', async () => {
  const parse = (code) => { const r = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: code, encoding: 'utf8' }); return r.status === 0 ? '' : r.stderr; };
  for (const id of ['fetch', 'axios']) assert.equal(parse(generate(id, ENTRY).code), '', id);
  for (const id of ['ts-interface', 'ts-type', 'nuxt', 'vue', 'zod']) assert.equal(parse(stripTypeScriptTypes(generate(id, ENTRY).code)), '', id);
  for (const id of ['openapi', 'postman', 'json-schema']) JSON.parse(generate(id, ENTRY).code);
  assert.ok(JSON.parse(generate('openapi', ENTRY).code).paths['/v1/users/{id}/orders'].post.responses['201']);
});
test('the generated fetch really sends the same body', async () => {
  const { code } = generate('fetch', ENTRY, { redact: false });
  let seen;
  await new Function('fetch', 'console', `return (async () => { ${code} })()`)(async (url, init) => { seen = { url, init }; return { ok: true, text: async () => '' }; }, { log() {} });
  assert.deepEqual([seen.url, seen.init.body, seen.init.headers.Authorization], [ENTRY.url, RAW, 'Bearer secret-token-1']);
});
const python = spawnSync('python', ['--version']).status === 0;
test('Python output parses', { skip: !python && 'Python is not installed' }, () => {
  const r = spawnSync('python', ['-I', '-c', 'import ast,sys; ast.parse(sys.stdin.buffer.read().decode())'], { input: generate('python', ENTRY).code });
  assert.equal(r.status, 0, String(r.stderr));
});
test('empty, plain and list answers do not break any language', () => {
  for (const text of ['', 'plain', '[]', '[1,2]', '[{"a":1}]', 'null', '{"a":{}}']) for (const id of Object.keys(LANGUAGES)) assert.ok(generate(id, { ...ENTRY, method: 'GET', request: { headers: {}, text: '' }, response: { headers: {}, text } }).code, `${id} ${text}`);
  assert.equal(colour('val a = "x" // y').map(([t]) => t).join(''), 'val a = "x" // y');
});
