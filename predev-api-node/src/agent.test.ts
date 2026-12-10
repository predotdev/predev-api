/**
 * Tests for client.agent (HTTP mocked).
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { PredevAPI } from "./client";
import { parseSSE, computeReconnectDelayMs, SSE_RECONNECT_MAX_DELAY_MS } from "./agent";
import { AuthenticationError, InsufficientCreditsError, PredevAPIError, RateLimitError } from "./exceptions";

const fetchMock = vi.fn();
global.fetch = fetchMock as any;

const json = (status: number, body: unknown) =>
	({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

const sse = (...chunks: string[]) => {
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const c of chunks) controller.enqueue(encoder.encode(c));
			controller.close();
		},
	});
	return { ok: true, status: 200, body } as unknown as Response;
};

const client = () => new PredevAPI({ apiKey: "k", baseUrl: "https://api.test/" });
const lastCall = () => fetchMock.mock.calls[fetchMock.mock.calls.length - 1];

describe("client.agent", () => {
	beforeEach(() => fetchMock.mockReset());

	it("createProject posts the prompt with the API key", async () => {
		fetchMock.mockResolvedValueOnce(json(201, { projectId: "p1", sessionId: "s1" }));
		const out = await client().agent.createProject({ prompt: "A todo app", mode: "plan", idempotencyKey: "k-1" });
		expect(out).toEqual({ projectId: "p1", sessionId: "s1" });
		const [url, init] = lastCall();
		expect(url).toBe("https://api.test/agent/projects");
		expect(init.method).toBe("POST");
		expect(init.headers.Authorization).toBe("Bearer k");
		expect(JSON.parse(init.body)).toEqual({ prompt: "A todo app", mode: "plan", idempotencyKey: "k-1" });
	});

	it("send, buildNext, buildAll, status and stop hit their routes", async () => {
		const c = client();
		fetchMock.mockResolvedValueOnce(json(202, { sessionId: "s1" }));
		await c.agent.send("p1", { message: "Add login", mode: "auto" });
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/messages");
		expect(JSON.parse(lastCall()[1].body)).toEqual({ message: "Add login", mode: "auto" });

		fetchMock.mockResolvedValueOnce(json(202, { sessionId: "s1", kind: "next" }));
		await c.agent.buildNext("p1", { task: "Login form", maxCredits: 20 });
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/build");
		expect(JSON.parse(lastCall()[1].body)).toEqual({ task: "Login form", maxCredits: 20, all: false });

		fetchMock.mockResolvedValueOnce(json(202, { sessionId: null, kind: "all" }));
		await c.agent.buildAll("p1");
		expect(JSON.parse(lastCall()[1].body)).toEqual({ all: true });

		fetchMock.mockResolvedValueOnce(json(200, { state: "idle", creditsUsed: 3 }));
		const status = await c.agent.status("p1", { sessionId: "s1" });
		expect(status.creditsUsed).toBe(3);
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/status?sessionId=s1");
		expect(lastCall()[1].method).toBe("GET");

		fetchMock.mockResolvedValueOnce(json(200, { stopped: true, message: "" }));
		expect((await c.agent.stop("p1")).stopped).toBe(true);
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/stop");
	});

	it("maps errors to typed exceptions", async () => {
		fetchMock.mockResolvedValueOnce(json(401, { error: "Missing API key" }));
		await expect(client().agent.status("p1")).rejects.toBeInstanceOf(AuthenticationError);
		fetchMock.mockResolvedValueOnce(json(429, { error: "Rate limit exceeded", code: "RATE_LIMITED" }));
		await expect(client().agent.send("p1", { message: "x" })).rejects.toBeInstanceOf(RateLimitError);
		fetchMock.mockResolvedValueOnce(json(402, { error: "Out of credits", code: "INSUFFICIENT_CREDITS" }));
		await expect(client().agent.buildNext("p1")).rejects.toBeInstanceOf(InsufficientCreditsError);
		fetchMock.mockResolvedValueOnce(json(404, { error: "Project not found", code: "NOT_FOUND" }));
		await expect(client().agent.status("nope")).rejects.toThrow("Project not found");
		fetchMock.mockRejectedValueOnce(new Error("ECONNRESET"));
		await expect(client().agent.status("p1")).rejects.toBeInstanceOf(PredevAPIError);
	});

	it("stream yields events until done and skips heartbeats", async () => {
		fetchMock.mockResolvedValueOnce(
			sse(
				"retry: 3000\n\n",
				'id: c1\nevent: cursor\ndata: {"cursor":"c1"}\n\n',
				'event: status\ndata: {"state":"running","agentStatus":"Thinking","runTitle":null}\n\n',
				": ping 1\n\n",
				'event: message.delta\ndata: {"messageId":"m1","del',
				'ta":"Hi"}\n\nevent: tool\ndata: {"messageId":"t1","tool":"bash","toolId":null,"text":"","completed":false}\n\n',
				'event: done\ndata: {"state":"idle"}\n\n',
				'event: status\ndata: {"state":"idle"}\n\n'
			)
		);
		const events = [];
		for await (const ev of client().agent.stream("p1", { sessionId: "s1" })) events.push(ev);
		expect(events.map(e => e.event)).toEqual(["cursor", "status", "message.delta", "tool", "done"]);
		expect(events[2].data).toEqual({ messageId: "m1", delta: "Hi" });
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/events?sessionId=s1");
		expect(lastCall()[1].headers.Accept).toBe("text/event-stream");
	});

	it("stream reconnects from the last cursor when the connection ends early", async () => {
		fetchMock
			.mockResolvedValueOnce(sse('event: cursor\ndata: {"cursor":"abc"}\n\n'))
			.mockResolvedValueOnce(sse('event: done\ndata: {"state":"idle"}\n\n'));
		const events = [];
		for await (const ev of client().agent.stream("p1")) events.push(ev.event);
		expect(events).toEqual(["cursor", "done"]);
		expect(fetchMock.mock.calls[1][0]).toBe("https://api.test/agent/projects/p1/events?cursor=abc");
	});

	it("stream raises an error event as a typed exception", async () => {
		fetchMock.mockResolvedValueOnce(sse('event: error\ndata: {"error":"Could not open","code":"STREAM_FAILED"}\n\n'));
		const run = async () => {
			for await (const _ of client().agent.stream("p1")) {
				/* drain */
			}
		};
		await expect(run()).rejects.toThrow("Could not open");
	});

	it("parseSSE joins multi-line data and keeps ids", async () => {
		const frames = [];
		for await (const f of parseSSE(sse("id: 7\nevent: x\ndata: a\ndata: b\n\n").body!)) frames.push(f);
		expect(frames).toEqual([{ event: "x", data: "a\nb", id: "7" }]);
	});

	it("sessions methods and client.agent.sessions namespace hit all routes", async () => {
		const c = client();

		fetchMock.mockResolvedValueOnce(json(200, { projectId: "p1", mainSessionId: "s0", sessions: [] }));
		await c.agent.sessions.list("p1", { includeArchived: true });
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/sessions?includeArchived=true");
		expect(lastCall()[1].method).toBe("GET");

		fetchMock.mockResolvedValueOnce(json(201, { session: { id: "s2", name: "feat-auth" } }));
		await c.agent.createSession("p1", { name: "feat-auth", forkFromSessionId: "s0" });
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/sessions");
		expect(lastCall()[1].method).toBe("POST");
		expect(JSON.parse(lastCall()[1].body)).toEqual({ name: "feat-auth", forkFromSessionId: "s0" });

		fetchMock.mockResolvedValueOnce(json(200, { success: true, merged: true, message: "Merged" }));
		await c.agent.sessions.merge("p1", "s2", { targetSessionId: "s0", title: "Merge auth", autoMerge: true });
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/sessions/s2/merge");
		expect(lastCall()[1].method).toBe("POST");
		expect(JSON.parse(lastCall()[1].body)).toEqual({ targetSessionId: "s0", title: "Merge auth", autoMerge: true });

		fetchMock.mockResolvedValueOnce(json(200, { archived: true, sessionId: "s2", message: "" }));
		await c.agent.archiveSession("p1", "s2", { deleteBranch: true });
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/sessions/s2?deleteBranch=true");
		expect(lastCall()[1].method).toBe("DELETE");
	});

	it("supports sprints, todos, build effort, and answerQuestion", async () => {
		const c = client();

		fetchMock.mockResolvedValueOnce(json(200, { projectId: "p1", activeBySession: {}, sprints: [] }));
		await c.agent.listSprints("p1", { sessionId: "s1", status: ["running", "queued"], limit: 10 });
		expect(lastCall()[0]).toBe(
			"https://api.test/agent/projects/p1/sprints?sessionId=s1&status=running%2Cqueued&limit=10"
		);

		fetchMock.mockResolvedValueOnce(json(200, { projectId: "p1", sessionId: "s1", todos: [] }));
		await c.agent.getTodos("p1", "s1");
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/todos?sessionId=s1");

		fetchMock.mockResolvedValueOnce(json(200, { projectId: "p1", sessionId: "s1", nodeId: "n1", todos: [] }));
		await c.agent.getTodos("p1", { sessionId: "s1", nodeId: "n1" });
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/todos?sessionId=s1&nodeId=n1");

		fetchMock.mockResolvedValueOnce(json(202, { sessionId: "s1", kind: "next", effort: "high" }));
		await c.agent.buildNext("p1", { effort: "high", maxCredits: 50 });
		expect(JSON.parse(lastCall()[1].body)).toEqual({ effort: "high", maxCredits: 50, all: false });

		fetchMock.mockResolvedValueOnce(json(202, { sessionId: null, kind: "all", effort: "medium" }));
		await c.agent.buildAll("p1", { effort: "medium" });
		expect(JSON.parse(lastCall()[1].body)).toEqual({ effort: "medium", all: true });

		fetchMock.mockResolvedValueOnce(json(202, { sessionId: "s1", kind: "next", effort: "low" }));
		await c.agent.build("p1", { all: false, effort: "low", task: "Add tests" });
		expect(JSON.parse(lastCall()[1].body)).toEqual({ all: false, effort: "low", task: "Add tests" });

		// answerQuestion with plain string shorthand
		fetchMock.mockResolvedValueOnce(json(200, { answered: true, projectId: "p1", questionId: "q1" }));
		await c.agent.answerQuestion("p1", "q1", "Use Postgres");
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/questions/q1/answer");
		expect(JSON.parse(lastCall()[1].body)).toEqual({
			answers: [{ questionIndex: 0, selectedOptions: [], customText: "Use Postgres" }],
		});

		// answerQuestion with structured array
		fetchMock.mockResolvedValueOnce(json(200, { answered: true, projectId: "p1", questionId: "q2" }));
		await c.agent.answerQuestion("p1", "q2", [{ questionIndex: 0, selectedOptions: [1] }]);
		expect(JSON.parse(lastCall()[1].body)).toEqual({
			answers: [{ questionIndex: 0, selectedOptions: [1] }],
		});
	});

	it("supports schedules, commands, and webhooks CRUD + test", async () => {
		const c = client();

		fetchMock.mockResolvedValueOnce(json(200, { projectId: "p1", schedules: [] }));
		await c.agent.listSchedules("p1");
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/schedules");

		fetchMock.mockResolvedValueOnce(json(201, { schedule: { id: "sch1" } }));
		await c.agent.schedules.create("p1", { text: "every day at 9am run smoke tests", timezone: "UTC" });
		expect(lastCall()[1].method).toBe("POST");
		expect(JSON.parse(lastCall()[1].body)).toEqual({ text: "every day at 9am run smoke tests", timezone: "UTC" });

		fetchMock.mockResolvedValueOnce(json(200, { schedule: { id: "sch1", status: "paused" } }));
		await c.agent.updateSchedule("p1", "sch1", { paused: true });
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/schedules/sch1");
		expect(lastCall()[1].method).toBe("PATCH");
		expect(JSON.parse(lastCall()[1].body)).toEqual({ paused: true });

		fetchMock.mockResolvedValueOnce(json(200, { removed: true, scheduleId: "sch1" }));
		await c.agent.deleteSchedule("p1", "sch1");
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/schedules/sch1");
		expect(lastCall()[1].method).toBe("DELETE");

		fetchMock.mockResolvedValueOnce(json(200, { ok: true, command: "compact", result: "Compacted" }));
		await c.agent.runCommand("p1", "compact", { focus: "auth", sessionId: "s1" });
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/commands/compact");
		expect(JSON.parse(lastCall()[1].body)).toEqual({ focus: "auth", sessionId: "s1" });

		fetchMock.mockResolvedValueOnce(json(200, { projectId: "p1", webhooks: [] }));
		await c.agent.listWebhooks("p1");
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/webhooks");

		fetchMock.mockResolvedValueOnce(json(201, { webhook: { id: "wh1", secret: "whsec_abc" } }));
		await c.agent.webhooks.create("p1", {
			url: "https://hooks.example.com/predev",
			events: ["run.completed", "question.asked"],
		});
		expect(lastCall()[1].method).toBe("POST");
		expect(JSON.parse(lastCall()[1].body)).toEqual({
			url: "https://hooks.example.com/predev",
			events: ["run.completed", "question.asked"],
		});

		fetchMock.mockResolvedValueOnce(json(200, { webhook: { id: "wh1", enabled: false } }));
		await c.agent.updateWebhook("p1", "wh1", { enabled: false });
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/webhooks/wh1");
		expect(lastCall()[1].method).toBe("PATCH");

		fetchMock.mockResolvedValueOnce(
			json(200, { webhookId: "wh1", event: "webhook.test", delivered: true, statusCode: 200, latencyMs: 42, deliveryId: "d1" })
		);
		const testRes = await c.agent.testWebhook("p1", "wh1");
		expect(testRes.delivered).toBe(true);
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/webhooks/wh1/test");
		expect(lastCall()[1].method).toBe("POST");

		fetchMock.mockResolvedValueOnce(json(200, { deleted: true, webhookId: "wh1" }));
		await c.agent.deleteWebhook("p1", "wh1");
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/webhooks/wh1");
		expect(lastCall()[1].method).toBe("DELETE");
	});

	it("stream yields typed ask_question, sprint.phase, background_job, subAgentId, and optional error events", async () => {
		fetchMock.mockResolvedValueOnce(
			sse(
				'event: ask_question\ndata: {"messageId":"m1","questionId":"q1","toolId":"q1","status":"waiting_for_user","questions":[{"text":"DB?"}],"content":"","completed":false}\n\n',
				'event: sprint.phase\ndata: {"phase":"implement","sprintId":"sp1","title":"Auth"}\n\n',
				'event: background_job\ndata: {"messageId":"m2","jobId":"j1","state":"running","tool":"bash","toolId":"t2","text":"npm test","completed":false}\n\n',
				'event: message.delta\ndata: {"messageId":"m3","delta":"hi","subAgentId":"sub-1"}\n\n',
				'event: message\ndata: {"messageId":"m3","role":"assistant","content":"hi","completed":true,"subAgentId":"sub-1"}\n\n',
				'event: error\ndata: {"messageId":"m4","error":"Minor failure","code":"AGENT_ERROR","subAgentId":"sub-1"}\n\n',
				'event: done\ndata: {"state":"idle"}\n\n'
			)
		);
		const events = [];
		for await (const ev of client().agent.stream("p1", { yieldErrors: true })) {
			events.push(ev);
		}
		expect(events.map((e) => e.event)).toEqual([
			"ask_question",
			"sprint.phase",
			"background_job",
			"message.delta",
			"message",
			"error",
			"done",
		]);
		const deltaEv = events[3];
		if (deltaEv.event === "message.delta") {
			expect(deltaEv.data.subAgentId).toBe("sub-1");
		}
	});

	it("computeReconnectDelayMs applies capped exponential backoff with jitter", () => {
		// Lower bound (rand = 0 -> 0.5x) and upper bound (rand = 1 -> 1.0x)
		expect(computeReconnectDelayMs(0, 250, 5000, () => 0)).toBe(125);
		expect(computeReconnectDelayMs(0, 250, 5000, () => 1)).toBe(250);
		expect(computeReconnectDelayMs(1, 250, 5000, () => 1)).toBe(500);
		expect(computeReconnectDelayMs(2, 250, 5000, () => 1)).toBe(1000);
		expect(computeReconnectDelayMs(3, 250, 5000, () => 1)).toBe(2000);
		expect(computeReconnectDelayMs(4, 250, 5000, () => 1)).toBe(4000);
		expect(computeReconnectDelayMs(5, 250, 5000, () => 1)).toBe(SSE_RECONNECT_MAX_DELAY_MS);
		expect(computeReconnectDelayMs(10, 250, 5000, () => 0)).toBe(2500);
		expect(computeReconnectDelayMs(10, 250, 5000, () => 1)).toBe(5000);
	});

	it("stream applies exponential backoff + jitter and does not reset reconnects on heartbeat/cursor loops", async () => {
		vi.useFakeTimers();
		const randomSpy = vi.spyOn(Math, "random").mockReturnValue(1);
		const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
		try {
			// Server repeatedly emits only cursor + heartbeat and immediately closes (<5s)
			fetchMock
				.mockResolvedValueOnce(sse('event: cursor\ndata: {"cursor":"c1"}\n\nevent: heartbeat\ndata: {}\n\n'))
				.mockResolvedValueOnce(sse('event: heartbeat\ndata: {}\n\n'))
				.mockResolvedValueOnce(sse('event: ping\ndata: {}\n\n'))
				.mockResolvedValueOnce(sse('event: cursor\ndata: {"cursor":"c2"}\n\n'));

			const events: string[] = [];
			const run = (async () => {
				for await (const ev of client().agent.stream("p1", { maxReconnects: 3 })) {
					events.push(ev.event);
				}
			})();

			await vi.runAllTimersAsync();
			await run;

			// Stopped after initial attempt + 3 reconnects (4 total fetches)
			expect(fetchMock).toHaveBeenCalledTimes(4);
			expect(events).toEqual(["cursor", "heartbeat", "heartbeat", "ping", "cursor"]);
			const delays = setTimeoutSpy.mock.calls.map((call) => call[1]);
			expect(delays).toEqual([250, 500, 1000]);
		} finally {
			setTimeoutSpy.mockRestore();
			randomSpy.mockRestore();
			vi.useRealTimers();
		}
	});

	it("stream resets reconnect counter after a meaningful event or stable (>5s) connection", async () => {
		vi.useFakeTimers();
		const randomSpy = vi.spyOn(Math, "random").mockReturnValue(1);
		const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
		try {
			// 1. Fail to connect (reconnects 0 -> 1, delay 250ms)
			// 2. Connect + emit meaningful event, then close (resets reconnects -> 0, delay 250ms)
			// 3. Connect + stay open >5s with only heartbeat, then close (resets reconnects -> 0, delay 250ms)
			// 4. Connect + emit done
			const slowHeartbeatBody = new ReadableStream<Uint8Array>({
				start(controller) {
					const enc = new TextEncoder();
					controller.enqueue(enc.encode('event: heartbeat\ndata: {}\n\n'));
					setTimeout(() => {
						controller.close();
					}, 5_500);
				},
			});

			fetchMock
				.mockRejectedValueOnce(new Error("ECONNRESET"))
				.mockResolvedValueOnce(sse('event: message.delta\ndata: {"messageId":"m1","delta":"hi"}\n\n'))
				.mockResolvedValueOnce({ ok: true, status: 200, body: slowHeartbeatBody } as unknown as Response)
				.mockResolvedValueOnce(sse('event: done\ndata: {"state":"idle"}\n\n'));

			const events: string[] = [];
			const run = (async () => {
				for await (const ev of client().agent.stream("p1", { maxReconnects: 1 })) {
					events.push(ev.event);
				}
			})();

			await vi.runAllTimersAsync();
			await run;

			expect(fetchMock).toHaveBeenCalledTimes(4);
			expect(events).toEqual(["message.delta", "heartbeat", "done"]);
			// All three reconnect sleeps stayed at base 250ms (plus the 5500ms stream timer)
			const reconnectDelays = setTimeoutSpy.mock.calls
				.map((call) => call[1])
				.filter((d) => d !== 5_500);
			expect(reconnectDelays).toEqual([250, 250, 250]);
		} finally {
			setTimeoutSpy.mockRestore();
			randomSpy.mockRestore();
			vi.useRealTimers();
		}
	});

	it("stream stops promptly when aborted during reconnect backoff", async () => {
		vi.useFakeTimers();
		const randomSpy = vi.spyOn(Math, "random").mockReturnValue(1);
		try {
			fetchMock.mockRejectedValueOnce(new Error("ECONNREFUSED"));
			const ac = new AbortController();
			const events: string[] = [];
			const run = (async () => {
				for await (const ev of client().agent.stream("p1", {
					maxReconnects: 5,
					signal: ac.signal,
				})) {
					events.push(ev.event);
				}
			})();

			await vi.advanceTimersByTimeAsync(50);
			ac.abort();
			await run;

			expect(fetchMock).toHaveBeenCalledTimes(1);
			expect(events).toEqual([]);
		} finally {
			randomSpy.mockRestore();
			vi.useRealTimers();
		}
	});

	it("supports custom model endpoints CRUD + test via client.agent.models and convenience methods", async () => {
		const c = client();

		// list (no filter)
		fetchMock.mockResolvedValueOnce(json(200, { models: [] }));
		await c.agent.models.list();
		expect(lastCall()[0]).toBe("https://api.test/agent/models");
		expect(lastCall()[1].method).toBe("GET");

		// list (projectId filter via convenience method)
		fetchMock.mockResolvedValueOnce(json(200, { models: [{ id: "cm1", slug: "my-vllm" }] }));
		const listed = await c.agent.listModels({ projectId: "p1" });
		expect(listed.models).toHaveLength(1);
		expect(lastCall()[0]).toBe("https://api.test/agent/models?projectId=p1");
		expect(lastCall()[1].method).toBe("GET");

		// create with full payload via namespace
		const createPayload = {
			name: "My vLLM",
			slug: "my-vllm",
			baseUrl: "https://vllm.example.com/v1",
			modelId: "meta-llama/Llama-3.3-70B-Instruct",
			protocol: "openai-compatible" as const,
			apiKey: "sk-secret-123",
			headers: { "X-Tenant": "acme" },
			contextWindow: 131072,
			maxOutputTokens: 8192,
			supportsTools: true,
			supportsVision: false,
			reasoningEfforts: ["low", "medium", "high"],
			projectId: "p1",
		};
		fetchMock.mockResolvedValueOnce(
			json(201, { model: { id: "cm1", slug: "my-vllm", key: "custom::my-vllm" } })
		);
		const created = await c.agent.models.create(createPayload);
		expect(created.model.slug).toBe("my-vllm");
		expect(lastCall()[0]).toBe("https://api.test/agent/models");
		expect(lastCall()[1].method).toBe("POST");
		expect(JSON.parse(lastCall()[1].body)).toEqual(createPayload);

		// update via namespace and convenience method
		fetchMock.mockResolvedValueOnce(
			json(200, { model: { id: "cm1", name: "My vLLM v2", supportsTools: false } })
		);
		await c.agent.models.update("cm1", { name: "My vLLM v2", supportsTools: false });
		expect(lastCall()[0]).toBe("https://api.test/agent/models/cm1");
		expect(lastCall()[1].method).toBe("PATCH");
		expect(JSON.parse(lastCall()[1].body)).toEqual({ name: "My vLLM v2", supportsTools: false });

		fetchMock.mockResolvedValueOnce(json(200, { model: { id: "cm/1", maxOutputTokens: 4096 } }));
		await c.agent.updateModel("cm/1", { maxOutputTokens: 4096 });
		expect(lastCall()[0]).toBe("https://api.test/agent/models/cm%2F1");
		expect(lastCall()[1].method).toBe("PATCH");

		// test (ok + discoveredModels) via namespace
		fetchMock.mockResolvedValueOnce(
			json(200, {
				ok: true,
				latencyMs: 84,
				discoveredModels: ["meta-llama/Llama-3.3-70B-Instruct"],
			})
		);
		const testOk = await c.agent.models.test("cm1");
		expect(testOk).toEqual({
			ok: true,
			latencyMs: 84,
			discoveredModels: ["meta-llama/Llama-3.3-70B-Instruct"],
		});
		expect(lastCall()[0]).toBe("https://api.test/agent/models/cm1/test");
		expect(lastCall()[1].method).toBe("POST");
		expect(JSON.parse(lastCall()[1].body)).toEqual({});

		// test (errorCategory) via convenience method
		fetchMock.mockResolvedValueOnce(
			json(200, { ok: false, latencyMs: 120, errorCategory: "auth_failed" })
		);
		const testErr = await c.agent.testModel("cm1");
		expect(testErr.ok).toBe(false);
		expect(testErr.errorCategory).toBe("auth_failed");

		// delete via namespace and convenience method
		fetchMock.mockResolvedValueOnce(json(200, { deleted: true, id: "cm1" }));
		const deleted = await c.agent.models.delete("cm1");
		expect(deleted.deleted).toBe(true);
		expect(lastCall()[0]).toBe("https://api.test/agent/models/cm1");
		expect(lastCall()[1].method).toBe("DELETE");

		fetchMock.mockResolvedValueOnce(json(200, { deleted: true, id: "cm2" }));
		await c.agent.deleteModel("cm2");
		expect(lastCall()[0]).toBe("https://api.test/agent/models/cm2");
		expect(lastCall()[1].method).toBe("DELETE");
	});

	it("passes model option on build, buildNext, and buildAll (including custom::<slug>)", async () => {
		const c = client();

		fetchMock.mockResolvedValueOnce(
			json(202, { sessionId: "s1", kind: "next", model: "custom::my-vllm" })
		);
		await c.agent.build("p1", {
			all: false,
			task: "Wire custom model",
			effort: "high",
			maxCredits: 30,
			model: "custom::my-vllm",
		});
		expect(lastCall()[0]).toBe("https://api.test/agent/projects/p1/build");
		expect(JSON.parse(lastCall()[1].body)).toEqual({
			all: false,
			task: "Wire custom model",
			effort: "high",
			maxCredits: 30,
			model: "custom::my-vllm",
		});

		fetchMock.mockResolvedValueOnce(
			json(202, { sessionId: "s1", kind: "next", model: "custom::my-vllm" })
		);
		await c.agent.buildNext("p1", { model: "custom::my-vllm", effort: "medium" });
		expect(JSON.parse(lastCall()[1].body)).toEqual({
			model: "custom::my-vllm",
			effort: "medium",
			all: false,
		});

		fetchMock.mockResolvedValueOnce(
			json(202, { sessionId: null, kind: "all", model: "custom::my-vllm" })
		);
		await c.agent.buildAll("p1", { model: "custom::my-vllm", maxCredits: 100 });
		expect(JSON.parse(lastCall()[1].body)).toEqual({
			model: "custom::my-vllm",
			maxCredits: 100,
			all: true,
		});
	});
});
