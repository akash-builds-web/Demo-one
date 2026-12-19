import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runDecisionEngine } from "../src/engine/index.js";
import { validateResult } from "../src/engine/validate.js";
import handler from "../api/context-war.js";

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const run = (documents, question = "Is Asha eligible for Nexa?") => runDecisionEngine({ caseId: "T", question, documents });

const base = load("../examples/eligible.json").documents;
const swap = (docs, id, text) => docs.map((d) => (d.id === id ? { ...d, text } : d));

for (const name of ["eligible", "ineligible", "insufficient", "conflict"]) {
  test(`example: ${name}`, async () => {
    assert.deepEqual(await run(load(`../examples/${name}.json`).documents), load(`./fixtures/${name}.expected.json`));
  });
}

test("final policy beats outdated draft (draft would reject 7.2)", async () => {
  const r = await run(base);
  assert.equal(r.decision, "eligible");
  assert.ok(!r.evidence.includes("D2"));
});

test("CGPA below minimum -> ineligible with minimal evidence", async () => {
  assert.deepEqual(await run(swap(base, "D3", "Asha's CGPA is 6.8.")), { decision: "ineligible", evidence: ["D1", "D3"] });
});

test("active backlog -> ineligible", async () => {
  assert.deepEqual(await run(swap(base, "D5", "Asha has 2 active backlogs.")), { decision: "ineligible", evidence: ["D1", "D5"] });
});

test("proven disqualifier wins even when another fact is missing", async () => {
  const docs = base.filter((d) => d.id !== "D5");
  const r = await run(swap(docs, "D3", "Asha's CGPA is 6.0."));
  assert.equal(r.decision, "ineligible");
});

test("official correction replaces earlier fact", async () => {
  const r = await run([...base, { id: "D7", text: "Correction to D3: Asha's CGPA is 6.5." }]);
  assert.deepEqual(r, { decision: "ineligible", evidence: ["D1", "D7"] });
});

test("correction chain applies the latest correction", async () => {
  const r = await run([
    ...base,
    { id: "D7", text: "Correction to D3: Asha's CGPA is 6.5." },
    { id: "D8", text: "Correction to D7: Asha's CGPA is 7.4." },
  ]);
  assert.deepEqual(r, { decision: "eligible", evidence: ["D1", "D5", "D8"] });
});

test("unofficial message cannot override official records", async () => {
  const r = await run([...base, { id: "D7", type: "unofficial_message", text: "Correction to D3: Asha's CGPA is actually 5.0." }]);
  assert.equal(r.decision, "eligible");
  assert.ok(!r.evidence.includes("D7"));
});

test("equal-authority conflict -> insufficient_info", async () => {
  const r = await run([...base, { id: "D7", text: "Asha's CGPA is 6.9." }]);
  assert.equal(r.decision, "insufficient_info");
});

test("one changed fact reverses the outcome", async () => {
  assert.equal((await run(base)).decision, "eligible");
  assert.equal((await run(swap(base, "D3", "Asha's CGPA is 6.99."))).decision, "ineligible");
});

test("only a draft policy -> insufficient_info", async () => {
  assert.equal((await run(base.filter((d) => d.id !== "D1"))).decision, "insufficient_info");
});

test("generic engine: unfamiliar fields, thresholds and allowed values", async () => {
  const policy = { id: "P1", type: "policy", status: "final", text: "Eligibility: attendance of at least 75%; at least 2 internships; branch must be one of CSE, IT or ECE." };
  const facts = [
    { id: "F1", text: "Ravi's attendance is 80%." },
    { id: "F2", text: "Ravi has completed 3 internships." },
    { id: "F3", text: "Ravi belongs to the IT branch." },
  ];
  const q = "Is Ravi eligible?";
  assert.deepEqual(await run([policy, ...facts], q), { decision: "eligible", evidence: ["P1", "F1", "F2", "F3"] });
  assert.deepEqual(await run([policy, ...swap(facts, "F2", "Ravi has completed 1 internship.")], q), { decision: "ineligible", evidence: ["P1", "F2"] });
  assert.equal((await run([policy, ...facts.filter((f) => f.id !== "F1")], q)).decision, "insufficient_info");
  assert.equal((await run([policy, ...swap(facts, "F3", "Ravi belongs to the ME branch.")], q)).decision, "ineligible");
});

test("generic engine: OR conditions", async () => {
  const docs = [
    { id: "P1", text: "Final policy: Either CGPA at least 8.0 or at least 2 internships." },
    { id: "F1", text: "Mina's CGPA is 7.1." },
    { id: "F2", text: "Mina has completed 2 internships." },
  ];
  assert.deepEqual(await run(docs, "Is Mina eligible?"), { decision: "eligible", evidence: ["P1", "F2"] });
  assert.equal((await run(swap(docs, "F2", "Mina has completed 1 internship."), "Is Mina eligible?")).decision, "ineligible");
});

test("validator rejects duplicate, unknown, empty and >5 IDs", () => {
  const known = ["D1", "D2", "D3", "D4", "D5", "D6"];
  assert.ok(validateResult({ decision: "eligible", evidence: ["D1", "D1"] }, known).length);
  assert.ok(validateResult({ decision: "eligible", evidence: ["X9"] }, known).length);
  assert.ok(validateResult({ decision: "eligible", evidence: [] }, known).length);
  assert.ok(validateResult({ decision: "eligible", evidence: known }, known).length);
  assert.ok(validateResult({ decision: "maybe", evidence: ["D1"] }, known).length);
  assert.equal(validateResult({ decision: "eligible", evidence: ["D1", "D3", "D5"] }, known).length, 0);
});

function mockRes() {
  return { code: 0, body: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
}

test("API handler: 405 on GET, 400 on bad body, 200 on valid POST", async () => {
  let res = mockRes();
  await handler({ method: "GET" }, res);
  assert.equal(res.code, 405);
  res = mockRes();
  await handler({ method: "POST", body: { documents: [] } }, res);
  assert.equal(res.code, 400);
  res = mockRes();
  await handler({ method: "POST", body: load("../examples/eligible.json") }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.body, { decision: "eligible", evidence: ["D1", "D3", "D5"] });
});

test("API handler: ?trace=1 adds a trace without changing decision/evidence", async () => {
  const res = mockRes();
  await handler({ method: "POST", query: { trace: "1" }, body: load("../examples/eligible.json") }, res);
  assert.equal(res.code, 200);
  assert.deepEqual({ decision: res.body.decision, evidence: res.body.evidence }, { decision: "eligible", evidence: ["D1", "D3", "D5"] });
  assert.ok(res.body.trace);
});
