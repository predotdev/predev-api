"""
``client.agent`` - build with the pre.dev agent from code.

Create a project from a prompt, talk to the agent, stream what it does, build
the plan task by task, check progress and stop it. Every method calls the
Agent API (``/agent/projects/...``) with the client's API key.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from typing import TYPE_CHECKING, Any, Literal
from urllib.parse import quote

import requests

from .exceptions import (
    AuthenticationError,
    PredevAPIError,
    RateLimitError,
    exception_for_code,
)

if TYPE_CHECKING:
    from .client import PredevAPI

ProjectMode = Literal["build", "plan"]
ChatMode = Literal["auto", "plan"]


def _raise_for_response(response: requests.Response) -> None:
    """Raise the typed exception for a non-2xx response."""
    if 200 <= response.status_code < 300:
        return
    body: Any = None
    message = f"HTTP {response.status_code}"
    try:
        body = response.json()
        if isinstance(body, dict):
            message = body.get("error") or body.get("message") or str(body)
    except ValueError:  # not JSON
        message = response.text or message
    if isinstance(body, dict) and body.get("code"):
        raise exception_for_code(body["code"], message, body.get("actionUrl"))
    if response.status_code == 401:
        raise AuthenticationError("Invalid API key")
    if response.status_code == 429:
        raise RateLimitError(message)
    raise PredevAPIError(
        f"API request failed with status {response.status_code}: {message}"
    )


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
        yield {"event": event or "message", "data": "\n".join(data)}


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

    # -- plumbing ---------------------------------------------------------

    def _url(self, path: str) -> str:
        return f"{self._client.base_url}{path}"

    def _project(self, project_id: str, rest: str = "") -> str:
        return f"/agent/projects/{quote(project_id, safe='')}{rest}"

    def _post(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            response = requests.post(
                self._url(path), headers=self._client.headers, json=payload, timeout=120
            )
        except requests.RequestException as e:
            raise PredevAPIError(f"Request failed: {e}") from e
        _raise_for_response(response)
        return response.json()

    def _get(self, path: str, params: dict[str, str] | None = None) -> dict[str, Any]:
        try:
            response = requests.get(
                self._url(path), headers=self._client.headers, params=params, timeout=60
            )
        except requests.RequestException as e:
            raise PredevAPIError(f"Request failed: {e}") from e
        _raise_for_response(response)
        return response.json()

    @staticmethod
    def _compact(**fields: Any) -> dict[str, Any]:
        return {k: v for k, v in fields.items() if v is not None}

    # -- methods ----------------------------------------------------------

    def create_project(
        self,
        prompt: str,
        mode: ProjectMode | None = None,
        model: str | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Create a project from a prompt. The agent starts working right away.

        Args:
            prompt: What to build, in plain words.
            mode: ``"build"`` (default) builds right away; ``"plan"`` plans first.
            model: A model key; omit for the default.
            idempotency_key: Retrying with the same key returns the same project.

        Returns:
            ``{"projectId": str, "sessionId": str | None}``
        """
        return self._post(
            "/agent/projects",
            self._compact(
                prompt=prompt, mode=mode, model=model, idempotencyKey=idempotency_key
            ),
        )

    def send(
        self,
        project_id: str,
        message: str,
        session_id: str | None = None,
        mode: ChatMode | None = None,
        model: str | None = None,
    ) -> dict[str, Any]:
        """Send the agent a message. Returns once the agent accepted it.

        Follow the reply with :meth:`stream`.

        Returns:
            ``{"sessionId": str | None, "messageId"?: str}``
        """
        return self._post(
            self._project(project_id, "/messages"),
            self._compact(
                message=message, sessionId=session_id, mode=mode, model=model
            ),
        )

    def build_next(
        self,
        project_id: str,
        task: str | None = None,
        session_id: str | None = None,
        max_credits: float | None = None,
    ) -> dict[str, Any]:
        """Build the next task in the plan (or ``task``, a custom one).

        Args:
            max_credits: Stop the run once it has spent this many credits.
        """
        return self._post(
            self._project(project_id, "/build"),
            self._compact(
                all=False, task=task, sessionId=session_id, maxCredits=max_credits
            ),
        )

    def build_all(
        self, project_id: str, max_credits: float | None = None
    ) -> dict[str, Any]:
        """Build every remaining task in the plan."""
        return self._post(
            self._project(project_id, "/build"),
            self._compact(all=True, maxCredits=max_credits),
        )

    def status(self, project_id: str, session_id: str | None = None) -> dict[str, Any]:
        """Plan progress, whether the agent is running, and credits used so far.

        Returns:
            ``{"state": "running" | "idle", "progress": {...}, "features": [...],
            "creditsUsed": float, ...}``
        """
        params = {"sessionId": session_id} if session_id else None
        return self._get(self._project(project_id, "/status"), params)

    def stop(self, project_id: str, session_id: str | None = None) -> dict[str, Any]:
        """Stop the running agent (one session, or every run on the project).

        Returns:
            ``{"stopped": bool, "message": str}``
        """
        return self._post(
            self._project(project_id, "/stop"), self._compact(sessionId=session_id)
        )

    def stream(
        self,
        project_id: str,
        session_id: str | None = None,
        cursor: str | None = None,
        until_done: bool = True,
        max_reconnects: int = 5,
    ) -> Iterator[dict[str, Any]]:
        """Stream what the agent does.

        Yields ``{"event": str, "data": dict}`` for ``message.delta``,
        ``message``, ``tool``, ``status``, ``done`` and ``cursor`` events.
        Ends after ``done`` unless ``until_done=False``; reconnects from the
        last cursor when the connection drops.

        Args:
            cursor: Resume after this cursor (from a previous ``cursor`` event).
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
                    timeout=(10, 60),
                )
            except requests.RequestException as e:
                if reconnects < max_reconnects:
                    reconnects += 1
                    continue
                raise PredevAPIError(f"Request failed: {e}") from e
            _raise_for_response(response)
            try:
                for frame in parse_sse(response.iter_lines(decode_unicode=True)):
                    try:
                        data = json.loads(frame["data"])
                    except ValueError:
                        continue
                    if frame["event"] == "error":
                        raise exception_for_code(
                            data.get("code"),
                            data.get("error")
                            or data.get("message")
                            or "Agent stream error",
                            data.get("actionUrl"),
                        )
                    if frame["event"] == "cursor" and data.get("cursor"):
                        cursor = data["cursor"]
                    reconnects = 0
                    yield {"event": frame["event"], "data": data}
                    if frame["event"] == "done" and until_done:
                        return
            except requests.RequestException as e:
                if reconnects >= max_reconnects:
                    raise PredevAPIError(f"Stream failed: {e}") from e
                reconnects += 1
                continue
            finally:
                response.close()
            # The server closed the stream cleanly: reconnect from the cursor.
            if reconnects >= max_reconnects:
                return
            reconnects += 1
