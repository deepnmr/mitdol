// Preload for checklist item A7: records the host of every outbound connection of the process into the file
// named by CHECKLIST_NET_LOG (one "host:port" per line), without changing behaviour.

import dgram from "node:dgram";
import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import tls from "node:tls";

const log = process.env.CHECKLIST_NET_LOG;
if (log === undefined) throw new Error("CHECKLIST_NET_LOG is required");
appendFileSync(log, `CHECKLIST_NET_RECORDER_READY:${process.pid}\n`);
const record = (host, port) => {
	const escape = value => String(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
	appendFileSync(log, `${escape(host)}:${escape(port)}\n`);
};

const tlsConnect = tls.connect;
tls.connect = function recordedTlsConnect(...args) {
	const options = args.find((arg) => typeof arg === "object" && arg !== null);
	if (!(typeof options?.path === "string" && options.path.length > 0)) record(options?.host ?? (typeof args[1] === "string" ? args[1] : "localhost"), options?.port ?? args[0]);
	return tlsConnect.apply(this, args);
};

const send = dgram.Socket.prototype.send;
const datagramConnect = dgram.Socket.prototype.connect;
dgram.Socket.prototype.connect = function recordedDatagramConnect(port, ...args) {
	record(typeof args[0] === "string" ? args[0] : "localhost", port);
	return datagramConnect.call(this, port, ...args);
};
dgram.Socket.prototype.send = function recordedSend(...args) {
	// send supports (buffer, port, address) and (buffer, offset, length, port, address).
	const offset = typeof args[2] === "number" ? 3 : 1;
	if (typeof args[offset] === "number") record(typeof args[offset + 1] === "string" ? args[offset + 1] : "localhost", args[offset]);
	else {
		const peer = this.remoteAddress();
		record(peer.address, peer.port);
	}
	return send.apply(this, args);
};

for (const target of [dns, dnsPromises, dns.Resolver.prototype, dnsPromises.Resolver.prototype]) {
	for (const name of Reflect.ownKeys(target)) {
		if (typeof name !== "string" || !/^(lookup|lookupService|resolve.*|reverse)$/.test(name) || typeof target[name] !== "function") continue;
		const original = target[name];
		target[name] = function recordedDns(...args) {
			record(args[0], "dns");
			return original.apply(this, args);
		};
	}
}
syncBuiltinESMExports();

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function recordedConnect(...args) {
	const [first] = args;
	const options = Array.isArray(first) ? first[0] : first;
	if (typeof options === "object" && options !== null && !(typeof options.path === "string" && options.path.length > 0)) {
		record(options.host ?? "localhost", options.port);
	} else if (typeof options === "number" || (typeof options === "string" && Number(options) >= 0)) {
		record(typeof args[1] === "string" ? args[1] : "localhost", options);
	}
	return connect.apply(this, args);
};

const originalFetch = globalThis.fetch;
globalThis.fetch = function recordedFetch(input, init) {
	const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
	if (url.protocol === "http:" || url.protocol === "https:") record(url.hostname, url.port || (url.protocol === "https:" ? 443 : 80));
	return originalFetch.call(this, input, init);
};
