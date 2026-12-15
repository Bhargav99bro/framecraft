# Evaluator walkthrough

[Four-minute narration and stage directions](DEMO_SCRIPT.md) · [Verification checklist](SUBMISSION_CHECKLIST.md)

1. Start the studio per README. Show the sample badge and the note explaining that every brief returns the same local illustration.
2. Select Travel poster, inspect the editable text and choose Generate. Reload while queued. Wait for the inline preview, then open the sample image.
3. Ask “Keep the composition and move the sun lower.” Point out the second turn. The sample remains identical. The SDK contract test checks the previous response and artifact fields.
4. Choose New chat and Surprise me. Submit an empty answer, then select a mood and continue. Close and reopen the tab during the question to demonstrate active-run recovery.
5. Show the API tests for billing failures, rate limits, approval decisions and duplicate requests. The browser test uses intercepted responses for its approval scenario.

## Live acceptance gate

Use a funded AGENT key privately. With live mode enabled, submit one low-cost product photo. Check provider progress, open the full image and request a warmer version. Compare both frames for continuity. Record actual outcomes and costs before describing this as a verified live demo. Answer only prompts you understand. If a connection drops, retry the same command.

Do not include .env, provider logs, screenshots of secrets or signed result URLs in shared materials. Repository publication and sending the assignment remain separate owner decisions.
