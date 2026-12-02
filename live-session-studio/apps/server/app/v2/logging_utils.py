"""
Logging utilities for Live Session Studio v2:
- RedactSecretsFilter: strips token= and ticket= values from all log records.
- Structured log helper including roomId and role on every v2 log line.
"""
import logging
import re
from typing import Any

_REDACT_PATTERN = re.compile(r"((?:token|ticket)=)([^\s&\"']+)", re.IGNORECASE)
_BEARER_PATTERN = re.compile(r"(Bearer\s+)([A-Za-z0-9\-_\.]+)", re.IGNORECASE)


def redact_sensitive(text: str) -> str:
    """Redact token= and ticket= query values and Bearer tokens from log strings."""
    text = _REDACT_PATTERN.sub(r"\1[REDACTED]", text)
    text = _BEARER_PATTERN.sub(r"\1[REDACTED]", text)
    return text


class RedactSecretsFilter(logging.Filter):
    """Logging filter that redacts token= and ticket= from formatted messages and args."""

    def filter(self, record: logging.LogRecord) -> bool:
        color_message = getattr(record, "color_message", None)
        if isinstance(color_message, str):
            record.color_message = redact_sensitive(color_message)

        if record.name == "uvicorn.access" and isinstance(record.args, tuple):
            # Uvicorn's access formatter reads the original five arguments.
            record.args = tuple(redact_sensitive(arg) if isinstance(arg, str) else arg for arg in record.args)
            return True

        try:
            formatted = record.getMessage()
            record.msg = redact_sensitive(formatted)
            record.args = None
        except (TypeError, ValueError):
            if isinstance(record.msg, str):
                record.msg = redact_sensitive(record.msg)
        return True


def install_redaction_filter() -> None:
    """Attach RedactSecretsFilter to root, uvicorn, and uvicorn.access loggers."""
    flt = RedactSecretsFilter()
    for logger_name in ("", "uvicorn", "uvicorn.access", "uvicorn.error", "httpx"):
        lg = logging.getLogger(logger_name)
        if not any(isinstance(f, RedactSecretsFilter) for f in lg.filters):
            lg.addFilter(flt)
        for handler in lg.handlers:
            if not any(isinstance(f, RedactSecretsFilter) for f in handler.filters):
                handler.addFilter(flt)


def v2_log(
    logger: logging.Logger,
    level: int,
    room_id: str,
    role: str,
    message: str,
    *args: Any,
    **kwargs: Any,
) -> None:
    """Emit a structured v2 log line with roomId and role."""
    prefix = f"[roomId={room_id} role={role}] "
    logger.log(level, prefix + message, *args, **kwargs)
