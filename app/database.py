import os

import redis.asyncio as aioredis
from pymongo import AsyncMongoClient
from qdrant_client import QdrantClient
from qdrant_client.models import Distance, VectorParams

from dotenv import load_dotenv

load_dotenv()

mongo_client = AsyncMongoClient(os.getenv("MONGO_URL"))

db = mongo_client["rag_db"]
documents_collection = db["documents"]
document_meta = db["document_meta"]
conversations_collection = db["conversations"]
users_collection = db["users"]
groups_collection = db["groups"]
audit_logs_collection = db["audit_logs"]
feedback_collection = db["feedback"]

redis_url = os.getenv("REDIS_URL")
if redis_url is None:
    raise ValueError("REDIS_URL is not set")

redis_client = aioredis.from_url(
    redis_url,
    decode_responses=True,
)

qdrant = QdrantClient(api_key=str(os.getenv("QDRANT_API_KEY")), url=str(os.getenv("QDRANT_URL")))

COLLECTION_NAME: str = os.environ["COLLECTION_NAME"]

existing = qdrant.collection_exists(COLLECTION_NAME)

if not existing:
    qdrant.create_collection(collection_name = COLLECTION_NAME, vectors_config = VectorParams(size = 768, distance = Distance.COSINE))