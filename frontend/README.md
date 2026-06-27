# RAAGGGG Frontend

A React + Vite + TypeScript SPA for the RAAGGGG RAG backend. It covers every
endpoint, separates the **user** and **admin** experiences, and authenticates
with the backend's httpOnly cookie.

## Stack

- **React 18 + Vite + TypeScript**
- **Tailwind CSS** for styling
- **TanStack Query** for data fetching, caching, and mutations
- **React Router** for routing + role-based route guards
- **Recharts** for analytics charts, **lucide-react** for icons

## Running it

The backend (FastAPI) must be running first — by default on `http://localhost:8000`.

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

In dev, Vite **proxies** the API route prefixes (`/auth`, `/chat`, `/documents`,
`/groups`, `/feedback`, `/analytics`) to the backend. Because the browser then
sees same-origin requests, the `Secure` + `SameSite=Lax` auth cookie is sent and
stored without any CORS or cross-site headaches.

Point the proxy at a different backend with `VITE_API_TARGET`:

```bash
VITE_API_TARGET=http://localhost:9000 npm run dev
```

## Auth & security model

- Login/register hit `/auth/*`; the backend sets an **httpOnly** `access_token`
  cookie. The frontend never reads or stores the token in JS (that's the point of
  httpOnly — it's not exposed to XSS).
- Every request uses `credentials: "include"` so the cookie travels with it.
- On boot the app calls `GET /auth/me` to learn who you are and your role.
- **Route guards** (`src/auth/guards.tsx`): `RequireAuth` gates the app shell,
  `RequireAdmin` gates the `/admin/*` area, and `RedirectIfAuthed` bounces
  logged-in users away from login/register. These are UX guards — the backend
  still enforces `require_admin` on every privileged endpoint, so a user poking
  at admin routes directly just gets 403s.

## What's where

```
src/
  api/            Typed client, one object per route group
  auth/           AuthContext + route guards
  components/     Layout (role-aware sidebar) + reusable UI primitives
  hooks/          localStorage, chat-session memory, user/group directory
  lib/            fetch wrapper, shared types, formatting helpers
  pages/
    LoginPage, RegisterPage, ChatPage (user)
    chat/         Chat message + sources rendering
    admin/        Dashboard, Documents, Groups, Users, Analytics, AuditLogs
```

## Roles

- **User**: Chat only. Asks questions, sees source-grounded answers with cost /
  verification metadata, rates answers, and keeps a local history of their
  conversations.
- **Admin**: Everything above, plus Dashboard, Documents (upload + permissions),
  Groups, Users (role management), Analytics, and Audit Logs.

## Notes on the backend

Two small backend additions were needed to make the frontend whole (see the
project's git diff):

1. **CORS middleware** in `app/main.py` (`allow_credentials=True`, origins from
   the `CORS_ORIGINS` env var) — required for any cross-origin production setup.
2. **`GET /auth/users`** (admin) in `app/routes/auth.py` — so the admin UI can
   pick users by name when assigning roles, group membership, and per-document
   permissions, instead of pasting raw Mongo ObjectIds. `GET /auth/me` now also
   returns `user_id`.

The backend has no "list my sessions" endpoint, so the chat UI remembers a
user's session IDs in `localStorage` and reloads each conversation's full
history from `GET /chat/sessions/{id}` on demand.
