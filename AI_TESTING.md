# Testing the AI features

All AI runs server-side on the OpenAI **Responses API** (`netlify/functions/_openai.ts`). Browser code never holds a key.

| Command | Needs key? | What it checks |
|---|---|---|
| `npm test` | no | unit tests (mocked OpenAI): request shapes, streaming events, every feature -> task mapping, toolkit UI |
| `npm run test:ai -- --offline` | no | every gateway task, tool round trip and streaming against a strict local Responses API stand-in (`scripts/mock-openai.mjs`) |
| `npm run test:ai:e2e` | no | starts the local AI server + the app, runs the offline smoke and drives the real UI in Chromium (deal AI Toolkit, contact toolkit, embedded agent chat, streaming over CORS, Settings > AI, Views AI insights + export, deal Management AI refresh, Apps page video/heatmap/playbooks, deal AI email composer helpers, the per-feature endpoints over HTTP, deal AI assist / Insights tab / Assistant chat / pipeline-card Analyze, AI goals / auto-enrich / SDR buttons / email draft / card toolbar, calendar AI prep and email thread summary; the last two run against a Playwright-mocked Supabase) |
| `OPENAI_API_KEY=... npm run test:ai` | **yes** | the same task/tool/streaming checks against live OpenAI: real model ids, schema validity, web-search citations |
| `OPENAI_API_KEY=... npm run test:ai:e2e` | **yes** | the browser checks against live OpenAI (`dev-ai-server` uses the real API when a key is set) |

Run the app against the local AI server: `npm run dev:ai` in one terminal, then
`VITE_AI_GATEWAY_URL=http://127.0.0.1:8888/.netlify/functions/ai-gateway VITE_AI_STREAM_URL=http://127.0.0.1:8888/api/ai/stream npm run dev`.

What the offline runs **cannot** tell you: whether the configured model ids exist (`OPENAI_MODEL_FAST/DEFAULT/DEEP`), answer quality,
real web-search results, and the Supabase-backed paths (record loading by id, `workspace_chat`, embeddings). Those need a key and Supabase.

## Per-feature endpoints

Every AI feature has its own REST endpoint (Netlify function `ai-tasks`), in addition to the generic `ai-gateway` (`task` in the body) and `/api/ai/stream`:

| Route | What it does |
|---|---|
| `GET /api/ai/tasks` | catalog: `tasks` (task, path, stream path, aliases, tier, structured/streamable, web search, description) and `endpoints` (the gateway, stream, embeddings, images, voice, email composer, SDR, autopilot, skills and workflow-run endpoints with methods, request/response shape, streaming and database needs) |
| `POST /api/ai/tasks/{task}` | run one feature (task name or legacy alias; the path decides the task); same body and response as the gateway |
| `POST /api/ai/tasks/{task}/stream` | server-sent events for free-text tasks (`delta` frames, then `{done}` and `[DONE]`); structured tasks return 400 |

All routes need the signed-in user's bearer token. Settings > AI lists them. They are covered by `e2e/handlers/scenarios/12-ai-task-endpoints.mjs` and `scripts/ai-endpoints-smoke.mjs`.
