/**
 * Type definitions for the Pre.dev API client
 */

export type File = Blob | { data: Buffer; name: string };

export interface PredevAPIConfig {
	/** Your pre.dev API key (starts with `pdk_`). Create one at https://pre.dev/projects/integrations */
	apiKey: string;
	baseUrl?: string;
	/** Request timeout in milliseconds (default: 60000). */
	timeout?: number;
	/** Number of automatic exponential-backoff retries on 429/502/503/504 for idempotent requests (default: 2). */
	retries?: number;
	/** Additional custom headers sent with every request. */
	headers?: Record<string, string>;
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

// ── Plans (GET /get-plan) ──────────────────────────────

export interface GetPlanOptions {
	projectId?: string;
	specId?: string;
	format?: "json" | "markdown";
}

export interface PlanResponse {
	projectId: string;
	specId: string | null;
	plan: Record<string, any>;
	markdown: string;
}

// ── Browser Agents ────────────────────────────────────

export type BrowserAgentMode = "auto" | "extract" | "agent";

export interface BrowserAgentTask {
	/** URL to navigate to */
	url: string;
	/** What to do on the page (natural language) */
	instruction?: string;
	/** Form values / input data */
	input?: Record<string, string>;
	/** JSON Schema describing the expected output shape */
	output?: Record<string, any>;
	/** Natural-language completion check */
	successCondition?: string;
	/** Execution mode: `auto`, `extract`, or `agent` */
	mode?: BrowserAgentMode;
	/** Maximum planning steps / iterations for this task */
	maxSteps?: number;
	/** Wall-clock duration budget in seconds for this task */
	maxDurationSeconds?: number;
}

export interface BrowserAgentOptions {
	concurrency?: number;
	stream?: boolean;
	async?: boolean;
	/** Default execution mode applied to tasks that omit `mode`. */
	mode?: BrowserAgentMode;
	/** Default `maxSteps` applied to tasks that omit `maxSteps`. */
	maxSteps?: number;
	/** Default `maxDurationSeconds` applied to tasks that omit `maxDurationSeconds`. */
	maxDurationSeconds?: number;
	/** Deduplication key: retrying with the same key returns the existing batch instead of creating a duplicate. */
	idempotencyKey?: string;
}

export interface BrowserAgentCapacity {
	totalActive: number;
	maxSandboxes: number;
	perUserCap: number;
	pending: number;
	running: number;
	claimed: number;
	failed: number;
	utilization: number;
	oldestQueuedAgeMs: number;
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
	| { event: "task_event"; data: BrowserAgentStreamEvent }
	| { event: "task_result"; data: BrowserAgentStreamResult }
	| { event: "done"; data: BrowserAgentResponse }
	| { event: "error"; data: { error: string; code?: string; actionUrl?: string } };

/** Union of all SSE message types from GET /browser-agent/:id/stream */
export type BrowserAgentRunSSEMessage =
	| { event: "snapshot"; data: BrowserAgentResponse }
	| { event: "batch_meta"; data: { name?: string; taskNames?: string[] } }
	| { event: "task_event"; data: BrowserAgentStreamEvent }
	| { event: "task_result"; data: BrowserAgentStreamResult }
	| { event: "done"; data: { status: string } }
	| { event: "error"; data: { error: string; code?: string; actionUrl?: string } };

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
	/** A model key such as `anthropic::claude-opus-4-5` or `custom::<slug>`; omit for the default. */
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
	/** A model key such as `anthropic::claude-opus-4-5` or `custom::<slug>`; omit for the default. */
	model?: string;
}

export interface AgentMessageAccepted {
	sessionId: string | null;
	/** The agent's reply message id, when it was known before the call returned. */
	messageId?: string;
}

/** Effort level for `POST /agent/projects/:id/build`. */
export type AgentEffort = "auto" | "low" | "medium" | "high";

export interface AgentBuildOptions {
	/** Build every remaining task when true, or only the next task when false (default). */
	all?: boolean;
	/** A custom task to build instead of the next one in the plan (`all: false` only). */
	task?: string;
	sessionId?: string;
	/** Stop the run once it has spent this many credits. */
	maxCredits?: number;
	/** Reasoning/execution effort level. */
	effort?: AgentEffort;
	/** Model key such as `anthropic::claude-opus-4-5` or `custom::<slug>`; omit for the default. */
	model?: string;
}

export interface AgentBuildNextOptions {
	/** A custom task to build instead of the next one in the plan. */
	task?: string;
	sessionId?: string;
	/** Stop the run once it has spent this many credits. */
	maxCredits?: number;
	/** Reasoning/execution effort level. */
	effort?: AgentEffort;
	/** Model key such as `anthropic::claude-opus-4-5` or `custom::<slug>`; omit for the default. */
	model?: string;
}

export interface AgentBuildAllOptions {
	maxCredits?: number;
	/** Reasoning/execution effort level. */
	effort?: AgentEffort;
	/** Model key such as `anthropic::claude-opus-4-5` or `custom::<slug>`; omit for the default. */
	model?: string;
}

export interface AgentBuildAccepted {
	sessionId: string | null;
	kind: "next" | "all";
	effort?: AgentEffort;
	model?: string;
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
	/** When true, yield `error` events instead of throwing them as exceptions (default false). */
	yieldErrors?: boolean;
	signal?: AbortSignal;
}

export interface AgentAskQuestionEventData {
	messageId: string;
	questionId: string;
	toolId: string | null;
	status: string;
	questions: unknown[];
	content: string;
	completed: boolean;
}

export interface AgentErrorEventData {
	messageId?: string;
	error: string;
	code?: string;
	actionUrl?: string;
	subAgentId?: string;
}

export interface AgentSprintPhaseEventData {
	phase: string;
	messageId?: string;
	sprintId?: string | null;
	title?: string | null;
	content?: string;
	state?: "running" | "idle";
	runTitle?: string | null;
}

export interface AgentBackgroundJobEventData {
	messageId: string;
	jobId: string | null;
	state: string;
	tool: string | null;
	toolId: string | null;
	text: string;
	completed: boolean;
}

export type AgentEvent =
	| { event: "message.delta"; data: { messageId: string; delta: string; subAgentId?: string } }
	| {
			event: "message";
			data: {
				messageId: string;
				role: string;
				content: string;
				completed: boolean;
				replayed?: boolean;
				subAgentId?: string;
			};
	  }
	| { event: "tool"; data: { messageId: string; tool: string; toolId: string | null; text: string; completed: boolean } }
	| { event: "ask_question"; data: AgentAskQuestionEventData }
	| { event: "error"; data: AgentErrorEventData }
	| { event: "sprint.phase"; data: AgentSprintPhaseEventData }
	| { event: "background_job"; data: AgentBackgroundJobEventData }
	| { event: "status"; data: { state: "running" | "idle"; agentStatus: string | null; runTitle: string | null } }
	| { event: "done"; data: { state: "idle" } }
	| { event: "cursor"; data: { cursor: string } };

// ── Agent API: Sessions ────────────────────────────────

export interface AgentSessionRunner {
	kind: string;
	label: string | null;
}

export interface AgentSession {
	id: string;
	projectId: string;
	name: string;
	slug: string | null;
	isMain: boolean;
	status: string;
	parentSessionId: string | null;
	gitBranch: string | null;
	deploymentUrl: string | null;
	runner: AgentSessionRunner | null;
	activeSprint: Record<string, any> | null;
	createdAt: string | null;
	lastActivityAt: string | null;
	archivedAt: string | null;
}

export interface AgentListSessionsOptions {
	includeArchived?: boolean;
}

export interface AgentSessionListResponse {
	projectId: string;
	mainSessionId: string | null;
	sessions: AgentSession[];
}

export interface AgentCreateSessionOptions {
	name: string;
	forkFromSessionId?: string;
}

export interface AgentSessionCreateResponse {
	session: AgentSession;
	warning?: string;
}

export interface AgentMergeSessionOptions {
	targetSessionId?: string;
	title?: string;
	body?: string;
	autoMerge?: boolean;
}

export interface AgentMergeSessionResult {
	success: boolean;
	prUrl?: string;
	prNumber?: number;
	merged?: boolean;
	mergeCommitSha?: string;
	conflict?: boolean;
	message: string;
	warning?: string;
}

export interface AgentArchiveSessionOptions {
	deleteBranch?: boolean;
}

export interface AgentArchiveSessionResult {
	archived: boolean;
	sessionId: string;
	message: string;
}

// ── Agent API: Sprints, Todos & Questions ──────────────

export type AgentSprintStatus =
	| "queued"
	| "running"
	| "paused"
	| "done"
	| "failed"
	| "cancelled";

export interface AgentSprint {
	id: string;
	projectId: string;
	status: AgentSprintStatus | string;
	phase: string | null;
	title: string;
	kind: string | null;
	effort: AgentEffort | null;
	resolvedMode: string | null;
	sessionId: string | null;
	startedAt: string | null;
	completedAt: string | null;
	interruptedAt: string | null;
	queuedAt: string | null;
}

export interface AgentListSprintsOptions {
	sessionId?: string;
	status?: AgentSprintStatus | AgentSprintStatus[];
	limit?: number;
}

export interface AgentSprintListResponse {
	projectId: string;
	activeBySession: Record<string, any>;
	sprints: AgentSprint[];
}

export interface AgentTodo {
	id: string;
	content: string;
	status: string;
	activeForm?: string;
	nodeId?: string;
}

export interface AgentGetTodosOptions {
	sessionId?: string;
	nodeId?: string;
}

export interface AgentTodosResponse {
	projectId: string;
	sessionId: string | null;
	nodeId?: string;
	todos: AgentTodo[];
}

export interface AgentQuestionAnswer {
	questionIndex: number;
	selectedOptions?: number[];
	customText?: string;
}

export type AgentAnswerQuestionInput =
	| string
	| AgentQuestionAnswer
	| AgentQuestionAnswer[]
	| { answers: AgentQuestionAnswer[] };

export interface AgentAnswerQuestionResult {
	answered: boolean;
	projectId: string;
	questionId: string;
}

// ── Agent API: Schedules ───────────────────────────────

export interface AgentSchedule {
	id: string;
	shortId: string;
	sessionId: string | null;
	prompt: string;
	label: string;
	cron: string | null;
	everyMinutes: number | null;
	timezone: string;
	status: "active" | "paused" | "off" | string;
	offReason: string | null;
	nextRunAt: string | null;
	lastRunAt: string | null;
	lastOutcome: string | null;
	lastOutcomeReason: string | null;
	lastOutcomeAt: string | null;
	runs: number;
	creditsUsed: number;
	mine: boolean;
	createdBy: string | null;
	createdAt: string;
}

export interface AgentScheduleListResponse {
	projectId: string;
	schedules: AgentSchedule[];
}

export interface AgentCreateScheduleOptions {
	/** Full schedule text (e.g. "every day at 9am run smoke tests"). Provide `text` or both `when` and `prompt`. */
	text?: string;
	when?: string;
	prompt?: string;
	timezone?: string;
	sessionId?: string;
}

export interface AgentUpdateScheduleOptions {
	paused?: boolean;
	action?: "pause" | "resume";
}

export interface AgentScheduleResponse {
	schedule: AgentSchedule;
}

export interface AgentDeleteScheduleResult {
	removed: boolean;
	scheduleId: string;
}

// ── Agent API: Commands ────────────────────────────────

export type AgentCommandName =
	| "compact"
	| "context"
	| "btw"
	| "review"
	| "security-review";

export interface AgentRunCommandOptions {
	sessionId?: string;
	/** Poll token returned from a `202` pending command response. */
	token?: string;
	/** Focus hint for `/compact`. */
	focus?: string;
	/** Question text for `/btw`. */
	question?: string;
	/** Prior conversation thread for `/btw`. */
	thread?: unknown[];
	[key: string]: unknown;
}

export interface AgentCommandResult {
	ok: boolean;
	command: string;
	sessionId?: string | null;
	result?: unknown;
	pending?: boolean;
	token?: string;
}

// ── Agent API: Webhooks ────────────────────────────────

export type AgentWebhookEvent =
	| "run.completed"
	| "sprint.completed"
	| "question.asked"
	| "schedule.fired"
	| "build.paused"
	| (string & {});

export interface AgentWebhook {
	id: string;
	projectId: string;
	userId?: string;
	url: string;
	events: string[];
	/** Full `whsec_...` secret on creation; masked (`whsec_****xxxx`) on subsequent reads. */
	secret?: string;
	enabled: boolean;
	description?: string | null;
	createdAt?: string | null;
	updatedAt?: string | null;
	lastDeliveredAt?: string | null;
	lastStatusCode?: number | null;
	failureCount?: number;
}

export interface AgentWebhookListResponse {
	projectId: string;
	webhooks: AgentWebhook[];
}

export interface AgentCreateWebhookOptions {
	url: string;
	events: AgentWebhookEvent[];
	enabled?: boolean;
	description?: string | null;
}

export interface AgentUpdateWebhookOptions {
	url?: string;
	events?: AgentWebhookEvent[];
	enabled?: boolean;
	description?: string | null;
}

export interface AgentWebhookResponse {
	webhook: AgentWebhook;
}

export interface AgentDeleteWebhookResult {
	deleted: boolean;
	webhookId: string;
}

export interface AgentTestWebhookResult {
	webhookId: string;
	event: string;
	delivered: boolean;
	statusCode: number | null;
	latencyMs: number;
	deliveryId: string;
	error?: string;
}

export interface VerifyWebhookSignatureOptions {
	/** Maximum allowed age (in seconds) for timestamped `t=...,v1=...` headers. `0` enforces exact timestamp match; negative values are rejected; set to `null` (or `Infinity`) to skip replay-window checks. Default: 300. */
	toleranceSeconds?: number | null;
	/** Override current Unix timestamp (seconds) for deterministic testing. */
	nowSeconds?: number;
}

// ── Agent API: Custom Model Endpoints ──────────────────

export type AgentCustomModelProtocol =
	| "openai-compatible"
	| "openai-responses"
	| "anthropic"
	| (string & {});

export interface AgentCustomModel {
	id: string;
	name: string;
	slug: string;
	/** Canonical model selector key (e.g. `custom::<slug>`). */
	key?: string;
	baseUrl: string;
	modelId: string;
	protocol: AgentCustomModelProtocol;
	hasApiKey?: boolean;
	apiKeyPreview?: string | null;
	headers?: Record<string, string>;
	contextWindow?: number | null;
	maxOutputTokens?: number | null;
	supportsTools?: boolean;
	supportsVision?: boolean;
	reasoningEfforts?: string[];
	projectId?: string | null;
	enabled?: boolean;
	lastTestedAt?: string | null;
	lastTestOk?: boolean | null;
	createdAt?: string | null;
	updatedAt?: string | null;
}

export interface AgentListModelsOptions {
	/** Optional project scope filter. */
	projectId?: string;
}

export interface AgentCustomModelListResponse {
	models: AgentCustomModel[];
}

export interface AgentCreateModelOptions {
	name: string;
	slug?: string;
	baseUrl: string;
	modelId: string;
	protocol?: AgentCustomModelProtocol;
	apiKey?: string;
	headers?: Record<string, string>;
	contextWindow?: number;
	maxOutputTokens?: number;
	supportsTools?: boolean;
	supportsVision?: boolean;
	reasoningEfforts?: string[];
	projectId?: string;
}

export interface AgentUpdateModelOptions {
	name?: string;
	slug?: string;
	baseUrl?: string;
	modelId?: string;
	protocol?: AgentCustomModelProtocol;
	apiKey?: string | null;
	headers?: Record<string, string> | null;
	contextWindow?: number | null;
	maxOutputTokens?: number | null;
	supportsTools?: boolean;
	supportsVision?: boolean;
	reasoningEfforts?: string[] | null;
	projectId?: string | null;
	enabled?: boolean;
}

export interface AgentCustomModelResponse {
	model: AgentCustomModel;
}

export interface AgentDeleteModelResult {
	deleted: boolean;
	id?: string;
	modelId?: string;
}

export interface AgentTestModelResult {
	ok: boolean;
	latencyMs: number;
	discoveredModels?: string[];
	errorCategory?: string;
	error?: string;
	statusCode?: number | null;
}
