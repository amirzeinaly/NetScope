// The order of rules. Rules of one group are kept together, so the list shows the order in which they really run.
export const groupsOf = (all) => [...Map.groupBy(all, (r) => r.group)];
export const flat = (groups) => groups.flatMap(([, items]) => items);
// Puts a rule at a place among the other rules of a group.
export function moveRule(rules, id, group, index) {
  const rule = rules.find((r) => r.id === id), others = groupsOf(rules).map(([name, items]) => [name, items.filter((r) => r.id !== id)]), items = others.find(([name]) => name === group)?.[1];
  if (!rule || !items) return rules;
  items.splice(index, 0, { ...rule, group });
  return flat(others);
}
