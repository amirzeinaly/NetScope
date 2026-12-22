// Pure text functions behind the JSON viewer, also used by the tests.
// Numbers keep their source text: a plain round trip would turn 100.00 into 100 and round large integers.
const keepNumber = (_, value, { source }) => typeof value === 'number' ? JSON.rawJSON(source) : value;
export const formatJson = (text) => { try { return JSON.stringify(JSON.parse(text, keepNumber), null, 2); } catch { return undefined; } };
export const pretty = (text) => formatJson(text) ?? text;

// Splits formatted JSON into lines that know their key, value, path and where their block ends.
export function parseLines(text) {
  const lines = text.split('\n').map((t) => ({ text: t })), stack = [];
  for (const [i, line] of lines.entries()) {
    const [, pad, key, , value] = /^( *)(?:("(?:\\.|[^"\\])*")(: ))?(.*?)(,?)$/.exec(line.text), parent = stack.at(-1);
    Object.assign(line, { depth: pad.length / 2, key, value });
    if (/^[}\]]/.test(value)) {
      const start = stack.pop();
      Object.assign(lines[start.i], { end: i, count: start.n });
      line.start = start.i;
      continue;
    }
    const name = key && JSON.parse(key);
    line.path = !parent ? '$' : lines[parent.i].path + (key ? (/^[A-Za-z_$][\w$]*$/.test(name) ? `.${name}` : `[${key}]`) : `[${parent.n}]`);
    if (parent) parent.n++;
    if (/^[{[]$/.test(value)) stack.push({ i, n: 0 });
  }
  return lines;
}
// Very long lines, such as minified scripts, are cut into pieces a browser can still lay out.
const PIECE = 2000;
export const textLines = (text) => text.split('\n').flatMap((t) => t.length <= PIECE ? [t] : t.match(/[\s\S]{1,2000}/g)).map((t) => ({ text: t, depth: 0 }));
