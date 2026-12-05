/**
 * Type definitions for the Pre.dev API client
 */

export type File = Blob | { data: Buffer; name: string };

export interface PredevAPIConfig {
	apiKey: string;
	baseUrl?: string;
}

export interface SpecCoreFunctionality {
	name: string;
	description: string;
	priority?: "High" | "Medium" | "Low";
}

export interface SpecTechStackItem {
	name: string;
	category: string;
}

export interface SpecPersona {
	title: string;
	description: string;
	primaryGoals?: string[];
	painPoints?: string[];
	keyTasks?: string[];
}

export interface SpecRole {
	name: string;
	shortHand: string;
}

export interface CodingAgentSubTask {
	id?: string;
	description: string;
	complexity: string;
}

export interface CodingAgentStory {
	id?: string;
	title: string;
	description?: string;
	acceptanceCriteria?: string[];
	complexity?: string;
	subTasks: CodingAgentSubTask[];
}

export interface CodingAgentMilestone {
	milestoneNumber: number;
	description: string;
	stories: CodingAgentStory[];
}

export interface CodingAgentSpecJson {
	title?: string;
	executiveSummary: string;
	coreFunctionalities: SpecCoreFunctionality[];
	techStack: SpecTechStackItem[];
	techStackGrouped: Record<string, string[]>;
	milestones: CodingAgentMilestone[];
}

export interface HumanSpecSubTask {
	id?: string;
	description: string;
	hours: number;
	complexity: string;
	roles?: SpecRole[];
}

export interface HumanSpecStory {
	id?: string;
	title: string;
	description?: string;
	acceptanceCriteria?: string[];
	hours: number;
	complexity?: string;
	subTasks: HumanSpecSubTask[];
}

export interface HumanSpecMilestone {
	milestoneNumber: number;
	description: string;
	hours: number;
	stories: HumanSpecStory[];
}

export interface HumanSpecJson {
	title?: string;
	executiveSummary: string;
	coreFunctionalities: SpecCoreFunctionality[];
	personas: SpecPersona[];
	techStack: SpecTechStackItem[];
	techStackGrouped: Record<string, string[]>;
	milestones: HumanSpecMilestone[];
	totalHours: number;
	roles: SpecRole[];
}

// Graph data interfaces
export interface SpecGraphNode {
	id: string;
	label: string;
	type?: string;
	description?: string;
	/**
	 * userFlowGraph: BFS depth from role nodes (roles = 0, flows >= 1,
	 * null when unreachable). architectureGraph: C4 diagram level
	 * ("C1" | "C2").
	 */
	level?: number | string | null;
	hours?: number;
}

export interface SpecGraphEdge {
	source: string;
	target: string;
	description?: string;
	edgeType?: string;
}

export interface SpecGraph {
	nodes: SpecGraphNode[];
	edges: SpecGraphEdge[];
}

export interface SpecEnrichedTechStackItem {
	name: string;
	useFor: string;
	reason: string;
	description: string;
	link?: string;
	helpfulLinks?: Array<{ url: string; description: string }>;
	alternatives?: Array<{ name: string; link: string; description: string }>;
}

export interface SpecGenOptions {
	input: string;
	currentContext?: string;
	docURLs?: string[];
	file?: File;
}

// Async mode response interfaces
export interface AsyncResponse {
	specId: string;
	status: "pending" | "processing" | "completed" | "failed";
}

export interface ZippedDocsUrl {
	platform: string;
	masterZipShortUrl: string;
}

// Status check response interface
export interface SpecResponse {
	_id?: string;
	created?: string;

	endpoint: "fast_spec" | "deep_spec";
	input: string;
	status: "pending" | "processing" | "completed" | "failed";
	success: boolean;

	uploadedFileShortUrl?: string;
	uploadedFileName?: string;
	codingAgentSpecUrl?: string;
	humanSpecUrl?: string;
	totalHumanHours?: number;
	codingAgentSpecJson?: CodingAgentSpecJson;
	codingAgentSpecMarkdown?: string;
	humanSpecJson?: HumanSpecJson;
	humanSpecMarkdown?: string;
	executionTime?: number;

	architectureInfographicUrl?: string;

	predevUrl?: string;

	zippedDocsUrls?: ZippedDocsUrl[];

	errorMessage?: string;
	progress?: number; // Overall progress percentage (0-100)
	progressMessage?: string; // Detailed progress message (e.g., "Generating User Stories...")

	// Credit usage - available during processing (real-time accumulation) and on completion
	// Fast spec: typically ~5-10 credits, Deep spec: typically ~10-50 credits
	creditsUsed?: number; // Total credits consumed by this spec generation

	// Graph data (only when completed)
	userFlowGraph?: SpecGraph;
	architectureGraph?: SpecGraph;
	enrichedTechStack?: SpecEnrichedTechStackItem[];
}

// Error response interface
//
// The browser-task gating endpoints serialize structured errors as
// `{ error, code, actionUrl? }` (HTTP 402 / 429 / 400). `code` lets the
// SDK throw a typed exception (`InsufficientCreditsError`, etc.) and
// `actionUrl` is a deep link the consumer can open to resolve the gate
// (e.g. open the credit-purchase modal). Older endpoints just return
// `{ error, message }`, so all the new fields are optional.
export interface ErrorResponse {
	error: string;
	message?: string;
	code?: string;
	actionUrl?: string;
}

// List specs query parameters
export interface ListSpecsParams {
	limit?: number; // 1-100, default 20
	skip?: number; // default 0
	endpoint?: "fast_spec" | "deep_spec";
	status?: "pending" | "processing" | "completed" | "failed";
}

// Find specs query parameters
export interface FindSpecsParams {
	query: string; // REQUIRED - regex pattern
	limit?: number; // 1-100, default 20
	skip?: number; // default 0
	endpoint?: "fast_spec" | "deep_spec";
	status?: "pending" | "processing" | "completed" | "failed";
}

// List/Find specs response
export interface ListSpecsResponse {
	specs: SpecResponse[];
	total: number;
	hasMore: boolean;
}

export interface CreditsBalanceResponse {
	success: boolean;
	creditsRemaining: number;
}

// ── Browser Agents ────────────────────────────────────

export interface BrowserAgentTask {
	/** URL to navigate to */
	url: string;
	/** What to do on the page (natural language) */
	instruction?: string;
	/** Form values / input data */
	input?: Record<string, string>;
	/** JSON Schema describing the expected output shape */
	output?: Record<string, any>;
}

export interface BrowserAgentTaskResult {
	url: string;
	status: string;
	data?: any;
	/** Credits billed for this task. 1 credit = $0.10 if you need a USD conversion. */
	creditsUsed: number;
	durationMs: number;
	error?: string;
}

export interface BrowserAgentResponse {
	id: string;
	total: number;
	completed: number;
	results: BrowserAgentTaskResult[];
	/** Sum of `creditsUsed` across all tasks in the batch. */
	totalCreditsUsed: number;
	status: string;
}

// ── Streaming events ────────────────────────────────────

export type BrowserAgentEventType =
	| 'navigation'
	| 'screenshot'
	| 'plan'
	| 'validation'
	| 'action'
	| 'fallback'
	| 'done'
	| 'error';

/** A real-time event from a running task (SSE event: task_event) */
export interface BrowserAgentStreamEvent {
	taskIndex: number;
	type: BrowserAgentEventType;
	timestamp: number;
	iteration?: number;
	data: any;
}

/** Emitted when a single task completes (SSE event: task_result) */
export interface BrowserAgentStreamResult {
	taskIndex: number;
	url: string;
	status: string;
	data?: any;
	/** Credits billed for this task. 1 credit = $0.10 if you need a USD conversion. */
	creditsUsed: number;
	durationMs: number;
	error?: string;
}

/** Union of all SSE message types from a streaming browser-agent run */
export type BrowserAgentSSEMessage =
	| { event: 'task_event'; data: BrowserAgentStreamEvent }
	| { event: 'task_result'; data: BrowserAgentStreamResult }
	| { event: 'done'; data: BrowserAgentResponse }
	| { event: 'error'; data: { error: string; code?: string; actionUrl?: string } };

/** Per-user queue snapshot from GET /browser-agent-status. */
export interface BrowserAgentStatus {
	userId: string;
	running: number;
	claimed: number;
	pending: number;
	total: number;
	cap: number;
}

// ── Agent API (build with the pre.dev agent) ────────────────────────────────

/** `build` starts building right away; `plan` writes the plan first (architect mode). */
export type AgentProjectMode = "build" | "plan";
/** Chat mode for a message: `auto` lets the agent act, `plan` restricts it to planning. */
export type AgentChatMode = "auto" | "plan";

export interface AgentCreateProjectOptions {
	/** What to build, in plain words. */
	prompt: string;
	mode?: AgentProjectMode;
	/** A model key such as `anthropic::claude-opus-4-5`; omit for the default. */
	model?: string;
	/** Retrying with the same key returns the same project instead of a second one. */
	idempotencyKey?: string;
}

export interface AgentProject {
	projectId: string;
	/** The project's Main chat session. */
	sessionId: string | null;
}

export interface AgentSendOptions {
	message: string;
	/** Defaults to the project's Main session. */
	sessionId?: string;
	mode?: AgentChatMode;
	model?: string;
}

export interface AgentMessageAccepted {
	sessionId: string | null;
	/** The agent's reply message id, when it was known before the call returned. */
	messageId?: string;
}

export interface AgentBuildNextOptions {
	/** A custom task to build instead of the next one in the plan. */
	task?: string;
	sessionId?: string;
	/** Stop the run once it has spent this many credits. */
	maxCredits?: number;
}

export interface AgentBuildAllOptions {
	maxCredits?: number;
}

export interface AgentBuildAccepted {
	sessionId: string | null;
	kind: "next" | "all";
	message?: string;
}

export interface AgentFeatureStatus {
	id: string;
	name: string;
	status: string;
	statusText: string;
	doneStories: number;
	totalStories: number;
}

export interface AgentStatus {
	projectId: string;
	sessionId: string | null;
	state: "running" | "idle";
	agentStatus: string | null;
	runTitle: string | null;
	chatMode: string;
	progress: { percent: number; done: number; total: number; left: number; ready: number };
	summary: string;
	features: AgentFeatureStatus[];
	creditsUsed: number;
}

export interface AgentStopResult {
	stopped: boolean;
	message: string;
}

export interface AgentStreamOptions {
	sessionId?: string;
	/** Resume after this cursor (from a previous `cursor` event). */
	cursor?: string;
	/** End the iterator after the run's `done` event (default true). */
	untilDone?: boolean;
	/** Reconnect from the last cursor when the connection drops (default 5 tries; 0 = never). */
	maxReconnects?: number;
	signal?: AbortSignal;
}

export type AgentEvent =
	| { event: "message.delta"; data: { messageId: string; delta: string; subAgentId?: string } }
	| {
			event: "message";
			data: { messageId: string; role: string; content: string; completed: boolean; replayed?: boolean; subAgentId?: string };
	  }
	| { event: "tool"; data: { messageId: string; tool: string; toolId: string | null; text: string; completed: boolean } }
	| { event: "status"; data: { state: "running" | "idle"; agentStatus: string | null; runTitle: string | null } }
	| { event: "done"; data: { state: "idle" } }
	| { event: "cursor"; data: { cursor: string } };
