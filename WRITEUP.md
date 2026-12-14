# Framecraft | Product write-up
**Bhargav B S · GoStudio.ai Product Engineering Intern take-home**

## User problem
A creator with a rough idea shouldn’t have to choose a model or leave the conversation to see the result. The first session should answer three questions: What should I type? Is anything happening? How do I use or change the result?

## V1 · What ships
- **Prompt to image.** Example briefs show the level of detail that helps. The agent chooses how to render the brief; there is no model picker to learn.
- **Progress and results in one thread.** Run status tells the user their request was accepted. The generated image appears beside the brief, with a link to the original.
- **Clarifications, approvals, and follow-ups.** Ask for a missing detail when the agent needs it, pause when approval is required, and keep the earlier response as context for refinements.
- **Refresh recovery and a sample mode.** A tab refresh can resume observation while the local server is running. The clearly labeled sample mode lets reviewers explore the flow without spending credits.

## V2 · What comes next
1. **Image upload and URLs:** creators often start with an existing photo rather than a blank prompt.
2. **Durable history and assets:** creators need to compare earlier versions after reopening the app.
3. **Video with cost confirmation:** motion is useful once an image direction is settled, but it adds cost and longer waits.
4. **Model choice and saved recipes:** frequent users benefit from repeatable settings once their workflows are clear.

## Time budget and tradeoffs
I scoped this as a one-to-two-day prototype: first the SDK integration and one real image path, then progress and interaction states, then verification and documentation. I cut accounts, public hosting, and video so the review can focus on the first image and the next turn. I used polling instead of streaming because a refresh can resume from an existing response ID without starting another generation. That trades some latency and network traffic for a smaller implementation.

## What the implementation surfaced
A completed agent reply and a usable image aren’t the same thing. The app checks for actual media, explains when none was returned, and distinguishes a temporary connection failure from a failed generation. Questions and approvals resume the same response, while a creative follow-up starts a new response with the earlier response as context. The app keeps the key on the server; a public deployment would need authentication and spending controls before launch.
