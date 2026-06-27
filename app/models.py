from datetime import datetime
from typing import Annotated, Union
from pydantic import BaseModel, Field
from enum import Enum


class SearchRequest(BaseModel):
    query: str
    limit: Annotated[int, Field(ge=2, le=10)]
    session_id: str | None = None
    history_limit: Annotated[int, Field(ge=1, le=50)] = 10
    enable_web_search: bool = False


class MatchResult(BaseModel):
    score: float
    text: str
    document_id: str
    chunk_index: int
    file_name: str | None
    page_number: Union[int, str, None]
    # page_number is:
    #   int  — PDF page number (1-based) or PPTX slide number (1-based)
    #   str  — Excel sheet name
    #   None — image files or DOCX without hard page breaks


class AskResponse(BaseModel):
    query: str
    multi_query: list[str]
    answer: str
    matches: list[MatchResult]
    session_id: str
    # Agentic self-verification metadata.
    verified: bool = True            # did the judge accept the final answer?
    attempts: int = 1                # how many retrieve->answer->verify passes ran
    verification_reason: str = ""    # judge's one-line rationale
    # Token usage across the whole request (summed over every agentic attempt).
    embedding_tokens: int = 0        # tokens billed by the embedding API
    llm_input_tokens: int = 0        # prompt tokens across generate_content calls
    llm_output_tokens: int = 0       # output (incl. thinking) tokens across generate_content calls
    total_tokens: int = 0            # embedding + llm input + llm output
    # Cost + budget for this request.
    cost_usd: float = 0.0            # USD cost of this query (LLM + embeddings)
    budget_usd: float = 0.0          # the per-query budget limit applied
    budget_exceeded: bool = False    # True if the query was hampered by the budget gate


class ConversationMessage(BaseModel):
    role: str       # "user" or "assistant"
    content: str
    timestamp: datetime


class SessionHistoryResponse(BaseModel):
    session_id: str
    messages: list[ConversationMessage]
    created_at: datetime
    last_active: datetime

class Visibility(str, Enum):
    PUBLIC = "public"
    RESTRICTED = "restricted"

class PermissionUpdate(BaseModel):
    visibility: Visibility
    allowed_users: list[str] = []
    allowed_groups: list[str] = []

class Verdict(BaseModel):
    """Schema the judge model is constrained to emit (native structured output)."""

    sufficient: bool       # True if the answer fully addresses the query
    reason: str            # short explanation of the verdict
    refined_query: str     # an improved retrieval query to try if not sufficient

  