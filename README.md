# Carcassonne Companion

A scorekeeper for the board game Carcassonne. It works on one phone, or on every player's phone at once with a live shared score.

**[Open the app](https://carcassonne.gankin.xyz)**

<p>
  <img src="docs/images/game.webp" width="260" alt="A game with three players and a list of scored points">
  <img src="docs/images/score.webp" width="260" alt="The sheet for scoring a city">
  <img src="docs/images/room.webp" width="260" alt="A shared game room">
</p>

## What it does

- Calculates points for roads, cities, cloisters and fields, with the rules of several expansions
- Records every change in a log, where any entry can be undone
- Shares a game between phones: one player opens a room, the others join with a code or a QR code
- Keeps a player list, game history and leaderboard for a club that plays regularly
- Installs as an app, in English or Russian

Voice input is built but not switched on in the public app yet. A player says what was scored, a model turns it into a scoring action, and the players confirm it. The model never calculates points: the app does that with the same code as the buttons.

## How it works

The app is React 19, TypeScript and Tailwind CSS, served by a Cloudflare Worker. A game on one phone stays in that browser and needs no account.

Each shared room is a Durable Object that holds the real score and sends updates over WebSockets. The phones and the server run the same reducer ([`src/game`](src/game)), so a phone can show a change at once and correct itself when the server answers. Clubs are a second Durable Object with SQLite storage.

More detail: [multiplayer](docs/multiplayer.md), [clubs](docs/clubs.md).

## Run it locally

```bash
npm install
npm run dev       # http://localhost:5173
npm run test:run  # tests
npm run build     # type check and production build
```
