import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { downloadFile } from "../../src/utils/tools-manager.ts";

// A download is bounded by silence, not by its length: only a line that delivers nothing is given up.

let server: Server;
let folder: string;
let base: string;

beforeEach(async () => {
	folder = mkdtempSync(join(tmpdir(), "download-stall-"));
	server = createServer((request, response) => {
		if (request.url === "/never-answers") return;
		response.writeHead(200);
		let sent = 0;
		const timer = setInterval(() => {
			sent++;
			response.write("x");
			if (request.url === "/slow" && sent === 12) {
				clearInterval(timer);
				response.end();
			}
			if (request.url === "/stops" && sent === 2) clearInterval(timer);
		}, 100);
		response.on("close", () => clearInterval(timer));
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
	server.closeAllConnections();
	await new Promise((done) => server.close(done));
	rmSync(folder, { recursive: true, force: true });
});

test("a slow download that keeps delivering outlives the limit for silence", async () => {
	const started = Date.now();
	await downloadFile(`${base}/slow`, join(folder, "file"), 600);
	expect(Date.now() - started).toBeGreaterThan(900);
	expect(readFileSync(join(folder, "file"), "utf8")).toBe("x".repeat(12));
});

test.each(["/stops", "/never-answers"])("a line that falls silent is given up: %s", async (path) => {
	const started = Date.now();
	await expect(downloadFile(`${base}${path}`, join(folder, "file"), 400)).rejects.toThrow(/stalled/);
	expect(Date.now() - started).toBeLessThan(5000);
});
