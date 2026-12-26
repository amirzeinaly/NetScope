const CHAIN = 'NETSCOPE';
const TABLES = ['iptables -w -t nat', 'iptables -w', 'ip6tables -w'];

// Android remembers for minutes that a name was not found. 11 is flushNetworkCache of its name service; older versions
// without it only wait longer, so a failure here is not a problem.
const FORGET_NAMES = `for N in $(dumpsys dnsresolver 2>/dev/null | sed -n 's/^NetId: //p'); do service call dnsresolver 11 i32 $N >/dev/null 2>&1 || true; done`;

export const removeFirewall = `
${TABLES.map((t) => `while ${t} -D OUTPUT -j ${CHAIN} 2>/dev/null; do :; done
${t} -F ${CHAIN} 2>/dev/null || true
${t} -X ${CHAIN} 2>/dev/null || true`).join('\n')}
`;

// Sends each app's web traffic to that app's own port. Two kinds of connection need it: those to the system proxy,
// and direct ones by apps that ignore it. `last` makes it a range of apps. HTTP/3 and IPv6 are refused so that apps fall back to what can be redirected.
// With `dnsPort`, an emulator's name lookups are answered by this computer, which it reaches at 10.0.2.2.
export function applyFirewall(apps, proxyPort, dnsPort) {
  const [nat, filter, filter6] = TABLES;
  return `set -e
${removeFirewall}
${TABLES.map((t) => `${t} -N ${CHAIN}`).join('\n')}
${apps.map(({ uid, last = uid, port }) => {
    const owner = `-m owner --uid-owner ${Number(uid)}${last === uid ? '' : `-${Number(last)}`}`, to = `-j REDIRECT --to-ports ${Number(port)}`;
    return [
      `${nat} -A ${CHAIN} -p tcp ${owner} -d 127.0.0.1 --dport ${Number(proxyPort)} ${to}`,
      ...[80, 443].map((p) => `${nat} -A ${CHAIN} -p tcp ${owner} ! -d 127.0.0.0/8 --dport ${p} ${to}`),
      `${filter} -A ${CHAIN} -p udp ${owner} --dport 443 -j REJECT`,
      `${filter6} -A ${CHAIN} -p udp ${owner} --dport 443 -j REJECT`,
      ...[80, 443].map((p) => `${filter6} -A ${CHAIN} -p tcp ${owner} --dport ${p} -j REJECT --reject-with tcp-reset`),
    ].join('\n');
  }).join('\n')}
${dnsPort ? `${nat} -A ${CHAIN} -p udp --dport 53 -j DNAT --to-destination 10.0.2.2:${Number(dnsPort)}` : ''}
${TABLES.map((t) => `${t} -I OUTPUT 1 -j ${CHAIN}`).join('\n')}
${dnsPort ? FORGET_NAMES : ''}
`;
}
