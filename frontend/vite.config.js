import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
// The FastAPI backend mounts its routers at the root (/auth, /chat, ...).
// In dev we proxy those prefixes to the API so the browser sees same-origin
// requests — that means no CORS preflight pain AND the httpOnly `access_token`
// cookie (Secure + SameSite=Lax) is sent and stored without issues.
const API_TARGET = process.env.VITE_API_TARGET || "http://localhost:8000";
const API_PREFIXES = [
    "/auth",
    "/chat",
    "/documents",
    "/groups",
    "/feedback",
    "/analytics",
];
export default defineConfig({
    plugins: [react()],
    resolve: {
        alias: {
            "@": fileURLToPath(new URL("./src", import.meta.url)),
        },
    },
    server: {
        port: 5173,
        proxy: Object.fromEntries(API_PREFIXES.map((p) => [
            p,
            { target: API_TARGET, changeOrigin: true, secure: false },
        ])),
    },
});
