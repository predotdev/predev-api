/**
 * Client for the Pre.dev Architect API
 */

import type {
	PredevAPIConfig,
	SpecResponse,
	AsyncResponse,
	ErrorResponse,
	ListSpecsParams,
	FindSpecsParams,
	ListSpecsResponse,
	File,
	SpecGenOptions,
	CreditsBalanceResponse,
	GetPlanOptions,
	PlanResponse,
	BrowserAgentTask,
	BrowserAgentOptions,
	BrowserAgentResponse,
	BrowserAgentSSEMessage,
	BrowserAgentRunSSEMessage,
	BrowserAgentStatus,
	BrowserAgentCapacity,
} from "./types.js";
import { PredevAPIError, exceptionForCode } from "./exceptions.js";
import { AgentClient, parseSSE } from "./agent.js";
import {
	DEFAULT_RETRIES,
	DEFAULT_TIMEOUT_MS,
	errorFromResponse,
	fetchWithRetry,
} from "./http.js";

const MIME_BY_EXTENSION: Record<string, string> = {
	".pdf": "application/pdf",
	".doc": "application/msword",
	".docx":
		"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".txt": "text/plain",
	".md": "text/plain",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
};

function inferMimeType(filename: string): string {
	const dot = filename.lastIndexOf(".");
	if (dot >= 0) {
		const ext = filename.slice(dot).toLowerCase();
		if (MIME_BY_EXTENSION[ext]) {
			return MIME_BY_EXTENSION[ext];
		}
	}
	return "application/octet-stream";
}

function applyTaskDefaults(
	tasks: BrowserAgentTask[],
	options?: Pick<BrowserAgentOptions, "mode" | "maxSteps" | "maxDurationSeconds">
): BrowserAgentTask[] {
	if (
		!options ||
		(options.mode === undefined &&
			options.maxSteps === undefined &&
			options.maxDurationSeconds === undefined)
	) {
		return tasks;
	}
	return tasks.map((task) => ({
		...task,
		...(task.mode === undefined && options.mode !== undefined
			? { mode: options.mode }
			: {}),
		...(task.maxSteps === undefined && options.maxSteps !== undefined
			? { maxSteps: options.maxSteps }
			: {}),
		...(task.maxDurationSeconds === undefined &&
		options.maxDurationSeconds !== undefined
			? { maxDurationSeconds: options.maxDurationSeconds }
			: {}),
	}));
}

/**
 * Client for interacting with the Pre.dev Architect API.
 *
 * The API offers two main endpoints:
 * - Fast Spec: Generate comprehensive specs quickly (ideal for MVPs and prototypes)
 * - Deep Spec: Generate ultra-detailed specs for complex systems (enterprise-grade depth)
 *
 * File Upload Support:
 * - Browser/Web: Pass File or Blob objects directly
 * - Node.js: Pass {data: Buffer, name: string} objects
 * - Both environments automatically handle multipart/form-data encoding
 *
 * @example
 * ```typescript
 * import { PredevAPI } from 'predev-api';
 *
 * const client = new PredevAPI({ apiKey: 'your_api_key' });
 * const result = await client.fastSpec({
 *   input: 'Build a task management app',
 * });
 * ```
 */
export class PredevAPI {
	private apiKey: string;
	private baseUrl: string;
	private headers: Record<string, string>;
	private timeout: number;
	private retries: number;

	/**
	 * Build with the pre.dev agent: create a project, send messages, stream
	 * events, manage sessions, sprints, todos, schedules, commands & webhooks,
	 * build the plan, check status, stop.
	 */
	readonly agent: AgentClient;

	/**
	 * Create a new Pre.dev API client
	 *
	 * @param config - Configuration options
	 * @param config.apiKey - Your API key from pre.dev settings
	 * @param config.baseUrl - Base URL for the API (default: https://api.pre.dev)
	 * @param config.timeout - Request timeout in milliseconds (default: 60000)
	 * @param config.retries - Automatic retries on 429/502/503/504 for idempotent requests (default: 2)
	 * @param config.headers - Additional custom headers sent with every request
	 */
	constructor(config: PredevAPIConfig) {
		this.apiKey = config.apiKey;
		this.baseUrl = config.baseUrl?.replace(/\/$/, "") || "https://api.pre.dev";
		this.timeout = config.timeout ?? DEFAULT_TIMEOUT_MS;
		this.retries = config.retries ?? DEFAULT_RETRIES;

		// Set up headers with Authorization Bearer token + optional custom headers
		this.headers = {
			Authorization: `Bearer ${this.apiKey}`,
			"Content-Type": "application/json",
			...(config.headers || {}),
		};
		this.agent = new AgentClient({
			baseUrl: this.baseUrl,
			headers: this.headers,
			timeout: this.timeout,
			retries: this.retries,
		});
	}

	private multipartHeaders(): Record<string, string> {
		const out: Record<string, string> = {};
		for (const [key, value] of Object.entries(this.headers)) {
			if (key.toLowerCase() !== "content-type") {
				out[key] = value;
			}
		}
		return out;
	}

	private async fetchJSON<T>(
		url: string,
		init: RequestInit,
		options?: { idempotent?: boolean }
	): Promise<T> {
		const response = await fetchWithRetry(url, init, {
			timeoutMs: this.timeout,
			retries: this.retries,
			idempotent: options?.idempotent,
		});
		return this.handleResponse<T>(response);
	}

	/**
	 * Generate a fast specification for your project.
	 */
	async fastSpec(options: SpecGenOptions): Promise<SpecResponse> {
		return this.makeRequest(
			"/fast-spec",
			options.input,
			options.currentContext,
			options.docURLs,
			options.file
		);
	}

	/**
	 * Generate a deep specification for your project.
	 */
	async deepSpec(options: SpecGenOptions): Promise<SpecResponse> {
		return this.makeRequest(
			"/deep-spec",
			options.input,
			options.currentContext,
			options.docURLs,
			options.file
		);
	}

	/**
	 * Generate a fast specification asynchronously for your project.
	 */
	async fastSpecAsync(options: SpecGenOptions): Promise<AsyncResponse> {
		return this.makeRequestAsync(
			"/fast-spec",
			options.input,
			options.currentContext,
			options.docURLs,
			options.file
		);
	}

	/**
	 * Generate a deep specification asynchronously for your project.
	 */
	async deepSpecAsync(options: SpecGenOptions): Promise<AsyncResponse> {
		return this.makeRequestAsync(
			"/deep-spec",
			options.input,
			options.currentContext,
			options.docURLs,
			options.file
		);
	}

	/**
	 * Get the status of an async specification generation request.
	 */
	async getSpecStatus(specId: string): Promise<SpecResponse> {
		const url = `${this.baseUrl}/spec-status/${encodeURIComponent(specId)}`;
		return this.fetchJSON<SpecResponse>(url, {
			method: "GET",
			headers: this.headers,
		});
	}

	/**
	 * Fetch the verified plan of a project (`GET /get-plan`).
	 *
	 * Pass a `projectId` string directly, or an options object with either
	 * `projectId` or `specId` and optional `format: "json" | "markdown"`.
	 */
	getPlan(
		projectId: string,
		options?: { format?: "json" }
	): Promise<PlanResponse>;
	getPlan(
		projectId: string,
		options: { format: "markdown" }
	): Promise<string>;
	getPlan(
		options: GetPlanOptions & { format: "markdown" }
	): Promise<string>;
	getPlan(options: GetPlanOptions): Promise<PlanResponse>;
	async getPlan(
		projectIdOrOptions: string | GetPlanOptions,
		options?: { format?: "json" | "markdown" }
	): Promise<PlanResponse | string> {
		const opts: GetPlanOptions =
			typeof projectIdOrOptions === "string"
				? { projectId: projectIdOrOptions, format: options?.format }
				: projectIdOrOptions;

		const queryParams = new URLSearchParams();
		if (opts.projectId) queryParams.set("projectId", opts.projectId);
		if (opts.specId) queryParams.set("specId", opts.specId);
		if (opts.format) queryParams.set("format", opts.format);

		const qs = queryParams.toString();
		const url = `${this.baseUrl}/get-plan${qs ? `?${qs}` : ""}`;

		const response = await fetchWithRetry(
			url,
			{
				method: "GET",
				headers: this.headers,
			},
			{
				timeoutMs: this.timeout,
				retries: this.retries,
			}
		);

		if (!response.ok) {
			throw await errorFromResponse(response);
		}
		if (opts.format === "markdown") {
			return response.text();
		}
		return (await response.json()) as PlanResponse;
	}

	/**
	 * List all specs with optional filtering and pagination.
	 */
	async listSpecs(params?: ListSpecsParams): Promise<ListSpecsResponse> {
		const queryParams = new URLSearchParams();

		if (params?.limit !== undefined) {
			queryParams.append("limit", params.limit.toString());
		}
		if (params?.skip !== undefined) {
			queryParams.append("skip", params.skip.toString());
		}
		if (params?.endpoint !== undefined) {
			queryParams.append("endpoint", params.endpoint);
		}
		if (params?.status !== undefined) {
			queryParams.append("status", params.status);
		}

		const queryString = queryParams.toString();
		const url = `${this.baseUrl}/list-specs${
			queryString ? `?${queryString}` : ""
		}`;

		return this.fetchJSON<ListSpecsResponse>(url, {
			method: "GET",
			headers: this.headers,
		});
	}

	/**
	 * Search for specs using regex patterns.
	 */
	async findSpecs(params: FindSpecsParams): Promise<ListSpecsResponse> {
		const queryParams = new URLSearchParams();

		queryParams.append("query", params.query);

		if (params.limit !== undefined) {
			queryParams.append("limit", params.limit.toString());
		}
		if (params.skip !== undefined) {
			queryParams.append("skip", params.skip.toString());
		}
		if (params.endpoint !== undefined) {
			queryParams.append("endpoint", params.endpoint);
		}
		if (params.status !== undefined) {
			queryParams.append("status", params.status);
		}

		const url = `${this.baseUrl}/find-specs?${queryParams.toString()}`;

		return this.fetchJSON<ListSpecsResponse>(url, {
			method: "GET",
			headers: this.headers,
		});
	}

	/**
	 * Get the current credits balance for the API key.
	 */
	async getCreditsBalance(): Promise<CreditsBalanceResponse> {
		const url = `${this.baseUrl}/credits-balance`;
		return this.fetchJSON<CreditsBalanceResponse>(url, {
			method: "GET",
			headers: this.headers,
		});
	}

	/**
	 * Run browser-agent automation tasks — scrape data, fill forms, navigate pages.
	 *
	 * Always pass an array of tasks (even for a single task). Each task has a URL
	 * and optional instruction, input data, output schema, `mode`, `maxSteps`,
	 * and `maxDurationSeconds`.
	 */
	browserAgent(
		tasks: BrowserAgentTask[],
		options: BrowserAgentOptions & { stream: true }
	): AsyncGenerator<BrowserAgentSSEMessage>;
	browserAgent(
		tasks: BrowserAgentTask[],
		options?: BrowserAgentOptions & { stream?: false }
	): Promise<BrowserAgentResponse>;
	browserAgent(
		tasks: BrowserAgentTask[],
		options?: BrowserAgentOptions
	): Promise<BrowserAgentResponse> | AsyncGenerator<BrowserAgentSSEMessage> {
		if (options?.stream) {
			return this._browserAgentStream(tasks, options);
		}

		const url = `${this.baseUrl}/browser-agent`;
		const normalizedTasks = applyTaskDefaults(tasks, options);
		const payload: Record<string, unknown> = {
			tasks: normalizedTasks,
		};
		if (options?.concurrency !== undefined) {
			payload.concurrency = options.concurrency;
		}
		if (options?.async !== undefined) {
			payload.async = options.async;
		}
		if (options?.idempotencyKey) {
			payload.idempotencyKey = options.idempotencyKey;
		}

		const headers: Record<string, string> = options?.idempotencyKey
			? { ...this.headers, "Idempotency-Key": options.idempotencyKey }
			: this.headers;

		return this.fetchJSON<BrowserAgentResponse>(
			url,
			{
				method: "POST",
				headers,
				body: JSON.stringify(payload),
			},
			{ idempotent: Boolean(options?.idempotencyKey) }
		);
	}

	/**
	 * Get the status + results of a browser-agent batch by ID. Works for both
	 * in-progress and completed batches — use with `async: true` submissions
	 * to poll for progress. Pass `includeEvents: true` to get the full timeline
	 * (screenshots, plans, actions, validations) for each task.
	 */
	async getBrowserAgent(
		id: string,
		options?: { includeEvents?: boolean }
	): Promise<BrowserAgentResponse> {
		const qs = options?.includeEvents ? "?includeEvents=true" : "";
		const url = `${this.baseUrl}/browser-agent/${encodeURIComponent(id)}${qs}`;
		return this.fetchJSON<BrowserAgentResponse>(url, {
			method: "GET",
			headers: this.headers,
		});
	}

	/**
	 * List browser-agent runs for the authenticated caller. Results are sorted
	 * by most recent. Filter by status (`'processing'` | `'completed'`) or
	 * paginate with `limit` / `skip`.
	 */
	async listBrowserAgents(params?: {
		limit?: number;
		skip?: number;
		status?: "processing" | "completed";
	}): Promise<{
		batches: BrowserAgentResponse[];
		total: number;
		hasMore: boolean;
	}> {
		const qs = new URLSearchParams();
		if (params?.limit != null) qs.set("limit", String(params.limit));
		if (params?.skip != null) qs.set("skip", String(params.skip));
		if (params?.status) qs.set("status", params.status);
		const url = `${this.baseUrl}/list-browser-agents${
			qs.toString() ? `?${qs}` : ""
		}`;
		return this.fetchJSON<{
			batches: BrowserAgentResponse[];
			total: number;
			hasMore: boolean;
		}>(url, { method: "GET", headers: this.headers });
	}

	/**
	 * Caller's live queue snapshot — useful for watching in-flight work
	 * against the per-user queue cap (1000 live tasks).
	 */
	async browserAgentStatus(): Promise<BrowserAgentStatus> {
		const url = `${this.baseUrl}/browser-agent-status`;
		return this.fetchJSON<BrowserAgentStatus>(url, {
			method: "GET",
			headers: this.headers,
		});
	}

	/**
	 * Global browser-agent sandbox pool & queue capacity snapshot
	 * (`GET /browser-agent-capacity`).
	 */
	async getBrowserAgentCapacity(): Promise<BrowserAgentCapacity> {
		const url = `${this.baseUrl}/browser-agent-capacity`;
		return this.fetchJSON<BrowserAgentCapacity>(url, {
			method: "GET",
			headers: this.headers,
		});
	}

	/**
	 * Attach to an existing browser-agent batch via SSE
	 * (`GET /browser-agent/:id/stream`).
	 *
	 * Emits an initial `snapshot`, live `batch_meta`, `task_event`, and
	 * `task_result` frames, and a terminal `done` frame.
	 */
	async *streamBrowserAgent(
		id: string,
		options?: { signal?: AbortSignal }
	): AsyncGenerator<BrowserAgentRunSSEMessage> {
		const url = `${this.baseUrl}/browser-agent/${encodeURIComponent(id)}/stream`;
		let response: Response;
		try {
			response = await fetch(url, {
				method: "GET",
				headers: { ...this.headers, Accept: "text/event-stream" },
				signal: options?.signal,
			});
		} catch (error) {
			if (options?.signal?.aborted) return;
			throw new PredevAPIError(
				`Request failed: ${
					error instanceof Error ? error.message : String(error)
				}`
			);
		}

		if (!response.ok) {
			throw await errorFromResponse(response);
		}
		if (!response.body) {
			throw new PredevAPIError("No response body");
		}

		for await (const frame of parseSSE(response.body)) {
			let data: any;
			try {
				data = JSON.parse(frame.data);
			} catch {
				continue;
			}
			if (frame.event === "error" && data && typeof data === "object") {
				const body = data as ErrorResponse;
				const msg = body.error || body.message || "Browser agent error";
				throw exceptionForCode(body.code, msg, body.actionUrl, {
					code: body.code,
					details: body,
				});
			}
			yield { event: frame.event, data } as BrowserAgentRunSSEMessage;
			if (frame.event === "done") return;
		}
	}

	/** @private SSE streaming implementation for `browserAgent(..., { stream: true })` */
	private async *_browserAgentStream(
		tasks: BrowserAgentTask[],
		options?: BrowserAgentOptions
	): AsyncGenerator<BrowserAgentSSEMessage> {
		const url = `${this.baseUrl}/browser-agent`;
		const normalizedTasks = applyTaskDefaults(tasks, options);
		const payload: Record<string, unknown> = {
			tasks: normalizedTasks,
			stream: true,
		};
		if (options?.concurrency !== undefined) {
			payload.concurrency = options.concurrency;
		}
		if (options?.idempotencyKey) {
			payload.idempotencyKey = options.idempotencyKey;
		}
		const headers: Record<string, string> = options?.idempotencyKey
			? { ...this.headers, "Idempotency-Key": options.idempotencyKey }
			: this.headers;

		let response: Response;
		try {
			response = await fetch(url, {
				method: "POST",
				headers,
				body: JSON.stringify(payload),
			});
		} catch (error) {
			throw new PredevAPIError(
				`Request failed: ${
					error instanceof Error ? error.message : String(error)
				}`
			);
		}

		if (!response.ok) {
			throw await errorFromResponse(response);
		}
		if (!response.body) throw new PredevAPIError("No response body");

		for await (const frame of parseSSE(response.body)) {
			let data: any;
			try {
				data = JSON.parse(frame.data);
			} catch {
				continue;
			}
			if (frame.event === "error" && data && typeof data === "object") {
				const body = data as ErrorResponse;
				const msg = body.error || body.message || "Browser agent error";
				throw exceptionForCode(body.code, msg, body.actionUrl, {
					code: body.code,
					details: body,
				});
			}
			yield { event: frame.event, data } as BrowserAgentSSEMessage;
		}
	}

	/**
	 * Make a POST request to the API
	 * @private
	 */
	private async makeRequest(
		endpoint: string,
		input: string,
		currentContext?: string,
		docURLs?: string[],
		file?: File
	): Promise<SpecResponse> {
		const url = `${this.baseUrl}${endpoint}`;

		if (file) {
			return this.makeRequestWithFile(
				url,
				input,
				currentContext,
				docURLs,
				file
			);
		}

		const payload: Record<string, any> = {
			input,
		};

		if (currentContext !== undefined) {
			payload.currentContext = currentContext;
		}

		if (docURLs !== undefined) {
			payload.docURLs = docURLs;
		}

		return this.fetchJSON<SpecResponse>(url, {
			method: "POST",
			headers: this.headers,
			body: JSON.stringify(payload),
		});
	}

	/**
	 * Make an async POST request to the API
	 * @private
	 */
	private async makeRequestAsync(
		endpoint: string,
		input: string,
		currentContext?: string,
		docURLs?: string[],
		file?: File
	): Promise<AsyncResponse> {
		const url = `${this.baseUrl}${endpoint}`;

		if (file) {
			return this.makeRequestWithFileAsync(
				url,
				input,
				currentContext,
				docURLs,
				file
			);
		}

		const payload: Record<string, any> = {
			input,
			async: true,
		};

		if (currentContext !== undefined) {
			payload.currentContext = currentContext;
		}

		if (docURLs !== undefined) {
			payload.docURLs = docURLs;
		}

		return this.fetchJSON<AsyncResponse>(url, {
			method: "POST",
			headers: this.headers,
			body: JSON.stringify(payload),
		});
	}

	private async makeRequestWithFile(
		url: string,
		input: string,
		currentContext: string | undefined,
		docURLs: string[] | undefined,
		file: File
	): Promise<SpecResponse> {
		const formData = new FormData();
		formData.append("input", input);

		if (currentContext !== undefined) {
			formData.append("currentContext", currentContext);
		}

		if (docURLs !== undefined) {
			formData.append("docURLs", JSON.stringify(docURLs));
		}

		const fileToUpload = await this.normalizeFile(file);
		formData.append("file", fileToUpload, this.getFileName(file));

		return this.fetchJSON<SpecResponse>(url, {
			method: "POST",
			headers: this.multipartHeaders(),
			body: formData,
		});
	}

	private async makeRequestWithFileAsync(
		url: string,
		input: string,
		currentContext: string | undefined,
		docURLs: string[] | undefined,
		file: File
	): Promise<AsyncResponse> {
		const formData = new FormData();
		formData.append("input", input);
		formData.append("async", "true");

		if (currentContext !== undefined) {
			formData.append("currentContext", currentContext);
		}

		if (docURLs !== undefined) {
			formData.append("docURLs", JSON.stringify(docURLs));
		}

		const fileToUpload = await this.normalizeFile(file);
		formData.append("file", fileToUpload, this.getFileName(file));

		return this.fetchJSON<AsyncResponse>(url, {
			method: "POST",
			headers: this.multipartHeaders(),
			body: formData,
		});
	}

	private async normalizeFile(file: File): Promise<Blob> {
		if (file instanceof Blob) {
			return file;
		}
		return new Blob([file.data], { type: inferMimeType(file.name) });
	}

	private getFileName(file: File): string {
		if (file instanceof Blob) {
			const named = (file as any).name;
			if (typeof named === "string" && named) return named;
			if (file.type) {
				const ext = file.type === "application/pdf" ? ".pdf" : ".txt";
				return `upload${ext}`;
			}
			return "upload.txt";
		}
		return file.name || "upload.txt";
	}

	/**
	 * Handle API response and raise appropriate exceptions
	 * @private
	 */
	private async handleResponse<T>(response: Response): Promise<T> {
		if (response.ok) {
			return (await response.json()) as T;
		}
		throw await errorFromResponse(response);
	}
}
