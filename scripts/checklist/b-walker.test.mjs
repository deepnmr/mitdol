import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("B2 walker detects internal class references and their prototype members", () => {
	const source = readFileSync(new URL("./items/b.mjs", import.meta.url), "utf8");
	const walker = source.slice(source.indexOf("function reachableFrom"), source.indexOf("export default function setup(api)"));
	const found = { constructors: new Set(), functions: new Set(), errors: new Set() };
	class AgentSession { getProviderAuth() {} }
	new Function("root", "found", `${walker}; walk(root, found);`)({ hidden: AgentSession }, found);
	assert.ok(found.constructors.has("AgentSession"));
	assert.ok(found.functions.has("getProviderAuth"));
});
