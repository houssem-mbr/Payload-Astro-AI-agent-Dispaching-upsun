import hashlib
import re
import unicodedata

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator

_HTML_TAG_PATTERN = re.compile(r"</?[A-Za-z][^>]*>")


def _slugify(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value)
    ascii_text = normalized.encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", "-", ascii_text).strip("-")[:120].rstrip("-")


def _fallback_slug(title: str) -> str:
    digest = hashlib.sha256(title.strip().casefold().encode("utf-8")).hexdigest()[:12]
    return f"page-{digest}"


class PageDraftSection(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    heading: str = Field(min_length=1, max_length=160)
    body: str = Field(min_length=1, max_length=3000)

    @field_validator("heading", "body")
    @classmethod
    def reject_html(cls, value: str) -> str:
        if _HTML_TAG_PATTERN.search(value):
            raise ValueError("HTML is not allowed.")
        return value


class PageGenerationOutput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=160)
    slug: str = Field(min_length=1, max_length=120)
    excerpt: str = Field(min_length=1, max_length=300)
    introduction: str = Field(min_length=1, max_length=3000)
    sections: list[PageDraftSection] = Field(min_length=1, max_length=10)
    call_to_action: str = Field(min_length=1, max_length=500)
    seo_title: str = Field(min_length=1, max_length=160)
    meta_description: str = Field(min_length=1, max_length=320)

    @field_validator("slug", mode="before")
    @classmethod
    def normalize_slug(cls, value: object, info: ValidationInfo) -> str:
        candidate = _slugify(value) if isinstance(value, str) else ""
        if not candidate:
            title = info.data.get("title", "")
            if not isinstance(title, str):
                title = ""
            candidate = _slugify(title) or _fallback_slug(title)
        return candidate

    @field_validator(
        "title",
        "excerpt",
        "introduction",
        "call_to_action",
        "seo_title",
        "meta_description",
    )
    @classmethod
    def reject_html(cls, value: str) -> str:
        if _HTML_TAG_PATTERN.search(value):
            raise ValueError("HTML is not allowed.")
        return value
