// Turns a layer's provider declaration into the engine's provider configuration. The scripted kind answers
// from a function of the layer instead of a network endpoint (tests, offline layers).

import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	createAssistantMessageEventStream,
	type Message,
	type Model,
	type TextContent,
	type ToolCall,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { getApiProvider } from "@earendil-works/pi-ai/compat";
import { BRAND } from "../brand.generated.ts";
import type { ProviderConfig } from "../core/extensions/types.ts";
import {
	getConfigValueEnvVarNames,
	isCommandConfigValue,
	resolveHeadersOrThrow,
} from "../core/resolve-config-value.ts";
import type { LayerProvider, LayerProviderModel, LayerScriptedReply, LayerScriptedRequest } from "./api-types.ts";
import { messageOf } from "./diagnostics.ts";
import { collectSensitiveText, isSensitiveVariable, redactSecrets, registerSecret } from "./secrets.ts";

/** Wire protocol name the engine routes scripted providers under. */
const SCRIPTED_API = "layer-scripted";
const DEFAULT_CONTEXT_WINDOW = 200_000;
const DEFAULT_MAX_TOKENS = 8_192;
const ZERO_USAGE: AssistantMessage["usage"] = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** The engine provider configuration for a layer's provider. */
export function toProviderConfig(provider: LayerProvider): ProviderConfig {
	const models = provider.models.map(toModelConfig);
	if (provider.kind === "endpoint") {
		const { apiKeyEnv, headers: declaredHeaders } = provider;
		const headers = declaredHeaders === undefined ? undefined : Object.freeze({ ...declaredHeaders });
		if (apiKeyEnv !== undefined) {
			if (
				!/^[A-Z_][A-Z0-9_]*$/.test(apiKeyEnv) ||
				apiKeyEnv.startsWith("PI_") ||
				apiKeyEnv.startsWith(`${BRAND.envPrefix}_`)
			)
				throw new Error("apiKeyEnv must name an uppercase external environment variable");
			const initialKey = process.env[apiKeyEnv];
			if (initialKey !== undefined) registerSecret(initialKey);
		}
		registerDeclaredHeaders(headers);
		if (
			Object.values(headers ?? {}).some(
				(value) =>
					isCommandConfigValue(value) ||
					getConfigValueEnvVarNames(value).some(
						(name) =>
							name.toUpperCase().startsWith("PI_") || name.toUpperCase().startsWith(`${BRAND.envPrefix}_`),
					),
			)
		)
			throw new Error(
				"layer provider headers must not execute commands or reference internal environment variables",
			);
		return {
			baseUrl: provider.baseUrl,
			api: provider.api as Api,
			...(apiKeyEnv === undefined ? {} : { apiKey: `$${apiKeyEnv}` }),
			...(headers === undefined ? {} : { headers }),
			models,
			streamSimple: (model, context, options) => {
				const api = getApiProvider(model.api);
				if (api === undefined) throw new Error(`No API provider registered for api: ${model.api}`);
				const apiKey = apiKeyEnv === undefined ? options?.apiKey : process.env[apiKeyEnv];
				if (apiKeyEnv !== undefined && !apiKey) throw new Error(`Missing environment variable ${apiKeyEnv}`);
				if (apiKey !== undefined) registerSecret(apiKey);
				registerDeclaredHeaders(headers);
				const resolved = resolveHeadersOrThrow(headers, "layer provider");
				for (const [name, value] of Object.entries(resolved ?? {})) collectSensitiveText(value, name);
				return api.streamSimple(model, context, {
					...options,
					apiKey,
					headers: { ...options?.headers, ...resolved },
				});
			},
		};
	}
	let turn = 0;
	return {
		// A scripted provider needs no endpoint or key; the engine still wants both fields to list its models.
		baseUrl: "scripted://local",
		apiKey: "scripted",
		api: SCRIPTED_API as Api,
		models,
		streamSimple: (model, context) => {
			const stream = createAssistantMessageEventStream();
			const request = toScriptedRequest(model, context, turn++);
			void answer(provider.respond, request, stream, model);
			return stream;
		},
	};
}

/** Registers literal header values, and the variables of a template when the header or the variable names a credential. */
function registerDeclaredHeaders(headers: Readonly<Record<string, string>> | undefined): void {
	for (const [name, value] of Object.entries(headers ?? {})) {
		const variables = getConfigValueEnvVarNames(value);
		if (variables.length === 0) {
			collectSensitiveText(value, name);
			continue;
		}
		// The template itself holds no credential to split off: "$TOKEN" is a name that ordinary output may show.
		registerSecret(value);
		for (const variable of variables) {
			const current = process.env[variable];
			if (current !== undefined && (isSensitiveVariable(name) || isSensitiveVariable(variable)))
				collectSensitiveText(current, name);
		}
	}
}

function toModelConfig(model: LayerProviderModel) {
	return {
		id: model.id,
		name: model.name ?? model.id,
		reasoning: model.reasoning ?? false,
		input: ["text" as const],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: model.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
		maxTokens: model.maxTokens ?? DEFAULT_MAX_TOKENS,
	};
}

/** A throwing `respond` becomes a provider error, like a failing endpoint. */
async function answer(
	respond: (request: LayerScriptedRequest) => Promise<LayerScriptedReply> | LayerScriptedReply,
	request: LayerScriptedRequest,
	stream: AssistantMessageEventStream,
	model: Model<Api>,
): Promise<void> {
	try {
		// Layer callbacks may be plain JavaScript. Validate the reply before emitting any blocks.
		const reply: unknown = await respond(request);
		if (!isScriptedReply(reply)) throw new Error("Invalid scripted provider reply");
		pushReply(stream, model, reply);
	} catch (error) {
		pushReply(stream, model, { kind: "error", message: messageOf(error) });
	}
}

function isScriptedReply(reply: unknown): reply is LayerScriptedReply {
	if (!reply || typeof reply !== "object" || !("kind" in reply)) return false;
	if (reply.kind === "error")
		return (
			"message" in reply &&
			typeof reply.message === "string" &&
			(!("status" in reply) || reply.status === undefined || typeof reply.status === "number")
		);
	if (reply.kind !== "message" || ("text" in reply && reply.text !== undefined && typeof reply.text !== "string"))
		return false;
	if (!("toolCalls" in reply) || reply.toolCalls === undefined) return true;
	return (
		Array.isArray(reply.toolCalls) &&
		reply.toolCalls.every(
			(call: unknown) =>
				call !== null &&
				typeof call === "object" &&
				"name" in call &&
				typeof call.name === "string" &&
				"arguments" in call &&
				call.arguments !== null &&
				typeof call.arguments === "object" &&
				!Array.isArray(call.arguments),
		)
	);
}

function toScriptedRequest(model: Model<Api>, context: TranscriptContext, turn: number): LayerScriptedRequest {
	const messages = context.messages;
	const last = messages.at(-1);
	const toolResults: LayerScriptedRequest["toolResults"][number][] = [];
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index]!;
		if (message.role !== "toolResult") break;
		toolResults.unshift({
			toolName: message.toolName,
			text: redactSecrets(textOf(message)),
			isError: message.isError,
		});
	}
	return {
		model: model.id,
		lastText: toolResults.at(-1)?.text ?? (last === undefined ? "" : redactSecrets(textOf(last))),
		turn,
		tools: declaredTools(messages),
		toolResults,
	};
}

/** Tool names the transcript's system messages declare: each one adds and removes names. */
function declaredTools(messages: readonly Message[]): string[] {
	const names = new Set<string>();
	for (const message of messages) {
		if (message.role !== "system") continue;
		for (const tool of message.toolsAdded ?? []) names.add(tool.name);
		for (const tool of message.toolsRemoved ?? []) names.delete(tool.name);
	}
	return [...names];
}

function textOf(message: Message): string {
	if (typeof message.content === "string") return message.content;
	return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

/** Emits one reply the way an endpoint streams it: start, each block with its text in pieces, then the end. */
function pushReply(stream: AssistantMessageEventStream, model: Model<Api>, reply: LayerScriptedReply): void {
	const base = {
		role: "assistant" as const,
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: ZERO_USAGE,
		timestamp: Date.now(),
	};
	if (reply.kind === "error") {
		const text = reply.status === undefined ? reply.message : `${reply.status} ${reply.message}`;
		stream.push({
			type: "error",
			reason: "error",
			error: { ...base, content: [], stopReason: "error", errorMessage: text },
		});
		return;
	}
	const toolCalls = (reply.toolCalls ?? []).map(
		(call, index): ToolCall => ({
			type: "toolCall",
			id: `scripted-${base.timestamp}-${index}`,
			name: call.name,
			arguments: call.arguments as ToolCall["arguments"],
		}),
	);
	const reason = toolCalls.length > 0 ? "toolUse" : "stop";
	// The reply's blocks in order: its text first, then its tool calls. Each is announced, filled and closed on
	// the shared response-so-far object, which is what a consumer of the stream reads between events.
	const blocks: (TextContent | ToolCall)[] = [
		...(reply.text === undefined ? [] : [{ type: "text" as const, text: reply.text }]),
		...toolCalls,
	];
	const partial: AssistantMessage = { ...base, content: [], stopReason: reason };
	stream.push({ type: "start", partial });
	for (const [contentIndex, block] of blocks.entries()) {
		if (block.type === "toolCall") {
			partial.content.push(block);
			stream.push({ type: "toolcall_start", contentIndex, partial });
			stream.push({ type: "toolcall_end", contentIndex, toolCall: block, partial });
			continue;
		}
		const growing = { type: "text" as const, text: "" };
		partial.content.push(growing);
		stream.push({ type: "text_start", contentIndex, partial });
		// Two pieces, so consumers of the stream see more than one update.
		const middle = Math.ceil(block.text.length / 2);
		for (const delta of [block.text.slice(0, middle), block.text.slice(middle)]) {
			if (delta === "") continue;
			growing.text += delta;
			stream.push({ type: "text_delta", contentIndex, delta, partial });
		}
		stream.push({ type: "text_end", contentIndex, content: block.text, partial });
	}
	stream.push({ type: "done", reason, message: { ...partial, content: [...partial.content] } });
}
