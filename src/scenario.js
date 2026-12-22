// Several answers for one endpoint, one after the other.
const MODES = ['sequential', 'loop', 'random', 'repeatLast', 'stop'], KINDS = ['answer', 'pass', 'close', 'timeout'], MAX_STEPS = 100, MAX_DELAY = 120_000;
export function checkScenario(s) {
  if (!s || !Array.isArray(s.steps) || !s.steps.length) throw new Error('Add at least one step');
  if (s.steps.length > MAX_STEPS) throw new Error(`A scenario can have ${MAX_STEPS} steps`);
  return { mode: MODES.includes(s.mode) ? s.mode : 'sequential', perSource: !!s.perSource, steps: s.steps.map((x, i) => {
    const status = Number(x.status ?? 200), delay = Number(x.delay || 0), repeat = Number(x.repeat || 1), kind = KINDS.includes(x.kind) ? x.kind : 'answer';
    if (kind === 'answer' && !(status >= 200 && status <= 599)) throw new Error(`Step ${i + 1}: the status must be between 200 and 599`);
    if (!(delay >= 0 && delay <= MAX_DELAY)) throw new Error(`Step ${i + 1}: the delay must be between 0 and ${MAX_DELAY} ms`);
    if (!(Number.isInteger(repeat) && repeat >= 1 && repeat <= 10_000)) throw new Error(`Step ${i + 1}: repeat must be a whole number from 1`);
    return { kind, status, headers: x.headers ?? {}, body: String(x.body ?? ''), delay, repeat, stop: !!x.stop };
  }) };
}
// Moves `state` on and returns the step to play, or nothing once the scenario is over.
export function nextStep(scenario, state, random = Math.random) {
  const { steps, mode } = scenario;
  if (state.done) return undefined;
  if (mode === 'random') { const index = Math.floor(random() * steps.length); state.step = index; state.done = steps[index].stop; return { ...steps[index], index }; }
  state.step ??= 0;
  state.used ??= 0;
  if (state.step >= steps.length) { if (mode === 'loop') state.step = 0; else if (mode === 'repeatLast') return { ...steps.at(-1), index: steps.length - 1 }; else { state.done = true; return undefined; } }
  const index = state.step, step = steps[index];
  if (++state.used >= step.repeat) { state.used = 0; state.step++; if (step.stop) state.done = true; }
  return { ...step, index };
}
