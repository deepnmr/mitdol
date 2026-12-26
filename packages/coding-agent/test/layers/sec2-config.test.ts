import { describe, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR, ENV_SESSION_DIR, getAgentDir } from "../../src/config.ts";

describe("internal profile environment", () => {
	it("reads the internal profile name after branding", () => {
		vi.stubEnv("PI_CODING_AGENT_DIR", "/tmp/sec2-profile");
		expect(ENV_AGENT_DIR).toBe("PI_CODING_AGENT_DIR");
		expect(ENV_SESSION_DIR).toBe("PI_CODING_AGENT_SESSION_DIR");
		expect(getAgentDir()).toBe("/tmp/sec2-profile");
	});
});
