# PROMPTS.md — AI / pre-built component disclosure

## AI assistance
- The project structure, decision-engine modules (`src/engine/*`), Vercel API handler, tests and the dashboard (`public/*`) were written with the help of Claude (Anthropic), working from the hackathon's "Context War" project breakdown and technical-corrections PDF.
- The author reviewed the generated code, ran `npm test`, and is responsible for the submission.

## Prompts used (summary)
1. "Build the Context War project step by step from this breakdown PDF, one file at a time."
2. "Keep working" — generic, policy-driven engine (classify, authority, policy, evaluate, evidence, validate) plus the Vercel API and tests.
3. "Do the frontend and docs as well."

## Runtime AI usage
- None. The decision engine is fully deterministic and rule-based; no LLM is called at request time.

## Pre-built components
- No third-party runtime dependencies. Node.js built-ins only (`node:test` for tests).
- UI uses plain HTML/CSS/JS with system fonts; no frameworks or CDNs.
