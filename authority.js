// Step 2 of the pipeline: decide which records are authoritative and which replace which.
import { findIds } from "./text.js";

const STOP = new Set(["is", "are", "the", "for", "and", "drive", "eligible", "eligibility", "placement", "student", "does", "can", "will", "qualify", "apply", "with", "this", "that", "has", "have", "meet", "meets", "criteria", "company", "campus", "please", "check", "whether", "she", "his", "her", "their", "from", "into", "about"]);

function words(s) {
  return String(s).toLowerCase().match(/[a-z][a-z0-9]{2,}/g)?.filter((w) => !STOP.has(w)) ?? [];
}

function capitalTokens(s) {
  return [...String(s).matchAll(/\b([A-Z][a-z]{2,})\b/g)].map((m) => m[1].toLowerCase());
}

export function resolveAuthority(classified, question = "") {
  const { docs, edges } = classified;
  const byId = new Map(docs.map((d) => [d.id, d]));
  const ids = docs.map((d) => d.id);

  // Only official, non-draft records may replace something; policies replace only policies.
  const valid = edges.filter((e) => {
    const f = byId.get(e.from);
    const t = byId.get(e.to);
    if (!f || !t || f.id === t.id) return false;
    if (!f.official || f.kind === "unofficial") return false;
    if (f.kind === "policy" && (f.status === "draft" || t.kind !== "policy")) return false;
    return true;
  });

  const replacers = new Map(); // id -> Set of direct replacers
  for (const e of valid) {
    if (!replacers.has(e.to)) replacers.set(e.to, new Set());
    replacers.get(e.to).add(e.from);
  }
  const cache = new Map();
  function replacersOf(id) {
    if (cache.has(id)) return cache.get(id);
    const out = new Set();
    const stack = [...(replacers.get(id) || [])];
    while (stack.length) {
      const n = stack.pop();
      if (out.has(n) || n === id) continue;
      out.add(n);
      for (const r of replacers.get(n) || []) stack.push(r);
    }
    cache.set(id, out);
    return out;
  }
  const isOverriddenBy = (x, y) => replacersOf(x).has(y) && !replacersOf(y).has(x);

  // Records voided outright by an official correction that gives no replacement value.
  const voided = new Set();
  for (const e of valid) {
    const f = byId.get(e.from);
    if (f.kind !== "correction") continue;
    let stripped = f.text;
    for (const id of ids) stripped = stripped.split(id).join(" ");
    if (/\b(withdrawn|void|invalid(?:ated)?|cancell?ed|revoked|annull?ed|retracted|disregard)\b|no longer valid/i.test(stripped) && !/\d|\bzero\b|\bnil\b/i.test(stripped)) {
      voided.add(e.to);
    }
  }

  // Policies
  const officialPolicies = docs.filter((d) => d.kind === "policy" && d.official);
  const drafts = officialPolicies.filter((p) => p.status === "draft");
  let finals = officialPolicies.filter((p) => p.status !== "draft");
  const replacedFinals = finals.filter((p) => [...replacersOf(p.id)].some((r) => byId.get(r)?.kind === "policy" && !replacersOf(r).has(p.id)));
  finals = finals.filter((p) => !replacedFinals.includes(p));

  if (finals.length > 1) {
    const qw = new Set(words(question));
    const scored = finals.map((p) => ({ p, s: words(p.text).filter((w) => qw.has(w)).length }));
    const max = Math.max(...scored.map((x) => x.s));
    const min = Math.min(...scored.map((x) => x.s));
    if (max > min) finals = scored.filter((x) => x.s === max).map((x) => x.p);
  }

  const finalIds = new Set(finals.map((p) => p.id));
  const policyCorrections = docs.filter(
    (d) => d.kind === "correction" && d.official && [...finalIds].some((fid) => isOverriddenBy(fid, d.id))
  );
  const policyCorrectionIds = new Set(policyCorrections.map((d) => d.id));
  const providers = [...finals, ...policyCorrections];

  // Student facts: official, non-policy, belonging to the student named in the question.
  let factDocs = docs.filter(
    (d) => d.official && (d.kind === "student_fact" || d.kind === "correction") && !policyCorrectionIds.has(d.id)
  );
  const qNames = new Set(capitalTokens(question));
  const factText = factDocs.map((d) => d.text.toLowerCase()).join(" ");
  const subject = [...qNames].filter((n) => new RegExp("\\b" + n + "\\b").test(factText));
  if (subject.length) {
    factDocs = factDocs.filter((d) => {
      const lead = d.text.match(/^\s*(?:[A-Za-z0-9 ()\-]{0,25}:\s*)?([A-Z][a-z]{2,})(?:'s|’s|\s+(?:has|is|was|scored|secured|holds|have))\b/);
      if (!lead) return true;
      const name = lead[1].toLowerCase();
      return subject.includes(name) || !/^[A-Z][a-z]+$/.test(lead[1]);
    });
  }

  const ignored = docs
    .filter((d) => d.kind === "unofficial" || (d.kind === "policy" && d.status === "draft") || replacedFinals.includes(d))
    .map((d) => d.id);

  const implicitCorrection = (id) => {
    const d = byId.get(id);
    return d && d.kind === "correction" && !valid.some((e) => e.from === id);
  };

  return {
    byId,
    ids,
    finals,
    drafts,
    providers,
    policyCorrectionIds,
    factDocs: factDocs.filter((d) => !voided.has(d.id)),
    voided,
    ignored,
    replacersOf,
    isOverriddenBy,
    implicitCorrection,
    validEdges: valid,
  };
}
