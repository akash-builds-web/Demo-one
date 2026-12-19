// Shared text helpers for the generic decision engine (no case-specific rules here).

export const NUMWORDS = {
  zero: 0, nil: 0, none: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

export const NUM_SRC = String.raw`(?:(?<![\w.])-?\d+(?:\.\d+)?(?!\w)|\b(?:zero|nil|none|one(?!\s+of\b)|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b)`;
export const UNIT_SRC = String.raw`%|per\s?cent|percent(?:age)?|years?|yrs?|months?|weeks?|days?`;

export function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function toNumber(tok) {
  const t = String(tok).toLowerCase();
  if (/^-?\d/.test(t)) return parseFloat(t);
  return NUMWORDS[t];
}

export function stem(w) {
  w = w.toLowerCase();
  if (w.length > 3 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) return w.slice(0, -1);
  return w;
}

const FIELD_STOP = new Set([
  "the", "a", "an", "of", "his", "her", "their", "its", "student", "students", "candidate",
  "candidates", "applicant", "applicants", "own", "minimum", "maximum", "min", "max",
  "allowed", "permitted", "required", "needed", "any",
]);

export function cleanFieldPhrase(phrase) {
  return String(phrase || "")
    .toLowerCase()
    .replace(/^(?:the\s+)?(?:total\s+)?(?:number|count|no\.?)\s+of\s+/, "")
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9%\s\-\/']/g, " ")
    .replace(/'s\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function fieldTokens(phrase) {
  return cleanFieldPhrase(phrase)
    .split(/[\s\-\/]+/)
    .filter(Boolean)
    .filter((w) => !FIELD_STOP.has(w))
    .map(stem);
}

export function fieldKey(phrase) {
  return fieldTokens(phrase).join(" ");
}

function tokenRe(t) {
  if (t.endsWith("y")) return escapeRe(t.slice(0, -1)) + "(?:y|ies)";
  return escapeRe(t) + "(?:s|es)?";
}

export function fieldRegex(tokens, flags = "gi") {
  return new RegExp("\\b" + tokens.map(tokenRe).join("(?:[\\s\\-/]+(?:of|in|the|a|an))*[\\s\\-/]+") + "\\b", flags);
}

// Reads "<number> [%|/10] [unit]" at the start of s. Time units are converted to months.
export function readQuantity(s) {
  const re = new RegExp(
    "^\\s*(?:of\\s+|is\\s+)?(" + NUM_SRC + ")\\s*(?:(?:\\/|out\\s+of\\s+)\\s*\\d+(?:\\.\\d+)?)?\\s*(" + UNIT_SRC + ")?(?![A-Za-z])",
    "i"
  );
  const m = s.match(re);
  if (!m) return null;
  let num = toNumber(m[1]);
  if (num === undefined || Number.isNaN(num)) return null;
  let unit = null;
  if (m[2]) {
    const u = m[2].toLowerCase();
    if (u.startsWith("%") || u.startsWith("per") ) unit = "%";
    else if (u.startsWith("y")) { unit = "month"; num *= 12; }
    else if (u.startsWith("mo")) unit = "month";
    else if (u.startsWith("w")) { unit = "month"; num = (num * 12) / 52; }
    else if (u.startsWith("d")) { unit = "month"; num = (num * 12) / 365; }
  }
  return { num, unit, end: m[0].length };
}

export function splitSentences(text) {
  return String(text)
    .split(/\n+|;|•|(?<=[A-Za-z0-9)%])\.\s+(?=[A-Z0-9(\-*])|\s\d{1,2}[.)]\s+(?=[A-Z])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function normText(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9%\s]/g, " ").replace(/\s+/g, " ").trim();
}

export function findIds(text, ids, selfId) {
  const found = [];
  for (const id of ids) {
    if (id === selfId) continue;
    const re = new RegExp("(?<![A-Za-z0-9_\\-])" + escapeRe(id) + "(?![A-Za-z0-9_\\-])", "i");
    if (re.test(text)) found.push(id);
  }
  return found;
}
