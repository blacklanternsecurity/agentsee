// Security regression tests (GHSA-25jm-5pjg-2mpx). Run: npm test (builds first).
// Each suite starts dist/index.js with a temporary HOME, so the transcript roots and the token file are isolated.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";

const ENTRY = join(import.meta.dirname, "..", "dist", "index.js");
const line = (text) => JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] } }) + "\n";

function request(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve({ status: res.statusCode, body: data }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function startServer({ token } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "agentsee-test-"));
  const home = join(dir, "home");
  const proj = join(home, ".claude", "projects", "proj");
  mkdirSync(proj, { recursive: true });
  if (token) {
    mkdirSync(join(home, ".config", "agentsee"), { recursive: true });
    writeFileSync(join(home, ".config", "agentsee", "auth-token"), token);
  }
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [ENTRY], {
    env: { ...process.env, HOME: home, AGENTSEE_PORT: String(port), AGENTSEE_HOST: "127.0.0.1" },
    stdio: "ignore",
  });
  for (let i = 0; i < 80; i++) {
    try { await request(port, "/login"); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  return { dir, home, proj, port, stop: () => { child.kill(); rmSync(dir, { recursive: true, force: true }); } };
}

const hook = (s, agent, transcript, headers = {}) =>
  request(s.port, "/hook/pre", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ agent_id: agent, session_id: "s", tool_name: "Read", tool_input: {}, transcript_path: transcript }),
  });

// ---------------------------------------------------------------- no token (default, localhost)
let s;
before(async () => { s = await startServer(); });
after(() => s.stop());

test("transcript outside the roots is not tailed", async () => {
  const secret = join(s.dir, "secret.jsonl");
  writeFileSync(secret, line("outside"));
  await hook(s, "agent-out", secret);
  assert.equal((await request(s.port, "/agent/agent-out/history")).status, 404);
});

test("in-root symlink pointing outside is not tailed", async () => {
  const secret = join(s.dir, "secret2.jsonl");
  writeFileSync(secret, line("outside"));
  symlinkSync(secret, join(s.proj, "agent-link.jsonl"));
  await hook(s, "agent-link", join(s.proj, "agent-link.jsonl"));
  assert.equal((await request(s.port, "/agent/agent-link/history")).status, 404);
});

test("removing an agent never deletes a file outside the roots", async () => {
  const victim = join(s.dir, "victim.jsonl");
  writeFileSync(victim, line("victim"));
  await hook(s, "agent-victim", victim);
  await request(s.port, "/agent/agent-victim", { method: "DELETE" });
  assert.ok(existsSync(victim));
});

test("in-root transcript is tailed", async () => {
  const t = join(s.proj, "agent-legit.jsonl");
  writeFileSync(t, line("legit transcript line"));
  await hook(s, "agent-legit", t);
  const r = await request(s.port, "/agent/agent-legit/history");
  assert.equal(r.status, 200);
  assert.match(r.body, /legit transcript line/);
});

test("cross-site Origin is refused", async () => {
  const r = await hook(s, "agent-x", join(s.proj, "x.jsonl"), { Origin: "http://evil.example" });
  assert.equal(r.status, 403);
});

test("rebound Host is refused without a token", async () => {
  const r = await request(s.port, "/agent/status", {
    headers: { Host: `evil.example:${s.port}`, Origin: `http://evil.example:${s.port}` },
  });
  assert.equal(r.status, 403);
});

test("same-origin dashboard request is allowed", async () => {
  const r = await request(s.port, "/agent/status", {
    headers: { Host: `localhost:${s.port}`, Origin: `http://localhost:${s.port}` },
  });
  assert.equal(r.status, 200);
});

test("local hook without a token is allowed", async () => {
  assert.equal((await hook(s, "agent-local", join(s.proj, "local.jsonl"))).status, 200);
});

// ---------------------------------------------------------------- token set
test("token mode: rebound Host on loopback needs the token (DNS rebinding)", async () => {
  const t = await startServer({ token: "test-token-value" });
  try {
    const rebound = { Host: `evil.example:${t.port}`, Origin: `http://evil.example:${t.port}` };
    assert.equal((await hook(t, "a", join(t.proj, "a.jsonl"), rebound)).status, 401);
    assert.equal((await hook(t, "a", join(t.proj, "a.jsonl"))).status, 200, "local hook still works");
    assert.equal(
      (await hook(t, "a", join(t.proj, "a.jsonl"), { ...rebound, Authorization: "Bearer test-token-value" })).status,
      200,
      "Bearer token still works",
    );
  } finally {
    t.stop();
  }
});
