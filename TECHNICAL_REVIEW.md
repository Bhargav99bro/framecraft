# Framecraft technical review

## Walk through one turn

A creator picks Travel poster. The example only fills the editable textarea. Generate stores a new command UUID and the brief in sessionStorage before the network call. The server validates the request, checks whether it has seen that command and asks the selected provider to create one response. In live mode the SDK handles model choice. The returned response ID identifies the work even after the HTTP request ends.

The browser updates the same turn every 1.5 seconds. An operation can describe progress before an image exists. A pending clarification or approval pauses polling and creates an inline form. Answering continues that response. A subsequent creative instruction instead creates a new response referencing the completed response and its first image artifact. A successful text-only completion gets a visible missing-image message.

## Source map

| File | Responsibility and reason |
| --- | --- |
| public/index.html | Semantic shell, sample brief buttons, conversation region, mode indicator and composer. Keeps the initial page usable without a framework download. |
| public/style.css | Dark palette, responsive type, example grid, artwork framing, sticky conversation composer, keyboard focus and reduced motion. |
| public/sample.svg | Local illustration used for the landing page and every sample result. It never represents generated evidence. |
| public/app.js | Binds inputs, builds DOM nodes with textContent, persists turns, schedules reads and renders previews, questions, decisions and retry controls. The busy flag prevents rapid local actions. The server also protects against other tabs. |
| server.mjs | Node HTTP entry point and injectable app factory. Owns validation, local policy, command records, snapshot ordering, sanitized errors and provider access. The CLI binds only 127.0.0.1. Tests inject controlled providers. |
| agent.mjs | createProvider selects a local simulation or live fal client. snapshot projects SDK getters into plain JSON. terminal lists all four end states. |
| scripts/build.mjs | Copies only the two runtime modules and four browser assets into dist after type checking. Dependencies stay in the project. There is no compilation or minification step. |
| scripts/browser.mjs | Starts an ephemeral sample server from dist, drives Chrome through Playwright Core and simulates approval errors with request interception. Closes the browser and server in cleanup. |
| test/app.test.mjs | Exercises loopback HTTP, input checks, limits, context, retries and ordering. Deferred promises hold a request open to reproduce races without depending on arbitrary sleep durations. |
| test/sdk.test.mjs | Replaces fetch in an isolated Node test and invokes the installed SDK. Inspects the serialized commands, headers, response getters and artifact reference. Cannot verify remote access or generated content. |
| package.json and package-lock.json | Runtime requirement, npm scripts, pinned SDK, development tooling and reproducible dependency graph. npm ci uses the lock. |
| .env.example and .gitignore | Publish only offline defaults and a blank key. Local environment, dependencies, logs and dist stay outside source control. |
| README.md, REVIEW.md, DEMO_SCRIPT.md, SUBMISSION_CHECKLIST.md | Installation, rehearsal and evidence for each assignment criterion. WRITEUP.md and Framecraft-Product-Writeup.pdf explain product scope. |

## HTTP contract

All API responses use JSON and no-store. Only application/json objects up to 131072 bytes are accepted for POST. API requests with a foreign Origin or cross-site fetch metadata are rejected. The host allowlist accepts localhost and 127.0.0.1. Static routes are explicit and cannot resolve arbitrary paths.

| Route | Input and behavior |
| --- | --- |
| GET /, /app.js, /style.css, /sample.svg | Serve the HTML, module, stylesheet and artwork. Content types are fixed. No filesystem browsing. |
| GET /api/config | Returns demo and resume. An unfinished response can supply cmd, prompt, run and an unresolved answerRetry. No account key is sent. |
| POST /api/runs | A prompt of 1–1500 characters, UUID cmd and optional previous response ID. Returns 201 for creation or 200 for a known retry. Unknown parents fail with 404. Conflicting commands, unfinished parents and competing creates fail with 409. |
| GET /api/runs/:id | Retrieves the current snapshot for a response created by this process. A concurrent answer takes precedence over a stale read. |
| POST /api/runs/:id/answer | Requires cmd, input_request_id and answer. Approval decisions must be permitted by the active request. Clarifications must cover each question exactly once with allowed choices or permitted nonempty text. Returns the same response ID. |

The snapshot exposes id, status, phase, text, media, operations, pending, stalled and failed. Media entries contain a URL, MIME type, artifact ID and optional expiry. Links require HTTPS without embedded credentials, with a local exception for the sample. Remote URLs can expire. A failed preview does not trigger a new generation.

## SDK boundary

1. createFalClient({credentials: key}).agent constructs the server-side client. The alpha SDK version is pinned to the guide used during development.
2. agent.responses.create sends the creative instruction, fal.on_ambiguity set to ask, and an idempotencyKey. A refinement supplies previous_response_id and user content containing input_text and fal.input_artifact with artifact_id. No re-upload is required.
3. agent.responses.retrieve reads a response by ID. The adapter reads output_text, artifacts, pending_inputs and fal.operation entries from output. Polling stops at completed, failed, incomplete, cancelled, a question or fal.pending_submission.
4. agent.responses.answer submits the input request ID and either an approval decision or an answers array with question_id, selected_option_ids and optional text. A saved but stalled submission needs the original body and key. A normal poll cannot resubmit it.

See the official [SDK quickstart](https://fal.ai/docs/documentation/agent/sdk/quickstart), [questions and approvals](https://fal.ai/docs/documentation/agent/sdk/inputs) and [media reference](https://fal.ai/docs/documentation/agent/sdk/media).

## Failure handling and engineering decisions

- **One active response.** The creating guard is set before awaiting fal. Only completed parents can start refinements. The local limit permits ten new attempts in a rolling minute. The single-user design prevents parallel creative sessions. It does not impose a monetary ceiling.
- **Identity and retries.** A command UUID identifies one payload, a response ID identifies a turn and an input request ID identifies one question set. The server reserves an answer before calling fal. Matching concurrent submissions await the same promise. A confirmed replay reads the latest cached snapshot. A different decision or a reused command with changed content conflicts. Ambiguous failures retain the exact body and ID for explicit retry. A process restart loses this protection locally.
- **Refresh.** sessionStorage retains the tab thread. The server can recover the current unfinished turn in a fresh tab. A stale poll checks its starting snapshot against the current one before writing. Recovery after an interrupted answer never silently grants approval. A completed session has no durable server library.
- **Failures.** Invalid input, missing IDs, conflicts, oversized bodies and wrong content types receive 400, 404, 409, 413 and 415 respectively. Provider authentication, billing, permission, validation and rate limits map to 401, 402, 403, 422 and 429. An account-lock 403 prompts a status and balance check, while a permissions 403 prompts an AGENT preset check. Neither returns raw error details. A detected timeout produces 504. Unexpected upstream failures return a generic 502. The browser deadline is 30 seconds per fetch and SDK calls use 20 seconds. Timeout does not cancel remote work.
- **Security and scale.** The CSP restricts scripts and frames. Provider text is rendered as text. Host and origin checks help protect loopback but do not authenticate local users. All local tabs share active state. In-memory records grow for the process lifetime. A public service would require authenticated per-user state, bounded retention, shared transaction storage and enforceable spend controls.
- **Time budget.** Prioritize prompt-to-image first, then recovery and follow-ups, then verification. Polling trades extra reads and latency for simple reconnection. Image-only scope avoids video costs and the storage and consent work needed for uploads. No hosted demo is required.

## Explain during review

Demonstrate the same UUID across a retry and a new UUID for a refinement. Explain why a result can be completed without any media and how the UI handles that. Distinguish the fixed sample, intercepted SDK transport and a funded model run. Only the last one can demonstrate real image quality and continuity.
