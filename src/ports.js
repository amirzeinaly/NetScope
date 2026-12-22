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
