import { prepare } from './json.js';

onmessage = ({ data: { id, text, mode } }) => {
  const result = prepare(text, mode), { starts, ends, parents } = result.index;
  postMessage({ id, ...result }, [starts, ends, parents].filter(Boolean).map((a) => a.buffer));
};
