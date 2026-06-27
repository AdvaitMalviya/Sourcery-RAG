"""Token pricing, per-query budget, and cost math for Gemini API usage.

All rates are USD **per 1,000,000 tokens** and are env-overridable. The defaults
below are best-known values — VERIFY them against Google's current Gemini pricing
page (https://ai.google.dev/gemini-api/docs/pricing) and override via .env if they
have changed. Keeping them here means a price correction is a one-line change.
"""

import os
from typing import NamedTuple


def _f(env: str, default: float) -> float:
    """Read a float from the environment, falling back to ``default``."""
    raw = os.getenv(env)
    if raw is None or raw.strip() == "":
        return default
    try:
        return float(raw)
    except ValueError:
        return default


# --- Rates (USD per 1M tokens) -------------------------------------------------
# models/gemini-2.5-flash-lite
LLM_INPUT_PER_1M = _f("GEMINI_FLASH_LITE_INPUT_PER_1M", 0.10)
LLM_OUTPUT_PER_1M = _f("GEMINI_FLASH_LITE_OUTPUT_PER_1M", 0.40)
# models/gemini-embedding-001 (input only)
EMBEDDING_PER_1M = _f("GEMINI_EMBEDDING_PER_1M", 0.15)

# --- Budget --------------------------------------------------------------------
# Max USD a single /chat/ask query may spend before it is hampered.
PER_QUERY_BUDGET_USD = _f("PER_QUERY_BUDGET_USD", 0.05)
# Output tokens assumed when projecting a generate call's cost before it runs
# (we can count input tokens exactly, but not output).
ASSUMED_OUTPUT_TOKENS = int(_f("ASSUMED_OUTPUT_TOKENS", 1024))

_PER_TOKEN = 1_000_000


class Usage(NamedTuple):
    """Split token usage for an LLM (generate_content) call."""

    input_tokens: int = 0
    output_tokens: int = 0

    def __add__(self, other: "Usage") -> "Usage":
        return Usage(
            self.input_tokens + other.input_tokens,
            self.output_tokens + other.output_tokens,
        )

    @property
    def total(self) -> int:
        return self.input_tokens + self.output_tokens


def llm_cost(usage: Usage) -> float:
    """USD cost of an LLM call from its split input/output token usage."""
    return (
        usage.input_tokens * LLM_INPUT_PER_1M
        + usage.output_tokens * LLM_OUTPUT_PER_1M
    ) / _PER_TOKEN


def embedding_cost(tokens: int) -> float:
    """USD cost of ``tokens`` embedding tokens (embeddings are input-only)."""
    return tokens * EMBEDDING_PER_1M / _PER_TOKEN


def total_cost(llm_usage: Usage, embedding_tokens: int) -> float:
    """Combined LLM + embedding cost in USD."""
    return llm_cost(llm_usage) + embedding_cost(embedding_tokens)
