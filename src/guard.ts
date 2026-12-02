import type { IncomingMessage } from "http";
import type { Request, Response, NextFunction } from "express";

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** True when the request comes from this machine. */
export function isLoopback(req: IncomingMessage): boolean {
  const a = req.socket?.remoteAddress ?? "";
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
}

/** True when the Host header names this machine (localhost, 127.0.0.1, ::1). */
export function hostIsLocal(req: IncomingMessage): boolean {
  return LOCAL_HOSTNAMES.has(hostname(req.headers.host ?? "").toLowerCase());
}

function hostname(host: string): string {
  // "[::1]:4900" -> "[::1]", "localhost:4900" -> "localhost"
  if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
  return host.split(":")[0];
}

/**
 * Browser protections.
 *
 * - A request that carries an Origin header (every browser fetch, form post and
 *   WebSocket upgrade) must come from the page agentsee itself serves: Origin's
 *   host must equal the Host header. Hook scripts (curl) and MCP clients send no
 *   Origin and are unaffected. This stops a web page the user happens to open
 *   from posting to agentsee or reading its WebSocket stream.
 * - Without a token agentsee listens on localhost only, so the Host header must
 *   name localhost. This stops DNS rebinding, where an attacker's hostname
 *   resolves to 127.0.0.1 and Origin and Host would otherwise match.
 */
export function requestAllowed(req: IncomingMessage, tokenSet: boolean): boolean {
  const host = req.headers.host ?? "";
  if (!tokenSet && !hostIsLocal(req)) return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function createRequestGuard(tokenSet: boolean) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (requestAllowed(req, tokenSet)) {
      next();
      return;
    }
    res.status(403).json({ error: "forbidden origin" });
  };
}
