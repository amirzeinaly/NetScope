// Turns a captured request into code. Pure functions, also used by the tests.
const SKIP = ['host', 'content-length', 'connection', 'proxy-connection', 'transfer-encoding'];
const headerList = (request, skip = SKIP) => Object.entries(request.headers).filter(([k]) => !skip.includes(k.toLowerCase()))
  .flatMap(([k, v]) => [v].flat().map((x) => [k, x]));

const shell = (s) => `'${s.replaceAll("'", "'\\''")}'`;
// JSON escapes are valid Kotlin except \f, and Kotlin also expands $.
const kotlin = (s) => JSON.stringify(s).replace(/\\[\s\S]/g, (m) => m === '\\f' ? '\\u000C' : m).replaceAll('$', '\\$');
// Left out so that the client negotiates compression itself and decodes the response.
const KOTLIN_SKIP = [...SKIP, 'accept-encoding'];

function curl({ method, url, request }) {
  return [`curl -X ${method} ${shell(url)}`, ...headerList(request).map(([k, v]) => `-H ${shell(`${k}: ${v}`)}`),
    ...(request.text ? [`--data-raw ${shell(request.text)}`] : []), '--compressed'].join(' \\\n  ');
}

function okhttp({ method, url, request }) {
  const needsBody = ['POST', 'PUT', 'PATCH'].includes(method);
  // OkHttp refuses a body on GET and HEAD.
  const body = needsBody || (request.text && !['GET', 'HEAD'].includes(method)) ? `${kotlin(request.text ?? '')}.toRequestBody()` : 'null';
  return [...(body === 'null' ? [] : ['import okhttp3.RequestBody.Companion.toRequestBody']), 'import okhttp3.OkHttpClient', 'import okhttp3.Request', '',
    'val request = Request.Builder()', `    .url(${kotlin(url)})`, ...headerList(request, KOTLIN_SKIP).map(([k, v]) => `    .addHeader(${kotlin(k)}, ${kotlin(v)})`),
    `    .method(${kotlin(method)}, ${body})`, '    .build()', '', 'OkHttpClient().newCall(request).execute().use { response ->', '    println("${response.code} ${response.body?.string()}")', '}'].join('\n');
}

function ktor({ method, url, request }) {
  return ['import io.ktor.client.HttpClient', 'import io.ktor.client.request.*', 'import io.ktor.client.statement.bodyAsText', 'import io.ktor.http.HttpMethod', '',
    '// Call from a coroutine', `val response = HttpClient().request(${kotlin(url)}) {`, `    method = HttpMethod(${kotlin(method)})`,
    ...headerList(request, KOTLIN_SKIP).map(([k, v]) => `    header(${kotlin(k)}, ${kotlin(v)})`),
    ...(request.text ? [`    setBody(${kotlin(request.text)})`] : []), '}', 'println("${response.status} ${response.bodyAsText()}")'].join('\n');
}

function fetchCode({ method, url, request }) {
  const headers = Object.fromEntries(headerList(request, KOTLIN_SKIP).map(([k, v]) => [k, v])), body = request.text && !['GET', 'HEAD'].includes(method) ? { body: request.text } : {};
  return `const response = await fetch(${JSON.stringify(url)}, ${JSON.stringify({ method, headers, ...body }, null, 2)});\nconsole.log(response.status, await response.text());`;
}

export const SNIPPETS = { cURL: curl, Fetch: fetchCode, 'Kotlin OkHttp': okhttp, 'Kotlin Ktor': ktor };
