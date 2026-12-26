// A plain engine extension (not a layer) that registers one scripted model. Checklist section I loads it into
// both this build and an upstream build, so both do the same work without a network.

import { createAssistantMessageEventStream, type Message } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

function lastText(messages: readonly Message[]): string {
	const last = messages.at(-1);
	if (last === undefined) return "";
	if (typeof last.content === "string") return last.content;
	return last.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

export default function perfProvider(pi: ExtensionAPI): void {
	pi.registerProvider("perf", {
		baseUrl: "scripted://local",
		apiKey: "scripted",
		api: "perf-scripted",
		models: [
			{
				id: "echo",
				name: "echo",
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 200000,
				maxTokens: 8192,
			},
		],
		streamSimple: (model, context) => {
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() => {
				stream.push({
					type: "done",
					reason: "stop",
					message: {
						role: "assistant",
						api: model.api,
						provider: model.provider,
						model: model.id,
						content: [{ type: "text", text: `perf echo: ${lastText(context.messages)}` }],
						usage: {
							input: 0,
							output: 0,
							cacheRead: 0,
							cacheWrite: 0,
							totalTokens: 0,
							cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
						},
						stopReason: "stop",
						timestamp: Date.now(),
					},
				});
			});
			return stream;
		},
	});
}
