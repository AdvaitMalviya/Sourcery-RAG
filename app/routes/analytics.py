import asyncio
from datetime import datetime, timezone, timedelta

import numpy as np
from fastapi import APIRouter, Depends, Query

from app.audit import AuditAction, AuditStatus
from app.database import audit_logs_collection, feedback_collection
from app.dependencies import require_admin
from app.embeddings import generate_embeddings_with_usage

router = APIRouter(prefix="/analytics", tags=["Analytics"])

CHAT = AuditAction.CHAT.value
UPLOAD = AuditAction.DOCUMENT_UPLOAD.value
FAILURE = AuditStatus.FAILURE.value

def _window_start(days: int) -> datetime:
    return datetime.now(timezone.utc) - timedelta(days=days)


@router.get("/overview")
async def overview(
    days: int = Query(30, ge=1, le=365),
    _admin = Depends(require_admin)
):
    """Top-line dashboard numbers: one pass over chat events plus one feedback
    rollup."""

    start = _window_start(days)

    pipeline = [
        {
            "$match": {
                "action": CHAT,
                "timestamp": {"$gte": start}
            }
        },
        {
            "$group": {
                "_id": None,
                "total_chats": {"$sum" : 1},
                "unique_users": {"$addToSet": "$actor_id"},
                "avg_latency_ms": {
                    "$avg": {
                        "$cond": [
                            {"$eq": ["$metadata.result", "success"]},
                            "$metadata.latency_ms",
                            None
                        ]
                    }
                },
                "errors": {
                    "$sum": {
                        "$cond": [{"$eq": ["$status", FAILURE]}, 1, 0]
                    }
                },
                "no_access": {
                    "$sum": {
                        "$cond": [  {"$eq": ["$metadata.result", "no_access"]}, 1, 0]
                    }
                }
            }
        },
        {
            "$project": {
                "_id": 0,
                "total_chats": 1,
                "active_users": {"$size": "$unique_users"},
                "avg_latency_ms": {"$round": ["$avg_latency_ms", 2]},
                "errors": 1,
                "no_access": 1
            }
        }
    ]

    agg = await (await audit_logs_collection.aggregate(pipeline)).to_list(length=1)
    stats = agg[0] if agg else{
        "total_chats": 0,
        "active_users": 0,
        "avg_latency_ms": None,
        "errors": 0,
        "no_access": 0,
    }

    fb = await (await feedback_collection.aggregate([
        {"$match": {"created_at": {"$gte": start}}},
        {"$group": {"_id": "$rating", "count": {"$sum": 1}}}
    ])).to_list(length=None)

    counts = {row["_id"]: row["count"] for row in fb}
    up, down = counts.get("up", 0), counts.get("down", 0)
    total_fb = up + down

    stats["feedback"] = {
        "up": up,
        "down": down,
        "total": total_fb,
        "positive_ratio": round(up/ total_fb, 3) if total_fb else None
    }

    stats["window_days"] = days
    return stats


@router.get("/cost")
async def cost(
    days: int = Query(30, ge=1, le=365),
    _admin=Depends(require_admin),
):
    """Gemini API spend: per-action breakdown over the window plus all-time total.

    Sums ``metadata.cost_usd`` across chat queries and document uploads. Token
    totals use chat's ``total_tokens`` or upload's ``embedding_tokens``. Older
    audit docs without a cost field count as 0 (``$ifNull``)."""
    start = _window_start(days)
    actions = [CHAT, UPLOAD]

    def _pipeline(match: dict) -> list:
        return [
            {"$match": match},
            {
                "$group": {
                    "_id": "$action",
                    "count": {"$sum": 1},
                    "cost_usd": {"$sum": {"$ifNull": ["$metadata.cost_usd", 0]}},
                    "tokens": {
                        "$sum": {
                            "$ifNull": [
                                "$metadata.total_tokens",
                                {"$ifNull": ["$metadata.embedding_tokens", 0]},
                            ]
                        }
                    },
                }
            },
        ]

    windowed = await (await audit_logs_collection.aggregate(
        _pipeline({"action": {"$in": actions}, "timestamp": {"$gte": start}})
    )).to_list(length=None)

    all_time = await (await audit_logs_collection.aggregate(
        _pipeline({"action": {"$in": actions}})
    )).to_list(length=None)

    def _by_action(rows: list) -> dict:
        return {
            row["_id"]: {
                "count": row["count"],
                "cost_usd": round(row["cost_usd"], 6),
                "tokens": row["tokens"],
            }
            for row in rows
        }

    return {
        "window_days": days,
        "by_action": _by_action(windowed),
        "total_cost_usd": round(sum(r["cost_usd"] for r in windowed), 6),
        "all_time_cost_usd": round(sum(r["cost_usd"] for r in all_time), 6),
    }


@router.get("/usage-trends")
async def usage_trends(
    days: int = Query(30, ge=1, le=365),
    granularity: str = Query("day", pattern="^(day|week)$"),
    _admin = Depends(require_admin)
):
    """Chats / active users / errors bucketed by day or week (time series)."""
    start = _window_start(days)

    pipeline = [
        {
            "$match": {
                "action": CHAT,
                "timestamp": {"$gte": start}
            }
        },
        {
            "$group": {
                "_id": {"$dateTrunc": {"date": "$timestamp", "unit": granularity}},
                "chats": {"$sum": 1},
                "unique_users": {"$addToSet": "$actor_id"},
                "errors": {
                    "$sum": {"$cond": [{"$eq": ["$status", FAILURE]}, 1, 0]}
                }
            }
        },
        {
            "$project": {
                "_id": 0,
                "period": "$_id",
                "chats": 1,
                "active_users": {"$size": "$unique_users"},
                "errors": 1
            }
        },
        {
            "$sort": {"period": 1}
        }
    ]

    return await (await audit_logs_collection.aggregate(pipeline)).to_list(length=None)


def _cosine_matrix(embeddings: list[list[float]]) -> np.ndarray:
    mat = np.array(embeddings, dtype=np.float32)
    norms = np.linalg.norm(mat, axis=1, keepdims=True)
    normed = mat / np.maximum(norms, 1e-9)
    return normed @ normed.T


def _cluster_questions(items: list[dict], embeddings: list[list[float]], threshold: float) -> list[dict]:
    sim = _cosine_matrix(embeddings)
    assigned = [False] * len(items)
    clusters = []
    for i in range(len(items)):
        if assigned[i]:
            continue
        cluster = {"query": items[i]["query"], "count": items[i]["count"], "variants": [items[i]["query"]]}
        assigned[i] = True
        for j in range(i + 1, len(items)):
            if not assigned[j] and sim[i, j] >= threshold:
                cluster["count"] += items[j]["count"]
                cluster["variants"].append(items[j]["query"])
                assigned[j] = True
        clusters.append(cluster)
    return sorted(clusters, key=lambda c: c["count"], reverse=True)


@router.get("/top-questions")
async def top_questions(
    days: int = Query(30, ge=1, le=365),
    limit: int = Query(30, ge=1, le=365),
    cluster: bool = Query(False),
    similarity_threshold: float = Query(0.82, ge=0.5, le=0.99),
    _admin = Depends(require_admin)
):
    """Most frequent queries, normalized by lower()+trim().

    Pass cluster=true to merge semantically similar queries into groups.
    Each group reports the highest-count query as the representative, the
    combined count across variants, and the full list of variant strings.
    Adjust similarity_threshold (default 0.82) to control grouping tightness:
    lower (~0.70) for broader groups, higher (~0.90) for near-exact only.
    """
    start = _window_start(days)
    fetch_limit = min(limit * 3, 200) if cluster else limit

    pipeline = [
        {
            "$match": {
                "action": CHAT,
                "timestamp": {"$gte": start},
                "metadata.query": {"$exists": True, "$ne": ""}
            }
        },
        {
            "$group": {
                "_id": {"$toLower": {"$trim": {"input": "$metadata.query"}}},
                "count": {"$sum": 1}
            }
        },
        {"$sort": {"count": -1}},
        {"$limit": fetch_limit},
        {"$project": {"_id": 0, "query": "$_id", "count": 1}}
    ]

    raw = await (await audit_logs_collection.aggregate(pipeline)).to_list(length=None)

    if not cluster or not raw:
        return raw

    queries = [item["query"] for item in raw]
    embeddings, tokens_consumed = await asyncio.to_thread(generate_embeddings_with_usage, queries)
    return _cluster_questions(raw, embeddings, similarity_threshold)[:limit]


@router.get("/top-documents")
async def top_documents(
    days: int = Query(30, ge=1, le=365),
    limit: int = Query(10, ge=1, le=50),
    _admin=Depends(require_admin),
):
    """Most-retrieved documents, counted once per chat whose final reranked
    context used a chunk from that document. Joined to document_meta for the
    file name."""
    start = _window_start(days)
 
    pipeline = [
        {
            "$match": {
                "action": CHAT,
                "timestamp": {"$gte": start},
                "metadata.doc_ids": {"$exists": True, "$ne": []},
            }
        },
        {"$unwind": "$metadata.doc_ids"},
        {"$group": {"_id": "$metadata.doc_ids", "retrievals": {"$sum": 1}}},
        {"$sort": {"retrievals": -1}},
        {"$limit": limit},
        {
            "$lookup": {
                "from": "document_meta",
                "localField": "_id",
                "foreignField": "document_id",
                "as": "meta",
            }
        },
        {
            "$project": {
                "_id": 0,
                "document_id": "$_id",
                "retrievals": 1,
                "file_name": {"$arrayElemAt": ["$meta.file_name", 0]},
            }
        },
    ]
    return await (await audit_logs_collection.aggregate(pipeline)).to_list(length=None)
 
 
@router.get("/failed-queries")
async def failed_queries(
    days: int = Query(30, ge=1, le=365),
    limit: int = Query(20, ge=1, le=100),
    _admin=Depends(require_admin),
):
    """Count + most recent chat events that errored (status=failure)."""
    start = _window_start(days)
    match = {"action": CHAT, "status": FAILURE, "timestamp": {"$gte": start}}
 
    total = await audit_logs_collection.count_documents(match)
 
    recent = await (await audit_logs_collection.aggregate([
        {"$match": match},
        {"$sort": {"timestamp": -1}},
        {"$limit": limit},
        {
            "$project": {
                "_id": 0,
                "timestamp": 1,
                "actor_id": 1,
                "query": "$metadata.query",
                "error": "$metadata.error",
                "latency_ms": "$metadata.latency_ms",
            }
        },
    ])).to_list(length=limit)
 
    return {"total": total, "recent": recent, "window_days": days}


@router.get("/audit-logs")
async def audit_logs(
    days: int = Query(30, ge=1, le=365),
    action: str | None = Query(None),
    actor_id: str | None = Query(None),
    limit: int = Query(50, ge=1, le=500),
    skip: int = Query(0, ge=0),
    _admin=Depends(require_admin),
):
    """Paginated audit log viewer. Filter by action name and/or actor_id."""
    match: dict = {"timestamp": {"$gte": _window_start(days)}}

    if action:
        match["action"] = action
    if actor_id:
        match["actor_id"] = actor_id

    total = await audit_logs_collection.count_documents(match)

    logs = await audit_logs_collection.find(
        
        match,
        {"_id": 0, "timestamp": 1, "action": 1, "actor_id": 1,
         "actor_role": 1, "target_type": 1, "target_id": 1,
         "status": 1, "metadata": 1},
    ).sort("timestamp", -1).skip(skip).limit(limit).to_list(length=limit)

    return {"total": total, "skip": skip, "limit": limit, "logs": logs}
