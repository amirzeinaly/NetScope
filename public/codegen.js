// Turns captured requests into code, from templates and the shape of the data. Pure functions, no guessing beyond what was seen.
import { createRedactor } from './redact.js';
import { SNIPPETS } from './snippets.js';
import { emptyShape, learn, nullable, templateOf, toJsonSchema, typesOf } from './schema.js';
import { formatJson } from './json.js';

export const CODE_OPTIONS = { name: '', pkg: 'com.example.api', naming: 'camel', nullable: false, headers: true, cookies: false, body: true, comments: true, example: false, redact: true, baseUrl: true };
const SKIP = ['host', 'content-length', 'connection', 'proxy-connection', 'transfer-encoding', 'accept-encoding'];

/* Names and strings */
const words = (s) => String(s).replace(/([a-z\d])([A-Z])/g, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const cap = (w) => w[0].toUpperCase() + w.slice(1);
export const pascal = (s) => { const out = words(s).map((w) => cap(w.toLowerCase())).join(''); return /^\p{L}/u.test(out) ? out : `N${out}`; };
export const camel = (s) => { const [first = 'value', ...rest] = words(s), out = first.toLowerCase() + rest.map((w) => cap(w.toLowerCase())).join(''); return /^\p{L}/u.test(out) ? out : `_${out}`; };
const snake = (s) => { const out = words(s).map((w) => w.toLowerCase()).join('_') || 'value'; return /^\d/.test(out) ? `_${out}` : out; };
const single = (w) => /ies$/i.test(w) ? w.replace(/ies$/i, 'y') : /(ss|us|is)$/i.test(w) ? w : /s$/i.test(w) ? w.slice(0, -1) : w;
const js = (v) => JSON.stringify(v).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
const kt = (s) => JSON.stringify(s).replace(/\\[\s\S]/g, (m) => m === '\\f' ? '\\u000C' : m).replaceAll('$', '\\$');
const php = (s) => `'${String(s).replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
const py = (s) => js(s);
const goText = (s) => !s.includes('`') && s.includes('\n') ? `\`${s}\`` : JSON.stringify(s).replace(/\\u([dD][89abAB][\da-fA-F]{2})\\u([dD][c-fC-F][\da-fA-F]{2})/g, (_, a, b) => String.fromCharCode(parseInt(a, 16), parseInt(b, 16)));
const indent = (text, by) => text.split('\n').map((l) => l && by + l).join('\n');
const KT_WORDS = 'as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while'.split(' ');

/* What to generate from. Secrets become placeholders unless the user wants the real values. */
function prepare(entry, input) {
  const o = { ...CODE_OPTIONS, ...input }, r = createRedactor(o.redaction, o.secrets), url = URL.parse(entry.url), path = url?.pathname ?? '/', last = path.split('/').filter((p) => p && !/^\d+$|^v\d+$|^[\da-f-]{16,}$/i.test(p)).at(-1) ?? 'Api';
  const headers = Object.entries(entry.request?.headers ?? {}).filter(([k]) => o.headers && !k.startsWith(':') && !SKIP.includes(k.toLowerCase()) && (o.cookies || k.toLowerCase() !== 'cookie')).flatMap(([k, v]) => [v].flat().map((x) => [k, o.redact ? (r.hides(k) ? `YOUR_${k.toUpperCase().replace(/[^A-Z\d]+/g, '_')}` : r.header(k, x)) : String(x)]));
  const clean = (text) => text && (o.redact ? r.text(text).replaceAll('••••••', 'REDACTED') : text), full = o.redact ? r.url(entry.url).replaceAll('••••••', 'REDACTED') : entry.url, body = o.body && !['GET', 'HEAD'].includes(entry.method) ? clean(entry.request?.text) : undefined;
  return { ...o, method: entry.method, url: full, origin: url?.origin ?? '', path, rest: full.slice((url?.origin ?? '').length), query: [...(URL.parse(full)?.searchParams ?? [])], headers, body, json: body !== undefined && formatJson(body) !== undefined ? formatJson(body) : undefined, reply: clean(entry.response?.text), status: entry.status, name: pascal(o.name || single(last)), type: String([entry.request?.headers['content-type'] ?? ''].flat()[0]) };
}
const reply = (c) => c.shapes?.response ?? learn([c.reply ?? '']), sent = (c) => c.shapes?.request ?? learn([c.body ?? '']);
const property = (c, json) => c.naming === 'snake' ? snake(json) : c.naming === 'original' && /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(json) ? json : camel(json);

/* Classes found in a shape, outermost first. An array at the top names its items. */
function models(shape, root, used = new Set()) {
  const out = [];
  const free = (name) => { let n = name, i = 2; while (used.has(n)) n = `${name}${i++}`; used.add(n); return n; };
  const kind = (s, name) => {
    const types = typesOf(s);
    if (types.length > 1) return { kind: 'any' };
    if (!types.length) return { kind: 'unknown' };
    if (types[0] === 'array') return { kind: 'list', of: s.items?.count ? { ...kind(s.items, single(name)), nullable: nullable(s.items) } : { kind: 'unknown' } };
    if (types[0] !== 'object') return { kind: types[0], big: types[0] === 'integer' ? Math.max(0, ...(s.examples ?? []).map((x) => x.replace('-', '').length)) : 0 };
    if (!Object.keys(s.props ?? {}).length) return { kind: 'map' };
    const model = { name: free(name), fields: [] };
    out.push(model);
    model.fields = Object.entries(s.props).map(([json, p]) => ({ json, type: kind(p, pascal(json)), nullable: nullable(p) || !typesOf(p).length, optional: p.count < (s.types.object ?? 0), example: p.examples?.[0] }));
    return { kind: 'model', name: model.name };
  };
  const type = kind(shape, root);
  return { type, list: out };
}
const note = (c, mark, shape, what = 'Draft') => c.comments ? [`${mark} ${what}: inferred from ${shape.count} captured ${shape.count === 1 ? 'sample' : 'samples'}. Check what is optional before relying on it.`] : [];
const optional = (c, f) => c.nullable || f.nullable || f.optional;

/* Kotlin */
function kotlinType(t, c, exact) {
  const map = { string: 'String', boolean: 'Boolean', integer: t.big > 18 ? exact.integer : t.big > 9 ? 'Long' : c.shapes ? 'Long' : 'Int', number: exact.number, any: exact.any, unknown: exact.any, map: exact.map };
  return t.kind === 'model' ? t.name : t.kind === 'list' ? `List<${kotlinType(t.of, c, exact)}${t.of.nullable || t.of.kind === 'unknown' ? '?' : ''}>` : map[t.kind];
}
const KOTLINX = { integer: 'JsonPrimitive', number: 'JsonPrimitive', any: 'JsonElement', map: 'JsonObject' }, PLAIN = { integer: 'BigInteger', number: 'BigDecimal', any: 'Any', map: 'Map<String, Any?>' };
const safeKt = (n) => KT_WORDS.includes(n) || !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(n) ? `\`${n}\`` : n;
function kotlinClasses(shape, name, c, serial, used) {
  const { type, list } = models(shape, name, used), exact = serial ? KOTLINX : PLAIN;
  const code = list.map((m) => {
    const seen = new Set();
    return [...(serial ? ['@Serializable'] : []), `data class ${m.name}(`, ...m.fields.map((f) => {
      let p = property(c, f.json);
      while (seen.has(p)) p += '_';
      seen.add(p);
      const maybe = optional(c, f), example = c.example && f.example !== undefined ? ` // ${f.example.replace(/\s+/g, ' ').slice(0, 60)}` : '';
      return `    ${serial && p !== f.json ? `@SerialName(${kt(f.json)}) ` : ''}val ${safeKt(p)}: ${kotlinType(f.type, c, exact)}${maybe ? '? = null' : ''},${example}`;
    }), ')'].join('\n');
  });
  return { type: kotlinType(type, c, exact), code, list };
}
const usedImports = (text, table) => Object.entries(table).filter(([name]) => new RegExp(`\\b${name}\\b`).test(text)).map(([, path]) => `import ${path}`);
const KX = { Serializable: 'kotlinx.serialization.Serializable', SerialName: 'kotlinx.serialization.SerialName', JsonPrimitive: 'kotlinx.serialization.json.JsonPrimitive', JsonElement: 'kotlinx.serialization.json.JsonElement', JsonObject: 'kotlinx.serialization.json.JsonObject' };
const kotlinFile = (c, imports, parts) => [`package ${c.pkg}`, ...(imports.length ? ['', ...imports.toSorted()] : []), '', ...parts].join('\n');
const exactNote = (c, code) => c.comments && /\bJsonPrimitive\b/.test(code) ? ['// Decimals are JsonPrimitive: `.content` is the exact text that was sent, unlike Double.'] : [];
function kotlinSerial(c, what = 'Draft') { const shape = reply(c), { code } = kotlinClasses(shape, c.name, c, true), text = code.join('\n\n'); return kotlinFile(c, usedImports(text, KX), [...note(c, '//', shape, what), ...exactNote(c, text), text || '// The response is not a JSON object']); }
function kotlinPlain(c) { const shape = reply(c), text = kotlinClasses(shape, c.name, c, false).code.join('\n\n'); return kotlinFile(c, usedImports(text, { BigDecimal: 'java.math.BigDecimal', BigInteger: 'java.math.BigInteger' }), [...note(c, '//', shape), text || '// The response is not a JSON object']); }
function retrofit(c) {
  const path = templateOf(c.path, c.templates).replace(/^\//, ''), used = new Set(), answer = kotlinClasses(reply(c), `${c.name}Response`, c, true, used), ask = c.json ? kotlinClasses(sent(c), `${c.name}Request`, c, true, used) : undefined, text = [...(ask?.code ?? []), ...answer.code].join('\n\n');
  const params = [...path.matchAll(/\{(.+?)\}/g)].map(([, p]) => `@Path(${kt(p)}) ${camel(p)}: String`).concat([...new Map(c.query)].map(([k]) => `@Query(${kt(k)}) ${safeKt(camel(k))}: String? = null`), ask ? [`@Body body: ${ask.type}`] : []);
  const known = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(c.method), fixed = c.headers.filter(([k]) => !/^(user-agent|content-type)$/i.test(k));
  const names = ['Path', 'Query', 'Body', 'Headers', ...(known ? [c.method] : ['HTTP'])], api = [`interface ${c.name}Api {`, ...(fixed.length ? [`    @Headers(`, ...fixed.map(([k, v]) => `        ${kt(`${k}: ${v}`)},`), '    )'] : []), `    ${known ? `@${c.method}(${kt(path)})` : `@HTTP(method = ${kt(c.method)}, path = ${kt(path)}, hasBody = ${!!ask})`}`, `    suspend fun ${camel(`${c.method.toLowerCase()} ${c.name}`)}(${params.length ? `\n${params.map((p) => `        ${p},`).join('\n')}\n    ` : ''}): ${answer.type ?? 'ResponseBody'}`, '}'].join('\n');
  return kotlinFile(c, [...usedImports(text + api, KX), ...names.filter((n) => new RegExp(`@${n}\\b`).test(api)).map((n) => `import retrofit2.http.${n}`)], [...note(c, '//', reply(c)), ...(c.comments ? [`// Base URL: ${c.origin}/`] : []), api, ...(text ? ['', text] : [])]);
}
function fixture(c) {
  const shape = reply(c), text = formatJson(c.reply ?? '') ?? c.reply ?? '', raw = text.replaceAll('$', () => "${'$'}");
  return kotlinFile(c, [], [`// A captured ${c.status} answer, for tests`, `object ${c.name}Fixture {`, text.includes('"""') ? `    val json = ${kt(text)}` : `    val json = """\n${indent(raw, '        ')}\n    """.trimIndent()`, '}', ...(shape.count ? [] : ['// The response is not JSON'])]);
}
const withBase = (c, code, declare, use, quote) => c.baseUrl && c.origin ? `${declare}\n\n${code.replace(quote(c.url), () => use)}` : code;
const request = (c) => ({ headers: Object.fromEntries(c.headers.map(([k], i, all) => [k, all.filter(([x]) => x === k).map(([, v]) => v)]).map(([k, v]) => [k, v.length > 1 ? v : v[0]])), text: c.body });
const okhttp = (c) => withBase(c, SNIPPETS['Kotlin OkHttp']({ method: c.method, url: c.url, request: request(c) }), '', `BASE_URL + ${kt(c.rest)}`, kt).replace(/^\n\n/, '').replace('\nval request', () => c.baseUrl ? `\nconst val BASE_URL = ${kt(c.origin)}\n\nval request` : '\nval request');
const ktor = (c) => { const code = SNIPPETS['Kotlin Ktor']({ method: c.method, url: c.url, request: request(c) }); return c.baseUrl ? code.replace(kt(c.url), () => `BASE_URL + ${kt(c.rest)}`).replace('\n// Call from', `\nconst val BASE_URL = ${kt(c.origin)}\n\n// Call from`) : code; };

/* PHP */
function phpValue(v, pad = '    ') {
  if (v === null || typeof v === 'boolean') return String(v);
  if (JSON.isRawJSON(v)) return /^-?\d{1,18}$|^-?\d+\.\d*[1-9]$/.test(v.rawJSON) && v.rawJSON.replace(/\D/g, '').length < 16 ? v.rawJSON : php(v.rawJSON);
  if (typeof v !== 'object') return php(v);
  const rows = Array.isArray(v) ? v.map((x) => phpValue(x, `${pad}    `)) : Object.entries(v).map(([k, x]) => `${php(k)} => ${phpValue(x, `${pad}    `)}`);
  return rows.length ? `[\n${rows.map((x) => `${pad}    ${x},`).join('\n')}\n${pad}]` : '[]';
}
const exactly = (text) => JSON.parse(text, (_, v, { source }) => typeof v === 'number' ? JSON.rawJSON(source) : v);
const phpUrl = (c) => c.baseUrl ? `$baseUrl . ${php(c.rest)}` : php(c.url), phpBase = (c) => c.baseUrl ? [`$baseUrl = ${php(c.origin)};`, ''] : [];
function phpCurl(c) { return ['<?php', '', ...phpBase(c), `$ch = curl_init(${phpUrl(c)});`, 'curl_setopt_array($ch, [', '    CURLOPT_RETURNTRANSFER => true,', `    CURLOPT_CUSTOMREQUEST => ${php(c.method)},`, "    CURLOPT_ENCODING => '',", ...(c.headers.length ? ['    CURLOPT_HTTPHEADER => [', ...c.headers.map(([k, v]) => `        ${php(`${k}: ${v}`)},`), '    ],'] : []), ...(c.body ? [`    CURLOPT_POSTFIELDS => ${php(c.body)},`] : []), ']);', '', '$response = curl_exec($ch);', 'if ($response === false) {', '    throw new RuntimeException(curl_error($ch));', '}', '$status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);', '', 'echo $status, PHP_EOL, $response;'].join('\n'); }
function laravel(c) { const h = c.headers.filter(([k]) => k.toLowerCase() !== 'content-type'); return ['<?php', '', 'use Illuminate\\Support\\Facades\\Http;', '', ...phpBase(c), '$response = Http::' + [h.length ? `withHeaders([\n${h.map(([k, v]) => `    ${php(k)} => ${php(v)},`).join('\n')}\n])` : 'acceptJson()', ...(c.body !== undefined && c.body !== '' ? [`withBody(${php(c.json ?? c.body)}, ${php(c.type || 'application/json')})`] : []), `send(${php(c.method)}, ${phpUrl(c)});`].join('\n    ->'), '', '$response->throw();', '', 'dump($response->status(), $response->json());'].join('\n'); }
function rules(shape, prefix = '') {
  const out = [];
  for (const [k, s] of Object.entries(shape.props ?? {})) {
    const name = prefix + k.replaceAll('.', '\\.'), types = typesOf(s), map = { string: 'string', integer: 'integer', number: 'numeric', boolean: 'boolean', array: 'array', object: 'array' }, format = Object.keys(s.formats ?? {}), extra = format.length === 1 ? { email: 'email', uuid: 'uuid', uri: 'url', date: 'date', 'date-time': 'date' }[format[0]] : undefined;
    out.push([name, [s.count < shape.types.object ? 'sometimes' : 'required', ...(nullable(s) ? ['nullable'] : []), ...(types.length === 1 ? [map[types[0]]] : []), ...(extra ? [extra] : [])]]);
    if (types[0] === 'object') out.push(...rules(s, `${name}.`)); else if (types[0] === 'array' && s.items?.types.object) out.push(...rules(s.items, `${name}.*.`)); else if (types[0] === 'array' && s.items?.count && typesOf(s.items).length === 1) out.push([`${name}.*`, [map[typesOf(s.items)[0]]]]);
  }
  return out;
}
function formRequest(c) { const shape = sent(c); return ['<?php', '', 'namespace App\\Http\\Requests;', '', 'use Illuminate\\Foundation\\Http\\FormRequest;', '', ...(c.comments ? ['/**', ` * Draft from ${shape.count} captured request(s). Limits, uniqueness and permissions cannot be seen in traffic: add them.`, ' */'] : []), `class ${c.name}Request extends FormRequest`, '{', '    public function authorize(): bool', '    {', '        return false; // Decide who may do this', '    }', '', '    public function rules(): array', '    {', '        return [', ...rules(shape).map(([k, r]) => `            ${php(k)} => [${r.map(php).join(', ')}],`), '        ];', '    }', '}'].join('\n'); }
function resource(c) {
  const shape = reply(c), data = shape.props?.data ? (shape.props.data.items ?? shape.props.data) : shape.items ?? shape, field = (s, path, pad) => Object.entries(s.props ?? {}).map(([k, v]) => v.props && Object.keys(v.props).length ? `${pad}${php(k)} => [\n${field(v, `${path}->${snake(k)}`, `${pad}    `)}\n${pad}],` : `${pad}${php(k)} => ${path}->${snake(k)},`).join('\n');
  return ['<?php', '', 'namespace App\\Http\\Resources;', '', 'use Illuminate\\Http\\Request;', 'use Illuminate\\Http\\Resources\\Json\\JsonResource;', '', ...(c.comments ? ['/**', ' * Draft: field names come from a captured answer. How they map to your model is up to you.', ' */'] : []), `class ${c.name}Resource extends JsonResource`, '{', '    public function toArray(Request $request): array', '    {', '        return [', field(data, '$this', '            '), '        ];', '    }', '}'].join('\n');
}
const jsonShape = (s) => Object.entries(s.props ?? {}).map(([k, v]) => v.types.object && Object.keys(v.props ?? {}).length && !nullable(v) ? `${php(k)} => [${jsonShape(v)}]` : php(k)).join(', ');
function laravelTest(c, pest) {
  const shape = reply(c), headers = c.headers.filter(([k]) => !/^(user-agent|content-type|accept)$/i.test(k)), call = `$response = $this->json(${php(c.method)}, ${php(c.rest)}, ${c.json && /^[[{]/.test(c.json) ? phpValue(exactly(c.json), pest ? '    ' : '        ') : '[]'}${headers.length ? `, [${headers.map(([k, v]) => `${php(k)} => ${php(v)}`).join(', ')}]` : ''});`, structure = jsonShape(shape), checks = [`$response->assertStatus(${c.status ?? 200});`, ...(structure ? [`$response->assertJsonStructure([${structure}]);`] : [])], title = `${c.method} ${c.path} answers ${c.status ?? 200}`;
  const draft = c.comments ? ['// Draft from one captured answer. Set up the data this endpoint needs first.'] : [];
  return pest ? ['<?php', '', ...draft, `it(${php(title)}, function () {`, `    ${call}`, '', ...checks.map((x) => `    ${x}`), '});'].join('\n') : ['<?php', '', 'namespace Tests\\Feature;', '', 'use Tests\\TestCase;', '', ...draft, `class ${c.name}Test extends TestCase`, '{', `    public function test_${snake(title)}(): void`, '    {', `        ${call}`, '', ...checks.map((x) => `        ${x}`), '    }', '}'].join('\n');
}

/* JavaScript and TypeScript */
const jsUrl = (c) => c.baseUrl ? `BASE_URL + ${js(c.rest)}` : js(c.url), jsBase = (c) => c.baseUrl ? [`const BASE_URL = ${js(c.origin)};`, ''] : [];
const headerObject = (c) => { const out = {}; for (const [k, v] of c.headers) out[k] = out[k] === undefined ? v : `${out[k]}, ${v}`; return out; };
// A body is sent as captured text: rebuilding it from an object would round large numbers.
const init = (c, pad = '') => indent(`{\n  method: ${js(c.method)},${c.headers.length ? `\n  headers: ${indent(JSON.stringify(headerObject(c), null, 2), '  ').trimStart()},` : ''}${c.body ? `\n  body: ${js(c.body)},` : ''}\n}`, pad).trimStart();
const fetchCode = (c) => [...jsBase(c), `const response = await fetch(${jsUrl(c)}, ${init(c)});`, 'if (!response.ok) throw new Error(`HTTP ${response.status}`);', 'console.log(await response.text());'].join('\n');
const axios = (c) => ["import axios from 'axios';", '', ...jsBase(c), 'const { data } = await axios({', `  method: ${js(c.method.toLowerCase())},`, `  url: ${jsUrl(c)},`, ...(c.headers.length ? [`  headers: ${indent(JSON.stringify(headerObject(c), null, 2), '  ').trimStart()},`] : []), ...(c.body ? [`  data: ${js(c.body)},`] : []), '});', 'console.log(data);'].join('\n');
const nuxt = (c) => { const { type, code } = tsTypes(reply(c), c.name, c, false); return [...jsBase(c), ...(code ? [code, ''] : []), `const data = await $fetch<${type}>(${jsUrl(c)}, ${init(c)});`].join('\n'); };
const vue = (c) => { const { type, code } = tsTypes(reply(c), c.name, c, false); return ["import { ref } from 'vue';", '', ...jsBase(c), ...(code ? [code, ''] : []), `export function use${c.name}() {`, `  const data = ref<${type} | null>(null);`, '  const error = ref<Error | null>(null);', '  const loading = ref(false);', '', '  async function load() {', '    loading.value = true;', '    error.value = null;', '    try {', `      const response = await fetch(${jsUrl(c)}, ${init(c, '      ')});`, '      if (!response.ok) throw new Error(`HTTP ${response.status}`);', `      data.value = (await response.json()) as ${type};`, '    } catch (e) {', '      error.value = e instanceof Error ? e : new Error(String(e));', '    } finally {', '      loading.value = false;', '    }', '  }', '', '  return { data, error, loading, load };', '}'].join('\n'); };
const tsKey = (k) => /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(k) ? k : js(k);
function tsTypes(shape, name, c, alias) {
  const { type, list } = models(shape, name), t = (x) => x.kind === 'model' ? x.name : x.kind === 'list' ? (x.of.nullable ? `(${t(x.of)} | null)[]` : `${t(x.of)}[]`) : { string: 'string', boolean: 'boolean', integer: 'number', number: 'number', map: 'Record<string, unknown>' }[x.kind] ?? 'unknown';
  const code = list.map((m) => `export ${alias ? `type ${m.name} =` : `interface ${m.name}`} {\n${m.fields.map((f) => `  ${tsKey(f.json)}${f.optional ? '?' : ''}: ${t(f.type)}${f.nullable || c.nullable ? ' | null' : ''};${c.comments && f.type.kind === 'integer' && f.type.big > 15 ? ' // Larger than a JavaScript number can hold exactly' : c.example && f.example !== undefined ? ` // ${f.example.replace(/\s+/g, ' ').slice(0, 60)}` : ''}`).join('\n')}\n}${alias ? ';' : ''}`).join('\n\n');
  return { type: t(type), code };
}
const ts = (c, alias) => { const shape = reply(c); return [...note(c, '//', shape), tsTypes(shape, c.name, c, alias).code || '// The response is not a JSON object'].join('\n'); };
function zod(c) {
  const shape = reply(c), { type, list } = models(shape, c.name), z = (x) => x.kind === 'model' ? `${camel(x.name)}Schema` : x.kind === 'list' ? `z.array(${z(x.of)}${x.of.nullable ? '.nullable()' : ''})` : { string: 'z.string()', boolean: 'z.boolean()', integer: 'z.number().int()', number: 'z.number()', map: 'z.record(z.string(), z.unknown())' }[x.kind] ?? 'z.unknown()';
  return ["import { z } from 'zod';", '', ...note(c, '//', shape), ...list.toReversed().map((m) => `export const ${camel(m.name)}Schema = z.object({\n${m.fields.map((f) => `  ${tsKey(f.json)}: ${z(f.type)}${f.nullable || c.nullable ? '.nullable()' : ''}${f.optional ? '.optional()' : ''},`).join('\n')}\n});\nexport type ${m.name} = z.infer<typeof ${camel(m.name)}Schema>;\n`), ...(type.kind === 'list' ? [`export const ${camel(c.name)}ListSchema = ${z(type)};`] : [])].join('\n');
}

/* Others */
const goHttp = (c) => ['package main', '', 'import (', '\t"fmt"', '\t"io"', '\t"log"', '\t"net/http"', ...(c.body ? ['\t"strings"'] : []), ')', '', ...(c.baseUrl ? [`const baseURL = ${goText(c.origin)}`, ''] : []), 'func main() {', `\treq, err := http.NewRequest(${goText(c.method)}, ${c.baseUrl ? `baseURL+${goText(c.rest)}` : goText(c.url)}, ${c.body ? `strings.NewReader(${goText(c.body)})` : 'nil'})`, '\tif err != nil {', '\t\tlog.Fatal(err)', '\t}', ...c.headers.map(([k, v]) => `\treq.Header.Add(${goText(k)}, ${goText(v)})`), '', '\tres, err := http.DefaultClient.Do(req)', '\tif err != nil {', '\t\tlog.Fatal(err)', '\t}', '\tdefer res.Body.Close()', '', '\tbody, err := io.ReadAll(res.Body)', '\tif err != nil {', '\t\tlog.Fatal(err)', '\t}', '\tfmt.Println(res.StatusCode, string(body))', '}'].join('\n');
const python = (c) => ['import requests', '', ...(c.baseUrl ? [`BASE_URL = ${py(c.origin)}`, ''] : []), 'response = requests.request(', `    ${py(c.method)},`, `    ${c.baseUrl ? `BASE_URL + ${py(c.rest)}` : py(c.url)},`, ...(c.headers.length ? ['    headers={', ...Object.entries(headerObject(c)).map(([k, v]) => `        ${py(k)}: ${py(v)},`), '    },'] : []), ...(c.body ? [`    data=${py(c.body)}.encode(),`] : []), '    timeout=30,', ')', 'response.raise_for_status()', 'print(response.status_code, response.text)'].join('\n');
const httpFile = (c) => [...(c.baseUrl ? [`@base_url = ${c.origin}`, ''] : []), `### ${c.method} ${c.path}`, `${c.method} ${c.baseUrl ? `{{base_url}}${c.rest}` : c.url}`, ...c.headers.map(([k, v]) => `${k}: ${v}`), ...(c.body ? ['', c.json ?? c.body] : []), ''].join('\n');
const curl = (c) => { const code = SNIPPETS.cURL({ method: c.method, url: c.url, request: request(c) }); return c.baseUrl ? `BASE_URL='${c.origin}'\n\n${code.replace(`'${c.url.replaceAll("'", "'\\''")}'`, () => `"$BASE_URL"'${c.rest.replaceAll("'", "'\\''")}'`)}` : code; };

/* Descriptions of whole APIs. `list` holds { method, origin, path (a template), entries, shapes, notes }. */
export function openApi(list, { title = 'Captured API', redactor } = {}) {
  const schema = (s) => { const { $schema, $comment, ...rest } = toJsonSchema(s, { draft: false }); return rest; }, paths = {}, clean = (t) => redactor ? redactor.text(t) : t;
  for (const e of list) {
    const names = [...e.path.matchAll(/\{(.+?)\}/g)].map((m) => m[1]), query = new Map(e.entries.flatMap((x) => [...(URL.parse(x.url)?.searchParams ?? [])])), counted = (k) => e.entries.filter((x) => URL.parse(x.url)?.searchParams.has(k)).length;
    const example = (text) => { const v = text && clean(text); try { return v === undefined || !v ? {} : { example: JSON.parse(v) }; } catch { return {}; } };
    const method = e.method.toLowerCase();
    if (!['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'].includes(method)) continue;
    (paths[e.path] ??= {})[method] = {
      operationId: camel(`${method} ${e.path.replace(/[{}]/g, '')}`), ...(e.notes ? { description: e.notes } : {}), servers: [{ url: e.origin }], 'x-observed-calls': e.entries.length,
      ...(names.length || query.size ? { parameters: [...names.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })), ...[...query].map(([name, value]) => ({ name, in: 'query', required: counted(name) === e.entries.length, schema: { type: 'string' }, example: redactor ? new URLSearchParams(redactor.url(`https://x/?${new URLSearchParams([[name, value]])}`).split('?')[1]).get(name) : value }))] } : {}),
      ...(e.shapes.request?.count ? { requestBody: { content: { 'application/json': { schema: schema(e.shapes.request), ...example(e.requestText) } } } } : {}),
      responses: Object.keys(e.shapes.responses ?? {}).length || e.statuses?.length ? Object.fromEntries([...new Set([...Object.keys(e.shapes.responses ?? {}), ...(e.statuses ?? []).map(String)])].map((status) => [status, { description: `Observed ${status}`, ...(e.shapes.responses?.[status]?.count ? { content: { 'application/json': { schema: schema(e.shapes.responses[status]), ...example(e.responseTexts?.[status]) } } } : {}) }])) : { default: { description: 'No answer was captured' } },
    };
  }
  return { openapi: '3.1.0', info: { title, version: '0.0.0-draft', description: 'Draft made from captured traffic. Types and required fields are observations, not a contract.' }, paths };
}
export function postman(list, { name = 'Captured API', redactor } = {}) {
  const item = (e) => { const x = redactor ? redactor.entry(e) : e, u = URL.parse(x.url); return { name: `${x.method} ${u?.pathname ?? x.url}`, request: { method: x.method, header: Object.entries(x.request?.headers ?? {}).filter(([k]) => !k.startsWith(':') && !SKIP.includes(k.toLowerCase())).flatMap(([key, v]) => [v].flat().map((value) => ({ key, value: String(value) }))), url: { raw: x.url, protocol: u?.protocol.slice(0, -1), host: u?.hostname.split('.'), ...(u?.port ? { port: u.port } : {}), path: u?.pathname.slice(1).split('/'), query: [...(u?.searchParams ?? [])].map(([key, value]) => ({ key, value })) }, ...(x.request?.text ? { body: { mode: 'raw', raw: x.request.text, options: { raw: { language: 'json' } } } } : {}) }, response: [] }; };
  return { info: { name, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, item: [...Map.groupBy(list, (e) => URL.parse(e.url)?.host ?? '')].map(([host, items]) => ({ name: host, item: items.map(item) })) };
}
const one = (c, entry) => { const u = URL.parse(c.url), shapes = { request: sent(c), responses: c.status ? { [c.status]: reply(c) } : {} }; return { method: c.method, origin: c.origin, path: templateOf(u?.pathname ?? '/', c.templates), entries: [{ ...entry, url: c.url }], shapes, statuses: c.status ? [c.status] : [], requestText: c.body, responseTexts: c.status ? { [c.status]: c.reply } : {} }; };

// [group, label, file ending, language for colours, make]
export const LANGUAGES = {
  'kotlin-data': ['Kotlin', 'Data class', 'kt', kotlinPlain], 'kotlin-serialization': ['Kotlin', 'Serialization model', 'kt', (c) => kotlinSerial(c)], 'kotlin-kmp': ['Kotlin', 'Multiplatform model', 'kt', (c) => kotlinSerial(c, 'Draft for commonMain')], retrofit: ['Kotlin', 'Retrofit interface', 'kt', retrofit], okhttp: ['Kotlin', 'OkHttp request', 'kt', okhttp], ktor: ['Kotlin', 'Ktor request', 'kt', ktor], 'kotlin-fixture': ['Kotlin', 'Fixture data', 'kt', fixture],
  'php-curl': ['PHP', 'cURL', 'php', phpCurl], laravel: ['PHP', 'Laravel HTTP client', 'php', laravel], 'laravel-request': ['PHP', 'Laravel form request (draft)', 'php', formRequest], 'laravel-resource': ['PHP', 'Laravel resource (draft)', 'php', resource], pest: ['PHP', 'Pest test', 'php', (c) => laravelTest(c, true)], phpunit: ['PHP', 'PHPUnit test', 'php', (c) => laravelTest(c, false)],
  fetch: ['JavaScript', 'Fetch', 'js', fetchCode], axios: ['JavaScript', 'Axios', 'js', axios], 'ts-interface': ['JavaScript', 'TypeScript interface', 'ts', (c) => ts(c, false)], 'ts-type': ['JavaScript', 'TypeScript type', 'ts', (c) => ts(c, true)], nuxt: ['JavaScript', 'Nuxt $fetch', 'ts', nuxt], vue: ['JavaScript', 'Vue composable', 'ts', vue], zod: ['JavaScript', 'Zod schema', 'ts', zod],
  curl: ['Other', 'cURL', 'sh', curl], go: ['Other', 'Go net/http', 'go', goHttp], python: ['Other', 'Python Requests', 'py', python], http: ['Other', 'HTTP client file', 'http', httpFile], 'json-schema': ['Other', 'JSON Schema', 'json', (c) => JSON.stringify(toJsonSchema(reply(c).count ? reply(c) : emptyShape(), { title: c.name }), null, 2)],
  openapi: ['Other', 'OpenAPI 3.1', 'json', (c, e) => JSON.stringify(openApi([one(c, e)]), null, 2)], postman: ['Other', 'Postman collection', 'json', (c, e) => JSON.stringify(postman([e], { redactor: c.redact ? createRedactor(c.redaction, c.secrets) : undefined }), null, 2)],
};
export function generate(language, entry, options = {}) { const c = prepare(entry, options), [, , ending, make] = LANGUAGES[language]; return { code: `${make(c, entry).trimEnd()}\n`, file: `${language === 'curl' ? 'request' : c.name}.${ending}`, name: c.name }; }
const COLOURS = /(\/\*[\s\S]*?\*\/|(?:^|(?<=\s))(?:\/\/|#(?!\[))[^\n]*)|("""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\b(\d+(?:\.\d+)?)\b|\b(package|import|data|class|val|const|interface|suspend|fun|object|return|if|else|try|catch|finally|throw|new|await|async|function|export|type|from|public|namespace|use|extends|func|nil|null|true|false|array|bool|void|string|number|boolean)\b/gm;
// Pieces of [text, kind], enough for reading: comments, strings, numbers and keywords.
export function colour(code) { const out = []; let at = 0; for (const m of code.matchAll(COLOURS)) { if (m.index > at) out.push([code.slice(at, m.index)]); out.push([m[0], m[1] ? 'tp' : m[2] ? 'ts' : m[3] ? 'tn' : 'tk']); at = m.index + m[0].length; } if (at < code.length) out.push([code.slice(at)]); return out; }
