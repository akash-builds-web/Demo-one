# PROOFIX AI — Context War (Klymb AI Hackathon, Problem 1)

An evidence-based student placement eligibility agent. Given a case ID, a question and up to 30 short records, it returns a decision (`eligible`, `ineligible`, `insufficient_info`) plus the smallest set (1–5) of authoritative record IDs that proves it.

## API
`POST /api/context-war` — see `public/docs.html` (served at `/docs`).

```json
// request
{ "caseId": "C001", "question": "Is Asha eligible?", "documents": [ { "id": "D1", "text": "Final policy: CGPA must be at least 7.0 and active backlogs must be zero." }, { "id": "D3", "text": "Asha's CGPA is 7.2." }, { "id": "D5", "text": "Asha has zero active backlogs." } ] }
// response
{ "decision": "eligible", "evidence": ["D1", "D3", "D5"] }
```
Optional record metadata: `type`, `status`, `source`, `official`, `supersedes`, `replaced_by`, `date`.

## How the engine works (`src/engine/`)
| Module | Role |
|---|---|
| `classify.js` | policy / draft / final / fact / official correction / unofficial message, plus replacement links |
| `authority.js` | final beats draft, corrections and chains, unofficial never overrides, student/drive scoping |
| `policy.js` | turns policy text into generic conditions (field, operator, value) — numeric, allowed values, required/forbidden states, OR groups |
| `evaluate.js` | matches facts to conditions; satisfied / violated / unknown; conflicts |
| `evidence.js` | decision rules and minimal evidence selection |
| `validate.js` | output contract: allowed decision, 1–5 distinct known IDs |
| `index.js` | pipeline |

Nothing is hardcoded to CGPA or backlogs. If a policy cannot be interpreted reliably the engine returns `insufficient_info` rather than guessing.

## Run locally
```bash
npm test                 # automated tests (Node 18+)
npx vercel dev           # serves public/ and /api/context-war locally
```

## Deploy (Vercel)
1. Push this repo to GitHub.
2. Import it in Vercel (no build command needed). `api/context-war.js` becomes `POST /api/context-war`; `public/` is served statically.
3. Verify: `curl -X POST https://<your-domain>/api/context-war -H "Content-Type: application/json" -d @examples/eligible.json`
4. Note the deployed commit SHA for the submission.

## Known limits
Policy parsing is pattern-based English. Unusual phrasing may fall back to `insufficient_info`. Add patterns in `src/engine/policy.js` and tests in `tests/engine.test.js`.
