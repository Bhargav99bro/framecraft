import { createFalClient } from "@fal-ai/client";
import { randomUUID } from "node:crypto";

export const terminal = new Set([
	"completed",
	"failed",
	"incomplete",
	"cancelled",
]);
const httpsUrl = (value) => {
	try {
		const url = new URL(value);
		return url.protocol === "https:" && !url.username && !url.password;
	} catch {
		return false;
	}
};

export function snapshot(r) {
	return {
		id: r.id,
		status: r.status,
		phase: r.fal?.phase,
		text: r.output_text ?? "",
		media: (r.artifacts ?? []).flatMap((a) =>
			(a.files ?? [])
				.filter((f) => httpsUrl(f.url) && f.mime_type.startsWith("image/"))
				.map((f) => ({
					url: f.url,
					mime: f.mime_type,
					artifactId: a.id,
					expires: f.url_expires_at,
				})),
		),
		operations: (r.output ?? [])
			.filter((i) => i.type === "fal.operation")
			.map((i) => ({
				name: i.name,
				status: i.status,
				progress: i.progress?.message,
			})),
		pending: r.pending_inputs ?? [],
		stalled: !!r.fal?.pending_submission,
		failed: !!r.error,
	};
}

export const imageModels = Object.freeze({
	create: "fal-ai/flux/schnell",
	edit: "google/nano-banana-2.1/edit",
});

export function buildImageRequest(
	prompt,
	previous,
	artifact,
	conversation = undefined,
) {
	const endpoint = artifact ? imageModels.edit : imageModels.create;
	const text =
		"Framecraft v1 makes images only. Create an editable plan only, not a generation. Use your plan tool to prepare exactly one image step and set its endpoint to " +
		endpoint +
		", with review required. Present the structured plan in this reply and wait. Do not generate anything yet or use other media models. " +
		(artifact ? "Edit the attached image. " : "Generate a new image. ") +
		"If essential information is missing, ask one short question instead. Creative brief: " +
		prompt;
	return /** @type {import('@fal-ai/client').AgentRequest} */ ({
		input: artifact
			? [
					{
						role: "user",
						content: [
							{ type: "input_text", text },
							{ type: "fal.input_artifact", artifact_id: artifact },
						],
					},
				]
			: text,
		...(conversation
			? { conversation }
			: previous
				? { previous_response_id: previous }
				: {}),
		fal: {
			on_ambiguity: "ask",
			generation_settings_overrides: {
				reviewBeforeGenerating: true,
				...(!artifact
					? { groups: { "text-to-image": { model: endpoint } } }
					: {}),
			},
		},
	});
}

export function verifiedImageApproval(response, inputId, endpoint) {
	if (endpoint !== imageModels.create && endpoint !== imageModels.edit)
		return false;
	const pending = response.pending_inputs?.find(
		(input) =>
			input.id === inputId &&
			input.kind === "approval" &&
			input.status === "pending",
	);
	if (!pending?.target) return false;
	const plans = (response.output ?? []).flatMap((item) =>
		item.type === "message"
			? item.content.filter((block) => block.kind === "plan")
			: [],
	);
	const { item_id, revision } = pending.target;
	const reviewed = plans.filter(
		(plan) =>
			plan.revision === revision &&
			Array.isArray(plan.data?.steps) &&
			(plan.id === item_id ||
				plan.data.steps.some((step) => step.id === item_id)),
	);
	if (reviewed.length !== 1 || reviewed[0].data.steps.length !== 1)
		return false;
	const step = reviewed[0].data.steps[0];
	return (
		step.endpoint_id === endpoint &&
		step.model_pinned === true &&
		step.requires_approval === true
	);
}

function singleImagePlan(response, expectedEndpoint) {
	const plans = (response.output ?? []).flatMap((item) =>
		item.type === "message"
			? item.content.filter((block) => block.kind === "plan")
			: [],
	);
	if (plans.length !== 1 || plans[0].data?.steps?.length !== 1) return null;
	const step = plans[0].data.steps[0];
	return step.endpoint_id === expectedEndpoint &&
		step.requires_approval === true
		? plans[0]
		: null;
}

export function linkedRunApproval(response, pending, session) {
	const pinned = session.pinned;
	const steps = pinned?.data?.steps;
	if (
		session.stage !== "execute" ||
		!response.id?.startsWith("resp_") ||
		response.id !== session.remoteId ||
		response.fal?.conversation_id !== session.conversation ||
		response.pending_inputs?.length !== 1 ||
		pending?.kind !== "approval" ||
		pending?.status !== "pending" ||
		!pending.accepted_answers?.includes("approve") ||
		steps?.length !== 1 ||
		steps[0].endpoint_id !== session.endpoint ||
		steps[0].model_pinned !== true ||
		steps[0].requires_approval !== true
	)
		return false;
	// The plan-run checkpoint can target its run ID, without the response prefix.
	return (
		pending.target?.item_id === response.id.slice(5) &&
		Number.isSafeInteger(pending.target.revision) &&
		pending.target.revision > 0
	);
}

export function createLiveProvider(agent) {
	const timeoutMs = 20_000;
	const sessions = new Map();
	const invalid = (message) =>
		Object.assign(new Error(message), { httpStatus: 422 });
	const opt = (idempotencyKey) => ({ idempotencyKey, timeoutMs });

	function observe(session, response) {
		const adapted = {
			...response,
			id: session.id,
			output_text: response.output_text,
			artifacts: response.artifacts,
			pending_inputs: response.pending_inputs,
		};
		if (
			session.stage !== "prepare" ||
			response.status !== "completed" ||
			response.artifacts?.length
		)
			return adapted;
		const plan = singleImagePlan(response, session.endpoint);
		if (!plan) return adapted;
		session.plan = plan;
		session.planInputId = "review-plan:" + plan.id;
		session.conversation = response.fal.conversation_id;
		const view = {
			...adapted,
			status: "in_progress",
			fal: { ...response.fal, phase: "waiting_for_input" },
			pending_inputs: [
				{
					id: session.planInputId,
					kind: "approval",
					status: "pending",
					prompt:
						"Run one image step using " +
						session.endpoint +
						"? This uses fal credits.",
					accepted_answers: ["approve", "reject"],
				},
			],
		};
		session.review = view;
		return view;
	}

	async function get(id) {
		const session = sessions.get(id);
		if (session.rejected) return session.rejected;
		if (session.stage === "prepare" && session.review) return session.review;
		return observe(
			session,
			await agent.responses.retrieve(session.remoteId, { timeoutMs }),
		);
	}

	return {
		create: async (prompt, previous, idempotencyKey, artifact) => {
			const priorConversation = previous
				? sessions.get(previous)?.conversation
				: undefined;
			const priorResponse = previous
				? sessions.get(previous)?.remoteId
				: undefined;
			const response = await agent.responses.create(
				buildImageRequest(prompt, priorResponse, artifact, priorConversation),
				opt(idempotencyKey),
			);
			const session = {
				id: response.id,
				remoteId: response.id,
				stage: "prepare",
				conversation: response.fal?.conversation_id,
				endpoint: artifact ? imageModels.edit : imageModels.create,
			};
			sessions.set(session.id, session);
			return observe(session, response);
		},
		get,
		answer: async (id, payload, idempotencyKey) => {
			const session = sessions.get(id);
			const decision = payload.answer;
			if (payload.input_request_id === session.planInputId && session.plan) {
				if (decision.kind !== "approval")
					throw invalid("Choose Approve or Reject for the image plan.");
				if (session.stage === "execute") return get(id);
				if (decision.decision === "reject") {
					session.rejected = {
						...session.review,
						status: "cancelled",
						pending_inputs: [],
						fal: { ...session.review.fal, phase: "finished" },
						output_text: "Image generation cancelled. No image step was run.",
					};
					return session.rejected;
				}
				const step = session.plan.data.steps[0];
				const pinned =
					session.pinned ??
					(await agent.plans.update(
						session.plan.id,
						{
							conversation: session.conversation,
							expected_revision: session.plan.revision,
							steps: [
								{
									id: step.id,
									label: step.label,
									endpoint_id: session.endpoint,
									model_pinned: true,
									requires_approval: true,
								},
							],
						},
						opt("pin-" + idempotencyKey),
					));
				const pinnedStep = pinned.data?.steps?.[0];
				if (
					pinned.id !== session.plan.id ||
					pinned.data?.steps?.length !== 1 ||
					pinnedStep?.endpoint_id !== session.endpoint ||
					pinnedStep?.model_pinned !== true ||
					pinnedStep?.requires_approval !== true
				)
					throw invalid(
						"The exact image model could not be pinned. No generation was started.",
					);
				session.pinned = pinned;
				const result = await agent.plans.run(
					pinned.id,
					{
						conversation: session.conversation,
						expected_revision: pinned.revision,
					},
					opt("run-" + idempotencyKey),
				);
				session.stage = "execute";
				session.remoteId = result.id;
				return observe(session, result);
			}
			if (
				decision.kind === "approval" &&
				decision.decision === "approve" &&
				session.approvalCommand !== idempotencyKey
			) {
				const response = await agent.responses.retrieve(session.remoteId, {
					timeoutMs,
				});
				const pinned = session.pinned;
				const pending = response.pending_inputs?.find(
					(p) =>
						p.id === payload.input_request_id &&
						p.kind === "approval" &&
						p.status === "pending",
				);
				const knownRevision =
					pinned &&
					pending?.target?.revision === pinned.revision &&
					[pinned.id, pinned.data.steps[0].id].includes(pending.target.item_id);
				if (
					session.approvalCommand ||
					(!knownRevision &&
						!linkedRunApproval(response, pending, session) &&
						!verifiedImageApproval(
							response,
							payload.input_request_id,
							session.endpoint,
						))
				)
					throw invalid(
						"Unverified image model. Reject this plan and try a new brief.",
					);
				session.approvalCommand = idempotencyKey;
			}
			return observe(
				session,
				await agent.responses.answer(
					session.remoteId,
					payload,
					opt(idempotencyKey),
				),
			);
		},
	};
}

export function withPinnedEdits(agentProvider, queue) {
	const jobs = new Map();
	function trustedMedia(value) {
		if (!httpsUrl(value)) return false;
		const url = new URL(value);
		return !url.port && /(^|\.)fal\.media$/i.test(url.hostname);
	}
	function view(job) {
		const status = job.status;
		return {
			id: job.id,
			status,
			fal: {
				phase: terminal.has(status)
					? "finished"
					: status === "queued"
						? "queued"
						: status === "in_progress"
							? "running"
							: "waiting_for_input",
			},
			output_text: job.text ?? "",
			artifacts: job.file ? [{ id: job.id, files: [job.file] }] : [],
			output: ["queued", "in_progress"].includes(status)
				? [{ type: "fal.operation", name: "Editing the source image", status }]
				: [],
			pending_inputs:
				status === "review"
					? [
							{
								id: "review-edit:" + job.id,
								kind: "approval",
								prompt:
									"Edit the existing image once with Nano Banana 2.1? This uses fal credits.",
								accepted_answers: ["approve", "reject"],
							},
						]
					: [],
		};
	}
	return {
		create(prompt, previous, command, artifact, sourceUrl) {
			if (!previous)
				return agentProvider.create(prompt, previous, command, artifact);
			if (!trustedMedia(sourceUrl))
				throw Object.assign(
					new Error(
						"This source image is unavailable for editing. Start with a new image in live mode.",
					),
					{ httpStatus: 409 },
				);
			const job = { id: randomUUID(), status: "review", prompt, sourceUrl };
			jobs.set(job.id, job);
			return view(job);
		},
		async get(id) {
			const job = jobs.get(id);
			if (!job) return agentProvider.get(id);
			if (job.requestId && !terminal.has(job.status)) {
				const remote = await queue.status(imageModels.edit, {
					requestId: job.requestId,
					logs: false,
				});
				job.status = remote.status === "IN_QUEUE" ? "queued" : "in_progress";
				if (remote.status === "COMPLETED") {
					const result = await queue.result(imageModels.edit, {
						requestId: job.requestId,
					});
					const output = result.data?.images;
					const file = output?.length === 1 ? output[0] : null;
					if (file && trustedMedia(file.url)) {
						job.file = { url: file.url, mime_type: "image/png" };
						job.status = "completed";
						job.text = "Here’s the edited image.";
					} else {
						job.status = "failed";
						job.text =
							"fal finished the edit but did not return a usable image.";
					}
				}
			}
			return view(job);
		},
		async answer(id, payload, command) {
			const job = jobs.get(id);
			if (!job) return agentProvider.answer(id, payload, command);
			if (
				job.status !== "review" ||
				payload.input_request_id !== "review-edit:" + id ||
				payload.answer.kind !== "approval"
			)
				throw Object.assign(new Error("This edit no longer needs approval."), {
					httpStatus: 409,
				});
			if (payload.answer.decision === "reject") {
				job.status = "cancelled";
				job.text = "Edit cancelled. No edit request was sent.";
				return view(job);
			}
			job.status = "queued";
			try {
				const result = await queue.submit(imageModels.edit, {
					input: {
						prompt: job.prompt,
						image_urls: [job.sourceUrl],
						num_images: 1,
						limit_generations: true,
						resolution: "1K",
						thinking_level: "minimal",
						output_format: "png",
						enable_web_search: false,
					},
					abortSignal: AbortSignal.timeout(20000),
					headers: { "Idempotency-Key": command },
				});
				if (!result.request_id) throw new Error("Missing edit request ID");
				job.requestId = result.request_id;
			} catch {
				job.status = "failed";
				job.text =
					"Could not confirm that fal accepted this edit. Check usage before trying again.";
			}
			return view(job);
		},
	};
}

export function createProvider({ demo, key }) {
	if (!demo) {
		if (!key) throw new Error("Set FAL_KEY or run with DEMO_MODE=1.");
		const fal = createFalClient({ credentials: key });
		return withPinnedEdits(createLiveProvider(fal.agent), fal.queue);
	}
	const jobs = new Map();
	const commands = new Map();
	function get(id) {
		const j = jobs.get(id);
		if (!j) throw Object.assign(new Error("Unknown demo run"), { status: 404 });
		const waiting = j.question && !j.answered;
		const done = !waiting && Date.now() - j.start > 1900;
		const running = !waiting && !done && Date.now() - j.start > 600;
		return {
			id,
			status: done
				? "completed"
				: waiting || running
					? "in_progress"
					: "queued",
			fal: {
				phase: done
					? "finished"
					: waiting
						? "waiting_for_input"
						: running
							? "running"
							: "queued",
			},
			output_text: done
				? "Here’s the sample image. Demo mode returns a bundled illustration, not an AI generation."
				: "",
			output: running
				? [
						{
							type: "fal.operation",
							name: "Preparing sample artwork",
							status: "in_progress",
						},
					]
				: [],
			pending_inputs: waiting
				? [
						{
							id: "sample-input",
							kind: "clarification",
							prompt: "One detail before we start.",
							questions: [
								{
									id: "style",
									text: "Which mood would you like?",
									options: [
										{ id: "warm", label: "Warm and bright" },
										{ id: "cool", label: "Cool and quiet" },
									],
									multiple: false,
									allow_text: true,
								},
							],
						},
					]
				: [],
			artifacts: done
				? [
						{
							id: "sample",
							files: [
								{
									url: "https://demo.invalid/sample.svg",
									mime_type: "image/svg+xml",
								},
							],
						},
					]
				: [],
		};
	}
	return {
		create(prompt, _previous, cmd) {
			if (commands.has(cmd)) return get(commands.get(cmd));
			const id = randomUUID();
			commands.set(cmd, id);
			jobs.set(id, {
				start: Date.now(),
				question: /^surprise me!?$/i.test(prompt),
				answered: false,
			});
			return get(id);
		},
		get,
		answer(id) {
			const j = jobs.get(id);
			get(id);
			if (!j.answered) {
				j.answered = true;
				j.start = Date.now();
			}
			return get(id);
		},
	};
}
