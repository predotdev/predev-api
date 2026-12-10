/**
 * Tests for the PredevAPI client
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { PredevAPI } from "./client";
import {
	PredevAPIError,
	AuthenticationError,
	RateLimitError,
} from "./exceptions";

// Mock the global fetch function
global.fetch = vi.fn();

describe("PredevAPI", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe("initialization", () => {
		it("should initialize with API key", () => {
			const client = new PredevAPI({ apiKey: "test_key" });
			expect(client).toBeInstanceOf(PredevAPI);
		});

		it("should initialize with custom base URL", () => {
			const client = new PredevAPI({
				apiKey: "test_key",
				baseUrl: "https://custom.api.com/",
			});
			expect(client).toBeInstanceOf(PredevAPI);
		});
	});

	describe("fastSpec", () => {
		it("should successfully generate a fast spec", async () => {
			const mockResponse = {
				spec_id: "123",
				url: "https://example.com/spec",
			};

			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				json: async () => mockResponse,
			});

			const client = new PredevAPI({ apiKey: "test_key" });
			const result = await client.fastSpec({ input: "Build a todo app" });

			expect(result).toEqual(mockResponse);
			expect(global.fetch).toHaveBeenCalledTimes(1);
		});

		it("should generate fast spec with markdown format", async () => {
			const mockResponse = { markdown: "# Spec data" };

			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				json: async () => mockResponse,
			});

			const client = new PredevAPI({ apiKey: "test_key" });
			await client.fastSpec({
				input: "Build a todo app",
			});

			const fetchCall = (global.fetch as any).mock.calls[0];
			const body = JSON.parse(fetchCall[1].body);
			expect(body.input).toBe("Build a todo app");
		});

		it("should throw AuthenticationError on 401", async () => {
			(global.fetch as any).mockResolvedValueOnce({
				ok: false,
				status: 401,
				json: async () => ({}),
			});

			const client = new PredevAPI({ apiKey: "invalid_key" });

			await expect(
				client.fastSpec({ input: "Build a todo app" })
			).rejects.toThrow(AuthenticationError);
		});

		it("should throw RateLimitError on 429", async () => {
			(global.fetch as any).mockResolvedValueOnce({
				ok: false,
				status: 429,
				json: async () => ({}),
			});

			const client = new PredevAPI({ apiKey: "test_key" });

			await expect(
				client.fastSpec({ input: "Build a todo app" })
			).rejects.toThrow(RateLimitError);
		});

		it("should throw PredevAPIError on other errors", async () => {
			(global.fetch as any).mockResolvedValueOnce({
				ok: false,
				status: 500,
				json: async () => ({ error: "Internal server error" }),
			});

			const client = new PredevAPI({ apiKey: "test_key" });

			await expect(
				client.fastSpec({ input: "Build a todo app" })
			).rejects.toThrow(PredevAPIError);
		});
	});

	describe("deepSpec", () => {
		it("should successfully generate a deep spec", async () => {
			const mockResponse = {
				spec_id: "456",
				url: "https://example.com/deep-spec",
			};

			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				json: async () => mockResponse,
			});

			const client = new PredevAPI({ apiKey: "test_key" });
			const result = await client.deepSpec({ input: "Build an ERP system" });

			expect(result).toEqual(mockResponse);
			expect(global.fetch).toHaveBeenCalledTimes(1);
		});

		it("should generate deep spec with URL format", async () => {
			const mockResponse = { url: "https://example.com" };

			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				json: async () => mockResponse,
			});

			const client = new PredevAPI({ apiKey: "test_key" });
			await client.deepSpec({
				input: "Build an ERP system",
			});

			const fetchCall = (global.fetch as any).mock.calls[0];
			expect(fetchCall[0]).toContain("/deep-spec");
		});
	});

	describe("getSpecStatus", () => {
		it("should successfully get spec status", async () => {
			const mockResponse = {
				status: "completed",
				spec_id: "123",
			};

			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				json: async () => mockResponse,
			});

			const client = new PredevAPI({ apiKey: "test_key" });
			const result = await client.getSpecStatus("123");

			expect(result).toEqual(mockResponse);
			expect(global.fetch).toHaveBeenCalledTimes(1);
		});

		it("should throw AuthenticationError on 401", async () => {
			(global.fetch as any).mockResolvedValueOnce({
				ok: false,
				status: 401,
				json: async () => ({}),
			});

			const client = new PredevAPI({ apiKey: "invalid_key" });

			await expect(client.getSpecStatus("123")).rejects.toThrow(
				AuthenticationError
			);
		});
	});

	describe("listSpecs", () => {
		it("should successfully list specs", async () => {
			const mockResponse = {
				specs: [
					{ _id: "1", input: "Build a todo app", status: "completed" },
					{ _id: "2", input: "Build an ERP system", status: "processing" },
				],
				total: 42,
				hasMore: true,
			};

			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				json: async () => mockResponse,
			});

			const client = new PredevAPI({ apiKey: "test_key" });
			const result = await client.listSpecs();

			expect(result).toEqual(mockResponse);
			expect(result.specs).toHaveLength(2);
			expect(result.total).toBe(42);
			expect(result.hasMore).toBe(true);
			expect(global.fetch).toHaveBeenCalledTimes(1);
		});

		it("should list specs with filters", async () => {
			const mockResponse = {
				specs: [{ _id: "1", input: "Build a todo app", status: "completed" }],
				total: 1,
				hasMore: false,
			};

			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				json: async () => mockResponse,
			});

			const client = new PredevAPI({ apiKey: "test_key" });
			await client.listSpecs({
				status: "completed",
				endpoint: "fast_spec",
				limit: 10,
				skip: 5,
			});

			const fetchCall = (global.fetch as any).mock.calls[0];
			expect(fetchCall[0]).toContain("/list-specs");
			expect(fetchCall[0]).toContain("status=completed");
			expect(fetchCall[0]).toContain("endpoint=fast_spec");
			expect(fetchCall[0]).toContain("limit=10");
			expect(fetchCall[0]).toContain("skip=5");
		});

		it("should throw AuthenticationError on 401", async () => {
			(global.fetch as any).mockResolvedValueOnce({
				ok: false,
				status: 401,
				json: async () => ({}),
			});

			const client = new PredevAPI({ apiKey: "invalid_key" });

			await expect(client.listSpecs()).rejects.toThrow(AuthenticationError);
		});
	});

	describe("findSpecs", () => {
		it("should successfully find specs", async () => {
			const mockResponse = {
				specs: [
					{ _id: "1", input: "Build a payment system", status: "completed" },
				],
				total: 1,
				hasMore: false,
			};

			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				json: async () => mockResponse,
			});

			const client = new PredevAPI({ apiKey: "test_key" });
			const result = await client.findSpecs({ query: "payment" });

			expect(result).toEqual(mockResponse);
			expect(result.specs).toHaveLength(1);
			expect(global.fetch).toHaveBeenCalledTimes(1);
		});

		it("should find specs with regex pattern", async () => {
			const mockResponse = {
				specs: [
					{ _id: "1", input: "Build a todo app", status: "completed" },
					{ _id: "2", input: "Build an ERP system", status: "completed" },
				],
				total: 2,
				hasMore: false,
			};

			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				json: async () => mockResponse,
			});

			const client = new PredevAPI({ apiKey: "test_key" });
			await client.findSpecs({
				query: "^Build",
				status: "completed",
				limit: 20,
			});

			const fetchCall = (global.fetch as any).mock.calls[0];
			expect(fetchCall[0]).toContain("/find-specs");
			expect(fetchCall[0]).toContain("query=%5EBuild"); // URL encoded ^Build
			expect(fetchCall[0]).toContain("status=completed");
			expect(fetchCall[0]).toContain("limit=20");
		});

		it("should throw AuthenticationError on 401", async () => {
			(global.fetch as any).mockResolvedValueOnce({
				ok: false,
				status: 401,
				json: async () => ({}),
			});

			const client = new PredevAPI({ apiKey: "invalid_key" });

			await expect(client.findSpecs({ query: "test" })).rejects.toThrow(
				AuthenticationError
			);
		});
	});

	describe("getCreditsBalance", () => {
		it("should successfully get credits balance", async () => {
			const mockResponse = {
				success: true,
				creditsRemaining: 1500,
			};

			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				json: async () => mockResponse,
			});

			const client = new PredevAPI({ apiKey: "test_key" });
			const result = await client.getCreditsBalance();

			expect(result).toEqual(mockResponse);
			expect(result.creditsRemaining).toBe(1500);
			expect(global.fetch).toHaveBeenCalledTimes(1);
		});

		it("should call the correct endpoint", async () => {
			const mockResponse = {
				success: true,
				creditsRemaining: 1500,
			};

			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				json: async () => mockResponse,
			});

			const client = new PredevAPI({ apiKey: "test_key" });
			await client.getCreditsBalance();

			const fetchCall = (global.fetch as any).mock.calls[0];
			expect(fetchCall[0]).toContain("/credits-balance");
			expect(fetchCall[1].method).toBe("GET");
		});

		it("should throw AuthenticationError on 401", async () => {
			(global.fetch as any).mockResolvedValueOnce({
				ok: false,
				status: 401,
				json: async () => ({}),
			});

			const client = new PredevAPI({ apiKey: "invalid_key" });

			await expect(client.getCreditsBalance()).rejects.toThrow(
				AuthenticationError
			);
		});
	});

	describe("error handling", () => {
		it("should handle network errors", async () => {
			(global.fetch as any).mockRejectedValueOnce(new Error("Network error"));

			const client = new PredevAPI({ apiKey: "test_key" });

			await expect(
				client.fastSpec({ input: "Build a todo app" })
			).rejects.toThrow(PredevAPIError);
		});

		it("should handle error responses with message, status, code, and details", async () => {
			(global.fetch as any).mockResolvedValueOnce({
				ok: false,
				status: 500,
				json: async () => ({
					error: "Custom error message",
					code: "INTERNAL",
				}),
			});

			const client = new PredevAPI({ apiKey: "test_key" });

			try {
				await client.fastSpec({ input: "Build a todo app" });
				expect.unreachable("should have thrown");
			} catch (err) {
				expect(err).toBeInstanceOf(PredevAPIError);
				const apiErr = err as PredevAPIError;
				expect(apiErr.message).toContain("Custom error message");
				expect(apiErr.status).toBe(500);
				expect(apiErr.statusCode).toBe(500);
				expect(apiErr.code).toBe("INTERNAL");
				expect(apiErr.details).toEqual({
					error: "Custom error message",
					code: "INTERNAL",
				});
			}
		});
	});

	describe("transport hardening (custom headers, retries, timeout)", () => {
		it("sends custom headers on requests and preserves them on multipart uploads", async () => {
			(global.fetch as any)
				.mockResolvedValueOnce({
					ok: true,
					status: 200,
					json: async () => ({ success: true, creditsRemaining: 100 }),
				})
				.mockResolvedValueOnce({
					ok: true,
					status: 200,
					json: async () => ({ status: "completed", success: true }),
				});

			const client = new PredevAPI({
				apiKey: "test_key",
				headers: { "X-Custom-Trace": "trace-42" },
			});
			await client.getCreditsBalance();
			expect((global.fetch as any).mock.calls[0][1].headers["X-Custom-Trace"]).toBe(
				"trace-42"
			);

			await client.fastSpec({
				input: "Build from pdf",
				docURLs: ["https://docs.example.com"],
				file: { data: Buffer.from("%PDF-1.4"), name: "requirements.pdf" },
			});
			const [, multipartInit] = (global.fetch as any).mock.calls[1];
			expect(multipartInit.headers["X-Custom-Trace"]).toBe("trace-42");
			expect(multipartInit.headers["Content-Type"]).toBeUndefined();
			const formData = multipartInit.body as FormData;
			expect(formData.get("docURLs")).toBe('["https://docs.example.com"]');
			const uploaded = formData.get("file") as File;
			expect(uploaded.type).toBe("application/pdf");
		});

		it("retries idempotent GET requests on 429/502/503/504 with exponential backoff", async () => {
			(global.fetch as any)
				.mockResolvedValueOnce({
					ok: false,
					status: 503,
					headers: new Headers({ "Retry-After": "0" }),
					json: async () => ({ error: "Unavailable" }),
				})
				.mockResolvedValueOnce({
					ok: false,
					status: 429,
					headers: new Headers({ "Retry-After": "0" }),
					json: async () => ({ error: "Slow down", code: "RATE_LIMITED" }),
				})
				.mockResolvedValueOnce({
					ok: true,
					status: 200,
					json: async () => ({ success: true, creditsRemaining: 500 }),
				});

			const client = new PredevAPI({ apiKey: "test_key", retries: 2 });
			const balance = await client.getCreditsBalance();
			expect(balance.creditsRemaining).toBe(500);
			expect(global.fetch).toHaveBeenCalledTimes(3);
		});

		it("does not retry non-idempotent POST requests on 503", async () => {
			(global.fetch as any).mockResolvedValueOnce({
				ok: false,
				status: 503,
				headers: new Headers({ "Retry-After": "0" }),
				json: async () => ({ error: "Unavailable" }),
			});

			const client = new PredevAPI({ apiKey: "test_key", retries: 2 });
			await expect(
				client.fastSpec({ input: "Build an app" })
			).rejects.toMatchObject({ status: 503, statusCode: 503 });
			expect(global.fetch).toHaveBeenCalledTimes(1);
		});

		it("retries POST /browser-agent when idempotencyKey is provided", async () => {
			(global.fetch as any)
				.mockResolvedValueOnce({
					ok: false,
					status: 502,
					headers: new Headers({ "Retry-After": "0" }),
					json: async () => ({ error: "Bad gateway" }),
				})
				.mockResolvedValueOnce({
					ok: true,
					status: 200,
					json: async () => ({
						id: "batch-1",
						total: 1,
						completed: 1,
						results: [],
						totalCreditsUsed: 1,
						status: "completed",
					}),
				});

			const client = new PredevAPI({ apiKey: "test_key", retries: 2 });
			const res = await client.browserAgent(
				[{ url: "https://example.com", instruction: "Read title" }],
				{ idempotencyKey: "idem-1" }
			);
			expect(res.id).toBe("batch-1");
			expect(global.fetch).toHaveBeenCalledTimes(2);
		});

		it("aborts requests that exceed configured timeout", async () => {
			(global.fetch as any).mockImplementationOnce(
				(_url: string, init: RequestInit) =>
					new Promise((_resolve, reject) => {
						init.signal?.addEventListener("abort", () => {
							reject(init.signal?.reason || new Error("Aborted"));
						});
					})
			);

			const client = new PredevAPI({
				apiKey: "test_key",
				timeout: 20,
				retries: 0,
			});
			await expect(client.getCreditsBalance()).rejects.toThrow(
				/Request failed:.*timed out/
			);
		});

		it("cancels/drains response body before retrying a 429/5xx response", async () => {
			const cancel503 = vi.fn().mockResolvedValue(undefined);
			const cancel429 = vi.fn().mockRejectedValue(new Error("already disturbed"));

			(global.fetch as any)
				.mockResolvedValueOnce({
					ok: false,
					status: 503,
					headers: new Headers({ "Retry-After": "0" }),
					body: { cancel: cancel503 },
					json: async () => ({ error: "Unavailable" }),
				})
				.mockResolvedValueOnce({
					ok: false,
					status: 429,
					headers: new Headers({ "Retry-After": "0" }),
					body: { cancel: cancel429 },
					json: async () => ({ error: "Rate limited" }),
				})
				.mockResolvedValueOnce({
					ok: true,
					status: 200,
					json: async () => ({ success: true, creditsRemaining: 42 }),
				});

			const client = new PredevAPI({ apiKey: "test_key", retries: 2 });
			const res = await client.getCreditsBalance();
			expect(res.creditsRemaining).toBe(42);
			expect(cancel503).toHaveBeenCalledTimes(1);
			expect(cancel429).toHaveBeenCalledTimes(1);
		});

		it("ignores non-finite and whitespace-only Retry-After headers", async () => {
			vi.useFakeTimers();
			const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
			try {
				(global.fetch as any)
					.mockResolvedValueOnce({
						ok: false,
						status: 503,
						headers: new Headers({ "Retry-After": "NaN" }),
						json: async () => ({ error: "Unavailable" }),
					})
					.mockResolvedValueOnce({
						ok: false,
						status: 429,
						headers: new Headers({ "Retry-After": "   " }),
						json: async () => ({ error: "Rate limited" }),
					})
					.mockResolvedValueOnce({
						ok: true,
						status: 200,
						json: async () => ({ success: true, creditsRemaining: 99 }),
					});

				const client = new PredevAPI({ apiKey: "test_key", retries: 2 });
				const promise = client.getCreditsBalance();
				await vi.runAllTimersAsync();
				const res = await promise;
				expect(res.creditsRemaining).toBe(99);
				// Exponential backoff (250ms, 500ms) instead of 0ms or NaN
				const backoffDelays = setTimeoutSpy.mock.calls
					.map((c) => c[1])
					.filter((d) => d === 250 || d === 500);
				expect(backoffDelays).toEqual([250, 500]);
			} finally {
				setTimeoutSpy.mockRestore();
				vi.useRealTimers();
			}
		});
	});

	describe("getPlan", () => {
		it("fetches JSON plan by projectId and by specId", async () => {
			const mockPlan = {
				projectId: "proj-1",
				specId: "spec-1",
				plan: { features: [] },
				markdown: "# Plan",
			};
			(global.fetch as any)
				.mockResolvedValueOnce({
					ok: true,
					status: 200,
					json: async () => mockPlan,
				})
				.mockResolvedValueOnce({
					ok: true,
					status: 200,
					json: async () => mockPlan,
				});

			const client = new PredevAPI({
				apiKey: "test_key",
				baseUrl: "https://api.test",
			});
			const byProject = await client.getPlan("proj-1");
			expect(byProject).toEqual(mockPlan);
			expect((global.fetch as any).mock.calls[0][0]).toBe(
				"https://api.test/get-plan?projectId=proj-1"
			);

			const bySpec = await client.getPlan({ specId: "spec-1" });
			expect(bySpec).toEqual(mockPlan);
			expect((global.fetch as any).mock.calls[1][0]).toBe(
				"https://api.test/get-plan?specId=spec-1"
			);
		});

		it("fetches Markdown plan when format is markdown", async () => {
			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				status: 200,
				text: async () => "# Verified Plan\n",
			});

			const client = new PredevAPI({
				apiKey: "test_key",
				baseUrl: "https://api.test",
			});
			const md = await client.getPlan("proj-1", { format: "markdown" });
			expect(md).toBe("# Verified Plan\n");
			expect((global.fetch as any).mock.calls[0][0]).toBe(
				"https://api.test/get-plan?projectId=proj-1&format=markdown"
			);
		});
	});

	describe("browserAgent options, capacity, and streamBrowserAgent", () => {
		it("forwards mode, maxSteps, maxDurationSeconds, and idempotencyKey", async () => {
			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				status: 200,
				json: async () => ({
					id: "b1",
					total: 2,
					completed: 0,
					results: [],
					totalCreditsUsed: 0,
					status: "processing",
				}),
			});

			const client = new PredevAPI({
				apiKey: "test_key",
				baseUrl: "https://api.test",
			});
			await client.browserAgent(
				[
					{ url: "https://a.com", instruction: "Scrape" },
					{
						url: "https://b.com",
						instruction: "Login",
						mode: "agent",
						maxSteps: 25,
					},
				],
				{
					concurrency: 4,
					async: true,
					mode: "extract",
					maxSteps: 10,
					maxDurationSeconds: 120,
					idempotencyKey: "run-key-1",
				}
			);

			const [url, init] = (global.fetch as any).mock.calls[0];
			expect(url).toBe("https://api.test/browser-agent");
			expect(init.headers["Idempotency-Key"]).toBe("run-key-1");
			expect(JSON.parse(init.body)).toEqual({
				tasks: [
					{
						url: "https://a.com",
						instruction: "Scrape",
						mode: "extract",
						maxSteps: 10,
						maxDurationSeconds: 120,
					},
					{
						url: "https://b.com",
						instruction: "Login",
						mode: "agent",
						maxSteps: 25,
						maxDurationSeconds: 120,
					},
				],
				concurrency: 4,
				async: true,
				idempotencyKey: "run-key-1",
			});
		});

		it("calls GET /browser-agent-capacity", async () => {
			const cap = {
				totalActive: 12,
				maxSandboxes: 100,
				perUserCap: 20,
				pending: 3,
				running: 10,
				claimed: 2,
				failed: 0,
				utilization: 0.12,
				oldestQueuedAgeMs: 450,
			};
			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				status: 200,
				json: async () => cap,
			});

			const client = new PredevAPI({
				apiKey: "test_key",
				baseUrl: "https://api.test",
			});
			const res = await client.getBrowserAgentCapacity();
			expect(res).toEqual(cap);
			expect((global.fetch as any).mock.calls[0][0]).toBe(
				"https://api.test/browser-agent-capacity"
			);
		});

		it("streams GET /browser-agent/:id/stream SSE frames", async () => {
			const encoder = new TextEncoder();
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(
						encoder.encode(
							':ok\n\nevent: snapshot\ndata: {"id":"b1","status":"processing","total":1,"completed":0,"results":[],"totalCreditsUsed":0}\n\n'
						)
					);
					controller.enqueue(
						encoder.encode(
							'event: task_event\ndata: {"taskIndex":0,"type":"navigation","timestamp":1,"data":{"url":"https://a.com"}}\n\n'
						)
					);
					controller.enqueue(
						encoder.encode('event: done\ndata: {"status":"completed"}\n\n')
					);
					controller.close();
				},
			});
			(global.fetch as any).mockResolvedValueOnce({
				ok: true,
				status: 200,
				body,
			});

			const client = new PredevAPI({
				apiKey: "test_key",
				baseUrl: "https://api.test",
			});
			const events = [];
			for await (const ev of client.streamBrowserAgent("b1")) {
				events.push(ev);
			}
			expect(events.map((e) => e.event)).toEqual([
				"snapshot",
				"task_event",
				"done",
			]);
			expect((global.fetch as any).mock.calls[0][0]).toBe(
				"https://api.test/browser-agent/b1/stream"
			);
		});
	});
});
