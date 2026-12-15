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
				.filter((f) => httpsUrl(f.url) && /^(image|video)\//.test(f.mime_type))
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

export function createProvider({ demo, key }) {
	if (!demo) {
		if (!key) throw new Error("Set FAL_KEY or run with DEMO_MODE=1.");
		const { agent } = createFalClient({ credentials: key });
		const timeoutMs = 20_000;
		return {
			create: (prompt, previous, idempotencyKey, artifact) => {
				const text =
					"Work in an image-first creative studio. For a clear creative request, use a low-cost image model to generate exactly one image, and return the image artifact. Do not generate video, audio, or 3D in this version. If essential information is missing, ask one short question. Creative brief: " +
					prompt;
				return agent.responses.create(
					{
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
						...(previous ? { previous_response_id: previous } : {}),
						fal: { on_ambiguity: "ask" },
					},
					{ idempotencyKey, timeoutMs },
				);
			},
			get: (id) => agent.responses.retrieve(id, { timeoutMs }),
			answer: (id, payload, idempotencyKey) =>
				agent.responses.answer(id, payload, { idempotencyKey, timeoutMs }),
		};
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
