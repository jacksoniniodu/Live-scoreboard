# Courtside Live Scoreboard

[Open the live demo](https://courtside-scoreboard-ij.bonny-plume-4618.chatgpt.site/)

Create a basketball game, record baskets and send spectators a read-only link. The web app and Kotlin/Jetpack Compose Android app use the same scoring API. The Go server pushes score changes over WebSockets and keeps the score and event IDs on disk.

## Run the Go service

From the repository root with Docker and its Compose plugin installed:

```sh
docker compose up --build -d
```

Open http://localhost:8080. Create a game, open its spectator link in a second tab, then tap +1, +2 or +3 in the scorer. Only the scorer’s device receives the game’s write token. Spectators see the confirmed score and reconnect automatically after their connection drops.

Choose **End game** after all scorers have synced. Check the totals in the confirmation, then spectators will see the final result. **Reopen game** allows corrections. The game desk lists recent games saved in this browser. Press Cmd/Ctrl+K or use the search button for actions available in the current view.

The Compose configuration stores games in the named volume `games`. Restarting or updating the container preserves the volume. Run `docker compose down` to stop it. Deleting the volume deletes the saved games.

With Go 1.22 or later installed, you can also run the server directly:

```sh
cd server
go test ./...
go run .
```

## Deploy on a server

Build the root Dockerfile and run one instance with a persistent disk mounted at `/data`. The default HTTP port is 8080. Set `PORT` if your host assigns a different one. Set `DATA_DIR` if your disk mounts elsewhere. Health checks use `GET /health`. Configure the HTTPS reverse proxy to forward WebSocket upgrades to the service. For a Linux host running Compose, proxy to `127.0.0.1:8080`. Each process coordinates its own writes and subscribers, so keep the Go deployment at a single replica per data directory.

## Try offline scoring

Create the game while online. On Android, disconnect, add baskets, and reopen the app. The displayed total includes pending baskets. Reconnect with the scorer open to deliver them. Each basket keeps the same ID across retries. The browser scorer also queues taps in IndexedDB and shows the latest confirmed total with a pending count. Browser offline reload requires an initial online visit over HTTPS or localhost so the service worker can cache the UI. Keep the same browser profile to retain its scorer token.

## Android

Follow [the Android setup](android/README.md) to run or build the scorekeeper. A debug emulator can reach the local Go server at `http://10.0.2.2:8080`. A deployed Android release needs an HTTPS endpoint it can reach directly.

## API

| Method | Path | Use |
| --- | --- | --- |
| POST | /api/games | Send home and away team names. Returns the game snapshot plus a game-scoped bearer token. |
| GET | /api/games/{id} | Read the public snapshot and revision. |
| POST | /api/games/{id}/events | Send a bearer token and a JSON event with a unique id, team (home or away) and 1–3 points. |
| POST | /api/games/{id}/phase | Send the scorer token and the current revision with a boolean final flag. A stale revision returns HTTP 409. |
| GET (WebSocket) | /api/games/{id}/live | Receive the initial snapshot followed by confirmed score changes. |

Final games reject new baskets until reopened. Replaying the same event returns the current score. Reusing its ID with different scoring data returns HTTP 409. The service stores a hash of the write token and writes each game's snapshot and accepted event IDs together.
