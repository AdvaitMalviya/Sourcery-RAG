import asyncio
import heapq

from rank_bm25 import BM25Okapi

from app.database import documents_collection


# Projection used to load chunks. Kept identical to the old query so the
# returned shape (and the filename -> file_name mapping) is unchanged.
_PROJECTION = {
    "text": 1,
    "document_id": 1,
    "chunk_index": 1,
    "file_name": 1,
    "page_number": 1,
}


def _build_index(docs: list[dict]) -> BM25Okapi | None:
    """CPU-bound: tokenize + construct the BM25 model.

    Runs inside a thread (via asyncio.to_thread) so it never blocks the
    event loop. Returns None for an empty corpus.
    """
    tokenized = [doc["text"].lower().split() for doc in docs]
    return BM25Okapi(tokenized) if tokenized else None


class BM25Index:
    """A process-wide, cached BM25 index over ALL chunks.

    Design notes
    ------------
    * Built once and reused across requests and sub-queries, instead of being
      rebuilt on every bm25_search call. The full Mongo read + tokenize +
      model build is the expensive part, and it only needs to happen when the
      corpus actually changes (document upload / delete).

    * Permissions are enforced at SCORE TIME, not by rebuilding a filtered
      corpus. The index covers every chunk; search() only ever emits results
      whose document_id is in the caller's allowed set. The security guarantee
      (unauthorized chunks never reach the output / LLM context) is preserved,
      and we stop paying a per-user rebuild.

    * `_index` holds a single (bm25, docs) tuple and is swapped atomically.
      Readers snapshot it with one attribute read, so a concurrent rebuild can
      never hand back a BM25 model paired with the wrong docs list. Reads are
      therefore lock-free; only (re)builds take the lock.
    """

    def __init__(self) -> None:
        self._index: tuple[BM25Okapi | None, list[dict]] | None = None
        self._lock = asyncio.Lock()

    async def _build_locked(self) -> None:
        docs = await documents_collection.find({}, _PROJECTION).to_list(length=None)
        bm25 = await asyncio.to_thread(_build_index, docs)
        # Atomic publish: a single attribute assignment.
        self._index = (bm25, docs)

    async def rebuild(self) -> None:
        """Force a full rebuild. Call on startup and whenever the corpus
        changes (document upload / delete)."""
        async with self._lock:
            await self._build_locked()

    async def ensure_built(self) -> None:
        """Build only if we've never built. Double-checked under the lock so a
        burst of concurrent first-requests triggers exactly one build."""
        if self._index is not None:
            return
        async with self._lock:
            if self._index is None:
                await self._build_locked()

    async def search(
        self,
        query: str,
        limit: int = 10,
        allowed_doc_ids: list[str] | None = None,
    ) -> list[dict]:
        await self.ensure_built()

        snapshot = self._index  # atomic read
        if snapshot is None:
            return []

        bm25, docs = snapshot
        if bm25 is None or not docs:
            return []

        query_tokens = query.lower().split()
        if not query_tokens:
            return []

        # None  -> admin / no filter (see everything)
        # [...] -> only these document_ids are visible
        # []    -> no accessible docs (web-search-only query); matches nothing
        allowed = None if allowed_doc_ids is None else set(allowed_doc_ids)

        def _score() -> list[dict]:
            scores = bm25.get_scores(query_tokens)

            if allowed is None:
                candidate_indices = range(len(scores))
            else:
                candidate_indices = (
                    i for i, doc in enumerate(docs) if doc["document_id"] in allowed
                )

            # O(n log limit) instead of fully sorting the corpus.
            top = heapq.nlargest(limit, candidate_indices, key=lambda i: scores[i])

            return [
                {
                    "score": float(scores[i]),
                    "text": docs[i]["text"],
                    "document_id": docs[i]["document_id"],
                    "chunk_index": docs[i]["chunk_index"],
                    "file_name": docs[i].get("file_name"),
                    "page_number": docs[i].get("page_number"),
                }
                for i in top
            ]

        # Scoring is CPU-bound -> keep it off the event loop so concurrent
        # sub-query searches don't serialize on / block the loop.
        return await asyncio.to_thread(_score)


# Process-wide singleton.
bm25_index = BM25Index()


async def bm25_search(
    query: str,
    limit: int = 10,
    allowed_doc_ids: list[str] | None = None,
) -> list[dict]:
    """Backwards-compatible wrapper.

    /ask already calls bm25_search(query=..., limit=..., allowed_doc_ids=...),
    so nothing in the handler needs to change.
    """
    return await bm25_index.search(query, limit=limit, allowed_doc_ids=allowed_doc_ids)