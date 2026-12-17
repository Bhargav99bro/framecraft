import { mkdir, copyFile } from "node:fs/promises";
await mkdir("dist/public", { recursive: true });
for (const file of [
	"server.mjs",
	"agent.mjs",
	"public/app.js",
	"public/index.html",
	"public/login.html",
	"public/style.css",
	"public/sample.svg",
]) {
	await copyFile(file, `dist/${file}`);
}
