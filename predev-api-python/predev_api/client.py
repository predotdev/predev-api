"""
Client for the Pre.dev Architect API
"""

from __future__ import annotations

import json
import mimetypes
import os
import time
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any, BinaryIO, Literal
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
from .agent import AgentClient, parse_sse
from .exceptions import PredevAPIError, exception_for_code

_MIME_BY_EXTENSION: dict[str, str] = {
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain",
    ".md": "text/plain",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
}


def _infer_mime_type(filename: str) -> str:
    """Infer MIME type from filename with safe fallback."""
    guessed, _ = mimetypes.guess_type(filename)
    if guessed:
        return guessed
    _, ext = os.path.splitext(filename)
    if ext.lower() in _MIME_BY_EXTENSION:
        return _MIME_BY_EXTENSION[ext.lower()]
    return "application/octet-stream"


def _apply_task_defaults(
    tasks: list[dict[str, Any]],
    *,
    mode: str | None = None,
    max_steps: int | None = None,
    max_duration_seconds: int | None = None,
) -> list[dict[str, Any]]:
    if mode is None and max_steps is None and max_duration_seconds is None:
        return tasks
    normalized: list[dict[str, Any]] = []
    for task in tasks:
        copy = dict(task)
        if mode is not None and "mode" not in copy:
            copy["mode"] = mode
        if max_steps is not None and "maxSteps" not in copy:
            copy["maxSteps"] = max_steps
        if max_duration_seconds is not None and "maxDurationSeconds" not in copy:
            copy["maxDurationSeconds"] = max_duration_seconds
        normalized.append(copy)
    return normalized


@dataclass
class AsyncResponse:
    """Async mode response class"""

    specId: str
    status: Literal["pending", "processing", "completed", "failed"]


@dataclass
class ZippedDocsUrl:
    """Zipped documentation URL class"""

    platform: str
    masterZipShortUrl: str


@dataclass
class SpecCoreFunctionality:
    name: str
    description: str
    priority: str | None = None


@dataclass
class SpecTechStackItem:
    name: str
    category: str


@dataclass
class SpecPersona:
    title: str
    description: str
    primaryGoals: list[str] | None = None
    painPoints: list[str] | None = None
    keyTasks: list[str] | None = None


@dataclass
class SpecRole:
    name: str
    shortHand: str


@dataclass
class CodingAgentSubTask:
    id: str | None = None
    description: str = ""
    complexity: str = ""


@dataclass
class CodingAgentStory:
    id: str | None = None
    title: str = ""
    description: str | None = None
    acceptanceCriteria: list[str] | None = None
    complexity: str | None = None
    subTasks: list[CodingAgentSubTask] | None = None


@dataclass
class CodingAgentMilestone:
    milestoneNumber: int = 0
    description: str = ""
    stories: list[CodingAgentStory] | None = None


@dataclass
class CodingAgentSpecJson:
    title: str | None = None
    executiveSummary: str = ""
    coreFunctionalities: list[SpecCoreFunctionality] | None = None
    techStack: list[SpecTechStackItem] | None = None
    techStackGrouped: dict[str, list[str]] | None = None
    milestones: list[CodingAgentMilestone] | None = None


@dataclass
class HumanSpecSubTask:
    id: str | None = None
    description: str = ""
    hours: float = 0
    complexity: str = ""
    roles: list[SpecRole] | None = None


@dataclass
class HumanSpecStory:
    id: str | None = None
    title: str = ""
    description: str | None = None
    acceptanceCriteria: list[str] | None = None
    hours: float = 0
    complexity: str | None = None
    subTasks: list[HumanSpecSubTask] | None = None


@dataclass
class HumanSpecMilestone:
    milestoneNumber: int = 0
    description: str = ""
    hours: float = 0
    stories: list[HumanSpecStory] | None = None


@dataclass
class HumanSpecJson:
    title: str | None = None
    executiveSummary: str = ""
    coreFunctionalities: list[SpecCoreFunctionality] | None = None
    personas: list[SpecPersona] | None = None
    techStack: list[SpecTechStackItem] | None = None
    techStackGrouped: dict[str, list[str]] | None = None
    milestones: list[HumanSpecMilestone] | None = None
    totalHours: float | None = None
    roles: list[SpecRole] | None = None


@dataclass
class SpecGraphNode:
    id: str = ""
    label: str = ""
    type: str | None = None
    description: str | None = None
    # userFlowGraph: BFS depth from roles (roles = 0, flows >= 1, None when
    # unreachable). architectureGraph: C4 diagram level ("C1" | "C2").
    level: int | str | None = None
    hours: float | None = None


@dataclass
class SpecGraphEdge:
    source: str = ""
    target: str = ""
    description: str | None = None
    edgeType: str | None = None


@dataclass
class SpecGraph:
    nodes: list[SpecGraphNode] | None = None
    edges: list[SpecGraphEdge] | None = None


@dataclass
class HelpfulLink:
    url: str = ""
    description: str = ""


@dataclass
class AlternativeTechStackItemApi:
    name: str = ""
    link: str = ""
    description: str = ""


@dataclass
class SpecEnrichedTechStackItem:
    name: str = ""
    useFor: str = ""
    reason: str = ""
    description: str = ""
    link: str | None = None
    helpfulLinks: list[HelpfulLink] | None = None
    alternatives: list[AlternativeTechStackItemApi] | None = None


@dataclass
class SpecResponse:
    """Status check response class"""

    _id: str | None = None
    created: str | None = None

    endpoint: Literal["fast_spec", "deep_spec"] | None = None
    input: str | None = None
    status: Literal["pending", "processing", "completed", "failed"] | None = None
    success: bool | None = None

    uploadedFileShortUrl: str | None = None
    uploadedFileName: str | None = None
    codingAgentSpecUrl: str | None = None
    humanSpecUrl: str | None = None
    totalHumanHours: int | None = None
    codingAgentSpecJson: CodingAgentSpecJson | None = None
    codingAgentSpecMarkdown: str | None = None
    humanSpecJson: HumanSpecJson | None = None
    humanSpecMarkdown: str | None = None
    executionTime: int | None = None

    architectureInfographicUrl: str | None = None

    predevUrl: str | None = None

    zippedDocsUrls: list[ZippedDocsUrl] | None = None

    errorMessage: str | None = None
    progress: int | None = None  # Overall progress percentage (0-100)
    progressMessage: str | None = (
        None  # Detailed progress message (e.g., "Generating User Stories...")
    )

    # Credit usage - available during processing (real-time accumulation) and on completion
    # Fast spec: typically ~5-10 credits, Deep spec: typically ~10-50 credits
    creditsUsed: float | None = None  # Total credits consumed by this spec generation

    # Graph data (only when completed)
    userFlowGraph: SpecGraph | None = None
    architectureGraph: SpecGraph | None = None
    enrichedTechStack: list[SpecEnrichedTechStackItem] | None = None


@dataclass
class ErrorResponse:
    """Error response class"""

    error: str
    message: str


@dataclass
class ListSpecsResponse:
    """List/Find specs response class"""

    specs: list[SpecResponse]
    total: int
    hasMore: bool


@dataclass
class CreditsBalanceResponse:
    """Credits balance response class"""

    success: bool
    creditsRemaining: int


class PredevAPI:
    """
    Client for interacting with the Pre.dev Architect API.

    Args:
        api_key: Your pre.dev API key (starts with ``pdk_``). Create one at
            https://pre.dev/projects/integrations
        base_url: Base URL for the API (default: https://api.pre.dev)
        timeout: Request timeout in seconds (default: 60.0)
        retries: Automatic exponential-backoff retries on 429/502/503/504
            for idempotent requests (default: 2)
        headers: Optional custom headers merged into every request
    """

    def __init__(
        self,
        api_key: str,
        base_url: str = "https://api.pre.dev",
        timeout: float = DEFAULT_TIMEOUT,
        retries: int = DEFAULT_RETRIES,
        headers: dict[str, str] | None = None,
    ):
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.retries = retries

        # Set up headers with Authorization Bearer token + optional custom headers
        self.headers: dict[str, str] = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        if headers:
            self.headers.update(headers)

        #: Build with the pre.dev agent: create a project, send messages,
        #: stream events, manage sessions/sprints/todos/schedules/commands/webhooks,
        #: build the plan, check status, stop.
        self.agent = AgentClient(self)

    def _request_with_retry(
        self,
        method: str,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        idempotent: bool | None = None,
        timeout: float | None = None,
        **kwargs: Any,
    ) -> requests.Response:
        req_headers = headers if headers is not None else self.headers
        allow_retry = is_request_idempotent(method, req_headers, idempotent)
        max_retries = max(0, self.retries) if allow_retry else 0
        request_fn = getattr(requests, method.lower())
        req_timeout = self.timeout if timeout is None else timeout

        attempt = 0
        while True:
            try:
                response = request_fn(
                    url, headers=req_headers, timeout=req_timeout, **kwargs
                )
            except requests.RequestException as e:
                raise PredevAPIError(f"Request failed: {e!s}") from e

            if attempt < max_retries and response.status_code in RETRYABLE_STATUS_CODES:
                delay = compute_backoff_seconds(
                    attempt, response, DEFAULT_RETRY_BASE_DELAY
                )
                response.close()
                if delay > 0:
                    time.sleep(delay)
                attempt += 1
                continue

            self._handle_response(response)
            return response

    def fast_spec(
        self,
        input_text: str,
        current_context: str | None = None,
        doc_urls: list[str] | None = None,
        file: str | BinaryIO | None = None,
    ) -> SpecResponse:
        """Generate a fast specification for your project."""
        return self._make_request(
            endpoint="/fast-spec",
            input_text=input_text,
            current_context=current_context,
            doc_urls=doc_urls,
            file=file,
        )

    def deep_spec(
        self,
        input_text: str,
        current_context: str | None = None,
        doc_urls: list[str] | None = None,
        file: str | BinaryIO | None = None,
    ) -> SpecResponse:
        """Generate a deep specification for your project."""
        return self._make_request(
            endpoint="/deep-spec",
            input_text=input_text,
            current_context=current_context,
            doc_urls=doc_urls,
            file=file,
        )

    def fast_spec_async(
        self,
        input_text: str,
        current_context: str | None = None,
        doc_urls: list[str] | None = None,
        file: str | BinaryIO | None = None,
    ) -> AsyncResponse:
        """Generate a fast specification asynchronously for your project."""
        return self._make_request_async(
            endpoint="/fast-spec",
            input_text=input_text,
            current_context=current_context,
            doc_urls=doc_urls,
            file=file,
        )

    def deep_spec_async(
        self,
        input_text: str,
        current_context: str | None = None,
        doc_urls: list[str] | None = None,
        file: str | BinaryIO | None = None,
    ) -> AsyncResponse:
        """Generate a deep specification asynchronously for your project."""
        return self._make_request_async(
            endpoint="/deep-spec",
            input_text=input_text,
            current_context=current_context,
            doc_urls=doc_urls,
            file=file,
        )

    def get_spec_status(self, spec_id: str) -> SpecResponse:
        """Get the status of an async specification generation request."""
        url = f"{self.base_url}/spec-status/{quote(spec_id, safe='')}"
        response = self._request_with_retry("GET", url)
        return response.json()

    def get_plan(
        self,
        project_id: str | None = None,
        *,
        spec_id: str | None = None,
        format: Literal["json", "markdown"] | None = None,
    ) -> dict[str, Any] | str:
        """Fetch the verified plan of a project (``GET /get-plan``).

        Pass either ``project_id`` or ``spec_id``. Set ``format="markdown"``
        to return the Markdown rendering as a plain string.
        """
        params: dict[str, str] = {}
        if project_id is not None:
            params["projectId"] = project_id
        if spec_id is not None:
            params["specId"] = spec_id
        if format is not None:
            params["format"] = format

        url = f"{self.base_url}/get-plan"
        response = self._request_with_retry("GET", url, params=params)
        if format == "markdown":
            return response.text
        return response.json()

    def list_specs(
        self,
        limit: int | None = None,
        skip: int | None = None,
        endpoint: Literal["fast_spec", "deep_spec"] | None = None,
        status: Literal["pending", "processing", "completed", "failed"] | None = None,
    ) -> ListSpecsResponse:
        """List all specs with optional filtering and pagination."""
        url = f"{self.base_url}/list-specs"
        params: dict[str, Any] = {}

        if limit is not None:
            params["limit"] = limit
        if skip is not None:
            params["skip"] = skip
        if endpoint is not None:
            params["endpoint"] = endpoint
        if status is not None:
            params["status"] = status

        response = self._request_with_retry("GET", url, params=params)
        return response.json()

    def find_specs(
        self,
        query: str,
        limit: int | None = None,
        skip: int | None = None,
        endpoint: Literal["fast_spec", "deep_spec"] | None = None,
        status: Literal["pending", "processing", "completed", "failed"] | None = None,
    ) -> ListSpecsResponse:
        """Search for specs using regex patterns."""
        url = f"{self.base_url}/find-specs"
        params: dict[str, Any] = {"query": query}

        if limit is not None:
            params["limit"] = limit
        if skip is not None:
            params["skip"] = skip
        if endpoint is not None:
            params["endpoint"] = endpoint
        if status is not None:
            params["status"] = status

        response = self._request_with_retry("GET", url, params=params)
        return response.json()

    def get_credits_balance(self) -> CreditsBalanceResponse:
        """Get the current credits balance for the API key."""
        url = f"{self.base_url}/credits-balance"
        response = self._request_with_retry("GET", url)
        data = response.json()
        return CreditsBalanceResponse(
            success=data["success"], creditsRemaining=data["creditsRemaining"]
        )

    def get_browser_agent(
        self, batch_id: str, include_events: bool = False
    ) -> dict[str, Any]:
        """Get the status + results of a browser-agent batch by ID."""
        qs = "?includeEvents=true" if include_events else ""
        url = f"{self.base_url}/browser-agent/{quote(batch_id, safe='')}{qs}"
        response = self._request_with_retry("GET", url)
        return response.json()

    def list_browser_agents(
        self,
        limit: int | None = None,
        skip: int | None = None,
        status: str | None = None,
    ) -> dict[str, Any]:
        """List browser-agent runs for the authenticated caller. Sorted by most recent."""
        params: dict[str, Any] = {}
        if limit is not None:
            params["limit"] = limit
        if skip is not None:
            params["skip"] = skip
        if status is not None:
            params["status"] = status
        url = f"{self.base_url}/list-browser-agents"
        response = self._request_with_retry("GET", url, params=params)
        return response.json()

    def browser_agent_status(self) -> dict[str, Any]:
        """Caller's live queue snapshot."""
        url = f"{self.base_url}/browser-agent-status"
        response = self._request_with_retry("GET", url)
        return response.json()

    def get_browser_agent_capacity(self) -> dict[str, Any]:
        """Global browser-agent sandbox pool & queue capacity snapshot (``GET /browser-agent-capacity``)."""
        url = f"{self.base_url}/browser-agent-capacity"
        response = self._request_with_retry("GET", url)
        return response.json()

    def stream_browser_agent(self, batch_id: str) -> Iterator[dict[str, Any]]:
        """Attach to an existing browser-agent batch via SSE (``GET /browser-agent/{id}/stream``).

        Yields dicts with ``event`` and ``data`` keys (``snapshot``,
        ``batch_meta``, ``task_event``, ``task_result``, ``done``). Raises typed
        exceptions on ``error`` frames.
        """
        url = f"{self.base_url}/browser-agent/{quote(batch_id, safe='')}/stream"
        headers = {**self.headers, "Accept": "text/event-stream"}
        try:
            response = requests.get(
                url,
                headers=headers,
                stream=True,
                timeout=(10, self.timeout),
            )
            try:
                self._handle_response(response)
                for frame in parse_sse(response.iter_lines(decode_unicode=True)):
                    try:
                        data = json.loads(frame["data"])
                    except ValueError:
                        continue
                    if frame["event"] == "error" and isinstance(data, dict):
                        raise exception_for_code(
                            data.get("code"),
                            data.get("error")
                            or data.get("message")
                            or "Browser agent error",
                            data.get("actionUrl") or data.get("action_url"),
                            details=data,
                        )
                    yield {"event": frame["event"], "data": data}
                    if frame["event"] == "done":
                        return
            finally:
                response.close()
        except requests.RequestException as e:
            raise PredevAPIError(f"Request failed: {e!s}") from e

    def browser_agent(
        self,
        tasks: list[dict[str, Any]],
        concurrency: int | None = None,
        stream: bool = False,
        run_async: bool = False,
        *,
        mode: Literal["auto", "extract", "agent"] | None = None,
        max_steps: int | None = None,
        max_duration_seconds: int | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any] | Iterator[dict[str, Any]]:
        """Run browser-agent automation tasks - scrape data, fill forms, navigate pages."""
        normalized_tasks = _apply_task_defaults(
            tasks,
            mode=mode,
            max_steps=max_steps,
            max_duration_seconds=max_duration_seconds,
        )
        if stream:
            return self._browser_agent_stream(
                normalized_tasks,
                concurrency=concurrency,
                idempotency_key=idempotency_key,
            )

        url = f"{self.base_url}/browser-agent"
        payload: dict[str, Any] = {"tasks": normalized_tasks}
        if concurrency is not None:
            payload["concurrency"] = concurrency
        if run_async:
            payload["async"] = True
        if idempotency_key:
            payload["idempotencyKey"] = idempotency_key

        headers = (
            {**self.headers, "Idempotency-Key": idempotency_key}
            if idempotency_key
            else self.headers
        )

        response = self._request_with_retry(
            "POST",
            url,
            headers=headers,
            json=payload,
            idempotent=bool(idempotency_key),
        )
        return response.json()

    def _browser_agent_stream(
        self,
        tasks: list[dict[str, Any]],
        concurrency: int | None = None,
        idempotency_key: str | None = None,
    ) -> Iterator[dict[str, Any]]:
        """SSE streaming implementation for browser_agent."""
        url = f"{self.base_url}/browser-agent"
        payload: dict[str, Any] = {"tasks": tasks, "stream": True}
        if concurrency is not None:
            payload["concurrency"] = concurrency
        if idempotency_key:
            payload["idempotencyKey"] = idempotency_key

        headers = (
            {**self.headers, "Idempotency-Key": idempotency_key}
            if idempotency_key
            else self.headers
        )

        try:
            response = requests.post(
                url,
                headers=headers,
                json=payload,
                stream=True,
                timeout=max(self.timeout, 300.0),
            )
            try:
                self._handle_response(response)
                for frame in parse_sse(response.iter_lines(decode_unicode=True)):
                    try:
                        data = json.loads(frame["data"])
                    except ValueError:
                        continue
                    if frame["event"] == "error" and isinstance(data, dict):
                        raise exception_for_code(
                            data.get("code"),
                            data.get("error")
                            or data.get("message")
                            or "Browser agent error",
                            data.get("actionUrl") or data.get("action_url"),
                            details=data,
                        )
                    yield {"event": frame["event"], "data": data}
            finally:
                response.close()
        except requests.RequestException as e:
            raise PredevAPIError(f"Request failed: {e!s}") from e

    def _make_request(
        self,
        endpoint: str,
        input_text: str,
        current_context: str | None = None,
        doc_urls: list[str] | None = None,
        file: str | BinaryIO | None = None,
    ) -> SpecResponse:
        """Make a POST request to the API."""
        url = f"{self.base_url}{endpoint}"

        if file:
            return self._make_request_with_file(
                url, input_text, current_context, doc_urls, file
            )

        payload: dict[str, Any] = {"input": input_text}

        if current_context is not None:
            payload["currentContext"] = current_context

        if doc_urls is not None:
            payload["docURLs"] = doc_urls

        response = self._request_with_retry("POST", url, json=payload)
        return response.json()

    def _make_request_async(
        self,
        endpoint: str,
        input_text: str,
        current_context: str | None = None,
        doc_urls: list[str] | None = None,
        file: str | BinaryIO | None = None,
    ) -> AsyncResponse:
        """Make an async POST request to the API."""
        url = f"{self.base_url}{endpoint}"

        if file:
            return self._make_request_with_file_async(
                url, input_text, current_context, doc_urls, file
            )

        payload: dict[str, Any] = {"input": input_text, "async": True}

        if current_context is not None:
            payload["currentContext"] = current_context

        if doc_urls is not None:
            payload["docURLs"] = doc_urls

        response = self._request_with_retry("POST", url, json=payload)
        return response.json()

    def _multipart_headers(self) -> dict[str, str]:
        return {
            key: value
            for key, value in self.headers.items()
            if key.lower() != "content-type"
        }

    def _make_request_with_file(
        self,
        url: str,
        input_text: str,
        current_context: str | None,
        doc_urls: list[str] | None,
        file: str | BinaryIO,
    ) -> SpecResponse:
        """Make a POST request with file upload."""
        headers = self._multipart_headers()
        data: dict[str, str] = {"input": input_text}

        if current_context is not None:
            data["currentContext"] = current_context

        if doc_urls is not None:
            data["docURLs"] = json.dumps(doc_urls)

        files, owned_handle = self._prepare_file(file)
        try:
            response = self._request_with_retry(
                "POST", url, headers=headers, data=data, files=files
            )
            return response.json()
        finally:
            if owned_handle is not None:
                owned_handle.close()

    def _make_request_with_file_async(
        self,
        url: str,
        input_text: str,
        current_context: str | None,
        doc_urls: list[str] | None,
        file: str | BinaryIO,
    ) -> AsyncResponse:
        """Make an async POST request with file upload."""
        headers = self._multipart_headers()
        data: dict[str, str] = {"input": input_text, "async": "true"}

        if current_context is not None:
            data["currentContext"] = current_context

        if doc_urls is not None:
            data["docURLs"] = json.dumps(doc_urls)

        files, owned_handle = self._prepare_file(file)
        try:
            response = self._request_with_retry(
                "POST", url, headers=headers, data=data, files=files
            )
            return response.json()
        finally:
            if owned_handle is not None:
                owned_handle.close()

    def _prepare_file(
        self, file: str | BinaryIO
    ) -> tuple[dict[str, tuple[str, BinaryIO, str]], BinaryIO | None]:
        """Prepare file for multipart upload with inferred MIME content-type."""
        if isinstance(file, str):
            file_handle = open(file, "rb")  # noqa: SIM115
            filename = os.path.basename(file) or "upload.txt"
            content_type = _infer_mime_type(filename)
            return {"file": (filename, file_handle, content_type)}, file_handle

        raw_name = getattr(file, "name", None)
        filename = (
            os.path.basename(raw_name)
            if isinstance(raw_name, str) and raw_name
            else "upload.txt"
        )
        content_type = _infer_mime_type(filename)
        return {"file": (filename, file, content_type)}, None

    def _handle_response(self, response: requests.Response) -> None:
        """Handle API response and raise appropriate exceptions."""
        raise_for_response(response)
