import asyncio
import json
import logging
import os
import re
import time
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer
from qdrant_client.models import FieldCondition, Filter, MatchAny, QueryRequest

from app.access import get_accessible_document_ids
from app.audit import AuditAction, AuditStatus, log_event
from app.bm25 import bm25_search
from app.chunking import rerank_match
from app.database import COLLECTION_NAME, conversations_collection, qdrant, redis_client
from app.dependencies import get_current_user, require_admin
from app.embeddings import generate_embeddings_with_usage
from app.fusion import reciprocal_rank_fusion
from app.llm import (
    build_answer_prompt,
    count_prompt_tokens,
    generate_answer_with_usage,
    generate_multi_query_with_usage,
    verify_answer_with_usage,
)
from app.models import AskResponse, SearchRequest, SessionHistoryResponse
from app.pricing import (
    ASSUMED_OUTPUT_TOKENS,
    PER_QUERY_BUDGET_USD,
    Usage,
    llm_cost,
    total_cost,
)
from app.roles import Role

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/chat", tags=["Chat"])

CONTEXT_CHUNK_COUNT = 20

# Cross-encoder (ms-marco-MiniLM-L-6-v2) logit below which local context is
# considered too weak to answer from -> trigger the web-search fallback.
RERANK_SCORE_THRESHOLD = 0.2

# Agentic self-correction: how many times the retrieve -> answer -> verify loop
# may run before returning the best answer it has. 1 = original behaviour.
MAX_AGENTIC_ATTEMPTS = 3

# Questions about the conversation itself are answered from history, not from
# documents — so we skip the whole retrieval pipeline (multi-query, embeddings,
# qdrant, BM25, rerank, web) and the agentic retries for them.
# ponytail: keyword heuristic, known ceiling — a doc question that happens to say
# "you said" will skip retrieval. Swap for an LLM classifier if that misfires.
_META_QUERY_RE = re.compile(
    r"\b(you said|we (discussed|talked|said|covered)|"
    r"(earlier|previous|last|above|before) (question|message|answer|response|reply)|"
    r"(summari[sz]e|recap|repeat) (our|this|the) (chat|conversation|discussion)|"
    r"what (did|were) we|what was my|conversation so far)\b",
    re.IGNORECASE,
)

# Hybrid intent: the question references the chat AND wants something from the
# documents (e.g. "you said X earlier, now find Y in the docs"). These must NOT
# be treated as meta — they still need retrieval. The answer prompt already
# carries history on the normal path, so a hybrid loses nothing by going there.
_DOC_INTENT_RE = re.compile(
    r"\b((document|doc|file|pdf|report|slide|spreadsheet)s?|"
    r"find|search|look ?(it )?up|according to)\b",
    re.IGNORECASE,
)


def _is_meta_query(query: str) -> bool:
    return bool(_META_QUERY_RE.search(query)) and not _DOC_INTENT_RE.search(query)


def _friendly_error(exc: Exception) -> str:
    """Map a noisy upstream exception to a short, user-facing message.

    Gemini (google-genai) raises APIError with an HTTP ``.code``; we key off
    that. The raw exception is still logged by the caller, so nothing is lost —
    this only controls what the user sees instead of e.g.
    ``503 UNAVAILABLE. {'error': {...}}``.
    """
    code = getattr(exc, "code", None)
    return {
        429: "The assistant is over capacity right now. Please wait a few seconds and try again.",
        500: "The assistant hit an internal error. Please try again.",
        503: "The assistant is temporarily unavailable. Please try again in a moment.",
        504: "The assistant took too long to respond. Please try again.",
    }.get(code, "Something went wrong while answering your question. Please try again.")


async def _retrieve_and_generate(
    *,
    search_query: str,
    request: SearchRequest,
    history: list[dict],
    allowed_doc_ids,
    qdrant_filter,
    force_web_search: bool,
    running_cost: float = 0.0,
    budget: float = PER_QUERY_BUDGET_USD,
) -> tuple[str, list[dict], list[str], str, int, Usage, bool]:
    """Run one full retrieval + generation pass for ``search_query``.

    This is the core RAG pipeline (multi-query -> hybrid search -> RRF ->
    rerank -> optional web fallback -> answer), factored out so the agentic
    loop can re-run it with a refined query. ``force_web_search`` bypasses the
    relevance gate and always augments with web results (used on retries).

    ``running_cost`` is the USD already spent on this query so far; before the
    (most expensive) answer-generation call this pass projects its cost and, if
    ``running_cost + projected`` would exceed ``budget``, skips generation and
    returns a budget message with ``budget_blocked=True``.

    Returns ``(answer, reranked_chunks, search_queries, context,
    embedding_tokens, llm_usage, budget_blocked)`` where the token figures cover
    only the API calls made in *this* pass (multi-query + embeddings + answer).
    """

    # Multi-query expansion for this attempt's query. With history, queries[0]
    # is the follow-up rewritten into a self-contained query (references like
    # "this"/"again" resolved) — use it for rerank + web instead of the raw text.
    search_queries, multi_query_usage = generate_multi_query_with_usage(
        search_query, history=history
    )
    resolved_query = search_queries[0] if search_queries else search_query
    logger.info(
        f"MULTIPLE QUERIES GENERATED: {len(search_queries)} | resolved={resolved_query!r}"
    )

    # --- Vector search ---
    query_embeddings, embedding_tokens = generate_embeddings_with_usage(search_queries)  # batch (1 API call)

    logger.info("EMBEDDINGS GENERATED")

    # One batched call (not N sequential ones) and off the event loop — the
    # sync qdrant client would otherwise block the loop once per sub-query.
    vector_responses = await asyncio.to_thread(
        qdrant.query_batch_points,
        collection_name=COLLECTION_NAME,
        requests=[
            QueryRequest(
                query=embedding,
                limit=max(request.limit * 2, 10),
                filter=qdrant_filter,
                with_payload=True,
            )
            for embedding in query_embeddings
        ],
    )

    vector_ranked_lists = []
    for response in vector_responses:
        current_results = []
        for point in response.points:
            current_results.append(
                {
                    "score": point.score,
                    "text": point.payload["text"],
                    "document_id": point.payload["document_id"],
                    "chunk_index": point.payload["chunk_index"],
                    "file_name": point.payload.get("file_name"),
                    "page_number": point.payload.get("page_number"),
                }
            )
        vector_ranked_lists.append(current_results)

    # --- BM25 search ---
    bm25_tasks = [
        bm25_search(
            query=q,
            limit=max(request.limit * 2, 10),
            allowed_doc_ids=allowed_doc_ids,
        )
        for q in search_queries
    ]
    bm25_ranked_lists = list(await asyncio.gather(*bm25_tasks))

    # --- Reciprocal rank fusion ---
    all_ranked_lists = vector_ranked_lists + bm25_ranked_lists
    matches = reciprocal_rank_fusion(all_ranked_lists)
    logger.info(f"RRF FUSED TO {len(matches)} UNIQUE CHUNKS")
    matches = matches[:30]

    # --- Rerank to the most relevant chunks ---
    reranked_chunks = rerank_match(
        query=resolved_query, chunks=matches, top_n=CONTEXT_CHUNK_COUNT
    )
    logger.info(f"RERANKED TO {len(reranked_chunks)} CHUNKS")

    context = "\n\n".join([chunk["text"] for chunk in reranked_chunks])

    # --- Web search fallback when local context is weak (or forced on retry) ---
    if request.enable_web_search or force_web_search:
        top_rerank_score = (
            reranked_chunks[0].get("rerank_score") if reranked_chunks else None
        )
        logger.info(
            f"WEB-SEARCH GATE: top_rerank_score={top_rerank_score} "
            f"threshold={RERANK_SCORE_THRESHOLD} force={force_web_search}"
        )

        if (
            force_web_search
            or top_rerank_score is None
            or top_rerank_score < RERANK_SCORE_THRESHOLD
        ):
            logger.info(
                f"Augmenting with web search (force={force_web_search}, "
                f"top rerank score={top_rerank_score})..."
            )
            from app.search import perform_web_search

            web_results = await perform_web_search(resolved_query)

            if web_results:
                context += "\n\n--- EXTERNAL WEB SEARCH RESULTS ---\n"
                for idx, res in enumerate(web_results):
                    context += f"Source ({res['url']}):\n{res['text']}\n\n"
                    reranked_chunks.append(
                        {
                            "score": 0.99,
                            "text": f"Information sourced from live web search: {res['title']}",
                            "document_id": f"web-{idx}",
                            "chunk_index": 0,
                            "file_name": res["url"],
                            "page_number": None,
                        }
                    )

    # --- Budget pre-flight: project the answer-generation cost before paying it ---
    # We can count the prompt's input tokens exactly; output is unknown, so assume
    # ASSUMED_OUTPUT_TOKENS as a conservative buffer.
    prompt = build_answer_prompt(context, search_query, history)
    projected_input = count_prompt_tokens(prompt)
    projected_cost = llm_cost(Usage(projected_input, ASSUMED_OUTPUT_TOKENS))

    reranked_chunks = sorted(reranked_chunks, key=lambda x: x["score"], reverse=True)

    if running_cost + projected_cost > budget:
        logger.warning(
            f"BUDGET PRE-FLIGHT BLOCK: running=${running_cost:.6f} + "
            f"projected=${projected_cost:.6f} > budget=${budget:.6f} — skipping generation"
        )
        answer = (
            "This query was stopped before answering because it would exceed the "
            f"per-query cost budget of ${budget:.4f}."
        )
        # Only multi-query + embeddings were actually billed this pass.
        return (
            answer,
            reranked_chunks,
            search_queries,
            context,
            embedding_tokens,
            multi_query_usage,
            True,
        )

    answer, answer_usage = generate_answer_with_usage(
        context=context, query=search_query, history=history
    )

    llm_usage = multi_query_usage + answer_usage

    return answer, reranked_chunks, search_queries, context, embedding_tokens, llm_usage, False


@router.post("/ask", response_model=AskResponse)
async def ask_question(
    request: SearchRequest,
    current_user=Depends(get_current_user),
):
    startTime = time.perf_counter()
    query = ""
    session_id = request.session_id

    try:
        query = request.query.strip()

        if not query:
            raise HTTPException(status_code=400, detail="Query cannot be empty")

        """
        Finding Session in Redis and if Not foun searches in MongoDB
        """

        # Resolve session — create new if not provided
        session_id = request.session_id or str(uuid.uuid4())
        now = datetime.now(timezone.utc)
        redis_key = f"session:{session_id}"

        # Short-term: try Redis first (sub-millisecond, TTL-managed)
        cached = await redis_client.lrange(redis_key, 0, -1)

        if cached:
            all_cached = [json.loads(m) for m in cached]
            history = all_cached[-request.history_limit:]
        else:
            # Cache miss — fetch from MongoDB and warm Redis
            session = await conversations_collection.find_one({"session_id": session_id})

            if session and session.get("messages"):
                recent = session["messages"][-50:]  # cache last 50 in Redis
                pipeline = redis_client.pipeline()
                for msg in recent:
                    msg_copy = {
                        "role": msg["role"],
                        "content": msg["content"],
                        "timestamp": msg["timestamp"].isoformat()
                        if isinstance(msg["timestamp"], datetime)
                        else str(msg["timestamp"]),
                    }
                    pipeline.rpush(redis_key, json.dumps(msg_copy))
                pipeline.expire(redis_key, 1800)
                await pipeline.execute()
                history = recent[-request.history_limit:]
            else:
                history = []

        logger.info(f"SESSION: {session_id} | HISTORY MESSAGES: {len(history)}")

        """
        Permission Gate
        """

        allowed_doc_ids = await get_accessible_document_ids(current_user)

        # No accessible docs: still answer from the web if the user enabled it;
        # the empty allow-list flows safely through retrieval (matches nothing).
        if allowed_doc_ids is not None and not allowed_doc_ids and not request.enable_web_search:
            await log_event(
                AuditAction.CHAT,
                actor_id=str(current_user["_id"]),
                actor_role=current_user.get("role"),
                target_type="session",
                target_id=session_id,
                metadata={
                    "query": query,
                    "latency_ms": round((time.perf_counter() - startTime) * 1000, 2),
                    "doc_ids": [],
                    "result": "no_access",
                },
            )

            return {
                "query": query,
                "multi_query": [query],
                "answer": "You don't have access to any documents that can answer this question.",
                "matches": [],
                "session_id": session_id,
            }

        qdrant_filter = None
        if allowed_doc_ids is not None:
            qdrant_filter = Filter(
                must=[FieldCondition(key="document_id", match=MatchAny(any=allowed_doc_ids))]
            )

        """
        Agentic retrieve -> answer -> verify loop.

        Each attempt runs the full hybrid-search + generation pipeline, then an
        LLM judge checks whether the answer actually fulfils the *original*
        query. If it doesn't, the judge's refined query feeds the next attempt
        (with web search forced on), up to MAX_AGENTIC_ATTEMPTS.
        """

        current_query = query  # the query used for *this* attempt's retrieval
        answer = ""
        reranked_chunks: list[dict] = []
        search_queries = [query]
        context = ""
        verdict = {"sufficient": False, "reason": "", "refined_query": ""}
        attempts = 0

        # Accumulate API token usage + cost across every agentic attempt.
        embedding_tokens = 0
        llm_usage = Usage()
        budget = PER_QUERY_BUDGET_USD
        budget_exceeded = False

        # --- Conversational shortcut: answer from history, skip retrieval ---
        meta_query = bool(history) and _is_meta_query(query)

        if meta_query:
            logger.info("META QUERY — answering from history, skipping retrieval")
            answer, answer_usage = generate_answer_with_usage(
                context="", query=query, history=history
            )
            llm_usage += answer_usage
            verdict = {
                "sufficient": True,
                "reason": "answered from conversation history",
                "refined_query": "",
            }
            attempts = 1

        for attempt in range(1, MAX_AGENTIC_ATTEMPTS + 1) if not meta_query else range(0):
            attempts = attempt

            # --- Running budget cap: stop escalating once we've spent the budget ---
            running_cost = total_cost(llm_usage, embedding_tokens)
            if running_cost >= budget:
                logger.warning(
                    f"BUDGET CAP HIT before attempt {attempt}: "
                    f"spent=${running_cost:.6f} >= budget=${budget:.6f} — stopping retries"
                )
                budget_exceeded = True
                attempts = attempt - 1  # this attempt never ran
                break

            logger.info(
                f"AGENTIC ATTEMPT {attempt}/{MAX_AGENTIC_ATTEMPTS} | "
                f"query={current_query!r} | spent=${running_cost:.6f}"
            )

            (
                answer,
                reranked_chunks,
                search_queries,
                context,
                attempt_embedding_tokens,
                attempt_llm_usage,
                budget_blocked,
            ) = await _retrieve_and_generate(
                search_query=current_query,
                request=request,
                history=history,
                allowed_doc_ids=allowed_doc_ids,
                qdrant_filter=qdrant_filter,
                # Escalate to web search on every retry, regardless of the gate.
                force_web_search=(attempt > 1),
                running_cost=running_cost,
                budget=budget,
            )

            embedding_tokens += attempt_embedding_tokens
            llm_usage += attempt_llm_usage

            # Pre-flight blocked generation this pass — stop, don't retry.
            if budget_blocked:
                budget_exceeded = True
                break

            # Verify against the ORIGINAL user query, not the refined one.
            verdict, verify_usage = verify_answer_with_usage(
                query=query, answer=answer, context=context, history=history
            )
            llm_usage += verify_usage
            logger.info(
                f"VERIFICATION: sufficient={verdict['sufficient']} "
                f"reason={verdict['reason']!r}"
            )

            if verdict["sufficient"]:
                break

            # Not good enough — retry with the judge's refined query if it gave
            # us one, otherwise fall back to the original query.
            if attempt < MAX_AGENTIC_ATTEMPTS:
                current_query = verdict.get("refined_query") or query
                logger.info(f"RETRYING WITH REFINED QUERY: {current_query!r}")

        """
        Saving Conversation in Redis With a TTL (Short-Term)
        """

        # Redis — short-term cache (fast write, TTL refreshed)
        new_redis_messages = [
            {"role": "user", "content": query, "timestamp": now.isoformat()},
            {"role": "assistant", "content": answer, "timestamp": now.isoformat()},
        ]

        pipeline = redis_client.pipeline()
        for msg in new_redis_messages:
            pipeline.rpush(redis_key, json.dumps(msg))
        pipeline.expire(redis_key, 1800)
        await pipeline.execute()

        """
        Saving Conversation in MongoDB (Long-Term)
        """

        # MongoDB — long-term store (durable, full history)
        new_mongo_messages = [
            {"role": "user", "content": query, "timestamp": now},
            {"role": "assistant", "content": answer, "timestamp": now},
        ]

        await conversations_collection.update_one(
            {"session_id": session_id},
            {
                "$push": {"messages": {"$each": new_mongo_messages}},
                "$set": {"last_active": now},
                "$setOnInsert": {
                    "created_at": now,
                    "user_id": str(current_user["_id"]),
                },
            },
            upsert=True,
        )

        logger.info("CONVERSATION SAVED TO REDIS + MONGODB")

        retrieved_doc_ids = list({c["document_id"] for c in reranked_chunks})

        total_tokens = embedding_tokens + llm_usage.total
        cost_usd = round(total_cost(llm_usage, embedding_tokens), 6)
        logger.info(
            f"TOKENS CONSUMED BY API: embedding={embedding_tokens} "
            f"llm_in={llm_usage.input_tokens} llm_out={llm_usage.output_tokens} "
            f"total={total_tokens} | COST=${cost_usd:.6f} "
            f"budget=${budget:.6f} exceeded={budget_exceeded}"
        )

        await log_event(
            AuditAction.CHAT,
            actor_id=str(current_user["_id"]),
            actor_role=current_user.get("role"),
            target_type="session",
            target_id=session_id,
            metadata={
                "query": query,
                "latency_ms": round((time.perf_counter() - startTime) * 1000, 2),
                "doc_ids": retrieved_doc_ids,
                "result": "success",
                "agentic_attempts": attempts,
                "verified": verdict["sufficient"],
                "embedding_tokens": embedding_tokens,
                "llm_input_tokens": llm_usage.input_tokens,
                "llm_output_tokens": llm_usage.output_tokens,
                "total_tokens": total_tokens,
                "cost_usd": cost_usd,
                "budget_exceeded": budget_exceeded,
            },
        )

        return {
            "query": query,
            "multi_query": search_queries,
            "answer": answer,
            "matches": reranked_chunks[: request.limit],
            "session_id": session_id,
            "verified": verdict["sufficient"],
            "attempts": attempts,
            "verification_reason": verdict["reason"],
            "embedding_tokens": embedding_tokens,
            "llm_input_tokens": llm_usage.input_tokens,
            "llm_output_tokens": llm_usage.output_tokens,
            "total_tokens": total_tokens,
            "cost_usd": cost_usd,
            "budget_usd": budget,
            "budget_exceeded": budget_exceeded,
        }

    except HTTPException as e:
        raise e

    except Exception as e:
        logger.exception("QUESTION ANSWERING FAILED")

        await log_event(
            AuditAction.CHAT,
            actor_id=str(current_user["_id"]),
            actor_role=current_user.get("role"),
            target_type="session_id",
            target_id=session_id,
            status=AuditStatus.FAILURE,
            metadata={
                "query": query,
                "latency_ms": round((time.perf_counter() - startTime) * 1000, 2),
                "result": "error",
                "error": str(e),
            },
        )

        raise HTTPException(status_code=500, detail=_friendly_error(e))


@router.get("/sessions")
async def list_sessions(current_user=Depends(get_current_user)) -> list[dict]:
    """The current user's conversations (newest first) for the chat sidebar.

    Server-driven so a session belongs to the user who created it — replaces the
    old client-only localStorage list, which leaked across users sharing the
    ``anon`` bucket. Admins see only their own here; cross-user inspection still
    goes through the audit/analytics views.
    """
    cursor = (
        conversations_collection.find(
            {"user_id": str(current_user["_id"])},
            # First message = the user's opening question -> session title.
            {"session_id": 1, "messages": {"$slice": 1}, "last_active": 1, "created_at": 1},
        )
        .sort("last_active", -1)
    )

    sessions = []
    async for s in cursor:
        first = (s.get("messages") or [{}])[0]
        sessions.append(
            {
                "session_id": s["session_id"],
                "title": (first.get("content") or "New conversation")[:60],
                "last_active": s.get("last_active") or s.get("created_at"),
            }
        )
    return sessions


@router.delete("/sessions/{session_id}")
async def delete_session(
    session_id: str,
    current_user=Depends(get_current_user),
) -> dict:
    session = await conversations_collection.find_one(
        {"session_id": session_id}, {"user_id": 1}
    )

    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    if current_user.get("role") != Role.ADMIN.value:
        if session.get("user_id") != str(current_user["_id"]):
            raise HTTPException(status_code=403, detail="Not authorized to delete this session")

    await conversations_collection.delete_one({"session_id": session_id})
    await redis_client.delete(f"session:{session_id}")  # drop the short-term cache too

    return {"message": "Session deleted"}


@router.get("/sessions/{session_id}", response_model=SessionHistoryResponse)
async def get_session(
    session_id: str,
    current_user=Depends(get_current_user),
):
    session = await conversations_collection.find_one({"session_id": session_id})

    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    if current_user.get("role") != Role.ADMIN.value:
        if session.get("user_id") != str(current_user["_id"]):
            raise HTTPException(status_code=403, detail="Not authorized to view this session")

    return {
        "session_id": session["session_id"],
        "messages": session["messages"],
        "created_at": session["created_at"],
        "last_active": session["last_active"],
    }


@router.get("/export/{session_id}")
async def get_pdf(
    session_id: str,
    current_user=Depends(require_admin),
):
    conversation = await conversations_collection.find_one({"session_id": session_id})

    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")

    os.makedirs("exports", exist_ok=True)

    pdf_path = f"exports/{session_id}.pdf"

    doc = SimpleDocTemplate(pdf_path)
    styles = getSampleStyleSheet()
    elements = []

    elements.append(Paragraph("RAG Conversation Export", styles["Title"]))
    elements.append(Paragraph(f"Session ID: {session_id}", styles["Normal"]))
    elements.append(Spacer(1, 20))

    for message in conversation["messages"]:
        role = message["role"].upper()
        content = message["content"]
        timestamp = message.get("timestamp", "")
        elements.append(Paragraph(f"{role} ({timestamp})", styles["Heading3"]))
        elements.append(Paragraph(content, styles["BodyText"]))
        elements.append(Spacer(1, 10))

    doc.build(elements)

    return FileResponse(
        path=pdf_path,
        media_type="application/pdf",
        filename=f"conversation_{session_id}.pdf",
    )
