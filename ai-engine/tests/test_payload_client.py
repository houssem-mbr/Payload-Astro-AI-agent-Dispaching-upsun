import json
import os
import unittest
from unittest.mock import patch

import httpx

from app.page_schema import PageGenerationOutput
from app.payload_client import (
    PAYLOAD_CONNECT_TIMEOUT_SECONDS,
    PAYLOAD_REQUEST_TIMEOUT_SECONDS,
    PayloadAuthenticationError,
    PayloadClientConfigurationError,
    PayloadRequestRejectedError,
    PayloadResponseError,
    PayloadSlugConflictError,
    PayloadTimeoutError,
    PayloadUnavailableError,
    create_payload_draft,
)


def valid_page() -> PageGenerationOutput:
    return PageGenerationOutput(
        title="Example page",
        slug="example-page",
        excerpt="A short summary.",
        introduction="An introduction.",
        sections=[{"heading": "Details", "body": "Useful details."}],
        call_to_action="Contact us.",
        seo_title="Example page",
        meta_description="An example page description.",
    )


class PayloadClientTests(unittest.IsolatedAsyncioTestCase):
    def install_mock_transport(self, handler):
        actual_async_client = httpx.AsyncClient
        transport = httpx.MockTransport(handler)

        def create_mock_client(**kwargs):
            return actual_async_client(transport=transport, **kwargs)

        return patch(
            "app.payload_client.httpx.AsyncClient",
            side_effect=create_mock_client,
        )

    async def test_missing_service_secret_fails_closed_before_http(self):
        with patch.dict(os.environ, {}, clear=True), patch(
            "app.payload_client.httpx.AsyncClient"
        ) as client_factory:
            with self.assertRaises(PayloadClientConfigurationError):
                await create_payload_draft(valid_page())

        client_factory.assert_not_called()

    async def test_success_sends_exact_dto_and_bearer_auth_with_timeouts(self):
        received = {}
        response_body = {
            "success": True,
            "draft": {
                "id": "draft-id",
                "title": "Example page",
                "slug": "example-page",
                "status": "draft",
            },
        }

        def handler(request):
            received["url"] = str(request.url)
            received["authorization"] = request.headers["authorization"]
            received["body"] = json.loads(request.content)
            return httpx.Response(201, json=response_body, request=request)

        with self.install_mock_transport(handler) as client_factory, patch.dict(
            os.environ,
            {
                "PAYLOAD_URL": "http://payload.test/",
                "NOVA_AI_SERVICE_SECRET": "payload-test-secret",
            },
        ):
            draft = await create_payload_draft(valid_page())

        self.assertEqual(received["url"], "http://payload.test/api/pages/ai-drafts")
        self.assertEqual(
            received["authorization"],
            "Bearer payload-test-secret",
        )
        self.assertEqual(received["body"], {"page": valid_page().model_dump()})
        self.assertEqual(draft.id, "draft-id")
        self.assertEqual(draft.status, "draft")

        timeout = client_factory.call_args.kwargs["timeout"]
        self.assertEqual(timeout.connect, PAYLOAD_CONNECT_TIMEOUT_SECONDS)
        self.assertEqual(timeout.read, PAYLOAD_REQUEST_TIMEOUT_SECONDS)

    async def test_payload_statuses_are_mapped_to_safe_errors(self):
        cases = (
            (401, PayloadAuthenticationError),
            (409, PayloadSlugConflictError),
            (413, PayloadRequestRejectedError),
            (422, PayloadRequestRejectedError),
            (500, PayloadUnavailableError),
            (400, PayloadResponseError),
        )
        for status_code, error_type in cases:
            with self.subTest(status_code=status_code):
                def handler(request):
                    return httpx.Response(
                        status_code,
                        json={"error": "response must not escape"},
                        request=request,
                    )

                with self.install_mock_transport(handler), patch.dict(
                    os.environ,
                    {"NOVA_AI_SERVICE_SECRET": "payload-test-secret"},
                    clear=True,
                ):
                    with self.assertRaises(error_type) as raised:
                        await create_payload_draft(valid_page())

                self.assertNotIn("response must not escape", str(raised.exception))

    async def test_payload_timeout_and_connection_failure_are_safe(self):
        def timeout_handler(request):
            raise httpx.ReadTimeout("private timeout detail", request=request)

        def connection_error_handler(request):
            raise httpx.ConnectError("private connection detail", request=request)

        cases = (
            (timeout_handler, PayloadTimeoutError),
            (connection_error_handler, PayloadUnavailableError),
        )
        for handler, error_type in cases:
            with self.subTest(error_type=error_type.__name__), self.install_mock_transport(
                    handler
            ), patch.dict(
                    os.environ,
                    {"NOVA_AI_SERVICE_SECRET": "payload-test-secret"},
                    clear=True,
            ):
                    with self.assertRaises(error_type) as raised:
                        await create_payload_draft(valid_page())

            self.assertNotIn("private", str(raised.exception))

    async def test_invalid_payload_success_response_is_rejected(self):
        def handler(request):
            return httpx.Response(
                201,
                json={
                    "success": True,
                    "draft": {
                        "id": "draft-id",
                        "title": "Example page",
                        "slug": "example-page",
                        "status": "published",
                    },
                },
                request=request,
            )

        with self.install_mock_transport(handler), patch.dict(
            os.environ,
            {"NOVA_AI_SERVICE_SECRET": "payload-test-secret"},
            clear=True,
        ):
            with self.assertRaises(PayloadResponseError):
                await create_payload_draft(valid_page())


if __name__ == "__main__":
    unittest.main()
