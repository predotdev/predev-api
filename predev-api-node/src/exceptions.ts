/**
 * Custom exceptions for the Pre.dev API client
 */

export interface PredevAPIErrorOptions {
	/** HTTP status code returned by the API (when available). */
	status?: number;
	/** Alias for `status`. */
	statusCode?: number;
	/** Structured API error code (e.g. `RATE_LIMITED`, `INSUFFICIENT_CREDITS`). */
	code?: string;
	/** Parsed response error payload or additional error details. */
	details?: unknown;
	/** Deep link back to pre.dev for billing/gating errors. */
	actionUrl?: string;
}

function resolveOptions(
	actionUrlOrOptions?: string | PredevAPIErrorOptions,
	extra?: PredevAPIErrorOptions
): PredevAPIErrorOptions {
	if (typeof actionUrlOrOptions === "string") {
		return { ...extra, actionUrl: actionUrlOrOptions };
	}
	return { ...actionUrlOrOptions, ...extra };
}

/**
 * Base exception for Pre.dev API errors
 */
export class PredevAPIError extends Error {
	/** HTTP status code returned by the API, if applicable. */
	status?: number;
	/** Alias for `status`. */
	statusCode?: number;
	/** Structured API error code, if returned by the server. */
	code?: string;
	/** Structured error response body / additional details, if available. */
	details?: unknown;
	/** Deep link to resolve gating errors, if returned by the server. */
	actionUrl?: string;

	constructor(message: string, options?: PredevAPIErrorOptions) {
		super(message);
		this.name = "PredevAPIError";
		const resolvedStatus = options?.status ?? options?.statusCode;
		this.status = resolvedStatus;
		this.statusCode = resolvedStatus;
		this.code = options?.code;
		this.details = options?.details;
		this.actionUrl = options?.actionUrl;
		Object.setPrototypeOf(this, PredevAPIError.prototype);
	}
}

/**
 * Exception raised when authentication fails
 */
export class AuthenticationError extends PredevAPIError {
	constructor(message: string, options?: PredevAPIErrorOptions) {
		super(message, options);
		this.name = "AuthenticationError";
		Object.setPrototypeOf(this, AuthenticationError.prototype);
	}
}

/**
 * Exception raised when a request is rate-limited (HTTP 429,
 * `code: RATE_LIMITED`).
 */
export class RateLimitError extends PredevAPIError {
	constructor(message: string, options?: PredevAPIErrorOptions) {
		super(message, options);
		this.name = "RateLimitError";
		Object.setPrototypeOf(this, RateLimitError.prototype);
	}
}

/**
 * Browser-agent gating errors. The backend serializes these as a
 * `{ error, code, actionUrl? }` JSON body (HTTP 402 / 429 / 400) and as a
 * matching SSE `error` event when streaming. The SDK parses that body and
 * throws the right typed exception so callers can do:
 *
 *     try {
 *       await client.browserAgent(tasks);
 *     } catch (e) {
 *       if (e instanceof InsufficientCreditsError) {
 *         window.open(e.actionUrl);  // bounces user to credit-purchase modal
 *       } else if (e instanceof SubscriptionRequiredError) {
 *         window.open(e.actionUrl);  // bounces user to subscribe modal
 *       }
 *     }
 *
 * `actionUrl`, when present, is a deep link back to pre.dev that auto-opens
 * the right billing modal (e.g. `?upgrade=credits` or `?upgrade=subscribe`).
 */

/** HTTP 402 — user's trial is exhausted; the API key needs an active subscription. */
export class SubscriptionRequiredError extends PredevAPIError {
	/** Deep link to pre.dev that auto-opens the subscribe modal. */
	override actionUrl?: string;

	constructor(
		message: string,
		actionUrl?: string | PredevAPIErrorOptions,
		options?: PredevAPIErrorOptions
	) {
		const resolved = resolveOptions(actionUrl, options);
		super(message, resolved);
		this.name = "SubscriptionRequiredError";
		this.actionUrl = resolved.actionUrl;
		Object.setPrototypeOf(this, SubscriptionRequiredError.prototype);
	}
}

/** HTTP 402 — subscription is fine, but the user is out of credits. */
export class InsufficientCreditsError extends PredevAPIError {
	/** Deep link to pre.dev that auto-opens the credit-purchase modal. */
	override actionUrl?: string;

	constructor(
		message: string,
		actionUrl?: string | PredevAPIErrorOptions,
		options?: PredevAPIErrorOptions
	) {
		const resolved = resolveOptions(actionUrl, options);
		super(message, resolved);
		this.name = "InsufficientCreditsError";
		this.actionUrl = resolved.actionUrl;
		Object.setPrototypeOf(this, InsufficientCreditsError.prototype);
	}
}

/** HTTP 429 — too many in-flight tasks for this user. Wait for the queue to drain. */
export class QueueFullError extends PredevAPIError {
	constructor(message: string, options?: PredevAPIErrorOptions) {
		super(message, options);
		this.name = "QueueFullError";
		Object.setPrototypeOf(this, QueueFullError.prototype);
	}
}

/** HTTP 400 — request had more tasks than the per-batch maximum. */
export class BatchTooLargeError extends PredevAPIError {
	constructor(message: string, options?: PredevAPIErrorOptions) {
		super(message, options);
		this.name = "BatchTooLargeError";
		Object.setPrototypeOf(this, BatchTooLargeError.prototype);
	}
}

/**
 * Map a `code` string from the API's structured error body to the right
 * typed exception. Falls back to `PredevAPIError` for unknown codes so
 * callers that just want `e.message` keep working.
 */
export function exceptionForCode(
	code: string | undefined,
	message: string,
	actionUrl?: string,
	options?: PredevAPIErrorOptions
): PredevAPIError {
	const merged: PredevAPIErrorOptions = {
		...options,
		code: code ?? options?.code,
		actionUrl: actionUrl ?? options?.actionUrl,
	};
	switch (code) {
		case "SUBSCRIPTION_REQUIRED":
			return new SubscriptionRequiredError(message, merged);
		case "INSUFFICIENT_CREDITS":
			return new InsufficientCreditsError(message, merged);
		case "QUEUE_FULL":
			return new QueueFullError(message, merged);
		case "BATCH_TOO_LARGE":
			return new BatchTooLargeError(message, merged);
		case "RATE_LIMITED":
			return new RateLimitError(message, merged);
		case "UNAUTHENTICATED":
			return new AuthenticationError(message, merged);
		default:
			return new PredevAPIError(message, merged);
	}
}
