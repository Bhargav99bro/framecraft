# Framecraft | Four-minute demo

**Format** · Local screen recording with narration. Allow about four minutes including clicks and pauses. Read the paragraphs aloud. The italic lines are stage directions.

**Before recording** · Start Framecraft with `npm start` from the project folder. Open [the studio](http://127.0.0.1:4173) in a fresh tab. Confirm **Sample demo · no credits** before clicking Generate. If the badge says Live, stop. Have the README and the offline test summary ready. Share only the app and prepared material. Hide notifications, private files, terminal history and account details.

## 0:00–0:30 · Start with the creator

*Show the home screen. Point to the sample badge, then the starter briefs.*

“Imagine you’re making a travel poster. You know the place and the feeling you want, but you don’t know which image model to use. Framecraft lets you describe the scene, see what’s happening and ask for a change in the same conversation.

I’m using sample mode today. It shows one bundled illustration every time, so I can demonstrate the workflow without spending credits.”

## 0:30–1:10 · Make a brief and refresh

*Choose Travel poster. Pause on the editable text. Click Generate and immediately refresh once while the run is queued.*

“This example gives me a starting point. It names Varkala’s red cliffs, the Arabian Sea and a visual style. I can edit any of that before submitting.

I’ve just refreshed the page. A common concern when a creative tool is working is whether you’ve lost your request or will get charged twice. Here, the browser remembers the turn. Once the server has a response ID, the browser can check it again instead of submitting a second brief.”

*Wait for the illustration. Point out the single turn.*

## 1:10–1:50 · Review and refine

*Click Open sample image, return to the studio, type “Keep the composition and move the sun lower.” and click Generate. Show both turns.*

“I can open the image for a closer look. Now I want to change just one thing. I’ll ask for a lower sun and keep the framing.

Here’s the second turn. The pictures are identical because we’re using the sample. In the live integration, Framecraft sends the previous response ID and a reference to the image along with the new instruction. Our offline SDK test checks those fields. A real image edit still needs live verification.”

## 1:50–2:35 · Handle an unclear request

*Choose New chat, then Surprise me and Generate. Click Send answer without choosing anything. Pause on the validation message. Reload, select Cool and quiet, then click Send answer.*

“When my request is vague, the sample stops and asks one question. I can pick a mood or type my own answer. If I skip the question, the app tells me what’s missing.

I’ll refresh while it’s waiting. The question is still here. I’ll choose ‘Cool and quiet’ and send it. That answer continues the current request. It’s different from the creative follow-up we just saw, which started a new turn. The distinction matters when the agent needs a decision before it can continue.”

## 2:35–3:20 · Show what was tested

*Switch to the prepared test summary. Point to the duplicate-answer and stale-poll regressions.*

“One bug I found was that two copies of the same answer could both reach the provider. The server now lets identical submissions share the work. If another tab sends a different decision at the same time, it gets a conflict.

Another test holds back a status update until after the answer succeeds. The old update must never reopen that question. These are two of the seventeen automated tests. The browser suite also covers a simulated rate limit and a completed response with no image. Those checks run locally.”

## 3:20–4:00 · Explain the scope and close

*Show the two feature lists at the top of the README. Return to the studio.*

“I kept V1 focused on getting from a description to an image and making the next turn easy. Polling keeps recovery straightforward, although it adds some delay. The server holds run records in memory, so recovery depends on that server still running.

I’d add reference images first, then a durable library so people can revisit their work. Video comes later with a cost confirmation. The next acceptance check is one genuine image and one refinement through fal. Today’s demo shows the interaction and the recovery behavior.”
