# Public tables (no registration)

The cloud edition can host many tables for strangers: **the GM link is the account**. Turn it on per Worker:

| Setting | Where | Value |
|---|---|---|
| `ROOMS` | Worker variable | `1` |
| `ROOM_SECRET` | Worker **secret** | long random string (`openssl rand -hex 32`). Changing it invalidates every table link. |
| `ROOM_IDLE_DAYS` | Worker variable (optional) | days without use before a table is deleted, default `90` |
| `GM_KEY` | not needed | each table derives its own key |
| `FEEDBACK_KEY` | Worker **secret** (optional) | lets the maintainer read the end-of-part ratings `GET /api/feedback?key=…` and the anonymous usage numbers `GET /api/stats?key=…&days=30` (without it both are still collected) |
| `NOTIFY_URL` | Worker **secret** (optional) | instant notice for every new rating: an `https://ntfy.sh/<secret topic>` URL (phone app ntfy) or a Discord webhook URL. The maintainer page is `GET /stats?key=FEEDBACK_KEY` |
| `USAGE` | Worker variable (optional) | `0` turns the anonymous usage numbers off (PROTOCOL `/api/stats`) |

Build and deploy as usual (`npm run build:cloud` → `wrangler deploy --config dist-cloud/wrangler.jsonc`), with a
**public pack only** — never the private DCC pack on a public host.

How a stranger starts (no account, no e-mail):
1. Opens the site → **Start a new table** → gets the GM desk; the browser remembers the table, the start page lists it.
   The GM link (`/r/<id>/gm#k=<key>`) is the only key: copy it somewhere safe.
2. TV: opens `<site>/tv`, types the 4-digit code shown on the desk → the TV joins and is paired automatically.
3. Phones: scan the QR on the TV.
4. Backups: GM desk → Settings → Backups → **Auto-save to a folder** (Chrome/Edge). Pick the Google Drive / OneDrive /
   Dropbox folder of that computer and the backups reach the cloud without any login. *Restore from a file* brings
   a campaign into any table.

Limits (server/rooms.js `LIMITS`): 5 new tables per IP per day, 30 TV-code lookups per IP per 10 min, codes live
15 min. Made-up table ids are refused before any storage is touched (ids are signed with `ROOM_SECRET`).
Routes and details: `docs/PROTOCOL.md` §7 "Public tables".
