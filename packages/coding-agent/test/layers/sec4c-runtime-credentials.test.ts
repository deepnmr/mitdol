// Credentials learned after startup must be registered where runtime overrides are set.
// vitest: isolated (the secret set is module state)
import { expect, it } from "vitest";
import { AuthStorage } from "../../src/core/auth-storage.ts";
import { RuntimeCredentials } from "../../src/core/runtime-credentials.ts";
import { redactSecrets } from "../../src/layers/secrets.ts";

it("registers a runtime API key immediately without persisting it", async () => {
	const store = AuthStorage.inMemory();
	const credentials = new RuntimeCredentials(store);
	const secret = "runtime-cli-secret-12345678";
	credentials.setRuntimeApiKey("example", secret);
	expect(redactSecrets(secret)).toBe("[redacted]");
	expect(await credentials.read("example")).toEqual({ type: "api_key", key: secret });
	expect(await store.read("example")).toBeUndefined();
});
