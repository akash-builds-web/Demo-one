// Step 1 of the pipeline: classify every record using metadata first, then content.
import { escapeRe, findIds } from "./text.js";

const TEXT_KEYS = ["text", "content", "body", "record", "message", "description", "summary", "details", "value", "note", "notes"];
const TITLE_KEYS = ["title", "name", "subject", "heading"];
const TYPE_KEYS = ["type", "kind", "category", "recordtype", "record_type", "doctype", "doc_type", "class", "label", "tag", "tags", "role"];
const STATUS_KEYS = ["status", "state", "stage", "policystatus", "policy_status", "version_status"];
const SOURCE_KEYS = ["source", "author", "issuer", "issued_by", "issuedby", "from", "sender", "channel", "origin", "authority", "publisher", "owner", "created_by", "createdby", "by"];
const REPLACES_KEYS = ["supersedes", "replaces", "corrects", "corrects_id", "correction_of", "amends", "overrides", "updates", "correction_for", "correction_to", "target", "targets", "target_id", "replaces_id", "supersedes_id"];
const REPLACED_BY_KEYS = ["superseded_by", "replaced_by", "corrected_by", "overridden_by", "supersededby", "replacedby"];
const TIME_KEYS = ["date", "timestamp", "issued_on", "issued_at", "created_at", "updated_at", "effective_date", "effective_from", "time"];

const OFFICIAL_SRC = /registrar|placement|exam|controller|department|dept|university|college|institute|admin|official|office|hod|dean|tpo|erp|portal|academic|cell/;
const UNOFF_META = /unofficial|informal|rumou?r|hearsay|whatsapp|telegram|group|chat|social|gossip|peer|friend|senior|classmate|forward|self[-\s]?reported|unverified/;
const UNOFF_TEXT = /\b(unofficial|rumou?rs?|i heard|heard that|someone said|people say|apparently|not verified|unverified|hearsay|word is|whatsapp|telegram|group chat|forwarded message|(?:a |my )?(?:senior|friend|classmate|batchmate|roommate) (?:told|said|says|mentioned))\b/i;

const CORRECTION_LABEL = /^\s*[\[(]?(?:official\s+|registrar\s+)?(?:correction|corrected|erratum|errata|corrigendum|amendment|amended|revised|revision|updated?|re-?issued)\b(?!\s+(?:placement\s+)?(?:policy|rules?|criteria))/i;
const CORRECTION_ANY = /\bcorrection\s+(?:to|of|for|notice)\b|\bcorrigendum\b|\berrat(?:um|a)\b|\bamendment\s+(?:to|of)\b|\bcorrects\s/i;
const POLICY_TEXT = /\b(?:placement\s+)?polic(?:y|ies)\b|eligibility\s+(?:criteria|conditions?|requirements?|rules?)|\b(?:students?|candidates?|applicants?)\s+(?:must|should|shall|need to|are required)|to be eligible|\b(?:is|are) eligible (?:only )?(?:if|when)/i;

const DRAFT_MARK = /\bdraft\b|\bproposed\b|\bunder review\b|\bnot (?:yet )?(?:final|approved)\b|\bsubject to change\b|\btentative\b|\bpending approval\b|\bprovisional\b|\bobsolete\b|\boutdated\b/gi;
const FINAL_MARK = /\bfinal\b|\bapproved\b|\bin force\b|\bin effect\b|\bofficially adopted\b|\bratified\b|\bcurrent policy\b/gi;
const DRAFT_REF = /(?:supersedes?|replaces?|overrides?|instead of|in place of|obsoletes?)\s+(?:the\s+|an?\s+)?(?:earlier\s+|previous\s+|old\s+)?(?:draft|proposal)(?:\s+policy)?/gi;
const REPLACE_VERB = /\b(supersed(?:es|ed|ing)?|replac(?:es|ed|ing)?|correct(?:s|ed|ing)?|correction\s+(?:to|of|for)|amend(?:s|ed|ing)?|amendment\s+(?:to|of)|overrid(?:es|den|ing)|updat(?:es|ed|ing)|revis(?:es|ed|ing)|invalidat(?:es|ed)|withdraw(?:s|n)?|voids?|cancels?|rectif(?:ies|ied)|in place of|instead of)\b/gi;

export function normalizeDocuments(documents) {
  if (!Array.isArray(documents) || documents.length === 0) {
    throw new Error("documents must be a non-empty array");
  }
  const seen = new Set();
  return documents.map((d, index) => {
    if (!d || typeof d !== "object" || Array.isArray(d)) throw new Error("each document must be an object");
    const rawId = d.id ?? d.docId ?? d.doc_id ?? d.documentId ?? d.document_id;
    if (rawId === undefined || rawId === null || String(rawId).trim() === "") throw new Error("document without id");
    const id = String(rawId).trim();
    if (seen.has(id)) throw new Error("duplicate document id");
    seen.add(id);
    const lower = {};
    for (const [k, v] of Object.entries(d)) lower[k.toLowerCase()] = v;
    const body = TEXT_KEYS.map((k) => lower[k]).find((v) => typeof v === "string" && v.trim());
    const title = TITLE_KEYS.map((k) => lower[k]).find((v) => typeof v === "string" && v.trim());
    const text = [title, body].filter(Boolean).join(": ");
    const meta = {};
    for (const [k, v] of Object.entries(lower)) {
      if (!TEXT_KEYS.includes(k) && !["id", "docid", "doc_id", "documentid", "document_id"].includes(k)) meta[k] = v;
    }
    return { id, text: text || "", meta, index };
  });
}

function metaText(meta, keys) {
  return keys
    .filter((k) => meta[k] !== undefined && meta[k] !== null)
    .map((k) => (typeof meta[k] === "object" ? JSON.stringify(meta[k]) : String(meta[k])))
    .join(" ")
    .toLowerCase();
}

function parseTime(doc) {
  for (const k of TIME_KEYS) {
    if (doc.meta[k] !== undefined) {
      const t = Date.parse(String(doc.meta[k]));
      if (!Number.isNaN(t)) return t;
    }
  }
  if (doc.meta.version !== undefined && !Number.isNaN(parseFloat(doc.meta.version))) return parseFloat(doc.meta.version);
  const m = doc.text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (m) {
    const t = Date.parse(m[1]);
    if (!Number.isNaN(t)) return t;
  }
  return null;
}

function policyStatus(doc, typeStr, statusStr) {
  const metaStr = statusStr + " " + typeStr;
  if (/\bfinal\b|approved|active|current|effective|in force|published/.test(statusStr)) return "final";
  if (/draft|proposed|tentative|provisional|superseded|obsolete|outdated|archiv|withdrawn|old/.test(statusStr)) return "draft";
  const lead = doc.text.match(/^\s*(?:the\s+)?(final|draft)\b/i);
  if (lead) return lead[1].toLowerCase() === "draft" ? "draft" : "final";
  if (/\bfinal\b/.test(typeStr)) return "final";
  if (/draft|proposed/.test(typeStr)) return "draft";
  const t = doc.text.replace(DRAFT_REF, " ");
  const d = (t.match(DRAFT_MARK) || []).length;
  const f = (t.match(FINAL_MARK) || []).length;
  if (d > f) return "draft";
  void metaStr;
  return "final";
}

function extractEdges(doc, ids) {
  const edges = [];
  const add = (from, to, kind) => {
    if (from !== to && !edges.some((e) => e.from === from && e.to === to)) edges.push({ from, to, kind });
  };
  for (const k of REPLACES_KEYS) {
    if (doc.meta[k] !== undefined) for (const t of findIds(JSON.stringify(doc.meta[k]), ids, doc.id)) add(doc.id, t, "meta");
  }
  for (const k of REPLACED_BY_KEYS) {
    if (doc.meta[k] !== undefined) for (const r of findIds(JSON.stringify(doc.meta[k]), ids, doc.id)) add(r, doc.id, "meta");
  }
  const sentences = doc.text.split(/(?<=[a-z0-9)%])\.\s+|\n+|;/);
  for (const s of sentences) {
    REPLACE_VERB.lastIndex = 0;
    let m;
    while ((m = REPLACE_VERB.exec(s))) {
      const before = s.slice(0, m.index);
      const after = s.slice(m.index + m[0].length);
      const passive = /\b(?:is|was|are|were|been|being|now|stands|remains)\s+(?:now\s+)?$/i.test(before);
      if (passive) {
        const targets = findIds(before, ids, doc.id);
        const byIdx = after.search(/\bby\b/i);
        const replacers = byIdx >= 0 ? findIds(after.slice(byIdx), ids, null) : [doc.id];
        for (const t of targets) for (const r of replacers) add(r, t, "text");
      } else {
        for (const t of findIds(after, ids, doc.id)) add(doc.id, t, "text");
      }
    }
  }
  return edges;
}

export function classifyDocuments(docs) {
  const ids = docs.map((d) => d.id);
  const edges = [];
  const classified = docs.map((doc) => {
    const typeStr = metaText(doc.meta, TYPE_KEYS);
    const statusStr = metaText(doc.meta, STATUS_KEYS);
    const sourceStr = metaText(doc.meta, SOURCE_KEYS);
    const t = doc.text;

    // official / unofficial
    let official = true;
    const flag = doc.meta.official;
    if (flag === false || /^(false|no)$/i.test(String(flag))) official = false;
    else if (flag === true || /^(true|yes)$/i.test(String(flag))) official = true;
    else {
      const metaUnoff = UNOFF_META.test(typeStr + " " + sourceStr) || /^\s*(student|candidate|applicant|self)\s*$/.test(sourceStr);
      const officialSrc = OFFICIAL_SRC.test(sourceStr) && !metaUnoff;
      const textUnoff = UNOFF_TEXT.test(t) || /^\s*(?:unofficial|whatsapp|telegram|message from|forwarded)\b/i.test(t);
      official = !(metaUnoff || (textUnoff && !officialSrc));
    }

    let kind;
    if (!official) kind = "unofficial";
    else if (/correct|errat|amend|revis|corrigendum|update/.test(typeStr) && !/polic|rule|criteria/.test(typeStr)) kind = "correction";
    else if (/polic|rule|criteria|eligibility|guideline|regulation/.test(typeStr)) kind = "policy";
    else if (CORRECTION_LABEL.test(t) || CORRECTION_ANY.test(t)) kind = "correction";
    else if (POLICY_TEXT.test(t)) kind = "policy";
    else kind = "student_fact";

    const status = kind === "policy" ? policyStatus(doc, typeStr, statusStr) : null;
    const docEdges = extractEdges(doc, ids);
    edges.push(...docEdges);
    return { ...doc, kind, status, official, time: parseTime(doc), targetsMentioned: docEdges.length > 0 };
  });
  return { docs: classified, edges };
}

export { escapeRe };
