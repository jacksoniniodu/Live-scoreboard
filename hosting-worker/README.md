# Courtside hosted backend

The Cloudflare Worker serves the same web client and scoring API as the Go service. Games and immutable scoring events are stored in D1. A game-scoped token authorizes writes. A unique (game ID, event ID) prevents duplicate points when offline devices retry a score. Spectator WebSockets check for updated totals every two seconds; the browser reconnects when a connection rotates.

From this directory, run `node --test test.mjs` with Node.js 24, then `node build.mjs` to create `dist/server/index.js`. Apply the D1 migrations in order, `drizzle/0000_courtside.sql` then `drizzle/0001_game_phase.sql`, and bind the database as `DB`. Existing installations with the first migration need only the second one. It adds a counter for final and reopened games, defaulting existing games to live. On ChatGPT Sites, the hosting manifest uses `"d1": "DB"`, and Sites applies the packaged migrations.

The hosted demo uses browser sign-in when published with owner-only access. For an Android device and spectators outside that audience, deploy the Go server on a reachable HTTPS host.
