// Step 3: turn the active policy text into generic, machine-checkable conditions.
// Condition shape: { field, key, tokens, op, value, unit, type, mandatory, sourceId }
//   op   : > >= < <= = != in not_in is_true is_false
//   type : number | text | bool
import {
  NUM_SRC, escapeRe, readQuantity, fieldTokens, cleanFieldPhrase, splitSentences, toNumber, normText,
} from "./text.js";

const OPDEFS = {
  ">=": ["greater than or equal to", "more than or equal to", "not less than", "no less than", "not lower than", "not below", "at least", "minimum of", "minimum", "min"],
  "<=": ["less than or equal to", "not more than", "no more than", "not greater than", "at most", "maximum of", "maximum", "max", "up to", "not exceeding", "not exceed", "should not exceed", "must not exceed", "not above", "within"],
  ">": ["greater than", "more than", "higher than", "above", "exceeding", "exceeds", "exceed", "over"],
  "<": ["less than", "lower than", "fewer than", "below", "under"],
  "=": ["exactly", "equal to", "equals"],
};
const OP_LOOKUP = Object.entries(OPDEFS).flatMap(([op, list]) => list.map((p) => [p, op])).sort((a, b) => b[0].length - a[0].length);
const WORD_OP_RE = new RegExp("\\b(" + OP_LOOKUP.map(([p]) => escapeRe(p)).join("|") + ")\\b", "gi");
const SYM_OP_RE = /(≥|>=|≤|<=|>|<|=)/g;
const SYM_MAP = { "≥": ">=", ">=": ">=", "≤": "<=", "<=": "<=", ">": ">", "<": "<", "=": "=" };
const OP_BY_PHRASE = new Map(OP_LOOKUP);

const MODAL = /\b(must|should|shall|required?|requires?|need(?:s|ed)?|mandatory|compulsory|cannot|can't|may not)\b/i;
const INVERT = { ">": "<=", ">=": "<", "<": ">=", "<=": ">" };

const LEAD = /^(?:to be eligible|for eligibility|eligibility(?:\s+(?:criteria|condition|requirement)s?)?|eligible(?:\s+students?)?|the|a|an|all|any|every|each|students?|candidates?|applicants?|they|he|she|her|his|their|must|should|shall|will|needs? to|has to|have to|had to|is required to|are required to|required|require[sd]?|is|are|be|have|has|having|maintain(?:ed|ing)?|hold|possess|secure|achieve|obtain|with|of|and|also|only|if|when|that|to|not)\b[\s,:]*/i;
const TRAIL = /(?:\b(?:of|is|are|be|must|should|shall|have|has|with|a|an|the|at|to|than)\b\s*[:\-=]?\s*|[:\-=]\s*)$/i;

function stripLead(s) {
  let x = s.trim();
  for (let i = 0; i < 25; i++) {
    const y = x.replace(LEAD, "");
    if (y === x) break;
    x = y;
  }
  for (let i = 0; i < 25; i++) {
    const y = x.replace(TRAIL, "").trim();
    if (y === x) break;
    x = y;
  }
  return x.trim();
}

function cleanTail(tail) {
  let t = tail.split(/\(|,|;|\.(?:\s|$)|\s+(?:in|for|at|per|during|with|and|or|by|before|as|on|to|from|across|during|within)\s/i)[0] || "";
  t = t.replace(/^\s*(?:of|in)\s+/i, "").trim();
  return t;
}

function mk(fieldPhrase, op, value, type, extra = {}) {
  const tokens = fieldTokens(fieldPhrase);
  if (!tokens.length) return null;
  return { field: cleanFieldPhrase(fieldPhrase), tokens, key: tokens.join(" "), op, value, unit: extra.unit || null, type, mandatory: true };
}

function numCond(fieldPhrase, op, q) {
  return mk(fieldPhrase, op, q.num, "number", { unit: q.unit });
}
function zeroCond(fieldPhrase) {
  return mk(fieldPhrase.replace(/^(?:any|a|an)\s+/i, ""), "=", 0, "number");
}

function findOps(c) {
  const found = [];
  for (const re of [WORD_OP_RE, SYM_OP_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(c))) {
      const op = SYM_MAP[m[1]] || OP_BY_PHRASE.get(m[1].toLowerCase());
      found.push({ idx: m.index, end: m.index + m[0].length, op });
    }
  }
  found.sort((a, b) => a.idx - b.idx);
  const out = [];
  for (const f of found) if (!out.length || f.idx >= out[out.length - 1].end) out.push(f);
  return out;
}

function firstNum(s) {
  const m = new RegExp(NUM_SRC, "i").exec(s);
  return m ? m.index : -1;
}

function buildOpCond(c, m) {
  const left = c.slice(0, m.idx);
  const rest = c.slice(m.end);
  const leftField = stripLead(left);
  const startsNum = readQuantity(rest);
  if (startsNum) {
    const field = leftField || cleanTail(rest.slice(startsNum.end));
    if (!field) return null;
    return numCond(field, m.op, startsNum);
  }
  if (leftField) return null;
  const idx = firstNum(rest);
  if (idx < 0) return null;
  const q = readQuantity(rest.slice(idx));
  if (!q) return null;
  const field = rest.slice(0, idx).replace(/[\s:=\-–—]*(?:\b(?:of|is|are|should be|must be)\b)?[\s:=\-–—]*$/i, "");
  return numCond(stripLead(field) || field, m.op, q);
}

const NEG_LEAD = /^(?:no|without|nil|zero)\s+(?:any\s+)?(.+)$/i;
const NEG_MODAL = /\b(?:must not|should not|shall not|cannot|can not|may not|must never)\s+(?:have|be|hold|possess|had|been)\s+(?:any\s+|a\s+|an\s+|the\s+)?(.+)$/i;
const HAS_NO = /\b(?:has|have|with|having)\s+no\s+(?:any\s+)?(.+)$/i;

function parseListOrText(c) {
  let m = c.match(/^(.+?)\s+(?:must|should|shall|needs?\s+to|has\s+to|is\s+required\s+to|can\s+only|may\s+only)\s+(not\s+)?(?:be|belong\s+to|come\s+from|study\s+in|study|have)\s*(?:in|from|among|of)?\s*(?:one\s+of|either|any\s+of)?\s*:?\s*(.+)$/i);
  let left, neg, valuePart;
  if (m) {
    [, left, neg, valuePart] = m;
  } else if ((m = c.match(/^(.+?)\s+(?:is|are)\s+(?:limited\s+to|restricted\s+to|one\s+of|either)\s+(.+)$/i))) {
    [, left, valuePart] = m;
  } else if ((m = c.match(/^(.+?)\s*:\s*(.+)$/)) && /\b(branch(?:es)?|department|course|program(?:me)?|stream|year|semester|categor\w+|status|gender|degree|batch)\b/i.test(m[1])) {
    [, left, valuePart] = m;
  } else return null;

  valuePart = valuePart.trim().replace(/[.,;]+$/, "");
  if (/^(?:no|without|nil|zero|any)\b/i.test(valuePart)) return null;
  if (findOps(valuePart).length && new RegExp(NUM_SRC, "i").test(valuePart)) return null;
  if (findOps(valuePart).some((o) => o.idx === 0)) return null;
  const numRe = new RegExp("^" + NUM_SRC + "(?:\\s*(?:,|or|and|/)\\s*" + NUM_SRC + ")+\\s*$", "i");
  const field = stripLead(left);
  if (numRe.test(valuePart) && field) {
    const vals = valuePart.match(new RegExp(NUM_SRC, "gi")).map(toNumber);
    return mk(field, neg ? "not_in" : "in", vals, "number");
  }
  if (readQuantity(valuePart) && !/[a-z]{3,}/i.test(valuePart.replace(new RegExp(NUM_SRC, "gi"), ""))) return null;
  if (readQuantity(valuePart)) return null;

  if (!field) {
    // "Student must be a final-year student" / "must hold a valid ID" -> required state
    const phrase = valuePart.replace(/^(?:a|an|the|valid)\s+/i, (x) => x).replace(/[.,;]+$/, "");
    return neg ? zeroCond(phrase) : mk(phrase, "is_true", true, "bool");
  }
  const items = valuePart
    .split(/\s*(?:,|\bor\b|\band\b|\/)\s*/i)
    .map((s) => normText(s.replace(/\b(?:branches|branch|students?|only|department|programs?)\b/gi, "")))
    .filter((s) => s && s !== "either" && s !== "of");
  if (!items.length) return null;
  if (items.length === 1) return mk(field, neg ? "!=" : "=", items[0], "text");
  return mk(field, neg ? "not_in" : "in", items, "text");
}

function parseIneligibleForm(c) {
  const m = c.match(/^(?:students?|candidates?|applicants?)\s+(?:with|having|who\s+(?:have|has))\s+(?:any\s+)?(.+?)\s*,?\s+(?:are|is|will\s+be|shall\s+be)\s+(?:not\s+eligible|ineligible|disqualified|barred|not\s+allowed|not\s+permitted)/i);
  if (!m) return null;
  const phrase = m[1];
  const o = findOps(phrase).find((x) => x.idx === 0 || phrase.slice(0, x.idx).trim() === "");
  if (o) {
    const q = readQuantity(phrase.slice(o.end));
    if (q && INVERT[o.op]) {
      const field = cleanTail(phrase.slice(o.end + q.end));
      return field ? numCond(field, INVERT[o.op], q) : null;
    }
  }
  return zeroCond(phrase);
}

function normalizeClause(raw) {
  let c = raw.trim().replace(/\s+/g, " ");
  c = c.replace(/^[-*•]+\s*/, "").replace(/^\d{1,2}[.)]\s+/, "");
  return c
    .replace(new RegExp("(" + NUM_SRC + "\\s*%?)\\s*(?:or|and)\\s*(?:above|more|higher|greater|over|upwards|better)\\b", "gi"), "at least $1")
    .replace(new RegExp("(" + NUM_SRC + "\\s*%?)\\s*(?:or|and)\\s*(?:below|less|lower|fewer|under)\\b", "gi"), "at most $1");
}

function parseSingle(raw, inherit) {
  const c = normalizeClause(raw);
  if (!c) return null;
  const hasModal = MODAL.test(c);
  const ops = findOps(c);

  const ine = parseIneligibleForm(c);
  if (ine) return ine;

  const only = c.match(/^only\s+(.+?)\s+(?:are|is|can)\s+(?:eligible|allowed|permitted|apply)/i);
  if (only) return mk(only[1], "is_true", true, "bool");

  const lt = parseListOrText(c);
  if (lt) return lt;

  for (const m of ops) {
    const cond = buildOpCond(c, m);
    if (cond) return cond;
  }

  // number without an operator
  const ni = firstNum(c);
  if (ni >= 0 && (hasModal || inherit)) {
    const left = c.slice(0, ni);
    const q = readQuantity(c.slice(ni));
    const junk = /\b(deadline|closes?|opens?|venue|held on|scheduled|registration|apply by|last date|effective|dated)\b|\d{4}-\d{2}-\d{2}|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b/i.test(c);
    if (q && !(junk && !hasModal)) {
      const leftField = stripLead(left);
      const field = leftField || cleanTail(c.slice(ni + q.end));
      if (field) {
        const haveForm = !leftField && /\b(?:have|has|with|having|hold|holds|complete[ds]?|obtain|secure)\b/i.test(left);
        const op = q.num === 0 ? "=" : haveForm ? ">=" : leftField && /\b(?:have|has|having|hold)\b[^]*\bof\b/i.test(left) ? ">=" : "=";
        return numCond(field, op, q);
      }
    }
  }

  let m = c.match(NEG_LEAD);
  if (m && !/^no\s+(?:more|less|later|earlier|fewer|greater|higher|lower)\b/i.test(c)) return zeroCond(m[1]);
  if ((m = c.match(NEG_MODAL))) return zeroCond(m[1]);
  if ((m = c.match(HAS_NO))) return zeroCond(m[1]);

  if (hasModal) {
    let phrase = stripLead(c).replace(/^(?:completed?|cleared?|passed?|submitted?|registered|attended|obtained|secured|enrol+ed(?:\s+in)?|enrol+(?:\s+in)?|clear|pass|complete|submit|register|attend|obtain|secure)\s+/i, "");
    phrase = phrase.replace(/[.,;]+$/, "");
    if (phrase && fieldTokens(phrase).length && fieldTokens(phrase).length <= 6) return mk(phrase, "is_true", true, "bool");
  }
  return null;
}

const SPLIT_AND = /\s*(?:,\s*and\b|,|\band\b|&)\s+(?=(?:no|zero|nil|without|not|minimum|maximum|min|max|at least|at most|no more|no less|never|only)\b|\d|(?:[\w'’\-]+\s+){0,5}?[\w'’\-]+\s+(?:must|should|shall|needs?\s+to|has\s+to|is|are|of|≥|≤|>=|<=|>|<|=|at least|at most|no more|no less|above|below|more than|less than)(?:\s|$))/i;

function parseClause(clause, inherit) {
  const c = normalizeClause(clause).replace(/^either\s+/i, "").trim();
  const single = parseSingle(c, inherit);
  if (/\s+or\s+/i.test(c) && !(single && (single.op === "in" || single.op === "not_in"))) {
    const parts = c.split(/\s+or\s+/i).map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const conds = parts.map((p) => parseSingle(p, true));
      if (conds.every(Boolean)) return { mode: "or", conds };
      const tail = parts.slice(1).join(" or ");
      if (single && (new RegExp(NUM_SRC, "i").test(tail) || findOps(tail).length || MODAL.test(tail))) return { mode: "unparsed" };
    }
  }
  return single ? { mode: "and", conds: [single] } : null;
}

function cleanSentence(s) {
  let t = s.trim();
  const m = t.match(/^([^:]{1,60}):\s*(.+)$/);
  if (m && /polic|rule|criteria|eligib|final|draft|requirement|update|drive|correction|amend|revis/i.test(m[1]) && !/branch|department|course|program|stream|year|semester|categor|status|gender|degree|batch/i.test(m[1])) {
    t = m[2];
  }
  return t.replace(/\s*\((?:final|draft|official|v\d+(?:\.\d+)?)\)\s*/gi, " ").trim();
}

export function parsePolicyText(text) {
  const items = [];
  const unparsed = [];
  for (const raw of splitSentences(text)) {
    const sentence = cleanSentence(raw);
    if (!sentence) continue;
    if (/:\s*$/.test(sentence) || /\b(?:following|all of these|each of the)\b/i.test(sentence) && !findOps(sentence).length) continue;
    const inherit = MODAL.test(sentence);
    for (const clause of sentence.split(SPLIT_AND)) {
      const cl = clause.trim();
      if (!cl) continue;
      const item = parseClause(cl, inherit);
      if (item && item.mode !== "unparsed") items.push(item);
      else if (item || ((MODAL.test(cl) || findOps(cl).length) && /[a-z]/i.test(cl))) unparsed.push(cl);
    }
  }
  return { items, unparsed };
}

const sig = (c) => [c.key, c.op, JSON.stringify(c.value), c.unit || ""].join("|");
const direction = (op) => (op === ">=" || op === ">" ? "lower" : op === "<=" || op === "<" ? "upper" : op);

/**
 * Builds the requirement list from the active policy providers (final policies and
 * official corrections to them). Newer provider conditions replace older ones on the same field.
 */
export function extractRequirements(auth) {
  const perDoc = auth.providers.map((p) => ({ doc: p, ...parsePolicyText(p.text) }));
  let partial = false;
  const raw = [];
  for (const pd of perDoc) {
    if (pd.unparsed.length) {
      // an unparsed clause in a correction that only partially applies must not block everything
      partial = true;
    }
    for (const item of pd.items) {
      item.conds.forEach((c) => (c.sourceId = pd.doc.id));
      raw.push({ doc: pd.doc, item });
    }
  }
  // field-level override by newer official provider
  const keysByDoc = new Map(perDoc.map((pd) => [pd.doc.id, new Set(pd.items.flatMap((i) => i.conds.map((c) => c.key)))]));
  const kept = raw.filter(({ doc, item }) =>
    !item.conds.every((c) =>
      auth.providers.some((o) => o.id !== doc.id && auth.isOverriddenBy(doc.id, o.id) && keysByDoc.get(o.id)?.has(c.key))
    )
  );

  // dedupe identical single conditions across documents
  const seen = new Set();
  const items = [];
  for (const { item } of kept) {
    if (item.mode === "and") {
      const s = sig(item.conds[0]);
      if (seen.has(s)) continue;
      seen.add(s);
    }
    items.push(item);
  }

  // same field+direction defined differently by different documents -> policy conflict variants
  const buckets = new Map();
  items.forEach((it, i) => {
    if (it.mode !== "and") return;
    const c = it.conds[0];
    const b = `${c.key}|${direction(c.op)}`;
    if (!buckets.has(b)) buckets.set(b, []);
    buckets.get(b).push(i);
  });
  const drop = new Set();
  const requirements = [];
  for (const [, idxs] of buckets) {
    const srcs = new Set(idxs.map((i) => items[i].conds[0].sourceId));
    if (idxs.length > 1 && srcs.size > 1) {
      idxs.forEach((i) => drop.add(i));
      requirements.push({ mode: "variants", conds: idxs.map((i) => items[i].conds[0]), at: Math.min(...idxs) });
    }
  }
  items.forEach((it, i) => {
    if (!drop.has(i)) requirements.push({ mode: it.mode, conds: it.conds, at: i });
  });
  requirements.sort((a, b) => a.at - b.at);
  requirements.forEach((r, i) => (r.id = "R" + (i + 1)));
  return { requirements, partial, unparsed: perDoc.flatMap((p) => p.unparsed) };
}
