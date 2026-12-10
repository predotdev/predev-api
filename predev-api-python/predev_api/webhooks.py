"""HMAC-SHA256 webhook signature verification for Pre.dev outbound webhooks."""

from __future__ import annotations

import hashlib
import hmac
import math
import re
import time

DEFAULT_TOLERANCE_SECONDS = 300
_HEX_64 = re.compile(r"^[0-9a-fA-F]{64}$")


def _safe_hex_equal(candidate: str, expected: str) -> bool:
    if not _HEX_64.match(candidate) or not _HEX_64.match(expected):
        return False
    return hmac.compare_digest(candidate.lower(), expected.lower())


def verify_webhook_signature(
    raw_body: str | bytes,
    signature_header: str | None,
    secret: str,
    *,
    tolerance_seconds: float | None = DEFAULT_TOLERANCE_SECONDS,
    now_seconds: float | None = None,
) -> bool:
    """Verify a Pre.dev webhook HMAC-SHA256 signature in constant time.

    Supports both Pre.dev signature header formats:
    - ``sha256=<hex>`` (HMAC-SHA256 of the raw request body, e.g. ``X-Predev-Signature``)
    - ``t=<unix_seconds>,v1=<hex>`` (timestamped signature over ``<t>.<raw_body>``,
      checked against ``tolerance_seconds`` — default 300s; ``0`` enforces exact
      timestamp match; negative values are rejected; pass ``None`` or ``math.inf``
      to disable replay-window checks)
    - bare 64-character hex digest of ``raw_body``
    """
    if not isinstance(signature_header, str) or not isinstance(secret, str):
        return False
    if not signature_header or not secret:
        return False

    header = signature_header.strip()
    if not header:
        return False

    body_bytes = raw_body.encode("utf-8") if isinstance(raw_body, str) else raw_body
    secret_bytes = secret.encode("utf-8")

    # Timestamped scheme: `t=<unix>,v1=<hex>`
    if "t=" in header and "v1=" in header:
        timestamp: int | None = None
        signatures: list[str] = []

        for part in header.split(","):
            trimmed = part.strip()
            if "=" not in trimmed:
                continue
            key, val = trimmed.split("=", 1)
            key = key.strip()
            val = val.strip()
            if key == "t":
                if timestamp is not None:
                    return False
                if not (val.isascii() and val.isdigit()):
                    return False
                timestamp = int(val)
            elif key == "v1" and val:
                signatures.append(val)

        if timestamp is None or not signatures:
            return False

        if tolerance_seconds is not None:
            if (
                isinstance(tolerance_seconds, bool)
                or not isinstance(tolerance_seconds, (int, float))
                or math.isnan(tolerance_seconds)
                or tolerance_seconds < 0
            ):
                return False
            if math.isfinite(tolerance_seconds):
                now = now_seconds if now_seconds is not None else time.time()
                if (
                    isinstance(now, bool)
                    or not isinstance(now, (int, float))
                    or not math.isfinite(now)
                ):
                    return False
                if abs(now - timestamp) > tolerance_seconds:
                    return False

        signed_payload = f"{timestamp}.".encode() + body_bytes
        expected = hmac.new(secret_bytes, signed_payload, hashlib.sha256).hexdigest()
        return any(_safe_hex_equal(sig, expected) for sig in signatures)

    # `sha256=<hex>` or bare `<hex>`
    candidate = header[7:].strip() if header.lower().startswith("sha256=") else header
    expected = hmac.new(secret_bytes, body_bytes, hashlib.sha256).hexdigest()
    return _safe_hex_equal(candidate, expected)
