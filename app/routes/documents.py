from pathlib import Path
import hashlib, os, uuid, asyncio, logging

from bson import ObjectId
from bson.errors import InvalidId

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, Form
from qdrant_client.models import PointStruct, Filter, FieldCondition, MatchValue

from pymongo.errors import DuplicateKeyError

from app.database import COLLECTION_NAME, documents_collection, qdrant, document_meta, groups_collection, users_collection
from app.parsers import extract_text
from app.chunking import chunk_text
from app.embeddings import generate_embeddings_with_usage
from app.pricing import embedding_cost
from app.dependencies import require_admin
from app.models import PermissionUpdate, Visibility
from app.bm25 import bm25_index
from app.audit import AuditAction, log_event, AuditStatus

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/documents", tags=["Documents"])

UPLOAD_DIR = Path("uploads")

UPLOAD_DIR.mkdir(
    parents=True,
    exist_ok=True,
)

SUPPORTED_FILE_TYPES = {
    ".pdf", ".docx", ".xlsx", ".xls", ".png", ".jpg", ".jpeg", ".pptx",
    ".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v",
}

CONTEXT_CHUNK_COUNT = 20

async def validate_ids(collection, ids: list[str], label: str) -> None:
    """Reject malformed or non-existend ids before granting access to them."""
    if not ids:
        return
    
    oids = []
    for i in ids:
        try:
            oids.append(ObjectId(i))
        except (InvalidId, TypeError):
            raise HTTPException(
                status_code=400,
                detail=f"Invalid {label}: {i}"
            )
        
    found = await collection.count_documents({"_id": {"$in": oids}})    

    if found != len(set(ids)):
        raise HTTPException(
            status_code=400,
            detail=f"One or more {label} do not exist"
        )    


def calculate_file_hash(file_bytes: bytes) -> str:
    return hashlib.md5(file_bytes).hexdigest()


def validate_file_type(filename: str) -> str:

    extension = Path(filename).suffix.lower()

    if extension not in SUPPORTED_FILE_TYPES:

        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type: {extension}",
        )

    return extension


def save_uploaded_file(filename: str, file_bytes: bytes) -> Path:

    unique_filename = f"{uuid.uuid4()}_{filename}"

    file_path = UPLOAD_DIR / unique_filename

    with open(file_path, "wb") as file:
        file.write(file_bytes)

    return file_path


async def check_duplicate_document(file_hash: str):
    return await documents_collection.find_one({"file_hash": file_hash})


def create_qdrant_points(
    document_id: str,
    file_type: str,
    chunks: list[dict],
    embeddings: list[list[float]],
    file_name: str,
    uploaded_by: str
):

    points = []

    for index, (chunk, embedding) in enumerate(zip(chunks, embeddings)):

        point_id = str(uuid.uuid4())

        points.append(
            PointStruct(
                id=point_id,
                vector=embedding,
                payload={
                    "document_id": document_id,
                    "chunk_index": index,
                    "text": chunk["text"],
                    "file_type": file_type,
                    "file_name": file_name,
                    "page_number": chunk["page"],
                    "uploaded_by": uploaded_by
                }
            )
        )

    return points

async def process_single_file(
    file: UploadFile,
    visibility: Visibility,
    allowed_users: list[str],
    allowed_groups: list[str],
    current_user: dict
):
    
    username = current_user['username']
    
    file_path = None

    try:

        file_type = validate_file_type(file.filename)

        file_bytes = await file.read()

        if not file_bytes:

            raise HTTPException(
                status_code=400,
                detail="Uploaded file is empty",
            )

        file_hash = calculate_file_hash(file_bytes)

        existing_document = await check_duplicate_document(file_hash)

        if existing_document:

            return {
                "message": "Document already exists",
                "document_id": existing_document["document_id"],
            }

        file_path = save_uploaded_file(file.filename, file_bytes)

        logger.info(f"FILE SAVED: {file_path}")

        segments = await asyncio.to_thread(extract_text, file_path)

        logger.info("TEXT EXTRACTION COMPLETE")

        chunks = chunk_text(segments)

        if not chunks:

            raise HTTPException(
                status_code=400,
                detail="No text could be extracted",
            )

        logger.info(f"TOTAL CHUNKS: {len(chunks)}")

        embeddings, consumed_tokens = await asyncio.to_thread(
            generate_embeddings_with_usage, [c["text"] for c in chunks]
        )
        
        cost_usd = round(embedding_cost(consumed_tokens), 6)

        logger.info("EMBEDDINGS GENERATED")
        logger.info(f"TOKENS CONSUMED BY API: {consumed_tokens} | COST=${cost_usd:.6f}")

        if allowed_users:
            await validate_ids(users_collection, allowed_users, "user_id")
        if allowed_groups:
            await validate_ids(groups_collection, allowed_groups, "group_id")

        logger.info("IDS VALIDATED")    

        document_id = str(uuid.uuid4())

        qdrant_points = create_qdrant_points(
            document_id=document_id,
            file_type=file_type,
            chunks=chunks,
            embeddings=embeddings,
            file_name=file.filename,
            uploaded_by=username
        )


        mongo_documents = []

        for index, point in enumerate(qdrant_points):

            mongo_documents.append(
                {
                    "document_id": document_id,
                    "file_hash": file_hash,
                    "file_name": file.filename,
                    "file_type": file_type,
                    "chunk_index": index,
                    "text": chunks[index]["text"],
                    "page_number": chunks[index]["page"],
                    "qdrant_id": point.id,
                    "uploaded_by": username
                }
            )
        try:

            await document_meta.insert_one({
                "document_id": document_id,
                "file_name": file.filename,
                "file_type": file_type,
                "uploaded_by": username,
                "visibility": visibility.value,     
                "allowed_users": allowed_users,
                "allowed_groups": allowed_groups,
                "created_at": datetime.now(timezone.utc),
            })
        
        except DuplicateKeyError:
            raise HTTPException(
                status_code=500,
                detail="A unique identifier collision occurred. Please try uploading again."
            )


        qdrant.upsert(
            collection_name=COLLECTION_NAME,
            points=qdrant_points,
        )

        logger.info("QDRANT STORAGE COMPLETE")

        await documents_collection.insert_many(mongo_documents)

        logger.info("MONGODB STORAGE COMPLETE")
        
        

        await bm25_index.rebuild()

        await log_event(AuditAction.DOCUMENT_UPLOAD, actor_id=str(current_user["_id"]), actor_role=current_user.get("role"),
                target_type="document", target_id=document_id,
                metadata={"file_name": file.filename, "visibility": visibility.value,
                          "embedding_tokens": consumed_tokens, "cost_usd": cost_usd})

        return {
            "message": "Document uploaded successfully",
            "document_id": document_id,
            "chunks": len(chunks),
            "tokens_consumed": consumed_tokens,
            "cost_usd": cost_usd,
            "file_name": file.filename,
            "uploaded_by": username
        }

    except HTTPException as e:
        raise e

    except Exception as e:
        logger.exception("UPLOAD FAILED")

        raise HTTPException(
            status_code=500,
            detail=str(e),
        )

    finally:

        if file_path and file_path.exists():
            try:
                os.remove(file_path)

            except Exception:
                logger.warning("FAILED TO DELETE TEMP FILE")
    

@router.post("/upload")          # -> POST /documents/upload
async def upload_document(
    file: UploadFile = File(...),
    visibility: Visibility = Form(Visibility.RESTRICTED),
    allowed_users: list[str] = Form(default=[]),
    allowed_groups: list[str] = Form(default=[]),
    current_user: dict = Depends(require_admin),
):
    return await process_single_file(
        file, visibility, allowed_users, allowed_groups, current_user
    )

    
@router.post("/upload-multiple")
async def upload_multiple(
    files: list[UploadFile] = File(...),
    visibility: Visibility = Form(Visibility.RESTRICTED),
    allowed_users: list[str] = Form(default=[]),
    allowed_groups: list[str] = Form(default=[]),
    current_user = Depends(require_admin)
):
    
    result = []

    for file in files:
        try:
            
            res = await process_single_file(
                file, visibility, allowed_users, allowed_groups, current_user
            )

            result.append(res)
        
        except Exception as e:

            result.append({
                "file_name": file.filename,
                "error": str(e)
            })
    
    return {"results": result}
            

@router.get("")                  # -> GET /documents
async def list_documents(current_user = Depends(require_admin)):
    pipeline = [
        {
            "$group":{
                "_id": "$document_id",
                "file_name": {"$first": "$file_name"},
                "file_type": {"$first": "$file_type"},
                "uploaded_by": {"$first": "$uploaded_by"},
                "chunks": {"$sum": 1}
            }
        },
        {
            "$project": {
                "_id": 0,
                "document_id": "$_id",
                "file_name": 1,
                "file_type": 1,
                "uploaded_by": 1,
                "chunks": 1
            }
        }
    ]

    return await (await documents_collection.aggregate(pipeline)).to_list(length=None)

@router.delete("/{document_id}") # -> DELETE /documents/{document_id}
async def delete_document(document_id: str, current_user = Depends(require_admin)):

    meta_result = await document_meta.delete_one(
        {"document_id": document_id}
    )

    if meta_result.deleted_count == 0:
        raise HTTPException(
            status_code=404,
            detail="Document not found"
        )
    
    mongo_result = await documents_collection.delete_many(
        {"document_id": document_id}
    )
    
    qdrant.delete(
        collection_name=COLLECTION_NAME,
        points_selector=Filter(
            must = [
                FieldCondition(key="document_id", match=MatchValue(value=document_id))
            ]
        )
    )

    await bm25_index.rebuild()

    await log_event(AuditAction.DOCUMENT_DELETE, actor_id=str(current_user["_id"]), target_type="document", target_id=document_id)

    return {
        "message": "Document deleted successfully",
        "chunks_removed": mongo_result.deleted_count
    }


@router.get("/{document_id}/permissions")
async def get_permission(document_id: str, current_user = Depends(require_admin)):
    meta = await document_meta.find_one({"document_id": document_id}, {"_id": 0})

    if not meta:
        raise HTTPException(
            status_code=404,
            detail="Document not found"
        )
    
    return {
        "document_id": meta["document_id"],
        "visibility": meta["visibility"],
        "allowed_users": meta.get("allowed_users", []),
        "allowed_groups": meta.get("allowed_groups", [])
    }

@router.patch("/{document_id}/permissions")
async def set_permissions(
    document_id: str,
    payload: PermissionUpdate,
    current_user = Depends(require_admin)
):
    await validate_ids(users_collection, payload.allowed_users, "user_id")
    await validate_ids(groups_collection, payload.allowed_groups, "group_id")

    result = await document_meta.update_one(
        {"document_id": document_id},
        {
            "$set": {
                "visibility": payload.visibility.value,
                "allowed_users": payload.allowed_users,
                "allowed_groups": payload.allowed_groups
            }
        }
    )

    if result.matched_count == 0:
        raise HTTPException(
            status_code=404,
            detail="Document not found"
        )
    
    await log_event(AuditAction.PERMISSION_CHANGE, actor_id=str(current_user["_id"]), target_type="document", target_id=document_id,
                metadata={"visibility": payload.visibility.value, "allowed_users": payload.allowed_users, "allowed_groups": payload.allowed_groups})

    return {
        "message":"Permissions updated",
        "document_id": document_id
    }
