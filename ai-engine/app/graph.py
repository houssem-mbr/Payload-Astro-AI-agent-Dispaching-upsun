
import json
import os
from typing import TypedDict

from dotenv import load_dotenv
from pydantic import BaseModel, Field
from langchain_anthropic import ChatAnthropic
from langgraph.graph import StateGraph, START, END

load_dotenv()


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
    task_type: str
    content: dict
    generated_content: str
    status: str
    error: str


# 3. Node: classify request

def classify_request(state: WorkflowState):
    task_type = state.get("task_type") or "page"

    allowed_types = ["page", "article", "landing_page"]

    if task_type not in allowed_types:
        task_type = "page"

    return {"task_type": task_type}


# 4. Node: generate content with Claude

def generate_content(state: WorkflowState):
    api_key = os.getenv("ANTHROPIC_API_KEY")

    if not api_key:
        return {"error": "ANTHROPIC_API_KEY is missing"}

    model_name = os.getenv(
        "ANTHROPIC_MODEL",
        "claude-sonnet-4-6"
    )

    try:
        llm = ChatAnthropic(
            model=model_name,
            api_key=api_key,
            max_tokens=3000
)

        structured_llm = llm.with_structured_output(GeneratedPage)

        prompt = f"""
You are a professional website content writer.

Create high-quality website content based on this request.

Content type: {state['task_type']}

User request:
{state['user_request']}

Requirements:
- Write clear, professional and engaging content.
- Use natural language.
- Create useful page sections.
- Include a relevant call to action.
- Write SEO-friendly metadata.
- Avoid generic filler text.
- Return valid structured content matching the schema.
"""

        result = structured_llm.invoke(prompt)
        content = result.model_dump()

        return {
            "content": content,
            "generated_content": json.dumps(
                content,
                ensure_ascii=False
            ),
            "error": ""
        }

    except Exception as exc:
        return {
            "error": f"Content generation failed: {str(exc)}"
        }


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

def run_workflow(
    user_request: str,
    task_type: str = "page"
):
    return workflow.invoke({
        "user_request": user_request,
        "task_type": task_type,
        "content": {},
        "generated_content": "",
        "status": "processing",
        "error": ""
    })
