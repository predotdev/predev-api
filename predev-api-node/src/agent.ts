/**
 * `client.agent` — build with the pre.dev agent from code.
 *
 * Create a project from a prompt, talk to the agent, stream what it does,
 * manage sessions, sprints, todos, questions, schedules, slash commands,
 * webhooks, build the plan task by task, check progress and stop it. Every
 * method calls the Agent API (`/agent/projects/...`) with the client's API key.
 */

import type {
	AgentAnswerQuestionInput,
	AgentAnswerQuestionResult,
	AgentArchiveSessionOptions,
	AgentArchiveSessionResult,
	AgentBuildAccepted,
	AgentBuildAllOptions,
	AgentBuildNextOptions,
	AgentBuildOptions,
	AgentCommandName,
	AgentCommandResult,
	AgentCreateModelOptions,
	AgentCreateProjectOptions,
	AgentCreateScheduleOptions,
	AgentCreateSessionOptions,
	AgentCreateWebhookOptions,
	AgentCustomModelListResponse,
	AgentCustomModelResponse,
	AgentDeleteModelResult,
	AgentDeleteScheduleResult,
	AgentDeleteWebhookResult,
	AgentEvent,
	AgentGetTodosOptions,
	AgentListModelsOptions,
	AgentListSessionsOptions,
	AgentListSprintsOptions,
	AgentMergeSessionOptions,
	AgentMergeSessionResult,
	AgentMessageAccepted,
	AgentProject,
	AgentQuestionAnswer,
	AgentRunCommandOptions,
	AgentScheduleListResponse,
	AgentScheduleResponse,
	AgentSendOptions,
	AgentSessionCreateResponse,
	AgentSessionListResponse,
	AgentSprintListResponse,
	AgentStatus,
	AgentStopResult,
	AgentStreamOptions,
	AgentTestModelResult,
	AgentTestWebhookResult,
	AgentTodosResponse,
	AgentUpdateModelOptions,
	AgentUpdateScheduleOptions,
	AgentUpdateWebhookOptions,
	AgentWebhookListResponse,
	AgentWebhookResponse,
} from "./types.js";
import { PredevAPIError, exceptionForCode } from "./exceptions.js";
import {
	DEFAULT_RETRIES,
	DEFAULT_TIMEOUT_MS,
	errorFromResponse,
	fetchWithRetry,
} from "./http.js";

export { errorFromResponse };

export const SSE_RECONNECT_BASE_DELAY_MS = 250;
export const SSE_RECONNECT_MAX_DELAY_MS = 5_000;
export const SSE_STABLE_CONNECTION_MS = 5_000;

const NON_MEANINGFUL_SSE_EVENTS = new Set([
	"heartbeat",
	"ping",
	"keepalive",
	"cursor",
]);

/** Compute capped exponential backoff with equal jitter for SSE reconnects. */
export function computeReconnectDelayMs(
	attempt: number,
	baseDelayMs: number = SSE_RECONNECT_BASE_DELAY_MS,
	maxDelayMs: number = SSE_RECONNECT_MAX_DELAY_MS,
	randomFn: () => number = Math.random
): number {
	const expDelay = Math.min(baseDelayMs * Math.pow(2, attempt), maxDelayMs);
	const jitter = 0.5 + 0.5 * randomFn();
	return Math.round(expDelay * jitter);
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
	if (signal?.aborted) return Promise.resolve(false);
	if (ms <= 0) return Promise.resolve(true);
	return new Promise<boolean>((resolve) => {
		const onAbort = () => {
			clearTimeout(timer);
			resolve(false);
		};
		const timer = setTimeout(() => {
			if (signal) signal.removeEventListener("abort", onAbort);
			resolve(true);
		}, ms);
		if (signal) {
			signal.addEventListener("abort", onAbort, { once: true });
		}
	});
}

/** What the namespace needs from the client. */
export interface AgentTransport {
	baseUrl: string;
	headers: Record<string, string>;
	timeout?: number;
	retries?: number;
	retryBaseDelayMs?: number;
}

/** One parsed Server-Sent Event. */
export interface SSEFrame {
	event: string;
	data: string;
	id?: string;
}

/** Parse an SSE byte stream into frames (comments and `retry:` are skipped). */
export async function* parseSSE(
	body: ReadableStream<Uint8Array>
): AsyncGenerator<SSEFrame> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	let event = "";
	let data: string[] = [];
	let id: string | undefined;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			let nl: number;
			while ((nl = buffer.indexOf("\n")) >= 0) {
				const line = buffer.slice(0, nl).replace(/\r$/, "");
				buffer = buffer.slice(nl + 1);
				if (line === "") {
					if (data.length) {
						yield {
							event: event || "message",
							data: data.join("\n"),
							...(id ? { id } : {}),
						};
					}
					event = "";
					data = [];
					id = undefined;
				} else if (line.startsWith(":")) {
					continue;
				} else if (line.startsWith("event:")) {
					event = line.slice(6).trim();
				} else if (line.startsWith("data:")) {
					data.push(line.slice(5).replace(/^ /, ""));
				} else if (line.startsWith("id:")) {
					id = line.slice(3).trim();
				}
			}
		}
		if (buffer.length > 0) {
			const line = buffer.replace(/\r$/, "");
			if (line.startsWith("event:")) {
				event = line.slice(6).trim();
			} else if (line.startsWith("data:")) {
				data.push(line.slice(5).replace(/^ /, ""));
			} else if (line.startsWith("id:")) {
				id = line.slice(3).trim();
			}
		}
		if (data.length) {
			yield {
				event: event || "message",
				data: data.join("\n"),
				...(id ? { id } : {}),
			};
		}
	} finally {
		reader.releaseLock();
	}
}

function normalizeQuestionAnswers(
	input: AgentAnswerQuestionInput
): AgentQuestionAnswer[] {
	if (typeof input === "string") {
		return [{ questionIndex: 0, selectedOptions: [], customText: input }];
	}
	if (Array.isArray(input)) {
		return input.map((a) => ({
			questionIndex: a.questionIndex,
			selectedOptions: a.selectedOptions ?? [],
			...(a.customText !== undefined ? { customText: a.customText } : {}),
		}));
	}
	if ("answers" in input && Array.isArray(input.answers)) {
		return normalizeQuestionAnswers(input.answers);
	}
	const single = input as AgentQuestionAnswer;
	return [
		{
			questionIndex: single.questionIndex,
			selectedOptions: single.selectedOptions ?? [],
			...(single.customText !== undefined
				? { customText: single.customText }
				: {}),
		},
	];
}

export class AgentClient {
	/** Ergonomic sub-namespace for session operations (`client.agent.sessions.*`). */
	readonly sessions: {
		list: (
			projectId: string,
			options?: AgentListSessionsOptions
		) => Promise<AgentSessionListResponse>;
		create: (
			projectId: string,
			options: AgentCreateSessionOptions
		) => Promise<AgentSessionCreateResponse>;
		merge: (
			projectId: string,
			sessionId: string,
			options?: AgentMergeSessionOptions
		) => Promise<AgentMergeSessionResult>;
		archive: (
			projectId: string,
			sessionId: string,
			options?: AgentArchiveSessionOptions
		) => Promise<AgentArchiveSessionResult>;
	};

	/** Ergonomic sub-namespace for schedule operations (`client.agent.schedules.*`). */
	readonly schedules: {
		list: (projectId: string) => Promise<AgentScheduleListResponse>;
		create: (
			projectId: string,
			options: AgentCreateScheduleOptions
		) => Promise<AgentScheduleResponse>;
		update: (
			projectId: string,
			scheduleId: string,
			options: AgentUpdateScheduleOptions
		) => Promise<AgentScheduleResponse>;
		delete: (
			projectId: string,
			scheduleId: string
		) => Promise<AgentDeleteScheduleResult>;
	};

	/** Ergonomic sub-namespace for webhook operations (`client.agent.webhooks.*`). */
	readonly webhooks: {
		list: (projectId: string) => Promise<AgentWebhookListResponse>;
		create: (
			projectId: string,
			options: AgentCreateWebhookOptions
		) => Promise<AgentWebhookResponse>;
		update: (
			projectId: string,
			webhookId: string,
			options: AgentUpdateWebhookOptions
		) => Promise<AgentWebhookResponse>;
		delete: (
			projectId: string,
			webhookId: string
		) => Promise<AgentDeleteWebhookResult>;
		test: (
			projectId: string,
			webhookId: string
		) => Promise<AgentTestWebhookResult>;
	};

	/** Ergonomic sub-namespace for workspace custom model endpoints (`client.agent.models.*`). */
	readonly models: {
		list: (
			options?: AgentListModelsOptions
		) => Promise<AgentCustomModelListResponse>;
		create: (
			options: AgentCreateModelOptions
		) => Promise<AgentCustomModelResponse>;
		update: (
			id: string,
			options: AgentUpdateModelOptions
		) => Promise<AgentCustomModelResponse>;
		delete: (id: string) => Promise<AgentDeleteModelResult>;
		test: (id: string) => Promise<AgentTestModelResult>;
	};

	constructor(private readonly transport: AgentTransport) {
		this.sessions = {
			list: (projectId, options) => this.listSessions(projectId, options),
			create: (projectId, options) => this.createSession(projectId, options),
			merge: (projectId, sessionId, options) =>
				this.mergeSession(projectId, sessionId, options),
			archive: (projectId, sessionId, options) =>
				this.archiveSession(projectId, sessionId, options),
		};
		this.schedules = {
			list: (projectId) => this.listSchedules(projectId),
			create: (projectId, options) => this.createSchedule(projectId, options),
			update: (projectId, scheduleId, options) =>
				this.updateSchedule(projectId, scheduleId, options),
			delete: (projectId, scheduleId) =>
				this.deleteSchedule(projectId, scheduleId),
		};
		this.webhooks = {
			list: (projectId) => this.listWebhooks(projectId),
			create: (projectId, options) => this.createWebhook(projectId, options),
			update: (projectId, webhookId, options) =>
				this.updateWebhook(projectId, webhookId, options),
			delete: (projectId, webhookId) =>
				this.deleteWebhook(projectId, webhookId),
			test: (projectId, webhookId) => this.testWebhook(projectId, webhookId),
		};
		this.models = {
			list: (options) => this.listModels(options),
			create: (options) => this.createModel(options),
			update: (id, options) => this.updateModel(id, options),
			delete: (id) => this.deleteModel(id),
			test: (id) => this.testModel(id),
		};
	}

	private async request<T>(
		method: "GET" | "POST" | "PATCH" | "DELETE",
		path: string,
		body?: unknown,
		options?: { idempotent?: boolean; extraHeaders?: Record<string, string> }
	): Promise<T> {
		const headers = options?.extraHeaders
			? { ...this.transport.headers, ...options.extraHeaders }
			: this.transport.headers;
		const response = await fetchWithRetry(
			`${this.transport.baseUrl}${path}`,
			{
				method,
				headers,
				...(body !== undefined ? { body: JSON.stringify(body) } : {}),
			},
			{
				timeoutMs: this.transport.timeout ?? DEFAULT_TIMEOUT_MS,
				retries: this.transport.retries ?? DEFAULT_RETRIES,
				retryBaseDelayMs: this.transport.retryBaseDelayMs,
				idempotent: options?.idempotent,
			}
		);
		if (!response.ok) throw await errorFromResponse(response);
		return (await response.json()) as T;
	}

	private projectPath(projectId: string, rest = ""): string {
		return `/agent/projects/${encodeURIComponent(projectId)}${rest}`;
	}

	private modelPath(id?: string, rest = ""): string {
		return id === undefined
			? `/agent/models${rest}`
			: `/agent/models/${encodeURIComponent(id)}${rest}`;
	}

	/**
	 * Create a project from a prompt. The agent starts working right away.
	 *
	 * @example
	 * ```typescript
	 * const { projectId } = await client.agent.createProject({ prompt: "A habit tracker with streaks" });
	 * ```
	 */
	async createProject(
		options: AgentCreateProjectOptions
	): Promise<AgentProject> {
		return this.request<AgentProject>("POST", "/agent/projects", options, {
			idempotent: Boolean(options.idempotencyKey),
		});
	}

	/**
	 * Send the agent a message. Returns once the agent has accepted it (202);
	 * follow the reply with {@link stream}.
	 */
	async send(
		projectId: string,
		options: AgentSendOptions
	): Promise<AgentMessageAccepted> {
		return this.request<AgentMessageAccepted>(
			"POST",
			this.projectPath(projectId, "/messages"),
			options
		);
	}

	/**
	 * Trigger a build run (`all: false` builds the next task; `all: true` builds every remaining task).
	 * Supports `effort` (`"auto" | "low" | "medium" | "high"`), `maxCredits`, and `model` (e.g. `"custom::<slug>"`).
	 */
	async build(
		projectId: string,
		options: AgentBuildOptions = {}
	): Promise<AgentBuildAccepted> {
		return this.request<AgentBuildAccepted>(
			"POST",
			this.projectPath(projectId, "/build"),
			options
		);
	}

	/** Build the next task in the plan (or `task`, a custom one). */
	async buildNext(
		projectId: string,
		options: AgentBuildNextOptions = {}
	): Promise<AgentBuildAccepted> {
		return this.request<AgentBuildAccepted>(
			"POST",
			this.projectPath(projectId, "/build"),
			{ ...options, all: false }
		);
	}

	/** Build every remaining task in the plan. */
	async buildAll(
		projectId: string,
		options: AgentBuildAllOptions = {}
	): Promise<AgentBuildAccepted> {
		return this.request<AgentBuildAccepted>(
			"POST",
			this.projectPath(projectId, "/build"),
			{ ...options, all: true }
		);
	}

	/** Plan progress, whether the agent is running, and credits used so far. */
	async status(
		projectId: string,
		options: { sessionId?: string } = {}
	): Promise<AgentStatus> {
		const query = options.sessionId
			? `?sessionId=${encodeURIComponent(options.sessionId)}`
			: "";
		return this.request<AgentStatus>(
			"GET",
			this.projectPath(projectId, `/status${query}`)
		);
	}

	/** Stop the running agent (one session, or every run on the project). */
	async stop(
		projectId: string,
		options: { sessionId?: string } = {}
	): Promise<AgentStopResult> {
		return this.request<AgentStopResult>(
			"POST",
			this.projectPath(projectId, "/stop"),
			options
		);
	}

	// ── Sessions ──────────────────────────────────────────

	/** List active (or all, with `includeArchived: true`) sessions on a project. */
	async listSessions(
		projectId: string,
		options: AgentListSessionsOptions = {}
	): Promise<AgentSessionListResponse> {
		const query = options.includeArchived ? "?includeArchived=true" : "";
		return this.request<AgentSessionListResponse>(
			"GET",
			this.projectPath(projectId, `/sessions${query}`)
		);
	}

	/** Create a new session (or fork from `forkFromSessionId`). */
	async createSession(
		projectId: string,
		options: AgentCreateSessionOptions
	): Promise<AgentSessionCreateResponse> {
		return this.request<AgentSessionCreateResponse>(
			"POST",
			this.projectPath(projectId, "/sessions"),
			options
		);
	}

	/** Merge a forked session back into another session (default: Main). */
	async mergeSession(
		projectId: string,
		sessionId: string,
		options: AgentMergeSessionOptions = {}
	): Promise<AgentMergeSessionResult> {
		return this.request<AgentMergeSessionResult>(
			"POST",
			this.projectPath(
				projectId,
				`/sessions/${encodeURIComponent(sessionId)}/merge`
			),
			options
		);
	}

	/** Archive a session (optionally deleting its git branch with `deleteBranch: true`). */
	async archiveSession(
		projectId: string,
		sessionId: string,
		options: AgentArchiveSessionOptions = {}
	): Promise<AgentArchiveSessionResult> {
		const query = options.deleteBranch ? "?deleteBranch=true" : "";
		return this.request<AgentArchiveSessionResult>(
			"DELETE",
			this.projectPath(
				projectId,
				`/sessions/${encodeURIComponent(sessionId)}${query}`
			)
		);
	}

	// ── Sprints, Todos & Questions ────────────────────────

	/** List project sprints with optional `sessionId`, `status`, and `limit` filters. */
	async listSprints(
		projectId: string,
		options: AgentListSprintsOptions = {}
	): Promise<AgentSprintListResponse> {
		const params = new URLSearchParams();
		if (options.sessionId) params.set("sessionId", options.sessionId);
		if (options.status) {
			params.set(
				"status",
				Array.isArray(options.status)
					? options.status.join(",")
					: options.status
			);
		}
		if (options.limit !== undefined) {
			params.set("limit", String(options.limit));
		}
		const qs = params.toString();
		return this.request<AgentSprintListResponse>(
			"GET",
			this.projectPath(projectId, `/sprints${qs ? `?${qs}` : ""}`)
		);
	}

	/**
	 * Read the latest workflow todos for a project (optionally scoped to a
	 * `sessionId` or `nodeId`).
	 */
	async getTodos(
		projectId: string,
		sessionIdOrOptions?: string | AgentGetTodosOptions
	): Promise<AgentTodosResponse> {
		const opts: AgentGetTodosOptions =
			typeof sessionIdOrOptions === "string"
				? { sessionId: sessionIdOrOptions }
				: sessionIdOrOptions ?? {};
		const params = new URLSearchParams();
		if (opts.sessionId) params.set("sessionId", opts.sessionId);
		if (opts.nodeId) params.set("nodeId", opts.nodeId);
		const qs = params.toString();
		return this.request<AgentTodosResponse>(
			"GET",
			this.projectPath(projectId, `/todos${qs ? `?${qs}` : ""}`)
		);
	}

	/**
	 * Answer an `ask_question` prompt emitted by the agent.
	 *
	 * Accepts a plain string answer (submitted as `customText` for question 0),
	 * a single `AgentQuestionAnswer`, an array of `AgentQuestionAnswer`, or
	 * `{ answers: AgentQuestionAnswer[] }`.
	 */
	async answerQuestion(
		projectId: string,
		questionId: string,
		answer: AgentAnswerQuestionInput
	): Promise<AgentAnswerQuestionResult> {
		const answers = normalizeQuestionAnswers(answer);
		return this.request<AgentAnswerQuestionResult>(
			"POST",
			this.projectPath(
				projectId,
				`/questions/${encodeURIComponent(questionId)}/answer`
			),
			{ answers }
		);
	}

	// ── Schedules ─────────────────────────────────────────

	/** List scheduled runs configured on a project. */
	async listSchedules(projectId: string): Promise<AgentScheduleListResponse> {
		return this.request<AgentScheduleListResponse>(
			"GET",
			this.projectPath(projectId, "/schedules")
		);
	}

	/** Create a scheduled run on a project. */
	async createSchedule(
		projectId: string,
		options: AgentCreateScheduleOptions
	): Promise<AgentScheduleResponse> {
		return this.request<AgentScheduleResponse>(
			"POST",
			this.projectPath(projectId, "/schedules"),
			options
		);
	}

	/** Pause or resume a scheduled run. */
	async updateSchedule(
		projectId: string,
		scheduleId: string,
		options: AgentUpdateScheduleOptions
	): Promise<AgentScheduleResponse> {
		return this.request<AgentScheduleResponse>(
			"PATCH",
			this.projectPath(
				projectId,
				`/schedules/${encodeURIComponent(scheduleId)}`
			),
			options
		);
	}

	/** Remove a scheduled run. */
	async deleteSchedule(
		projectId: string,
		scheduleId: string
	): Promise<AgentDeleteScheduleResult> {
		return this.request<AgentDeleteScheduleResult>(
			"DELETE",
			this.projectPath(
				projectId,
				`/schedules/${encodeURIComponent(scheduleId)}`
			)
		);
	}

	// ── Commands ──────────────────────────────────────────

	/**
	 * Run a safe server-side slash command (`compact`, `context`, `btw`,
	 * `review`, `security-review`).
	 */
	async runCommand(
		projectId: string,
		name: AgentCommandName | (string & {}),
		args: AgentRunCommandOptions = {}
	): Promise<AgentCommandResult> {
		return this.request<AgentCommandResult>(
			"POST",
			this.projectPath(projectId, `/commands/${encodeURIComponent(name)}`),
			args
		);
	}

	// ── Webhooks ──────────────────────────────────────────

	/** List outbound webhooks configured on a project. */
	async listWebhooks(projectId: string): Promise<AgentWebhookListResponse> {
		return this.request<AgentWebhookListResponse>(
			"GET",
			this.projectPath(projectId, "/webhooks")
		);
	}

	/** Create an outbound webhook on a project. */
	async createWebhook(
		projectId: string,
		options: AgentCreateWebhookOptions
	): Promise<AgentWebhookResponse> {
		return this.request<AgentWebhookResponse>(
			"POST",
			this.projectPath(projectId, "/webhooks"),
			options
		);
	}

	/** Update an outbound webhook (URL, events, enabled state, or secret rotation). */
	async updateWebhook(
		projectId: string,
		webhookId: string,
		options: AgentUpdateWebhookOptions
	): Promise<AgentWebhookResponse> {
		return this.request<AgentWebhookResponse>(
			"PATCH",
			this.projectPath(
				projectId,
				`/webhooks/${encodeURIComponent(webhookId)}`
			),
			options
		);
	}

	/** Delete an outbound webhook from a project. */
	async deleteWebhook(
		projectId: string,
		webhookId: string
	): Promise<AgentDeleteWebhookResult> {
		return this.request<AgentDeleteWebhookResult>(
			"DELETE",
			this.projectPath(
				projectId,
				`/webhooks/${encodeURIComponent(webhookId)}`
			)
		);
	}

	/** Send a test event delivery to a configured webhook. */
	async testWebhook(
		projectId: string,
		webhookId: string
	): Promise<AgentTestWebhookResult> {
		return this.request<AgentTestWebhookResult>(
			"POST",
			this.projectPath(
				projectId,
				`/webhooks/${encodeURIComponent(webhookId)}/test`
			),
			{}
		);
	}

	// ── Custom Model Endpoints ────────────────────────────

	/** List workspace custom model endpoints (optionally filtered by `projectId`). */
	async listModels(
		options: AgentListModelsOptions = {}
	): Promise<AgentCustomModelListResponse> {
		const query = options.projectId
			? `?projectId=${encodeURIComponent(options.projectId)}`
			: "";
		return this.request<AgentCustomModelListResponse>(
			"GET",
			this.modelPath(undefined, query)
		);
	}

	/** Create a workspace custom model endpoint (e.g. self-hosted vLLM, Ollama, or OpenAI/Anthropic-compatible gateway). */
	async createModel(
		options: AgentCreateModelOptions
	): Promise<AgentCustomModelResponse> {
		return this.request<AgentCustomModelResponse>(
			"POST",
			this.modelPath(),
			options
		);
	}

	/** Update an existing workspace custom model endpoint. */
	async updateModel(
		id: string,
		options: AgentUpdateModelOptions
	): Promise<AgentCustomModelResponse> {
		return this.request<AgentCustomModelResponse>(
			"PATCH",
			this.modelPath(id),
			options
		);
	}

	/** Delete a workspace custom model endpoint. */
	async deleteModel(id: string): Promise<AgentDeleteModelResult> {
		return this.request<AgentDeleteModelResult>("DELETE", this.modelPath(id));
	}

	/** Test connectivity and model discovery for a workspace custom model endpoint. */
	async testModel(id: string): Promise<AgentTestModelResult> {
		return this.request<AgentTestModelResult>(
			"POST",
			this.modelPath(id, "/test"),
			{}
		);
	}

	/**
	 * Stream what the agent does: `message.delta`, `message`, `tool`,
	 * `ask_question`, `error`, `sprint.phase`, `background_job`, `status`,
	 * `done` and `cursor` events. Ends after `done` unless `untilDone: false`;
	 * reconnects from the last cursor when the connection drops.
	 *
	 * @example
	 * ```typescript
	 * for await (const ev of client.agent.stream(projectId)) {
	 *   if (ev.event === "message.delta") process.stdout.write(ev.data.delta);
	 * }
	 * ```
	 */
	async *stream(
		projectId: string,
		options: AgentStreamOptions = {}
	): AsyncGenerator<AgentEvent> {
		const untilDone = options.untilDone ?? true;
		const maxReconnects = options.maxReconnects ?? 5;
		const yieldErrors = options.yieldErrors ?? false;
		let cursor = options.cursor;
		let reconnects = 0;
		while (true) {
			const params = new URLSearchParams();
			if (options.sessionId) params.set("sessionId", options.sessionId);
			if (cursor) params.set("cursor", cursor);
			const qs = params.toString();
			let response: Response;
			try {
				response = await fetch(
					`${this.transport.baseUrl}${this.projectPath(
						projectId,
						`/events${qs ? `?${qs}` : ""}`
					)}`,
					{
						method: "GET",
						headers: { ...this.transport.headers, Accept: "text/event-stream" },
						signal: options.signal,
					}
				);
			} catch (error) {
				if (options.signal?.aborted) return;
				if (reconnects >= maxReconnects) {
					throw new PredevAPIError(
						`Request failed: ${
							error instanceof Error ? error.message : String(error)
						}`
					);
				}
				const delayMs = computeReconnectDelayMs(reconnects);
				reconnects += 1;
				if (!(await sleepWithAbort(delayMs, options.signal))) return;
				continue;
			}
			if (!response.ok) throw await errorFromResponse(response);
			if (!response.body) throw new PredevAPIError("No response body");

			const connectedAt = Date.now();
			let receivedMeaningfulEvent = false;
			let streamError: unknown;
			let hasStreamError = false;

			try {
				for await (const frame of parseSSE(response.body)) {
					let data: any;
					try {
						data = JSON.parse(frame.data);
					} catch {
						continue;
					}
					if (frame.event === "error") {
						if (yieldErrors) {
							receivedMeaningfulEvent = true;
							yield { event: "error", data } as AgentEvent;
							continue;
						}
						throw exceptionForCode(
							data?.code,
							data?.error || data?.message || "Agent stream error",
							data?.actionUrl,
							{ code: data?.code, details: data }
						);
					}
					if (frame.event === "cursor" && data?.cursor) cursor = data.cursor;
					if (!NON_MEANINGFUL_SSE_EVENTS.has(frame.event)) {
						receivedMeaningfulEvent = true;
					}
					yield { event: frame.event, data } as AgentEvent;
					if (frame.event === "done" && untilDone) return;
				}
			} catch (error) {
				if (error instanceof PredevAPIError) throw error;
				await response.body?.cancel?.().catch(() => {});
				if (options.signal?.aborted) return;
				streamError = error;
				hasStreamError = true;
			}

			if (options.signal?.aborted) return;

			if (
				receivedMeaningfulEvent ||
				Date.now() - connectedAt >= SSE_STABLE_CONNECTION_MS
			) {
				reconnects = 0;
			}

			if (hasStreamError) {
				if (reconnects >= maxReconnects) {
					throw new PredevAPIError(
						`Stream failed: ${
							streamError instanceof Error
								? streamError.message
								: String(streamError)
						}`
					);
				}
			} else if (reconnects >= maxReconnects) {
				return;
			}

			const delayMs = computeReconnectDelayMs(reconnects);
			reconnects += 1;
			if (!(await sleepWithAbort(delayMs, options.signal))) return;
		}
	}
}
