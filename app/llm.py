import logging
import os

from google import genai
from dotenv import load_dotenv
from pydantic import BaseModel
from app.models import Verdict
from app.pricing import Usage

load_dotenv()

logger = logging.getLogger(__name__)

client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

model = "models/gemini-2.5-flash"


def _usage(response) -> Usage:
    """Split token usage for a ``generate_content`` call.

    The new ``google.genai`` SDK reports this on ``response.usage_metadata``.
    Output is derived as ``total - prompt`` so thinking/tool tokens (which are
    billed at the output rate) are counted as output. Returns zeros if the
    field is missing so callers can always sum safely.
    """
    meta = getattr(response, "usage_metadata", None)
    if not meta:
        return Usage()
    prompt_tokens = int(getattr(meta, "prompt_token_count", None) or 0)
    total_tokens = int(getattr(meta, "total_token_count", None) or 0)
    output_tokens = max(total_tokens - prompt_tokens, 0)
    return Usage(prompt_tokens, output_tokens)


def build_answer_prompt(
    context: str,
    query: str,
    history: list[dict] | None = None,
) -> str:
    """Builds the answer prompt. Exposed so callers can count its tokens
    (for budget pre-flight) without duplicating the prompt template."""

    history_text = ""
    if history:
        lines = []
        for msg in history:
            role = "User" if msg["role"] == "user" else "Assistant"
            lines.append(f"{role}: {msg['content']}")
        history_text = "\n".join(lines)

    return f"""
    You are a conversational assistant. Answer the Current Question.

    When the question is about the conversation itself (what was discussed,
    a follow-up, "you said", "earlier", "summarize our chat"), answer from the
    Conversation History and do NOT pull in unrelated document context.
    Use the Context (retrieved documents) only for factual lookups.

    Conversation History:
    {history_text or "(none yet)"}

    Context:
    {context}

    Current Question:
    {query}
    """


def count_prompt_tokens(prompt: str) -> int:
    """Counts input tokens for ``prompt`` against the LLM model (budget pre-flight)."""
    try:
        response = client.models.count_tokens(model=model, contents=prompt)
        return int(response.total_tokens or 0)
    except Exception as e:
        logger.warning(f"COUNT TOKENS FAILED: {e}")
        return 0


def generate_answer_with_usage(
    context: str,
    query: str,
    history: list[dict] | None = None,
) -> tuple[str, Usage]:
    """Generates the answer and returns ``(answer, usage)``."""

    prompt = build_answer_prompt(context, query, history)

    response = client.models.generate_content(
        model=model,
        contents=prompt,
    )

    return response.text, _usage(response)


def generate_multi_query_with_usage(
    query: str,
    history: list[dict] | None = None,
) -> tuple[list[str], Usage]:
    """Generates search queries and returns ``(queries, usage)``.

    When ``history`` is given, the query is first rewritten into a self-contained
    form so follow-ups like "find this again" / "tell me more about it" resolve
    their references against the conversation BEFORE retrieval and web search —
    otherwise the pronoun is searched verbatim. ``queries[0]`` is the resolved,
    standalone query; the rest are alternative phrasings.
    """

    history_text = ""
    if history:
        history_text = "\n".join(
            f"{'User' if m['role'] == 'user' else 'Assistant'}: {m['content']}"
            for m in history
        )

    if history_text:
        prompt = f"""
    Using the conversation history, rewrite the follow-up question into a single
    self-contained search query that resolves any references ("this", "that",
    "it", "again", "the same") to what they actually refer to. Then write 2
    alternative phrasings of that query.

    Return ONLY the queries, one per line, no numbering, no explanations.
    The FIRST line must be the self-contained query.

    Conversation history:
    {history_text}

    Follow-up question:
    {query}
    """
    else:
        prompt = f"""
    Generate 2 alternative search queries for the question below.

    Return ONLY the queries.
    One query per line.
    No numbering.
    No explanations.

    Question:
    {query}
    """

    try:

        response = client.models.generate_content(
            model=model,
            contents=prompt,
        )

        queries = [
            line.strip()
            for line in response.text.split("\n")
            if line.strip()
        ]

        # With history the model's first line is the resolved standalone query —
        # don't prepend the raw follow-up (it still contains the unresolved
        # reference). Without history, keep the original query as the primary.
        queries = (queries[:5] or [query]) if history_text else [query] + queries[:4]

        return list(dict.fromkeys(queries)), _usage(response)

    except Exception as e:

        print("MULTI QUERY ERROR:", e)

        return [query], Usage()


def verify_answer_with_usage(
    query: str,
    answer: str,
    context: str,
    history: list[dict] | None = None,
) -> tuple[dict, Usage]:
    """LLM-as-judge: does ``answer`` actually resolve ``query`` from ``context``?

    Returns ``(verdict, usage)`` where ``verdict`` is a dict with
    ``sufficient`` (bool), ``reason`` (str) and ``refined_query`` (str), and
    ``usage`` is the split token usage for the judge call (zeros if it
    failed). The model is constrained to the ``Verdict`` schema
    via the SDK's structured-output support, so no JSON parsing is needed.

    Fails *open* (``sufficient=True``) if the judge call fails, so a verifier
    outage never blocks an otherwise-usable answer.
    """

    history_text = (
        "\n".join(
            f"{'User' if m['role'] == 'user' else 'Assistant'}: {m['content']}"
            for m in history
        )
        if history
        else "(none)"
    )

    prompt = f"""
    You are a strict answer-verification judge for a retrieval-augmented system.

    Decide whether the ANSWER below genuinely and completely resolves the
    USER QUESTION, grounded in the provided CONTEXT or CONVERSATION HISTORY.

    A question about the conversation itself (what was discussed, a follow-up,
    "earlier", "you said") is legitimately answered from CONVERSATION HISTORY —
    do NOT mark such an answer insufficient just because it isn't in CONTEXT.

    Mark it as NOT sufficient if any of these are true:
    - The answer says it cannot find the information, is unsure, or apologizes.
    - The answer is empty, vague, or does not directly address the question.
    - The answer is contradicted by both the context and the conversation history.
    - The question has multiple parts and some are unanswered.

    If it is NOT sufficient, write a single improved search query
    (refined_query) that would retrieve better supporting evidence: expand
    abbreviations, add likely synonyms/keywords, and make it specific. If the
    answer IS sufficient, return an empty string for refined_query.

    Keep reason to one short sentence.

    USER QUESTION:
    {query}

    CONVERSATION HISTORY:
    {history_text}

    CONTEXT:
    {context}

    ANSWER:
    {answer}
    """

    try:
        response = client.models.generate_content(
            model=model,
            contents=prompt,
            config={
                "response_mime_type": "application/json",
                "response_schema": Verdict,
            },
        )

        verdict: Verdict = response.parsed  # typed, schema-validated by the SDK

        return {
            "sufficient": verdict.sufficient,
            "reason": verdict.reason.strip(),
            "refined_query": verdict.refined_query.strip(),
        }, _usage(response)

    except Exception as e:
        logger.warning(f"ANSWER VERIFICATION FAILED, failing open: {e}")
        return {"sufficient": True, "reason": "verifier unavailable", "refined_query": ""}, Usage()
