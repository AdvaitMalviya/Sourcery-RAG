import logging
from datetime import datetime, timezone
from enum import Enum
from typing import Any

from app.database import audit_logs_collection

logger = logging.getLogger(__name__)

class AuditAction(str, Enum):
    """(str, Enum) so members equal their string values — same convention as
    Role / Visibility."""

    LOGIN = "login"
    LOGIN_FAILED = "login_failed"
    LOGOUT = "logout"
    REGISTER = "register"
    DOCUMENT_UPLOAD = "document_upload"
    DOCUMENT_DELETE = "document_delete"
    PERMISSION_CHANGE = "permission_change"
    ROLE_CHANGE = "role_change"
    GROUP_CHANGE = "group_change"
    CHAT = "chat"
    FEEDBACK = "feedback"


class AuditStatus(str, Enum):
    SUCCESS = "success"
    FAILURE = "failure"

async def log_event(
    action: AuditAction,
    *,
    actor_id: str | None = None,
    actor_role: str | None = None,
    target_type: str | None = None,
    target_id: str | None = None,
    status: AuditStatus = AuditStatus.SUCCESS,
    metadata: dict[str, Any] | None = None,
) -> None:
    """Best-effort audit write.
 
    Keyword-only (note the `*`) so call sites read clearly and ids can't be
    transposed positionally.
 
    IMPORTANT: audit logging must never break the operation being audited, so
    any failure here is swallowed and logged — never raised. For security-
    critical events where you need *guaranteed* capture, call this without the
    surrounding try/except (or add a `strict=True` path) and let it propagate.
    """

    record = {
        "action": action.value if isinstance(action, AuditAction) else action,
        "actor_id": actor_id,
        "actor_role": actor_role,
        "target_type": target_type,
        "target_id": target_id,
        "status": status.value if isinstance(status, AuditStatus) else status,
        "metadata": metadata or {},
        "timestamp": datetime.now(timezone.utc),
    }

    try:
        await audit_logs_collection.insert_one(record)

    except Exception:
        logger.exception(
            "AUDIT LOG WRITE FAILED: action=%s actor=%s", record["action"], actor_id
        )

async def ensure_indexes() -> None:
    """Call once at startup. These cover the Task 3 analytics access patterns:
    time-range scans (usage trends, avg response time), per-action rollups
    (top actions, failed queries), and per-actor history (active users)."""

    await audit_logs_collection.create_index("timestamp")
    await audit_logs_collection.create_index([("action", 1), ("timestamp", 1)])
    await audit_logs_collection.create_index([("actor_id", 1), ("timestamp", 1)])