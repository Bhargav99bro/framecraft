import { test } from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider, imageModels } from "../agent.mjs";
const fixture = (endpoint = imageModels.create) => ({
	id: "prepare",
	status: "completed",
	artifacts: [],
	pending_inputs: [],
	fal: { phase: "finished", conversation_id: "conversation" },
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
								label: "One product photo",
								endpoint_id: endpoint,
								requires_approval: true,
								model_pinned: false,
							},
						],
					},
				},
			],
		},
	],
});
test("completed plans await approval, pin the exact model, and keep the app response ID", async () => {
	const calls = [];
	const prepared = fixture();
	const result = {
		id: "render",
		status: "completed",
		artifacts: [{ id: "image" }],
		pending_inputs: [],
		output: [],
		fal: { phase: "finished" },
	};
	const fake = {
		responses: {
			create: async (args) => {
				calls.push(["create", args]);
				return prepared;
			},
			retrieve: async () => result,
		},
		plans: {
			update: async (id, args) => {
				calls.push(["pin", id, args]);
				return { id, revision: 3, data: { steps: args.steps } };
			},
			run: async (id, args) => {
				calls.push(["run", id, args]);
				return result;
			},
		},
	};
	const provider = createLiveProvider(fake);
	const first = await provider.create("a mug");
	assert.equal(first.status, "in_progress");
	assert.equal(first.pending_inputs[0].kind, "approval");
	assert.equal(calls.length, 1);
	const finished = await provider.answer(
		first.id,
		{
			input_request_id: first.pending_inputs[0].id,
			answer: { kind: "approval", decision: "approve" },
		},
		"command",
	);
	assert.equal(finished.id, first.id);
	assert.equal(finished.status, "completed");
	assert.equal(calls[1][2].expected_revision, 2);
	assert.equal(calls[1][2].steps[0].endpoint_id, imageModels.create);
	assert.equal(calls[1][2].steps[0].model_pinned, true);
	assert.equal(calls[2][2].expected_revision, 3);
	await provider.create("make it green", first.id, "edit", "image");
	assert.equal(calls[3][1].conversation, "conversation");
	assert.equal(calls[3][1].previous_response_id, undefined);
});

test("declined and out-of-scope plans never call generation", async () => {
	const provider = createLiveProvider({
		responses: { create: async () => fixture() },
	});
	const plan = await provider.create("a mug");
	const after = await provider.answer(
		plan.id,
		{
			input_request_id: plan.pending_inputs[0].id,
			answer: { kind: "approval", decision: "reject" },
		},
		"decline",
	);
	assert.equal(after.status, "cancelled");
	const wrong = createLiveProvider({
		responses: { create: async () => fixture("unknown/model") },
	});
	assert.equal((await wrong.create("a mug")).pending_inputs.length, 0);
});
