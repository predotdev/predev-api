"""
``client.agent`` - build with the pre.dev agent from code.

Create a project from a prompt, talk to the agent, stream what it does,
manage sessions, sprints, todos, questions, schedules, slash commands,
webhooks, build the plan task by task, check progress and stop it. Every
method calls the Agent API (``/agent/projects/...``) with the client's API key.
"""

from __future__ import annotations

import json
import random
import time
from collections.abc import Iterator
from typing import TYPE_CHECKING, Any, Literal, TypedDict
from urllib.parse import quote

import requests

from ._http import (
    DEFAULT_RETRIES,
    DEFAULT_RETRY_BASE_DELAY,
    DEFAULT_TIMEOUT,
    RETRYABLE_STATUS_CODES,
    compute_backoff_seconds,
    is_request_idempotent,
    raise_for_response,
)
from .exceptions import PredevAPIError, exception_for_code

if TYPE_CHECKING:
    from .client import PredevAPI

ProjectMode = Literal["build", "plan"]
ChatMode = Literal["auto", "plan"]
AgentEffort = Literal["auto", "low", "medium", "high"]
AgentSprintStatus = Literal[
    "queued", "running", "paused", "done", "failed", "cancelled"
]
AgentCommandName = Literal["compact", "context", "btw", "review", "security-review"]
AgentCustomModelProtocol = Literal["openai-compatible", "openai-responses", "anthropic"]

SSE_RECONNECT_BASE_DELAY: float = 0.25
SSE_RECONNECT_MAX_DELAY: float = 5.0
SSE_STABLE_CONNECTION_SECONDS: float = 5.0
_NON_MEANINGFUL_SSE_EVENTS: frozenset[str] = frozenset(
    {"heartbeat", "ping", "keepalive", "cursor"}
)


def _compute_reconnect_delay(
    attempt: int,
    base_delay: float = SSE_RECONNECT_BASE_DELAY,
    max_delay: float = SSE_RECONNECT_MAX_DELAY,
) -> float:
    """Compute capped exponential backoff with equal jitter for SSE reconnects."""
    exp_delay = min(base_delay * (2**attempt), max_delay)
    return exp_delay * (0.5 + 0.5 * random.random())


class AgentMessageDeltaData(TypedDict, total=False):
    messageId: str
    delta: str
    subAgentId: str


class AgentMessageData(TypedDict, total=False):
    messageId: str
    role: str
    content: str
    completed: bool
    replayed: bool
    subAgentId: str


class AgentToolData(TypedDict):
    messageId: str
    tool: str
    toolId: str | None
    text: str
    completed: bool


class AgentAskQuestionData(TypedDict):
    messageId: str
    questionId: str
    toolId: str | None
    status: str
    questions: list[Any]
    content: str
    completed: bool


class AgentErrorData(TypedDict, total=False):
    messageId: str
    error: str
    code: str
    actionUrl: str
    subAgentId: str


class AgentSprintPhaseData(TypedDict, total=False):
    phase: str
    messageId: str
    sprintId: str | None
    title: str | None
    content: str
    state: Literal["running", "idle"]
    runTitle: str | None


class AgentBackgroundJobData(TypedDict):
    messageId: str
    jobId: str | None
    state: str
    tool: str | None
    toolId: str | None
    text: str
    completed: bool


class AgentStatusData(TypedDict):
    state: Literal["running", "idle"]
    agentStatus: str | None
    runTitle: str | None


class AgentDoneData(TypedDict):
    state: Literal["idle"]


class AgentCursorData(TypedDict):
    cursor: str


class AgentCustomModel(TypedDict, total=False):
    id: str
    name: str
    slug: str
    key: str
    baseUrl: str
    modelId: str
    protocol: str
    hasApiKey: bool
    apiKeyPreview: str | None
    headers: dict[str, str]
    contextWindow: int | None
    maxOutputTokens: int | None
    supportsTools: bool
    supportsVision: bool
    reasoningEfforts: list[str]
    projectId: str | None
    enabled: bool
    lastTestedAt: str | None
    lastTestOk: bool | None
    createdAt: str | None
    updatedAt: str | None


class AgentTestModelResult(TypedDict, total=False):
    ok: bool
    latencyMs: float
    discoveredModels: list[str]
    errorCategory: str
    error: str
    statusCode: int | None


class AgentEvent(TypedDict):
    event: Literal[
        "message.delta",
        "message",
        "tool",
        "ask_question",
        "error",
        "sprint.phase",
        "background_job",
        "status",
        "done",
        "cursor",
    ]
    data: (
        AgentMessageDeltaData
        | AgentMessageData
        | AgentToolData
        | AgentAskQuestionData
        | AgentErrorData
        | AgentSprintPhaseData
        | AgentBackgroundJobData
        | AgentStatusData
        | AgentDoneData
        | AgentCursorData
        | dict[str, Any]
    )


def _raise_for_response(response: requests.Response) -> None:
    """Raise the typed exception for a non-2xx response."""
    raise_for_response(response)


def parse_sse(lines: Iterator[str]) -> Iterator[dict[str, Any]]:
    """Parse SSE lines into ``{"event", "data", "id"?}`` frames.

    Comments (heartbeats) and ``retry:`` lines are skipped.
    """
    event = ""
    data: list[str] = []
    frame_id: str | None = None
    for raw in lines:
        line = raw.rstrip("\r") if raw is not None else ""
        if line == "":
            if data:
                frame: dict[str, Any] = {
                    "event": event or "message",
                    "data": "\n".join(data),
                }
                if frame_id:
                    frame["id"] = frame_id
                yield frame
            event, data, frame_id = "", [], None
        elif line.startswith(":"):
            continue
        elif line.startswith("event:"):
            event = line[6:].strip()
        elif line.startswith("data:"):
            value = line[5:]
            data.append(value.removeprefix(" "))
        elif line.startswith("id:"):
            frame_id = line[3:].strip()
    if data:
        frame = {"event": event or "message", "data": "\n".join(data)}
        if frame_id:
            frame["id"] = frame_id
        yield frame


def _normalize_question_answers(
    answer: str | dict[str, Any] | list[dict[str, Any]],
) -> list[dict[str, Any]]:
    if isinstance(answer, str):
        return [{"questionIndex": 0, "selectedOptions": [], "customText": answer}]
    if isinstance(answer, list):
        normalized: list[dict[str, Any]] = []
        for entry in answer:
            item: dict[str, Any] = {
                "questionIndex": entry.get(
                    "questionIndex", entry.get("question_index", 0)
                ),
                "selectedOptions": entry.get(
                    "selectedOptions", entry.get("selected_options", [])
                ),
            }
            custom = entry.get("customText", entry.get("custom_text"))
            if custom is not None:
                item["customText"] = custom
            normalized.append(item)
        return normalized
    if isinstance(answer, dict) and isinstance(answer.get("answers"), list):
        return _normalize_question_answers(answer["answers"])
    if isinstance(answer, dict):
        return _normalize_question_answers([answer])
    raise PredevAPIError("Invalid question answer payload")


class _AgentSessionsNamespace:
    """Sub-namespace ``client.agent.sessions`` delegating to :class:`AgentClient`."""

    def __init__(self, agent: AgentClient):
        self._agent = agent

    def list(self, project_id: str, include_archived: bool = False) -> dict[str, Any]:
        return self._agent.list_sessions(project_id, include_archived=include_archived)

    def create(
        self,
        project_id: str,
        name: str,
        fork_from_session_id: str | None = None,
    ) -> dict[str, Any]:
        return self._agent.create_session(
            project_id, name=name, fork_from_session_id=fork_from_session_id
        )

    def merge(
        self,
        project_id: str,
        session_id: str,
        target_session_id: str | None = None,
        title: str | None = None,
        body: str | None = None,
        auto_merge: bool | None = None,
    ) -> dict[str, Any]:
        return self._agent.merge_session(
            project_id,
            session_id,
            target_session_id=target_session_id,
            title=title,
            body=body,
            auto_merge=auto_merge,
        )

    def archive(
        self,
        project_id: str,
        session_id: str,
        delete_branch: bool = False,
    ) -> dict[str, Any]:
        return self._agent.archive_session(
            project_id, session_id, delete_branch=delete_branch
        )


class _AgentSchedulesNamespace:
    """Sub-namespace ``client.agent.schedules`` delegating to :class:`AgentClient`."""

    def __init__(self, agent: AgentClient):
        self._agent = agent

    def list(self, project_id: str) -> dict[str, Any]:
        return self._agent.list_schedules(project_id)

    def create(
        self,
        project_id: str,
        *,
        text: str | None = None,
        when: str | None = None,
        prompt: str | None = None,
        timezone: str | None = None,
        session_id: str | None = None,
    ) -> dict[str, Any]:
        return self._agent.create_schedule(
            project_id,
            text=text,
            when=when,
            prompt=prompt,
            timezone=timezone,
            session_id=session_id,
        )

    def update(
        self,
        project_id: str,
        schedule_id: str,
        *,
        paused: bool | None = None,
        action: Literal["pause", "resume"] | None = None,
    ) -> dict[str, Any]:
        return self._agent.update_schedule(
            project_id, schedule_id, paused=paused, action=action
        )

    def delete(self, project_id: str, schedule_id: str) -> dict[str, Any]:
        return self._agent.delete_schedule(project_id, schedule_id)


class _AgentWebhooksNamespace:
    """Sub-namespace ``client.agent.webhooks`` delegating to :class:`AgentClient`."""

    def __init__(self, agent: AgentClient):
        self._agent = agent

    def list(self, project_id: str) -> dict[str, Any]:
        return self._agent.list_webhooks(project_id)

    def create(
        self,
        project_id: str,
        url: str,
        events: list[str],
        *,
        enabled: bool | None = None,
        description: str | None = None,
    ) -> dict[str, Any]:
        return self._agent.create_webhook(
            project_id,
            url=url,
            events=events,
            enabled=enabled,
            description=description,
        )

    def update(
        self,
        project_id: str,
        webhook_id: str,
        *,
        url: str | None = None,
        events: list[str] | None = None,
        enabled: bool | None = None,
        description: str | None = None,
    ) -> dict[str, Any]:
        return self._agent.update_webhook(
            project_id,
            webhook_id,
            url=url,
            events=events,
            enabled=enabled,
            description=description,
        )

    def delete(self, project_id: str, webhook_id: str) -> dict[str, Any]:
        return self._agent.delete_webhook(project_id, webhook_id)

    def test(self, project_id: str, webhook_id: str) -> dict[str, Any]:
        return self._agent.test_webhook(project_id, webhook_id)


class _AgentModelsNamespace:
    """Sub-namespace ``client.agent.models`` delegating to :class:`AgentClient`."""

    def __init__(self, agent: AgentClient):
        self._agent = agent

    def list(self, project_id: str | None = None) -> dict[str, Any]:
        return self._agent.list_models(project_id=project_id)

    def create(
        self,
        name: str,
        base_url: str,
        model_id: str,
        *,
        slug: str | None = None,
        protocol: AgentCustomModelProtocol | str | None = None,
        api_key: str | None = None,
        headers: dict[str, str] | None = None,
        context_window: int | None = None,
        max_output_tokens: int | None = None,
        supports_tools: bool | None = None,
        supports_vision: bool | None = None,
        reasoning_efforts: list[str] | None = None,
        project_id: str | None = None,
    ) -> dict[str, Any]:
        return self._agent.create_model(
            name=name,
            base_url=base_url,
            model_id=model_id,
            slug=slug,
            protocol=protocol,
            api_key=api_key,
            headers=headers,
            context_window=context_window,
            max_output_tokens=max_output_tokens,
            supports_tools=supports_tools,
            supports_vision=supports_vision,
            reasoning_efforts=reasoning_efforts,
            project_id=project_id,
        )

    def update(
        self,
        endpoint_id: str,
        *,
        name: str | None = None,
        slug: str | None = None,
        base_url: str | None = None,
        model_id: str | None = None,
        protocol: AgentCustomModelProtocol | str | None = None,
        api_key: str | None = None,
        headers: dict[str, str] | None = None,
        context_window: int | None = None,
        max_output_tokens: int | None = None,
        supports_tools: bool | None = None,
        supports_vision: bool | None = None,
        reasoning_efforts: list[str] | None = None,
        project_id: str | None = None,
        enabled: bool | None = None,
    ) -> dict[str, Any]:
        return self._agent.update_model(
            endpoint_id,
            name=name,
            slug=slug,
            base_url=base_url,
            model_id=model_id,
            protocol=protocol,
            api_key=api_key,
            headers=headers,
            context_window=context_window,
            max_output_tokens=max_output_tokens,
            supports_tools=supports_tools,
            supports_vision=supports_vision,
            reasoning_efforts=reasoning_efforts,
            project_id=project_id,
            enabled=enabled,
        )

    def delete(self, endpoint_id: str) -> dict[str, Any]:
        return self._agent.delete_model(endpoint_id)

    def test(self, endpoint_id: str) -> dict[str, Any]:
        return self._agent.test_model(endpoint_id)


class AgentClient:
    """The ``client.agent`` namespace. Create it through :class:`PredevAPI`.

    Example:
        >>> client = PredevAPI(api_key="...")
        >>> project = client.agent.create_project("A habit tracker with streaks")
        >>> for event in client.agent.stream(project["projectId"]):
        ...     if event["event"] == "message.delta":
        ...         print(event["data"]["delta"], end="")
    """

    def __init__(self, client: PredevAPI):
        self._client = client
        self.sessions = _AgentSessionsNamespace(self)
        self.schedules = _AgentSchedulesNamespace(self)
        self.webhooks = _AgentWebhooksNamespace(self)
        self.models = _AgentModelsNamespace(self)

    # -- plumbing ---------------------------------------------------------

    def _url(self, path: str) -> str:
        return f"{self._client.base_url}{path}"

    def _project(self, project_id: str, rest: str = "") -> str:
        return f"/agent/projects/{quote(project_id, safe='')}{rest}"

    def _model(self, endpoint_id: str, rest: str = "") -> str:
        return f"/agent/models/{quote(endpoint_id, safe='')}{rest}"

    def _timeout(self) -> float:
        return getattr(self._client, "timeout", DEFAULT_TIMEOUT)

    def _retries(self) -> int:
        return getattr(self._client, "retries", DEFAULT_RETRIES)

    def _request(
        self,
        method: str,
        path: str,
        *,
        payload: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
        idempotent: bool | None = None,
    ) -> dict[str, Any]:
        url = self._url(path)
        headers = self._client.headers
        allow_retry = is_request_idempotent(method, headers, idempotent)
        max_retries = max(0, self._retries()) if allow_retry else 0
        request_fn = getattr(requests, method.lower())
        kwargs: dict[str, Any] = {"headers": headers, "timeout": self._timeout()}
        if payload is not None:
            kwargs["json"] = payload
        if params is not None:
            kwargs["params"] = params

        attempt = 0
        while True:
            try:
                response = request_fn(url, **kwargs)
            except requests.RequestException as e:
                raise PredevAPIError(f"Request failed: {e}") from e

            if attempt < max_retries and response.status_code in RETRYABLE_STATUS_CODES:
                delay = compute_backoff_seconds(
                    attempt, response, DEFAULT_RETRY_BASE_DELAY
                )
                response.close()
                if delay > 0:
                    time.sleep(delay)
                attempt += 1
                continue

            _raise_for_response(response)
            return response.json()

    def _post(
        self,
        path: str,
        payload: dict[str, Any],
        *,
        idempotent: bool | None = None,
    ) -> dict[str, Any]:
        return self._request("POST", path, payload=payload, idempotent=idempotent)

    def _get(self, path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        return self._request("GET", path, params=params, idempotent=True)

    def _patch(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        return self._request("PATCH", path, payload=payload, idempotent=False)

    def _delete(
        self, path: str, params: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        return self._request("DELETE", path, params=params, idempotent=True)

    @staticmethod
    def _compact(**fields: Any) -> dict[str, Any]:
        return {k: v for k, v in fields.items() if v is not None}

    # -- core methods -----------------------------------------------------

    def create_project(
        self,
        prompt: str,
        mode: ProjectMode | None = None,
        model: str | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Create a project from a prompt. The agent starts working right away."""
        return self._post(
            "/agent/projects",
            self._compact(
                prompt=prompt, mode=mode, model=model, idempotencyKey=idempotency_key
            ),
            idempotent=bool(idempotency_key),
        )

    def send(
        self,
        project_id: str,
        message: str,
        session_id: str | None = None,
        mode: ChatMode | None = None,
        model: str | None = None,
    ) -> dict[str, Any]:
        """Send the agent a message. Returns once the agent accepted it."""
        return self._post(
            self._project(project_id, "/messages"),
            self._compact(
                message=message, sessionId=session_id, mode=mode, model=model
            ),
        )

    def build(
        self,
        project_id: str,
        *,
        all: bool = False,
        task: str | None = None,
        session_id: str | None = None,
        max_credits: float | None = None,
        effort: AgentEffort | None = None,
        model: str | None = None,
    ) -> dict[str, Any]:
        """Trigger a build run (next task or all remaining tasks) with optional effort and model."""
        return self._post(
            self._project(project_id, "/build"),
            self._compact(
                all=all,
                task=task,
                sessionId=session_id,
                maxCredits=max_credits,
                effort=effort,
                model=model,
            ),
        )

    def build_next(
        self,
        project_id: str,
        task: str | None = None,
        session_id: str | None = None,
        max_credits: float | None = None,
        effort: AgentEffort | None = None,
        model: str | None = None,
    ) -> dict[str, Any]:
        """Build the next task in the plan (or ``task``, a custom one)."""
        return self._post(
            self._project(project_id, "/build"),
            self._compact(
                all=False,
                task=task,
                sessionId=session_id,
                maxCredits=max_credits,
                effort=effort,
                model=model,
            ),
        )

    def build_all(
        self,
        project_id: str,
        max_credits: float | None = None,
        effort: AgentEffort | None = None,
        model: str | None = None,
    ) -> dict[str, Any]:
        """Build every remaining task in the plan."""
        return self._post(
            self._project(project_id, "/build"),
            self._compact(
                all=True,
                maxCredits=max_credits,
                effort=effort,
                model=model,
            ),
        )

    def status(self, project_id: str, session_id: str | None = None) -> dict[str, Any]:
        """Plan progress, whether the agent is running, and credits used so far."""
        params = {"sessionId": session_id} if session_id else None
        return self._get(self._project(project_id, "/status"), params)

    def stop(self, project_id: str, session_id: str | None = None) -> dict[str, Any]:
        """Stop the running agent (one session, or every run on the project)."""
        return self._post(
            self._project(project_id, "/stop"), self._compact(sessionId=session_id)
        )

    # -- sessions ---------------------------------------------------------

    def list_sessions(
        self, project_id: str, include_archived: bool = False
    ) -> dict[str, Any]:
        """List active (or all, with ``include_archived=True``) sessions on a project."""
        params = {"includeArchived": "true"} if include_archived else None
        return self._get(self._project(project_id, "/sessions"), params)

    def create_session(
        self,
        project_id: str,
        name: str,
        fork_from_session_id: str | None = None,
    ) -> dict[str, Any]:
        """Create a new session (or fork from ``fork_from_session_id``)."""
        return self._post(
            self._project(project_id, "/sessions"),
            self._compact(name=name, forkFromSessionId=fork_from_session_id),
        )

    def merge_session(
        self,
        project_id: str,
        session_id: str,
        target_session_id: str | None = None,
        title: str | None = None,
        body: str | None = None,
        auto_merge: bool | None = None,
    ) -> dict[str, Any]:
        """Merge a forked session back into another session (default: Main)."""
        return self._post(
            self._project(project_id, f"/sessions/{quote(session_id, safe='')}/merge"),
            self._compact(
                targetSessionId=target_session_id,
                title=title,
                body=body,
                autoMerge=auto_merge,
            ),
        )

    def archive_session(
        self,
        project_id: str,
        session_id: str,
        delete_branch: bool = False,
    ) -> dict[str, Any]:
        """Archive a session (optionally deleting its git branch)."""
        params = {"deleteBranch": "true"} if delete_branch else None
        return self._delete(
            self._project(project_id, f"/sessions/{quote(session_id, safe='')}"),
            params,
        )

    # -- sprints, todos & questions ---------------------------------------

    def list_sprints(
        self,
        project_id: str,
        session_id: str | None = None,
        status: str | list[str] | None = None,
        limit: int | None = None,
    ) -> dict[str, Any]:
        """List project sprints with optional session, status, and limit filters."""
        status_str = ",".join(status) if isinstance(status, (list, tuple)) else status
        params = self._compact(
            sessionId=session_id,
            status=status_str,
            limit=limit,
        )
        return self._get(self._project(project_id, "/sprints"), params or None)

    def get_todos(
        self,
        project_id: str,
        session_id: str | None = None,
        node_id: str | None = None,
    ) -> dict[str, Any]:
        """Read the latest workflow todos for a project/session."""
        params = self._compact(sessionId=session_id, nodeId=node_id)
        return self._get(self._project(project_id, "/todos"), params or None)

    def answer_question(
        self,
        project_id: str,
        question_id: str,
        answer: str | dict[str, Any] | list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Answer an ``ask_question`` prompt emitted by the agent."""
        answers = _normalize_question_answers(answer)
        return self._post(
            self._project(
                project_id, f"/questions/{quote(question_id, safe='')}/answer"
            ),
            {"answers": answers},
        )

    # -- schedules --------------------------------------------------------

    def list_schedules(self, project_id: str) -> dict[str, Any]:
        """List scheduled runs configured on a project."""
        return self._get(self._project(project_id, "/schedules"))

    def create_schedule(
        self,
        project_id: str,
        *,
        text: str | None = None,
        when: str | None = None,
        prompt: str | None = None,
        timezone: str | None = None,
        session_id: str | None = None,
    ) -> dict[str, Any]:
        """Create a scheduled run on a project."""
        return self._post(
            self._project(project_id, "/schedules"),
            self._compact(
                text=text,
                when=when,
                prompt=prompt,
                timezone=timezone,
                sessionId=session_id,
            ),
        )

    def update_schedule(
        self,
        project_id: str,
        schedule_id: str,
        *,
        paused: bool | None = None,
        action: Literal["pause", "resume"] | None = None,
    ) -> dict[str, Any]:
        """Pause or resume a scheduled run."""
        return self._patch(
            self._project(project_id, f"/schedules/{quote(schedule_id, safe='')}"),
            self._compact(paused=paused, action=action),
        )

    def delete_schedule(self, project_id: str, schedule_id: str) -> dict[str, Any]:
        """Remove a scheduled run."""
        return self._delete(
            self._project(project_id, f"/schedules/{quote(schedule_id, safe='')}")
        )

    # -- commands ---------------------------------------------------------

    def run_command(
        self,
        project_id: str,
        name: str,
        args: dict[str, Any] | None = None,
        *,
        session_id: str | None = None,
        token: str | None = None,
        focus: str | None = None,
        question: str | None = None,
        thread: list[Any] | None = None,
    ) -> dict[str, Any]:
        """Run a safe server-side slash command (compact, context, btw, review, security-review)."""
        payload: dict[str, Any] = dict(args) if args else {}
        payload.update(
            self._compact(
                sessionId=session_id,
                token=token,
                focus=focus,
                question=question,
                thread=thread,
            )
        )
        return self._post(
            self._project(project_id, f"/commands/{quote(name, safe='')}"),
            payload,
        )

    # -- webhooks ---------------------------------------------------------

    def list_webhooks(self, project_id: str) -> dict[str, Any]:
        """List outbound webhooks configured on a project."""
        return self._get(self._project(project_id, "/webhooks"))

    def create_webhook(
        self,
        project_id: str,
        url: str,
        events: list[str],
        *,
        enabled: bool | None = None,
        description: str | None = None,
    ) -> dict[str, Any]:
        """Create an outbound webhook on a project."""
        return self._post(
            self._project(project_id, "/webhooks"),
            self._compact(
                url=url,
                events=events,
                enabled=enabled,
                description=description,
            ),
        )

    def update_webhook(
        self,
        project_id: str,
        webhook_id: str,
        *,
        url: str | None = None,
        events: list[str] | None = None,
        enabled: bool | None = None,
        description: str | None = None,
    ) -> dict[str, Any]:
        """Update an outbound webhook."""
        return self._patch(
            self._project(project_id, f"/webhooks/{quote(webhook_id, safe='')}"),
            self._compact(
                url=url,
                events=events,
                enabled=enabled,
                description=description,
            ),
        )

    def delete_webhook(self, project_id: str, webhook_id: str) -> dict[str, Any]:
        """Delete an outbound webhook from a project."""
        return self._delete(
            self._project(project_id, f"/webhooks/{quote(webhook_id, safe='')}")
        )

    def test_webhook(self, project_id: str, webhook_id: str) -> dict[str, Any]:
        """Send a test event delivery to a configured webhook."""
        return self._post(
            self._project(project_id, f"/webhooks/{quote(webhook_id, safe='')}/test"),
            {},
        )

    # -- custom model endpoints -------------------------------------------

    def list_models(self, project_id: str | None = None) -> dict[str, Any]:
        """List workspace custom model endpoints (optionally filtered by ``project_id``)."""
        params = {"projectId": project_id} if project_id else None
        return self._get("/agent/models", params)

    def create_model(
        self,
        name: str,
        base_url: str,
        model_id: str,
        *,
        slug: str | None = None,
        protocol: AgentCustomModelProtocol | str | None = None,
        api_key: str | None = None,
        headers: dict[str, str] | None = None,
        context_window: int | None = None,
        max_output_tokens: int | None = None,
        supports_tools: bool | None = None,
        supports_vision: bool | None = None,
        reasoning_efforts: list[str] | None = None,
        project_id: str | None = None,
    ) -> dict[str, Any]:
        """Create a workspace custom model endpoint."""
        return self._post(
            "/agent/models",
            self._compact(
                name=name,
                slug=slug,
                baseUrl=base_url,
                modelId=model_id,
                protocol=protocol,
                apiKey=api_key,
                headers=headers,
                contextWindow=context_window,
                maxOutputTokens=max_output_tokens,
                supportsTools=supports_tools,
                supportsVision=supports_vision,
                reasoningEfforts=reasoning_efforts,
                projectId=project_id,
            ),
        )

    def update_model(
        self,
        endpoint_id: str,
        *,
        name: str | None = None,
        slug: str | None = None,
        base_url: str | None = None,
        model_id: str | None = None,
        protocol: AgentCustomModelProtocol | str | None = None,
        api_key: str | None = None,
        headers: dict[str, str] | None = None,
        context_window: int | None = None,
        max_output_tokens: int | None = None,
        supports_tools: bool | None = None,
        supports_vision: bool | None = None,
        reasoning_efforts: list[str] | None = None,
        project_id: str | None = None,
        enabled: bool | None = None,
    ) -> dict[str, Any]:
        """Update an existing workspace custom model endpoint."""
        return self._patch(
            self._model(endpoint_id),
            self._compact(
                name=name,
                slug=slug,
                baseUrl=base_url,
                modelId=model_id,
                protocol=protocol,
                apiKey=api_key,
                headers=headers,
                contextWindow=context_window,
                maxOutputTokens=max_output_tokens,
                supportsTools=supports_tools,
                supportsVision=supports_vision,
                reasoningEfforts=reasoning_efforts,
                projectId=project_id,
                enabled=enabled,
            ),
        )

    def delete_model(self, endpoint_id: str) -> dict[str, Any]:
        """Delete a workspace custom model endpoint."""
        return self._delete(self._model(endpoint_id))

    def test_model(self, endpoint_id: str) -> dict[str, Any]:
        """Test connectivity and model discovery for a workspace custom model endpoint."""
        return self._post(self._model(endpoint_id, "/test"), {})

    # -- streaming --------------------------------------------------------

    def stream(
        self,
        project_id: str,
        session_id: str | None = None,
        cursor: str | None = None,
        until_done: bool = True,
        max_reconnects: int = 5,
        yield_errors: bool = False,
    ) -> Iterator[AgentEvent]:
        """Stream what the agent does.

        Yields ``{"event": str, "data": dict}`` for ``message.delta``,
        ``message``, ``tool``, ``ask_question``, ``error`` (when ``yield_errors=True``),
        ``sprint.phase``, ``background_job``, ``status``, ``done`` and ``cursor``
        events. Ends after ``done`` unless ``until_done=False``; reconnects from
        the last cursor when the connection drops.
        """
        reconnects = 0
        while True:
            params = self._compact(sessionId=session_id, cursor=cursor)
            headers = {**self._client.headers, "Accept": "text/event-stream"}
            try:
                response = requests.get(
                    self._url(self._project(project_id, "/events")),
                    headers=headers,
                    params=params or None,
                    stream=True,
                    timeout=(10, self._timeout()),
                )
            except requests.RequestException as e:
                if reconnects >= max_reconnects:
                    raise PredevAPIError(f"Request failed: {e}") from e
                delay = _compute_reconnect_delay(reconnects)
                reconnects += 1
                if delay > 0:
                    time.sleep(delay)
                continue

            connected_at = time.monotonic()
            received_meaningful_event = False
            stream_error: requests.RequestException | None = None
            try:
                _raise_for_response(response)
                for frame in parse_sse(response.iter_lines(decode_unicode=True)):
                    try:
                        data = json.loads(frame["data"])
                    except ValueError:
                        continue
                    if frame["event"] == "error":
                        if yield_errors:
                            received_meaningful_event = True
                            yield {"event": "error", "data": data}  # type: ignore[misc]
                            continue
                        raise exception_for_code(
                            data.get("code"),
                            data.get("error")
                            or data.get("message")
                            or "Agent stream error",
                            data.get("actionUrl"),
                            details=data,
                        )
                    if frame["event"] == "cursor" and data.get("cursor"):
                        cursor = data["cursor"]
                    if frame["event"] not in _NON_MEANINGFUL_SSE_EVENTS:
                        received_meaningful_event = True
                    yield {"event": frame["event"], "data": data}  # type: ignore[misc]
                    if frame["event"] == "done" and until_done:
                        return
            except requests.RequestException as e:
                stream_error = e
            finally:
                response.close()

            if (
                received_meaningful_event
                or (time.monotonic() - connected_at) >= SSE_STABLE_CONNECTION_SECONDS
            ):
                reconnects = 0

            if stream_error is not None:
                if reconnects >= max_reconnects:
                    raise PredevAPIError(
                        f"Stream failed: {stream_error}"
                    ) from stream_error
            elif reconnects >= max_reconnects:
                return

            delay = _compute_reconnect_delay(reconnects)
            reconnects += 1
            if delay > 0:
                time.sleep(delay)
