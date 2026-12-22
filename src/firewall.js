const CHAIN = 'NETSCOPE';
const TABLES = ['iptables -w -t nat', 'iptables -w', 'ip6tables -w'];

export const removeFirewall = `
${TABLES.map((t) => `while ${t} -D OUTPUT -j ${CHAIN} 2>/dev/null; do :; done
${t} -F ${CHAIN} 2>/dev/null || true
${t} -X ${CHAIN} 2>/dev/null || true`).join('\n')}
`;

// Sends each app's web traffic to that app's own port. Two kinds of connection need it: those to the system proxy,
// and direct ones by apps that ignore it. HTTP/3 and IPv6 are refused so that apps fall back to what can be redirected.
export function applyFirewall(apps, proxyPort) {
  const [nat, filter, filter6] = TABLES;
  return `set -e
${removeFirewall}
${TABLES.map((t) => `${t} -N ${CHAIN}`).join('\n')}
${apps.map(({ uid, port }) => {
    const owner = `-m owner --uid-owner ${Number(uid)}`, to = `-j REDIRECT --to-ports ${Number(port)}`;
    return [
      `${nat} -A ${CHAIN} -p tcp ${owner} -d 127.0.0.1 --dport ${Number(proxyPort)} ${to}`,
      ...[80, 443].map((p) => `${nat} -A ${CHAIN} -p tcp ${owner} ! -d 127.0.0.0/8 --dport ${p} ${to}`),
      `${filter} -A ${CHAIN} -p udp ${owner} --dport 443 -j REJECT`,
      `${filter6} -A ${CHAIN} -p udp ${owner} --dport 443 -j REJECT`,
      ...[80, 443].map((p) => `${filter6} -A ${CHAIN} -p tcp ${owner} --dport ${p} -j REJECT --reject-with tcp-reset`),
    ].join('\n');
  }).join('\n')}
${TABLES.map((t) => `${t} -I OUTPUT 1 -j ${CHAIN}`).join('\n')}
`;
}
