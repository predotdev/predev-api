"""Tests for HMAC-SHA256 webhook signature verification."""

import hashlib
import hmac
import json
import math

from predev_api import verify_webhook_signature

SECRET = "whsec_test_secret_1234567890abcdef"
BODY = json.dumps({"event": "run.completed", "projectId": "p1"})


def sign_timestamped(body: str, secret: str, ts: int) -> str:
    digest = hmac.new(
        secret.encode("utf-8"), f"{ts}.{body}".encode(), hashlib.sha256
    ).hexdigest()
    return f"t={ts},v1={digest}"


def sign_sha256(body: str, secret: str) -> str:
    digest = hmac.new(
        secret.encode("utf-8"), body.encode("utf-8"), hashlib.sha256
    ).hexdigest()
    return f"sha256={digest}"


def test_verify_timestamped_signature():
    ts = 1_700_000_000
    header = sign_timestamped(BODY, SECRET, ts)
    assert verify_webhook_signature(
        BODY, header, SECRET, tolerance_seconds=300, now_seconds=ts + 15
    )
    assert verify_webhook_signature(
        BODY.encode("utf-8"), header, SECRET, now_seconds=ts + 15
    )


def test_verify_multiple_v1_signatures():
    ts = 1_700_000_000
    valid = hmac.new(
        SECRET.encode("utf-8"), f"{ts}.{BODY}".encode(), hashlib.sha256
    ).hexdigest()
    header = f"t={ts},v1={'0' * 64},v1={valid}"
    assert verify_webhook_signature(BODY, header, SECRET, now_seconds=ts)


def test_verify_rejects_stale_timestamp():
    ts = 1_700_000_000
    header = sign_timestamped(BODY, SECRET, ts)
    assert not verify_webhook_signature(
        BODY, header, SECRET, tolerance_seconds=300, now_seconds=ts + 301
    )
    assert verify_webhook_signature(
        BODY, header, SECRET, tolerance_seconds=None, now_seconds=ts + 10_000
    )


def test_verify_sha256_and_bare_hex():
    header = sign_sha256(BODY, SECRET)
    assert verify_webhook_signature(BODY, header, SECRET)
    assert verify_webhook_signature(BODY, header[7:], SECRET)
    assert verify_webhook_signature(BODY, header.upper(), SECRET)


def test_verify_rejects_tampered_wrong_secret_and_malformed():
    ts = 1_700_000_000
    header = sign_timestamped(BODY, SECRET, ts)
    assert not verify_webhook_signature(BODY + " ", header, SECRET, now_seconds=ts)
    assert not verify_webhook_signature(BODY, header, "whsec_wrong", now_seconds=ts)
    assert not verify_webhook_signature(BODY, "", SECRET)
    assert not verify_webhook_signature(BODY, None, SECRET)
    assert not verify_webhook_signature(BODY, "sha256=not-hex", SECRET)
    assert not verify_webhook_signature(BODY, f"t=abc,v1={'a' * 64}", SECRET)
    assert not verify_webhook_signature(BODY, header, "")


def test_verify_tolerance_zero_negative_nan_and_inf():
    ts = 1_700_000_000
    header = sign_timestamped(BODY, SECRET, ts)
    # tolerance_seconds=0 enforces exact timestamp match (does NOT disable replay check)
    assert verify_webhook_signature(
        BODY, header, SECRET, tolerance_seconds=0, now_seconds=ts
    )
    assert not verify_webhook_signature(
        BODY, header, SECRET, tolerance_seconds=0, now_seconds=ts + 1
    )
    assert not verify_webhook_signature(
        BODY, header, SECRET, tolerance_seconds=0, now_seconds=ts - 1
    )

    # Negative, NaN, and bool tolerances are invalid and rejected
    assert not verify_webhook_signature(
        BODY, header, SECRET, tolerance_seconds=-1, now_seconds=ts
    )
    assert not verify_webhook_signature(
        BODY, header, SECRET, tolerance_seconds=-math.inf, now_seconds=ts
    )
    assert not verify_webhook_signature(
        BODY, header, SECRET, tolerance_seconds=math.nan, now_seconds=ts
    )
    assert not verify_webhook_signature(
        BODY, header, SECRET, tolerance_seconds=False, now_seconds=ts
    )

    # Positive infinity explicitly disables replay check
    assert verify_webhook_signature(
        BODY, header, SECRET, tolerance_seconds=math.inf, now_seconds=ts + 100_000
    )


def test_verify_rejects_unicode_digits_in_timestamp():
    valid_hex = "a" * 64
    # '²'.isdigit() is True in Python, but int('²') raises ValueError if unchecked
    assert not verify_webhook_signature(BODY, f"t=²,v1={valid_hex}", SECRET)
    assert not verify_webhook_signature(BODY, f"t=١٧٠٠٠٠٠٠٠٠,v1={valid_hex}", SECRET)


def test_verify_rejects_duplicate_timestamp_fields():
    ts = 1_700_000_000
    valid = hmac.new(
        SECRET.encode("utf-8"), f"{ts}.{BODY}".encode(), hashlib.sha256
    ).hexdigest()
    assert not verify_webhook_signature(
        BODY, f"t={ts},t={ts},v1={valid}", SECRET, now_seconds=ts
    )
    assert not verify_webhook_signature(
        BODY, f"t={ts - 9999},t={ts},v1={valid}", SECRET, now_seconds=ts
    )


def test_verify_rejects_non_string_header_or_secret():
    header = sign_sha256(BODY, SECRET)
    assert not verify_webhook_signature(BODY, [header], SECRET)  # type: ignore[arg-type]
    assert not verify_webhook_signature(BODY, 123, SECRET)  # type: ignore[arg-type]
    assert not verify_webhook_signature(BODY, header, None)  # type: ignore[arg-type]
    assert not verify_webhook_signature(BODY, header, [SECRET])  # type: ignore[arg-type]
