/**
 * Shared HTTP transport helpers (timeouts, exponential-backoff retries,
 * and structured error parsing) used by both `PredevAPI` and `AgentClient`.
 */

import type { ErrorResponse } from "./types.js";
import {
	AuthenticationError,
	PredevAPIError,
	RateLimitError,
	exceptionForCode,
	type PredevAPIErrorOptions,
} from "./exceptions.js";

export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_RETRIES = 2;
export const DEFAULT_RETRY_BASE_DELAY_MS = 250;
export const MAX_RETRY_DELAY_MS = 10_000;

export const RETRYABLE_STATUS_CODES = new Set([429, 502, 503, 504]);
export const IDEMPOTENT_METHODS = new Set([
	"GET",
	"HEAD",
	"OPTIONS",
	"PUT",
	"DELETE",
]);

export interface TransportConfig {
	baseUrl: string;
	headers: Record<string, string>;
	timeout: number;
	retries: number;
	retryBaseDelayMs?: number;
}

export interface RetryRequestOptions {
	timeoutMs?: number;
	retries?: number;
	retryBaseDelayMs?: number;
	idempotent?: boolean;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(response: Response): number | undefined {
	const raw = response.headers?.get?.("retry-after");
	if (!raw) return undefined;
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	const seconds = Number(trimmed);
	if (Number.isFinite(seconds) && seconds >= 0) {
		return Math.min(seconds * 1000, MAX_RETRY_DELAY_MS);
	}
	const dateMs = Date.parse(trimmed);
	if (Number.isFinite(dateMs)) {
		return Math.min(Math.max(0, dateMs - Date.now()), MAX_RETRY_DELAY_MS);
	}
	return undefined;
}

function computeBackoffMs(
	attempt: number,
	baseDelayMs: number,
	response: Response
): number {
	const retryAfter = parseRetryAfterMs(response);
	if (retryAfter !== undefined) return retryAfter;
	return Math.min(baseDelayMs * Math.pow(2, attempt), MAX_RETRY_DELAY_MS);
}

export function isRequestIdempotent(
	method: string,
	headers?: Record<string, string>,
	explicit?: boolean
): boolean {
	if (explicit !== undefined) return explicit;
	if (IDEMPOTENT_METHODS.has(method.toUpperCase())) return true;
	if (headers) {
		for (const key of Object.keys(headers)) {
			if (key.toLowerCase() === "idempotency-key" && headers[key]) {
				return true;
			}
		}
	}
	return false;
}

/**
 * Execute `fetch` with per-attempt timeout and exponential-backoff retries
 * for retryable statuses (429 / 502 / 503 / 504) on idempotent requests.
 */
export async function fetchWithRetry(
	url: string,
	init: RequestInit,
	options: RetryRequestOptions = {}
): Promise<Response> {
	const method = (init.method || "GET").toUpperCase();
	const headersRecord =
		init.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)
			? (init.headers as Record<string, string>)
			: undefined;
	const idempotent = isRequestIdempotent(method, headersRecord, options.idempotent);
	const maxRetries = idempotent ? Math.max(0, options.retries ?? DEFAULT_RETRIES) : 0;
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const baseDelayMs = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;

	for (let attempt = 0; ; attempt++) {
		const controller =
			timeoutMs > 0 && Number.isFinite(timeoutMs) ? new AbortController() : undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const userSignal = init.signal ?? undefined;

		let onUserAbort: (() => void) | undefined;
		if (controller) {
			if (userSignal) {
				if (userSignal.aborted) {
					controller.abort(userSignal.reason);
				} else {
					onUserAbort = () => controller.abort(userSignal.reason);
					userSignal.addEventListener("abort", onUserAbort, { once: true });
				}
			}
			timer = setTimeout(() => {
				controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
			}, timeoutMs);
		}

		let response: Response;
		try {
			response = await fetch(url, {
				...init,
				...(controller ? { signal: controller.signal } : {}),
			});
		} catch (error) {
			if (timer !== undefined) clearTimeout(timer);
			if (userSignal && onUserAbort) {
				userSignal.removeEventListener("abort", onUserAbort);
			}
			if (error instanceof PredevAPIError) throw error;
			throw new PredevAPIError(
				`Request failed: ${error instanceof Error ? error.message : String(error)}`
			);
		} finally {
			if (timer !== undefined) clearTimeout(timer);
			if (userSignal && onUserAbort) {
				userSignal.removeEventListener("abort", onUserAbort);
			}
		}

		if (
			attempt < maxRetries &&
			!response.ok &&
			RETRYABLE_STATUS_CODES.has(response.status)
		) {
			const delayMs = computeBackoffMs(attempt, baseDelayMs, response);
			await response.body?.cancel?.().catch(() => {});
			if (delayMs > 0) await sleep(delayMs);
			continue;
		}

		return response;
	}
}

/** Turn a non-2xx Response into the right typed exception with `status`, `code`, and `details`. */
export async function errorFromResponse(
	response: Response
): Promise<PredevAPIError> {
	let errorBody: ErrorResponse | undefined;
	let errorMessage = `HTTP ${response.status}`;

	try {
		const parsed = (await response.json()) as ErrorResponse;
		if (parsed && typeof parsed === "object") {
			errorBody = parsed;
			const rawMessage = parsed.error || parsed.message;
			if (rawMessage) {
				errorMessage = rawMessage;
			} else if (Object.keys(parsed).length > 0) {
				errorMessage = JSON.stringify(parsed);
			}
		}
	} catch {
		try {
			const textError = await response.text();
			if (textError) errorMessage = textError;
		} catch {
			/* keep `HTTP <status>` fallback */
		}
	}

	const errOptions: PredevAPIErrorOptions = {
		status: response.status,
		statusCode: response.status,
		code: errorBody?.code,
		details: errorBody,
		actionUrl: errorBody?.actionUrl,
	};

	if (errorBody?.code) {
		return exceptionForCode(
			errorBody.code,
			errorMessage,
			errorBody.actionUrl,
			errOptions
		);
	}

	if (response.status === 401) {
		return new AuthenticationError("Invalid API key", errOptions);
	}

	if (response.status === 429) {
		return new RateLimitError(errorMessage, errOptions);
	}

	return new PredevAPIError(
		`API request failed with status ${response.status}: ${errorMessage}`,
		errOptions
	);
}
