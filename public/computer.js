import { btn, copy, el, icon, toast } from './ui.js';
import { call } from './lib.js';

export const sourceLine = (name, title, text, state, ...actions) => el('div', { className: 'line' }, icon(name), el('div', { className: 'grow' }, el('div', { className: 'bar wraps' }, el('strong', { textContent: title }), state), el('div', { className: 'dim' }, text)), actions);

export function computerSources() {
  const list = el('div', { className: 'lines' });
  call('GET', 'computer').then((c) => { const windows = c.platform === 'win32'; list.replaceChildren(
    sourceLine('globe', 'Browser', c.browsers.length ? 'Opens a separate window with a profile of its own. Your normal browser is not affected.' : 'No Chrome, Edge, Brave or Chromium found.', undefined,
      c.browsers.map((b) => btn(b.name, async () => { await call('POST', 'browser', { id: b.id }); toast(`${b.name} opened`); }))),
    sourceLine('terminal', 'Terminal', `Captures Node, Python, ${windows ? 'curl.exe' : 'curl'}, Git, Java, Gradle and other tools${windows ? ', but not Invoke-WebRequest' : ''}. Paste the command to use a terminal that is already open.`, undefined,
      windows && btn('Copy for PowerShell', () => copy(c.powershell, 'Command copied')), btn(windows ? 'Copy for Bash' : 'Copy command', () => copy(c.bash, 'Command copied')), c.canOpenTerminal && btn('Open terminal', () => call('POST', 'terminal'), { className: 'btn primary' })),
    sourceLine('box', 'Docker', 'Add these options right after “docker run”. The container’s tools are then captured like a terminal’s.', undefined, btn('Copy options', () => copy(c.docker, 'Options copied'))),
  ); }).catch((err) => list.replaceChildren(el('p', { className: 'bad', textContent: err.message })));
  return [list, el('p', { className: 'dim small', textContent: 'A Gradle daemon started in a captured terminal keeps using NetScope. Run “gradlew --stop” when you are done.' })];
}
