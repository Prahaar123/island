# Next song and Spotify extras Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With Spotify playing, the Music page shows the next song beside Next, scrolls through the queue there, likes a song by double-clicking the cover and shows song facts on hovering it.

**Architecture:** Main runs Spotify's own `spotify_cli.exe` (`media/spotify-cli.js`) and decides when to read and what is current (`media/spotify-extras.js`). The page gets names and flags only and sends numbers back. A DOM-free `next-scroll.js` sits in front of `paging.js` and gives each swipe one owner.

**Tech Stack:** Electron 45, plain JS, `node --test`, C# 5 for `media/smtc.cs`.

**Spec:** `docs/superpowers/specs/2026-12-15-next-song-and-spotify-extras-design.md`

## Global Constraints

- No new dependencies, no new settings, no network requests from island.
- `spotify_cli.exe` runs only while the island is open and Spotify is the current player; no polling; `execFile` with argument arrays, 3 s limit, never found through `PATH`.
- The page never receives or sends URIs. Main accepts only `^spotify:track:[0-9A-Za-z]{22}$` for like and facts.
- With another player, or without the tool, the Music page behaves exactly as before.
- Text strip: left 272 px, right 18 px, top 98 px, height 34 px. Name 12/16 px weight 500, artist 11/14 px.
- Times: text after 120 ms, facts after 300 ms, last song text at 5 s, queue older than 2 s is read again, one retry after 600 ms.
- Scroll: 60 px per song and 130 ms apart for touchpads, 120 units per song for wheels, owner kept until 200 ms of quiet, sideways = at least 2x over at least 3 events, decided after 8 px.
- At most 20 songs reach the page.

## Review Focus

1. The song changes while the tool is still answering: the old song's next, like or facts must not appear on the new song. (Task 2)
2. A double-click on the cover right after a song change must not like the wrong song. (Task 2)
3. A queue that changed in Spotify since it was read: a click on "3rd" plays the song that was shown, or nothing. (Task 2)
4. Wheels that are neither a clicking mouse nor a precision touchpad must not turn pages from Next, nor race through the queue. (Task 4)
5. The tool is missing, blocked, hangs or prints something else: no error, no empty text, Next keeps its tooltip. (Tasks 1, 2)

---

### Task 1: The tool wrapper

**Files:** Create `media/spotify-cli.js`, `test/spotify-cli.test.js`. Modify `package.json` (`build.files`).

**Interfaces, produces:**
- `cliPath(app: string, env = process.env): string | null`: Store app ids (`/^SpotifyAB\.SpotifyMusic/i`) give `%LOCALAPPDATA%\Microsoft\WindowsApps\spotify_cli.exe`, other Spotify ids `%APPDATA%\Spotify\spotify_cli.exe`; `null` when the file is missing. Uses `lstat`: an execution alias can't be opened by `stat`.
- `class SpotifyCli({ path: (app) => string | null, run?, timeout = 3000 })` with `setApp(app)`, `available`, `queue()`, `liked(uri)`, `facts(uri)`, `setLiked(uri, on)`, `move(from, to)`, `next()`. Reads resolve to `null` on any failure, commands to `true`/`false`. Nothing rejects.
  - `queue()` gives `{ current: { uri, name }, next: [{ uri, uid, name, artist }] }`; `facts()` gives `{ plays: number, year: string }`.
- `factsText({ plays, year }): string`; `TRACK`: the regular expression above.

- [ ] Failing tests: path per app id and missing file; `queue` from a recorded-shape JSON; `null` for exit code 1, bad JSON, missing `currently_playing`, a run that never ends (fake `run`); arguments are exactly `['queue', 'list', '--format', 'json']`, `['library', 'contains', uri, '--format', 'json']`, `['library', 'add', uri]`, `['library', 'remove', uri]`, `['queue', 'move', '2', '0']`, `['next']`; a bad URI runs nothing; `factsText`: 47400331 + 2022 gives `47.4M plays · 2022`, 890000 `890K plays`, 999950 `1M plays`, 2100000000 `2.1B plays`, 512 `512 plays`, 1 `1 play`, 0 plays + 2022 `2022`, neither `''`; a date of `2022-10-7` gives the year.
- [ ] Run `node --test test/spotify-cli.test.js`: fails, module missing. Implement. Run: passes. Commit.

### Task 2: What is next, main side

**Files:** Create `media/spotify-extras.js`, `test/spotify-extras.test.js`. Modify `media/smtc.cs` (field `repeat`: `none`, `track`, `list`), `media/artists.js` (`firstArtist`), `test/artists.test.js`, `main.js`, `preload.js`, `package.json`.

**Interfaces, consumes:** Task 1. **Produces:**
- `firstArtist(text, index): string` in `media/artists.js`: the rule in the spec.
- `class SpotifyExtras extends EventEmitter({ cli, artist: (text) => string, now = Date.now, retryMs = 600 })`
  - `update({ open: boolean, media })`: call on open, close and every media state.
  - `refresh()`: the mouse reached Next. Reads again when older than 2 s.
  - `jump(rev, n): Promise<boolean>`: n = 0-based place in the list the page saw. `like(song, on): Promise<boolean>`.
  - `payload`: `{ song: number, rev: number, next: [{ name, artist }], liked: boolean | null, facts: string }`; event `change` with it.
- IPC: main to page `spotify` (also in `snapshot`); page to main `spotify-refresh`, `spotify-jump` `{ rev, n }`, `spotify-like` `{ song, on }`. Preload: `onSpotify`, `spotifyRefresh()`, `spotifyJump(rev, n)`, `spotifyLike(song, on)`.

- [ ] Failing tests with a fake `cli` whose answers are resolved by hand: nothing runs while closed or with another player; open reads queue, liked, facts; facts are read once per song; a song change empties the payload at once and drops a late answer for the old song; a mismatch is retried once and then stays empty; `refresh` within 2 s runs nothing and later keeps the old list until the new one arrives; `jump` with an old `rev` runs nothing; `jump(rev, 2)` moves 2 to 0, then next; a stale list is read again and the song found by `uid`, or nothing happens when it is gone; `jump` while one is running returns false; `like` for another `song` number runs nothing; a failed like puts `liked` back; 60 songs are cut to 20.
- [ ] Run, fail, implement, pass. `bun run test` passes. Commit.

### Task 3: Next song beside Next, and the last 5 seconds

**Files:** Create `next-song.js` (page script, `window.createNextSong`). Modify `island.html`, `package.json`.

**Interfaces, consumes:** the `spotify` payload. **Produces:** `createNextSong({ next, side, title, artist, jump, skip, refresh })` with `update(payload)`, `songChanged()`, `step(dir)`, `click()`, `auto(on)`, `disarm()`, `armed`.

- [ ] Markup `#side` in `#pgMusic`, styles from the demo, light theme through the existing variables.
- [ ] Real mouse movement on Next while Music is at rest arms it (`movementX/Y` not 0); 120 ms later the text shows. A click or a song change hides it until the mouse has left Next. Leaving hides and resets to the next song.
- [ ] `title="Next"` is removed while there is a next song and put back otherwise; `aria-label` as in the spec.
- [ ] `renderProgress` calls `auto(remaining <= 5000)` when open on Music, playing, `media.repeat !== 'track'`.
- [ ] Offscreen check from the real `island.html`: text clear of Next and inside the rounded corner, dark and light; hover, click, leave and return; long name scrolls; another player leaves the tooltip. Commit.

### Task 4: Scroll owner

**Files:** Create `next-scroll.js`, `test/next-scroll.test.js`. Modify `island.html` (wheel handler, script tag), `package.json`.

**Interfaces, produces:** `wheelKind({ deltaX, deltaY, deltaMode, wheelDeltaX, wheelDeltaY }): 'touch' | 'click' | 'smooth'` and `createNextScroll({ onStep(dir), toPages(event), pagesActive(t) })` with `wheel({ t, dx, dy, ux, uy, kind, ctrl }, armed)`; `ux`/`uy` are wheel units signed like `dx`/`dy`.

- [ ] Failing tests against the real `paging.js`: the 16 simulated cases from the spec and 5,000 seeded random flicks (pages 0 px, 1 or 2 songs each); wheel clicks: 3 fast clicks are 3 songs, a double click event (240) is 2, off Next each turns the page, moving off Next mid-series turns the page on the next click; smooth wheel: eight steps of 15 are 1 song and no page; a free spin of 2,400 units in 1 s moves at most 8 songs and no page; tilt and Shift + wheel turn the page; pinch does nothing; not armed gives exactly the pager's events of today.
- [ ] Run, fail, implement, pass, wire into the handler after the shelf and session-list exceptions. Commit.

### Task 5: Like and song facts on the cover

**Files:** Create `cover.js` (page script). Modify `island.html`, `package.json`.

- [ ] Wrap `#art` in `#cover` (the slide moves `#cover`), add the pop heart, the corner heart and `#fact` over the artist line.
- [ ] Double-click toggles at once and sends `spotifyLike(song, on)`; the next payload decides. Nothing when `liked` is `null`.
- [ ] 300 ms on the cover shows `facts` when not empty; leaving or a song change hides it. The names keep their tooltips and links.
- [ ] Offscreen check: like, unlike, refused like, facts late, song change while hovered, artist link clickable right after leaving the cover. Commit.

### Task 6: Whole app and docs

- [ ] Dev app with his Spotify: open, text, scroll, facts, log of tool runs while closed (none). `bun run test`.
- [ ] README, PRIVACY, SECURITY, ARCHITECTURE, CLAUDE.md; version 1.1.0. Commit and push.
- [ ] `bun run dist` and `bun run dist:store`; tell Yatin what to try by hand before a release.
