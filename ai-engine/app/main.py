import hashlib
import hmac
import os
import re
from typing import Annotated

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, ConfigDict, StringConstraints, ValidationError

from app.graph import (
    AIEngineConfigurationError,
    GenerationError,
    GenerationTimeoutError,
    TaskType,
    run_workflow_async,
)
from app.logging_config import configure_logging, get_logger
from app.page_schema import PageGenerationOutput
from app.payload_client import (
    PayloadAuthenticationError,
    PayloadClientConfigurationError,
    PayloadRequestRejectedError,
    PayloadResponseError,
    PayloadSlugConflictError,
    PayloadTimeoutError,
    PayloadUnavailableError,
    create_payload_draft,
)

configure_logging()
logger = get_logger()

UserRequest = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=5000),
]

app = FastAPI(title="NOVA CMS AI Engine")


class WorkflowRequest(BaseModel):
    user_request: UserRequest
    task_type: TaskType = "page"


class PageDraftGenerationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: UserRequest


def _is_authorized_internal_request(authorization: str | None, secret: str) -> bool:
    match = re.fullmatch(r"Bearer ([^\s]+)", authorization or "", re.IGNORECASE)
    if not match:
        return False

    expected = hashlib.sha256(secret.encode("utf-8")).digest()
    received = hashlib.sha256(match.group(1).encode("utf-8")).digest()
    return hmac.compare_digest(received, expected)


@app.get("/")
def home():
    return {
        "message": "Welcome to NOVA CMS AI Engine",
        "status": "running",
        "docs": "/docs",
    }


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "NOVA AI Engine",
    }


@app.post("/workflow")
async def workflow_endpoint(request: WorkflowRequest):
    try:
        result = await run_workflow_async(
            user_request=request.user_request,
            task_type=request.task_type,
        )
    except AIEngineConfigurationError as exc:
        logger.error(
            "workflow_configuration_failed",
            extra={"task_type": request.task_type, "error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=503,
            detail="AI generation is not configured.",
        ) from exc
    except GenerationTimeoutError as exc:
        logger.warning(
            "workflow_timed_out",
            extra={"task_type": request.task_type, "error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=504,
            detail="AI generation timed out.",
        ) from exc
    except GenerationError as exc:
        logger.error(
            "workflow_generation_failed",
            extra={"task_type": request.task_type, "error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=502,
            detail="AI content generation failed.",
        ) from exc

    if result.get("status") != "completed":
        logger.error(
            "workflow_validation_failed",
            extra={"task_type": request.task_type},
        )
        raise HTTPException(
            status_code=502,
            detail="Generated content failed validation.",
        )

    logger.info(
        "workflow_completed",
        extra={"task_type": request.task_type, "outcome": "completed"},
    )
    return result


@app.post("/generate-page-draft")
async def generate_page_draft(
    request: PageDraftGenerationRequest,
    authorization: Annotated[str | None, Header()] = None,
):
    internal_secret = os.getenv("NOVA_AI_INTERNAL_SECRET")
    if not internal_secret:
        logger.error("page_draft_auth_not_configured", extra={"status_code": 503})
        raise HTTPException(
            status_code=503,
            detail="AI service authentication is not configured.",
        )

    if not _is_authorized_internal_request(authorization, internal_secret):
        logger.warning("page_draft_auth_rejected", extra={"status_code": 401})
        raise HTTPException(status_code=401, detail="Unauthorized.")

    try:
        result = await run_workflow_async(
            user_request=request.prompt,
            task_type="page",
            page_draft_mode=True,
        )
    except AIEngineConfigurationError as exc:
        logger.error("page_draft_generation_not_configured")
        raise HTTPException(
            status_code=503,
            detail="AI generation is not configured.",
        ) from exc
    except GenerationTimeoutError as exc:
        logger.warning("page_draft_generation_timed_out")
        raise HTTPException(
            status_code=504,
            detail="AI generation timed out.",
        ) from exc
    except GenerationError as exc:
        logger.error(
            "page_draft_generation_failed",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=502,
            detail="AI content generation failed.",
        ) from exc

    if result.get("status") != "completed":
        logger.error("page_draft_generation_validation_failed")
        raise HTTPException(
            status_code=502,
            detail="Generated page content failed validation.",
        )

    try:
        page = PageGenerationOutput.model_validate(result.get("content"))
    except ValidationError as exc:
        logger.error("page_draft_output_invalid")
        raise HTTPException(
            status_code=502,
            detail="Generated page content failed validation.",
        ) from exc

    try:
        draft = await create_payload_draft(page)
    except PayloadClientConfigurationError as exc:
        logger.error("payload_client_not_configured")
        raise HTTPException(
            status_code=503,
            detail="Payload integration is not configured.",
        ) from exc
    except PayloadAuthenticationError as exc:
        logger.error("payload_authentication_failed")
        raise HTTPException(
            status_code=502,
            detail="Payload service authentication failed.",
        ) from exc
    except PayloadSlugConflictError as exc:
        logger.info("payload_slug_conflict", extra={"status_code": 409})
        raise HTTPException(
            status_code=409,
            detail="A page with the generated slug already exists.",
        ) from exc
    except PayloadRequestRejectedError as exc:
        logger.error("payload_rejected_generated_page")
        raise HTTPException(
            status_code=502,
            detail="Payload rejected the generated page.",
        ) from exc
    except PayloadTimeoutError as exc:
        logger.warning("payload_request_timed_out")
        raise HTTPException(
            status_code=504,
            detail="Payload request timed out.",
        ) from exc
    except PayloadUnavailableError as exc:
        logger.error("payload_unavailable")
        raise HTTPException(
            status_code=503,
            detail="Payload service is unavailable.",
        ) from exc
    except PayloadResponseError as exc:
        logger.error("payload_response_invalid")
        raise HTTPException(
            status_code=502,
            detail="Payload returned an invalid response.",
        ) from exc

    logger.info("page_draft_created", extra={"outcome": "completed"})
    return {"success": True, "draft": draft.model_dump()}
