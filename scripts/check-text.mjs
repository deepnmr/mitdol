import { readFileSync } from "node:fs";

/** Read checker input without silently replacing undecodable bytes or accepting binary text. */
export function readText(path) {
	const bytes = readFileSync(path);
	if (bytes.includes(0)) throw new Error(`${path}: NUL byte in text input`);
	try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
	catch { throw new Error(`${path}: text input is not valid UTF-8`); }
}
