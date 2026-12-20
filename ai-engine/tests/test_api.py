import asyncio
import io
import json
import logging
import os
import unittest
from unittest.mock import AsyncMock, Mock, patch

from fastapi.testclient import TestClient

from app.graph import (
    AIEngineConfigurationError,
    GeneratedPage,
    GenerationError,
    GenerationTimeoutError,
    run_workflow,
    run_workflow_async,
)
from app.logging_config import JSONFormatter, get_logger
from app.main import app
from app.page_schema import PageGenerationOutput
from app.payload_client import (
    PayloadAuthenticationError,
    PayloadDraftMetadata,
    PayloadSlugConflictError,
    PayloadTimeoutError,
    PayloadUnavailableError,
)
from pydantic import ValidationError


def generated_page() -> GeneratedPage:
    return GeneratedPage(
        title="Example page",
        slug="example-page",
        excerpt="A short summary.",
        introduction="An introduction.",
        sections=[{"heading": "Details", "body": "Useful details."}],
        call_to_action="Contact us.",
        seo_title="Example page",
        meta_description="An example page description.",
    )


def page_generation_output() -> PageGenerationOutput:
    return PageGenerationOutput.model_validate(generated_page().model_dump())


class WorkflowAPITests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def mock_anthropic(self, result=None, side_effect=None):
        runnable = Mock()
        runnable.ainvoke = AsyncMock(return_value=result, side_effect=side_effect)
        model = Mock()
        model.with_structured_output.return_value = runnable
        return model

    def test_root_and_health_remain_available(self):
        self.assertEqual(self.client.get("/").status_code, 200)
        self.assertEqual(self.client.get("/health").json()["status"], "ok")

    def test_supported_task_types_and_default(self):
        for task_type in ("page", "article", "landing_page", None):
            with self.subTest(task_type=task_type):
                model = self.mock_anthropic(result=generated_page())
                payload = {"user_request": "Write about our services"}
                if task_type is not None:
                    payload["task_type"] = task_type

                with patch.dict(
                    os.environ,
                    {
                        "ANTHROPIC_API_KEY": "test-key",
                        "ANTHROPIC_TIMEOUT_SECONDS": "1.5",
                    },
                ), patch("app.graph.ChatAnthropic", return_value=model) as client:
                    response = self.client.post("/workflow", json=payload)

                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(
                    response.json()["task_type"],
                    task_type or "page",
                )
                self.assertEqual(
                    client.call_args.kwargs["default_request_timeout"],
                    1.5,
                )
                model.with_structured_output.return_value.ainvoke.assert_awaited_once()

    def test_page_draft_mode_uses_strict_page_output_schema(self):
        model = self.mock_anthropic(result=page_generation_output())
        with patch.dict(os.environ, {"ANTHROPIC_API_KEY": "test-key"}), patch(
            "app.graph.ChatAnthropic",
            return_value=model,
        ):
            result = asyncio.run(
                run_workflow_async(
                    "Create an About page",
                    "page",
                    page_draft_mode=True,
                )
            )

        self.assertEqual(result["status"], "completed")
        model.with_structured_output.assert_called_once_with(PageGenerationOutput)

    def test_invalid_prompts_and_task_types_are_rejected(self):
        invalid_payloads = (
            {"user_request": ""},
            {"user_request": "   "},
            {"user_request": "x" * 5001},
            {"user_request": "Valid prompt", "task_type": "content"},
        )
        for payload in invalid_payloads:
            with self.subTest(payload_keys=tuple(payload)):
                response = self.client.post("/workflow", json=payload)
                self.assertEqual(response.status_code, 422)

    def test_missing_api_key_returns_service_unavailable(self):
        with patch.dict(os.environ, {"ANTHROPIC_API_KEY": ""}):
            response = self.client.post(
                "/workflow",
                json={"user_request": "Write a page"},
            )
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"], "AI generation is not configured.")

    def test_invalid_timeout_configuration_returns_service_unavailable(self):
        with patch.dict(
            os.environ,
            {
                "ANTHROPIC_API_KEY": "test-key",
                "ANTHROPIC_TIMEOUT_SECONDS": "not-a-number",
            },
        ):
            response = self.client.post(
                "/workflow",
                json={"user_request": "Write a page"},
            )
        self.assertEqual(response.status_code, 503)

    def test_provider_timeout_returns_gateway_timeout(self):
        model = self.mock_anthropic(side_effect=TimeoutError())
        with patch.dict(
            os.environ,
            {"ANTHROPIC_API_KEY": "test-key", "ANTHROPIC_TIMEOUT_SECONDS": "1"},
        ), patch("app.graph.ChatAnthropic", return_value=model):
            response = self.client.post(
                "/workflow",
                json={"user_request": "Write a page"},
            )
        self.assertEqual(response.status_code, 504)

    def test_provider_failure_returns_sanitized_bad_gateway(self):
        model = self.mock_anthropic(
            side_effect=RuntimeError("provider response included sensitive data")
        )
        with patch.dict(os.environ, {"ANTHROPIC_API_KEY": "test-key"}), patch(
            "app.graph.ChatAnthropic",
            return_value=model,
        ):
            response = self.client.post(
                "/workflow",
                json={"user_request": "A private prompt that must not be logged"},
            )

        self.assertEqual(response.status_code, 502)
        self.assertNotIn("provider response included sensitive data", response.text)

    def test_logs_are_structured_and_exclude_prompts_and_keys(self):
        stream = io.StringIO()
        handler = logging.StreamHandler(stream)
        handler.setFormatter(JSONFormatter())
        logger = get_logger()
        logger.addHandler(handler)
        model = self.mock_anthropic(result=generated_page())
        prompt = "Private prompt that must not be logged"
        api_key = "test-key-that-must-not-be-logged"

        try:
            with patch.dict(
                os.environ,
                {"ANTHROPIC_API_KEY": api_key},
            ), patch("app.graph.ChatAnthropic", return_value=model):
                response = self.client.post(
                    "/workflow",
                    json={"user_request": prompt, "task_type": "page"},
                )
        finally:
            logger.removeHandler(handler)

        self.assertEqual(response.status_code, 200)
        log_output = stream.getvalue()
        self.assertNotIn(prompt, log_output)
        self.assertNotIn(api_key, log_output)
        entries = [json.loads(line) for line in log_output.splitlines()]
        self.assertTrue(entries)
        self.assertTrue(all("event" in entry and "level" in entry for entry in entries))

    def test_synchronous_workflow_wrapper_remains_usable(self):
        model = self.mock_anthropic(result=generated_page())
        with patch.dict(
            os.environ,
            {"ANTHROPIC_API_KEY": "test-key"},
        ), patch("app.graph.ChatAnthropic", return_value=model):
            result = run_workflow("Write a page", "page")

        self.assertEqual(result["status"], "completed")


class PageDraftEndpointTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.internal_secret = "internal-test-secret"
        self.payload_secret = "payload-test-secret"
        self.headers = {
            "Authorization": f"Bearer {self.internal_secret}",
        }

    def completed_workflow_result(self, content=None):
        return {
            "status": "completed",
            "content": content or generated_page().model_dump(),
            "generated_content": "{}",
        }

    def test_missing_and_invalid_internal_authorization_are_rejected(self):
        with patch.dict(
            os.environ,
            {"NOVA_AI_INTERNAL_SECRET": self.internal_secret},
        ), patch("app.main.run_workflow_async", new=AsyncMock()) as workflow:
            missing = self.client.post(
                "/generate-page-draft",
                json={"prompt": "Create an About page"},
            )
            invalid = self.client.post(
                "/generate-page-draft",
                json={"prompt": "Create an About page"},
                headers={"Authorization": "Bearer wrong-secret"},
            )

        self.assertEqual(missing.status_code, 401)
        self.assertEqual(invalid.status_code, 401)
        workflow.assert_not_awaited()

    def test_missing_internal_secret_fails_closed(self):
        with patch.dict(os.environ, {}, clear=True):
            response = self.client.post(
                "/generate-page-draft",
                json={"prompt": "Create an About page"},
                headers=self.headers,
            )

        self.assertEqual(response.status_code, 503)
        self.assertNotIn(self.internal_secret, response.text)

    def test_invalid_prompt_and_unknown_request_properties_are_rejected(self):
        invalid_requests = (
            {"prompt": "   "},
            {"prompt": "Create a page", "page": {"title": "Override"}},
            {"prompt": "Create a page", "_status": "published"},
        )
        with patch.dict(
            os.environ,
            {"NOVA_AI_INTERNAL_SECRET": self.internal_secret},
        ):
            for payload in invalid_requests:
                with self.subTest(payload=tuple(payload)):
                    response = self.client.post(
                        "/generate-page-draft",
                        json=payload,
                        headers=self.headers,
                    )
                    self.assertEqual(response.status_code, 422)

    def test_missing_payload_secret_fails_closed(self):
        with patch.dict(
            os.environ,
            {"NOVA_AI_INTERNAL_SECRET": self.internal_secret},
            clear=True,
        ), patch(
            "app.main.run_workflow_async",
            new=AsyncMock(return_value=self.completed_workflow_result()),
        ):
            response = self.client.post(
                "/generate-page-draft",
                json={"prompt": "Create an About page"},
                headers=self.headers,
            )

        self.assertEqual(response.status_code, 503)
        self.assertEqual(
            response.json()["detail"],
            "Payload integration is not configured.",
        )

    def test_successful_generation_returns_only_payload_draft_metadata(self):
        draft = PayloadDraftMetadata(
            id="draft-id",
            title="Example page",
            slug="example-page",
            status="draft",
        )
        workflow_mock = AsyncMock(
            return_value=self.completed_workflow_result(),
        )
        payload_mock = AsyncMock(return_value=draft)
        with patch.dict(
            os.environ,
            {
                "NOVA_AI_INTERNAL_SECRET": self.internal_secret,
                "NOVA_AI_SERVICE_SECRET": self.payload_secret,
            },
        ), patch("app.main.run_workflow_async", new=workflow_mock), patch(
            "app.main.create_payload_draft",
            new=payload_mock,
        ):
            response = self.client.post(
                "/generate-page-draft",
                json={"prompt": "Create an About page"},
                headers=self.headers,
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "success": True,
                "draft": {
                    "id": "draft-id",
                    "title": "Example page",
                    "slug": "example-page",
                    "status": "draft",
                },
            },
        )
        workflow_mock.assert_awaited_once_with(
            user_request="Create an About page",
            task_type="page",
            page_draft_mode=True,
        )
        payload_mock.assert_awaited_once_with(page_generation_output())

    def test_invalid_generated_page_is_not_sent_to_payload(self):
        workflow_mock = AsyncMock(
            return_value=self.completed_workflow_result({"title": "Invalid"}),
        )
        with patch.dict(
            os.environ,
            {"NOVA_AI_INTERNAL_SECRET": self.internal_secret},
        ), patch("app.main.run_workflow_async", new=workflow_mock), patch(
            "app.main.create_payload_draft",
            new=AsyncMock(),
        ) as payload_mock:
            response = self.client.post(
                "/generate-page-draft",
                json={"prompt": "Create an About page"},
                headers=self.headers,
            )

        self.assertEqual(response.status_code, 502)
        payload_mock.assert_not_awaited()

    def test_generation_configuration_and_provider_failures_are_sanitized(self):
        failures = (
            (AIEngineConfigurationError("private config"), 503),
            (GenerationError("private provider response"), 502),
            (GenerationTimeoutError("private timeout"), 504),
        )
        for error, expected_status in failures:
            with self.subTest(error=type(error).__name__), patch.dict(
                os.environ,
                {"NOVA_AI_INTERNAL_SECRET": self.internal_secret},
            ), patch(
                "app.main.run_workflow_async",
                new=AsyncMock(side_effect=error),
            ):
                response = self.client.post(
                    "/generate-page-draft",
                    json={"prompt": "Create an About page"},
                    headers=self.headers,
                )

            self.assertEqual(response.status_code, expected_status)
            self.assertNotIn(str(error), response.text)

    def test_payload_auth_conflict_unavailable_and_timeout_are_sanitized(self):
        failures = (
            (PayloadAuthenticationError("secret mismatch"), 502),
            (PayloadSlugConflictError("duplicate"), 409),
            (PayloadUnavailableError("connection detail"), 503),
            (PayloadTimeoutError("private timeout"), 504),
        )
        for error, expected_status in failures:
            with self.subTest(error=type(error).__name__), patch.dict(
                os.environ,
                {
                    "NOVA_AI_INTERNAL_SECRET": self.internal_secret,
                    "NOVA_AI_SERVICE_SECRET": self.payload_secret,
                },
            ), patch(
                "app.main.run_workflow_async",
                new=AsyncMock(return_value=self.completed_workflow_result()),
            ), patch(
                "app.main.create_payload_draft",
                new=AsyncMock(side_effect=error),
            ):
                response = self.client.post(
                    "/generate-page-draft",
                    json={"prompt": "Create an About page"},
                    headers=self.headers,
                )

            self.assertEqual(response.status_code, expected_status)
            self.assertNotIn(str(error), response.text)

    def test_page_draft_logs_exclude_prompts_content_and_secrets(self):
        stream = io.StringIO()
        handler = logging.StreamHandler(stream)
        handler.setFormatter(JSONFormatter())
        logger = get_logger()
        logger.addHandler(handler)
        prompt = "Private page prompt that must not be logged"
        private_content = "Generated private content that must not be logged"
        secrets = (self.internal_secret, self.payload_secret)
        content = generated_page().model_dump()
        content["introduction"] = private_content

        try:
            with patch.dict(
                os.environ,
                {
                    "NOVA_AI_INTERNAL_SECRET": self.internal_secret,
                    "NOVA_AI_SERVICE_SECRET": self.payload_secret,
                },
            ), patch(
                "app.main.run_workflow_async",
                new=AsyncMock(
                    return_value=self.completed_workflow_result(content),
                ),
            ), patch(
                "app.main.create_payload_draft",
                new=AsyncMock(
                    return_value=PayloadDraftMetadata(
                        id="draft-id",
                        title="Example page",
                        slug="example-page",
                        status="draft",
                    ),
                ),
            ):
                response = self.client.post(
                    "/generate-page-draft",
                    json={"prompt": prompt},
                    headers=self.headers,
                )
        finally:
            logger.removeHandler(handler)

        self.assertEqual(response.status_code, 200)
        log_output = stream.getvalue()
        for sensitive_value in (prompt, private_content, *secrets):
            self.assertNotIn(sensitive_value, log_output)

    def test_generated_slug_is_deterministic_and_payload_safe(self):
        page_data = generated_page().model_dump()
        page_data["title"] = "À propos de l'entreprise"
        page_data["slug"] = "--"

        first = PageGenerationOutput.model_validate(page_data)
        second = PageGenerationOutput.model_validate(page_data)

        self.assertEqual(first.slug, "a-propos-de-l-entreprise")
        self.assertEqual(first.slug, second.slug)

    def test_page_output_rejects_html_unapproved_fields_and_too_many_sections(self):
        base_page = generated_page().model_dump()
        invalid_pages = []

        with_html = base_page.copy()
        with_html["introduction"] = "<p>Not allowed</p>"
        invalid_pages.append(with_html)

        with_unapproved_field = base_page.copy()
        with_unapproved_field["layout"] = [{"blockType": "form"}]
        invalid_pages.append(with_unapproved_field)

        with_too_many_sections = base_page.copy()
        with_too_many_sections["sections"] = [
            {"heading": "Section", "body": "Body"} for _ in range(11)
        ]
        invalid_pages.append(with_too_many_sections)

        for invalid_page in invalid_pages:
            with self.subTest(keys=tuple(invalid_page)):
                with self.assertRaises(ValidationError):
                    PageGenerationOutput.model_validate(invalid_page)


if __name__ == "__main__":
    unittest.main()
