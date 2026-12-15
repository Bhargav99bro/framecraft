import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { app } from "../dist/server.mjs";
import { once } from "node:events";
const server = app({ demo: true }).listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
	browser = await chromium.launch({
		channel: process.env.BROWSER_CHANNEL || "chrome",
		headless: true,
	});
	const url = `http://127.0.0.1:${server.address().port}`;
	const page = await browser.newPage();
	page.setDefaultTimeout(9000);
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	const click = (name) => page.getByRole("button", { name }).click();
	const check = async () =>
		assert.equal(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
			true,
		);
	for (const width of [1440, 768, 390, 320]) {
		await page.setViewportSize({ width, height: width === 320 ? 640 : 850 });
		await page.goto(url);
		await page.getByText(/Sample demo/).waitFor();
		await check();
		if (process.env.SHOTS)
			await page.screenshot({
				path: `${process.env.SHOTS}/${width}.png`,
				fullPage: true,
			});
	}
	await click("Travel poster");
	await click("Generate");
	await page.getByText("Queued").waitFor();
	await page.reload();
	await page.getByText("Open sample image").waitFor();
	assert.ok(
		await page
			.locator("figure img")
			.evaluate((img) => img.complete && img.naturalWidth > 0),
	);
	await check();
	await page.fill("textarea", "Make the light warmer");
	await click("Generate");
	await page.getByText("Open sample image").nth(1).waitFor();
	await click("New chat");
	await click("Surprise me");
	await click("Generate");
	await click("Send answer");
	await page.getByText("Answer each question before continuing.").waitFor();
	await page.reload();
	await page.getByLabel("Cool and quiet").waitFor();
	assert.equal(await page.locator(".turn").count(), 1);
	await page.close();
	const resumed = await browser.newPage({
		viewport: { width: 390, height: 844 },
	});
	resumed.setDefaultTimeout(9000);
	await resumed.goto(url);
	await resumed.getByLabel("Cool and quiet").check();
	await resumed.getByText("Send answer").click();
	await resumed.getByText("Open sample image").waitFor();
	const approvalPage = await browser.newPage();
	approvalPage.setDefaultTimeout(7000);
	let submits = 0;
	let firstCommand;
	const snapshot = {
		id: "r",
		status: "in_progress",
		media: [],
		pending: [
			{
				id: "q",
				kind: "approval",
				prompt: "Allow this run?",
				accepted_answers: ["approve", "reject"],
			},
		],
	};
	await approvalPage.route("**/api/runs", (route) =>
		route.fulfill({ json: snapshot }),
	);
	await approvalPage.route("**/api/runs/r/answer", (route) => {
		const payload = route.request().postDataJSON();
		assert.equal(payload.answer.decision, "reject");
		if (firstCommand) assert.equal(firstCommand, payload.cmd);
		firstCommand = payload.cmd;
		if (++submits === 1)
			return route.fulfill({
				status: 429,
				json: { error: "Wait a moment and retry." },
			});
		return route.fulfill({
			json: { ...snapshot, pending: [], status: "completed" },
		});
	});
	await approvalPage.goto(url);
	await approvalPage.getByText("Product photo").click();
	await approvalPage.getByText("Generate").click();
	await approvalPage.getByText("Decline").click();
	await approvalPage.getByText("Wait a moment and retry.").waitFor();
	await approvalPage.route("**/api/runs/r", (route) =>
		route.fulfill({ json: snapshot }),
	);
	await approvalPage.reload();
	await approvalPage.getByText("Retry answer").click();
	await approvalPage.getByText(/No image was returned/).waitFor();
	assert.equal(submits, 2);
	console.log(
		"PASS simulated approval decline, rate limit retry and empty result",
	);
	assert.deepEqual(errors, []);
	console.log(
		"PASS four widths, queued reload, preview, follow-up, new chat, validation and fresh-tab answer",
	);
} finally {
	await browser?.close();
	server.closeAllConnections();
	server.close();
}
