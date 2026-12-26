// Fixed one-shot Messages transport. No agent loop, tool definitions, plugins, or command execution.
import { readFileSync } from "node:fs";

export async function review(prompt, model) {
	const response = await fetch("http://127.0.0.1:10100/v1/messages", {
		method: "POST",
		redirect: "error",
		headers: { "content-type": "application/json", "anthropic-version": "2023-06-01", "x-api-key": "dummy" },
		body: JSON.stringify({ model, max_tokens: 8192, messages: [{ role: "user", content: prompt }] }),
	});
	if (!response.ok) throw new Error(`Reviewer HTTP ${response.status}`);
	const reply = await response.json();
	if (reply.type !== "message" || reply.role !== "assistant" || typeof reply.model !== "string" || !Array.isArray(reply.content)) throw new Error("Invalid reviewer response");
	return {
		type: "message_end",
		message: {
			role: "assistant",
			model: reply.model,
			stopReason: reply.stop_reason === "end_turn" ? "stop" : reply.stop_reason === "max_tokens" ? "length" : "error",
			// Unknown blocks cannot be silently discarded before the tool-use check.
			content: reply.content.map((part) => part.type === "text" && typeof part.text === "string" ? part : { type: "toolCall" }),
		},
	};
}

if (import.meta.main) {
	try {
		console.log(JSON.stringify(await review(readFileSync(0, "utf8"), process.argv[2])));
	} catch {
		console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "Reviewer request failed" } }));
		process.exitCode = 1;
	}
}
