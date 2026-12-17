import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { app } from "../server.mjs";
const origin = "https://review.example";
const user = "reviewer";
const password = "fixture-only-password-123";

test("web sign-in protects the studio and API, sets a private cookie, and signs out", async (t) => {
	const server = app({
		demo: true,
		reviewer: { origin, user, password },
	}).listen(0, "127.0.0.1");
	t.after(() => server.close());
	await once(server, "listening");
	function call(path, opts = {}) {
		return new Promise((resolve, reject) => {
			const req = request(
				{
					port: server.address().port,
					hostname: "127.0.0.1",
					path,
					method: opts.method ?? "GET",
					headers: {
						Host: opts.host ?? "review.example",
						...(opts.cookie ? { Cookie: opts.cookie } : {}),
						...(opts.origin ? { Origin: opts.origin } : {}),
						...(opts.body
							? { "Content-Type": "application/x-www-form-urlencoded" }
							: {}),
					},
				},
				(res) => {
					let text = "";
					res.setEncoding("utf8");
					res.on("data", (chunk) => (text += chunk));
					res.on("end", () =>
						resolve({ status: res.statusCode, headers: res.headers, text }),
					);
				},
			);
			req.on("error", reject);
			req.end(opts.body);
		});
	}
	const root = await call("/");
	assert.equal(root.status, 302);
	assert.equal(root.headers.location, "/login");
	const form = await call("/login");
	assert.equal(form.status, 200);
	assert.match(form.text, /Sign in to Framecraft/);
	assert.match(form.text, /type="password"/);
	assert.ok(!form.text.includes(password));
	const deniedApi = await call("/api/config");
	assert.equal(deniedApi.status, 401);
	assert.equal(deniedApi.headers["www-authenticate"], undefined);
	const cookieForm = form.headers["set-cookie"][0].split(";")[0];
	const nonce = form.text.match(/name="form_nonce" value="([a-f0-9]{64})"/)[1];
	const body = new URLSearchParams({
		username: user,
		password,
		form_nonce: nonce,
	}).toString();
	assert.equal(
		(await call("/login", { method: "POST", origin, body })).status,
		403,
	);
	const deniedCrossSite = await call("/login", {
		method: "POST",
		origin: "https://other.example",
		body,
	});
	assert.equal(deniedCrossSite.status, 403);
	const bad = await call("/login", {
		method: "POST",
		origin,
		cookie: cookieForm,
		body: "username=reviewer&password=wrong&form_nonce=" + nonce,
	});
	assert.equal(bad.headers.location, "/login?error=invalid");
	const success = await call("/login", {
		method: "POST",
		cookie: cookieForm,
		body,
	});
	assert.equal(success.status, 303);
	const set = success.headers["set-cookie"][0];
	assert.match(set, /__Host-framecraft-login=/);
	assert.match(set, /Secure; HttpOnly; SameSite=Strict/);
	assert.ok(!set.includes(password));
	const cookie = set.split(";")[0];
	assert.equal((await call("/", { cookie })).status, 200);
	assert.equal((await call("/api/config", { cookie, origin })).status, 200);
	assert.equal(
		(await call("/api/config", { cookie, origin: "https://other.example" }))
			.status,
		403,
	);
	assert.equal(
		(await call("/api/config", { cookie, host: "other.example" })).status,
		403,
	);
	const logout = await call("/logout", { method: "POST", origin, cookie });
	assert.equal(logout.headers.location, "/login");
	assert.equal((await call("/api/config", { cookie })).status, 401);
});

test("invalid reviewer HTTPS and short reviewer passwords are refused at startup", () => {
	assert.throws(
		() =>
			app({
				demo: true,
				reviewer: { origin: "http://review.example", user, password },
			}),
		/HTTPS/,
	);
	assert.throws(
		() => app({ demo: true, reviewer: { origin, user, password: "short" } }),
		/16 characters/,
	);
});
