import http from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import { Server, WebSocketTransport } from "colyseus";
import { ColosseumRoom } from "./rooms/ColosseumRoom.js";

const rawPort = Number(process.env.PORT);
const PORT = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 2567;
const HOST = process.env.HOST?.trim() || "0.0.0.0";
const rawCorsOrigin = process.env.CORS_ORIGIN?.trim();
const explicitOrigins =
  rawCorsOrigin && rawCorsOrigin !== "*"
    ? rawCorsOrigin
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
    : null;

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

app.use(
  cors(
    explicitOrigins && explicitOrigins.length > 0
      ? { origin: explicitOrigins, credentials: true }
      : { origin: "*", credentials: false }
  )
);

// Lightweight per-IP sliding-window rate limiter for HTTP endpoints
const HTTP_WINDOW_MS = 60_000;
const HTTP_MAX_REQUESTS = 180;
const httpBuckets = new Map<string, { count: number; resetAt: number }>();

app.use((req, res, next) => {
  const now = Date.now();
  const key = req.ip || "unknown";
  let bucket = httpBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + HTTP_WINDOW_MS };
    if (httpBuckets.size > 5000) {
      for (const [k, b] of httpBuckets) {
        if (now >= b.resetAt) httpBuckets.delete(k);
      }
    }
    httpBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > HTTP_MAX_REQUESTS) {
    res.status(429).json({ ok: false, error: "Too many requests" });
    return;
  }
  next();
});

app.use(express.json({ limit: "16kb" }));

app.get("/", (_req, res) => {
  res.json({
    ok: true,
    game: "sekiroslop",
    room: "colosseum",
    health: "/health",
  });
});

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    game: "sekiroslop",
    uptimeSec: Math.round(process.uptime()),
    timestamp: Date.now(),
  });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof SyntaxError && "status" in err && (err as { status?: number }).status === 400) {
    res.status(400).json({ ok: false, error: "Invalid JSON payload" });
    return;
  }
  console.error("[Colosseum Server] Unhandled HTTP error:", err);
  res.status(500).json({ ok: false, error: "Internal server error" });
});

const httpServer = http.createServer(app);

const gameServer = new Server({
  transport: new WebSocketTransport({
    server: httpServer,
    pingInterval: 10_000,
    pingMaxRetries: 3,
  }),
  gracefullyShutdown: true,
});

gameServer.define("colosseum", ColosseumRoom);

gameServer.onBeforeShutdown(() => {
  console.log("[Colosseum Server] Shutting down gracefully...");
});

gameServer.onShutdown(() => {
  console.log("[Colosseum Server] Shutdown complete.");
});

gameServer
  .listen(PORT, HOST)
  .then(() => {
    const displayHost = HOST === "0.0.0.0" ? "localhost" : HOST;
    console.log(`[Colosseum Server] Listening on ws://${HOST}:${PORT} (local: ws://${displayHost}:${PORT})`);
    console.log(`[Colosseum Server] Health check: http://${displayHost}:${PORT}/health`);
  })
  .catch((err) => {
    console.error("[Colosseum Server] Failed to start:", err);
    process.exit(1);
  });
