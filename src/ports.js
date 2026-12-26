import dgram from 'node:dgram';
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';

const REMEMBER_MS = 10_000;

// Behind adb every connection looks the same, so each device and app gets its own local port.
// Connections are relayed to the proxy, which finds their source by the relay's outgoing port.
export function createPorts() {
  const sources = new Map();
  return {
    sourceOf: (remotePort) => sources.get(remotePort),
    async open(targetPort, source, port = 0) {
      const sockets = new Set();
      const server = net.createServer({ allowHalfOpen: true }, (from) => {
        const to = net.connect({ port: targetPort, host: '127.0.0.1', allowHalfOpen: true });
        for (const [socket, other] of [[from, to], [to, from]]) {
          sockets.add(socket);
          socket.on('error', () => other.destroy());
          socket.on('close', () => { sockets.delete(socket); other.destroy(); });
        }
        to.on('connect', () => {
          const { localPort } = to;
          sources.set(localPort, source);
          // Kept a little longer, because the proxy reports some events after the connection is gone.
          to.on('close', () => setTimeout(() => { if (sources.get(localPort) === source) sources.delete(localPort); }, REMEMBER_MS).unref());
          from.pipe(to);
          to.pipe(from);
        });
      });
      await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
      return {
        port: server.address().port,
        close() {
          server.close();
          for (const socket of sockets) socket.destroy();
        },
      };
    },
  };
}

// A plain proxy that neither decrypts nor records, for the apps the user did not choose.
export async function createTunnel() {
  const server = http.createServer((req, res) => {
    const url = URL.parse(req.url);
    if (url?.protocol !== 'http:') return res.writeHead(400).end();
    const out = http.request(url, { method: req.method, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode, answer.rawHeaders);
      answer.pipe(res);
    });
    out.on('error', () => res.headersSent ? res.destroy() : res.writeHead(502).end());
    res.on('close', () => out.destroy());
    req.pipe(out);
  });
  server.on('connect', (req, socket, head) => {
    const url = URL.parse(`http://${req.url}`);
    const out = net.connect(Number(url?.port || 80), url?.hostname.replace(/^\[|\]$/g, ''), () => {
      socket.write('HTTP/1.1 200 Connection established\r\n\r\n');
      out.write(head);
      socket.pipe(out).pipe(socket);
    });
    out.on('error', () => socket.destroy());
    out.on('close', () => socket.destroy());
    socket.on('error', () => out.destroy());
    socket.on('close', () => out.destroy());
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return server.address().port;
}

const DNS_HEADER = 12, TYPE_A = 1, NOT_FOUND = 3, TTL_SECONDS = 30;

// The answer to one DNS question, with the addresses `resolve` finds. Only IPv4 addresses are answered; other types get
// an empty answer, which makes apps fall back to IPv4.
export async function answerDns(query, resolve) {
  if (query.length < DNS_HEADER + 5 || query.readUInt16BE(4) !== 1) return null;
  const labels = [];
  let at = DNS_HEADER;
  for (; query[at]; at += query[at] + 1) labels.push(query.toString('latin1', at + 1, at + 1 + query[at]));
  if (at + 5 > query.length) return null;
  const found = query.readUInt16BE(at + 1) === TYPE_A ? await resolve(labels.join('.')).catch(() => null) : [];
  const head = Buffer.from(query.subarray(0, at + 5));
  head.writeUInt16BE(0x8180 | (found ? 0 : NOT_FOUND), 2);
  head.writeUInt16BE(found?.length ?? 0, 6);
  head.writeUInt32BE(0, 8);
  const answers = (found ?? []).map((ip) => Buffer.from([0xc0, DNS_HEADER, 0, TYPE_A, 0, 1, 0, 0, 0, TTL_SECONDS, 0, 4, ...ip.split('.').map(Number)]));
  return Buffer.concat([head, ...answers]);
}

// An emulator often can't look up names that only this computer knows, such as those of a company network. The system
// proxy hides that, but an app that ignores the proxy looks names up itself and would give up before connecting.
export async function createDns() {
  const server = dgram.createSocket('udp4');
  const resolve = async (name) => (await lookup(name, { all: true, family: 4 })).map((a) => a.address);
  server.on('message', async (query, from) => {
    const answer = await answerDns(query, resolve);
    if (answer) server.send(answer, from.port, from.address, () => {});
  });
  await new Promise((resolve, reject) => server.once('error', reject).bind(0, '127.0.0.1', resolve));
  server.on('error', () => {});
  return server.address().port;
}
