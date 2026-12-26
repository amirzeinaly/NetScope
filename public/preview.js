// A live picture of the device: beside the page, floating or over everything. It only asks for pictures while it is open and playing.
import { btn, drag, el, icon, iconBtn, menu, store, toast } from './ui.js';
import { call, download, prefs, remember } from './lib.js';
import { pick } from './kit.js';
import { deviceList } from './devices.js';
import { Pictures } from './h264.js';

let box, serial = '', playing = false, timer, recording = false, angle = 0, zoom = 1, failures = 0;
const picture = el('img', { alt: 'Device screen' }), message = el('p', { className: 'dim small', role: 'status' }), mode = () => prefs.previewMode ?? 'docked';
const RATES = [['video', 'Smooth video'], ['0.5', 'Every 2 s'], ['1', '1 per second'], ['2', '2 per second'], ['4', 'Pictures, as fast as possible']], rate = () => prefs.previewRate ?? (globalThis.VideoDecoder ? 'video' : '1'), IDLE_MS = 40;
const canvas = el('canvas', { role: 'img', 'aria-label': 'Device screen' }), screen = () => rate() === 'video' ? canvas : picture;
const look = () => { for (const node of [picture, canvas]) { node.style.rotate = `${angle}deg`; node.style.scale = zoom; } };
let watching;
// Everything that shows the screen starts and ends here, so that never two of them run.
function stop() { clearTimeout(timer); watching?.abort(); watching = undefined; }
function start() { stop(); if (!playing || !box) return; if (rate() === 'video') watch(); else frame(); }
// The screen as video. When the browser or the device can't, pictures take over.
async function watch() {
  const mine = watching = new AbortController(), pictures = new Pictures(), pen = canvas.getContext('2d'), times = [];
  let decoder, idle, count = 0, problem;
  const show = (frame) => {
    if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) Object.assign(canvas, { width: frame.displayWidth, height: frame.displayHeight });
    pen.drawImage(frame, 0, 0);
    frame.close();
    const now = performance.now();
    times.push(now);
    while (now - times[0] > 1000) times.shift();
    message.textContent = `Live, ${times.length} per second`;
  };
  const decode = (list) => {
    for (const p of list) {
      if (p.key && decoder?.codec !== pictures.codec) { decoder?.close(); decoder = new VideoDecoder({ output: show, error: (e) => { problem = e; mine.abort(); } }); decoder.codec = pictures.codec; decoder.configure({ codec: pictures.codec, optimizeForLatency: true }); }
      if (decoder && (p.key || count)) decoder.decode(new EncodedVideoChunk({ type: p.key ? 'key' : 'delta', timestamp: ++count * 1000, data: p.data }));
    }
  };
  try {
    message.textContent = 'Starting video…';
    const res = await fetch(`/api/device/stream?serial=${encodeURIComponent(serial)}`, { signal: mine.signal });
    if (!res.ok) throw new Error(await res.text());
    const reader = res.body.getReader();
    for (let part; !(part = await reader.read()).done;) {
      clearTimeout(idle);
      decode(pictures.push(part.value));
      idle = setTimeout(() => { idle = setTimeout(() => { message.textContent = 'Live. Nothing moves on the screen.'; }, 1000); try { decode(pictures.flush()); } catch (e) { problem = e; mine.abort(); } }, IDLE_MS);
    }
    throw new Error('The video ended');
  } catch (e) {
    if (watching !== mine) return;
    const why = problem ?? e;
    toast(`${why.message} Showing pictures instead.`, { bad: true, ms: 6000 });
    remember({ previewRate: '2' });
    draw();
    start();
  } finally { clearTimeout(idle); if (decoder && decoder.state !== 'closed') decoder.close(); }
}
async function frame() {
  if (!playing || !box || rate() === 'video') return;
  const began = performance.now(), shown = serial;
  try {
    const res = await fetch(`/api/device/frame?serial=${encodeURIComponent(serial)}`);
    if (!res.ok) throw new Error(await res.text());
    const blob = await res.blob();
    if (!box || shown !== serial) return;
    const old = picture.src;
    picture.src = URL.createObjectURL(blob);
    if (old) URL.revokeObjectURL(old);
    message.textContent = `Live, ${Math.round(performance.now() - began)} ms per picture`;
    failures = 0;
  } catch (e) { message.textContent = e.message; if (++failures > 4) { playing = false; draw(); return; } }
  timer = setTimeout(frame, Math.max(30, 1000 / Number(rate()) - (performance.now() - began)));
}
export function recordingChanged(e) { if (e.serial === serial) { recording = e.on; if (box) draw(); } }
export const shoot = async (s) => { const { id } = await call('POST', 'device/screenshot', { serial: s }); toast('Screenshot saved in the session', { action: ['Download', () => download(`/api/event/file?id=${id}`, 'screenshot.png')], ms: 5000 }); return id; };
export async function record(s, on) { if (on) { await call('POST', 'device/record', { serial: s, on }); toast('Recording. Android stops it after 3 minutes.'); } else { const { id } = await call('POST', 'device/record', { serial: s, on: false }); toast('Recording saved in the session', { action: ['Download', () => download(`/api/event/file?id=${id}`, 'recording.mp4')], ms: 5000 }); } }
async function copyPicture() { const blob = rate() === 'video' ? await new Promise((done) => canvas.toBlob(done)) : await (await fetch(picture.src)).blob(); await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast('Screenshot copied'); }
function setMode(m) { remember({ previewMode: m }); draw(); }
function draw() {
  if (!box) return;
  const devices = deviceList().filter((d) => d.status === 'device'), m = mode(), place = store.get('preview', { x: innerWidth - 380, y: 80, w: 320, h: 620, dock: 320 });
  box.className = `preview ${m}`;
  document.body.style.setProperty('--dock', m === 'docked' ? `${place.dock}px` : '0px');
  box.style.cssText = m === 'floating' ? `left:${Math.min(place.x, innerWidth - 120)}px;top:${Math.min(place.y, innerHeight - 100)}px;width:${place.w}px;height:${place.h}px` : m === 'docked' ? `width:${place.dock}px` : '';
  const bar = el('div', { className: 'preview-bar' }, pick('Device', devices.map((d) => [d.serial, d.model.replaceAll('_', ' ')]), serial, (v) => { serial = v; start(); }), el('span', { className: 'grow' }), iconBtn('side', 'Where to show it', (e) => menu([['docked', 'Beside the page'], ['floating', 'Floating'], ['full', 'Full screen']].map(([k, label]) => ({ label, checked: m === k, run: () => setMode(k) })), undefined, e.currentTarget)), iconBtn('x', 'Close', closePreview));
  if (m === 'floating') drag(bar, (now, start) => { const at = start.at ??= { x: box.offsetLeft, y: box.offsetTop, px: start.clientX, py: start.clientY }; const next = { ...place, x: Math.max(0, at.x + now.clientX - at.px), y: Math.max(42, at.y + now.clientY - at.py) }; Object.assign(place, next); box.style.left = `${next.x}px`; box.style.top = `${next.y}px`; store.set('preview', next); });
  const edge = el('div', { className: 'preview-edge', role: 'separator', 'aria-label': 'Resize' });
  drag(edge, (now) => { if (m === 'docked') { place.dock = Math.max(220, Math.min(innerWidth * 0.6, innerWidth - now.clientX)); box.style.width = `${place.dock}px`; document.body.style.setProperty('--dock', `${place.dock}px`); } else { place.w = Math.max(220, now.clientX - box.offsetLeft); place.h = Math.max(260, now.clientY - box.offsetTop); box.style.width = `${place.w}px`; box.style.height = `${place.h}px`; } store.set('preview', place); });
  look();
  box.replaceChildren(bar, el('div', { className: 'screen' }, screen()), message, el('div', { className: 'preview-bar tools' }, iconBtn(playing ? 'pause' : 'play', playing ? 'Pause' : 'Play', () => { playing = !playing; failures = 0; draw(); start(); }), pick('Frame rate', RATES, rate(), (v) => { remember({ previewRate: v }); draw(); start(); }), iconBtn('view', 'Take screenshot', () => shoot(serial)), iconBtn('copy', 'Copy picture', copyPicture), btn(recording ? 'Stop recording' : 'Record', () => record(serial, !recording), { className: `btn small ${recording ? 'bad' : ''}` }), iconBtn('resend', 'Rotate', () => { angle = (angle + 90) % 360; look(); }), iconBtn('minus', 'Zoom out', () => { zoom = Math.max(0.5, zoom - 0.25); look(); }), iconBtn('plus', 'Zoom in', () => { zoom = Math.min(4, zoom + 0.25); look(); }), iconBtn('fold', 'Fit', () => { zoom = 1; angle = 0; look(); })), m !== 'full' && edge);
}
export async function openPreview(s) {
  const devices = deviceList().filter((d) => d.status === 'device');
  serial = s ?? devices[0]?.serial;
  if (!serial) throw new Error('Connect a device first');
  recording = (await call('GET', 'device/status')).recordings.includes(serial);
  if (!box) document.body.append(box = el('aside', { 'aria-label': 'Device screen' }));
  playing = true;
  failures = 0;
  draw();
  start();
}
export function closePreview() { playing = false; stop(); canvas.width = 0; box?.remove(); box = undefined; document.body.style.setProperty('--dock', '0px'); if (picture.src) { URL.revokeObjectURL(picture.src); picture.removeAttribute('src'); } }
export const togglePreview = () => box ? closePreview() : openPreview();
addEventListener('pagehide', closePreview);
