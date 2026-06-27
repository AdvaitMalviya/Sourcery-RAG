// Single source of truth for talking to the FastAPI backend.
//
// - `credentials: "include"` makes the browser send/store the httpOnly
//   `access_token` cookie. In dev the Vite proxy makes this same-origin; in
//   prod set VITE_API_BASE to the API origin (and ensure the cookie's SameSite
//   allows it).
// - Errors are normalized into `ApiError` so the UI can show FastAPI's
//   `detail` message consistently.

const API_BASE = (import.meta.env.VITE_API_BASE ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  status: number;
  detail: unknown;
  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

function extractDetail(body: unknown, fallback: string): string {
  if (typeof body === "string" && body) return body;
  if (body && typeof body === "object" && "detail" in body) {
    const d = (body as { detail: unknown }).detail;
    if (typeof d === "string") return d;
    // FastAPI validation errors come back as an array of {msg, loc}
    if (Array.isArray(d)) {
      return d
        .map((e) =>
          e && typeof e === "object" && "msg" in e
            ? String((e as { msg: unknown }).msg)
            : String(e)
        )
        .join("; ");
    }
  }
  return fallback;
}

interface RequestOptions {
  method?: string;
  body?: unknown; // JSON-serialized unless it's FormData
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
}

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  const url = `${API_BASE}${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null) params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

export async function apiRequest<T>(
  path: string,
  opts: RequestOptions = {}
): Promise<T> {
  const isForm = opts.body instanceof FormData;
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;

  if (opts.body !== undefined) {
    if (isForm) {
      body = opts.body as FormData;
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
  }

  let res: Response;
  try {
    res = await fetch(buildUrl(path, opts.query), {
      method: opts.method ?? "GET",
      credentials: "include",
      headers,
      body,
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "Network error — is the API reachable?", e);
  }

  // Some endpoints (PDF export) return binary.
  const contentType = res.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");
  const payload = isJson
    ? await res.json().catch(() => null)
    : await res.text().catch(() => null);

  if (!res.ok) {
    throw new ApiError(
      res.status,
      extractDetail(payload, `Request failed (${res.status})`),
      payload
    );
  }

  return payload as T;
}

/** Fetch a binary blob (used for PDF export). */
export async function apiBlob(path: string): Promise<Blob> {
  const res = await fetch(buildUrl(path), { credentials: "include" });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(
      res.status,
      extractDetail(body, `Request failed (${res.status})`),
      body
    );
  }
  return res.blob();
}
