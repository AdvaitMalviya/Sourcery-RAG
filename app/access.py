from app.database import document_meta, groups_collection
from app.roles import Role
from app.models import Visibility

async def get_accessible_document_ids(current_user: dict) -> list[str] | None:
    """
    Document_ids this user may retrieve from.
    Returns None for admins → meaning 'no filter, everything'.
    Returns [] for a user with access to nothing → meaning 'retrieve nothing'.
    """

    if current_user.get("role") == Role.ADMIN.value:
        return None
    
    user_id = str(current_user["_id"])
    username = current_user["username"]

    group_docs = await groups_collection.find({"members": user_id}, {"_id": 1}).to_list(length=None)

    user_group_ids = [str(g["_id"]) for g in group_docs]

    meta = await document_meta.find(
        {"$or": [
            {"visibility": Visibility.PUBLIC.value},
            {"uploaded_by": username},
            {"allowed_users": user_id},
            {"allowed_groups": {"$in": user_group_ids}},
        ]},
        {"document_id": 1, "_id": 0}
    ).to_list(length=None)

    return [m["document_id"] for m in meta]