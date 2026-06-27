import os
from bson import ObjectId
from bson.errors import InvalidId
from pymongo import ReturnDocument
from fastapi import APIRouter, HTTPException, Depends, status, Response
from app.auth_models import UserCreate, UserLogin, RoleUpdate
from app.dependencies import require_admin, get_current_user
from app.audit import AuditAction, AuditStatus, log_event
from app.database import users_collection
from app.security import (
    hash_password,
    verify_password,
    create_access_token,
    ACCESS_TOKEN_EXPIRE_MINUTES,
)
from app.roles import Role

router = APIRouter(prefix="/auth", tags=["Authentication"])

COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"


@router.post("/register")
async def register(user: UserCreate) -> dict:
    existing = await users_collection.find_one(
        {"$or": [{"username": user.username}, {"email": user.email}]}
    )

    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="User already exists",
        )

    user_dict = user.model_dump(by_alias=True, exclude_none=True)
    user_dict["password"] = hash_password(user.password)
    user_dict["role"] = Role.USER.value

    result = await users_collection.insert_one(user_dict)

    await log_event(
        AuditAction.REGISTER,
        actor_id=str(result.inserted_id),
        actor_role=Role.USER.value,
    )

    return {"message": "User created successfully"}


@router.post("/login")
async def login(user: UserLogin, response: Response):
    db_user = await users_collection.find_one({"email": user.email})

    if not db_user or not verify_password(user.password, db_user["password"]):
        await log_event(
            AuditAction.LOGIN_FAILED,
            status=AuditStatus.FAILURE,
            metadata={"email": user.email},
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Credentials",
        )

    token = create_access_token(
        {"user_id": str(db_user["_id"]), "role": db_user["role"]}
    )

    response.set_cookie(
        key="access_token",
        value=token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        path="/",
    )

    # FIX: log the DB user, not the request body (UserLogin has no _id/role).
    await log_event(
        AuditAction.LOGIN,
        actor_id=str(db_user["_id"]),
        actor_role=db_user["role"],
    )

    return {"message": "Logged in successfully"}


@router.post("/logout")
async def logout(response: Response, current_user=Depends(get_current_user)) -> dict:
    response.delete_cookie(
        key="access_token",
        path="/",
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
    )

    await log_event(
        AuditAction.LOGOUT,
        actor_id=str(current_user.get("_id")),
        actor_role=current_user.get("role"),
    )

    return {"message": "Logged out successfully"}


@router.post("/set-role")
async def set_role(
    payload: RoleUpdate,
    current_user=Depends(require_admin),
) -> dict:

    try:
        oid = ObjectId(payload.user_id)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=400, detail="Invalid user_id")

    old = await users_collection.find_one_and_update(
        {"_id": oid},
        {"$set": {"role": payload.role.value}},
        return_document=ReturnDocument.BEFORE,
    )

    if old is None:
        raise HTTPException(status_code=404, detail="User not found")

    await log_event(
        AuditAction.ROLE_CHANGE,
        actor_id=str(current_user.get("_id")),
        actor_role=current_user.get("role"),
        target_type="user",
        target_id=payload.user_id,
        metadata={"old_role": old.get("role"), "new_role": payload.role.value},
    )

    return {"message": f"Role of user {payload.user_id} set to {payload.role.value}"}


@router.get("/me")
async def me(current_user=Depends(get_current_user)):
    return {
        "user_id": str(current_user["_id"]),
        "username": current_user["username"],
        "email": current_user["email"],
        "role": current_user["role"],
    }


@router.get("/users")
async def list_users(current_user=Depends(require_admin)) -> list[dict]:
    """Admin-only directory of users, so the admin UI can assign roles, add
    members to groups, and grant per-document permissions by picking a user
    instead of pasting a raw ObjectId."""
    cursor = users_collection.find(
        {}, {"username": 1, "email": 1, "role": 1}
    ).sort("username", 1)

    return [
        {
            "user_id": str(u["_id"]),
            "username": u.get("username"),
            "email": u.get("email"),
            "role": u.get("role"),
        }
        async for u in cursor
    ]