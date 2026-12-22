import { setTimeout } from 'node:timers/promises';

const OPEN = 1;

// Puts `process` between the device's socket and the server's. Order is kept in each direction, also for close.
// Returns nothing; `process(fromClient, data, isBinary)` gives the data to forward, or undefined to drop it.
export function intercept(client, upstream, needsWork, process) {
  const wrap = (socket, fromClient) => {
    const send = socket.send, close = socket.close;
    let queue = Promise.resolve(), pending = 0;
    const enqueue = (work) => {
      pending++;
      queue = queue.then(work).catch((e) => console.error('WebSocket message failed', e)).finally(() => { pending--; });
    };
    socket.send = (data, options, callback) => {
      if (!pending && !needsWork(fromClient)) {
        process(fromClient, data, options.binary);
        return send.call(socket, data, options, callback);
      }
      enqueue(async () => {
        const next = await process(fromClient, data, options.binary);
        if (next !== undefined && socket.readyState === OPEN) send.call(socket, next, options, callback);
      });
    };
    socket.close = (...args) => pending ? enqueue(() => close.apply(socket, args)) : close.apply(socket, args);
  };
  wrap(client, false);
  wrap(upstream, true);
}

const covers = (rule, fromClient) => rule.direction === 'both' || (rule.direction === 'toServer') === fromClient;
export const rulesFor = (rules, fromClient) => rules.filter((r) => r.enabled && covers(r, fromClient));

// Runs the automatic rules on one text message. `hold` is true when it should also wait for the user.
export async function applyRules(rules, fromClient, text, rewrite) {
  let hold = false;
  for (const rule of rulesFor(rules, fromClient)) {
    if (rule.matchesBody && !rule.matchesBody(text)) continue;
    if (rule.delay) await setTimeout(rule.delay);
    if (rule.action === 'wsDrop') return { dropped: true };
    if (rule.action === 'wsRewrite') text = rewrite(rule, {}, text).body ?? text;
    if (rule.action === 'wsBreak') hold = true;
  }
  return { text, hold };
}
