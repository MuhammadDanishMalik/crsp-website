#!/usr/bin/env bash
# One time: switches the MCP server on (docs/MCP.md). Run as root on the server AFTER the code with src/mcp is live:
#   bash /opt/crsp/deploy/mcp-setup.sh https://www.crspofficial.com
# Makes the read-only database user and three settings in /etc/crsp.env, then restarts the site. Safe to run again:
# it keeps the signing key (a new one would disconnect everybody) and gives the database user a new password.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
ENVFILE=/etc/crsp.env APP=/opt/crsp ORIGIN="${1:-}"
[[ "$ORIGIN" =~ ^https://[a-z0-9.-]+$ ]] || { echo "Give the public address, for example https://www.crspofficial.com (no slash at the end)"; exit 1; }
[ -f "$APP/deploy/mcp-readonly.sql" ] || { echo "The new code is not on this server yet."; exit 1; }
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=1)?0:1)' || { echo "Node.js 22.1 or newer is needed; this server has $(node -v)."; exit 1; }

# database name, host and port of the app; its password is never printed
read -r DBHOST DBPORT DBNAME < <(node -e '
const text = require("fs").readFileSync(process.argv[1], "utf8");
const get = (k) => { const m = text.match(new RegExp("^" + k + "=(.*)$", "m")); return m && m[1].trim().replace(/^"(.*)"$/, "$1").replace(/\\(.)/g, "$1"); };
const u = new URL(get("DATABASE_URL") || get("POSTGRES_URL"));
console.log(u.hostname, u.port || 5432, u.pathname.slice(1));' "$ENVFILE")
case "$DBHOST" in 127.0.0.1|localhost) ;; *) echo "The database is on $DBHOST, not on this server: run deploy/mcp-readonly.sql there by hand (docs/MCP.md)."; exit 1;; esac

PW=$(openssl rand -hex 24)
sudo -u postgres psql -p "$DBPORT" -d "$DBNAME" -v ON_ERROR_STOP=1 -q -1 -f - < "$APP/deploy/mcp-readonly.sql"
printf "alter role crsp_mcp_ro login password '%s';\n" "$PW" | sudo -u postgres psql -p "$DBPORT" -d "$DBNAME" -v ON_ERROR_STOP=1 -q

# the new user must see as many rows as there are
SEEN=$(printf 'select count(*) from public.menu_items;\nset role crsp_mcp_ro;\nselect count(*) from public.menu_items;\n' | sudo -u postgres psql -p "$DBPORT" -d "$DBNAME" -v ON_ERROR_STOP=1 -q -A -t | sort -u | wc -l)
[ "$SEEN" = 1 ] || { echo "The read-only user does not see all rows. Nothing was switched on."; exit 1; }

cp -p "$ENVFILE" "$ENVFILE.before-mcp"
put() { local t; t=$(mktemp); grep -v "^$1=" "$ENVFILE" > "$t" || true; printf '%s="%s"\n' "$1" "$2" >> "$t"; cat "$t" > "$ENVFILE"; rm -f "$t"; }
put MCP_PUBLIC_URL "$ORIGIN"
put MCP_DATABASE_URL "postgresql://crsp_mcp_ro:$PW@$DBHOST:$DBPORT/$DBNAME"
grep -q '^MCP_SIGNING_KEY=' "$ENVFILE" || put MCP_SIGNING_KEY "$(node "$APP/scripts/mcp-key.mjs")"
systemctl restart crsp
for _ in $(seq 1 20); do sleep 1; CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:3000/api/mcp || true); [ "$CODE" = 401 ] && break; done
[ "$CODE" = 401 ] && echo "The MCP server is on: $ORIGIN/api/mcp" || { echo "Expected 401 without a token, got $CODE. Look at: journalctl -u crsp -n 50"; exit 1; }
