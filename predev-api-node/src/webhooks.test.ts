/**
 * Tests for HMAC-SHA256 webhook signature verification.
 */

import { createHmac } from "node:crypto";
import { describe, it, expect } from "vitest";
import { verifyWebhookSignature } from "./webhooks";

const SECRET = "whsec_test_secret_1234567890abcdef";
const BODY = JSON.stringify({ event: "run.completed", projectId: "p1" });

function signTimestamped(body: string, secret: string, ts: number): string {
	const hex = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
	return `t=${ts},v1=${hex}`;
}

function signSha256(body: string, secret: string): string {
	const hex = createHmac("sha256", secret).update(body).digest("hex");
	return `sha256=${hex}`;
}

describe("verifyWebhookSignature", () => {
	it("verifies valid timestamped t=<ts>,v1=<hex> header", () => {
		const ts = 1_700_000_000;
		const header = signTimestamped(BODY, SECRET, ts);
		expect(
			verifyWebhookSignature(BODY, header, SECRET, {
				nowSeconds: ts + 10,
				toleranceSeconds: 300,
			})
		).toBe(true);
		expect(
			verifyWebhookSignature(Buffer.from(BODY, "utf8"), header, SECRET, {
				nowSeconds: ts + 10,
			})
		).toBe(true);
	});

	it("supports multiple v1 signatures during secret rotation", () => {
		const ts = 1_700_000_000;
		const validHex = createHmac("sha256", SECRET).update(`${ts}.${BODY}`).digest("hex");
		const header = `t=${ts},v1=${"0".repeat(64)},v1=${validHex}`;
		expect(
			verifyWebhookSignature(BODY, header, SECRET, { nowSeconds: ts })
		).toBe(true);
	});

	it("rejects stale timestamps outside toleranceSeconds", () => {
		const ts = 1_700_000_000;
		const header = signTimestamped(BODY, SECRET, ts);
		expect(
			verifyWebhookSignature(BODY, header, SECRET, {
				nowSeconds: ts + 301,
				toleranceSeconds: 300,
			})
		).toBe(false);
		expect(
			verifyWebhookSignature(BODY, header, SECRET, {
				nowSeconds: ts + 10_000,
				toleranceSeconds: null,
			})
		).toBe(true);
	});

	it("verifies valid sha256=<hex> and bare hex headers", () => {
		const header = signSha256(BODY, SECRET);
		expect(verifyWebhookSignature(BODY, header, SECRET)).toBe(true);
		expect(verifyWebhookSignature(BODY, header.slice(7), SECRET)).toBe(true);
		expect(verifyWebhookSignature(BODY, header.toUpperCase(), SECRET)).toBe(true);
	});

	it("rejects tampered bodies, wrong secrets, and malformed headers", () => {
		const ts = 1_700_000_000;
		const header = signTimestamped(BODY, SECRET, ts);
		expect(
			verifyWebhookSignature(BODY + " ", header, SECRET, { nowSeconds: ts })
		).toBe(false);
		expect(
			verifyWebhookSignature(BODY, header, "whsec_wrong", { nowSeconds: ts })
		).toBe(false);
		expect(verifyWebhookSignature(BODY, "", SECRET)).toBe(false);
		expect(verifyWebhookSignature(BODY, undefined, SECRET)).toBe(false);
		expect(verifyWebhookSignature(BODY, "sha256=not-hex", SECRET)).toBe(false);
		expect(verifyWebhookSignature(BODY, "t=abc,v1=" + "a".repeat(64), SECRET)).toBe(false);
		expect(verifyWebhookSignature(BODY, header, "")).toBe(false);
	});

	it("enforces toleranceSeconds: 0 and rejects negative or NaN tolerance", () => {
		const ts = 1_700_000_000;
		const header = signTimestamped(BODY, SECRET, ts);
		// toleranceSeconds: 0 requires exact timestamp match (does NOT disable replay check)
		expect(
			verifyWebhookSignature(BODY, header, SECRET, {
				nowSeconds: ts,
				toleranceSeconds: 0,
			})
		).toBe(true);
		expect(
			verifyWebhookSignature(BODY, header, SECRET, {
				nowSeconds: ts + 1,
				toleranceSeconds: 0,
			})
		).toBe(false);
		expect(
			verifyWebhookSignature(BODY, header, SECRET, {
				nowSeconds: ts - 1,
				toleranceSeconds: 0,
			})
		).toBe(false);

		// Negative or NaN tolerance is invalid and rejected
		expect(
			verifyWebhookSignature(BODY, header, SECRET, {
				nowSeconds: ts,
				toleranceSeconds: -1,
			})
		).toBe(false);
		expect(
			verifyWebhookSignature(BODY, header, SECRET, {
				nowSeconds: ts,
				toleranceSeconds: Number.NEGATIVE_INFINITY,
			})
		).toBe(false);
		expect(
			verifyWebhookSignature(BODY, header, SECRET, {
				nowSeconds: ts,
				toleranceSeconds: Number.NaN,
			})
		).toBe(false);

		// Positive Infinity explicitly disables replay window check
		expect(
			verifyWebhookSignature(BODY, header, SECRET, {
				nowSeconds: ts + 100_000,
				toleranceSeconds: Number.POSITIVE_INFINITY,
			})
		).toBe(true);
	});

	it("rejects duplicate t= fields in signature header", () => {
		const ts = 1_700_000_000;
		const validHex = createHmac("sha256", SECRET)
			.update(`${ts}.${BODY}`)
			.digest("hex");
		expect(
			verifyWebhookSignature(BODY, `t=${ts},t=${ts},v1=${validHex}`, SECRET, {
				nowSeconds: ts,
			})
		).toBe(false);
		expect(
			verifyWebhookSignature(
				BODY,
				`t=${ts - 9999},t=${ts},v1=${validHex}`,
				SECRET,
				{ nowSeconds: ts }
			)
		).toBe(false);
	});

	it("rejects non-string signature headers (e.g. Express string[]) and non-string secrets", () => {
		const header = signSha256(BODY, SECRET);
		expect(verifyWebhookSignature(BODY, [header], SECRET)).toBe(false);
		expect(verifyWebhookSignature(BODY, 123 as any, SECRET)).toBe(false);
		expect(verifyWebhookSignature(BODY, header, null as any)).toBe(false);
		expect(verifyWebhookSignature(BODY, header, [SECRET] as any)).toBe(false);
	});
});
