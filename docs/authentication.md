# Authentication

By default, agentsee binds to `127.0.0.1` with no authentication — only accessible from your local machine.

To access agentsee remotely (e.g. from a host machine into a VM, or over a network), generate an auth token. When a token is present, the server automatically binds to `0.0.0.0` and requires authentication on all routes.

## Generate a token

```bash
bash generate-token.sh
```

This creates a token at `~/.config/agentsee/auth-token` and prints it to the terminal. Restart the server to pick it up.

## How it works

| Token file | Bind address | Auth required |
|-----------|-------------|---------------|
| Absent | `127.0.0.1` | No |
| Present | `0.0.0.0` | Yes |

The `AGENTSEE_HOST` environment variable overrides the bind address if set.

## Browser access

When auth is enabled, navigating to the dashboard redirects you to a login page. Paste your token to log in. Sessions last 24 hours.

## API access

For API or curl access, use a Bearer token:

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" http://your-host:4900/agent/status
```

## Hook and MCP endpoints

`/hook/*` (agent hook callbacks) and `/mcp` (the MCP tool server used by Claude Code agents) skip the token only when the call comes from the same machine: from `127.0.0.1` or `::1`, with a `Host` header of `localhost`, `127.0.0.1` or `[::1]`. A local Claude Code setup needs no change.

When a token is set and agents run on another machine, they must send it:

- **Hooks:** set `AGENTSEE_TOKEN` in the agent's environment. The hook scripts send it as `Authorization: Bearer <token>`.
- **MCP:** add the header to the server entry in `.mcp.json`:

  ```json
  {
    "mcpServers": {
      "agentsee": {
        "type": "http",
        "url": "http://your-host:4900/mcp",
        "headers": { "Authorization": "Bearer YOUR_TOKEN" }
      }
    }
  }
  ```

Without the token, remote hook and MCP calls get `401`.

## Browser protections

Any request that carries an `Origin` header (browser fetches, form posts, WebSocket upgrades) must come from the page agentsee serves: the `Origin` host has to match the `Host` header, otherwise `403`. Without a token, the `Host` header must also name this machine, which blocks DNS rebinding.

## Remove authentication

Delete the token file and restart:

```bash
rm ~/.config/agentsee/auth-token
# restart agentsee — it will bind to 127.0.0.1 again
```
