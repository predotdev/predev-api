/**
 * Tests for custom exceptions
 */

import { describe, it, expect } from "vitest";
import {
	PredevAPIError,
	AuthenticationError,
	RateLimitError,
	SubscriptionRequiredError,
	InsufficientCreditsError,
	QueueFullError,
	BatchTooLargeError,
	exceptionForCode,
} from "./exceptions";

describe("Exceptions", () => {
	describe("PredevAPIError", () => {
		it("should create error with message", () => {
			const error = new PredevAPIError("Test error");
			expect(error.message).toBe("Test error");
			expect(error.name).toBe("PredevAPIError");
			expect(error).toBeInstanceOf(Error);
			expect(error.status).toBeUndefined();
			expect(error.statusCode).toBeUndefined();
		});

		it("should expose status, statusCode, code, and details", () => {
			const details = { error: "Bad request", code: "BAD_USER_INPUT" };
			const error = new PredevAPIError("Bad request", {
				status: 400,
				code: "BAD_USER_INPUT",
				details,
			});
			expect(error.status).toBe(400);
			expect(error.statusCode).toBe(400);
			expect(error.code).toBe("BAD_USER_INPUT");
			expect(error.details).toEqual(details);
		});

		it("should mirror statusCode into status when only statusCode is provided", () => {
			const error = new PredevAPIError("Server error", { statusCode: 503 });
			expect(error.status).toBe(503);
			expect(error.statusCode).toBe(503);
		});
	});

	describe("AuthenticationError", () => {
		it("should create error with message", () => {
			const error = new AuthenticationError("Auth failed", { status: 401 });
			expect(error.message).toBe("Auth failed");
			expect(error.name).toBe("AuthenticationError");
			expect(error.status).toBe(401);
			expect(error.statusCode).toBe(401);
			expect(error).toBeInstanceOf(PredevAPIError);
			expect(error).toBeInstanceOf(Error);
		});
	});

	describe("RateLimitError", () => {
		it("should create error with message", () => {
			const error = new RateLimitError("Rate limit exceeded", {
				status: 429,
				code: "RATE_LIMITED",
			});
			expect(error.message).toBe("Rate limit exceeded");
			expect(error.name).toBe("RateLimitError");
			expect(error.status).toBe(429);
			expect(error.code).toBe("RATE_LIMITED");
			expect(error).toBeInstanceOf(PredevAPIError);
			expect(error).toBeInstanceOf(Error);
		});
	});

	describe("exceptionForCode", () => {
		it("maps structured API codes with status, code, details, and actionUrl", () => {
			const sub = exceptionForCode(
				"SUBSCRIPTION_REQUIRED",
				"Upgrade needed",
				"https://pre.dev?upgrade=subscribe",
				{ status: 402, details: { error: "Upgrade needed" } }
			);
			expect(sub).toBeInstanceOf(SubscriptionRequiredError);
			expect(sub.status).toBe(402);
			expect(sub.statusCode).toBe(402);
			expect(sub.code).toBe("SUBSCRIPTION_REQUIRED");
			expect(sub.actionUrl).toBe("https://pre.dev?upgrade=subscribe");
			expect(sub.details).toEqual({ error: "Upgrade needed" });

			const credits = exceptionForCode(
				"INSUFFICIENT_CREDITS",
				"Low credits",
				"https://pre.dev?upgrade=credits",
				{ status: 402 }
			);
			expect(credits).toBeInstanceOf(InsufficientCreditsError);
			expect(credits.actionUrl).toBe("https://pre.dev?upgrade=credits");

			expect(exceptionForCode("QUEUE_FULL", "Busy", undefined, { status: 429 })).toBeInstanceOf(
				QueueFullError
			);
			expect(
				exceptionForCode("BATCH_TOO_LARGE", "Too big", undefined, { status: 400 })
			).toBeInstanceOf(BatchTooLargeError);
			expect(
				exceptionForCode("UNAUTHENTICATED", "No auth", undefined, { status: 401 })
			).toBeInstanceOf(AuthenticationError);
		});
	});
});
