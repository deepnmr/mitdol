import { describe, expect, it } from "vitest";
import { classifyProviderFailure } from "../../src/layers/fallback.ts";

describe("fallback explicit error status", () => {
	it.each([
		"status 403 tool (503) rate_limit_x",
		"HTTP/1.1 403 rate_limit_x",
		'{"code":400,"message":"rate_limit_x (503)"}',
	])("does not forward reflected error %s", (text) => {
		expect(classifyProviderFailure(new Error(text))).toBeUndefined();
	});
});
