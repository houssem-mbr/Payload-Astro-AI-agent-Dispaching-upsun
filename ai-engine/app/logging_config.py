import json
import logging
from datetime import datetime, timezone


class JSONFormatter(logging.Formatter):
    _safe_fields = ("task_type", "duration_ms", "error_type", "status_code", "outcome")

    def format(self, record: logging.LogRecord) -> str:
        event = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "event": record.getMessage(),
        }
        for field in self._safe_fields:
            if hasattr(record, field):
                event[field] = getattr(record, field)
        return json.dumps(event, ensure_ascii=True)


def get_logger() -> logging.Logger:
    return logging.getLogger("ai_engine")


def configure_logging() -> None:
    logger = get_logger()
    if not logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(JSONFormatter())
        logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False
