import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
test("installed fal SDK serializes create, retrieve, answer and artifact refinement offline", async (t) => {
	const calls = [];
	const file = {
		id: "art",
		type: "fal.artifact",
		files: [{ url: "https://example.org/sun.jpg", mime_type: "image/jpeg" }],
	};
	t.mock.method(globalThis, "fetch", (url, init) => {
		calls.push({
			url: String(url),
			headers: new Headers(init.headers),
			body: init.body ? JSON.parse(init.body) : null,
		});
		return Promise.resolve(
			Response.json({
				id: "resp",
				status: "completed",
				output: [file],
				error: null,
				fal: {
					phase: "finished",
					conversation_id: "conv",
					sequence_number: 2,
					pending_input_ids: [],
					final_artifact_ids: ["art"],
				},
			}),
		);
	});
	const { createLiveProvider, snapshot } = await import("../agent.mjs");
	const { createFalClient } = await import("@fal-ai/client");
	const provider = createLiveProvider(
		createFalClient({ credentials: randomUUID() }).agent,
	);
	const token = randomUUID();
	const result = await provider.create("sun", null, token);
	assert.equal(snapshot(result).media[0].artifactId, "art");
	await provider.get("resp");
	const answer = {
		input_request_id: "q",
		answer: { kind: "approval", decision: "reject" },
	};
	await provider.answer("resp", answer, randomUUID());
	await provider.create("warmer", "resp", randomUUID(), "art");
	assert.equal(calls[0].headers.get("idempotency-key"), token);
	assert.match(calls[1].url, /responses\/resp/);
	assert.deepEqual(calls[2].body, answer);
	assert.equal(calls[3].body.conversation, "conv");
	assert.equal(calls[3].body.previous_response_id, undefined);
	assert.equal(calls[3].body.input[0].content[1].artifact_id, "art");
});
