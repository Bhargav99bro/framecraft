import { test } from "node:test";
import assert from "node:assert/strict";
import {
	buildImageRequest,
	linkedRunApproval,
	imageModels,
	verifiedImageApproval,
} from "../agent.mjs";

const fixture = (overrides = {}) => ({
	pending_inputs: [
		{
			id: "approve",
			status: "pending",
			kind: "approval",
			target: { item_id: "plan", revision: 2 },
		},
	],
	output: [
		{
			type: "message",
			content: [
				{
					kind: "plan",
					id: "plan",
					revision: 2,
					data: {
						steps: [
							{
								id: "step",
								endpoint_id: imageModels.create,
								model_pinned: true,
								requires_approval: true,
								...overrides,
							},
						],
					},
				},
			],
		},
	],
});

test("new briefs pin FLUX Schnell and request review", () => {
	const settings = buildImageRequest("a mug", null, null).fal
		.generation_settings_overrides;
	assert.equal(settings.reviewBeforeGenerating, true);
	assert.equal(settings.groups["text-to-image"].model, imageModels.create);
});

test("follow-ups reuse the source artifact and request the approved edit model", () => {
	const request = buildImageRequest("make it blue", "previous", "artifact");
	assert.equal(request.previous_response_id, "previous");
	assert.equal(request.input[0].content[1].artifact_id, "artifact");
	assert.ok(request.input[0].content[0].text.includes(imageModels.edit));
	assert.equal(
		request.fal.generation_settings_overrides.reviewBeforeGenerating,
		true,
	);
});

test("review only accepts an exact, single pinned image step", () => {
	assert.equal(
		verifiedImageApproval(fixture(), "approve", imageModels.create),
		true,
	);
	for (const patch of [
		{ endpoint_id: "fal-ai/unapproved" },
		{ model_pinned: false },
		{ requires_approval: false },
		{ endpoint_id: undefined },
	]) {
		assert.equal(
			verifiedImageApproval(fixture(patch), "approve", imageModels.create),
			false,
		);
	}
	assert.equal(
		verifiedImageApproval(fixture(), "approve", imageModels.edit),
		false,
	);
	const stale = fixture();
	stale.pending_inputs[0].target.revision++;
	assert.equal(
		verifiedImageApproval(stale, "approve", imageModels.create),
		false,
	);
	const multi = fixture();
	multi.output[0].content[0].data.steps.push({ id: "extra" });
	assert.equal(
		verifiedImageApproval(multi, "approve", imageModels.create),
		false,
	);
});

test("matches the provider plan-run checkpoint only to its own verified pinned execution", () => {
	const pending = {
		kind: "approval",
		status: "pending",
		accepted_answers: ["approve"],
		target: { item_id: "run01", revision: 1797499741820 },
	};
	const r = {
		id: "resp_run01",
		fal: { conversation_id: "chat" },
		pending_inputs: [pending],
	};
	const session = {
		stage: "execute",
		remoteId: "resp_run01",
		conversation: "chat",
		endpoint: imageModels.create,
		pinned: {
			data: {
				steps: [
					{
						endpoint_id: imageModels.create,
						model_pinned: true,
						requires_approval: true,
					},
				],
			},
		},
	};
	assert.equal(linkedRunApproval(r, pending, session), true);
	assert.equal(
		linkedRunApproval(
			{ ...r, fal: { conversation_id: "other" } },
			pending,
			session,
		),
		false,
	);
	assert.equal(
		linkedRunApproval(
			r,
			{ ...pending, target: { item_id: "different", revision: 2 } },
			session,
		),
		false,
	);
	assert.equal(
		linkedRunApproval(r, pending, { ...session, stage: "prepare" }),
		false,
	);
	assert.equal(
		linkedRunApproval(r, pending, { ...session, endpoint: imageModels.edit }),
		false,
	);
});
