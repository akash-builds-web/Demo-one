// Step 6: pick the smallest authoritative set of records (max 5 IDs) that proves the decision.

function uniq(arr) {
  return [...new Set(arr.filter(Boolean))];
}

export function decide(evals, { partial = false, hasRequirements = true } = {}) {
  if (!hasRequirements) return "insufficient_info";
  if (evals.some((e) => e.status === "violated")) return "ineligible";
  if (!partial && evals.every((e) => e.status === "satisfied")) return "eligible";
  return "insufficient_info";
}

export function selectEvidence(decision, evals, auth, fallbackIds = []) {
  const order = (ids) => uniq(ids).sort((a, b) => (auth.byId.get(a)?.index ?? 0) - (auth.byId.get(b)?.index ?? 0));
  let ids;
  if (decision === "eligible") {
    ids = order(evals.flatMap((e) => e.ids));
  } else if (decision === "ineligible") {
    // one proven disqualifier is enough: choose the violated requirement with the fewest records
    const best = evals
      .filter((e) => e.status === "violated")
      .sort((a, b) => uniq(a.ids).length - uniq(b.ids).length)[0];
    ids = order(best.ids);
  } else {
    const unknown = evals.filter((e) => e.status === "unknown");
    const conflict = unknown.filter((e) => e.reason === "conflict" || e.reason === "policy_conflict");
    const source = conflict.length ? conflict : unknown;
    ids = source.length ? order(source.flatMap((e) => e.ids)) : [];
    if (!ids.length) ids = order(fallbackIds);
  }
  if (ids.length > 5) ids = ids.slice(0, 5);
  return ids;
}
