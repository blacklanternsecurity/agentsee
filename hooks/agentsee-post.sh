#!/usr/bin/env bash
# agentsee PostToolUse hook
# Fire-and-forget activity logging. Always exits 0.

INPUT=$(cat)
AGENTSEE_URL="${AGENTSEE_URL:-http://localhost:4900}"
# A remote agentsee (token set) requires the token; local calls do not.
AUTH=()
if [ -n "${AGENTSEE_TOKEN:-}" ]; then
  AUTH=(-H "Authorization: Bearer $AGENTSEE_TOKEN")
fi

echo "$INPUT" | curl -s -X POST \
  -H "Content-Type: application/json" "${AUTH[@]}" \
  -d @- \
  "$AGENTSEE_URL/hook/post" > /dev/null 2>&1 &

exit 0
