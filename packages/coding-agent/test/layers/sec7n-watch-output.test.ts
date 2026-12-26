// The status record of a stored command watch must not show a known secret.
// vitest: isolated (the secret set is module state)
import { expect, it } from "vitest";
import type { LayerOutputRecord } from "../../src/layers/host-services.ts";
import { redactValue, registerSecret } from "../../src/layers/secrets.ts";
import { createWatchFeature } from "../../src/layers/watch.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

it.each(["command", "cwd"])("203-2 masks a known secret in the %s of a stored command", async (field) => {
	const secret = "sec7n-watch-secret-0123456789";
	registerSecret(secret);
	const test = fixture();
	const output: LayerOutputRecord[] = [];
	test.host.emitOutput = (record) => output.push(record);
	const feature = createWatchFeature(test.host);
	const spec = { title: "own", command: "/opt/run", cwd: "/srv", args: ["--token", secret], pattern: "x" };
	const data = { kind: "command", spec: { ...spec, [field]: `/srv/${secret}` } };
	test.ledger.add({ id: "watch:own", kind: "watch", layer: layer.name, title: "own", state: "running", data });
	try {
		feature.start();
		expect(output).toHaveLength(1);
		// The JSON and RPC modes write a layer record as the JSON of its redacted value.
		expect(JSON.stringify(redactValue(output[0]))).not.toContain(secret);
	} finally {
		await feature.dispose();
		test.cleanup();
	}
});
