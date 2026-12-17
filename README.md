# Framecraft

An image-first creative chat for the GoStudio.ai Product Engineering internship. Start with a short description, respond to the agent in the thread, then refine the resulting image. The review build runs locally and needs no database.

## V1 — Image-first chat

- Start with an editable example or your own description. The fal Agent prepares a plan for the approved FLUX Schnell model.
- Follow the run in the thread, preview its image and open the original.
- Answer clarifications and approvals inline. Refine a completed image with a follow-up.
- Recover after a tab refresh while the server runs. Rehearse for free with labeled sample artwork.

**Live flow verified locally.** The studio generated an image via the fal Agent SDK and successfully edited it in the same chat during the browser check. The sample remains a fixed illustration. All 27 automated tests passed.

## V2 — Next priorities

1. Reference uploads and URLs let creators start from their own photo.
2. Durable conversations and assets let creators compare earlier versions across sessions.
3. Short video with cost confirmation lets creators animate an approved image with control over spend.
4. Model selection and saved recipes help frequent users repeat a successful look.

[One-page product write-up](Framecraft-Product-Writeup.pdf)

## Run in PowerShell

Use Node.js 22.22+ and npm. The tested environment used Node 24.12.0 and Google Chrome on Windows.

```powershell
# Run from the repository root
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm start
```

Open [the studio](http://127.0.0.1:4173/). Stop with Ctrl+C. The included configuration starts in **Sample demo**. Every sample brief returns the same bundled SVG. Choose Travel poster to see its matching brief, or Surprise me to exercise clarification. A follow-up in sample mode exercises the conversation path without changing the artwork.

| Variable | Configuration |
| --- | --- |
| DEMO_MODE | 1 for the offline demo, 0 for live fal. No implicit fallback to samples if live setup fails. |
| FAL_KEY | Required for live requests. Use a private [AGENT key](https://fal.ai/dashboard/keys) with available credit. Keep it in the local ignored .env or server environment. |
| PORT | Optional local TCP port, default 4173. |

For live use set DEMO_MODE to 0 and provide FAL_KEY, then restart. Shell variables take precedence over the file. Confirm the Live badge before testing. Start with one simple product photo and open its original. Ask for one lighting change. Review any approval before accepting. **Live requests may incur charges.** The prompt requests one inexpensive image. It cannot impose a hard budget. See [fal access and pricing](https://fal.ai/docs/documentation/agent/access-and-pricing).

### Live configuration and troubleshooting

The official [Agent quickstart](https://fal.ai/docs/documentation/agent/sdk/quickstart) requires the AGENT preset. A custom grant creation permission has different semantics. The fal CLI supports the preset but prints the new secret when creating a key. Keep that output out of logs.

Both start and preview load the project’s private `.env`. Keep `DEMO_MODE=1` during rehearsals, even when the file contains a valid key. Verify the Sample demo badge before clicking Generate. Keep the key out of commands, recordings and commits.

If fal reports a locked account, inspect its status before rotating credentials. A balance below the [lock threshold](https://fal.ai/docs/documentation/model-apis/faq) can block even read-only Agent calls. A successful key creation alone does not verify generation.

## Architecture

- Native HTML, CSS and JavaScript keep the client dependency-free. The composer sends a UUID per command. Session storage holds the tab's turns and unresolved commands. Polling every 1.5 seconds makes a reload easy to recover at the cost of extra reads.
- Node HTTP serves an explicit list of files, checks Host and Origin, limits JSON bodies, validates pending answers and tracks one active run per local server. Ten new creation attempts per rolling minute are allowed. A retry of a known creation retrieves its original result. No provider credential is returned to the client.
- agent.mjs uses the [documented fal SDK](https://fal.ai/docs/documentation/agent/sdk) pinned to 1.11.0-alpha.4. It translates getters, operations, pending inputs and HTTPS media into browser JSON. The Agent prepares a single image step. The server pins FLUX Schnell and checks the plan and execution approvals. For an edit, the server reuses the previous fal-hosted image and queues one Nano Banana 2.1 edit after approval. The sample provider implements the same interface without a provider call.
- [Questions and approvals](https://fal.ai/docs/documentation/agent/sdk/inputs) use the existing response ID. A saved answer that failed to resume can be retried with the same body and idempotency key. SDK calls have a 20-second timeout and the browser limits each fetch to 30 seconds. A lost connection can leave work running. Recheck its status before sending a fresh brief.

| Local route | Purpose |
| --- | --- |
| GET /api/config | Mode and any unfinished local run for recovery |
| POST /api/runs | prompt (1–1500 characters), cmd (UUID), optional previous response ID |
| GET /api/runs/:id | Latest snapshot of a run started here |
| POST /api/runs/:id/answer | cmd, input_request_id and the answer with selected IDs, text or approval decision |

## Build and verify

```powershell
npm run lint
npm test
npm run build
npm run test:browser
npm run preview
```

The build runs TypeScript checkJs on application JavaScript and copies the runtime modules and four public assets to dist. Use npm run typecheck for the standalone check. Preview serves dist using the project dependencies and .env. Stop any server occupying the port first. The browser suite uses Playwright Core with installed Chrome, or set BROWSER_CHANNEL to msedge. It starts its own ephemeral sample server. No tests need a key.

The regression suite covers the sample flow, malformed requests, approval safety, and reviewer access. No test needs a fal key.

## Limits and roadmap

The default local build is a single-user loopback application. All tabs share the server's active run. Session storage may retain prompts and signed URLs. Process memory holds run records until restart. A restart invalidates IDs, and remote media can expire. Use New chat after losing a previous run. The password-gated reviewer mode isolates each browser session. A general public launch would still need individual accounts, durable storage, and firm account spending limits.

## GoStudio review build

V1 is image-only. New briefs use the fal Agent SDK to plan and generate one FLUX Schnell image. A follow-up reuses the previous fal image URL and queues one Nano Banana 2.1 edit after explicit approval. New image plans must expose one matching, pinned step before they can run. The application check is a second layer, not a replacement for provider-side model restrictions on the key. If the SDK cannot show the exact model before approval, do not run the job.

The default server only listens on the local machine. An HTTPS reviewer deployment must sit behind a trusted TLS-terminating host that preserves the public Host header; do not expose its raw HTTP port. Set PUBLIC_ORIGIN to the exact HTTPS origin without a trailing slash. Set REVIEWER_USER and a unique REVIEWER_PASSWORD (16 characters minimum) on the host, never in Git or browser code. Submit the reviewer username and password separately from the public repository. Each reviewer gets a separate browser session; use demo prompts only, not private assets.

Keep DEMO_MODE=1 and do not upload a shared fal key. The HTTPS app starts in sample mode. Open **Settings: use your fal API key**, follow the link to fal, paste an Agent-enabled key, and choose **Connect key**. The key lives in an isolated server-memory session for up to one hour, never in browser storage. Disconnect removes it and starts a fresh sample session. The app limits each live session to six requests, not an account spending limit. Approved runs use the credits of the connected key.
