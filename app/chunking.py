from __future__ import annotations

from langchain_text_splitters import (
    RecursiveCharacterTextSplitter,
)
from sentence_transformers import CrossEncoder

CHUNK_SIZE = 1000
CHUNK_OVERLAP = 200

TEXT_SPLITTER = RecursiveCharacterTextSplitter(
    chunk_size=CHUNK_SIZE,
    chunk_overlap=CHUNK_OVERLAP,
    length_function=len,
    separators=[
        "\n\n",
        "\n",
        ". ",
        " ",
        "",
    ],
)


def chunk_text(segments: list[dict]) -> list[dict]:
    """
    Split page segments into chunks while preserving page metadata.

    Small pages (individually under CHUNK_SIZE) are merged with subsequent
    pages until the combined text is large enough to chunk meaningfully.
    Every chunk is attributed to the FIRST page in its merged group.

    Large pages (>= CHUNK_SIZE on their own) are always flushed immediately
    after any pending small-page buffer is flushed first.

    Returns a list of chunk dicts: [{"page": int|str|None, "text": str}, ...].
    """

    chunks: list[dict] = []

    buffer_text: str = ""
    buffer_page = None  # page value of the first segment in the current buffer

    def flush_buffer() -> None:
        nonlocal buffer_text, buffer_page
        if not buffer_text.strip():
            buffer_text = ""
            buffer_page = None
            return
        for sub in TEXT_SPLITTER.split_text(buffer_text):
            sub = sub.strip()
            if sub:
                chunks.append({"page": buffer_page, "text": sub})
        buffer_text = ""
        buffer_page = None

    for segment in segments:

        text = segment["text"].strip()

        if not text:
            continue

        # Start a new buffer group — record the first page
        if buffer_page is None:
            buffer_page = segment["page"]

        combined = buffer_text + "\n\n" + text if buffer_text else text

        if len(combined) >= CHUNK_SIZE:
            # Buffer is now large enough — flush and start fresh
            buffer_text = combined
            flush_buffer()
        else:
            # Keep accumulating
            buffer_text = combined

    # Flush any remaining content (e.g. a short document or trailing pages)
    flush_buffer()

    return chunks

MODEL_NAME = "cross-encoder/ms-marco-MiniLM-L-6-v2"

reranker = CrossEncoder(
    MODEL_NAME,
    model_kwargs={"cache_dir": "./models"}
)

def rerank_match(
    query: str,
    chunks: list[dict],
    top_n: int = 5
) -> list[dict]:
    
    if not chunks:
        return []
    
    pairs = [(query, chunk["text"]) for chunk in chunks]

    scores = reranker.predict(pairs)

    ranked = sorted(
        zip(chunks, scores),
        key = lambda x: x[1],
        reverse = True
    )

    # Keep the cross-encoder relevance score so callers can threshold on it.
    # (Note: the RRF "score" carried on each chunk is a fusion rank weight,
    # not a relevance measure.)
    return [
        {**chunk, "rerank_score": float(score)}
        for chunk, score in ranked[:top_n]
    ]