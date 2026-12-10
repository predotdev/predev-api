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
from predev_api.agent import (
    SSE_RECONNECT_MAX_DELAY,
    _compute_reconnect_delay,
    parse_sse,
)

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


@patch("predev_api.agent.requests.delete")
@patch("predev_api.agent.requests.post")
@patch("predev_api.agent.requests.get")
def test_sessions_methods_and_namespace(mock_get, mock_post, mock_delete):
    c = client()

    mock_get.return_value = response(
        200, {"projectId": "p1", "mainSessionId": "s0", "sessions": []}
    )
    c.agent.sessions.list("p1", include_archived=True)
    assert mock_get.call_args[0][0] == f"{BASE}/agent/projects/p1/sessions"
    assert mock_get.call_args[1]["params"] == {"includeArchived": "true"}

    mock_post.return_value = response(201, {"session": {"id": "s2", "name": "fork1"}})
    c.agent.create_session("p1", name="fork1", fork_from_session_id="s0")
    assert mock_post.call_args[0][0] == f"{BASE}/agent/projects/p1/sessions"
    assert mock_post.call_args[1]["json"] == {
        "name": "fork1",
        "forkFromSessionId": "s0",
    }

    mock_post.return_value = response(
        200, {"success": True, "merged": True, "message": "Merged"}
    )
    c.agent.sessions.merge(
        "p1", "s2", target_session_id="s0", title="Merge fork", auto_merge=True
    )
    assert mock_post.call_args[0][0] == f"{BASE}/agent/projects/p1/sessions/s2/merge"
    assert mock_post.call_args[1]["json"] == {
        "targetSessionId": "s0",
        "title": "Merge fork",
        "autoMerge": True,
    }

    mock_delete.return_value = response(
        200, {"archived": True, "sessionId": "s2", "message": ""}
    )
    c.agent.archive_session("p1", "s2", delete_branch=True)
    assert mock_delete.call_args[0][0] == f"{BASE}/agent/projects/p1/sessions/s2"
    assert mock_delete.call_args[1]["params"] == {"deleteBranch": "true"}


@patch("predev_api.agent.requests.post")
@patch("predev_api.agent.requests.get")
def test_sprints_todos_build_effort_and_answer_question(mock_get, mock_post):
    c = client()

    mock_get.return_value = response(
        200, {"projectId": "p1", "activeBySession": {}, "sprints": []}
    )
    c.agent.list_sprints("p1", session_id="s1", status=["running", "queued"], limit=10)
    assert mock_get.call_args[0][0] == f"{BASE}/agent/projects/p1/sprints"
    assert mock_get.call_args[1]["params"] == {
        "sessionId": "s1",
        "status": "running,queued",
        "limit": 10,
    }

    mock_get.return_value = response(
        200, {"projectId": "p1", "sessionId": "s1", "todos": []}
    )
    c.agent.get_todos("p1", session_id="s1", node_id="n1")
    assert mock_get.call_args[0][0] == f"{BASE}/agent/projects/p1/todos"
    assert mock_get.call_args[1]["params"] == {"sessionId": "s1", "nodeId": "n1"}

    mock_post.return_value = response(
        202, {"sessionId": "s1", "kind": "next", "effort": "high"}
    )
    c.agent.build_next("p1", effort="high", max_credits=25)
    assert mock_post.call_args[1]["json"] == {
        "all": False,
        "maxCredits": 25,
        "effort": "high",
    }

    c.agent.build_all("p1", effort="medium")
    assert mock_post.call_args[1]["json"] == {"all": True, "effort": "medium"}

    c.agent.build("p1", all=False, task="Ship API", effort="low")
    assert mock_post.call_args[1]["json"] == {
        "all": False,
        "task": "Ship API",
        "effort": "low",
    }

    mock_post.return_value = response(
        200, {"answered": True, "projectId": "p1", "questionId": "q1"}
    )
    c.agent.answer_question("p1", "q1", "Use PostgreSQL")
    assert mock_post.call_args[0][0] == f"{BASE}/agent/projects/p1/questions/q1/answer"
    assert mock_post.call_args[1]["json"] == {
        "answers": [
            {
                "questionIndex": 0,
                "selectedOptions": [],
                "customText": "Use PostgreSQL",
            }
        ]
    }

    c.agent.answer_question("p1", "q2", [{"questionIndex": 0, "selectedOptions": [2]}])
    assert mock_post.call_args[1]["json"] == {
        "answers": [{"questionIndex": 0, "selectedOptions": [2]}]
    }


@patch("predev_api.agent.requests.delete")
@patch("predev_api.agent.requests.patch")
@patch("predev_api.agent.requests.post")
@patch("predev_api.agent.requests.get")
def test_schedules_commands_and_webhooks(mock_get, mock_post, mock_patch, mock_delete):
    c = client()

    mock_get.return_value = response(200, {"projectId": "p1", "schedules": []})
    c.agent.list_schedules("p1")
    assert mock_get.call_args[0][0] == f"{BASE}/agent/projects/p1/schedules"

    mock_post.return_value = response(201, {"schedule": {"id": "sch1"}})
    c.agent.schedules.create("p1", text="every day at 9am run tests", timezone="UTC")
    assert mock_post.call_args[0][0] == f"{BASE}/agent/projects/p1/schedules"
    assert mock_post.call_args[1]["json"] == {
        "text": "every day at 9am run tests",
        "timezone": "UTC",
    }

    mock_patch.return_value = response(
        200, {"schedule": {"id": "sch1", "status": "paused"}}
    )
    c.agent.update_schedule("p1", "sch1", paused=True)
    assert mock_patch.call_args[0][0] == f"{BASE}/agent/projects/p1/schedules/sch1"
    assert mock_patch.call_args[1]["json"] == {"paused": True}

    mock_delete.return_value = response(200, {"removed": True, "scheduleId": "sch1"})
    c.agent.delete_schedule("p1", "sch1")
    assert mock_delete.call_args[0][0] == f"{BASE}/agent/projects/p1/schedules/sch1"

    mock_post.return_value = response(
        200, {"ok": True, "command": "btw", "result": "42"}
    )
    c.agent.run_command("p1", "btw", question="What DB?", session_id="s1")
    assert mock_post.call_args[0][0] == f"{BASE}/agent/projects/p1/commands/btw"
    assert mock_post.call_args[1]["json"] == {
        "question": "What DB?",
        "sessionId": "s1",
    }

    mock_get.return_value = response(200, {"projectId": "p1", "webhooks": []})
    c.agent.list_webhooks("p1")
    assert mock_get.call_args[0][0] == f"{BASE}/agent/projects/p1/webhooks"

    mock_post.return_value = response(
        201, {"webhook": {"id": "wh1", "secret": "whsec_123"}}
    )
    c.agent.webhooks.create(
        "p1",
        url="https://hooks.example.com/predev",
        events=["run.completed", "question.asked"],
    )
    assert mock_post.call_args[0][0] == f"{BASE}/agent/projects/p1/webhooks"
    assert mock_post.call_args[1]["json"] == {
        "url": "https://hooks.example.com/predev",
        "events": ["run.completed", "question.asked"],
    }

    mock_patch.return_value = response(
        200, {"webhook": {"id": "wh1", "enabled": False}}
    )
    c.agent.update_webhook("p1", "wh1", enabled=False)
    assert mock_patch.call_args[0][0] == f"{BASE}/agent/projects/p1/webhooks/wh1"
    assert mock_patch.call_args[1]["json"] == {"enabled": False}

    mock_post.return_value = response(
        200,
        {
            "webhookId": "wh1",
            "event": "webhook.test",
            "delivered": True,
            "statusCode": 200,
            "latencyMs": 30,
            "deliveryId": "d1",
        },
    )
    res = c.agent.test_webhook("p1", "wh1")
    assert res["delivered"] is True
    assert mock_post.call_args[0][0] == f"{BASE}/agent/projects/p1/webhooks/wh1/test"

    mock_delete.return_value = response(200, {"deleted": True, "webhookId": "wh1"})
    c.agent.delete_webhook("p1", "wh1")
    assert mock_delete.call_args[0][0] == f"{BASE}/agent/projects/p1/webhooks/wh1"


@patch("predev_api.agent.requests.get")
def test_stream_typed_events_and_yield_errors(mock_get):
    mock_get.return_value = response(
        200,
        lines=[
            "event: ask_question",
            'data: {"messageId":"m1","questionId":"q1","toolId":"q1","status":"waiting_for_user","questions":[],"content":"","completed":false}',
            "",
            "event: sprint.phase",
            'data: {"phase":"implement","sprintId":"sp1","title":"Auth"}',
            "",
            "event: background_job",
            'data: {"messageId":"m2","jobId":"j1","state":"running","tool":"bash","toolId":"t2","text":"pytest","completed":false}',
            "",
            "event: message.delta",
            'data: {"messageId":"m3","delta":"hi","subAgentId":"sub-1"}',
            "",
            "event: error",
            'data: {"messageId":"m4","error":"Minor","code":"AGENT_ERROR","subAgentId":"sub-1"}',
            "",
            "event: done",
            'data: {"state":"idle"}',
            "",
        ],
    )
    events = list(client().agent.stream("p1", yield_errors=True))
    assert [e["event"] for e in events] == [
        "ask_question",
        "sprint.phase",
        "background_job",
        "message.delta",
        "error",
        "done",
    ]
    assert events[3]["data"]["subAgentId"] == "sub-1"


def test_compute_reconnect_delay_exponential_backoff_and_jitter():
    with patch("predev_api.agent.random.random", return_value=0.0):
        assert _compute_reconnect_delay(0) == pytest.approx(0.125)
        assert _compute_reconnect_delay(10) == pytest.approx(
            SSE_RECONNECT_MAX_DELAY * 0.5
        )
    with patch("predev_api.agent.random.random", return_value=1.0):
        assert _compute_reconnect_delay(0) == pytest.approx(0.25)
        assert _compute_reconnect_delay(1) == pytest.approx(0.5)
        assert _compute_reconnect_delay(2) == pytest.approx(1.0)
        assert _compute_reconnect_delay(3) == pytest.approx(2.0)
        assert _compute_reconnect_delay(4) == pytest.approx(4.0)
        assert _compute_reconnect_delay(5) == pytest.approx(SSE_RECONNECT_MAX_DELAY)
        assert _compute_reconnect_delay(10) == pytest.approx(SSE_RECONNECT_MAX_DELAY)


@patch("predev_api.agent.random.random", return_value=1.0)
@patch("predev_api.agent.time.sleep")
@patch("predev_api.agent.requests.get")
def test_stream_backoff_and_no_reset_on_heartbeat_or_cursor_loop(
    mock_get, mock_sleep, _mock_rand
):
    mock_get.side_effect = [
        response(
            200,
            lines=[
                "event: cursor",
                'data: {"cursor":"c1"}',
                "",
                "event: heartbeat",
                "data: {}",
                "",
            ],
        ),
        response(200, lines=["event: heartbeat", "data: {}", ""]),
        response(200, lines=["event: ping", "data: {}", ""]),
        response(200, lines=["event: cursor", 'data: {"cursor":"c2"}', ""]),
    ]
    events = [e["event"] for e in client().agent.stream("p1", max_reconnects=3)]
    assert events == ["cursor", "heartbeat", "heartbeat", "ping", "cursor"]
    assert mock_get.call_count == 4
    sleep_delays = [call.args[0] for call in mock_sleep.call_args_list]
    assert sleep_delays == [pytest.approx(0.25), pytest.approx(0.5), pytest.approx(1.0)]


@patch("predev_api.agent.random.random", return_value=1.0)
@patch("predev_api.agent.time.sleep")
@patch("predev_api.agent.time.monotonic")
@patch("predev_api.agent.requests.get")
def test_stream_resets_reconnects_after_meaningful_event_or_stable_connection(
    mock_get, mock_monotonic, mock_sleep, _mock_rand
):
    # Monotonic pairs per connected response:
    # resp2 (meaningful event, quick disconnect): 10.0 -> 10.1
    # resp3 (heartbeat only, stable >5s): 20.0 -> 26.0
    # resp4 (done): 30.0
    mock_monotonic.side_effect = [10.0, 10.1, 20.0, 26.0, 30.0]
    mock_get.side_effect = [
        requests.ConnectionError("transient"),
        response(
            200,
            lines=[
                "event: message.delta",
                'data: {"messageId":"m1","delta":"hi"}',
                "",
            ],
        ),
        response(200, lines=["event: heartbeat", "data: {}", ""]),
        response(200, lines=["event: done", 'data: {"state":"idle"}', ""]),
    ]
    events = [e["event"] for e in client().agent.stream("p1", max_reconnects=1)]
    assert events == ["message.delta", "heartbeat", "done"]
    assert mock_get.call_count == 4
    sleep_delays = [call.args[0] for call in mock_sleep.call_args_list]
    assert sleep_delays == [
        pytest.approx(0.25),
        pytest.approx(0.25),
        pytest.approx(0.25),
    ]


@patch("predev_api.agent.time.sleep")
@patch("predev_api.agent.requests.get")
def test_agent_request_closes_response_before_retrying_429_5xx(mock_get, mock_sleep):
    r503 = response(503, {"error": "Unavailable"})
    r503.headers = {"Retry-After": "0"}
    r429 = response(429, {"error": "Rate limited"})
    r429.headers = {"Retry-After": "0"}
    r200 = response(200, {"state": "idle", "creditsUsed": 1})
    r200.headers = {}
    mock_get.side_effect = [r503, r429, r200]

    res = client().agent.status("p1")
    assert res["creditsUsed"] == 1
    r503.close.assert_called_once()
    r429.close.assert_called_once()
    r200.close.assert_not_called()
