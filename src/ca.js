import { createHash, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateCACertificate } from 'mockttp';

export async function loadCA(dir) {
  const file = join(dir, 'ca.json');
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true });
    const ca = await generateCACertificate({ subject: { commonName: 'NetScope Local CA', organizationName: 'NetScope' } });
    writeFileSync(file, JSON.stringify(ca), { mode: 0o600 });
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}

// Android names system CAs by OpenSSL's `-subject_hash_old`: MD5 of the DER subject, first 4 bytes little-endian.
export function androidCertName(certPem) {
  const der = new X509Certificate(certPem).raw;
  const read = (pos) => {
    let len = der[pos + 1], start = pos + 2;
    if (len & 0x80) {
      const n = len & 0x7f;
      len = der.readUIntBE(start, n);
      start += n;
    }
    return { start, end: start + len };
  };
  let pos = read(read(0).start).start;
  // Skip version, serial, signature algorithm, issuer and validity to reach the subject.
  for (let i = 0; i < 5; i++) pos = read(pos).end;
  const md5 = createHash('md5').update(der.subarray(pos, read(pos).end)).digest();
  return md5.readUInt32LE(0).toString(16).padStart(8, '0') + '.0';
}
