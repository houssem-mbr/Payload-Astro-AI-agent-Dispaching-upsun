
import asyncio
import json
import logging
import os
from typing import Literal, TypedDict

from anthropic import APITimeoutError
from dotenv import load_dotenv
from pydantic import BaseModel, Field
from langchain_anthropic import ChatAnthropic
from langgraph.graph import StateGraph, START, END

from app.page_schema import PageGenerationOutput

load_dotenv()

logger = logging.getLogger("ai_engine")
TaskType = Literal["page", "article", "landing_page"]
SUPPORTED_TASK_TYPES = frozenset({"page", "article", "landing_page"})
DEFAULT_ANTHROPIC_TIMEOUT_SECONDS = 60.0
MIN_ANTHROPIC_TIMEOUT_SECONDS = 1.0
MAX_ANTHROPIC_TIMEOUT_SECONDS = 300.0


class AIEngineConfigurationError(Exception):
    pass


class GenerationTimeoutError(Exception):
    pass


class GenerationError(Exception):
    pass


# 1. Structured content schema

class ContentSection(BaseModel):
    heading: str = Field(description="Section heading")
    body: str = Field(description="Section content")


class GeneratedPage(BaseModel):
    title: str = Field(description="Page title")
    slug: str = Field(description="URL-friendly slug")
    excerpt: str = Field(description="Short page summary")
    introduction: str = Field(description="Introduction paragraph")
    sections: list[ContentSection]
    call_to_action: str = Field(description="Call to action")
    seo_title: str = Field(description="SEO title")
    meta_description: str = Field(description="SEO meta description")


# 2. LangGraph state

class WorkflowState(TypedDict):
    user_request: str
    task_type: TaskType
    page_draft_mode: bool
    content: dict
    generated_content: str
    status: str
    error: str


# 3. Node: classify request

def classify_request(state: WorkflowState):
    if state["task_type"] not in SUPPORTED_TASK_TYPES:
        raise ValueError("Unsupported task type.")
    return {"task_type": state["task_type"]}


# 4. Node: generate content with Claude

def get_anthropic_timeout() -> float:
    configured_timeout = os.getenv("ANTHROPIC_TIMEOUT_SECONDS")
    if configured_timeout is None:
        return DEFAULT_ANTHROPIC_TIMEOUT_SECONDS

    try:
        timeout_seconds = float(configured_timeout)
    except ValueError:
        raise AIEngineConfigurationError(
            "ANTHROPIC_TIMEOUT_SECONDS must be a number."
        ) from None

    if not (
        MIN_ANTHROPIC_TIMEOUT_SECONDS
        <= timeout_seconds
        <= MAX_ANTHROPIC_TIMEOUT_SECONDS
    ):
        raise AIEngineConfigurationError(
            "ANTHROPIC_TIMEOUT_SECONDS is outside the supported range."
        )
    return timeout_seconds


async def generate_content(state: WorkflowState):
    api_key = os.getenv("ANTHROPIC_API_KEY")
    if not api_key:
        raise AIEngineConfigurationError("ANTHROPIC_API_KEY is missing.")

    timeout_seconds = get_anthropic_timeout()
    model_name = os.getenv("ANTHROPIC_MODEL", "claude-sonnet-4-6")

    try:
        llm = ChatAnthropic(
            model=model_name,
            api_key=api_key,
            max_tokens=3000,
            default_request_timeout=timeout_seconds,
        )
        output_schema = (
            PageGenerationOutput
            if state["page_draft_mode"]
            else GeneratedPage
        )
        structured_llm = llm.with_structured_output(output_schema)

        prompt = f"""
You are a professional website content writer.

Create high-quality website content based on this request.

Content type: {state["task_type"]}
Content type guidance:
- page: informative content for a general website page.
- article: a coherent editorial article with a useful introduction and sections.
- landing_page: conversion-focused content with a clear value proposition and call to action.

User request:
{state["user_request"]}

Requirements:
- Write clear, professional and engaging content.
- Use natural language.
- Create useful page sections.
- Include a relevant call to action.
- Write SEO-friendly metadata.
- Avoid generic filler text.
- Return valid structured content matching the schema.
"""
        if state["page_draft_mode"]:
            prompt += """
For AI Page Builder drafts:
- Return plain text only; do not include HTML or Payload block definitions.
- Provide between 1 and 10 sections with non-empty headings and bodies.
- Keep every field within the maximum lengths represented by the schema.
"""

        logger.info(
            "anthropic_generation_started",
            extra={"task_type": state["task_type"]},
        )
        async with asyncio.timeout(timeout_seconds):
            result = await structured_llm.ainvoke(prompt)
        content = result.model_dump()

        logger.info(
            "anthropic_generation_completed",
            extra={"task_type": state["task_type"], "outcome": "completed"},
        )
        return {
            "content": content,
            "generated_content": json.dumps(
                content,
                ensure_ascii=False,
            ),
            "error": "",
        }
    except (APITimeoutError, TimeoutError) as exc:
        logger.warning(
            "anthropic_generation_timed_out",
            extra={"task_type": state["task_type"], "error_type": type(exc).__name__},
        )
        raise GenerationTimeoutError("Anthropic request timed out.") from exc
    except Exception as exc:
        logger.error(
            "anthropic_generation_failed",
            extra={"task_type": state["task_type"], "error_type": type(exc).__name__},
        )
        raise GenerationError("Anthropic content generation failed.") from exc


# 5. Node: validate content

def validate_content(state: WorkflowState):
    content = state.get("content", {})

    required_fields = [
        "title",
        "slug",
        "excerpt",
        "introduction",
        "sections",
        "call_to_action",
        "seo_title",
        "meta_description"
    ]

    missing = [
        field for field in required_fields
        if not content.get(field)
    ]

    if state.get("error"):
        return {"status": "failed"}

    if missing:
        return {
            "status": "failed",
            "error": f"Missing content fields: {missing}"
        }

    return {"status": "completed"}


# 6. Build LangGraph

builder = StateGraph(WorkflowState)

builder.add_node("classify_request", classify_request)
builder.add_node("generate_content", generate_content)
builder.add_node("validate_content", validate_content)

builder.add_edge(START, "classify_request")
builder.add_edge("classify_request", "generate_content")
builder.add_edge("generate_content", "validate_content")
builder.add_edge("validate_content", END)

workflow = builder.compile()


# 7. Public workflow function

async def run_workflow_async(
    user_request: str,
    task_type: TaskType = "page",
    page_draft_mode: bool = False,
):
    return await workflow.ainvoke(
        {
            "user_request": user_request,
            "task_type": task_type,
            "page_draft_mode": page_draft_mode,
            "content": {},
            "generated_content": "",
            "status": "processing",
            "error": "",
        }
    )


def run_workflow(user_request: str, task_type: TaskType = "page"):
    return asyncio.run(run_workflow_async(user_request, task_type))
