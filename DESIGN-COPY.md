# Design copy of Financiere

A separate copy of the app for the redesign. Nothing here touches the live app (`C:\Users\Aditya\apps\financer`, http://127.0.0.1:3200).

| | Live | Design copy |
|---|---|---|
| Folder | `apps\financer` | `apps\financer-design` (git branch `design-v2`) |
| Address | http://127.0.0.1:3200 | http://127.0.0.1:3300 |
| Compose project | `financer` | `financer-design` |
| Images | `financer-api/web:local` | `financer-design-api/web:local` |
| Database volume | `financer_financer-db18` | `financer-design_financer-db18` (snapshot taken 2026-10-17 06:54) |
| Sign-in cookie | `fl_session` | `fl_session_design` |

Rebuild and restart after changes:

    docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build

Stop it (data kept): `docker compose -f deploy/docker-compose.yml --env-file deploy/.env stop`
Remove it completely (containers, images, data): `docker compose -f deploy/docker-compose.yml --env-file deploy/.env down -v --rmi local`

To adopt the redesign into the live app, merge branch `design-v2` changes (everything after the first commit) into `apps\financer`; the compose, port and cookie lines are the only parts specific to this copy.
