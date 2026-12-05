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
	BrowserAgentTask,
	BrowserAgentResponse,
	BrowserAgentSSEMessage,
	BrowserAgentStatus,
} from "./types.js";
import {
	PredevAPIError,
	AuthenticationError,
	RateLimitError,
	exceptionForCode,
} from "./exceptions.js";
import { AgentClient } from "./agent.js";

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
 * // Web/Browser usage
 * const client = new PredevAPI({ apiKey: 'your_api_key' });
 * const fileInput = document.querySelector('input[type="file"]');
 * const result = await client.fastSpec({
 *   input: 'Build a task management app',
 *   file: fileInput.files[0]  // Pass File directly
 * });
 *
 * // Node.js usage
 * import fs from 'fs';
 * const result = await client.fastSpec({
 *   input: 'Build based on these requirements',
 *   file: {
 *     data: fs.readFileSync('requirements.pdf'),
 *     name: 'requirements.pdf'
 *   }
 * });
 * ```
 */
export class PredevAPI {
	private apiKey: string;
	private baseUrl: string;
	private headers: Record<string, string>;

	/**
	 * Build with the pre.dev agent: create a project, send messages, stream
	 * events, build the plan, check status, stop.
	 */
	readonly agent: AgentClient;

	/**
	 * Create a new Pre.dev API client
	 *
	 * @param config - Configuration options
	 * @param config.apiKey - Your API key from pre.dev settings
	 * @param config.baseUrl - Base URL for the API (default: https://api.pre.dev)
	 */
	constructor(config: PredevAPIConfig) {
		this.apiKey = config.apiKey;
		this.baseUrl = config.baseUrl?.replace(/\/$/, "") || "https://api.pre.dev";

		// Set up headers with Authorization Bearer token
		this.headers = {
			Authorization: `Bearer ${this.apiKey}`,
			"Content-Type": "application/json",
		};
		this.agent = new AgentClient({ baseUrl: this.baseUrl, headers: this.headers });
	}

	/**
	 * Generate a fast specification for your project.
	 *
	 * Perfect for MVPs and prototypes with balanced depth and speed.
	 *
	 * @param options - Options for generating the spec
	 * @param options.input - Description of the project or feature to generate specs for
	 * @param options.currentContext - Existing project/codebase context. When omitted, generates full new project spec. When provided, generates feature addition spec.
	 * @param options.docURLs - Array of documentation URLs to reference (e.g., API docs, design systems)
	 * @param options.file - Optional file to upload (Blob in browsers, or {data: Buffer, name: string} in Node.js)
	 * @returns Promise resolving to the API response
	 *
	 * @throws {AuthenticationError} If authentication fails
	 * @throws {RateLimitError} If rate limit is exceeded
	 * @throws {PredevAPIError} For other API errors
	 *
	 * @example
	 * ```typescript
	 * const result = await client.fastSpec({
	 *   input: 'Build a task management app with team collaboration',
	 *   file: blob // Browser: File or Blob; Node.js: {data: Buffer, name: string}
	 * });
	 * ```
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
	 *
	 * Ultra-detailed specifications for complex systems with enterprise-grade depth
	 * and comprehensive analysis.
	 *
	 * @param options - Options for generating the spec
	 * @param options.input - Description of the project or feature to generate specs for
	 * @param options.currentContext - Existing project/codebase context. When omitted, generates full new project spec. When provided, generates feature addition spec.
	 * @param options.docURLs - Array of documentation URLs to reference (e.g., API docs, design systems)
	 * @param options.file - Optional file to upload (Blob in browsers, or {data: Buffer, name: string} in Node.js)
	 * @returns Promise resolving to the API response
	 *
	 * @throws {AuthenticationError} If authentication fails
	 * @throws {RateLimitError} If rate limit is exceeded
	 * @throws {PredevAPIError} For other API errors
	 *
	 * @example
	 * ```typescript
	 * const result = await client.deepSpec({
	 *   input: 'Build an enterprise resource planning system',
	 *   file: blob // Browser: File or Blob; Node.js: {data: Buffer, name: string}
	 * });
	 * ```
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
	 *
	 * Perfect for MVPs and prototypes with balanced depth and speed.
	 * Returns immediately with a request ID for polling the status.
	 *
	 * @param options - Options for generating the spec
	 * @param options.input - Description of the project or feature to generate specs for
	 * @param options.currentContext - Existing project/codebase context. When omitted, generates full new project spec. When provided, generates feature addition spec.
	 * @param options.docURLs - Array of documentation URLs to reference (e.g., API docs, design systems)
	 * @returns Promise resolving to an AsyncResponse with specId for polling
	 *
	 * @throws {AuthenticationError} If authentication fails
	 * @throws {RateLimitError} If rate limit is exceeded
	 * @throws {PredevAPIError} For other API errors
	 *
	 * @example
	 * ```typescript
	 * const result = await client.fastSpecAsync({
	 *   input: 'Build a task management app with team collaboration'
	 * });
	 * // Poll for status using result.specId
	 * const status = await client.getSpecStatus(result.specId);
	 * ```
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
	 *
	 * Ultra-detailed specifications for complex systems with enterprise-grade depth
	 * and comprehensive analysis. Returns immediately with a request ID for polling the status.
	 *
	 * @param options - Options for generating the spec
	 * @param options.input - Description of the project or feature to generate specs for
	 * @param options.currentContext - Existing project/codebase context. When omitted, generates full new project spec. When provided, generates feature addition spec.
	 * @param options.docURLs - Array of documentation URLs to reference (e.g., API docs, design systems)
	 * @returns Promise resolving to an AsyncResponse with specId for polling
	 *
	 * @throws {AuthenticationError} If authentication fails
	 * @throws {RateLimitError} If rate limit is exceeded
	 * @throws {PredevAPIError} For other API errors
	 *
	 * @example
	 * ```typescript
	 * const result = await client.deepSpecAsync({
	 *   input: 'Build an enterprise resource planning system'
	 * });
	 * // Poll for status using result.specId
	 * const status = await client.getSpecStatus(result.specId);
	 * ```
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
	 *
	 * @param specId - The ID of the specification request
	 * @returns Promise resolving to the API response with status information
	 *
	 * @throws {AuthenticationError} If authentication fails
	 * @throws {PredevAPIError} For other API errors
	 *
	 * @example
	 * ```typescript
	 * const status = await client.getSpecStatus('spec_123');
	 * console.log(status);
	 * ```
	 */
	async getSpecStatus(specId: string): Promise<SpecResponse> {
		const url = `${this.baseUrl}/spec-status/${specId}`;

		try {
			const response = await fetch(url, {
				method: "GET",
				headers: this.headers,
			});

			return this.handleResponse(response) as Promise<SpecResponse>;
		} catch (error) {
			if (error instanceof PredevAPIError) {
				throw error;
			}
			throw new PredevAPIError(
				`Request failed: ${
					error instanceof Error ? error.message : String(error)
				}`
			);
		}
	}

	/**
	 * List all specs with optional filtering and pagination.
	 *
	 * @param params - Query parameters for filtering and pagination
	 * @param params.limit - Results per page (1-100, default: 20)
	 * @param params.skip - Offset for pagination (default: 0)
	 * @param params.endpoint - Filter by endpoint: "fast_spec" or "deep_spec"
	 * @param params.status - Filter by status: "pending", "processing", "completed", or "failed"
	 * @returns Promise resolving to list of specs with metadata
	 *
	 * @throws {AuthenticationError} If authentication fails
	 * @throws {PredevAPIError} For other API errors
	 *
	 * @example
	 * ```typescript
	 * // Get first 20 specs
	 * const result = await client.listSpecs();
	 *
	 * // Get completed specs only
	 * const completed = await client.listSpecs({ status: 'completed' });
	 *
	 * // Paginate: get specs 20-40
	 * const page2 = await client.listSpecs({ skip: 20, limit: 20 });
	 * ```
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

		try {
			const response = await fetch(url, {
				method: "GET",
				headers: this.headers,
			});

			return this.handleResponse(response) as Promise<ListSpecsResponse>;
		} catch (error) {
			if (error instanceof PredevAPIError) {
				throw error;
			}
			throw new PredevAPIError(
				`Request failed: ${
					error instanceof Error ? error.message : String(error)
				}`
			);
		}
	}

	/**
	 * Search for specs using regex patterns.
	 *
	 * @param params - Query parameters for searching
	 * @param params.query - REQUIRED - Regex pattern (case-insensitive)
	 * @param params.limit - Results per page (1-100, default: 20)
	 * @param params.skip - Offset for pagination (default: 0)
	 * @param params.endpoint - Filter by endpoint: "fast_spec" or "deep_spec"
	 * @param params.status - Filter by status: "pending", "processing", "completed", or "failed"
	 * @returns Promise resolving to matching specs with metadata
	 *
	 * @throws {AuthenticationError} If authentication fails
	 * @throws {PredevAPIError} For other API errors
	 *
	 * @example
	 * ```typescript
	 * // Search for "payment" specs
	 * const result = await client.findSpecs({ query: 'payment' });
	 *
	 * // Search for specs starting with "Build"
	 * const builds = await client.findSpecs({ query: '^Build' });
	 *
	 * // Search: only completed specs mentioning "auth"
	 * const auth = await client.findSpecs({ query: 'auth', status: 'completed' });
	 * ```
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

		try {
			const response = await fetch(url, {
				method: "GET",
				headers: this.headers,
			});

			return this.handleResponse(response) as Promise<ListSpecsResponse>;
		} catch (error) {
			if (error instanceof PredevAPIError) {
				throw error;
			}
			throw new PredevAPIError(
				`Request failed: ${
					error instanceof Error ? error.message : String(error)
				}`
			);
		}
	}

	/**
	 * Get the current credits balance for the API key.
	 *
	 * @returns Promise resolving to the API response with credits balance
	 *
	 * @throws {AuthenticationError} If authentication fails
	 * @throws {PredevAPIError} For other API errors
	 *
	 * @example
	 * ```typescript
	 * const balance = await client.getCreditsBalance();
	 * console.log(balance);
	 * ```
	 */
	async getCreditsBalance(): Promise<CreditsBalanceResponse> {
		const url = `${this.baseUrl}/credits-balance`;

		try {
			const response = await fetch(url, {
				method: "GET",
				headers: this.headers,
			});

			return this.handleResponse(response) as Promise<CreditsBalanceResponse>;
		} catch (error) {
			if (error instanceof PredevAPIError) {
				throw error;
			}
			throw new PredevAPIError(
				`Request failed: ${
					error instanceof Error ? error.message : String(error)
				}`
			);
		}
	}

	/**
	 * Run browser-agent automation tasks — scrape data, fill forms, navigate pages.
	 *
	 * Always pass an array of tasks (even for a single task). Each task has a URL
	 * and optional instruction, input data, and output schema.
	 *
	 * @param tasks - Array of tasks to run
	 * @param options - Options for execution
	 * @param options.concurrency - Number of parallel browsers (default 5, max 20)
	 * @returns Promise resolving to batch result with per-task results
	 *
	 * @example
	 * ```typescript
	 * // Single scrape
	 * const result = await client.browserAgent([
	 *   { url: 'https://example.com', output: { type: 'object', properties: { heading: { type: 'string' } } } }
	 * ]);
	 *
	 * // Batch with concurrency
	 * const result = await client.browserAgent([
	 *   { url: 'https://a.com', instruction: 'Extract pricing', output: { ... } },
	 *   { url: 'https://b.com', instruction: 'Fill contact form', input: { name: 'Alice' } },
	 * ], { concurrency: 10 });
	 *
	 * // Stream mode — pass stream: true to get real-time SSE events
	 * for await (const msg of client.browserAgent([...], { stream: true })) {
	 *   if (msg.event === 'task_event') console.log(`[${msg.data.type}]`, msg.data.data);
	 *   if (msg.event === 'done') console.log('Done:', msg.data.totalCreditsUsed, 'credits');
	 * }
	 * ```
	 */
	browserAgent(
		tasks: BrowserAgentTask[],
		options: { concurrency?: number; stream: true; async?: boolean }
	): AsyncGenerator<BrowserAgentSSEMessage>;
	browserAgent(
		tasks: BrowserAgentTask[],
		options?: { concurrency?: number; stream?: false; async?: boolean }
	): Promise<BrowserAgentResponse>;
	browserAgent(
		tasks: BrowserAgentTask[],
		options?: { concurrency?: number; stream?: boolean; async?: boolean }
	): Promise<BrowserAgentResponse> | AsyncGenerator<BrowserAgentSSEMessage> {
		if (options?.stream) {
			return this._browserAgentStream(tasks, options);
		}

		const url = `${this.baseUrl}/browser-agent`;

		return (async () => {
			try {
				const response = await fetch(url, {
					method: "POST",
					headers: this.headers,
					body: JSON.stringify({
						tasks,
						concurrency: options?.concurrency,
						async: options?.async,
					}),
				});

				return this.handleResponse(response) as unknown as Promise<BrowserAgentResponse>;
			} catch (error) {
				if (error instanceof PredevAPIError) {
					throw error;
				}
				throw new PredevAPIError(
					`Request failed: ${error instanceof Error ? error.message : String(error)}`
				);
			}
		})();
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
		const url = `${this.baseUrl}/browser-agent/${id}${qs}`;
		try {
			const response = await fetch(url, {
				method: "GET",
				headers: this.headers,
			});
			return this.handleResponse(response) as unknown as Promise<BrowserAgentResponse>;
		} catch (error) {
			if (error instanceof PredevAPIError) throw error;
			throw new PredevAPIError(
				`Request failed: ${error instanceof Error ? error.message : String(error)}`
			);
		}
	}

	/**
	 * List browser-agent runs for the authenticated caller. Results are sorted
	 * by most recent. Filter by status (`'processing'` | `'completed'`) or
	 * paginate with `limit` / `skip`.
	 */
	async listBrowserAgents(params?: {
		limit?: number;
		skip?: number;
		status?: 'processing' | 'completed';
	}): Promise<{ batches: BrowserAgentResponse[]; total: number; hasMore: boolean }> {
		const qs = new URLSearchParams();
		if (params?.limit != null) qs.set('limit', String(params.limit));
		if (params?.skip != null) qs.set('skip', String(params.skip));
		if (params?.status) qs.set('status', params.status);
		const url = `${this.baseUrl}/list-browser-agents${qs.toString() ? `?${qs}` : ''}`;
		try {
			const response = await fetch(url, { method: 'GET', headers: this.headers });
			return this.handleResponse(response) as unknown as Promise<{
				batches: BrowserAgentResponse[];
				total: number;
				hasMore: boolean;
			}>;
		} catch (error) {
			if (error instanceof PredevAPIError) throw error;
			throw new PredevAPIError(
				`Request failed: ${error instanceof Error ? error.message : String(error)}`
			);
		}
	}

	/**
	 * Caller's live queue snapshot — useful for watching in-flight work
	 * against the per-user queue cap (1000 live tasks).
	 */
	async browserAgentStatus(): Promise<BrowserAgentStatus> {
		const url = `${this.baseUrl}/browser-agent-status`;
		try {
			const response = await fetch(url, { method: 'GET', headers: this.headers });
			return this.handleResponse(response) as unknown as Promise<BrowserAgentStatus>;
		} catch (error) {
			if (error instanceof PredevAPIError) throw error;
			throw new PredevAPIError(
				`Request failed: ${error instanceof Error ? error.message : String(error)}`
			);
		}
	}

	/** @private SSE streaming implementation */
	private async *_browserAgentStream(
		tasks: BrowserAgentTask[],
		options?: { concurrency?: number }
	): AsyncGenerator<BrowserAgentSSEMessage> {
		const url = `${this.baseUrl}/browser-agent`;

		const response = await fetch(url, {
			method: "POST",
			headers: this.headers,
			body: JSON.stringify({
				tasks,
				concurrency: options?.concurrency,
				stream: true,
			}),
		});

		if (!response.ok) {
			// Mirror handleResponse: parse the structured `{ error, code, actionUrl? }`
			// body so a 402 SSE rejection becomes the right typed exception instead
			// of a generic PredevAPIError with a status string.
			let errorBody: ErrorResponse | undefined;
			let errorMessage = `HTTP ${response.status}`;
			try {
				errorBody = (await response.json()) as ErrorResponse;
				errorMessage =
					errorBody.error || errorBody.message || JSON.stringify(errorBody);
			} catch {
				try {
					const text = await response.text();
					if (text) errorMessage = text;
				} catch {
					/* keep `HTTP <status>` fallback */
				}
			}
			if (errorBody?.code) {
				throw exceptionForCode(errorBody.code, errorMessage, errorBody.actionUrl);
			}
			if (response.status === 401) throw new AuthenticationError("Invalid API key");
			if (response.status === 429) throw new RateLimitError(errorMessage);
			throw new PredevAPIError(
				`API request failed with status ${response.status}: ${errorMessage}`,
			);
		}

		const reader = response.body?.getReader();
		if (!reader) throw new PredevAPIError("No response body");

		const decoder = new TextDecoder();
		let buffer = "";

		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;

				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split("\n");
				buffer = lines.pop() || "";

				let currentEvent = "";
				for (const line of lines) {
					if (line.startsWith("event: ")) {
						currentEvent = line.slice(7).trim();
					} else if (line.startsWith("data: ") && currentEvent) {
						const data = JSON.parse(line.slice(6));
						// Mid-stream `error` events carry the same `{ error, code, actionUrl? }`
						// shape as a non-2xx body — surface them as typed exceptions so
						// `for await (const ev of stream)` callers get a clean catch site.
						if (currentEvent === "error" && data && typeof data === "object") {
							const body = data as ErrorResponse;
							const msg =
								body.error || body.message || "Browser agent error";
							throw exceptionForCode(body.code, msg, body.actionUrl);
						}
						yield { event: currentEvent, data } as BrowserAgentSSEMessage;
						currentEvent = "";
					}
				}
			}
		} finally {
			reader.releaseLock();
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

		try {
			const response = await fetch(url, {
				method: "POST",
				headers: this.headers,
				body: JSON.stringify(payload),
			});

			return this.handleResponse(response) as unknown as SpecResponse;
		} catch (error) {
			if (error instanceof PredevAPIError) {
				throw error;
			}
			throw new PredevAPIError(
				`Request failed: ${
					error instanceof Error ? error.message : String(error)
				}`
			);
		}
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

		try {
			const response = await fetch(url, {
				method: "POST",
				headers: this.headers,
				body: JSON.stringify(payload),
			});

			return this.handleResponse(response) as unknown as AsyncResponse;
		} catch (error) {
			if (error instanceof PredevAPIError) {
				throw error;
			}
			throw new PredevAPIError(
				`Request failed: ${
					error instanceof Error ? error.message : String(error)
				}`
			);
		}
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

		const headers: Record<string, string> = {
			Authorization: this.headers.Authorization,
		};

		try {
			const response = await fetch(url, {
				method: "POST",
				headers,
				body: formData,
			});

			return this.handleResponse(response) as unknown as SpecResponse;
		} catch (error) {
			if (error instanceof PredevAPIError) {
				throw error;
			}
			throw new PredevAPIError(
				`Request failed: ${
					error instanceof Error ? error.message : String(error)
				}`
			);
		}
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

		const headers: Record<string, string> = {
			Authorization: this.headers.Authorization,
		};

		try {
			const response = await fetch(url, {
				method: "POST",
				headers,
				body: formData,
			});

			return this.handleResponse(response) as unknown as AsyncResponse;
		} catch (error) {
			if (error instanceof PredevAPIError) {
				throw error;
			}
			throw new PredevAPIError(
				`Request failed: ${
					error instanceof Error ? error.message : String(error)
				}`
			);
		}
	}

	private async normalizeFile(file: File): Promise<Blob> {
		if (file instanceof Blob) {
			return file;
		}
		return new Blob([file.data], { type: "application/octet-stream" });
	}

	private getFileName(file: File): string {
		if (file instanceof Blob && file.type) {
			const ext = file.type === "application/pdf" ? ".pdf" : ".txt";
			return `upload${ext}`;
		}
		return (file as any).name || "upload.txt";
	}

	/**
	 * Handle API response and raise appropriate exceptions
	 * @private
	 */
	private async handleResponse(
		response: Response
	): Promise<
		SpecResponse | AsyncResponse | ListSpecsResponse | CreditsBalanceResponse
	> {
		if (response.ok) {
			return (await response.json()) as
				| SpecResponse
				| AsyncResponse
				| ListSpecsResponse
				| CreditsBalanceResponse;
		}

		// Try to parse the structured error body the backend serializes for
		// gating errors: `{ error, code, actionUrl? }`. We do this BEFORE
		// short-circuiting on status code so a 402 with `code: SUBSCRIPTION_REQUIRED`
		// becomes the right typed exception (instead of a generic PredevAPIError).
		let errorBody: ErrorResponse | undefined;
		let errorMessage = "Unknown error";
		try {
			errorBody = (await response.json()) as ErrorResponse;
			errorMessage =
				errorBody.error ||
				errorBody.message ||
				JSON.stringify(errorBody);
		} catch {
			try {
				const textError = await response.text();
				if (textError) errorMessage = textError;
				else errorMessage = `HTTP ${response.status}`;
			} catch {
				errorMessage = `HTTP ${response.status}`;
			}
		}

		// Structured `code` wins — covers SUBSCRIPTION_REQUIRED / INSUFFICIENT_CREDITS /
		// QUEUE_FULL / BATCH_TOO_LARGE / RATE_LIMITED with the right typed exception
		// and an `actionUrl` the consumer can open.
		if (errorBody?.code) {
			throw exceptionForCode(errorBody.code, errorMessage, errorBody.actionUrl);
		}

		if (response.status === 401) {
			throw new AuthenticationError("Invalid API key");
		}

		if (response.status === 429) {
			throw new RateLimitError(errorMessage);
		}

		throw new PredevAPIError(
			`API request failed with status ${response.status}: ${errorMessage}`
		);
	}
}
