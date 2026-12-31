import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replaceFile, replaceFileFs, replaceLinkedFile } from "../src/utils/replace-file.ts";

describe.skipIf(process.platform === "win32")("replaceFile", () => {
	let dir: string;

	beforeEach(() => {
		dir = realpathSync(mkdtempSync(join(tmpdir(), "replace-file-")));
	});
	afterEach(() => {
		vi.restoreAllMocks();
		rmSync(dir, { recursive: true, force: true });
	});

	it("creates a file with the given mode and leaves nothing else behind", () => {
		const path = join(dir, "new.json");
		replaceFile(path, ["a", "b"], { mode: 0o600 });

		expect(readFileSync(path, "utf8")).toBe("ab");
		expect(statSync(path).mode & 0o777).toBe(0o600);
		expect(readdirSync(dir)).toEqual(["new.json"]);
	});

	it("replaces an existing file by a new one with the same mode", () => {
		const path = join(dir, "file.json");
		writeFileSync(path, "old");
		chmodSync(path, 0o640);
		const before = statSync(path).ino;

		replaceFile(path, ["new"], { mode: 0o600 });

		expect(readFileSync(path, "utf8")).toBe("new");
		expect(statSync(path).mode & 0o777).toBe(0o640);
		expect(statSync(path).ino).not.toBe(before);
	});

	it.skipIf(process.getuid?.() === 0)("refuses a read-only file", () => {
		const path = join(dir, "file.json");
		writeFileSync(path, "old", { mode: 0o400 });

		expect(() => replaceFile(path, ["new"])).toThrow(/EACCES/);

		expect(readFileSync(path, "utf8")).toBe("old");
		expect(readdirSync(dir)).toEqual(["file.json"]);
	});

	it("keeps the old content when writing fails halfway", () => {
		const path = join(dir, "file.json");
		writeFileSync(path, "old content");
		function* chunks() {
			yield "first line\n";
			throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
		}

		expect(() => replaceFile(path, chunks())).toThrow("ENOSPC");

		expect(readFileSync(path, "utf8")).toBe("old content");
		expect(readdirSync(dir)).toEqual(["file.json"]);
	});

	it("keeps the old content when the rename fails", () => {
		const path = join(dir, "file.json");
		writeFileSync(path, "old content");
		vi.spyOn(replaceFileFs, "renameSync").mockImplementation(() => {
			throw Object.assign(new Error("EIO"), { code: "EIO" });
		});

		expect(() => replaceFile(path, ["new"])).toThrow("EIO");

		expect(readFileSync(path, "utf8")).toBe("old content");
		expect(readdirSync(dir)).toEqual(["file.json"]);
	});

	it("writes a mount point in place", () => {
		const path = join(dir, "mounted.json");
		writeFileSync(path, "old content, longer than the new one");
		const before = statSync(path).ino;
		vi.spyOn(replaceFileFs, "renameSync").mockImplementation(() => {
			throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
		});

		replaceFile(path, ["new"]);

		expect(readFileSync(path, "utf8")).toBe("new");
		expect(statSync(path).ino).toBe(before);
		expect(readdirSync(dir)).toEqual(["mounted.json"]);
	});

	it("refuses a link", () => {
		const target = join(dir, "target.json");
		const link = join(dir, "link.json");
		writeFileSync(target, "old");
		symlinkSync(target, link);

		expect(() => replaceFile(link, ["new"])).toThrow(/ELOOP/);
		expect(readFileSync(target, "utf8")).toBe("old");
	});

	it("replaceLinkedFile keeps every link of a chain and replaces the file it leads to", () => {
		mkdirSync(join(dir, "real"));
		mkdirSync(join(dir, "links"));
		writeFileSync(join(dir, "real", "target.json"), "old");
		symlinkSync("../real/target.json", join(dir, "links", "inner.json"));
		symlinkSync(join(dir, "links"), join(dir, "folder"));
		symlinkSync("folder/inner.json", join(dir, "outer.json"));

		replaceLinkedFile(join(dir, "outer.json"), ["new"]);

		expect(readFileSync(join(dir, "real", "target.json"), "utf8")).toBe("new");
		expect(lstatSync(join(dir, "real", "target.json")).isFile()).toBe(true);
		expect(readlinkSync(join(dir, "outer.json"))).toBe("folder/inner.json");
		expect(readlinkSync(join(dir, "links", "inner.json"))).toBe("../real/target.json");
	});

	it("replaceLinkedFile creates the missing file of a link and reports a loop", () => {
		symlinkSync("missing.json", join(dir, "link.json"));
		symlinkSync("loop.json", join(dir, "loop.json"));

		replaceLinkedFile(join(dir, "link.json"), ["new"]);

		expect(readFileSync(join(dir, "missing.json"), "utf8")).toBe("new");
		expect(lstatSync(join(dir, "link.json")).isSymbolicLink()).toBe(true);
		expect(() => replaceLinkedFile(join(dir, "loop.json"), ["new"])).toThrow(/ELOOP/);
		expect(existsSync(join(dir, "loop.json"))).toBe(false);
	});
});
