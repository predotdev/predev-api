/**
 * HMAC-SHA256 webhook signature verification for Pre.dev outbound webhooks.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import type { VerifyWebhookSignatureOptions } from "./types.js";

const DEFAULT_TOLERANCE_SECONDS = 300;
const HEX_64 = /^[0-9a-f]{64}$/i;

function safeHexEqual(a: string, b: string): boolean {
	if (!HEX_64.test(a) || !HEX_64.test(b)) return false;
	const bufA = Buffer.from(a.toLowerCase(), "hex");
	const bufB = Buffer.from(b.toLowerCase(), "hex");
	if (bufA.length !== bufB.length) return false;
	return timingSafeEqual(bufA, bufB);
}

/**
 * Verify a Pre.dev webhook HMAC-SHA256 signature using constant-time comparison.
 *
 * Supports both Pre.dev signature header formats:
 * - `sha256=<hex>` (HMAC-SHA256 of the raw request body, e.g. `X-Predev-Signature`)
 * - `t=<unix_seconds>,v1=<hex>` (timestamped signature over `<t>.<rawBody>`,
 *   checked against `toleranceSeconds` — default 300s)
 * - bare 64-character hex digest of `rawBody`
 */
export function verifyWebhookSignature(
	rawBody: string | Buffer | Uint8Array,
	signatureHeader: string | string[] | null | undefined,
	secret: string,
	options?: VerifyWebhookSignatureOptions
): boolean {
	if (
		typeof signatureHeader !== "string" ||
		typeof secret !== "string" ||
		!signatureHeader ||
		!secret
	) {
		return false;
	}

	const header = signatureHeader.trim();
	if (!header) return false;

	const bodyBuf =
		typeof rawBody === "string"
			? Buffer.from(rawBody, "utf8")
			: Buffer.isBuffer(rawBody)
				? rawBody
				: Buffer.from(rawBody);

	// Timestamped scheme: `t=<unix>,v1=<hex>` (may include multiple `v1=` values)
	if (header.includes("t=") && header.includes("v1=")) {
		let timestamp: number | undefined;
		const signatures: string[] = [];

		for (const part of header.split(",")) {
			const trimmed = part.trim();
			const eqIdx = trimmed.indexOf("=");
			if (eqIdx <= 0) continue;
			const key = trimmed.slice(0, eqIdx).trim();
			const val = trimmed.slice(eqIdx + 1).trim();
			if (key === "t") {
				if (timestamp !== undefined) return false;
				if (!/^\d+$/.test(val)) return false;
				timestamp = Number.parseInt(val, 10);
			} else if (key === "v1" && val) {
				signatures.push(val);
			}
		}

		if (
			timestamp === undefined ||
			!Number.isSafeInteger(timestamp) ||
			signatures.length === 0
		) {
			return false;
		}

		const tolerance =
			options?.toleranceSeconds === undefined
				? DEFAULT_TOLERANCE_SECONDS
				: options.toleranceSeconds;
		if (tolerance !== null) {
			if (typeof tolerance !== "number" || Number.isNaN(tolerance) || tolerance < 0) {
				return false;
			}
			if (Number.isFinite(tolerance)) {
				const now = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
				if (typeof now !== "number" || !Number.isFinite(now)) {
					return false;
				}
				if (Math.abs(now - timestamp) > tolerance) {
					return false;
				}
			}
		}

		const signedPayload = Buffer.concat([
			Buffer.from(`${timestamp}.`, "utf8"),
			bodyBuf,
		]);
		const expected = createHmac("sha256", secret)
			.update(signedPayload)
			.digest("hex");

		return signatures.some((sig) => safeHexEqual(sig, expected));
	}

	// `sha256=<hex>` or bare `<hex>`
	const candidate = header.toLowerCase().startsWith("sha256=")
		? header.slice(7).trim()
		: header;

	const expected = createHmac("sha256", secret).update(bodyBuf).digest("hex");
	return safeHexEqual(candidate, expected);
}
