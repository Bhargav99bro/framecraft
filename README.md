# Framecraft

An image-first creative chat built with the fal Agent SDK for the GoStudio.ai Product Engineering Intern take-home.

## V1 · Review build
- Turn a text brief into an image through the fal Agent. Example prompts help users get started.
- Show real run status and available task updates in the chat. If the agent needs a clarification or approval, ask in the same thread.
- Preview the image inline, open the original, and refine it in a follow-up. The chat survives a page refresh in the same tab while the local server remains up.
- Provide a clearly labeled sample mode so reviewers can try the interface without spending credits.

## V2 · In priority order
1. Reference-image upload and URL attachments: let creators edit their own work, starting with one image at a time.
2. Reopenable history and a durable asset library: return to earlier variations after closing a tab or restarting the server.
3. Short video generation with pre-run cost confirmation: extend a finished image into motion without surprise charges.
4. Model selection and saved recipes: give repeat users more control after the core flow proves useful.

## Run locally

Requires Node.js **22.22+** and npm. No database is required.

```sh
npm ci
npm test
```

Copy `.env.example` to `.env` (`cp .env.example .env` on macOS/Linux or `Copy-Item .env.example .env` in PowerShell). Then run `npm start` and open **http://127.0.0.1:4173**.

| Variable | Purpose |
| --- | --- |
| `DEMO_MODE` | `1` displays bundled sample artwork without calling fal; `0` enables live mode. |
| `FAL_KEY` | Required in live mode. Use the **AGENT** preset from the [fal dashboard](https://fal.ai/dashboard/keys), with billing/credits enabled. Keep this key in your local `.env`. |
| `PORT` | Optional override, defaults to `4173`. |

### Live review
1. Set `DEMO_MODE=0`, add your key to `.env`, and restart the app.
2. Pick **Product photo**, then **Generate**. A live run can consume credits. If an approval appears, read it before deciding.
3. Wait for the result, confirm the image opens, then try “Make the lighting warmer and keep the framing.” It should continue the same fal conversation.

The **Sample demo** uses a local SVG, not an AI result. Try **Surprise me** in sample mode to exercise the clarification UI without spending credits.

## How it works
- `public/app.js` submits a brief and polls the response ID every 1.5 seconds while the run is active. It updates the existing turn instead of appending duplicate messages. A prior completed response ID gives fal context for the next turn.
- `server.mjs` serves the app on loopback, validates inputs, keeps the key out of the browser, and restricts reads to response IDs created in this server process. Creation and answer retries reuse their command IDs.
- `agent.mjs` uses the documented alpha SDK (`@fal-ai/client@1.11.0-alpha.4`) through `createFalClient().agent`. It explicitly translates the SDK’s snapshot getters into JSON for the browser. Questions and approvals resume the same response ID.
- Polling was chosen over streaming to simplify reconnects. It adds some latency and traffic; streaming would be a better fit at higher scale.

## Limits
This is a single-user, loopback-only build. Don’t expose it publicly with a funded key. The server stores authorized run IDs in memory; a restart can invalidate an open chat. URLs can expire. The UI distinguishes an unconfirmed update from an actual failure. Prompt instructions favor one low-cost image but are **not** a spending control; configure a provider cap if available.

See [the one-page product write-up](WRITEUP.md). SDK references: [overview](https://fal.ai/docs/documentation/agent/sdk) and [pricing](https://fal.ai/docs/documentation/agent/access-and-pricing).
