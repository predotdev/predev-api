"""Shared HTTP retry, backoff, and response error helpers."""

from __future__ import annotations

import math
import time
from email.utils import parsedate_to_datetime
from typing import Any

import requests

from .exceptions import (
    AuthenticationError,
    PredevAPIError,
    RateLimitError,
    exception_for_code,
)

DEFAULT_TIMEOUT: float = 60.0
DEFAULT_RETRIES: int = 2
DEFAULT_RETRY_BASE_DELAY: float = 0.25
MAX_RETRY_DELAY: float = 10.0

RETRYABLE_STATUS_CODES: frozenset[int] = frozenset({429, 502, 503, 504})
IDEMPOTENT_METHODS: frozenset[str] = frozenset(
    {"GET", "HEAD", "OPTIONS", "PUT", "DELETE"}
)


def is_request_idempotent(
    method: str,
    headers: dict[str, str] | None = None,
    explicit: bool | None = None,
) -> bool:
    """Return True if a request is safe to automatically retry."""
    if explicit is not None:
        return explicit
    if method.upper() in IDEMPOTENT_METHODS:
        return True
    if headers:
        for key, value in headers.items():
            if key.lower() == "idempotency-key" and value:
                return True
    return False


def parse_retry_after_seconds(response: requests.Response) -> float | None:
    """Extract a Retry-After header in seconds, capped at MAX_RETRY_DELAY."""
    headers = getattr(response, "headers", None)
    if not headers or not hasattr(headers, "get"):
        return None
    raw = headers.get("Retry-After")
    if not isinstance(raw, str):
        raw = headers.get("retry-after")
    if not isinstance(raw, str) or not raw.strip():
        return None
    text = raw.strip()
    try:
        seconds = float(text)
    except ValueError:
        try:
            dt = parsedate_to_datetime(text)
            seconds = max(0.0, dt.timestamp() - time.time())
        except (TypeError, ValueError):
            return None
    if not math.isfinite(seconds):
        return None
    if seconds < 0:
        return 0.0
    return min(seconds, MAX_RETRY_DELAY)


def compute_backoff_seconds(
    attempt: int,
    response: requests.Response,
    base_delay: float = DEFAULT_RETRY_BASE_DELAY,
) -> float:
    """Compute exponential backoff delay, honoring Retry-After when present."""
    retry_after = parse_retry_after_seconds(response)
    if retry_after is not None:
        return retry_after
    return min(base_delay * (2**attempt), MAX_RETRY_DELAY)


def raise_for_response(response: requests.Response) -> None:
    """Raise the appropriate typed exception for a non-2xx HTTP response."""
    status_code = response.status_code
    if 200 <= status_code < 300:
        return

    error_body: Any = None
    error_message = f"HTTP {status_code}"
    try:
        parsed = response.json()
        if isinstance(parsed, dict):
            error_body = parsed
            raw_msg = parsed.get("error") or parsed.get("message")
            if raw_msg:
                error_message = str(raw_msg)
            elif parsed:
                error_message = str(parsed)
    except ValueError:
        text = getattr(response, "text", None)
        if isinstance(text, str) and text:
            error_message = text

    code = error_body.get("code") if isinstance(error_body, dict) else None
    action_url = (
        error_body.get("actionUrl") or error_body.get("action_url")
        if isinstance(error_body, dict)
        else None
    )

    if isinstance(code, str) and code:
        raise exception_for_code(
            code,
            error_message,
            action_url,
            status=status_code,
            details=error_body,
        )

    if status_code == 401:
        raise AuthenticationError(
            "Invalid API key",
            status=status_code,
            details=error_body,
        )

    if status_code == 429:
        raise RateLimitError(
            error_message,
            status=status_code,
            details=error_body,
        )

    raise PredevAPIError(
        f"API request failed with status {status_code}: {error_message}",
        status=status_code,
        details=error_body,
    )
