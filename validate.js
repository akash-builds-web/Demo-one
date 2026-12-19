// Step 7: enforce the exact output contract.
export const DECISIONS = ["eligible", "ineligible", "insufficient_info"];

export function validateResult(result, knownIds) {
  const errors = [];
  if (!result || typeof result !== "object") return ["result must be an object"];
  if (!DECISIONS.includes(result.decision)) errors.push("invalid decision");
  const ev = result.evidence;
  if (!Array.isArray(ev)) errors.push("evidence must be an array");
  else {
    if (ev.length < 1) errors.push("evidence is empty");
    if (ev.length > 5) errors.push("more than five evidence IDs");
    if (new Set(ev).size !== ev.length) errors.push("duplicate evidence IDs");
    const known = new Set(knownIds);
    for (const id of ev) if (typeof id !== "string" || !known.has(id)) errors.push("unknown evidence ID: " + id);
  }
  const extra = Object.keys(result).filter((k) => k !== "decision" && k !== "evidence");
  if (extra.length) errors.push("unexpected keys: " + extra.join(","));
  return errors;
}
