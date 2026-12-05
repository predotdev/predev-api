/**
 * Tests for client.agent (HTTP mocked).
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { PredevAPI } from "./client";
import { parseSSE } from "./agent";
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
});
