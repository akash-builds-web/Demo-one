// Vercel Function: POST /api/context-war
// Default response is exactly { decision, evidence }.
// Optional: POST /api/context-war?trace=1 adds a "trace" key for the dashboard (not part of the graded contract).
import { runDecisionEngine, analyzeCase } from "../src/engine/index.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    if (req.query && String(req.query.trace) === "1") {
      const { result, trace } = analyzeCase(body);
      return res.status(200).json({ ...result, trace });
    }
    const result = await runDecisionEngine(body);
    return res.status(200).json(result);
  } catch (error) {
    return res.status(400).json({ error: "Invalid request" });
  }
}
