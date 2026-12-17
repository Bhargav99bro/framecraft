import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { app } from "../server.mjs";

const origin = "https://review.example";
const user = "reviewer";
const password = "only-for-the-test-123";
const auth = "Basic " + Buffer.from(user + ":" + password).toString("base64");

test("reviewer login protects the app and API; cross-site requests stay blocked", async (t) => {
	const server = app({
		demo: true,
		reviewer: { origin, user, password },
	}).listen(0, "127.0.0.1");
	t.after(() => server.close());
	await once(server, "listening");
	function status(path, headers = {}) {
		return new Promise((resolve, reject) => {
			const req = request(
				{
					port: server.address().port,
					hostname: "127.0.0.1",
					path,
					headers: { Host: "review.example", ...headers },
				},
				(res) => {
					res.resume();
					resolve(res.statusCode);
				},
			);
			req.on("error", reject);
			req.end();
		});
	}
	assert.equal(await status("/"), 401);
	assert.equal(
		await status("/api/config", { Authorization: "Basic d3Jvbmc=" }),
		401,
	);
	assert.equal(
		await status("/api/config", {
			Authorization: auth,
			Origin: "https://other.example",
		}),
		403,
	);
	assert.equal(
		await status("/api/config", { Authorization: auth, Host: "other.example" }),
		403,
	);
	assert.equal(
		await status("/api/config", { Authorization: auth, Origin: origin }),
		200,
	);
	assert.equal(await status("/", { Authorization: auth }), 200);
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
