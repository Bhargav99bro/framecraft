import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createProvider, snapshot, terminal } from "./agent.mjs";

const assets = new Map([
	["/", ["index.html", "text/html"]],
	["/app.js", ["app.js", "text/javascript"]],
	["/style.css", ["style.css", "text/css"]],
	["/sample.svg", ["sample.svg", "image/svg+xml"]],
]);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const error = (status, message) =>
	Object.assign(new Error(message), { httpStatus: status });
async function jsonBody(req) {
	if (req.headers["content-type"]?.split(";")[0] !== "application/json")
		throw error(415, "Expected JSON.");
	req.setEncoding("utf8");
	let data = "";
	for await (const chunk of req) {
		data += chunk;
		if (Buffer.byteLength(data) > 131_072)
			throw error(413, "That request is too long.");
	}
	try {
		const parsed = JSON.parse(data);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw 0;
		return parsed;
	} catch {
		throw error(400, "Invalid request.");
	}
}

function validAnswer(p, a) {
	if (!p || !a) return false;
	if (p.kind === "approval")
		return (
			a.kind === "approval" &&
			["approve", "reject"].includes(a.decision) &&
			p.accepted_answers.includes(a.decision)
		);
	if (
		p.kind !== "clarification" ||
		a.kind !== "answers" ||
		!Array.isArray(a.answers) ||
		a.answers.length !== p.questions.length ||
		!a.answers.length ||
		a.answers.length > 20
	)
		return false;
	return p.questions.every((q) => {
		const entry = a.answers.find((v) => v?.question_id === q.id);
		if (!entry) return false;
		const { selected_option_ids: ids = [], text = "" } = entry;
		return (
			Array.isArray(ids) &&
			ids.length <= (q.multiple ? 20 : 1) &&
			new Set(ids).size === ids.length &&
			ids.every((id) => q.options.some((o) => o.id === id)) &&
			typeof text === "string" &&
			text.length <= 2000 &&
			(q.allow_text || entry.text === undefined) &&
			!!(ids.length || text.trim())
		);
	});
}
/** @param {{origin:string,user?:string,password?:string}|undefined} reviewer */
function reviewerGate(reviewer) {
	if (!reviewer) return null;
	const origin = new URL(reviewer.origin);
	if (origin.protocol !== "https:" || origin.origin !== reviewer.origin)
		throw new Error("PUBLIC_ORIGIN must be an HTTPS origin without a path.");
	if (
		!/^[A-Za-z0-9_.-]{1,48}$/.test(reviewer.user ?? "") ||
		!reviewer.password ||
		reviewer.password.length < 16
	)
		throw new Error(
			"Set REVIEWER_USER and a unique REVIEWER_PASSWORD of at least 16 characters.",
		);
	const digest = (value) => createHash("sha256").update(value).digest();
	const expected = digest(Buffer.from(reviewer.user + ":" + reviewer.password));
	return {
		host: origin.host,
		origin: origin.origin,
		verify(username, password) {
			return (
				/^[A-Za-z0-9_.-]{1,48}$/.test(username) &&
				typeof password === "string" &&
				password.length <= 256 &&
				timingSafeEqual(
					digest(Buffer.from(username + ":" + password)),
					expected,
				)
			);
		},
	};
}

const authorizedReviewer = Symbol("authorizedReviewer");
async function loginBody(req) {
	if (
		req.headers["content-type"]?.split(";")[0] !==
		"application/x-www-form-urlencoded"
	)
		throw error(415, "Expected a sign-in form.");
	let body = "";
	req.setEncoding("utf8");
	for await (const part of req) {
		body += part;
		if (Buffer.byteLength(body) > 4096)
			throw error(413, "Sign-in form is too long.");
	}
	return new URLSearchParams(body);
}
/** @param {{demo?:boolean,key?:string,provider?:any,reviewer?:{origin:string,user?:string,password?:string},maxRuns?:number,reviewerKeySessions?:boolean}} options */
export function app(options = {}) {
	const {
		demo = false,
		key,
		provider = createProvider({ demo, key }),
		reviewer = undefined,
		maxRuns = Infinity,
		reviewerKeySessions = !!reviewer && demo,
	} = options;
	// Index all answer commands for replay and only the unresolved one per run.
	const answerCommands = new Map();
	const answers = new Map();
	const createCommands = new Map();
	const snapshots = new Map();
	const starts = [];
	const gate = reviewerGate(reviewer);
	const keySettings = !!gate && reviewerKeySessions;
	const loginSessions = new Map();
	const loginCookie = "__Host-framecraft-login";
	const formCookie = "__Host-framecraft-form";
	const loginSeconds = 14400;
	const loginAttempts = [];
	const findLogin = (req) =>
		req.headers.cookie?.match(
			/(?:^|;\s*)__Host-framecraft-login=([a-f0-9]{64})(?:;|$)/,
		)?.[1];
	const cookieValue = (name, value, maxAge) =>
		name +
		"=" +
		value +
		"; Path=/; Max-Age=" +
		maxAge +
		"; Secure; HttpOnly; SameSite=Strict";
	const sessionCookie = "__Host-framecraft-review";
	const sessionSeconds = 3600;
	const reviewSessions = new Map();
	let lastCleanup = 0;
	const tokenFor = (req) =>
		req.headers.cookie?.match(
			/(?:^|;\s*)__Host-framecraft-review=([a-f0-9]{64})(?:;|$)/,
		)?.[1];
	function prune(now) {
		if (now - lastCleanup < 30000) return;
		for (const [token, session] of reviewSessions) {
			if (session.expires <= now) reviewSessions.delete(token);
		}
		lastCleanup = now;
	}
	function newReviewSession(req, res, sessionKey) {
		const now = Date.now();
		prune(now);
		if (reviewSessions.size >= 40)
			throw error(
				429,
				"Too many reviewer sessions. Try again after one expires.",
			);
		const token = randomBytes(32).toString("hex");
		const child = app({
			demo: !sessionKey,
			key: sessionKey,
			reviewer,
			maxRuns: sessionKey ? 6 : 12,
			reviewerKeySessions: false,
		});
		const session = {
			child,
			auth: req[authorizedReviewer],
			live: !!sessionKey,
			expires: now + sessionSeconds * 1000,
		};
		reviewSessions.set(token, session);
		setTimeout(
			() => reviewSessions.delete(token),
			sessionSeconds * 1000,
		).unref();
		res.setHeader(
			"Set-Cookie",
			sessionCookie +
				"=" +
				token +
				"; Path=/; Max-Age=" +
				sessionSeconds +
				"; Secure; HttpOnly; SameSite=Strict",
		);
		return session;
	}
	let totalStarts = 0;

	// One shared workspace per server instance; hosted mode requires reviewer login.
	const owned = new Set();
	const requests = new Map();
	let active;
	let creating = false;
	const present = (r) => {
		const data = snapshot(r);
		if (demo) for (const item of data.media) item.url = "/sample.svg";
		snapshots.set(r.id, data);
		return data;
	};

	// A read started before an answer must never replace the newer snapshot.
	async function retrieve(id) {
		const before = snapshots.get(id);
		const saved = answers.get(id);
		if (saved?.flight) return saved.flight;
		const response = await provider.get(id);
		const current = snapshots.get(id);
		if (before !== current || answers.get(id)?.flight) return current;
		const data = present(response);
		if (
			saved &&
			!data.stalled &&
			!data.pending.some((p) => p.id === saved.body.input_request_id)
		) {
			saved.done = true;
			answers.delete(id);
		}
		return data;
	}
	async function send(id, body) {
		const { cmd, input_request_id, answer } = body;
		const signature = JSON.stringify(body);
		let record = answerCommands.get(cmd);
		if (
			createCommands.has(cmd) ||
			(record && (record.id !== id || record.signature !== signature))
		)
			throw error(409, "This command belongs to a different request.");
		if (record?.done) return snapshots.get(id);
		if (record?.flight) return record.flight;
		if (record?.rejected) throw error(409, "Refresh the run before answering.");
		const pending = snapshots
			.get(id)
			?.pending.find((p) => p.id === input_request_id);
		if (!record) {
			if (answers.has(id))
				throw error(409, "An answer is awaiting confirmation.");
			if (active !== id || !pending || terminal.has(snapshots.get(id).status))
				throw error(409, "Refresh the question before answering.");
			if (!validAnswer(pending, answer))
				throw error(400, "Check your selections and answer each question.");
			record = { id, signature, body };
			answerCommands.set(cmd, record);
			answers.set(id, record);
		}
		// Reserve before awaiting fal. Concurrent identical posts share this promise.
		record.flight = Promise.resolve()
			.then(() => provider.answer(id, { input_request_id, answer }, cmd))
			.then((response) => {
				const data = present(response);
				if (!data.stalled) {
					record.done = true;
					answers.delete(id);
				}
				return data;
			})
			.catch((err) => {
				if (
					[400, 404, 409, 422].includes(
						err.httpStatus ?? err.status ?? err.statusCode,
					)
				) {
					record.rejected = true;
					answers.delete(id);
				}
				throw err;
			})
			.finally(() => {
				record.flight = null;
			});
		return record.flight;
	}
	return createServer(async (req, res) => {
		const json = (status, body) => {
			res.writeHead(status, {
				"Content-Type": "application/json",
				"Cache-Control": "no-store",
			});
			res.end(JSON.stringify(body));
		};
		res.setHeader("X-Content-Type-Options", "nosniff");
		res.setHeader("Referrer-Policy", "no-referrer");
		res.setHeader(
			"Content-Security-Policy",
			"default-src 'self'; img-src 'self' https:; media-src https:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
		);
		try {
			const { pathname, searchParams } = new URL(req.url, "http://localhost");
			if (gate) {
				if (req.headers.host !== gate.host)
					throw error(403, "Open the configured reviewer URL.");
				res.setHeader("X-Robots-Tag", "noindex, nofollow");
				const redirect = (target, status = 303) => {
					res.writeHead(status, {
						Location: target,
						"Cache-Control": "no-store",
					});
					return res.end();
				};
				const login = findLogin(req);
				const verified =
					req[authorizedReviewer] ??
					(login && (loginSessions.get(login) ?? 0) > Date.now()
						? login
						: null);
				if (req.method === "GET" && pathname === "/login") {
					if (verified) return redirect("/", 302);
					const reason = searchParams.get("error");
					const explanation =
						reason === "invalid"
							? '<p class="login-error" role="alert">That ID or password did not match. Check the details and try again.</p>'
							: reason === "wait"
								? '<p class="login-error" role="alert">Too many attempts. Wait one minute and try again.</p>'
								: "";
					const nonce = randomBytes(32).toString("hex");
					res.setHeader("Set-Cookie", cookieValue(formCookie, nonce, 600));
					const html = await readFile(
						new URL("./public/login.html", import.meta.url),
						"utf8",
					);
					res.writeHead(200, {
						"Content-Type": "text/html; charset=utf-8",
						"Cache-Control": "no-store",
					});
					return res.end(
						html
							.replace("<!-- SIGN_IN_MESSAGE -->", explanation)
							.replace("SIGN_IN_NONCE", nonce),
					);
				}
				if (req.method === "POST" && pathname === "/login") {
					const source = req.headers.origin;
					if (
						req.headers["sec-fetch-site"] === "cross-site" ||
						(source && source !== "null" && source !== gate.origin)
					)
						throw error(403, "Sign in from this page only.");
					const now = Date.now();
					while (loginAttempts.length && loginAttempts[0] < now - 60000)
						loginAttempts.shift();
					if (loginAttempts.length >= 24) return redirect("/login?error=wait");
					const fields = await loginBody(req);
					const nonce = req.headers.cookie?.match(
						/(?:^|;\s*)__Host-framecraft-form=([a-f0-9]{64})(?:;|$)/,
					)?.[1];
					if (!nonce || fields.get("form_nonce") !== nonce)
						throw error(403, "Reload the sign-in page and try again.");
					if (
						!gate.verify(
							fields.get("username") ?? "",
							fields.get("password") ?? "",
						)
					) {
						loginAttempts.push(now);
						return redirect("/login?error=invalid");
					}
					if (loginSessions.size >= 128)
						throw error(429, "Too many active sign-ins. Try again later.");
					if (login) {
						loginSessions.delete(login);
						for (const [token, entry] of reviewSessions)
							if (entry.auth === login) reviewSessions.delete(token);
					}
					const token = randomBytes(32).toString("hex");
					loginSessions.set(token, now + loginSeconds * 1000);
					setTimeout(
						() => loginSessions.delete(token),
						loginSeconds * 1000,
					).unref();
					res.setHeader("Set-Cookie", [
						cookieValue(loginCookie, token, loginSeconds),
						cookieValue(formCookie, "", 0),
						cookieValue(sessionCookie, "", 0),
					]);
					return redirect("/");
				}
				if (req.method === "POST" && pathname === "/logout") {
					const source = req.headers.origin;
					if (
						req.headers["sec-fetch-site"] === "cross-site" ||
						(source && source !== "null" && source !== gate.origin)
					)
						throw error(403, "Sign out from this page only.");
					if (verified) {
						loginSessions.delete(verified);
						for (const [token, entry] of reviewSessions)
							if (entry.auth === verified) reviewSessions.delete(token);
					}
					res.setHeader("Set-Cookie", [
						cookieValue(loginCookie, "", 0),
						cookieValue(sessionCookie, "", 0),
					]);
					return redirect("/login");
				}
				if (!verified && !(req.method === "GET" && pathname === "/style.css")) {
					if (req.method === "GET" && !pathname.startsWith("/api/"))
						return redirect("/login", 302);
					return json(401, {
						error: "Reviewer sign-in is required. Reload the page to sign in.",
					});
				}
				if (verified) req[authorizedReviewer] = verified;
			} else if (
				!/^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(
					req.headers.host ?? "",
				)
			) {
				throw error(403, "Use the local address printed by the server.");
			}
			const asset = assets.get(pathname);
			if (req.method === "GET" && asset) {
				const [file, type] = asset;
				const bytes = await readFile(
					new URL(`./public/${file}`, import.meta.url),
				);
				res.writeHead(200, {
					"Content-Type": type,
					"Cache-Control": "no-store",
				});
				return res.end(bytes);
			}
			if (
				req.headers["sec-fetch-site"] === "cross-site" ||
				(req.headers.origin &&
					req.headers.origin !== (gate?.origin ?? "http://" + req.headers.host))
			)
				throw error(403, "Open requests from this app only.");
			if (
				keySettings &&
				(pathname === "/api/settings" ||
					pathname === "/api/config" ||
					pathname.startsWith("/api/runs"))
			) {
				const token = tokenFor(req);
				let session = token ? reviewSessions.get(token) : null;
				if (
					session &&
					(session.expires <= Date.now() ||
						session.auth !== req[authorizedReviewer])
				) {
					reviewSessions.delete(token);
					session = null;
				}
				if (pathname === "/api/settings") {
					if (req.method === "GET")
						return json(200, {
							connected: !!session?.live,
							expiresAt: session?.live ? session.expires : null,
						});
					if (req.method !== "POST") throw error(405, "Method not allowed.");
					if (req.headers.origin !== gate.origin)
						throw error(403, "Change settings from this page only.");
					const body = await jsonBody(req);
					const keyValue = typeof body.key === "string" ? body.key.trim() : "";
					if (
						body.action !== "disconnect" &&
						(body.action !== "connect" ||
							!/^[A-Za-z0-9:_-]{20,256}$/.test(keyValue))
					) {
						throw error(
							400,
							"Paste a valid fal API key. Do not include spaces or quotes.",
						);
					}
					if (token) reviewSessions.delete(token);
					session = newReviewSession(
						req,
						res,
						body.action === "connect" ? keyValue : undefined,
					);
					return json(200, {
						connected: session.live,
						expiresAt: session.live ? session.expires : null,
					});
				}
				if (!session && req.method === "GET" && pathname === "/api/config")
					session = newReviewSession(req, res, undefined);
				if (!session)
					throw error(
						409,
						"This session expired. Reload the page and reconnect your key if needed.",
					);
				session.child.emit("request", req, res);
				return;
			}
			if (req.method === "GET" && pathname === "/api/config") {
				const current = active && snapshots.get(active);
				const resume =
					current && !terminal.has(current.status)
						? [...requests.entries()].find(([, v]) => v.id === active)
						: null;
				return json(200, {
					demo,
					reviewerLogin: !!gate,
					resume: resume
						? {
								cmd: resume[0],
								prompt: resume[1].prompt,
								run: current,
								answerRetry: answers.get(active)?.body,
							}
						: null,
				});
			}
			if (req.method === "POST" && pathname === "/api/runs") {
				const { prompt, previous = null, cmd } = await jsonBody(req);
				if (
					typeof prompt !== "string" ||
					!prompt.trim() ||
					prompt.length > 1500 ||
					typeof cmd !== "string" ||
					!uuid.test(cmd)
				)
					throw error(400, "Enter a creative brief of 1–1,500 characters.");
				const prior = createCommands.get(cmd);
				if (
					answerCommands.has(cmd) ||
					(prior && (prior.prompt !== prompt || prior.previous !== previous))
				)
					throw error(409, "This retry changed the original request.");
				const existing = requests.get(cmd);
				if (existing) return json(200, await retrieve(existing.id));
				if (previous !== null && !owned.has(previous))
					throw error(404, "Earlier run not found. Start a new chat.");
				if (creating) throw error(409, "Another request is being sent.");
				creating = true;
				try {
					if (
						active &&
						!terminal.has(snapshots.get(active)?.status) &&
						!terminal.has((await retrieve(active)).status)
					)
						throw error(409, "Finish the current run before starting another.");
					if (previous && snapshots.get(previous)?.status !== "completed")
						throw error(409, "Choose a completed image to refine.");
					while (starts.length && starts[0] < Date.now() - 60000)
						starts.shift();
					if (starts.length >= 10)
						throw error(429, "Too many new briefs. Wait a minute and retry.");
					if (totalStarts >= maxRuns)
						throw error(
							429,
							"This reviewer instance has reached its image-run limit.",
						);
					totalStarts++;
					starts.push(Date.now());
					createCommands.set(cmd, { prompt, previous });
					const sourceImage = snapshots
						.get(previous)
						?.media.find((m) => m.mime.startsWith("image/"));
					const r = await provider.create(
						prompt.trim(),
						previous,
						cmd,
						sourceImage?.artifactId,
						sourceImage?.url,
					);
					owned.add(r.id);
					active = r.id;
					requests.set(cmd, { id: r.id, prompt, previous });
					return json(201, present(r));
				} finally {
					creating = false;
				}
			}
			const match = /^\/api\/runs\/([A-Za-z0-9_-]{1,160})(\/answer)?$/.exec(
				pathname,
			);
			if (match && owned.has(match[1])) {
				const [, id, answer] = match;
				if (req.method === "GET" && !answer)
					return json(200, await retrieve(id));
				if (req.method === "POST" && answer) {
					const { cmd, input_request_id, answer } = await jsonBody(req);
					if (
						typeof cmd !== "string" ||
						!uuid.test(cmd) ||
						typeof input_request_id !== "string" ||
						!["answers", "approval"].includes(answer?.kind)
					)
						throw error(400, "That answer is not valid.");
					return json(200, await send(id, { cmd, input_request_id, answer }));
				}
			}
			return json(404, {
				error:
					"Run or page not found. If the server restarted, start a new chat.",
			});
		} catch (e) {
			const upstream = e.status ?? e.statusCode;
			if (upstream === 404 && active && req.url.includes(`/${active}`))
				active = undefined;
			if (
				["AbortError", "TimeoutError"].includes(e.name) ||
				["AbortError", "TimeoutError"].includes(e.cause?.name) ||
				[408, 504].includes(upstream)
			)
				return json(504, {
					error: "fal timed out. Retry the same request to check its state.",
				});
			if (e.httpStatus) return json(e.httpStatus, { error: e.message });
			const reason = {
				400: "fal rejected this input. Check your brief or answer.",
				401: "The fal key was rejected. Verify it in your local .env.",
				402: "fal did not accept billing for this run. Check your credits.",
				403: /account is locked/i.test(
					e.cause?.body?.error?.message ?? e.message,
				)
					? "Your fal account is locked. Check the account status and balance in the fal dashboard."
					: "fal denied access. Check the AGENT key preset and account permissions.",
				404: "This response is no longer available.",
				409: "The run changed. Refresh its status before sending another answer.",
				422: "fal rejected that request. Check the prompt or current question.",
				429: "fal is rate-limiting requests. Wait a moment and retry.",
			}[upstream];
			return json(reason ? upstream : 502, {
				error:
					reason ??
					"Could not reach fal or confirm the result. Retry the same request.",
			});
		}
	});
}
if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	const demo = process.env.DEMO_MODE === "1";
	const port = Number(process.env.PORT ?? 4173);
	const origin = process.env.PUBLIC_ORIGIN;
	const reviewer = origin
		? {
				origin,
				user: process.env.REVIEWER_USER,
				password: process.env.REVIEWER_PASSWORD,
			}
		: undefined;
	const maxRuns = reviewer && !demo ? 6 : Infinity;
	if (reviewer && !demo && process.env.ENABLE_HOSTED_LIVE !== "1")
		throw new Error(
			"Hosted live mode is disabled. Use DEMO_MODE=1 unless fal review access is confirmed.",
		);
	if (!demo && !process.env.FAL_KEY) {
		console.error(
			"Missing FAL_KEY. Copy .env.example to .env for demo mode, or configure an AGENT-preset key for live mode.",
		);
		process.exitCode = 1;
	} else {
		app({ demo, key: process.env.FAL_KEY, reviewer, maxRuns }).listen(
			port,
			reviewer ? "0.0.0.0" : "127.0.0.1",
			() => {
				console.log(
					"Framecraft at " +
						(origin ?? "http://127.0.0.1:" + port) +
						" (" +
						(demo ? "sample demo" : "live fal Agent") +
						")",
				);
			},
		);
	}
}
