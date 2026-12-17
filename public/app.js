/** @returns {any} */
const $ = (id) => document.getElementById(id);
/** @returns {any} */
const el = (tag, text, cls) => {
	const node = document.createElement(tag);
	if (text) node.textContent = text;
	if (cls) node.className = cls;
	return node;
};
export {};
const prompt = $("prompt"),
	notice = $("notice"),
	thread = $("thread");
const storageKey = "framecraft-session-v1";
const settled = new Set(["completed", "failed", "incomplete", "cancelled"]);
let turns = [],
	timer,
	busy = false,
	ready = false,
	demo = false;
try {
	turns = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
	if (!Array.isArray(turns)) turns = [];
} catch {}
const last = () => turns.at(-1);
const persist = () => {
	try {
		sessionStorage.setItem(storageKey, JSON.stringify(turns));
	} catch {}
};
const lock = () =>
	busy ||
	!!last()?.answerRetry ||
	!!(last() && !settled.has(last().run?.status) && !last().unavailable);
function sync() {
	$("hint").textContent = demo
		? "Same sample for every brief"
		: "Live runs may use credits";
	prompt.placeholder =
		last()?.run?.status === "completed"
			? "Describe what to change in this image…"
			: "A blue ceramic mug in late-afternoon light…";
	if (!ready) $("hint").textContent = "";

	$("send").disabled = !ready || lock();
	$("new").disabled =
		busy ||
		!!(
			last() &&
			(last().run || !last().issue) &&
			!last().unavailable &&
			!settled.has(last().run?.status)
		);
}
async function api(path, { body = undefined } = {}) {
	const signal = AbortSignal.timeout(30000);
	const response = await fetch(
		`/api/${path}`,
		body
			? {
					signal,
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				}
			: { signal },
	).catch(() => {
		throw new Error("Connection interrupted. Check the server and retry.");
	});
	const data = await response.json();
	if (!response.ok)
		throw Object.assign(new Error(data.error), { status: response.status });
	return data;
}
const names = {
	queued: "Queued",
	in_progress: "Working on your brief",
	completed: "Completed",
	failed: "Generation failed",
	cancelled: "Cancelled",
	incomplete: "Generation stopped",
};
function button(label, fn, cls) {
	const b = el("button", label, cls);
	b.type = "button";
	b.disabled = busy;
	b.addEventListener("click", fn);
	return b;
}
function render() {
	$("intro").hidden = !!turns.length;
	const previous = Array.from(
		thread.children,
		(n) => /** @type {HTMLElement} */ (n),
	);
	thread.replaceChildren();
	for (const [index, t] of turns.entries()) {
		if (
			t !== last() &&
			previous[index]?.dataset.cmd === t.cmd &&
			previous[index]?.dataset.finished === "true"
		) {
			thread.append(previous[index]);
			continue;
		}
		const card = el("article", null, "turn");
		card.dataset.cmd = t.cmd;
		card.dataset.finished = String(settled.has(t.run?.status));
		card.append(el("p", t.prompt, "prompt"));
		const s = t.run;
		const detail = t.unavailable
			? "Request unavailable"
			: t.issue
				? "Update interrupted"
				: s?.stalled
					? "The answer was saved but the run could not resume. Retry the same answer."
					: s?.pending?.length
						? "Waiting for your input"
						: s
							? (names[s.status] ?? s.status)
							: "Sending your brief…";
		const line = el("p", detail, "status");
		line.dataset.active = String(
			!t.unavailable && !!s && !settled.has(s.status) && !s.pending?.length,
		);
		card.append(line);
		if (s?.operations?.length) {
			const op = s.operations.at(-1);
			card.append(
				el("p", op.name + (op.progress ? ` · ${op.progress}` : ""), "status"),
			);
		}
		if (s?.text) card.append(el("p", s.text, "agent-text"));
		for (const item of s?.media ?? []) {
			const sample = demo && item.url === "/sample.svg";
			if (!sample && !/^https:\/\//.test(item.url)) continue;
			const figure = el("figure");
			const media = el(item.mime.startsWith("video/") ? "video" : "img");
			media.src = item.url;
			if (media.tagName === "VIDEO") {
				media.controls = true;
				media.preload = "metadata";
			} else {
				media.alt = sample
					? "Sample illustration of a red cliff at sunset"
					: `Generated image for: ${t.prompt}`;
				media.loading = "lazy";
			}
			media.addEventListener(
				"error",
				() => {
					media.replaceWith(
						el(
							"p",
							" Preview unavailable. The file link may have expired.",
							"status",
						),
					);
				},
				{ once: true },
			);
			const cap = el("figcaption"),
				link = el("a", sample ? "Open sample image" : "Open original ↗");
			link.href = item.url;
			link.target = "_blank";
			link.rel = "noopener noreferrer";
			cap.append(link);
			figure.append(media, cap);
			card.append(figure);
		}
		if (s?.status === "completed" && !s.media.length)
			card.append(
				el(
					"p",
					"No image was returned. Try a more specific image brief.",
					"status",
				),
			);
		if (s?.failed || ["failed", "incomplete", "cancelled"].includes(s?.status))
			card.append(
				el(
					"p",
					"Any results that finished are shown above. You can try a new brief.",
					"status",
				),
			);
		if (t === last() && !t.unavailable) {
			if (t.issue) card.append(el("p", t.issue, "status"));
			if ((t.issue || s?.stalled) && s && !settled.has(s.status))
				card.append(button("Refresh status", () => poll(t)));
			if (t.answerRetry || (!s && t.issue)) {
				card.append(
					button(
						t.answerRetry
							? "Retry answer"
							: !s
								? "Retry same request"
								: "Check run",
						() =>
							t.answerRetry
								? sendAnswer(t, t.answerRetry)
								: !s
									? submit(t)
									: poll(t),
					),
				);
			}
			if (!busy && !t.answerRetry && !s?.stalled)
				for (const p of s?.pending ?? []) renderInput(card, t, p);
		}
		thread.append(card);
	}
	sync();
}
function renderInput(card, t, p) {
	const form = el("form", null, "input-card");
	form.append(el("p", p.prompt || "The agent needs your input."));
	if (p.kind === "approval") {
		const controls = el("div", null, "controls");
		for (const decision of p.accepted_answers) {
			controls.append(
				button(
					decision === "approve" ? "Approve (may use credits)" : "Decline",
					() => answer(t, p, { kind: "approval", decision }),
					decision === "approve" ? "primary" : undefined,
				),
			);
		}
		form.append(controls);
	} else if (p.kind === "clarification") {
		for (const [i, q] of p.questions.entries()) {
			const field = el("fieldset");
			field.append(el("legend", q.text));
			for (const o of q.options) {
				const label = el("label"),
					opt = el("input");
				opt.type = q.multiple ? "checkbox" : "radio";
				opt.name = `option-${i}`;
				opt.value = o.id;
				label.append(
					opt,
					document.createTextNode(
						` ${o.label}${o.description ? ` · ${o.description}` : ""}`,
					),
				);
				field.append(label);
			}
			if (q.allow_text) {
				const input = el("input");
				input.placeholder = "Or type your answer";
				input.type = "text";
				input.name = `text-${i}`;
				input.maxLength = 2000;
				input.setAttribute("aria-label", `Your answer to: ${q.text}`);
				field.append(input);
			}
			form.append(field);
		}
		const submitButton = el("button", "Send answer", "primary");
		submitButton.disabled = busy;
		form.append(submitButton);
		form.addEventListener("submit", (e) => {
			e.preventDefault();
			const fields = new FormData(form);
			const answers = p.questions.map((q, i) => {
				const text = String(fields.get(`text-${i}`) ?? "").trim();
				return {
					question_id: q.id,
					selected_option_ids: fields.getAll(`option-${i}`),
					...(text ? { text } : {}),
				};
			});
			if (answers.some((a) => !a.text && !a.selected_option_ids.length)) {
				notice.textContent = "Answer each question before continuing.";
				return;
			}
			answer(t, p, { kind: "answers", answers });
		});
	}
	card.append(form);
}
function update(t, s) {
	if (t !== last()) return;
	if (
		settled.has(s.status) ||
		(t.answerRetry &&
			!s.stalled &&
			!s.pending.some((p) => p.id === t.answerRetry.input_request_id))
	)
		t.answerRetry = null;
	t.run = s;
	t.issue = t.answerRetry ? "Answer not confirmed. Retry to resume." : null;
	persist();
	render();
	if (s.pending.length || settled.has(s.status))
		requestAnimationFrame(() =>
			thread.lastElementChild?.scrollIntoView({ block: "end" }),
		);
}
function later(t) {
	clearTimeout(timer);
	if (
		t === last() &&
		!t.unavailable &&
		!settled.has(t.run?.status) &&
		!t.run?.pending?.length &&
		!t.run?.stalled
	)
		timer = setTimeout(() => poll(t), 1500);
}
async function poll(t) {
	if (t !== last() || !t.run?.id || busy) return;
	busy = true;
	sync();
	try {
		const s = await api(`runs/${encodeURIComponent(t.run.id)}`);
		update(t, s);
		later(t);
	} catch (e) {
		t.issue = e.message;
		t.unavailable = e.status === 404;
		if (t.unavailable) t.answerRetry = null;
		persist();
	} finally {
		busy = false;
		render();
	}
}
async function submit(t) {
	if (busy) return;
	busy = true;
	t.issue = null;
	render();
	try {
		update(
			t,
			await api("runs", {
				body: { prompt: t.prompt, previous: t.previous, cmd: t.cmd },
			}),
		);
		later(t);
	} catch (e) {
		t.issue = e.message;
		t.unavailable = [400, 404, 409, 415, 422].includes(e.status);
		persist();
	} finally {
		busy = false;
		render();
	}
}
function answer(t, p, answer) {
	sendAnswer(t, { cmd: crypto.randomUUID(), input_request_id: p.id, answer });
}
async function sendAnswer(t, body) {
	if (busy) return;
	busy = true;
	t.answerRetry = body;
	t.issue = null;
	notice.textContent = "";
	persist();
	render();
	try {
		const s = await api(`runs/${encodeURIComponent(t.run.id)}/answer`, {
			body,
		});
		if (!s.stalled) t.answerRetry = null;
		update(t, s);
		later(t);
	} catch (e) {
		t.issue = e.message;
		t.unavailable = e.status === 404;
		if ([400, 404, 409, 422].includes(e.status)) {
			t.answerRetry = null;
		}
		persist();
	} finally {
		busy = false;
		render();
	}
}
$("composer").addEventListener("submit", (e) => {
	e.preventDefault();
	if (!ready || lock()) return;
	if (!prompt.value.trim()) {
		notice.textContent = "Describe the image before generating.";
		return;
	}
	const t = {
		prompt: prompt.value.trim(),
		previous:
			last()?.run?.status === "completed" && !last()?.unavailable
				? last().run.id
				: null,
		cmd: crypto.randomUUID(),
	};
	turns.push(t);
	prompt.value = "";
	notice.textContent = "";
	persist();
	submit(t);
	requestAnimationFrame(() =>
		thread.lastElementChild?.scrollIntoView({ block: "end" }),
	);
});
$("sign-out").addEventListener("submit", () => {
	try {
		sessionStorage.removeItem(storageKey);
	} catch {}
});
$("new").addEventListener("click", () => {
	clearTimeout(timer);
	prompt.value = "";
	turns = [];
	persist();
	render();
	prompt.focus();
	notice.textContent = "";
});
for (const b of document.querySelectorAll("[data-prompt]"))
	b.addEventListener("click", () => {
		prompt.value = b.getAttribute("data-prompt");
		prompt.focus();
	});
const keyInput = $("fal-key");
let keyChange = false;
function setMode() {
	$("mode").textContent = demo
		? "Sample demo · no credits"
		: "Live · fal Agent";
}
function showKeyStatus(state) {
	$("api-settings").hidden = false;
	$("disconnect-key").hidden = !state.connected;
	$("key-badge").textContent = state.connected
		? "Key connected"
		: "Sample mode";
}
async function changeKey(action) {
	if (busy || keyChange || lock()) {
		$("key-status").textContent = "Finish the current image request first.";
		return;
	}
	keyChange = true;
	busy = true;
	sync();
	$("connect-key").disabled = true;
	$("disconnect-key").disabled = true;
	const payload =
		action === "connect" ? { action, key: keyInput.value.trim() } : { action };
	keyInput.value = "";
	try {
		const state = await api("settings", { body: payload });
		clearTimeout(timer);
		turns = [];
		persist();
		demo = !state.connected;
		setMode();
		showKeyStatus(state);
		$("key-status").textContent = state.connected
			? "Key connected. Try one image to check that your fal key and credit work."
			: "Key removed. You are back in sample mode.";
	} catch (e) {
		$("key-status").textContent = e.message;
	} finally {
		keyChange = false;
		busy = false;
		$("connect-key").disabled = false;
		$("disconnect-key").disabled = false;
		render();
	}
}
$("api-key-form").addEventListener("submit", (e) => {
	e.preventDefault();
	changeKey("connect");
});
$("disconnect-key").addEventListener("click", () => changeKey("disconnect"));
try {
	const config = await api("config");
	demo = config.demo;
	$("sign-out").hidden = !config.reviewerLogin;
	if (demo || location.protocol === "https:")
		api("settings")
			.then(showKeyStatus)
			.catch(() => {});
	if (config.resume) {
		if (last()?.cmd === config.resume.cmd)
			Object.assign(last(), config.resume, { unavailable: false, issue: null });
		else turns.push(config.resume);
		persist();
	}
	ready = true;
	$("mode").textContent = demo
		? "Sample demo · no credits"
		: "Live · fal Agent";
	const t = last();
	if (t?.answerRetry) t.issue = "Answer not confirmed. Retry to resume.";
	if (
		t?.run &&
		!t.unavailable &&
		!settled.has(t.run.status) &&
		(!t.answerRetry || !config.resume?.answerRetry)
	)
		poll(t);
	else if (t && !t.run && !t.unavailable)
		t.issue =
			"The page closed before the request was confirmed. Retry the same request.";
} catch {
	notice.textContent =
		"Could not connect to the server. Reload the page to retry.";
	$("mode").textContent = "Offline";
}
render();
