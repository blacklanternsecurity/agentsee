#!/usr/bin/env node
import express from "express";
import { createServer } from "http";
import { WebSocketServer } from "ws";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { existsSync } from "fs";
import { AgentStore } from "./state/agent-store.js";
import { createHookRouter } from "./hooks/receiver.js";
import { createMcpRouter } from "./mcp/server.js";
import { setupWsHandlers } from "./dashboard/ws-events.js";
import { TailerManager, createHistoryRouter } from "./tailer/manager.js";
import { loadToken, createAuthMiddleware, isAuthenticated } from "./auth.js";
import { createRequestGuard, requestAllowed } from "./guard.js";

const PORT = parseInt(process.env.AGENTSEE_PORT ?? "4900", 10);
const PROJECT_DIR = process.env.AGENTSEE_PROJECT_DIR ?? "";

const token = loadToken();
const auth = createAuthMiddleware(token);

// Bind to 0.0.0.0 when token is set (external access with auth),
// otherwise localhost only (no auth needed).
const HOST = process.env.AGENTSEE_HOST ?? (token ? "0.0.0.0" : "127.0.0.1");

const app = express();
// Reject cross-site browser requests and, without a token, non-localhost Host
// headers (DNS rebinding) before anything else runs. See guard.ts.
app.use(createRequestGuard(token !== null));
app.use(express.json());

// Login routes (before auth middleware). Form bodies are parsed for the login
// form only: hooks send JSON, and a global form parser let any web page post
// hook events cross-site.
app.get("/login", auth.loginPage);
app.post("/login", express.urlencoded({ extended: false }), auth.loginSubmit);

// Auth middleware (protects everything except /login and /hook/*)
app.use(auth.protect);

const server = createServer(app);
const wss = new WebSocketServer({
  server,
  // The WebSocket streams transcript contents: same origin checks as HTTP,
  // plus the token when one is set.
  verifyClient: ({ req }, cb) =>
    cb(requestAllowed(req, token !== null) && (!token || isAuthenticated(req, token))),
});

const store = new AgentStore();
const tailerManager = new TailerManager(store, wss, PROJECT_DIR);

// Hook receiver + agent management API
const hookRouter = createHookRouter(store, wss);

// Extend hook receiver: when a hook provides transcript_path, start a tailer
app.use((req, _res, next) => {
  // After hook processing, check if we should start a tailer
  const origJson = _res.json.bind(_res);
  _res.json = function (body: any) {
    // Start tailer for agents with transcript paths (from hook events)
    if (req.path === "/hook/pre" || req.path === "/hook/post") {
      const agentId = req.body?.agent_id ?? req.body?.session_id;
      const transcriptPath = req.body?.transcript_path;
      if (agentId && transcriptPath) {
        tailerManager.ensureTailer(agentId, transcriptPath).catch(() => {});
      }
    }
    return origJson(body);
  };
  next();
});
app.use(hookRouter);

// MCP server (Streamable HTTP transport)
app.use("/mcp", createMcpRouter(store, wss));

// History endpoint for chunked backward loading
app.use(createHistoryRouter(tailerManager));

// WebSocket handlers for dashboard clients (with tailer subscribe/unsubscribe)
setupWsHandlers(wss, store, tailerManager);

// Start agent discovery
tailerManager.startDiscovery();

// Health check
app.get("/health", (_req, res) => {
  res.json({ ok: true, agents: store.all().length });
});

// Serve dashboard static files
const __dirname = dirname(fileURLToPath(import.meta.url));
const dashboardDist = join(__dirname, "..", "dashboard", "dist");
if (existsSync(join(dashboardDist, "index.html"))) {
  app.use(express.static(dashboardDist));
  // SPA fallback — serve index.html for any unmatched GET
  app.get("*", (_req, res) => {
    res.sendFile(join(dashboardDist, "index.html"));
  });
  console.log(`  Dashboard:      http://localhost:${PORT}/ (${dashboardDist})`);
}

server.listen(PORT, HOST, () => {
  console.log(`agentsee listening on ${HOST}:${PORT}`);
  if (token) {
    console.log(`  Auth:           token loaded (external access enabled)`);
  } else {
    console.log(`  Auth:           none (localhost only)`);
  }
  console.log(`  Hook receiver:  http://localhost:${PORT}/hook/pre`);
  console.log(`  Agent status:   http://localhost:${PORT}/agent/status`);
  console.log(`  MCP server:     http://localhost:${PORT}/mcp`);
  console.log(`  History:        http://localhost:${PORT}/agent/:id/history`);
  console.log(`  WebSocket:      ws://localhost:${PORT}`);
  console.log(`  Project dir:    ${PROJECT_DIR || "(all projects)"}`);
});
