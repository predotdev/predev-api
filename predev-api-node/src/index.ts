/**
 * predev-api - TypeScript/Node.js client for the Pre.dev API
 *
 * AI-powered software specs + browser automation.
 */

export { PredevAPI } from "./client.js";
export { AgentClient } from "./agent.js";
export {
	PredevAPIError,
	AuthenticationError,
	RateLimitError,
	SubscriptionRequiredError,
	InsufficientCreditsError,
	QueueFullError,
	BatchTooLargeError,
	exceptionForCode,
} from "./exceptions.js";
export type {
	PredevAPIConfig,
	SpecGenOptions,
	SpecResponse,
	ZippedDocsUrl,
	CreditsBalanceResponse,
	SpecCoreFunctionality,
	SpecTechStackItem,
	SpecPersona,
	SpecRole,
	CodingAgentSpecJson,
	HumanSpecJson,
	SpecGraphNode,
	SpecGraphEdge,
	SpecGraph,
	SpecEnrichedTechStackItem,
	BrowserAgentTask,
	BrowserAgentTaskResult,
	BrowserAgentResponse,
	BrowserAgentEventType,
	BrowserAgentStreamEvent,
	BrowserAgentStreamResult,
	BrowserAgentSSEMessage,
	BrowserAgentStatus,
	AgentProjectMode,
	AgentChatMode,
	AgentCreateProjectOptions,
	AgentProject,
	AgentSendOptions,
	AgentMessageAccepted,
	AgentBuildNextOptions,
	AgentBuildAllOptions,
	AgentBuildAccepted,
	AgentFeatureStatus,
	AgentStatus,
	AgentStopResult,
	AgentStreamOptions,
	AgentEvent,
} from "./types.js";
