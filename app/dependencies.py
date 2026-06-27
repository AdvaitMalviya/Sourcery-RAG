from bson import ObjectId
from bson.errors import InvalidId

from fastapi import(
    Depends,
    HTTPException,
    status
)

from fastapi.security import APIKeyCookie

from jose import JWTError

from app.database import users_collection
from app.security import decode_token
from app.roles import Role

cookie_scheme = APIKeyCookie(name="access_token", auto_error=False)

async def get_current_user(
    token: str | None = Depends(cookie_scheme)
):

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not Authenticated"
        )

    try:

        payload = decode_token(token)

        user_id = payload.get("user_id")

        try:
            oid = ObjectId(user_id)
        except (InvalidId, TypeError):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid token",
            )

        user = await users_collection.find_one({"_id": oid})

        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="User not found"
            )

        return user

    except JWTError:

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token"
        )
    

def require_roles(*allowed_roles):
    allowed = {getattr(r, "value", r) for r in allowed_roles} 

    async def checker(
        current_user = Depends(get_current_user)
    ):

        if current_user.get("role") not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access Denied"
            )
        
        return current_user
    
    return checker

require_admin = require_roles(Role.ADMIN)