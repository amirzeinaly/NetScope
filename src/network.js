import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createSecureContext } from 'node:tls';

const PROXIES = ['http:', 'https:', 'socks4:', 'socks5:', 'socks5h:'];
const words = (list) => (list ?? []).map((s) => String(s).trim()).filter(Boolean);

export function checkNetwork(input) {
  const upstreamProxy = String(input?.upstreamProxy ?? '').trim();
  if (upstreamProxy && !PROXIES.includes(URL.parse(upstreamProxy)?.protocol)) throw new Error('The upstream proxy must look like http://host:port or socks5://host:port');
  const passthroughHosts = words(input?.passthroughHosts);
  for (const host of passthroughHosts) if (!/^[\w.*-]+$/.test(host)) throw new Error(`Not a host name: ${host}`);
  return {
    passthroughHosts, upstreamProxy, noProxy: words(input?.noProxy), extraCAs: words(input?.extraCAs),
    clientCerts: (input?.clientCerts ?? []).map((c) => ({ host: String(c.host ?? '').trim(), file: String(c.file ?? '').trim(), passphrase: String(c.passphrase ?? '') })),
  };
}

function load(file, check) {
  if (!isAbsolute(file)) throw new Error(`Enter the full path: ${file}`);
  try {
    const content = readFileSync(file);
    check(content);
    return content;
  } catch (e) {
    throw new Error(`Could not use ${file}: ${e.message}`);
  }
}

// Reads and verifies the certificate files up front, so a mistake is reported on save instead of failing every request.
export function networkOptions(settings, upstreamCAs = []) {
  const { passthroughHosts, upstreamProxy, noProxy, extraCAs, clientCerts } = settings;
  const additionalTrustedCAs = [...upstreamCAs, ...extraCAs.map((file) => ({ cert: load(file, (pem) => new X509Certificate(pem)).toString() }))];
  return {
    tlsPassthrough: passthroughHosts.map((hostname) => ({ hostname })),
    passThrough: {
      additionalTrustedCAs,
      clientCertificateHostMap: Object.fromEntries(clientCerts.map(({ host, file, passphrase }) => {
        if (!host) throw new Error('Enter the host for each client certificate');
        return [host, { pfx: load(file, (pfx) => createSecureContext({ pfx, passphrase })), passphrase }];
      })),
      ...(upstreamProxy ? { proxyConfig: { proxyUrl: upstreamProxy, noProxy, additionalTrustedCAs } } : {}),
    },
  };
}
