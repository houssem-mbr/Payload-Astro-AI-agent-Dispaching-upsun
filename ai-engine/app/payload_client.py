import os
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict, ValidationError

from app.page_schema import PageGenerationOutput

DEFAULT_PAYLOAD_URL = "http://127.0.0.1:3000"
PAYLOAD_CONNECT_TIMEOUT_SECONDS = 5.0
PAYLOAD_REQUEST_TIMEOUT_SECONDS = 30.0


class PayloadClientError(Exception):
    pass


class PayloadClientConfigurationError(PayloadClientError):
    pass


class PayloadAuthenticationError(PayloadClientError):
    pass


class PayloadSlugConflictError(PayloadClientError):
    pass


class PayloadRequestRejectedError(PayloadClientError):
    pass


class PayloadUnavailableError(PayloadClientError):
    pass


class PayloadTimeoutError(PayloadClientError):
    pass


class PayloadResponseError(PayloadClientError):
    pass


class PayloadDraftMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    id: str
    title: str
    slug: str
    status: Literal["draft"]


class PayloadDraftResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    success: Literal[True]
    draft: PayloadDraftMetadata


async def create_payload_draft(page: PageGenerationOutput) -> PayloadDraftMetadata:
    secret = os.getenv("NOVA_AI_SERVICE_SECRET")
    if not secret:
        raise PayloadClientConfigurationError(
            "Payload service authentication is not configured."
        )

    base_url = os.getenv("PAYLOAD_URL", DEFAULT_PAYLOAD_URL).rstrip("/")
    try:
        target_url = httpx.URL(f"{base_url}/api/pages/ai-drafts")
    except httpx.InvalidURL as exc:
        raise PayloadClientConfigurationError("Payload URL is invalid.") from exc

    if target_url.scheme not in ("http", "https") or not target_url.host:
        raise PayloadClientConfigurationError("Payload URL is invalid.")

    timeout = httpx.Timeout(
        PAYLOAD_REQUEST_TIMEOUT_SECONDS,
        connect=PAYLOAD_CONNECT_TIMEOUT_SECONDS,
    )
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.post(
                str(target_url),
                json={"page": page.model_dump(mode="json")},
                headers={"Authorization": f"Bearer {secret}"},
            )
    except httpx.TimeoutException as exc:
        raise PayloadTimeoutError("Payload request timed out.") from exc
    except httpx.RequestError as exc:
        raise PayloadUnavailableError("Payload could not be reached.") from exc

    if response.status_code == 401:
        raise PayloadAuthenticationError("Payload rejected service authentication.")
    if response.status_code == 409:
        raise PayloadSlugConflictError("Payload reported a slug conflict.")
    if response.status_code in (413, 422):
        raise PayloadRequestRejectedError("Payload rejected the generated page.")
    if response.status_code >= 500:
        raise PayloadUnavailableError("Payload returned a server error.")
    if response.status_code != 201:
        raise PayloadResponseError("Payload returned an unexpected response.")

    try:
        payload_response = PayloadDraftResponse.model_validate(response.json())
    except (ValueError, ValidationError) as exc:
        raise PayloadResponseError("Payload returned an invalid response.") from exc

    return payload_response.draft
