import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.audit import ensure_indexes
from app.bm25 import bm25_index
from qdrant_client.models import PayloadSchemaType

from app.database import COLLECTION_NAME, document_meta, qdrant
from app.routes import api_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s",
)

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await ensure_indexes()
    qdrant.create_payload_index(COLLECTION_NAME, field_name="document_id", field_schema=PayloadSchemaType.KEYWORD)
    await document_meta.create_index("document_id", unique=True)
    await bm25_index.rebuild()
    yield


app = FastAPI(title="RAG API", version="1.0.1", lifespan=lifespan)

# CORS — the SPA frontend runs on a different origin in dev (Vite on :5173) and
# may in prod too. Auth is a cookie, so allow_credentials must be True, which
# means we cannot use the "*" wildcard for origins — list them explicitly via
# the CORS_ORIGINS env var (comma-separated).
_default_origins = "http://localhost:5173,http://127.0.0.1:5173"
cors_origins = [
    o.strip()
    for o in os.getenv("CORS_ORIGINS", _default_origins).split(",")
    if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router)
