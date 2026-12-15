# Framecraft submission checklist

Reviewed on 15 December 2026 against the [GoStudio.ai Product Engineering assignment](https://app.notion.com/p/Product-Engineering-Intern-Assignment-GoStudio-ai-42cdad62b1bd81bd81f6c02cbe90cfba?source=copy_link). The assignment leaves feature selection open within a one-to-two-day scope. Image generation satisfies the media choice once an actual result is verified. A fixed sample does not establish that result.

## Required submission checks

| Requirement | Status | Evidence or release action |
| --- | --- | --- |
| JavaScript or TypeScript and fal Agent SDK alpha | Implemented | Node.js and native browser JavaScript. The [SDK quickstart](https://fal.ai/docs/documentation/agent/sdk/quickstart) matches the pinned @fal-ai/client 1.11.0-alpha.4. |
| A prompt produces an image or video through the agent | **Live acceptance pending** | The app submits briefs, polls, collects input and renders media. Verify one funded image, open its original and request a single refinement. Check both results before claiming success. |
| Git repository link accessible without an access request | [Public repository](https://github.com/Bhargav99bro/framecraft) | Include the main repository URL and the one-page PDF in the submission. |
| README setup, environment and run instructions | Included | Node and npm requirements, npm ci, DEMO_MODE, FAL_KEY, PORT, start, build, preview and test commands. |
| V1 and prioritized V2 with user benefit | Included | Both appear at the start of README.md and in the write-up. |
| One-page product write-up | Verified | Framecraft-Product-Writeup.pdf renders as one page. It covers the creator's problem, choices, reasons, deferred features and lessons from handling incomplete results. |
| Optional 3–5 minute demo video and hosted link | Optional | [Four-minute sample walkthrough](DEMO_SCRIPT.md) prepared. No recording or hosted link. No hosted credentials or public server. |
| Explain all code including AI-assisted work | Preparation provided | TECHNICAL_REVIEW.md maps files, SDK methods, API contracts, retries and trade-offs. Candidate should be ready to explain the design in person. |
| Send within five days to careers@email.gostudio.ai | **Not sent** | Email received 14 December 2026 at 13:48 IST. Target delivery before 19 December 2026 at 13:48 IST. Send the repository link and write-up only with approval. |

## Evaluation evidence

- **User perspective.** Editable starter briefs, inline progress, clarification forms, sample disclosure and original links support the first session.
- **Prioritisation.** V1 focuses on one creative loop. Uploads and URLs, permanent history and assets, cost-confirmed video, then model controls and recipes are deferred. Audio, 3D, login and OpenUI were optional ideas.
- **Execution.** 17 Node tests passed, including separate handling for locked accounts and preset denials. Six regression tests cover concurrent and repeated answers, command conflicts, stalled recovery, stale polling and simultaneous creation. Biome, TypeScript checkJs and the production build passed. Chrome exercised 320, 390, 768 and 1440 pixel widths, queued refresh, follow-up, question recovery, same-command retry after a simulated 429 and a missing-media reply. These are local tests with sample or intercepted responses.
- **Trade-offs.** Prioritize an image result first, interaction and recovery second, then verification. Polling costs extra reads. Single-user loopback and memory-only state simplify setup but exclude shared deployment and durable history. The creation limit cannot guarantee a price cap.

## Live preflight

An AGENT-preset key was registered through the official Python SDK. Read-only Agent requests reached fal but received HTTP 403 because the test account exhausted its balance and was locked. Agent access and generation remain unverified. Recheck a read-only endpoint after the lock clears, then obtain permission for paid testing.

## Release safety

Keep .env local. Never share API keys or signed media URLs. The sample server returns the same illustration for every prompt. A successful SDK serialization test cannot establish remote account access, visual quality, edit fidelity or model cost.
