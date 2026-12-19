// Generic decision pipeline: classify -> authority -> policy -> evaluate -> evidence -> validate.
import { normalizeDocuments, classifyDocuments } from "./classify.js";
import { resolveAuthority } from "./authority.js";
import { extractRequirements } from "./policy.js";
import { evaluateRequirements } from "./evaluate.js";
import { decide, selectEvidence } from "./evidence.js";
import { validateResult } from "./validate.js";

export function analyzeCase(input) {
  if (!input || typeof input !== "object") throw new Error("body must be a JSON object");
  const question = typeof input.question === "string" ? input.question : "";
  const docs = normalizeDocuments(input.documents);
  const knownIds = docs.map((d) => d.id);

  const classified = classifyDocuments(docs);
  const auth = resolveAuthority(classified, question);
  const { requirements, partial, unparsed } = extractRequirements(auth);
  const evals = evaluateRequirements(requirements, auth);

  const decision = decide(evals, { partial, hasRequirements: requirements.length > 0 });
  const fallback = auth.finals.length ? [auth.finals[0].id] : [knownIds[0]];
  let evidence = selectEvidence(decision, evals, auth, fallback);
  let result = { decision, evidence };

  if (validateResult(result, knownIds).length) {
    result = { decision: "insufficient_info", evidence: [fallback[0]] };
  }
  const trace = {
    caseId: input.caseId ?? null,
    classification: classified.docs.map((d) => ({ id: d.id, kind: d.kind, status: d.status, official: d.official })),
    activePolicies: auth.providers.map((d) => d.id),
    ignored: auth.ignored,
    requirements: requirements.map((r) => ({ id: r.id, mode: r.mode, conditions: r.conds.map((c) => ({ field: c.field, op: c.op, value: c.value, source: c.sourceId })) })),
    evaluations: evals.map((e) => ({ id: e.id, status: e.status, reason: e.reason, evidence: e.ids })),
    unparsedClauses: unparsed,
  };
  return { result, trace };
}

export async function runDecisionEngine(input) {
  return analyzeCase(input).result;
}
