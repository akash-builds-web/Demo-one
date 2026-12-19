// Frontend: collects the case packet and displays the exact API result.
// It never decides eligibility itself; every decision comes from POST /api/context-war.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const API = "/api/context-war";

const DEMO = {
  caseId: "C001",
  question: "Is Asha eligible for the Nexa placement drive?",
  documents: [
    { id: "D1", text: "Final policy for Nexa drive: CGPA must be at least 7.0 and active backlogs must be zero." },
    { id: "D2", text: "Draft policy for Nexa drive: CGPA must be at least 7.5." },
    { id: "D3", text: "Asha's CGPA is 7.2." },
    { id: "D4", type: "unofficial_message", text: "WhatsApp: I heard Asha has 3 active backlogs." },
    { id: "D5", text: "Asha has zero active backlogs." },
    { id: "D6", text: "Canteen menu for Monday." },
  ],
};

let last = null; // { input, result, trace }

// ---------- navigation ----------
const titles = { dashboard: "Dashboard", analyze: "Analyze Case", results: "Results", records: "Documents", tests: "Test Center" };
function go(page) {
  $$("section.page").forEach((s) => s.classList.toggle("active", s.id === "page-" + page));
  $$("nav.side button").forEach((b) => b.classList.toggle("active", b.dataset.page === page));
  $("#crumb").textContent = titles[page] || page;
  $("#side").classList.remove("open");
  window.scrollTo(0, 0);
}
$$("nav.side button").forEach((b) => b.addEventListener("click", () => go(b.dataset.page)));
document.addEventListener("click", (e) => { const t = e.target.closest("[data-go]"); if (t) go(t.dataset.go); });
$("#menu").addEventListener("click", () => $("#side").classList.toggle("open"));

// ---------- API status ----------
fetch(API, { method: "GET" })
  .then((r) => { const ok = r.status === 405 || r.ok; $("#dot").className = "dot " + (ok ? "on" : "off"); $("#apiStatus").textContent = ok ? "API Online" : "API Error"; })
  .catch(() => { $("#dot").className = "dot off"; $("#apiStatus").textContent = "API Offline"; });

// ---------- input parsing ----------
function parseInput() {
  const raw = $("#docs").value.trim();
  const out = { caseId: $("#caseId").value.trim(), question: $("#question").value.trim(), documents: [] };
  if (!raw) return { error: "Add at least one document." , out };
  try {
    const j = JSON.parse(raw);
    if (Array.isArray(j)) out.documents = j;
    else if (j && Array.isArray(j.documents)) {
      out.documents = j.documents;
      if (!out.caseId && j.caseId) { out.caseId = String(j.caseId); $("#caseId").value = out.caseId; }
      if (!out.question && j.question) { out.question = String(j.question); $("#question").value = out.question; }
    } else return { error: "JSON must be an array of documents or an object with a 'documents' array.", out };
  } catch {
    out.documents = raw.split(/\n+/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = l.match(/^([A-Za-z0-9_-]+)\s*[:.)-]\s*(.+)$/);
      return m ? { id: m[1], text: m[2] } : null;
    });
    if (out.documents.some((d) => !d)) return { error: "Each line must look like  D1: record text", out };
  }
  return { out };
}

function validateInput() {
  const { out, error } = parseInput();
  const n = out.documents.length;
  $("#count").textContent = `${n} / 30 loaded`;
  let msg = error;
  if (!msg) {
    const ids = out.documents.map((d) => d && d.id);
    if (!n) msg = "Add at least one document.";
    else if (ids.some((i) => i === undefined || i === null || String(i).trim() === "")) msg = "Every document needs a unique ID.";
    else if (new Set(ids.map(String)).size !== ids.length) msg = "Duplicate document IDs found.";
    else if (n > 30) msg = "A case packet holds at most 30 records.";
    else if (!out.question) msg = "Enter the eligibility question.";
  }
  const el = $("#inputMsg");
  el.className = "msg " + (msg ? "err" : "ok");
  el.textContent = msg || "Input looks valid.";
  $("#analyzeBtn").disabled = !!msg;
  return msg ? null : out;
}
["docs", "caseId", "question"].forEach((id) => $("#" + id).addEventListener("input", validateInput));
$("#validateBtn").addEventListener("click", validateInput);

function loadDemo() {
  $("#caseId").value = DEMO.caseId;
  $("#question").value = DEMO.question;
  $("#docs").value = JSON.stringify(DEMO.documents, null, 2);
  validateInput();
}
$("#loadDemo").addEventListener("click", loadDemo);
$("#tryDemo").addEventListener("click", () => { go("analyze"); loadDemo(); analyze(); });

// ---------- calling the API ----------
async function call(input, trace) {
  const res = await fetch(API + (trace ? "?trace=1" : ""), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Request failed (" + res.status + ")");
  return body;
}

async function analyze() {
  const input = validateInput();
  if (!input) return;
  const steps = $$("#steps li");
  $("#steps").classList.remove("hidden");
  steps.forEach((li) => (li.className = ""));
  $("#analyzeBtn").disabled = true;
  let i = 0;
  const tick = setInterval(() => { steps.forEach((li, k) => (li.className = k < i ? "done" : k === i ? "now" : "")); i = Math.min(i + 1, steps.length - 1); }, 250);
  try {
    // exact contract response (shown verbatim) + trace for explanations
    const [result, traced] = await Promise.all([call(input, false), call(input, true)]);
    last = { input, result, trace: traced.trace };
    steps.forEach((li) => (li.className = "done"));
    renderResult();
    renderRecords();
    go("results");
  } catch (e) {
    const el = $("#inputMsg");
    el.className = "msg err";
    el.textContent = "Could not analyze: " + e.message + ". Check the JSON format and that each record has an id and text.";
  } finally {
    clearInterval(tick);
    $("#analyzeBtn").disabled = false;
  }
}
$("#analyzeBtn").addEventListener("click", analyze);

// ---------- results ----------
const LABEL = { eligible: "ELIGIBLE", ineligible: "INELIGIBLE", insufficient_info: "INSUFFICIENT INFO" };
const ICON = { eligible: "✓", ineligible: "✗", insufficient_info: "!" };

function describeOp(c) {
  const sym = { ">=": "≥", "<=": "≤", ">": ">", "<": "<", "=": "=", "!=": "≠", in: "in", not_in: "not in", is_true: "required", is_false: "must not" }[c.op] || c.op;
  const v = c.op === "is_true" || c.op === "is_false" ? "" : " " + (Array.isArray(c.value) ? c.value.join(" / ") : c.value);
  return `${c.field} ${sym}${v}`.trim();
}

function reasonText(result, trace) {
  const bad = trace.evaluations.find((e) => e.status === "violated");
  const unk = trace.evaluations.filter((e) => e.status === "unknown");
  const cond = (id) => (trace.requirements.find((r) => r.id === id)?.conditions || []).map(describeOp).join(" or ");
  if (result.decision === "ineligible" && bad) return `A proven disqualifier: requirement “${cond(bad.id)}” is not met.`;
  if (result.decision === "eligible") return `All ${trace.requirements.length} mandatory conditions are proven by current official records.`;
  if (unk.length) return unk.map((e) => `“${cond(e.id)}”: ${e.reason === "conflict" ? "equal-authority records conflict" : e.reason === "policy_conflict" ? "policies conflict" : "no valid proof found"}`).join("; ") + ".";
  if (trace.unparsedClauses?.length) return "Some policy text could not be interpreted reliably.";
  return "Required evidence is missing.";
}

function roleFor(id, trace) {
  for (const r of trace.requirements) {
    for (const c of r.conditions) {
      if (c.source === id) return { role: "Policy requirement", proves: r.conditions.map(describeOp).join(" or ") };
    }
  }
  for (const e of trace.evaluations) {
    if (e.evidence.includes(id)) {
      const req = trace.requirements.find((r) => r.id === e.id);
      const f = req ? req.conditions.map((c) => c.field).join(" / ") : "";
      return { role: "Proof: " + f, proves: "Establishes the " + f + " fact used for “" + (req ? req.conditions.map(describeOp).join(" or ") : "") + "”" };
    }
  }
  return { role: "Evidence", proves: "" };
}

function renderResult() {
  const { input, result, trace } = last;
  $("#resultEmpty").classList.add("hidden");
  $("#resultBody").classList.remove("hidden");
  const b = $("#banner");
  b.className = "banner " + result.decision;
  b.replaceChildren();
  const small = document.createElement("small"); small.textContent = "CASE " + (input.caseId || "—") + " — ANALYSIS RESULT";
  const h = document.createElement("h2"); h.textContent = `${ICON[result.decision]} ${LABEL[result.decision]}`;
  const p = document.createElement("div"); p.textContent = reasonText(result, trace);
  b.append(small, h, p);

  $("#evCount").textContent = result.evidence.length + (result.evidence.length === 1 ? " record" : " records");
  const byId = new Map(input.documents.map((d) => [String(d.id), d]));
  const cards = $("#evCards"); cards.replaceChildren();
  for (const id of result.evidence) {
    const d = byId.get(id) || {};
    const { role, proves } = roleFor(id, trace);
    const card = document.createElement("div"); card.className = "card";
    const tag = document.createElement("span"); tag.className = "idtag"; tag.textContent = id;
    const r = document.createElement("strong"); r.textContent = role;
    const f = document.createElement("div"); f.className = "fact"; f.textContent = d.text || d.content || "";
    const w = document.createElement("div"); w.className = "why"; w.textContent = proves;
    card.append(tag, r, f, w); cards.append(card);
  }
  const unused = input.documents.filter((d) => !result.evidence.includes(String(d.id)));
  const why = (id) => {
    const c = trace.classification.find((x) => x.id === id);
    if (!c) return "not needed";
    if (!c.official) return "unofficial message — cannot override official records";
    if (c.kind === "policy" && c.status === "draft") return "draft policy — superseded by the final policy";
    return trace.ignored.includes(id) ? "superseded or corrected" : "not needed to prove the decision";
  };
  const list = $("#notUsedList"); list.replaceChildren();
  unused.forEach((d) => { const row = document.createElement("div"); row.textContent = `${d.id} — ${why(String(d.id))}`; list.append(row); });
  $("#json").textContent = JSON.stringify(result, null, 2);
}
$("#copyJson").addEventListener("click", async () => {
  const btn = $("#copyJson");
  try { await navigator.clipboard.writeText($("#json").textContent); btn.textContent = "Copied!"; } catch { btn.textContent = "Select & copy manually"; }
  setTimeout(() => (btn.textContent = "Copy JSON"), 1500);
});

// ---------- records explorer ----------
function chipFor(c) {
  if (!c.official) return "UNOFFICIAL";
  if (c.kind === "policy") return c.status === "draft" ? "DRAFT" : "FINAL";
  if (c.kind === "correction") return "CORRECTION";
  return "FACT";
}
function renderRecords() {
  const body = $("#recBody"); body.replaceChildren();
  if (!last) return;
  const q = $("#search").value.toLowerCase();
  const f = $("#filter").value;
  const docs = new Map(last.input.documents.map((d) => [String(d.id), d]));
  for (const c of last.trace.classification) {
    const chip = chipFor(c);
    const category = c.kind === "policy" ? "POLICY" : c.kind === "correction" ? "CORRECTION" : c.kind === "unofficial" ? "UNOFFICIAL" : "FACT";
    const text = String(docs.get(c.id)?.text || "");
    if (f && f !== category) continue;
    if (q && !(c.id + " " + text).toLowerCase().includes(q)) continue;
    const tr = document.createElement("tr");
    const cells = [c.id, category, chip, last.result.evidence.includes(c.id) ? "Yes" : "No", text.length > 90 ? text.slice(0, 90) + "…" : text];
    cells.forEach((v, i) => {
      const td = document.createElement("td");
      if (i === 1 || i === 2) { const s = document.createElement("span"); s.className = "chip " + (i === 1 ? category : chip); s.textContent = v; td.append(s); }
      else td.textContent = v;
      tr.append(td);
    });
    body.append(tr);
  }
}
$("#search").addEventListener("input", renderRecords);
$("#filter").addEventListener("change", renderRecords);

// ---------- test center ----------
const swap = (docs, id, text) => docs.map((d) => (d.id === id ? { ...d, text } : d));
const B = DEMO.documents;
const Q = DEMO.question;
const TESTS = [
  { name: "All requirements satisfied", docs: B, expect: "eligible" },
  { name: "CGPA below minimum", docs: swap(B, "D3", "Asha's CGPA is 6.8."), expect: "ineligible" },
  { name: "Active backlog exists", docs: swap(B, "D5", "Asha has 2 active backlogs."), expect: "ineligible" },
  { name: "Required CGPA record missing", docs: B.filter((d) => d.id !== "D3"), expect: "insufficient_info" },
  { name: "Final policy vs outdated draft", docs: B, expect: "eligible" },
  { name: "Official correction changes fact", docs: [...B, { id: "D7", text: "Correction to D3: Asha's CGPA is 6.5." }], expect: "ineligible" },
  { name: "Correction chain (latest wins)", docs: [...B, { id: "D7", text: "Correction to D3: Asha's CGPA is 6.5." }, { id: "D8", text: "Correction to D7: Asha's CGPA is 7.4." }], expect: "eligible" },
  { name: "Misleading unofficial message", docs: [...B, { id: "D7", type: "unofficial_message", text: "Correction to D3: Asha's CGPA is actually 5.0." }], expect: "eligible" },
  { name: "Equal-authority conflict", docs: [...B, { id: "D7", text: "Asha's CGPA is 6.9." }], expect: "insufficient_info" },
  { name: "One changed fact reverses outcome", docs: swap(B, "D3", "Asha's CGPA is 6.99."), expect: "ineligible" },
  { name: "Unfamiliar fields (attendance/internships)", q: "Is Ravi eligible?", expect: "ineligible", docs: [
    { id: "P1", type: "policy", status: "final", text: "Eligibility: attendance of at least 75%; at least 2 internships." },
    { id: "F1", text: "Ravi's attendance is 80%." }, { id: "F2", text: "Ravi has completed 1 internship." }] },
  { name: "OR condition satisfied", q: "Is Mina eligible?", expect: "eligible", docs: [
    { id: "P1", text: "Final policy: Either CGPA at least 8.0 or at least 2 internships." },
    { id: "F1", text: "Mina's CGPA is 7.1." }, { id: "F2", text: "Mina has completed 2 internships." }] },
];
function evidenceValid(res, docs) {
  const known = new Set(docs.map((d) => d.id));
  return Array.isArray(res.evidence) && res.evidence.length >= 1 && res.evidence.length <= 5 && new Set(res.evidence).size === res.evidence.length && res.evidence.every((i) => known.has(i));
}
$("#runTests").addEventListener("click", async () => {
  const body = $("#testBody"); body.replaceChildren();
  let pass = 0, fail = 0;
  $("#runTests").disabled = true;
  for (const t of TESTS) {
    let actual = "error", valid = false;
    try { const r = await call({ caseId: "TEST", question: t.q || Q, documents: t.docs }, false); actual = r.decision; valid = evidenceValid(r, t.docs); } catch { /* shown as error */ }
    const ok = actual === t.expect && valid;
    ok ? pass++ : fail++;
    const tr = document.createElement("tr");
    [t.name, t.expect, actual, valid ? "valid" : "invalid", ok ? "PASS" : "FAIL"].forEach((v, i) => {
      const td = document.createElement("td"); td.textContent = v;
      if (i === 4) td.className = ok ? "pass" : "fail";
      tr.append(td);
    });
    body.append(tr);
  }
  $("#tTotal").textContent = TESTS.length; $("#tPass").textContent = pass; $("#tFail").textContent = fail;
  $("#runTests").disabled = false;
});

validateInput();
