"""
Custom exceptions for the Pre.dev API client.

Browser-task gating errors carry the same shape as the Node SDK:
``code`` selects a typed exception, and ``action_url`` is a deep link
back to pre.dev that auto-opens the right billing modal (subscribe /
buy credits) when the user lands there. Older endpoints just return
``{"error": "..."}`` and surface as ``PredevAPIError``.
"""

from __future__ import annotations

from typing import Any


class PredevAPIError(Exception):
    """Base exception for Pre.dev API errors."""

    def __init__(
        self,
        message: str,
        *,
        status: int | None = None,
        status_code: int | None = None,
        code: str | None = None,
        details: Any = None,
        action_url: str | None = None,
    ):
        super().__init__(message)
        resolved_status = status if status is not None else status_code
        self.status: int | None = resolved_status
        self.status_code: int | None = resolved_status
        self.code: str | None = code
        self.details: Any = details
        self.action_url: str | None = action_url


class AuthenticationError(PredevAPIError):
    """Raised when authentication fails (HTTP 401)."""


class RateLimitError(PredevAPIError):
    """Raised when a request is rate-limited (HTTP 429, ``code: RATE_LIMITED``)."""


class SubscriptionRequiredError(PredevAPIError):
    """HTTP 402, ``code: SUBSCRIPTION_REQUIRED``.

    Trial limit reached on this API key — the user needs an active
    subscription to keep running browser-agent tasks.

    ``action_url``, when present, is a deep link back to pre.dev that
    auto-opens the subscribe modal.
    """

    def __init__(
        self,
        message: str,
        action_url: str | None = None,
        *,
        status: int | None = None,
        status_code: int | None = None,
        code: str | None = None,
        details: Any = None,
    ):
        super().__init__(
            message,
            status=status,
            status_code=status_code,
            code=code,
            details=details,
            action_url=action_url,
        )


class InsufficientCreditsError(PredevAPIError):
    """HTTP 402, ``code: INSUFFICIENT_CREDITS``.

    Subscription is fine but the credit balance is too low to cover this
    request. ``action_url`` deep-links to the credit-purchase modal.
    """

    def __init__(
        self,
        message: str,
        action_url: str | None = None,
        *,
        status: int | None = None,
        status_code: int | None = None,
        code: str | None = None,
        details: Any = None,
    ):
        super().__init__(
            message,
            status=status,
            status_code=status_code,
            code=code,
            details=details,
            action_url=action_url,
        )


class QueueFullError(PredevAPIError):
    """HTTP 429, ``code: QUEUE_FULL`` — too many in-flight tasks for this user."""


class BatchTooLargeError(PredevAPIError):
    """HTTP 400, ``code: BATCH_TOO_LARGE`` — request had more tasks than the per-batch maximum."""


def exception_for_code(
    code: str | None,
    message: str,
    action_url: str | None = None,
    *,
    status: int | None = None,
    status_code: int | None = None,
    details: Any = None,
) -> PredevAPIError:
    """Map a structured error ``code`` to the right typed exception.

    Falls back to :class:`PredevAPIError` for unknown codes so callers
    that just want ``str(e)`` keep working.
    """
    resolved_status = status if status is not None else status_code
    kwargs = {
        "status": resolved_status,
        "code": code,
        "details": details,
    }
    if code == "SUBSCRIPTION_REQUIRED":
        return SubscriptionRequiredError(message, action_url, **kwargs)
    if code == "INSUFFICIENT_CREDITS":
        return InsufficientCreditsError(message, action_url, **kwargs)
    if code == "QUEUE_FULL":
        return QueueFullError(message, action_url=action_url, **kwargs)
    if code == "BATCH_TOO_LARGE":
        return BatchTooLargeError(message, action_url=action_url, **kwargs)
    if code == "RATE_LIMITED":
        return RateLimitError(message, action_url=action_url, **kwargs)
    if code == "UNAUTHENTICATED":
        return AuthenticationError(message, action_url=action_url, **kwargs)
    return PredevAPIError(message, action_url=action_url, **kwargs)
