import { button, call, copy, el, fail } from './lib.js';

const item = (title, text, ...actions) => el('div', { className: 'item' }, el('div', { className: 'grow' }, el('strong', { textContent: title }), el('p', { className: 'dim', textContent: text })), el('div', { className: 'bar' }, ...actions));

export function computerSources() {
  const list = el('div', { className: 'stack' });
  call('GET', 'computer').then((c) => list.replaceChildren(
    item('Browser', c.browsers.length ? 'Opens a separate window with a profile of its own. Your normal browser is not affected.' : 'No Chrome, Edge, Brave or Chromium found.',
      ...c.browsers.map((b) => button(b.name, () => call('POST', 'browser', { id: b.id })))),
    item('Terminal', 'Captures Node, Python, curl.exe, Git, Java, Gradle and other tools you start there, but not Invoke-WebRequest. To use a terminal that is already open, paste the command into it.',
      c.canOpenTerminal && button('Open terminal', () => call('POST', 'terminal'), { className: 'primary' }), button('Copy for PowerShell', () => copy(c.powershell)), button('Copy for Bash', () => copy(c.bash))),
    item('Docker', 'Add these options right after “docker run”. The container’s tools are then captured like a terminal’s.', button('Copy options', () => copy(c.docker))),
  )).catch(fail);
  return el('div', {}, list, el('p', { className: 'dim small', textContent: 'A Gradle daemon started in a captured terminal keeps using NetScope. Run “gradlew --stop” when you are done.' }));
}
