import { el, time } from './ui.js';

// In the order they happen. A phase without a measured length says N/A; nothing is estimated.
const PHASES = [
  ['blocked', 'Queued', '--muted', 'Time before the request could start'], ['dns', 'DNS lookup', '--cyan', 'Finding the address of the server'], ['connect', 'TCP connection', '--orange', 'Connecting to the server'], ['tls', 'TLS handshake', '--violet', 'Agreeing on encryption'],
  ['send', 'Request sent', '--info', 'NetScope received the request from the app'], ['held', 'Held by NetScope', '--warn', 'Rule delays and time paused for editing'], ['wait', 'Waiting (TTFB)', '--accent', 'Until the server started to answer. For captured traffic this includes connecting to the server.'], ['receive', 'Content download', '--key', 'Receiving the response'],
];
const exact = (ms) => ms < 1 ? `${ms.toFixed(2)} ms` : ms < 1000 ? `${ms.toFixed(1)} ms` : `${(ms / 1000).toFixed(3)} s`;

export function timing(entry, phases = {}) {
  const known = PHASES.map(([id, ...rest]) => [id, ...rest, phases[id]]).filter(([id, , , , ms]) => id !== 'held' || ms), sum = known.reduce((n, p) => n + (p[4] ?? 0), 0), total = Math.max(sum, entry.duration ?? 0), longest = Math.max(...known.map((p) => p[4] ?? 0));
  let start = 0;
  const line = (cls, tip, ...cells) => { const node = el('div', { className: cls }, cells); if (tip) for (const c of node.children) c.dataset.tip = tip; return node; }, right = (text) => el('span', { className: 'r', textContent: text });
  const rows = known.map(([, name, color, tip, ms]) => {
    if (ms === undefined) return line('na', `${tip}. NetScope has no measurement of this.`, el('span', { textContent: name }), right('N/A'), right('N/A'), el('span', { className: 'lane' }), right(''));
    const bar = el('i'), at = start;
    bar.style.cssText = `left:${at / total * 100 || 0}%;width:${ms / total * 100 || 0}%;--c:var(${color})`;
    start += ms;
    return line(ms === longest && ms ? 'longest' : '', `${tip}. ${exact(ms)}`, el('span', { textContent: name }), right(exact(at)), right(exact(ms)), el('span', { className: 'lane' }, bar), right(`${total ? (ms / total * 100).toFixed(1) : 0}%`));
  });
  const state = entry.duration === undefined ? 'Still running' : entry.error ? `Failed after ${time(entry.duration)}` : undefined;
  return el('div', { className: 'content', tabIndex: 0 }, el('div', { className: 'pad', style: 'padding-top:14px' }, state && el('p', { className: entry.error ? 'bad' : 'warn', textContent: state }),
    el('div', { className: 'waterfall' }, line('th-row', '', el('span', { textContent: 'Phase' }), right('Start'), right('Duration'), el('span'), right('Share')), rows, line('total', '', el('span', { textContent: 'Total' }), right(''), right(entry.duration === undefined ? '…' : exact(entry.duration)), el('span'), right('')))));
}
