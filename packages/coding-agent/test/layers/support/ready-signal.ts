// A prearmed child-process readiness signal independent of filesystem watcher startup.
import { createServer, type Socket } from "node:net";

export async function readySignal() {
	let accept: (text: string) => void;
	let reject: (error: Error) => void;
	const received = new Promise<string>((resolve, fail) => {
		accept = resolve;
		reject = fail;
	});
	// A failed action can dispose the signal without leaving an unhandled rejection.
	void received.catch(() => {});
	const sockets = new Set<Socket>();
	const server = createServer((socket) => {
		sockets.add(socket);
		let text = "";
		socket.setEncoding("utf8");
		socket.on("data", (chunk) => {
			text += chunk;
			if (text.includes("\n")) {
				clearTimeout(timer);
				accept(text.trimEnd());
			}
		});
		socket.on("end", () => {
			clearTimeout(timer);
			accept(text);
		});
		socket.on("error", reject);
		socket.on("close", () => sockets.delete(socket));
	});
	await new Promise<void>((resolve, fail) => {
		server.once("error", fail);
		server.listen(0, "127.0.0.1", resolve);
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("missing readiness address");
	const timer = setTimeout(() => reject(new Error("timeout waiting for child readiness")), 3000);
	return {
		port: address.port,
		received,
		send(text: string) {
			for (const socket of sockets) socket.write(text);
		},
		async dispose() {
			clearTimeout(timer);
			for (const socket of sockets) socket.destroy();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}
