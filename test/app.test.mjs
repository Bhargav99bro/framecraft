import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { app } from "../server.mjs";
import { snapshot } from "../agent.mjs";

async function setup(t, opts = { demo: true }) {
	const server = app(opts).listen(0, "127.0.0.1");
	await new Promise((resolve) => server.once("listening", resolve));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	const base = `http://127.0.0.1:${server.address().port}`;
	const call = (path, body, headers = {}) =>
		fetch(
			base + path,
			body === undefined
				? { headers }
				: {
						method: "POST",
						headers: { "Content-Type": "application/json", ...headers },
						body: JSON.stringify(body),
					},
		);
	return call;
}
test("demo lifecycle: create, idempotent retry, retrieve, display media", async (t) => {
	const call = await setup(t);
	const body = {
		prompt: "Create an illustration of Varkala",
		cmd: randomUUID(),
	};
	const created = await call("/api/runs", body);
	assert.equal(created.status, 201);
	const first = await created.json();
	assert.equal((await (await call("/api/runs", body)).json()).id, first.id);
	assert.equal(
		(await call("/api/runs", { ...body, prompt: "Changed prompt" })).status,
		409,
	);
	assert.equal(
		(await call("/api/runs", { ...body, cmd: randomUUID() })).status,
		409,
	);
	await delay(2000);
	const done = await (await call(`/api/runs/${first.id}`)).json();
	assert.equal(done.status, "completed");
	assert.equal(done.media[0].url, "/sample.svg");
	assert.equal((await call(done.media[0].url)).status, 200);
});
test("asking a question keeps the same response ID when answered", async (t) => {
	const call = await setup(t);
	const s = await (
		await call("/api/runs", { prompt: "Surprise me", cmd: randomUUID() })
	).json();
	assert.equal(s.pending[0].kind, "clarification");
	const result = await call(`/api/runs/${s.id}/answer`, {
		cmd: randomUUID(),
		input_request_id: s.pending[0].id,
		answer: {
			kind: "answers",
			answers: [{ question_id: "style", selected_option_ids: ["cool"] }],
		},
	});
	assert.equal(result.status, 200);
	const continued = await result.json();
	assert.equal(continued.id, s.id);
	assert.deepEqual(continued.pending, []);
});
test("rejects bad input, foreign origins and unknown response IDs", async (t) => {
	const call = await setup(t);
	assert.equal(
		(await call("/api/runs", { prompt: "", cmd: randomUUID() })).status,
		400,
	);
	assert.equal(
		(
			await call(
				"/api/runs",
				{ prompt: "test", cmd: randomUUID() },
				{ origin: "https://other.invalid" },
			)
		).status,
		403,
	);
	assert.equal((await call("/api/runs/resp_missing")).status, 404);
});
test("SDK-shaped getters become explicit JSON and unsafe URLs are discarded", () => {
	const run = {
		id: "resp_example",
		status: "completed",
		fal: { phase: "finished" },
		get output_text() {
			return "Done";
		},
		get pending_inputs() {
			return [];
		},
		get artifacts() {
			return [
				{
					id: "a",
					files: [
						{ url: "https://assets.example/a.jpg", mime_type: "image/jpeg" },
						{ url: "javascript:alert(1)", mime_type: "image/jpeg" },
						{ url: "https://assets.example/report", mime_type: "text/html" },
					],
				},
			];
		},
	};
	assert.deepEqual(
		snapshot(run).media.map((m) => m.url),
		["https://assets.example/a.jpg"],
	);
	assert.equal(snapshot(run).text, "Done");
});
test("an upstream authentication failure is actionable without exposing provider internals", async (t) => {
	const call = await setup(t, {
		provider: {
			async create() {
				throw Object.assign(new Error("private detail"), { status: 401 });
			},
		},
	});
	const r = await call("/api/runs", { prompt: "mug", cmd: randomUUID() });
	assert.equal(r.status, 401);
	assert.match((await r.json()).error, /fal key/);
});
test("approval is restricted to the active request and retries cannot change decisions", async (t) => {
	const pending = {
		id: "req",
		kind: "approval",
		accepted_answers: ["approve", "reject"],
	};
	const run = { id: "resp", status: "in_progress", pending_inputs: [pending] };
	let calls = 0;
	const call = await setup(t, {
		provider: {
			create: () => run,
			answer: () => {
				calls++;
				return { ...run, status: "completed", pending_inputs: [] };
			},
		},
	});
	await call("/api/runs", { prompt: "portrait", cmd: randomUUID() });
	const answer = (decision) => ({
		cmd: token,
		input_request_id: "req",
		answer: { kind: "approval", decision },
	});
	const token = randomUUID();
	const path = "/api/runs/resp/answer";
	assert.equal((await call(path, answer("yes"))).status, 400);
	assert.equal((await call(path, answer("reject"))).status, 200);
	assert.equal((await call(path, answer("approve"))).status, 409);
	assert.equal(calls, 1);
});
test("invalid clarification selections are rejected and a lost tab can resume", async (t) => {
	const call = await setup(t);
	const s = await (
		await call("/api/runs", { prompt: "Surprise me", cmd: randomUUID() })
	).json();
	assert.equal((await (await call("/api/config")).json()).resume.run.id, s.id);
	for (const ids of [["fake"], ["cool", "warm"], [], ["warm", "warm"]]) {
		const result = await call(`/api/runs/${s.id}/answer`, {
			cmd: randomUUID(),
			input_request_id: "sample-input",
			answer: {
				kind: "answers",
				answers: [{ question_id: "style", selected_option_ids: ids }],
			},
		});
		assert.equal(result.status, 400);
	}
});
test("account locks and preset denials have different safe guidance", async (t) => {
	for (const [message, pattern] of [
		["Account is locked", /account is locked.*balance/],
		["This API key requires the AGENT preset", /AGENT key preset/],
	]) {
		const call = await setup(t, {
			provider: {
				create() {
					throw Object.assign(new Error("redacted provider detail"), {
						status: 403,
						cause: {
							body: { error: { message: `${message} private detail` } },
						},
					});
				},
			},
		});
		const result = await call("/api/runs", {
			prompt: "sky",
			cmd: randomUUID(),
		});
		assert.equal(result.status, 403);
		const data = await result.json();
		assert.match(data.error, pattern);
		assert.doesNotMatch(data.error, /private|redacted/);
	}
});
test("timeout, billing, key scope and throttling errors are sanitized", async (t) => {
	for (const status of [402, 403, 429, 504]) {
		const call = await setup(t, {
			provider: {
				create() {
					throw Object.assign(new Error("sensitive"), { status });
				},
			},
		});
		const result = await call("/api/runs", {
			prompt: "sky",
			cmd: randomUUID(),
		});
		assert.equal(result.status, status);
		assert.doesNotMatch(await result.text(), /sensitive/);
	}
});
test("follow-up uses the completed image and local burst limit protects new requests", async (t) => {
	let count = 0;
	const call = await setup(t, {
		provider: {
			create(_prompt, previous, _cmd, artifact) {
				if (count === 1) {
					assert.equal(previous, "r1");
					assert.equal(artifact, "photo");
				}
				return {
					id: `r${++count}`,
					status: "completed",
					artifacts: [
						{
							id: "photo",
							files: [
								{
									mime_type: "image/jpeg",
									url: "https://example.org/image.jpg",
								},
							],
						},
					],
				};
			},
		},
	});
	for (let i = 0; i < 11; i++) {
		const result = await call("/api/runs", {
			prompt: "sky",
			cmd: randomUUID(),
			previous: i === 1 ? "r1" : null,
		});
		assert.equal(result.status, i === 10 ? 429 : 201);
	}
});
const pendingRun = {
	id: "r",
	status: "in_progress",
	pending_inputs: [
		{ id: "q", kind: "approval", accepted_answers: ["approve", "reject"] },
	],
};
const finished = { id: "r", status: "completed" };
const decision = () => ({
	cmd: randomUUID(),
	input_request_id: "q",
	answer: { kind: "approval", decision: "reject" },
});
const answerPath = "/api/runs/r/answer";
async function startApproval(t, answer, get = () => pendingRun) {
	const call = await setup(t, {
		provider: { create: () => pendingRun, get, answer },
	});
	const create = { cmd: randomUUID(), prompt: "sky" };
	assert.equal((await call("/api/runs", create)).status, 201);
	return { call, create };
}
test(
	"concurrent identical answers share a provider call and competing decisions conflict",
	{ timeout: 6000 },
	async (t) => {
		const started = Promise.withResolvers(),
			release = Promise.withResolvers();
		let count = 0;
		const { call } = await startApproval(t, async () => {
			count++;
			started.resolve();
			await release.promise;
			return finished;
		});
		const body = decision();
		const first = call(answerPath, body);
		await started.promise;
		const copy = call(answerPath, body);
		const other = await call(answerPath, decision());
		release.resolve();
		assert.equal(other.status, 409);
		assert.equal((await first).status, 200);
		assert.equal((await copy).status, 200);
		assert.equal(count, 1);
	},
);
test("confirmed duplicate answers replay safely, including after refresh", async (t) => {
	let count = 0;
	const { call } = await startApproval(t, () => {
		count++;
		return finished;
	});
	const body = decision();
	await call(answerPath, body);
	assert.equal((await (await call("/api/config")).json()).resume, null);
	assert.equal(
		(await (await call(answerPath, body)).json()).status,
		"completed",
	);
	assert.equal(count, 1);
});
test("command IDs cannot cross endpoints or be reused with changed input", async (t) => {
	const { call, create } = await startApproval(t, () => finished);
	assert.equal(
		(await call(answerPath, { ...decision(), cmd: create.cmd })).status,
		409,
	);
	assert.equal(
		(await call("/api/runs", { ...create, prompt: "new" })).status,
		409,
	);
	const body = decision();
	assert.equal((await call(answerPath, body)).status, 200);
	assert.equal(
		(await call("/api/runs", { ...create, cmd: body.cmd })).status,
		409,
	);
	assert.equal(
		(await call(answerPath, { ...body, input_request_id: "different" })).status,
		409,
	);
});
test("refresh recovers a stalled answer with its original request and command", async (t) => {
	const keys = [];
	const { call, create } = await startApproval(t, (_id, _payload, key) => {
		keys.push(key);
		return keys.length === 1
			? {
					...pendingRun,
					fal: { pending_submission: { input_request_id: "q" } },
				}
			: finished;
	});
	const body = decision();
	await call(answerPath, body);
	const { resume } = await (await call("/api/config")).json();
	assert.equal(resume.cmd, create.cmd);
	assert.deepEqual(resume.answerRetry, body);
	assert.equal((await call(answerPath, decision())).status, 409);
	assert.equal((await call(answerPath, resume.answerRetry)).status, 200);
	assert.deepEqual(keys, [body.cmd, body.cmd]);
	assert.equal((await (await call("/api/config")).json()).resume, null);
});
test(
	"a stale poll cannot resurrect a question after a successful answer",
	{ timeout: 6000 },
	async (t) => {
		const started = Promise.withResolvers(),
			release = Promise.withResolvers();
		const { call } = await startApproval(
			t,
			() => finished,
			async () => {
				started.resolve();
				await release.promise;
				return pendingRun;
			},
		);
		const poll = call("/api/runs/r");
		await started.promise;
		await call(answerPath, decision());
		release.resolve();
		assert.equal((await (await poll).json()).status, "completed");
		assert.equal((await (await call("/api/config")).json()).resume, null);
	},
);
test(
	"request conflicts during creation cannot start a second generation",
	{ timeout: 6000 },
	async (t) => {
		const started = Promise.withResolvers(),
			release = Promise.withResolvers();
		let count = 0;
		const call = await setup(t, {
			provider: {
				async create() {
					count++;
					started.resolve();
					await release.promise;
					return finished;
				},
			},
		});
		const body = { cmd: randomUUID(), prompt: "sky" };
		const first = call("/api/runs", body);
		await started.promise;
		const changed = await call("/api/runs", { ...body, prompt: "sea" });
		const second = await call("/api/runs", { ...body, cmd: randomUUID() });
		release.resolve();
		assert.equal((await first).status, 201);
		assert.equal(changed.status, 409);
		assert.equal(second.status, 409);
		assert.equal(count, 1);
	},
);
