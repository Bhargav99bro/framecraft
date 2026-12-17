import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { app } from "../server.mjs";

const origin = "https://review.example";
const user = "reviewer";
const password = "fixture-password-123456";
const fake = "fixture-fal-key-that-will-not-be-used";
async function setup(t) {
	const server = app({
		demo: true,
		reviewer: { origin, user, password },
	}).listen(0, "127.0.0.1");
	t.after(() => server.close());
	await once(server, "listening");
	let loginCookie;
	const call = (path, opts = {}) =>
		new Promise((resolve, reject) => {
			const body =
				opts.form ?? (opts.body ? JSON.stringify(opts.body) : undefined);
			const req = request(
				{
					hostname: "127.0.0.1",
					port: server.address().port,
					path,
					method: body ? "POST" : "GET",
					headers: {
						Host: "review.example",
						...(opts.formCookie ? { Cookie: opts.formCookie } : {}),
						...(opts.noAuth
							? {}
							: {
									Cookie: [loginCookie, opts.cookie].filter(Boolean).join("; "),
								}),

						...(body
							? {
									"Content-Type": opts.form
										? "application/x-www-form-urlencoded"
										: "application/json",
									...(opts.noOrigin ? {} : { Origin: opts.origin ?? origin }),
								}
							: {}),
					},
				},
				(res) => {
					let text = "";
					res.setEncoding("utf8");
					res.on("data", (part) => (text += part));
					res.on("end", () =>
						resolve({
							status: res.statusCode,
							headers: res.headers,
							text,
							data:
								text &&
								res.headers["content-type"]?.includes("application/json")
									? JSON.parse(text)
									: null,
						}),
					);
				},
			);
			req.on("error", reject);
			req.end(body);
		});
	const loginForm = await call("/login", { noAuth: true });
	const formCookie = loginForm.headers["set-cookie"][0].split(";")[0];
	const signed = await call("/login", {
		formCookie,
		noAuth: true,
		form: new URLSearchParams({
			username: user,
			password,
			form_nonce: formCookie.split("=")[1],
		}).toString(),
	});
	assert.equal(signed.status, 303);
	loginCookie = signed.headers["set-cookie"][0].split(";")[0];
	return call;
}
const cookie = (r) => r.headers["set-cookie"][0].split(";")[0];

test("reviewer key is private, isolated, rotatable and removable", async (t) => {
	const call = await setup(t);
	const begin = await call("/api/config");
	const a = cookie(begin);
	assert.equal(begin.data.demo, true);
	assert.match(
		begin.headers["set-cookie"][0],
		/Secure; HttpOnly; SameSite=Strict/,
	);
	const denied = await call("/api/settings", {
		noAuth: true,
		body: { action: "connect", key: fake },
	});
	assert.equal(denied.status, 401);
	const foreign = await call("/api/settings", {
		body: { action: "connect", key: fake },
		origin: "https://other.example",
		cookie: a,
	});
	assert.equal(foreign.status, 403);
	const missingOrigin = await call("/api/settings", {
		body: { action: "connect", key: fake },
		noOrigin: true,
		cookie: a,
	});
	assert.equal(missingOrigin.status, 403);
	const invalid = await call("/api/settings", {
		body: { action: "connect", key: "bad" },
		cookie: a,
	});
	assert.equal(invalid.status, 400);
	const saved = await call("/api/settings", {
		body: { action: "connect", key: fake },
		cookie: a,
	});
	assert.equal(saved.status, 200);
	assert.equal(saved.data.connected, true);
	assert.ok(saved.data.expiresAt > Date.now());
	assert.ok(!saved.text.includes(fake));
	const b = cookie(saved);
	assert.notEqual(a, b);
	assert.ok(!b.includes(fake));
	assert.equal((await call("/api/config", { cookie: b })).data.demo, false);
	assert.equal((await call("/api/config", { cookie: a })).data.demo, true);
	assert.equal((await call("/api/settings")).data.connected, false);
	const disconnected = await call("/api/settings", {
		body: { action: "disconnect" },
		cookie: b,
	});
	assert.equal(disconnected.data.connected, false);
	assert.equal(
		(await call("/api/settings", { cookie: b })).data.connected,
		false,
	);
	assert.equal(
		(await call("/api/config", { cookie: cookie(disconnected) })).data.demo,
		true,
	);
});

test("sample prompts and run IDs are isolated between separate reviewer sessions", async (t) => {
	const call = await setup(t);
	const a = cookie(await call("/api/config"));
	const b = cookie(await call("/api/config"));
	const run = await call("/api/runs", {
		cookie: a,
		body: { prompt: "private fixture prompt", cmd: randomUUID() },
	});
	assert.equal(run.status, 201);
	assert.equal((await call("/api/config", { cookie: b })).data.resume, null);
	assert.equal(
		(await call("/api/runs/" + run.data.id, { cookie: b })).status,
		404,
	);
	assert.equal(
		(await call("/api/runs/" + run.data.id, { cookie: a })).status,
		200,
	);
});
