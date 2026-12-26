// The Protobuf tab of a request, and the .proto files of the workspace. The server decodes, so the files stay there.
import { btn, el, icon, iconBtn, toast } from './ui.js';
import { call, openDialog } from './lib.js';
import { pick, plural } from './kit.js';
import { docs, saveDoc } from './docs.js';
import { codeView, later, openTab } from './inspector.js';

const saved = () => ({ files: docs.protobuf?.files ?? [], types: docs.protobuf?.types ?? {} });
let shown = 'response';

function show(pane, info) {
  const { grpc, problem } = info, part = info[shown] ? shown : 'request', p = info[part], again = () => openTab('Protobuf');
  const seg = (id, text) => el('button', { type: 'button', className: 'seg', role: 'tab', 'aria-selected': String(id === part), disabled: !info[id], onclick() { shown = id; again(); } }, text, info[id]?.total > 1 && el('span', { className: 'dim', textContent: ` ${info[id].total}` }));
  const bar = el('div', { className: 'sub' }, el('div', { className: 'segments', role: 'tablist' }, seg('response', 'Response'), seg('request', 'Request')),
    info.types.length > 0 && pick('Message type', [['', p.chosen || !p.known ? 'No type, fields by number' : `Automatic: ${p.type}`], ...info.types], p.chosen ? p.type : '', async (type) => { const { files, types } = saved(); await saveDoc('protobuf', { files, types: { ...types, [p.key]: type } }); again(); }),
    btn('.proto files', openProtoFiles, { className: 'btn ghost' }));
  const notes = [
    grpc && el('p', {}, el('span', { className: 'mono', textContent: `${grpc.service}/${grpc.method}` }), grpc.streams.length > 0 && el('span', { className: 'dim', textContent: ` · ${grpc.streams.join(' and ')} streaming` })),
    grpc?.status && el('p', { className: grpc.status.code ? 'bad' : 'ok', textContent: `${grpc.status.code} ${grpc.status.name}${grpc.status.message && grpc.status.message !== grpc.status.name ? `: ${grpc.status.message}` : ''}` }),
    problem && el('p', { className: 'warn', textContent: problem }),
    !p.known && p.messages.some((m) => m.raw) && el('p', { className: 'dim', textContent: p.type ? `${p.type} is not in your .proto files, so fields are shown by number.` : info.types.length ? 'Choose a message type to see field names.' : 'Fields are shown by number. Add your .proto files to see their names.' }),
    ...p.messages.map((m, i) => m.problem && el('p', { className: 'bad', textContent: `${p.total > 1 ? `Message ${i + 1}: ` : ''}${m.problem}` })).filter(Boolean).slice(0, 5),
    p.total > p.messages.length && el('p', { className: 'dim', textContent: `The first ${p.messages.length} of ${plural(p.total, 'message')} are shown.` }),
  ].filter(Boolean);
  const texts = p.messages.map((m) => m.json).filter((t) => t !== undefined), head = notes.length > 0 && el('div', { className: 'proto-notes' }, notes);
  if (!texts.length) return [bar, head, el('div', { className: 'empty' }, icon('box'), el('strong', { textContent: p.unavailable ? 'This body is not available' : p.messages.length ? 'Nothing could be decoded' : 'No messages' }))].filter(Boolean);
  const [, ...view] = codeView(pane, bar, p.total > 1 ? `[${texts.join(',\n')}]` : texts[0], 'json');
  return [bar, head, ...view].filter(Boolean);
}
export function protobufPane(pane, entry) {
  const bar = el('div', { className: 'sub' });
  return later(pane, bar, call('GET', `protobuf?id=${encodeURIComponent(entry.id)}`).then((info) => { bar.remove(); return show(pane, info); }));
}

export function openProtoFiles() {
  let { files } = saved();
  const { types } = saved(), list = el('div', { className: 'picks' });
  const draw = () => list.replaceChildren(...files.map((f) => el('div', { className: 'pick' }, el('span', { className: 'grow mono', textContent: f.name }), iconBtn('trash', `Remove ${f.name}`, () => { files = files.filter((x) => x !== f); draw(); }))), ...(files.length ? [] : [el('p', { className: 'dim none', textContent: 'No files yet' })]));
  const add = (folder) => el('input', { type: 'file', accept: '.proto', multiple: true, webkitdirectory: folder, async onchange(e) {
    try {
      const added = await Promise.all([...e.target.files].filter((f) => f.name.endsWith('.proto')).map(async (f) => ({ name: f.webkitRelativePath || f.name, text: await f.text() })));
      if (!added.length) throw new Error('There are no .proto files here');
      files = [...files.filter((f) => !added.some((a) => a.name === f.name)), ...added];
      draw();
    } catch (err) { toast(err.message, { bad: true }); }
  } }).click();
  draw();
  openDialog('.proto files', [el('p', { className: 'dim', textContent: 'NetScope uses them to show field names in Protobuf and gRPC traffic. Add imported files too; the google/protobuf ones are built in. They are kept in this workspace.' }), list,
    el('div', { className: 'bar' }, btn('Add files', () => add(false)), btn('Add folder', () => add(true)))], 'Save', async () => {
    await saveDoc('protobuf', { files, types });
    openTab('Protobuf');
  });
}
