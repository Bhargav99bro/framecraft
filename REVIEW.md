# Walkthrough and live verification

This is a rehearsal aid, not a submission claim.

**Start here.** Open the app. Explain why the first screen gives concrete prompt examples instead of model settings. Start the Product photo prompt. Point to the queued/working state, the resulting inline card, and the original link. In live mode, follow up with “Make the lighting warmer and keep the framing.”

**Trace the code.** `public/app.js` sends the prompt and command ID. `server.mjs` calls the adapter, and `agent.mjs` creates the fal response. The browser polls that response ID, renders the current snapshot, and stops at a terminal state or question. The server never sends its API key to the front end.

**Explain the choice.** Why one image first? It makes the smallest complete creative workflow easy to judge. Why poll? A short prototype can recover from a tab refresh without adding streaming infrastructure. Why not publish the running app? A local key should not finance anonymous user requests.

**Before submitting:** run a real prompt with an AGENT key and open the result. Verify a follow-up, record what actually worked, and review the write-up in your own words. Publish the source to a Git repository the reviewers can open; keep `.env` out. Verify the repo link while signed out. Submit the repo URL and one-page write-up to the address in the shortlist email. An optional live URL is not required.

**Verified so far:** Five automated tests pass. In Chromium at 390 px, the example flow reached the sample image after a reload, and the clarification flow reached the sample image after answering. These are sample-mode tests. A paid fal generation has not been verified.
