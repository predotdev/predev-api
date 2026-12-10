"""Tests for custom exceptions."""

from predev_api import (
    AuthenticationError,
    BatchTooLargeError,
    InsufficientCreditsError,
    PredevAPIError,
    QueueFullError,
    RateLimitError,
    SubscriptionRequiredError,
    exception_for_code,
)


def test_predev_api_error():
    """Test PredevAPIError exception and metadata fields."""
    error = PredevAPIError("Test error")
    assert str(error) == "Test error"
    assert isinstance(error, Exception)
    assert error.status is None
    assert error.status_code is None

    detailed = PredevAPIError(
        "Bad input",
        status=400,
        code="BAD_USER_INPUT",
        details={"error": "Bad input"},
    )
    assert detailed.status == 400
    assert detailed.status_code == 400
    assert detailed.code == "BAD_USER_INPUT"
    assert detailed.details == {"error": "Bad input"}

    via_status_code = PredevAPIError("Unavailable", status_code=503)
    assert via_status_code.status == 503
    assert via_status_code.status_code == 503


def test_authentication_error():
    """Test AuthenticationError exception."""
    error = AuthenticationError("Auth failed", status=401)
    assert str(error) == "Auth failed"
    assert error.status == 401
    assert error.status_code == 401
    assert isinstance(error, PredevAPIError)
    assert isinstance(error, Exception)


def test_rate_limit_error():
    """Test RateLimitError exception."""
    error = RateLimitError("Rate limit exceeded", status=429, code="RATE_LIMITED")
    assert str(error) == "Rate limit exceeded"
    assert error.status == 429
    assert error.code == "RATE_LIMITED"
    assert isinstance(error, PredevAPIError)
    assert isinstance(error, Exception)


def test_exception_for_code_preserves_metadata():
    """Test exception_for_code maps all structured codes with status/code/details."""
    sub = exception_for_code(
        "SUBSCRIPTION_REQUIRED",
        "Upgrade needed",
        "https://pre.dev?upgrade=subscribe",
        status=402,
        details={"error": "Upgrade needed"},
    )
    assert isinstance(sub, SubscriptionRequiredError)
    assert sub.status == 402
    assert sub.status_code == 402
    assert sub.code == "SUBSCRIPTION_REQUIRED"
    assert sub.action_url == "https://pre.dev?upgrade=subscribe"
    assert sub.details == {"error": "Upgrade needed"}

    credits = exception_for_code(
        "INSUFFICIENT_CREDITS",
        "Low credits",
        "https://pre.dev?upgrade=credits",
        status=402,
    )
    assert isinstance(credits, InsufficientCreditsError)
    assert credits.action_url == "https://pre.dev?upgrade=credits"

    assert isinstance(
        exception_for_code("QUEUE_FULL", "Busy", status=429), QueueFullError
    )
    assert isinstance(
        exception_for_code("BATCH_TOO_LARGE", "Too large", status=400),
        BatchTooLargeError,
    )
    assert isinstance(
        exception_for_code("UNAUTHENTICATED", "No key", status=401),
        AuthenticationError,
    )
