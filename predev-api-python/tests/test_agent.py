"""Tests for client.agent (HTTP mocked)."""

from unittest.mock import Mock, patch

import pytest
import requests

from predev_api import (
    AuthenticationError,
    InsufficientCreditsError,
    PredevAPI,
    PredevAPIError,
    RateLimitError,
)
from predev_api.agent import parse_sse

BASE = "https://api.test"


def client():
    return PredevAPI(api_key="k", base_url=BASE + "/")


def response(status, body=None, lines=None):
    r = Mock()
    r.status_code = status
    r.json.return_value = body if body is not None else {}
    r.text = ""
    r.iter_lines.return_value = iter(lines or [])
    return r


@patch("predev_api.agent.requests.post")
def test_create_project_posts_prompt(mock_post):
    mock_post.return_value = response(201, {"projectId": "p1", "sessionId": "s1"})
    out = client().agent.create_project(
        "A todo app", mode="plan", idempotency_key="k-1"
    )
    assert out == {"projectId": "p1", "sessionId": "s1"}
    args, kwargs = mock_post.call_args
    assert args[0] == f"{BASE}/agent/projects"
    assert kwargs["headers"]["Authorization"] == "Bearer k"
    assert kwargs["json"] == {
        "prompt": "A todo app",
        "mode": "plan",
        "idempotencyKey": "k-1",
    }


@patch("predev_api.agent.requests.get")
@patch("predev_api.agent.requests.post")
def test_send_build_status_stop_routes(mock_post, mock_get):
    c = client()
    mock_post.return_value = response(202, {"sessionId": "s1"})
    c.agent.send("p1", "Add login", mode="auto")
    assert mock_post.call_args[0][0] == f"{BASE}/agent/projects/p1/messages"
    assert mock_post.call_args[1]["json"] == {"message": "Add login", "mode": "auto"}

    c.agent.build_next("p1", task="Login form", max_credits=20)
    assert mock_post.call_args[0][0] == f"{BASE}/agent/projects/p1/build"
    assert mock_post.call_args[1]["json"] == {
        "all": False,
        "task": "Login form",
        "maxCredits": 20,
    }

    c.agent.build_all("p1")
    assert mock_post.call_args[1]["json"] == {"all": True}

    mock_post.return_value = response(200, {"stopped": True, "message": ""})
    assert c.agent.stop("p1", session_id="s1") == {"stopped": True, "message": ""}
    assert mock_post.call_args[0][0] == f"{BASE}/agent/projects/p1/stop"
    assert mock_post.call_args[1]["json"] == {"sessionId": "s1"}

    mock_get.return_value = response(200, {"state": "idle", "creditsUsed": 3})
    assert c.agent.status("p1", session_id="s1")["creditsUsed"] == 3
    assert mock_get.call_args[0][0] == f"{BASE}/agent/projects/p1/status"
    assert mock_get.call_args[1]["params"] == {"sessionId": "s1"}


@pytest.mark.parametrize(
    ("status", "body", "exc"),
    [
        (401, {"error": "Missing API key"}, AuthenticationError),
        (429, {"error": "Rate limit", "code": "RATE_LIMITED"}, RateLimitError),
        (
            402,
            {"error": "Out of credits", "code": "INSUFFICIENT_CREDITS"},
            InsufficientCreditsError,
        ),
        (404, {"error": "Project not found", "code": "NOT_FOUND"}, PredevAPIError),
    ],
)
@patch("predev_api.agent.requests.post")
def test_errors_map_to_typed_exceptions(mock_post, status, body, exc):
    mock_post.return_value = response(status, body)
    with pytest.raises(exc) as info:
        client().agent.build_next("p1")
    if body.get("code"):
        assert body["error"] in str(info.value)


@patch("predev_api.agent.requests.post")
def test_network_error_is_predev_error(mock_post):
    mock_post.side_effect = requests.ConnectionError("reset")
    with pytest.raises(PredevAPIError):
        client().agent.send("p1", "hi")


@patch("predev_api.agent.requests.get")
def test_stream_yields_until_done(mock_get):
    mock_get.return_value = response(
        200,
        lines=[
            "retry: 3000",
            "",
            "id: c1",
            "event: cursor",
            'data: {"cursor":"c1"}',
            "",
            ": ping 1",
            "",
            "event: message.delta",
            'data: {"messageId":"m1","delta":"Hi"}',
            "",
            "event: tool",
            'data: {"messageId":"t1","tool":"bash","toolId":null,"text":"","completed":false}',
            "",
            "event: done",
            'data: {"state":"idle"}',
            "",
            "event: status",
            'data: {"state":"idle"}',
            "",
        ],
    )
    events = list(client().agent.stream("p1", session_id="s1"))
    assert [e["event"] for e in events] == ["cursor", "message.delta", "tool", "done"]
    assert events[1]["data"] == {"messageId": "m1", "delta": "Hi"}
    assert mock_get.call_args[0][0] == f"{BASE}/agent/projects/p1/events"
    assert mock_get.call_args[1]["params"] == {"sessionId": "s1"}
    assert mock_get.call_args[1]["stream"] is True


@patch("predev_api.agent.requests.get")
def test_stream_resumes_from_cursor(mock_get):
    mock_get.side_effect = [
        response(200, lines=["event: cursor", 'data: {"cursor":"abc"}', ""]),
        response(200, lines=["event: done", 'data: {"state":"idle"}', ""]),
    ]
    events = [e["event"] for e in client().agent.stream("p1")]
    assert events == ["cursor", "done"]
    assert mock_get.call_args_list[1][1]["params"] == {"cursor": "abc"}


@patch("predev_api.agent.requests.get")
def test_stream_error_event_raises(mock_get):
    mock_get.return_value = response(
        200,
        lines=[
            "event: error",
            'data: {"error":"Could not open","code":"STREAM_FAILED"}',
            "",
        ],
    )
    with pytest.raises(PredevAPIError, match="Could not open"):
        list(client().agent.stream("p1"))


def test_parse_sse_multiline_and_id():
    frames = list(parse_sse(iter(["id: 7", "event: x", "data: a", "data: b", ""])))
    assert frames == [{"event": "x", "data": "a\nb", "id": "7"}]
