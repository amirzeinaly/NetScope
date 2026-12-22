// Browsers say what a request is for. Without that, only what is certain is reported, and the content type decides later.
export function isDataRequest(headers) {
  const destination = headers['sec-fetch-dest'];
  if (destination) return destination === 'empty';
  return String(headers['x-requested-with']).toLowerCase() === 'xmlhttprequest' ? true : undefined;
}

// Phase lengths in milliseconds, in the order they happen. A phase NetScope cannot measure is left out, never guessed.
// `wait` includes connecting to the server, because mockttp does not report DNS, TCP and TLS separately.
export function phasesOf(entry) {
  if (entry.phases) return entry.phases;
  const m = entry.marks;
  if (!m || entry.kind !== 'http') return undefined;
  const between = (a, b) => a === undefined || b === undefined ? undefined : Math.max(0, b - a), held = entry.heldFor || undefined;
  const wait = between(m.bodyReceivedTimestamp, m.headersSentTimestamp);
  return { send: between(m.startTimestamp, m.bodyReceivedTimestamp), held, wait: wait === undefined ? undefined : Math.max(0, wait - (held ?? 0)), receive: between(m.headersSentTimestamp, m.responseSentTimestamp) };
}
