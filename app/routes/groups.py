from datetime import datetime, timezone

from bson import ObjectId
from bson.errors import InvalidId
from pymongo.errors import DuplicateKeyError
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.database import groups_collection, users_collection, document_meta
from app.dependencies import require_admin
from app.audit import AuditAction, log_event

router = APIRouter(prefix="/groups", tags = ["Groups"])

class GroupCreate(BaseModel):
    name: str

class MemberUpdate(BaseModel):
    user_id: str

def to_object_id(value: str, label: str = "id") -> ObjectId:
    try:
        return ObjectId(value)
    except (InvalidId, TypeError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Invalid {label}"
        )
    
async def ensure_user_exists(user_id: str) -> None:
    user = await users_collection.find_one(
        {
            "_id": to_object_id(user_id, "user_id")
        }
    )

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found"
        )
    

@router.post("", status_code=status.HTTP_201_CREATED)
async def create_group(payload: GroupCreate, current_user = Depends(require_admin)):
    try:
        result = await groups_collection.insert_one(
            {
                "name": payload.name,
                "members": [],
                "created_at": datetime.now(timezone.utc)
            }
        )

    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Group already exists"
        )

    group_id = str(result.inserted_id)

    await log_event(
        AuditAction.GROUP_CHANGE,
        actor_id=str(current_user["_id"]),
        actor_role=current_user.get("role"),
        target_type="group",
        target_id=group_id,
        metadata={"action": "create", "name": payload.name},
    )

    return {
        "group_id": group_id,
        "name": payload.name
    }

@router.get("")
async def list_groups(current_user = Depends(require_admin)):
    groups = await groups_collection.find(
        {},
        {
            "name": 1,
            "members": 1
        }
    ).to_list(length=None)

    return [{
        "group_id": str(g["_id"]),
        "name": g["name"],
        "member_count": len(g.get("members", []))
    } for g in groups]

@router.get("/{group_id}")
async def get_group(group_id: str, current_user = Depends(require_admin)):
    group = await groups_collection.find_one(
        {
            "_id": to_object_id(group_id, "group_id")
        }
    )

    if not group:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Group id not found"
        )
    
    return {
        "group_id": str(group["_id"]),
        "group_name": group["name"],
        "members": group.get("members", []),
        "created_at": group["created_at"]
    }

@router.post("/{group_id}/members")
async def add_members(group_id: str, payload: MemberUpdate, current_user = Depends(require_admin)):
    oid = to_object_id(group_id, "group_id")
    await ensure_user_exists(payload.user_id)

    result = await groups_collection.update_one(
        {"_id": oid},
        {
            "$addToSet": {"members": payload.user_id}
        }
    )

    if result.matched_count == 0:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Group not found"
        )

    await log_event(
        AuditAction.GROUP_CHANGE,
        actor_id=str(current_user["_id"]),
        actor_role=current_user.get("role"),
        target_type="group",
        target_id=group_id,
        metadata={"action": "add_member", "user_id": payload.user_id},
    )

    return {
        "message": "Member added"
    }

@router.delete("/{group_id}/members/{user_id}")
async def delete_members(group_id: str, user_id: str, current_user = Depends(require_admin)):
    result = await groups_collection.update_one(
        {"_id": to_object_id(group_id, "group_id")},
        {"$pull": {"members": user_id}}
    )

    if result.matched_count == 0:
        raise HTTPException(
            status_code=404,
            detail="Group not found"
        )

    await log_event(
        AuditAction.GROUP_CHANGE,
        actor_id=str(current_user["_id"]),
        actor_role=current_user.get("role"),
        target_type="group",
        target_id=group_id,
        metadata={"action": "remove_member", "user_id": user_id},
    )

    return {
        "message": "Member removed"
    }
    
@router.delete("/{group_id}")
async def delete_group(group_id: str, current_user = Depends(require_admin)):
    gid = to_object_id(group_id)
    result = await groups_collection.delete_one(
        {"_id": gid}
    )

    if result.deleted_count == 0:
        raise HTTPException(
            status_code=404,
            detail="Group not found"
        )

    await document_meta.update_many(
        {"allowed_groups": str(gid)},
        {"$pull": {"allowed_groups": str(gid)}}
    )

    await log_event(
        AuditAction.GROUP_CHANGE,
        actor_id=str(current_user["_id"]),
        actor_role=current_user.get("role"),
        target_type="group",
        target_id=group_id,
        metadata={"action": "delete"},
    )

    return {"message": "Group deleted"}