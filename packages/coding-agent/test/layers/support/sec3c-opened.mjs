// A detached child that reads its private prompt from stdin and reports its observed argv.
let prompt = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { prompt += chunk; });
process.stdin.on("end", () => {
	console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: JSON.stringify({ prompt, argv: process.argv.slice(2) }) }] } }));
	console.log(JSON.stringify({ type: "agent_end" }));
});
