# Sourcery

> Ask questions, get answers grounded in **your** documents — with a citation, a self-check, and a live-web fallback when the docs come up short.

<p align="center">
  <img src="https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white" alt="FastAPI">
  <img src="https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white" alt="Python 3.12">
  <img src="https://img.shields.io/badge/Qdrant-vector_search-DC244C" alt="Qdrant">
  <img src="https://img.shields.io/badge/MongoDB-persistence-47A248?logo=mongodb&logoColor=white" alt="MongoDB">
  <img src="https://img.shields.io/badge/Redis-session_cache-DC382D?logo=redis&logoColor=white" alt="Redis">
  <img src="https://img.shields.io/badge/Gemini-LLM_%2B_embeddings-4285F4?logo=googlegemini&logoColor=white" alt="Gemini">
  <img src="https://img.shields.io/badge/endpoints-32-blue" alt="32 endpoints">
</p>

---

## What it is

**Sourcery** is a production-shaped **RAG (Retrieval-Augmented Generation)** backend. You upload documents — PDFs, Office files, images, even video — and it turns them into a searchable, permissioned knowledge base. Users then chat with that knowledge base in natural language, and every answer is **grounded in the source material**, checked by a verifier, and traceable back to the file it came from.

It exposes **32 REST endpoints** across **6 modules** (auth, chat, documents, groups, feedback, analytics) and ships with an admin dashboard's worth of analytics out of the box.

## How it helps you

- **Stop hunting through files.** Ask a question in plain English; Sourcery searches every document you're allowed to see and answers directly, citing the file and page.
- **Trust the answer.** An LLM verifier judges every answer before you see it. If it's weak, the system *automatically retries* with a refined query and a live web search — up to a hard cap.
- **Never makes things up silently.** Answers are grounded in retrieved context (or clearly-labelled web sources). Weak local matches trigger the web fallback instead of a confident guess.
- **Keeps secrets secret.** Documents are permissioned per-user and per-group. You can only ever retrieve from files you're allowed to see — enforced at search time, not just in the UI.
- **Costs are capped and visible.** Every query reports its exact token usage and USD cost, and a per-query budget stops runaway spend before it happens.
- **Remembers the conversation.** Follow-ups like *"find this again"* or *"summarize what we discussed"* resolve against chat history — short-term in Redis, durable in MongoDB.

---

## How it works

```mermaid
flowchart LR
    U[User question] --> P{Permission gate}
    P -->|no access & no web| Stop[Reply: no access]
    P -->|allowed| MQ[Multi-query rewrite\nhistory-aware]
    MQ --> V[Vector search\nQdrant]
    MQ --> B[BM25 search\nrank-bm25]
    V --> RRF[Reciprocal Rank Fusion]
    B --> RRF
    RRF --> RR[Cross-encoder rerank]
    RR --> G{Local context\nstrong enough?}
    G -->|weak / web on| W[Web search + scrape\nDuckDuckGo]
    G -->|strong| A
    W --> A[Answer\nGemini]
    A --> J{Verifier\nLLM judge}
    J -->|insufficient| MQ
    J -->|sufficient| Done[Answer + sources + cost]
```

**The retrieval pipeline** is hybrid and self-correcting:

1. **History-aware query rewrite** — a follow-up is rewritten into a standalone query (references like *"it" / "again"* resolved) and expanded into multiple search queries — in a single LLM call.
2. **Hybrid search** — dense **vector** search (Qdrant) *and* sparse **BM25** keyword search run in parallel, then merge via **Reciprocal Rank Fusion**.
3. **Rerank** — a cross-encoder (`ms-marco-MiniLM-L-6-v2`) reorders the fused results to the most relevant chunks.
4. **Web fallback** — if the top reranked score is below threshold (or web search is enabled), it queries DuckDuckGo, scrapes the pages, and folds the results into context. *Fails open* — a blocked page never breaks the request.
5. **Answer + verify** — Gemini answers from the assembled context; an LLM judge then checks the answer actually resolves the original question. If not, the judge's refined query feeds another attempt (web forced on), up to **3 attempts**.
6. **Budget guard** — before the expensive generation call, the pass projects its cost; if it would blow the per-query budget (default **$0.05**), it stops cleanly instead of paying.

**Conversational questions** (*"what did we discuss earlier?"*) skip retrieval entirely and answer straight from history — unless they also reference the documents, in which case the full pipeline runs.

---

## Security & access control

Sourcery is built so a user can **only ever see answers drawn from documents they're allowed to read** — enforced in the data layer, not just hidden in the UI.

| Area | How it's handled |
|---|---|
| **Authentication** | JWT issued on login, stored in an **http-only cookie** (`SameSite=Lax`, `Secure` configurable) so it's not readable by JavaScript. |
| **Passwords** | Hashed with **bcrypt** (passlib) — never stored or logged in plaintext. |
| **Roles** | Two roles, `user` and `admin`. Admin-only routes (uploads, permissions, groups, analytics, audit) are gated by a dependency, not by convention. |
| **Document permissions** | Each document is `public` or `restricted` with per-**user** and per-**group** allow-lists. |
| **Enforced at search time** | The permission gate resolves a user's accessible document ids and filters **both** vector and BM25 search — an unauthorized chunk can never reach the reranker or the LLM context, even though the BM25 index spans the whole corpus. |
| **Input validation** | Malformed/non-existent ids are rejected (400), file types are allow-listed, empty queries/files are refused. |
| **CORS** | Explicit origin allow-list (no `*` wildcard, since credentials are sent). |
| **Audit trail** | Every login, upload, chat, role/permission/group change is written to an append-only audit log (the basis of the analytics module). |
| **Cost guardrail** | A per-query USD budget halts a runaway request before the expensive generation call.

## Memory

Conversations are remembered at two tiers, so chat stays fast *and* durable:

| Tier | Store | Lifetime | Role |
|---|---|---|---|
| **Short-term** | **Redis** (`session:{id}`) | 30-minute TTL | Sub-millisecond reads of the recent turns on every follow-up; caches the last 50 messages. |
| **Long-term** | **MongoDB** | Permanent | The full, durable transcript — survives cache expiry and powers history, export, and feedback. |

On a cache miss, Sourcery reads the conversation from MongoDB and **warms Redis** automatically. The recent turns feed two things beyond just display:

- **History-aware retrieval** — a follow-up like *"find this again"* is rewritten into a standalone query before search, so references resolve to what they actually mean.
- **Conversational shortcut** — a question *about the conversation* (*"what did we discuss?"*) is answered straight from memory, skipping retrieval entirely (unless it also asks something of the documents).

---

## API reference

Base URL: `http://localhost:8000`. Auth is a **JWT in an http-only cookie**, set by `/auth/login`. Endpoints marked 🔒 require a valid session; 🛡️ require the **admin** role.

### 🔑 Authentication — `/auth` (6)

| Method | Path | Auth | What it does |
|---|---|---|---|
| `POST` | `/auth/register` | — | Create a user account (defaults to the `user` role). |
| `POST` | `/auth/login` | — | Verify credentials and set the auth cookie. |
| `POST` | `/auth/logout` | 🔒 | Clear the auth cookie. |
| `POST` | `/auth/set-role` | 🛡️ | Promote/demote a user (`user` ↔ `admin`). |
| `GET` | `/auth/me` | 🔒 | Return the current user's id, name, email, role. |
| `GET` | `/auth/users` | 🛡️ | List all users (for assigning roles, groups, permissions). |

### 💬 Chat — `/chat` (5)

| Method | Path | Auth | What it does |
|---|---|---|---|
| `POST` | `/chat/ask` | 🔒 | **The main endpoint.** Runs the full hybrid-RAG + verify loop and returns the answer, source matches, verification verdict, token usage and cost. |
| `GET` | `/chat/sessions` | 🔒 | List the current user's conversations (newest first) for the sidebar. |
| `GET` | `/chat/sessions/{session_id}` | 🔒 | Fetch a full conversation transcript. |
| `DELETE` | `/chat/sessions/{session_id}` | 🔒 | Delete a conversation (and drop its Redis cache). |
| `GET` | `/chat/export/{session_id}` | 🛡️ | Export a conversation as a PDF. |

### 📄 Documents — `/documents` (6)

| Method | Path | Auth | What it does |
|---|---|---|---|
| `POST` | `/documents/upload` | 🛡️ | Upload one file → extract text → chunk → embed → index in Qdrant + MongoDB. Returns chunk count, tokens, cost. |
| `POST` | `/documents/upload-multiple` | 🛡️ | Same as above for a batch; reports per-file success/error. |
| `GET` | `/documents` | 🛡️ | List all indexed documents with chunk counts. |
| `DELETE` | `/documents/{document_id}` | 🛡️ | Remove a document from Qdrant, MongoDB, and metadata; rebuild the BM25 index. |
| `GET` | `/documents/{document_id}/permissions` | 🛡️ | Read a document's visibility and allow-lists. |
| `PATCH` | `/documents/{document_id}/permissions` | 🛡️ | Set visibility (`public`/`restricted`) and allowed users/groups. |

**Supported file types:** PDF, DOCX, PPTX, XLSX/XLS, PNG/JPG/JPEG (OCR), and MP4/MOV/MKV/WEBM/AVI/M4V (transcribed with `faster-whisper`).

### 👥 Groups — `/groups` (6)

| Method | Path | Auth | What it does |
|---|---|---|---|
| `POST` | `/groups` | 🛡️ | Create a group. |
| `GET` | `/groups` | 🛡️ | List groups with member counts. |
| `GET` | `/groups/{group_id}` | 🛡️ | Group detail with full member list. |
| `POST` | `/groups/{group_id}/members` | 🛡️ | Add a user to a group. |
| `DELETE` | `/groups/{group_id}/members/{user_id}` | 🛡️ | Remove a user from a group. |
| `DELETE` | `/groups/{group_id}` | 🛡️ | Delete a group and detach it from any document allow-lists. |

### 👍 Feedback — `/feedback` (2)

| Method | Path | Auth | What it does |
|---|---|---|---|
| `POST` | `/feedback` | 🔒 | Record a thumbs up/down (with optional comment) on an assistant message. |
| `GET` | `/feedback` | 🛡️ | List recent feedback, optionally filtered by rating. |

### 📊 Analytics — `/analytics` (7)

| Method | Path | Auth | What it does |
|---|---|---|---|
| `GET` | `/analytics/overview` | 🛡️ | Top-line stats: total chats, active users, avg latency, errors, no-access, feedback ratio. |
| `GET` | `/analytics/cost` | 🛡️ | Gemini spend per action over a window, plus all-time total. |
| `GET` | `/analytics/usage-trends` | 🛡️ | Chats / active users / errors bucketed by day or week. |
| `GET` | `/analytics/top-questions` | 🛡️ | Most frequent queries; optional semantic clustering of near-duplicates. |
| `GET` | `/analytics/top-documents` | 🛡️ | Most-retrieved documents, joined to their file names. |
| `GET` | `/analytics/failed-queries` | 🛡️ | Count and most-recent errored chats. |
| `GET` | `/analytics/audit-logs` | 🛡️ | Paginated, filterable audit trail of every action. |

> Every meaningful action (login, upload, chat, permission change, …) is written to an **audit log**, which is what powers the analytics module.

---

## Quick start

### Prerequisites

- Python **3.12**
- Reachable **MongoDB**, **Redis**, and **Qdrant** instances
- A **Gemini API key** (`google-genai`)
- The **Tesseract** binary on `PATH` (for image OCR)

### Run

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

cp .env.example .env   # then fill in the values below
uvicorn app.main:app --reload   # serves on http://localhost:8000
```

Interactive API docs are then at **http://localhost:8000/docs**.

### Configuration (`.env`)

| Variable | Required | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | ✅ | Gemini LLM + embeddings. |
| `MONGO_URL` | ✅ | MongoDB connection string (documents, conversations, audit). |
| `QDRANT_URL` | ✅ | Qdrant endpoint (vector store). |
| `QDRANT_API_KEY` | ▢ | Qdrant auth, if your cluster needs it. |
| `REDIS_URL` | ✅ | Redis (short-term session cache). |
| `SECRET_KEY` | ✅ | JWT signing secret. |
| `CORS_ORIGINS` | ▢ | Comma-separated allowed origins (default: Vite dev server). |
| `COOKIE_SECURE` | ▢ | `true` to send the auth cookie over HTTPS only. |
| `TESSERACT_CMD` | ▢ | Path to the Tesseract binary if not on `PATH`. |
| `PER_QUERY_BUDGET_USD` | ▢ | Per-query cost cap (default `0.05`). |

### Smoke test

```bash
# 1) register + log in (save cookies)
curl -c cookies.txt -X POST localhost:8000/auth/register \
  -H 'content-type: application/json' \
  -d '{"username":"me","email":"me@example.com","password":"secret123"}'
curl -c cookies.txt -X POST localhost:8000/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"me@example.com","password":"secret123"}'

# 2) ask a question (web search on so it answers even with no docs yet)
curl -b cookies.txt -X POST localhost:8000/chat/ask \
  -H 'content-type: application/json' \
  -d '{"query":"What is reciprocal rank fusion?","limit":5,"enable_web_search":true}'
```

---

## Tech stack

| Layer | Choice |
|---|---|
| **API** | FastAPI + Uvicorn |
| **LLM** | Gemini 2.5 Flash (`google-genai`) |
| **Embeddings** | `gemini-embedding-001` (1000-char chunks, 200 overlap) |
| **Vector search** | Qdrant |
| **Keyword search** | `rank-bm25` (process-wide cached index) |
| **Rerank** | `sentence-transformers` cross-encoder (`ms-marco-MiniLM-L-6-v2`) |
| **Persistence** | MongoDB (documents, conversations, audit, feedback) |
| **Session cache** | Redis (30-min TTL) |
| **Web fallback** | DuckDuckGo (`ddgs`) + BeautifulSoup scrape |
| **Doc parsing** | PyMuPDF, python-docx, python-pptx, pandas, Tesseract OCR, faster-whisper |
| **Auth** | JWT (python-jose) in an http-only cookie, bcrypt password hashing |

---

## Project layout

```
app/
├── main.py            # FastAPI app + lifespan (index setup, BM25 build)
├── routes/            # the 6 endpoint modules (auth, chat, documents, groups, feedback, analytics)
├── search.py          # web-search fallback (DuckDuckGo + scrape)
├── bm25.py            # cached BM25 index + permissioned search
├── fusion.py          # reciprocal rank fusion
├── chunking.py        # text splitting + cross-encoder rerank
├── embeddings.py      # Gemini embeddings (batched)
├── llm.py             # multi-query, answer, verifier (Gemini)
├── parsers.py         # file → text extraction (PDF/Office/image/video)
├── access.py          # per-user/-group document permissions
├── audit.py           # audit logging
├── pricing.py         # token → USD cost + per-query budget
└── database.py        # Mongo / Qdrant / Redis clients
frontend/              # SPA client (separate README)
```
