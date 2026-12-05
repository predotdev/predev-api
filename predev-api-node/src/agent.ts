/**
 * `client.agent` — build with the pre.dev agent from code.
 *
 * Create a project from a prompt, talk to the agent, stream what it does,
 * build the plan task by task, check progress and stop it. Every method calls
 * the Agent API (`/agent/projects/...`) with the client's API key.
 */

import type {
	AgentBuildAccepted,
	AgentBuildAllOptions,
	AgentBuildNextOptions,
	AgentCreateProjectOptions,
	AgentEvent,
	AgentMessageAccepted,
	AgentProject,
	AgentSendOptions,
	AgentStatus,
	AgentStopResult,
	AgentStreamOptions,
	ErrorResponse,
} from "./types.js";
import {
	AuthenticationError,
	PredevAPIError,
	RateLimitError,
	exceptionForCode,
} from "./exceptions.js";

/** What the namespace needs from the client. */
export interface AgentTransport {
	baseUrl: string;
	headers: Record<string, string>;
}

/** Turn a non-2xx response into the right typed exception. */
export async function errorFromResponse(response: Response): Promise<PredevAPIError> {
	let body: ErrorResponse | undefined;
	let message = `HTTP ${response.status}`;
	try {
		body = (await response.json()) as ErrorResponse;
		message = body.error || body.message || JSON.stringify(body);
	} catch {
		/* keep `HTTP <status>` */
	}
	if (body?.code) return exceptionForCode(body.code, message, body.actionUrl);
	if (response.status === 401) return new AuthenticationError("Invalid API key");
	if (response.status === 429) return new RateLimitError(message);
	return new PredevAPIError(`API request failed with status ${response.status}: ${message}`);
}

/** One parsed Server-Sent Event. */
export interface SSEFrame {
	event: string;
	data: string;
	id?: string;
}

/** Parse an SSE byte stream into frames (comments and `retry:` are skipped). */
export async function* parseSSE(body: ReadableStream<Uint8Array>): AsyncGenerator<SSEFrame> {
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
					if (data.length) yield { event: event || "message", data: data.join("\n"), ...(id ? { id } : {}) };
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
	} finally {
		reader.releaseLock();
	}
}

export class AgentClient {
	constructor(private readonly transport: AgentTransport) {}

	private async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
		let response: Response;
		try {
			response = await fetch(`${this.transport.baseUrl}${path}`, {
				method,
				headers: this.transport.headers,
				...(body !== undefined ? { body: JSON.stringify(body) } : {}),
			});
		} catch (error) {
			throw new PredevAPIError(`Request failed: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (!response.ok) throw await errorFromResponse(response);
		return (await response.json()) as T;
	}

	private projectPath(projectId: string, rest = ""): string {
		return `/agent/projects/${encodeURIComponent(projectId)}${rest}`;
	}

	/**
	 * Create a project from a prompt. The agent starts working right away.
	 *
	 * @example
	 * ```typescript
	 * const { projectId } = await client.agent.createProject({ prompt: "A habit tracker with streaks" });
	 * ```
	 */
	async createProject(options: AgentCreateProjectOptions): Promise<AgentProject> {
		return this.request<AgentProject>("POST", "/agent/projects", options);
	}

	/**
	 * Send the agent a message. Returns once the agent has accepted it (202);
	 * follow the reply with {@link stream}.
	 */
	async send(projectId: string, options: AgentSendOptions): Promise<AgentMessageAccepted> {
		return this.request<AgentMessageAccepted>("POST", this.projectPath(projectId, "/messages"), options);
	}

	/** Build the next task in the plan (or `task`, a custom one). */
	async buildNext(projectId: string, options: AgentBuildNextOptions = {}): Promise<AgentBuildAccepted> {
		return this.request<AgentBuildAccepted>("POST", this.projectPath(projectId, "/build"), { ...options, all: false });
	}

	/** Build every remaining task in the plan. */
	async buildAll(projectId: string, options: AgentBuildAllOptions = {}): Promise<AgentBuildAccepted> {
		return this.request<AgentBuildAccepted>("POST", this.projectPath(projectId, "/build"), { ...options, all: true });
	}

	/** Plan progress, whether the agent is running, and credits used so far. */
	async status(projectId: string, options: { sessionId?: string } = {}): Promise<AgentStatus> {
		const query = options.sessionId ? `?sessionId=${encodeURIComponent(options.sessionId)}` : "";
		return this.request<AgentStatus>("GET", this.projectPath(projectId, `/status${query}`));
	}

	/** Stop the running agent (one session, or every run on the project). */
	async stop(projectId: string, options: { sessionId?: string } = {}): Promise<AgentStopResult> {
		return this.request<AgentStopResult>("POST", this.projectPath(projectId, "/stop"), options);
	}

	/**
	 * Stream what the agent does: `message.delta`, `message`, `tool`,
	 * `status`, `done` and `cursor` events. Ends after `done` unless
	 * `untilDone: false`; reconnects from the last cursor when the connection
	 * drops.
	 *
	 * @example
	 * ```typescript
	 * for await (const ev of client.agent.stream(projectId)) {
	 *   if (ev.event === "message.delta") process.stdout.write(ev.data.delta);
	 * }
	 * ```
	 */
	async *stream(projectId: string, options: AgentStreamOptions = {}): AsyncGenerator<AgentEvent> {
		const untilDone = options.untilDone ?? true;
		const maxReconnects = options.maxReconnects ?? 5;
		let cursor = options.cursor;
		let reconnects = 0;
		while (true) {
			const params = new URLSearchParams();
			if (options.sessionId) params.set("sessionId", options.sessionId);
			if (cursor) params.set("cursor", cursor);
			const qs = params.toString();
			let response: Response;
			try {
				response = await fetch(`${this.transport.baseUrl}${this.projectPath(projectId, `/events${qs ? `?${qs}` : ""}`)}`, {
					method: "GET",
					headers: { ...this.transport.headers, Accept: "text/event-stream" },
					signal: options.signal,
				});
			} catch (error) {
				if (options.signal?.aborted) return;
				if (reconnects++ < maxReconnects) continue;
				throw new PredevAPIError(`Request failed: ${error instanceof Error ? error.message : String(error)}`);
			}
			if (!response.ok) throw await errorFromResponse(response);
			if (!response.body) throw new PredevAPIError("No response body");

			try {
				for await (const frame of parseSSE(response.body)) {
					let data: any;
					try {
						data = JSON.parse(frame.data);
					} catch {
						continue;
					}
					if (frame.event === "error") {
						throw exceptionForCode(data?.code, data?.error || data?.message || "Agent stream error", data?.actionUrl);
					}
					if (frame.event === "cursor" && data?.cursor) cursor = data.cursor;
					reconnects = 0;
					yield { event: frame.event, data } as AgentEvent;
					if (frame.event === "done" && untilDone) return;
				}
			} catch (error) {
				if (error instanceof PredevAPIError) throw error;
				if (options.signal?.aborted) return;
				if (reconnects++ >= maxReconnects) {
					throw new PredevAPIError(`Stream failed: ${error instanceof Error ? error.message : String(error)}`);
				}
				continue;
			}
			// The server closed the stream cleanly: reconnect from the cursor.
			if (options.signal?.aborted || reconnects++ >= maxReconnects) return;
		}
	}
}
