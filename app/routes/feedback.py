from datetime import datetime, timezone
from enum import Enum

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.database import feedback_collection
from app.dependencies import get_current_user, require_admin
from app.audit import log_event, AuditAction

router = APIRouter(prefix="/feedback", tags=["feedback"])

class Rating(str, Enum):
    UP = "up"
    DOWN= "down"

class FeedbackCreate(BaseModel):
    session_id: str
    rating: Rating
    # Which assistant message is being rated. Conversation messages don't yet
    # carry stable ids, so this is positional for now. When per-message ids
    # land (alongside the conversation user_id work deferred to Task 3), switch
    # this to a message_id for robustness.
    message_index: int | None = Field(default = None)
    comment: str | None = None


@router.post("")
async def submit_feedback(
    body: FeedbackCreate,
    current_user = Depends(get_current_user)
):
    actor_id = str(current_user["_id"])
    now = datetime.now(timezone.utc)

    record = {
        "session_id": body.session_id,
        "rating": body.rating.value,
        "message_index": body.message_index,
        "comment": body.comment,
        "user_id": actor_id,
        "created_at": now
    }

    result = await feedback_collection.insert_one(record)

    await log_event(
        AuditAction.FEEDBACK,
        actor_id=actor_id,
        actor_role=current_user.get("role"),
        target_type="session",
        target_id=body.session_id,
        metadata={"rating": body.rating.value, "message_index": body.message_index}
    )

    return {
        "_id": str(result.inserted_id),
        "status": "recorded"
    }


@router.get("")
async def list_feedback(
    limit: int = 100,
    rating: Rating | None = None,
    current_user=Depends(require_admin),
) -> list[dict]:
    """Admin-only: recent feedback (newest first) for the Feedback review page.

    ``user_id`` is returned raw (as the audit log does); the admin UI can map it
    to a name via /auth/users if needed.
    """
    query: dict = {}
    if rating is not None:
        query["rating"] = rating.value

    cursor = feedback_collection.find(query).sort("created_at", -1).limit(limit)

    return [
        {
            "_id": str(f["_id"]),
            "session_id": f.get("session_id"),
            "rating": f.get("rating"),
            "message_index": f.get("message_index"),
            "comment": f.get("comment"),
            "user_id": f.get("user_id"),
            "created_at": f.get("created_at"),
        }
        async for f in cursor
    ]