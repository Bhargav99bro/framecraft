import { test } from "node:test";
import assert from "node:assert/strict";
import { withPinnedEdits, imageModels, snapshot } from "../agent.mjs";

const source = "https://v3b.fal.media/files/test/source.png";
const result = "https://v3b.fal.media/files/test/edit.png";
const approve = (p, decision = "approve") => ({
	input_request_id: p.pending_inputs[0].id,
	answer: { kind: "approval", decision },
});

test("in-chat edit sends exactly one pinned edit, with the last fal image as its only source", async () => {
	const calls = [];
	const q = {
		submit: async (...args) => {
			calls.push(args);
			return { request_id: "job" };
		},
		status: async () => ({ status: "COMPLETED" }),
		result: async () => ({ data: { images: [{ url: result }] } }),
	};
	const provider = withPinnedEdits({}, q);
	const p = await provider.create(
		"Make it green",
		"previous",
		"create",
		"artifact",
		source,
	);
	assert.equal(p.pending_inputs.length, 1);
	assert.equal(calls.length, 0);
	await provider.answer(p.id, approve(p), "submit");
	assert.equal(calls.length, 1);
	assert.equal(calls[0][0], imageModels.edit);
	assert.deepEqual(calls[0][1].input.image_urls, [source]);
	assert.equal(calls[0][1].input.num_images, 1);
	await assert.rejects(
		provider.answer(p.id, approve(p), "replay"),
		/no longer needs approval/,
	);
	const completed = snapshot(await provider.get(p.id));
	assert.equal(completed.status, "completed");
	assert.equal(completed.media[0].url, result);
});

test("an untrusted source or a declined edit never contacts model inference", async () => {
	const provider = withPinnedEdits(
		{},
		{
			submit() {
				throw new Error("should not be called");
			},
		},
	);
	assert.throws(
		() =>
			provider.create(
				"test",
				"previous",
				"id",
				"artifact",
				"https://fal.media.example.com/test.png",
			),
		/source image is unavailable/,
	);
	const p = await provider.create(
		"Leave it",
		"previous",
		"id",
		"artifact",
		source,
	);
	assert.equal(
		(await provider.answer(p.id, approve(p, "reject"), "cancel")).status,
		"cancelled",
	);
});
