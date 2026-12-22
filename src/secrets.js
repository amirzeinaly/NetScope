// Secret variables. The desktop app has the system encrypt them; without that they only live in memory.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function createSecrets(vault = globalThis.netscopeVault) {
  let file, all = {};
  return {
    persistent: !!vault,
    open(dir) { file = join(dir, 'secrets.json'); all = {}; if (vault && existsSync(file)) try { all = Object.fromEntries(Object.entries(JSON.parse(readFileSync(file, 'utf8'))).map(([k, v]) => [k, vault.decrypt(v)])); } catch { console.warn('Saved secrets could not be read: they belong to another user or computer'); } },
    set(env, name, value) { const key = `${env}/${name}`; if (value) all[key] = String(value); else delete all[key]; if (vault) writeFileSync(file, JSON.stringify(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, vault.encrypt(v)])), null, 2), { mode: 0o600 }); },
    of: (env) => Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith(`${env}/`)).map(([k, v]) => [k.slice(env.length + 1), v])),
    names: () => Object.keys(all), values: () => Object.values(all),
  };
}
