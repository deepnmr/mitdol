// The engine events a layer can subscribe to, with the event data and the result a handler may return.
// The names are part of the layer API. The data shapes are the engine's own event records at the pinned upstream,
// except the events listed in `ENGINE_OWN_EVENTS`, which this engine adds.

import type {
	AfterProviderResponseEvent,
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	AgentEndEvent,
	AgentSettledEvent,
	AgentStartEvent,
	BeforeAgentStartEvent,
	BeforeAgentStartEventResult,
	BeforeProviderHeadersEvent,
	BeforeProviderRequestEvent,
	BeforeProviderRequestEventResult,
	CacheWarmingDecisionEvent,
	CacheWarmingDecisionEventResult,
	ContextEvent,
	ContextEventResult,
	ContextWithSystemEvent,
	InputEvent,
	InputEventResult,
	McpServersChangeEvent,
	MessageEndEvent,
	MessageEndEventResult,
	MessageStartEvent,
	MessageUpdateEvent,
	ModelSelectEvent,
	ProviderStreamEvent,
	ResourcesDiscoverEvent,
	ResourcesDiscoverResult,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
	SessionBeforeForkEvent,
	SessionBeforeForkResult,
	SessionBeforeSwitchEvent,
	SessionBeforeSwitchResult,
	SessionBeforeTreeEvent,
	SessionBeforeTreeResult,
	SessionCompactEvent,
	SessionCompactFailedEvent,
	SessionInfoChangedEvent,
	SessionShutdownEvent,
	SessionStartEvent,
	SessionTreeEvent,
	ThinkingLevelSelectEvent,
	ToolCallEvent,
	ToolCallEventResult,
	ToolExecutionEndEvent,
	ToolExecutionStartEvent,
	ToolExecutionUpdateEvent,
	ToolResultEvent,
	ToolResultEventResult,
	TurnEndEvent,
	TurnEndEventResult,
	TurnStartEvent,
	UIPromptEndEvent,
	UIPromptStartEvent,
	UserBashEvent,
	UserBashEventResult,
} from "../core/extensions/types.ts";

/** The engine switched one request to the next fallback model. An engine event of its own, not an upstream one. */
export interface ModelFallbackEvent {
	type: "model_fallback";
	from: { provider: string; id: string };
	to: { provider: string; id: string };
	reason: "server_error" | "rate_limit" | "auth" | "connection" | "model_not_found";
	message: string;
}

/** Event name to its data and handler result. `undefined` result: the handler's return value is ignored. */
export interface LayerEventMap {
	model_fallback: { event: ModelFallbackEvent; result: undefined };
	resources_discover: { event: ResourcesDiscoverEvent; result: ResourcesDiscoverResult };
	session_start: { event: SessionStartEvent; result: undefined };
	session_info_changed: { event: SessionInfoChangedEvent; result: undefined };
	session_before_switch: { event: SessionBeforeSwitchEvent; result: SessionBeforeSwitchResult };
	session_before_fork: { event: SessionBeforeForkEvent; result: SessionBeforeForkResult };
	session_before_compact: { event: SessionBeforeCompactEvent; result: SessionBeforeCompactResult };
	session_compact: { event: SessionCompactEvent; result: undefined };
	session_compact_failed: { event: SessionCompactFailedEvent; result: undefined };
	session_shutdown: { event: SessionShutdownEvent; result: undefined };
	mcp_servers_change: { event: McpServersChangeEvent; result: undefined };
	session_before_tree: { event: SessionBeforeTreeEvent; result: SessionBeforeTreeResult };
	session_tree: { event: SessionTreeEvent; result: undefined };
	context: { event: ContextEvent; result: ContextEventResult };
	context_with_system: { event: ContextWithSystemEvent; result: ContextEventResult };
	cache_warming_decision: { event: CacheWarmingDecisionEvent; result: CacheWarmingDecisionEventResult };
	before_provider_request: { event: BeforeProviderRequestEvent; result: BeforeProviderRequestEventResult };
	before_provider_headers: { event: BeforeProviderHeadersEvent; result: undefined };
	after_provider_response: { event: AfterProviderResponseEvent; result: undefined };
	provider_stream_event: { event: ProviderStreamEvent; result: undefined };
	before_agent_start: { event: BeforeAgentStartEvent; result: BeforeAgentStartEventResult };
	agent_start: { event: AgentStartEvent; result: undefined };
	agent_end: { event: AgentEndEvent; result: undefined };
	agent_before_settle: { event: AgentBeforeSettleEvent; result: AgentBeforeSettleEventResult };
	agent_settled: { event: AgentSettledEvent; result: undefined };
	ui_prompt_start: { event: UIPromptStartEvent; result: undefined };
	ui_prompt_end: { event: UIPromptEndEvent; result: undefined };
	turn_start: { event: TurnStartEvent; result: undefined };
	turn_end: { event: TurnEndEvent; result: TurnEndEventResult };
	message_start: { event: MessageStartEvent; result: undefined };
	message_update: { event: MessageUpdateEvent; result: undefined };
	message_end: { event: MessageEndEvent; result: MessageEndEventResult };
	tool_execution_start: { event: ToolExecutionStartEvent; result: undefined };
	tool_execution_update: { event: ToolExecutionUpdateEvent; result: undefined };
	tool_execution_end: { event: ToolExecutionEndEvent; result: undefined };
	model_select: { event: ModelSelectEvent; result: undefined };
	thinking_level_select: { event: ThinkingLevelSelectEvent; result: undefined };
	tool_call: { event: ToolCallEvent; result: ToolCallEventResult };
	tool_result: { event: ToolResultEvent; result: ToolResultEventResult };
	user_bash: { event: UserBashEvent; result: UserBashEventResult };
	input: { event: InputEvent; result: InputEventResult };
}

/** Name of an event a layer can subscribe to. */
export type LayerEventName = keyof LayerEventMap;

/** Every event name, in the order the layer API documents them. */
export const LAYER_EVENT_NAMES: readonly LayerEventName[] = [
	"model_fallback",
	"resources_discover",
	"session_start",
	"session_info_changed",
	"session_before_switch",
	"session_before_fork",
	"session_before_compact",
	"session_compact",
	"session_compact_failed",
	"session_shutdown",
	"mcp_servers_change",
	"session_before_tree",
	"session_tree",
	"context",
	"context_with_system",
	"cache_warming_decision",
	"before_provider_request",
	"before_provider_headers",
	"after_provider_response",
	"provider_stream_event",
	"before_agent_start",
	"agent_start",
	"agent_end",
	"agent_before_settle",
	"agent_settled",
	"ui_prompt_start",
	"ui_prompt_end",
	"turn_start",
	"turn_end",
	"message_start",
	"message_update",
	"message_end",
	"tool_execution_start",
	"tool_execution_update",
	"tool_execution_end",
	"model_select",
	"thinking_level_select",
	"tool_call",
	"tool_result",
	"user_bash",
	"input",
];

/** Events this engine raises itself; the host delivers them to layers in mount order. */
export const ENGINE_OWN_EVENTS: ReadonlySet<LayerEventName> = new Set<LayerEventName>(["model_fallback"]);
