"""
Tests for the PredevAPI client
"""

from unittest.mock import Mock, patch

import pytest
from predev_api import AuthenticationError, PredevAPI, PredevAPIError, RateLimitError


class TestPredevAPIInit:
    """Test PredevAPI initialization"""

    def test_init_with_solo_auth(self):
        """Test initialization with solo authentication"""
        client = PredevAPI(api_key="test_key")
        assert client.api_key == "test_key"
        assert "Authorization" in client.headers
        assert client.headers["Authorization"] == "Bearer test_key"

    def test_init_with_custom_base_url(self):
        """Test initialization with custom base URL"""
        client = PredevAPI(api_key="test_key", base_url="https://custom.api.com/")
        assert client.base_url == "https://custom.api.com"


class TestFastSpec:
    """Test fast_spec method"""

    @patch("predev_api.client.requests.post")
    def test_fast_spec_success(self, mock_post):
        """Test successful fast_spec call"""
        mock_response = Mock()
        mock_response.status_code = 200
        mock_response.json.return_value = {
            "spec_id": "123",
            "url": "https://example.com/spec",
        }
        mock_post.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        result = client.fast_spec("Build a todo app")

        assert result["spec_id"] == "123"
        assert result["url"] == "https://example.com/spec"
        mock_post.assert_called_once()

    @patch("predev_api.client.requests.post")
    def test_fast_spec_with_markdown_format(self, mock_post):
        """Test fast_spec with current_context"""
        mock_response = Mock()
        mock_response.status_code = 200
        mock_response.json.return_value = {"context": "received"}
        mock_post.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        client.fast_spec("Build a todo app", current_context="existing app")

        # Check that the payload includes the current context
        call_args = mock_post.call_args
        assert call_args[1]["json"]["currentContext"] == "existing app"

    @patch("predev_api.client.requests.post")
    def test_fast_spec_authentication_error(self, mock_post):
        """Test fast_spec with authentication error"""
        mock_response = Mock()
        mock_response.status_code = 401
        mock_post.return_value = mock_response

        client = PredevAPI(api_key="invalid_key")
        with pytest.raises(AuthenticationError):
            client.fast_spec("Build a todo app")

    @patch("predev_api.client.requests.post")
    def test_fast_spec_rate_limit_error(self, mock_post):
        """Test fast_spec with rate limit error"""
        mock_response = Mock()
        mock_response.status_code = 429
        mock_post.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        with pytest.raises(RateLimitError):
            client.fast_spec("Build a todo app")


class TestDeepSpec:
    """Test deep_spec method"""

    @patch("predev_api.client.requests.post")
    def test_deep_spec_success(self, mock_post):
        """Test successful deep_spec call"""
        mock_response = Mock()
        mock_response.status_code = 200
        mock_response.json.return_value = {
            "spec_id": "456",
            "url": "https://example.com/deep-spec",
        }
        mock_post.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        result = client.deep_spec("Build an ERP system")

        assert result["spec_id"] == "456"
        assert result["url"] == "https://example.com/deep-spec"
        mock_post.assert_called_once()

    @patch("predev_api.client.requests.post")
    def test_deep_spec_with_url_format(self, mock_post):
        """Test deep_spec with input"""
        mock_response = Mock()
        mock_response.status_code = 200
        mock_response.json.return_value = {"url": "https://example.com"}
        mock_post.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        client.deep_spec("Build an ERP system")

        # Check that the endpoint is correct
        call_args = mock_post.call_args
        assert "/deep-spec" in call_args[0][0]


class TestGetSpecStatus:
    """Test get_spec_status method"""

    @patch("predev_api.client.requests.get")
    def test_get_spec_status_success(self, mock_get):
        """Test successful get_spec_status call"""
        mock_response = Mock()
        mock_response.status_code = 200
        mock_response.json.return_value = {"status": "completed", "spec_id": "123"}
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        result = client.get_spec_status("123")

        assert result["status"] == "completed"
        assert result["spec_id"] == "123"
        mock_get.assert_called_once()

    @patch("predev_api.client.requests.get")
    def test_get_spec_status_authentication_error(self, mock_get):
        """Test get_spec_status with authentication error"""
        mock_response = Mock()
        mock_response.status_code = 401
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="invalid_key")
        with pytest.raises(AuthenticationError):
            client.get_spec_status("123")


class TestListSpecs:
    """Test list_specs method"""

    @patch("predev_api.client.requests.get")
    def test_list_specs_success(self, mock_get):
        """Test successful list_specs call"""
        mock_response = Mock()
        mock_response.status_code = 200
        mock_response.json.return_value = {
            "specs": [
                {"_id": "1", "input": "Build a todo app", "status": "completed"},
                {"_id": "2", "input": "Build an ERP system", "status": "processing"},
            ],
            "total": 42,
            "hasMore": True,
        }
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        result = client.list_specs()

        assert result["total"] == 42
        assert result["hasMore"] is True
        assert len(result["specs"]) == 2
        mock_get.assert_called_once()

    @patch("predev_api.client.requests.get")
    def test_list_specs_with_filters(self, mock_get):
        """Test list_specs with filters"""
        mock_response = Mock()
        mock_response.status_code = 200
        mock_response.json.return_value = {
            "specs": [{"_id": "1", "input": "Build a todo app", "status": "completed"}],
            "total": 1,
            "hasMore": False,
        }
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        client.list_specs(status="completed", endpoint="fast_spec", limit=10, skip=5)

        # Check that the params were passed correctly
        call_args = mock_get.call_args
        assert call_args[1]["params"]["status"] == "completed"
        assert call_args[1]["params"]["endpoint"] == "fast_spec"
        assert call_args[1]["params"]["limit"] == 10
        assert call_args[1]["params"]["skip"] == 5

    @patch("predev_api.client.requests.get")
    def test_list_specs_authentication_error(self, mock_get):
        """Test list_specs with authentication error"""
        mock_response = Mock()
        mock_response.status_code = 401
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="invalid_key")
        with pytest.raises(AuthenticationError):
            client.list_specs()


class TestFindSpecs:
    """Test find_specs method"""

    @patch("predev_api.client.requests.get")
    def test_find_specs_success(self, mock_get):
        """Test successful find_specs call"""
        mock_response = Mock()
        mock_response.status_code = 200
        mock_response.json.return_value = {
            "specs": [
                {"_id": "1", "input": "Build a payment system", "status": "completed"}
            ],
            "total": 1,
            "hasMore": False,
        }
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        result = client.find_specs(query="payment")

        assert result["total"] == 1
        assert len(result["specs"]) == 1
        mock_get.assert_called_once()

    @patch("predev_api.client.requests.get")
    def test_find_specs_with_regex_pattern(self, mock_get):
        """Test find_specs with regex pattern"""
        mock_response = Mock()
        mock_response.status_code = 200
        mock_response.json.return_value = {
            "specs": [
                {"_id": "1", "input": "Build a todo app", "status": "completed"},
                {"_id": "2", "input": "Build an ERP system", "status": "completed"},
            ],
            "total": 2,
            "hasMore": False,
        }
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        client.find_specs(query="^Build", status="completed", limit=20)

        # Check that the params were passed correctly
        call_args = mock_get.call_args
        assert call_args[1]["params"]["query"] == "^Build"
        assert call_args[1]["params"]["status"] == "completed"
        assert call_args[1]["params"]["limit"] == 20

    @patch("predev_api.client.requests.get")
    def test_find_specs_authentication_error(self, mock_get):
        """Test find_specs with authentication error"""
        mock_response = Mock()
        mock_response.status_code = 401
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="invalid_key")
        with pytest.raises(AuthenticationError):
            client.find_specs(query="test")


class TestGetCreditsBalance:
    """Test get_credits_balance method"""

    @patch("predev_api.client.requests.get")
    def test_get_credits_balance_success(self, mock_get):
        """Test successful get_credits_balance call"""
        mock_response = Mock()
        mock_response.status_code = 200
        mock_response.json.return_value = {"success": True, "creditsRemaining": 1500}
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        result = client.get_credits_balance()

        assert result.success is True
        assert result.creditsRemaining == 1500
        mock_get.assert_called_once()

    @patch("predev_api.client.requests.get")
    def test_get_credits_balance_endpoint(self, mock_get):
        """Test that get_credits_balance calls the correct endpoint"""
        mock_response = Mock()
        mock_response.status_code = 200
        mock_response.json.return_value = {"success": True, "creditsRemaining": 1500}
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        client.get_credits_balance()

        # Check that the endpoint is correct
        call_args = mock_get.call_args
        assert "/credits-balance" in call_args[0][0]

    @patch("predev_api.client.requests.get")
    def test_get_credits_balance_authentication_error(self, mock_get):
        """Test get_credits_balance with authentication error"""
        mock_response = Mock()
        mock_response.status_code = 401
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="invalid_key")
        with pytest.raises(AuthenticationError):
            client.get_credits_balance()


class TestErrorHandling:
    """Test error handling"""

    @patch("predev_api.client.requests.post")
    def test_generic_api_error(self, mock_post):
        """Test generic API error"""
        mock_response = Mock()
        mock_response.status_code = 500
        mock_response.json.return_value = {"error": "Internal server error"}
        mock_post.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        with pytest.raises(PredevAPIError) as exc_info:
            client.fast_spec("Build a todo app")

        assert "500" in str(exc_info.value)

    @patch("predev_api.client.requests.post")
    def test_network_error(self, mock_post):
        """Test network error"""
        import requests

        mock_post.side_effect = requests.RequestException("Network error")

        client = PredevAPI(api_key="test_key")
        with pytest.raises(PredevAPIError) as exc_info:
            client.fast_spec("Build a todo app")

        assert "Request failed" in str(exc_info.value)

    @patch("predev_api.client.requests.post")
    def test_error_exposes_status_code_and_details(self, mock_post):
        """Test error exposes status, status_code, code, and details"""
        mock_response = Mock()
        mock_response.status_code = 400
        mock_response.json.return_value = {
            "error": "Bad prompt",
            "code": "BAD_USER_INPUT",
        }
        mock_post.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        with pytest.raises(PredevAPIError) as exc_info:
            client.fast_spec("")

        err = exc_info.value
        assert err.status == 400
        assert err.status_code == 400
        assert err.code == "BAD_USER_INPUT"
        assert err.details == {"error": "Bad prompt", "code": "BAD_USER_INPUT"}


class TestTransportHardening:
    """Test custom headers, timeout, and idempotent retries."""

    @patch("predev_api.client.requests.get")
    def test_custom_headers_and_timeout(self, mock_get):
        mock_response = Mock()
        mock_response.status_code = 200
        mock_response.json.return_value = {"success": True, "creditsRemaining": 50}
        mock_get.return_value = mock_response

        client = PredevAPI(
            api_key="test_key",
            timeout=15.0,
            headers={"X-Custom-Trace": "abc-123"},
        )
        client.get_credits_balance()
        _, kwargs = mock_get.call_args
        assert kwargs["timeout"] == 15.0
        assert kwargs["headers"]["X-Custom-Trace"] == "abc-123"
        assert kwargs["headers"]["Authorization"] == "Bearer test_key"

    @patch("predev_api.client.time.sleep")
    @patch("predev_api.client.requests.get")
    def test_retries_idempotent_get_on_429_and_503(self, mock_get, mock_sleep):
        r503 = Mock(status_code=503, headers={"Retry-After": "0"})
        r503.json.return_value = {"error": "Unavailable"}
        r429 = Mock(status_code=429, headers={"Retry-After": "0"})
        r429.json.return_value = {"error": "Rate limited", "code": "RATE_LIMITED"}
        r200 = Mock(status_code=200, headers={})
        r200.json.return_value = {"success": True, "creditsRemaining": 900}
        mock_get.side_effect = [r503, r429, r200]

        client = PredevAPI(api_key="test_key", retries=2)
        res = client.get_credits_balance()
        assert res.creditsRemaining == 900
        assert mock_get.call_count == 3

    @patch("predev_api.client.time.sleep")
    @patch("predev_api.client.requests.post")
    def test_does_not_retry_non_idempotent_post(self, mock_post, mock_sleep):
        r503 = Mock(status_code=503, headers={})
        r503.json.return_value = {"error": "Unavailable"}
        mock_post.return_value = r503

        client = PredevAPI(api_key="test_key", retries=2)
        with pytest.raises(PredevAPIError) as exc_info:
            client.fast_spec("Build an app")
        assert exc_info.value.status == 503
        assert mock_post.call_count == 1
        mock_sleep.assert_not_called()

    @patch("predev_api.client.time.sleep")
    @patch("predev_api.client.requests.post")
    def test_retries_post_browser_agent_when_idempotency_key_set(
        self, mock_post, mock_sleep
    ):
        r502 = Mock(status_code=502, headers={})
        r502.json.return_value = {"error": "Bad gateway"}
        r200 = Mock(status_code=200, headers={})
        r200.json.return_value = {"id": "b1", "status": "completed", "results": []}
        mock_post.side_effect = [r502, r200]

        client = PredevAPI(api_key="test_key", retries=2)
        res = client.browser_agent(
            [{"url": "https://example.com", "instruction": "Scrape"}],
            idempotency_key="idem-42",
        )
        assert res["id"] == "b1"
        assert mock_post.call_count == 2
        mock_sleep.assert_called_once()
        r502.close.assert_called_once()
        r200.close.assert_not_called()

    @patch("predev_api.client.time.sleep")
    @patch("predev_api.client.requests.get")
    def test_closes_retried_responses_and_ignores_non_finite_retry_after(
        self, mock_get, mock_sleep
    ):
        from predev_api._http import parse_retry_after_seconds

        r503_nan = Mock(status_code=503, headers={"Retry-After": "nan"})
        r503_nan.json.return_value = {"error": "Unavailable"}
        r429_inf = Mock(status_code=429, headers={"Retry-After": "inf"})
        r429_inf.json.return_value = {"error": "Rate limited"}
        r502_neginf = Mock(status_code=502, headers={"Retry-After": "-Infinity"})
        r200 = Mock(status_code=200, headers={})
        r200.json.return_value = {"success": True, "creditsRemaining": 77}

        assert parse_retry_after_seconds(r503_nan) is None
        assert parse_retry_after_seconds(r429_inf) is None
        assert parse_retry_after_seconds(r502_neginf) is None

        mock_get.side_effect = [r503_nan, r429_inf, r200]
        client = PredevAPI(api_key="test_key", retries=2)
        res = client.get_credits_balance()

        assert res.creditsRemaining == 77
        assert mock_get.call_count == 3
        r503_nan.close.assert_called_once()
        r429_inf.close.assert_called_once()
        r200.close.assert_not_called()
        # Fell back to exponential backoff (0.25s, 0.5s) instead of nan/inf
        assert [c.args[0] for c in mock_sleep.call_args_list] == [
            pytest.approx(0.25),
            pytest.approx(0.5),
        ]


class TestMultipartFileUploadFix:
    """Test Python multipart file upload MIME inference and doc_urls JSON serialization."""

    @patch("predev_api.client.requests.post")
    def test_fast_spec_file_path_infers_mime_and_serializes_doc_urls(
        self, mock_post, tmp_path
    ):
        import json

        pdf_file = tmp_path / "requirements.pdf"
        pdf_file.write_bytes(b"%PDF-1.4 sample")

        mock_response = Mock(status_code=200)
        mock_response.json.return_value = {"status": "completed", "success": True}
        mock_post.return_value = mock_response

        client = PredevAPI(api_key="test_key", headers={"X-Custom": "yes"})
        client.fast_spec(
            "Build from PDF",
            current_context="Existing app",
            doc_urls=["https://docs.example.com/a", "https://docs.example.com/b"],
            file=str(pdf_file),
        )

        _, kwargs = mock_post.call_args
        assert "Content-Type" not in kwargs["headers"]
        assert kwargs["headers"]["X-Custom"] == "yes"
        assert kwargs["data"]["input"] == "Build from PDF"
        assert kwargs["data"]["currentContext"] == "Existing app"
        assert kwargs["data"]["docURLs"] == json.dumps(
            ["https://docs.example.com/a", "https://docs.example.com/b"]
        )
        file_tuple = kwargs["files"]["file"]
        assert len(file_tuple) == 3
        filename, handle, content_type = file_tuple
        assert filename == "requirements.pdf"
        assert content_type == "application/pdf"
        assert handle.closed  # handle opened by SDK is closed in finally

    @patch("predev_api.client.requests.post")
    def test_deep_spec_async_bytesio_and_docx_mime(self, mock_post):
        import io
        import json

        buf = io.BytesIO(b"hello world")
        buf.name = "/some/dir/spec.docx"

        mock_response = Mock(status_code=200)
        mock_response.json.return_value = {"specId": "s1", "status": "pending"}
        mock_post.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        client.deep_spec_async(
            "Build from docx",
            doc_urls=["https://example.com"],
            file=buf,
        )

        _, kwargs = mock_post.call_args
        assert kwargs["data"]["async"] == "true"
        assert kwargs["data"]["docURLs"] == json.dumps(["https://example.com"])
        filename, handle, content_type = kwargs["files"]["file"]
        assert filename == "spec.docx"
        assert handle is buf
        assert not buf.closed  # caller-owned handle stays open
        assert (
            content_type
            == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        )

    @patch("predev_api.client.requests.post")
    def test_unnamed_bytesio_falls_back_to_txt_mime(self, mock_post):
        import io

        buf = io.BytesIO(b"plain notes")
        mock_response = Mock(status_code=200)
        mock_response.json.return_value = {"status": "completed", "success": True}
        mock_post.return_value = mock_response

        client = PredevAPI(api_key="test_key")
        client.fast_spec("From notes", file=buf)
        filename, _, content_type = mock_post.call_args[1]["files"]["file"]
        assert filename == "upload.txt"
        assert content_type == "text/plain"


class TestGetPlanAndBrowserAgentParity:
    """Test get_plan, browser_agent options, capacity, and stream_browser_agent."""

    @patch("predev_api.client.requests.get")
    def test_get_plan_json_and_markdown(self, mock_get):
        r_json = Mock(status_code=200)
        r_json.json.return_value = {
            "projectId": "proj-1",
            "specId": "spec-1",
            "plan": {"features": []},
            "markdown": "# Plan",
        }
        r_md = Mock(status_code=200, text="# Plan Markdown\n")
        mock_get.side_effect = [r_json, r_md]

        client = PredevAPI(api_key="test_key", base_url="https://api.test")
        res = client.get_plan("proj-1")
        assert res["projectId"] == "proj-1"
        assert mock_get.call_args_list[0][0][0] == "https://api.test/get-plan"
        assert mock_get.call_args_list[0][1]["params"] == {"projectId": "proj-1"}

        md = client.get_plan(spec_id="spec-1", format="markdown")
        assert md == "# Plan Markdown\n"
        assert mock_get.call_args_list[1][1]["params"] == {
            "specId": "spec-1",
            "format": "markdown",
        }

    @patch("predev_api.client.requests.post")
    def test_browser_agent_options_mode_steps_duration_idempotency(self, mock_post):
        mock_response = Mock(status_code=200)
        mock_response.json.return_value = {"id": "b1", "status": "processing"}
        mock_post.return_value = mock_response

        client = PredevAPI(api_key="test_key", base_url="https://api.test")
        client.browser_agent(
            [
                {"url": "https://a.com", "instruction": "Scrape"},
                {
                    "url": "https://b.com",
                    "instruction": "Navigate",
                    "mode": "agent",
                    "maxSteps": 30,
                },
            ],
            concurrency=5,
            run_async=True,
            mode="extract",
            max_steps=12,
            max_duration_seconds=90,
            idempotency_key="idem-key-1",
        )

        args, kwargs = mock_post.call_args
        assert args[0] == "https://api.test/browser-agent"
        assert kwargs["headers"]["Idempotency-Key"] == "idem-key-1"
        assert kwargs["json"] == {
            "tasks": [
                {
                    "url": "https://a.com",
                    "instruction": "Scrape",
                    "mode": "extract",
                    "maxSteps": 12,
                    "maxDurationSeconds": 90,
                },
                {
                    "url": "https://b.com",
                    "instruction": "Navigate",
                    "mode": "agent",
                    "maxSteps": 30,
                    "maxDurationSeconds": 90,
                },
            ],
            "concurrency": 5,
            "async": True,
            "idempotencyKey": "idem-key-1",
        }

    @patch("predev_api.client.requests.get")
    def test_get_browser_agent_capacity(self, mock_get):
        cap = {"totalActive": 5, "maxSandboxes": 50, "utilization": 0.1}
        mock_response = Mock(status_code=200)
        mock_response.json.return_value = cap
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="test_key", base_url="https://api.test")
        assert client.get_browser_agent_capacity() == cap
        assert mock_get.call_args[0][0] == "https://api.test/browser-agent-capacity"

    @patch("predev_api.client.requests.get")
    def test_stream_browser_agent(self, mock_get):
        mock_response = Mock(status_code=200)
        mock_response.iter_lines.return_value = iter(
            [
                ":ok",
                "",
                "event: snapshot",
                'data: {"id":"b1","status":"processing"}',
                "",
                "event: task_event",
                'data: {"taskIndex":0,"type":"navigation","timestamp":1,"data":{}}',
                "",
                "event: done",
                'data: {"status":"completed"}',
                "",
            ]
        )
        mock_get.return_value = mock_response

        client = PredevAPI(api_key="test_key", base_url="https://api.test")
        events = list(client.stream_browser_agent("b1"))
        assert [e["event"] for e in events] == ["snapshot", "task_event", "done"]
        assert mock_get.call_args[0][0] == "https://api.test/browser-agent/b1/stream"
        assert mock_get.call_args[1]["stream"] is True
