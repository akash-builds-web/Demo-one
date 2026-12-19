// Step 4+5: match official student facts to policy conditions and evaluate each one.
import { NUM_SRC, fieldRegex, readQuantity, splitSentences, normText } from "./text.js";

const CONNECT = /^(?:of|is|are|was|were|stands?|stood|at|currently|now|remains?|stays?|reads?|equals?|has been|have been|has|have|shows?|reported|recorded|corrected|revised|updated|changed|amended|rectified|to|as|be|being|count|total|score|status|level|value|approximately|approx\.?|about|around|only|just|the|a|an|stated|listed|registered|confirmed|verified|currently)\b[\s,:=\-–—]*/i;
const ZERO_BEFORE = /\b(?:no|without|zero|nil)\s+(?:(?:any|active|current|pending|outstanding)\s+)?$/i;
const NEG_WORDS = /\b(?:not|never|no|n't|without|failed|fail|pending|incomplete|yet to|absent|rejected|nor|none)\b/i;
const PRESENCE_BEFORE = /\b(?:has|have|had|having|with|is|are|was|were|holds?|facing|carries|carrying|got|there (?:is|are))\s+(?:an?\s+|the\s+|any\s+|some\s+|\d+\s+)?(?:(?:active|current|pending|outstanding)\s+)?$/i;

function skipConnectors(s) {
  let t = s.replace(/^[\s,:=\-–—]+/, "");
  for (let i = 0; i < 6; i++) {
    const n = t.replace(CONNECT, "");
    if (n === t) break;
    t = n;
  }
  return t;
}

function numericFinding(sentence, cond) {
  const re = fieldRegex(cond.tokens);
  let m;
  while ((m = re.exec(sentence))) {
    const before = sentence.slice(0, m.index);
    const after = sentence.slice(m.index + m[0].length);
    const q = readQuantity(skipConnectors(after));
    if (q) return { kind: "number", num: q.num, unit: q.unit };
    if (ZERO_BEFORE.test(before)) return { kind: "number", num: 0, unit: null };
    const bq = before.match(new RegExp("(" + NUM_SRC + ")\\s*(?:(?:%|percent|years?|months?|weeks?|days?)\\s*)?(?:of\\s+)?(?:(?:active|current|pending|outstanding)\\s+)?$", "i"));
    if (bq) {
      const qq = readQuantity(bq[0]);
      if (qq) return { kind: "number", num: qq.num, unit: qq.unit };
    }
    if (cond.value === 0 || (cond.op === "<=" && cond.value === 0)) {
      if (NEG_WORDS.test(before.slice(-40)) || /\bno\b/i.test(after.slice(0, 15))) return { kind: "number", num: 0, unit: null };
      if (PRESENCE_BEFORE.test(before)) return { kind: "positive" };
    }
  }
  return null;
}

function textFinding(sentence, cond) {
  const re = fieldRegex(cond.tokens);
  let m;
  const list = Array.isArray(cond.value) ? cond.value : [cond.value];
  while ((m = re.exec(sentence))) {
    const before = sentence.slice(0, m.index);
    const after = sentence.slice(m.index + m[0].length);
    const a = skipConnectors(after).split(/[,.;]|\s+(?:and|but|while|with)\b/i)[0].trim();
    if (a) return { kind: "text", text: normText(a) };
    const words = normText(before).split(" ").filter(Boolean);
    const two = words.slice(-2).join(" ");
    const one = words.slice(-1).join(" ");
    if (list.includes(two)) return { kind: "text", text: two };
    if (one) return { kind: "text", text: list.includes(one) ? one : one };
  }
  return null;
}

function boolFinding(sentence, cond) {
  const re = fieldRegex(cond.tokens);
  const m = re.exec(sentence);
  if (!m) return null;
  const before = sentence.slice(Math.max(0, m.index - 40), m.index);
  const after = sentence.slice(m.index + m[0].length);
  const tail = skipConnectors(after).slice(0, 25);
  if (/^(?:yes|true|verified|valid|completed|cleared|passed|done|submitted|approved|available|enrolled)\b/i.test(tail)) return { kind: "bool", value: true };
  if (/^(?:no|false|pending|not|failed|incomplete|rejected|missing|absent)\b/i.test(tail)) return { kind: "bool", value: false };
  if (NEG_WORDS.test(before) || /^\W*(?:not|never|pending|incomplete)\b/i.test(after)) return { kind: "bool", value: false };
  return { kind: "bool", value: true };
}

export function extractFinding(text, cond) {
  for (const s of splitSentences(text)) {
    const f = cond.type === "number" ? numericFinding(s, cond) : cond.type === "text" ? textFinding(s, cond) : boolFinding(s, cond);
    if (f) return f;
  }
  return null;
}

const eq = (a, b) => Math.abs(a - b) < 1e-9;

export function compare(cond, f) {
  if (cond.type === "number") {
    if (f.kind === "positive") {
      const zeroish = (cond.op === "=" && cond.value === 0) || (cond.op === "<=" && cond.value === 0) || (cond.op === "<" && cond.value <= 1);
      return zeroish ? "violated" : "unknown";
    }
    if (f.kind !== "number") return "unknown";
    if (cond.unit && f.unit && cond.unit !== f.unit) return "unknown";
    const x = f.num;
    switch (cond.op) {
      case "=": return eq(x, cond.value) ? "satisfied" : "violated";
      case ">=": return x >= cond.value - 1e-9 ? "satisfied" : "violated";
      case ">": return x > cond.value + 1e-9 ? "satisfied" : "violated";
      case "<=": return x <= cond.value + 1e-9 ? "satisfied" : "violated";
      case "<": return x < cond.value - 1e-9 ? "satisfied" : "violated";
      case "in": return cond.value.some((v) => eq(v, x)) ? "satisfied" : "violated";
      case "not_in": return cond.value.some((v) => eq(v, x)) ? "violated" : "satisfied";
      default: return "unknown";
    }
  }
  if (cond.type === "text") {
    if (f.kind !== "text") return "unknown";
    const items = Array.isArray(cond.value) ? cond.value : [cond.value];
    const hit = items.some((v) => f.text === v || new RegExp("\\b" + v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b").test(f.text));
    if (cond.op === "=" || cond.op === "in") return hit ? "satisfied" : "violated";
    return hit ? "violated" : "satisfied";
  }
  if (cond.type === "bool") {
    if (f.kind !== "bool") return "unknown";
    return f.value === (cond.op === "is_true") ? "satisfied" : "violated";
  }
  return "unknown";
}

const keyOf = (f) => (f.kind === "number" ? `n:${f.num.toFixed(6)}:${f.unit || ""}` : f.kind === "text" ? `t:${f.text}` : f.kind === "bool" ? `b:${f.value}` : "p");

function evalCondition(cond, auth) {
  let cands = [];
  for (const d of auth.factDocs) {
    const f = extractFinding(d.text, cond);
    if (f) cands.push({ doc: d, finding: f });
  }
  cands = cands.filter(
    (c) =>
      !cands.some(
        (o) =>
          o.doc.id !== c.doc.id &&
          (auth.isOverriddenBy(c.doc.id, o.doc.id) || (auth.implicitCorrection(o.doc.id) && c.doc.kind !== "correction"))
      )
  );
  if (!cands.length) return { status: "unknown", reason: "missing", factIds: [], conflictIds: [] };

  const groups = new Map();
  for (const c of cands) {
    const k = keyOf(c.finding);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  let variants = [...groups.values()].map((g) => g.sort((a, b) => a.doc.index - b.doc.index)[0]);

  if (variants.length > 1 && variants.every((v) => v.doc.kind === "correction" && v.doc.time !== null)) {
    const max = Math.max(...variants.map((v) => v.doc.time));
    const latest = variants.filter((v) => v.doc.time === max);
    if (latest.length === 1) variants = latest;
  }

  const results = variants.map((v) => ({ status: compare(cond, v.finding), v }));
  if (variants.length === 1) {
    return { status: results[0].status, reason: results[0].status === "unknown" ? "unreadable" : "fact", factIds: [variants[0].doc.id], conflictIds: [] };
  }
  const allV = results.every((r) => r.status === "violated");
  const allS = results.every((r) => r.status === "satisfied");
  if (allV) return { status: "violated", reason: "fact", factIds: [results[0].v.doc.id], conflictIds: [] };
  if (allS) return { status: "satisfied", reason: "fact", factIds: [results[0].v.doc.id], conflictIds: [] };
  return { status: "unknown", reason: "conflict", factIds: [], conflictIds: variants.map((v) => v.doc.id) };
}

export function evaluateRequirements(requirements, auth) {
  return requirements.map((req) => {
    const alts = req.conds.map((cond) => {
      const r = evalCondition(cond, auth);
      return { cond, ...r, ids: [cond.sourceId, ...r.factIds] };
    });
    let status;
    let ids;
    let reason = null;
    let conflictIds = [];
    const pick = (arr) => arr.slice().sort((a, b) => a.ids.length - b.ids.length)[0];

    if (req.mode === "or") {
      const sat = alts.filter((a) => a.status === "satisfied");
      if (sat.length) { status = "satisfied"; ids = pick(sat).ids; }
      else if (alts.every((a) => a.status === "violated")) { status = "violated"; ids = [...new Set(alts.flatMap((a) => a.ids))]; }
      else { status = "unknown"; reason = alts.find((a) => a.status === "unknown")?.reason; ids = [...new Set(alts.flatMap((a) => [a.cond.sourceId, ...a.conflictIds]))]; }
    } else if (req.mode === "variants") {
      if (alts.every((a) => a.status === "violated")) { status = "violated"; ids = alts[0].ids; }
      else if (alts.every((a) => a.status === "satisfied")) { status = "satisfied"; ids = alts[0].ids; }
      else {
        status = "unknown"; reason = "policy_conflict";
        ids = [...new Set(alts.map((a) => a.cond.sourceId))];
        conflictIds = alts.flatMap((a) => a.conflictIds);
      }
    } else {
      const a = alts[0];
      status = a.status;
      reason = a.status === "unknown" ? a.reason : null;
      conflictIds = a.conflictIds;
      ids = a.status === "unknown" ? [a.cond.sourceId, ...a.conflictIds] : a.ids;
    }
    return { id: req.id, mode: req.mode, status, reason, ids, conflictIds, alts };
  });
}
