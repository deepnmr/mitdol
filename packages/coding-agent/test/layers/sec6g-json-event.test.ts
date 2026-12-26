// The JSON output API requires a per-subscription streaming redactor.
import { expect, it } from "vitest";
import * as events from "../../src/modes/json-event.ts";

it("exposes the streaming serializer without a stateless output bypass", () => {
	expect(events.createJsonEventSerializer).toBeTypeOf("function");
	expect(Object.hasOwn(events, "serializeJsonEvent")).toBe(false);
});
