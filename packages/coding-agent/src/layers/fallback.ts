// Ordered, request-local recovery after the session's normal retry budget is exhausted.
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import { isContextOverflow } from "@earendil-works/pi-ai/compat";
import type { ExtensionContext } from "../core/extensions/types.ts";
import type { ReadonlySessionManager } from "../core/session-manager.ts";
import type { LayerModelRef } from "./api-types.ts";
import type { HostServices } from "./host-services.ts";

export type FallbackReason = "server_error" | "rate_limit" | "auth" | "connection" | "model_not_found";

export interface ModelFallbackRecord {
	type: "model_fallback";
	from: LayerModelRef;
	to: LayerModelRef;
	reason: FallbackReason;
	message: string;
}

export function parseFallbackModels(raw: unknown): { models: LayerModelRef[]; problems: string[] } {
	const models: LayerModelRef[] = [];
	const problems: string[] = [];
	if (raw === undefined) return { models, problems };
	if (!Array.isArray(raw)) return { models, problems: ["fallbackModels must be an array"] };
	if (raw.length > 64) return { models, problems: ["fallbackModels must contain at most 64 models"] };
	for (const [index, entry] of raw.entries()) {
		if (
			typeof entry !== "object" ||
			entry === null ||
			typeof entry.provider !== "string" ||
			!entry.provider.trim() ||
			entry.provider.length > 256 ||
			/[\p{C}\p{Zl}\p{Zp}]/u.test(entry.provider) ||
			typeof entry.id !== "string" ||
			!entry.id.trim() ||
			entry.id.length > 256 ||
			/[\p{C}\p{Zl}\p{Zp}]/u.test(entry.id)
		) {
			problems.push(
				`fallbackModels[${index}] must contain nonempty provider and id strings of at most 256 characters without control characters`,
			);
			continue;
		}
		models.push({ provider: entry.provider, id: entry.id });
	}
	return { models, problems };
}

/** A refusal on purpose (policy, content, payment): sending the same conversation elsewhere would get around it. */
const DELIBERATE_REFUSAL = /content.?(?:policy|filter)|safety|moderation|policy violation|blocked by|payment required/i;

/**
 * The provider does not serve the model it was asked for: the `model_not_found` code, the wordings of OpenAI,
 * Anthropic, Google and gateways. A missing page or file (a bare 404) and a missing feature of a model are none.
 */
const MODEL_NOT_FOUND =
	/\bmodel_not_found\b|\bunknown provider for model\b|\bthe model\s+[`'"]?[\w.:/-]+[`'"]?\s+does not exist\b|\bnot_found_error\b[^}]{0,120}?\bmodel:\s*[\w.:/-]|\bmodels\/[\w.:-]+ is not found\b|\brequested model is not available\b|\bmodel is not supported when using\b/i;

/** The HTTP status a provider error text states: at its start, in parentheses, or after "status"/"HTTP". */
function statusOf(text: string): number | undefined {
	const match =
		/^\s*(\d{3})(?![0-9])/.exec(text) ??
		/(?:status(?: code)?|http(?:\/\d(?:\.\d)?)?|"code")["' :=]*(\d{3})(?![0-9])/i.exec(text) ??
		/\((\d{3})\)/.exec(text);
	return match === null ? undefined : Number(match[1]);
}

/**
 * Classifies provider wire errors, excluding overflow, aborts, and partially received connection failures.
 * A stated HTTP status decides: 401 is an authentication failure, 429 a limit, 5xx a server error, and 400 or 404 a
 * missing model when the text says so. Every other status (402, 403, ...), every other 400 or 404 and every
 * deliberate refusal is no reason to send the request elsewhere.
 * Only an error without a status is classified by its wording.
 */
export function classifyProviderFailure(message: AssistantMessage | Error): FallbackReason | undefined {
	const text = message instanceof Error ? message.message : (message.errorMessage ?? "");
	if (!(message instanceof Error)) {
		if (message.stopReason !== "error" || isContextOverflow(message)) return undefined;
	} else if (message.name === "AbortError" || /aborted|aborterror/i.test(text)) return undefined;
	if (DELIBERATE_REFUSAL.test(text)) return undefined;
	const status = statusOf(text);
	// An account that cannot pay is refused on purpose too. A server failure only names its billing part.
	const serverFailure = status === undefined ? /"type"\s*:\s*"server_error"/i.test(text) : status >= 500;
	if (/billing/i.test(text) && !serverFailure) return undefined;
	if (status !== undefined) {
		if (status === 401) return "auth";
		if (status === 429) return "rate_limit";
		if ((status === 400 || status === 404) && MODEL_NOT_FOUND.test(text)) return "model_not_found";
		return status >= 500 && status <= 599 ? "server_error" : undefined;
	}
	if (MODEL_NOT_FOUND.test(text)) return "model_not_found";
	if (
		/authentication|unauthorized|invalid.?api.?key|incorrect api key|no api key|missing.*(?:api.?key|credentials)|invalid.*credentials/i.test(
			text,
		)
	) {
		return "auth";
	}
	if (
		/rate.?limit|too many requests|throttling|ResourceExhausted|GoUsageLimitError|FreeUsageLimitError|usage.?limit|insufficient_quota|quota exceeded/i.test(
			text,
		)
	) {
		return "rate_limit";
	}
	if (
		/overloaded|server_busy|server.?error|internal.?error|service unavailable|"type"\s*:\s*"api_error"/i.test(text)
	) {
		return "server_error";
	}
	if (!(message instanceof Error) && message.content.length > 0) return undefined;
	if (
		/ECONNRESET|ECONNABORTED|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|getaddrinfo|fetch failed|network.?error|connection.?(?:error|refused|reset)|reset before headers|socket hang up|timed? ?out/i.test(
			text,
		)
	) {
		return "connection";
	}
	return undefined;
}

interface Attempt extends LayerModelRef {
	/** Why the model was passed over: a failure, or it is listed but not known to the registry. */
	reason: FallbackReason | "not_registered";
}

export interface FallbackRequestRecovery {
	model(selected: Model<Api>): Model<Api>;
	observe(message: AssistantMessage): void;
	recover(message: AssistantMessage): boolean;
	/** Whether `recover` would find another model for this failure. Changes nothing. */
	canRecover(message: AssistantMessage): boolean;
	reset(): void;
}

const sessions = new WeakMap<ReadonlySessionManager, FallbackRequestRecovery>();

/** Session hooks use this lookup; an empty configuration never installs a recovery handler. */
export function getModelFallback(session: ReadonlySessionManager): FallbackRequestRecovery | undefined {
	return sessions.get(session);
}

/** What the host gets: settings problems, a per-session subscription to switches, and the teardown. */
export interface FallbackFeature {
	problems: string[];
	/** Receives each switch of THIS session once. The returned function removes the listener. */
	subscribe(listener: (record: ModelFallbackRecord) => void): () => void;
	dispose(): void;
}

/** Installs fallback on session start. The host owns diagnostics and subscription lifetime. */
export function createFallbackFeature(host: HostServices): FallbackFeature {
	const { models, problems } = parseFallbackModels(host.settings.section("fallbackModels"));
	const listeners = new Set<(record: ModelFallbackRecord) => void>();
	let context: ExtensionContext | undefined;
	let current: { listed: LayerModelRef; model: Model<Api> } | undefined;
	let selectedModel: Model<Api> | undefined;
	let attempts: Attempt[] = [];
	const tried = (model: LayerModelRef) =>
		attempts.some((attempt) => attempt.provider === model.provider && attempt.id === model.id);
	// The model that was asked, not the name on its answer: a virtual model answers under the model it routed to,
	// and a run that fails before the request names the selected model. Only what was asked uses up the list.
	const asked = (message: AssistantMessage): LayerModelRef =>
		current?.listed ?? selectedModel ?? { provider: message.provider, id: message.model };
	const recovery: FallbackRequestRecovery = {
		model: (selected) => {
			if (selectedModel && (selectedModel.provider !== selected.provider || selectedModel.id !== selected.id))
				recovery.reset();
			selectedModel = selected;
			return current?.model ?? selected;
		},
		reset: () => {
			current = undefined;
			selectedModel = undefined;
			attempts = [];
		},
		// The state lives for one request. Every way a request ends without another switch clears it here, so a
		// model picked for one request can never carry over to the next one.
		observe(message) {
			if (message.stopReason !== "error") {
				recovery.reset();
				return;
			}
			const reason = classifyProviderFailure(message);
			if (!reason) {
				recovery.reset();
				return;
			}
			// This runs when the failed message ends, before it is shown and stored, and before `recover` decides
			// about a retry. When this failure exhausts the list, the message itself says what was tried, in order.
			const all = [...attempts, { ...asked(message), reason }];
			if (
				models.every((model) =>
					all.some((attempt) => attempt.provider === model.provider && attempt.id === model.id),
				)
			) {
				message.errorMessage = `${message.errorMessage}\nFallback attempts: ${all.map((attempt) => `${attempt.provider}/${attempt.id} (${attempt.reason})`).join(" -> ")}`;
			}
		},
		canRecover(message) {
			if (!context || !classifyProviderFailure(message)) return false;
			const { modelRegistry } = context;
			const from = asked(message);
			return models.some(
				(model) =>
					!tried(model) &&
					!(model.provider === from.provider && model.id === from.id) &&
					modelRegistry.find(model.provider, model.id) !== undefined,
			);
		},
		recover(message) {
			const reason = classifyProviderFailure(message);
			if (!reason || !context) {
				recovery.reset();
				return false;
			}
			const from = asked(message);
			attempts.push({ ...from, reason });
			// A listed model the registry does not know (removed, misspelt) is skipped like a failed one.
			let target = models.find((model) => !tried(model));
			let model = target === undefined ? undefined : context.modelRegistry.find(target.provider, target.id);
			while (target !== undefined && model === undefined) {
				attempts.push({ ...target, reason: "not_registered" });
				target = models.find((candidate) => !tried(candidate));
				model = target === undefined ? undefined : context.modelRegistry.find(target.provider, target.id);
			}
			if (target === undefined || model === undefined) {
				// Every listed model was tried (the message already says which): the request is over.
				recovery.reset();
				return false;
			}
			const record: ModelFallbackRecord = {
				type: "model_fallback",
				from: { provider: from.provider, id: from.id },
				to: { provider: target.provider, id: target.id },
				reason,
				message: message.errorMessage ?? "Unknown provider error",
			};
			try {
				host.pi.appendEntry("model_fallback", record);
				host.emitOutput({ ...record, from: { ...record.from }, to: { ...record.to } });
			} catch (error) {
				recovery.reset();
				throw error;
			}
			current = { listed: target, model };
			for (const listener of listeners) {
				try {
					listener({ ...record, from: { ...record.from }, to: { ...record.to } });
				} catch (error) {
					// A listener is the host's bridge to layers; its failure must not undo the switch.
					host.report("engine", "LAYER_HANDLER_FAILED", "hook:model_fallback", error);
				}
			}
			return true;
		},
	};
	const dispose = () => {
		if (context) sessions.delete(context.sessionManager);
		context = undefined;
		recovery.reset();
	};
	if (models.length > 0) {
		host.onSessionStart((ctx) => {
			dispose();
			context = ctx;
			sessions.set(ctx.sessionManager, recovery);
		});
		host.onSessionShutdown(dispose);
	}
	return {
		problems,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		dispose,
	};
}
