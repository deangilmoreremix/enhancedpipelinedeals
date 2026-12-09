# Testing the AI features

All AI runs server-side on the OpenAI **Responses API** (`netlify/functions/_openai.ts`). Browser code never holds a key.

| Command | Needs key? | What it checks |
|---|---|---|
| `npm test` | no | unit tests (mocked OpenAI): request shapes, streaming events, every feature -> task mapping, toolkit UI |
| `npm run test:ai -- --offline` | no | every gateway task, tool round trip and streaming against a strict local Responses API stand-in (`scripts/mock-openai.mjs`) |
| `npm run test:ai:e2e` | no | starts the local AI server + the app, runs the offline smoke and drives the real UI in Chromium (deal AI Toolkit, contact toolkit, embedded agent chat, streaming over CORS, Settings > AI, Views AI insights + export, deal Management AI refresh, Apps page video/heatmap/playbooks, deal AI email composer helpers, calendar AI prep and email thread summary; the last two run against a Playwright-mocked Supabase) |
| `OPENAI_API_KEY=... npm run test:ai` | **yes** | the same task/tool/streaming checks against live OpenAI: real model ids, schema validity, web-search citations |
| `OPENAI_API_KEY=... npm run test:ai:e2e` | **yes** | the browser checks against live OpenAI (`dev-ai-server` uses the real API when a key is set) |

Run the app against the local AI server: `npm run dev:ai` in one terminal, then
`VITE_AI_GATEWAY_URL=http://127.0.0.1:8888/.netlify/functions/ai-gateway VITE_AI_STREAM_URL=http://127.0.0.1:8888/api/ai/stream npm run dev`.

What the offline runs **cannot** tell you: whether the configured model ids exist (`OPENAI_MODEL_FAST/DEFAULT/DEEP`), answer quality,
real web-search results, and the Supabase-backed paths (record loading by id, `workspace_chat`, embeddings). Those need a key and Supabase.
