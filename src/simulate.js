// Slows traffic down or breaks it at the proxy. This changes requests and answers as a whole: real packet loss or radio behaviour needs the emulator's own network settings.
import { PROFILES } from '../public/profiles.js';

export { PROFILES };
const MAX_MS = 600_000, KBIT = 1000 / 8;
const SCOPES = ['all', 'host', 'endpoint', 'source'];
export function checkSimulation(input = {}) {
  const profiles = {};
  for (const [id, p] of Object.entries(input.profiles ?? {})) {
    if (!/^[\w-]{1,60}$/.test(id) || Object.hasOwn(PROFILES, id)) throw new Error('Invalid profile');
    const n = (key, max, label) => { const v = Number(p[key] || 0); if (!(v >= 0 && v <= max)) throw new Error(`${label} must be between 0 and ${max}`); return v; }, name = String(p.name ?? '').trim();
    if (!name) throw new Error('Enter a name for the profile');
    profiles[id] = { name: name.slice(0, 60), down: n('down', 10_000_000, 'Download speed'), up: n('up', 10_000_000, 'Upload speed'), latency: n('latency', MAX_MS, 'Latency'), jitter: n('jitter', MAX_MS, 'Jitter'), requestDelay: n('requestDelay', MAX_MS, 'Request delay'), responseDelay: n('responseDelay', MAX_MS, 'Response delay'), timeout: n('timeout', MAX_MS, 'Timeout'), failRate: n('failRate', 100, 'Failure rate'), dropRate: n('dropRate', 100, 'Interruption rate'), offline: !!p.offline };
  }
  const active = input.active && (Object.hasOwn(PROFILES, input.active) || Object.hasOwn(profiles, input.active)) ? input.active : '', scope = SCOPES.includes(input.scope?.kind) ? { kind: input.scope.kind, value: String(input.scope.value ?? '').trim() } : { kind: 'all', value: '' };
  if (scope.kind !== 'all' && !scope.value) throw new Error('Enter what the simulation applies to');
  return { profiles, active, scope };
}
export function activeProfile(settings) { const { profiles, active } = checkSimulation(settings); return PROFILES[active] ?? profiles[active]; }
export function createSimulation(settings, random = Math.random) {
  const { profiles, active, scope } = checkSimulation(settings), p = PROFILES[active] ?? profiles[active];
  if (!p) return undefined;
  const chance = (rate) => random() * 100 < rate, jitter = () => p.jitter ? random() * p.jitter : 0, transfer = (bytes, speed) => speed ? bytes / (speed * KBIT) * 1000 : 0;
  const applies = ({ url, source }) => { const u = URL.parse(url), v = scope.value.toLowerCase(); return scope.kind === 'all' || (scope.kind === 'source' ? [source?.device, source?.app, [source?.app, source?.device].filter(Boolean).join(' · ')].some((x) => x?.toLowerCase() === v) : scope.kind === 'host' ? u?.host.toLowerCase() === v || u?.hostname.toLowerCase() === v : `${u?.host}${u?.pathname}`.toLowerCase().startsWith(v.replace(/^https?:\/\//, ''))); };
  return {
    name: p.name, applies,
    before: (bytes) => p.offline || chance(p.failRate) ? { fail: true } : { wait: Math.min(MAX_MS, p.requestDelay + p.latency / 2 + jitter() / 2 + transfer(bytes, p.up)) },
    after: (bytes, elapsed) => { if (chance(p.dropRate)) return { fail: true }; const wait = p.responseDelay + p.latency / 2 + jitter() / 2 + transfer(bytes, p.down); return p.timeout && elapsed + wait > p.timeout ? { wait: Math.max(0, p.timeout - elapsed), fail: true } : { wait: Math.min(MAX_MS, wait) }; },
  };
}
