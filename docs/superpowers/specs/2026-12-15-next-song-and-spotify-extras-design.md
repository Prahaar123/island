# Next song, queue scroll, like and song facts: design

2026-12-15. Features and look chosen by Yatin from two demos. Approved by Yatin the same day, facts on the cover included. Calls marked *(my call)* are Claude's and open to correction.

Demos: next song beside Next https://claude.ai/artifact/Xac9BfVGTV2PsKAPtfTSa5, the seven ideas https://claude.ai/artifact/TvxbvVQBnzH5GHYhVGdVay (numbers below are the demo's).

## Why

Spotify shows the next song when you hover its Next button. Yatin wants that on the island, plus a few small things in the same spirit. It must not cover the controls, must not nag after a click, and must never turn a page by accident.

## What gets built

| | Feature | In short |
|---|---|---|
| A | Next song beside Next | Hover Next: the next song's name and artist fade in to its right |
| 1 | Scroll through the queue | Scroll on Next to see later songs; click to jump to the one shown |
| 2 | Double-click the cover to like | A heart pops on the artwork; the song goes to Liked Songs |
| 6 | Next song in the last **5** seconds | The same text appears by itself if the island is open (10 in the demo; Yatin chose 5) |
| 7 | Song facts | Hover the cover: "47.4M plays · 2022" (the demo first had it on the song name) |

All of it is for Spotify only. With any other player, or a Spotify without the tool below, the Music page stays exactly as it is today.

## What makes it possible

Spotify's desktop app now ships a command-line tool, `spotify_cli.exe`. It talks to the running, logged-in Spotify. No Web API, no key, no 5-account limit: the reasons *Up next* and the like button were dropped on 2026-11-28 don't apply to it.

Checked on 2026-12-15 (Store Spotify 1.313.2972, tool 1.3.13.2972), read-only commands only:

| Command | Gives | Time |
|---|---|---|
| `queue list --format json` | current song, next 50 songs (`uri`, `uid`, `name`, `artist`), `revision` | 245-340 ms, 60-110 ms CPU |
| `library contains <uri>` | liked or not | 485 ms |
| `lookup <uri> --fields total_plays,release_date` | play count, release date (`2022-10-7`, not zero-padded) | 310-630 ms |

- The classic (non-Store) installer contains `spotify_cli.exe` too: found by unpacking `SpotifyFullSetupX64.exe`. It was not installed or run.
- A failure exits with code 1 and a line of text. An unknown song can still print JSON, with empty fields.
- No public documentation was found. Spotify can change or remove the tool at any time, so every feature here must disappear quietly when it does.

## Behavior

### A. Next song beside Next

- Two lines of plain text in the free strip right of Next (272 to 362 px of the 380 px page): name 12 px medium, artist 11 px. No box. Lighter than the playing song's name, so it reads as the button's label.
- Only the first artist, as the island shows today. The tool joins them with commas, and a comma can be part of a name ("Tyler, The Creator"): the longest beginning that the shipped artist list knows counts, else the part before the first comma. Text only, no artwork: covers would take a third of the strip (26 of 50 titles in a real queue fit with a cover, 42 without) and island would have to download them.
- A name too long for the strip fades at the edge, waits a second, scrolls to its end and returns. With reduced motion it only fades.
- Appears 120 ms after the mouse moves onto Next.
- **Goes away at once on a click or any song change, and stays away** until the mouse leaves Next and comes back. Yatin found it annoying when it stayed.
- Nothing when Next is disabled (ads) or the queue is empty.
- Next's own "Next" tooltip goes while the text is available; the button's accessible name becomes "Next: <song> by <artist>".

### 1. Scroll through the queue

- Scroll down for later songs, up for earlier ones. The artist line gets the place: "3rd · Artist". It stops at both ends and covers the next 20 songs *(my call)*.
- Clicking Next plays the song shown. The skipped songs stay in the queue after it *(my call)*.
- Leaving Next goes back to the next song.
- After a click the text is hidden, but scrolling on Next brings it back: that is asking for it.

#### Scrolling must never turn a page by accident

Today every scroll on the island goes to the pages, on Next too: a flick on Next moves the track 385 px to the Shelf. The rule is that **each swipe gets one owner, songs or pages, picked at its start and kept to its end**, momentum included.

1. **Next is armed** only when the mouse itself moves onto it while the Music page is at rest. A page that slides in under a resting mouse doesn't arm it, so swiping on from Music to the Shelf still works wherever the mouse is. Leaving Next, a page turn or closing the island disarms it.
2. A swipe that starts on an armed Next belongs to the songs, unless it is clearly sideways: at least twice as much sideways as up or down, over at least three events. Until that is decided (8 px, or three events) nothing moves; then the owner gets the events held back.
3. Every other swipe belongs to the pages, as today, even if the mouse ends up over Next.
4. The owner changes only after 200 ms without events, or when a new swipe kicks in off Next while the songs' momentum still runs.
5. Songs move on finger travel only, none from momentum. How far depends on the device, see below.
6. No Spotify queue (another player, no tool): Next is never armed and scrolling works as today.

#### Any scroll device

Yatin: people use a touchpad, a mouse or anything else. Windows reports them differently, so each event is sorted first:

| Device | What arrives | On Next | Off Next |
|---|---|---|---|
| Precision touchpad | `wheelDelta` equals the pixel delta, a zero event when the fingers lift, then momentum | the first song after 30 px, then one per 60 px, at most one per 130 ms, none from momentum | as today |
| Mouse wheel with clicks | multiples of 120 that differ from the pixel delta, or line/page units | one click, one song; no waiting between clicks | one click, one page, as today |
| Smooth or free-spinning wheel, older touchpads, pointing sticks | small steps that differ from the pixel delta | one song per 120 units, at most one per 130 ms | as today |
| Tilt wheel, Shift + wheel | sideways | the page turns | the page turns |
| Pinch on a touchpad (arrives as Ctrl + wheel) | `ctrlKey` | nothing | as today |

A wheel click has no momentum, so it never waits for an owner: each click goes where the mouse is. Windows' own settings for lines per click and scroll direction keep working, because only the direction and the 120 units count.

This was tried in a throwaway simulation running the real `paging.js`, with swipes shaped like the recorded ones (large steps, one zero event, a second of momentum). 16 cases behave as described, and in 5,000 random flicks on Next (any strength, up to 60% sideways, shaky, momentum swapping axes) the pages moved 0 times and every flick moved exactly one song. These were made-up swipes: Yatin's own recording is gone, so it needs his touchpad before release.

### 2. Double-click the cover to like

- A double-click on the artwork adds the song to Liked Songs: a white heart pops, and a small red heart stays on the cover's corner for liked songs. Double-click again takes the like back.
- The heart shows at once. If Spotify refuses, it goes away again.
- Tracks only; not podcasts, local files or ads.

### 6. Last 5 seconds

- When the island is open on Music, a song is playing and 5 seconds or less remain, the text from A fades in by itself and leaves with the song change.
- It never opens the island. A peek on song change was dropped for good on 2026-11-30.
- Not while one song repeats: the queue's next song isn't what plays next *(my call)*.

### 7. Song facts

- Hovering the **cover** for 300 ms swaps the artist line for "47.4M plays · 2022"; leaving brings the artist back.
- **Not on the song name** *(the cover is my call)*, where the demo first had it. Yatin saw the clash: both names already have tooltips ("Open Spotify", "Open <artist> in Spotify"). The song name's tooltip would cover the facts, and the artist link would change under a mouse moving down to click it. The cover has no tooltip and no link, so both names keep theirs unchanged.
- It splits cleanly: the names go to Spotify, the cover is about this song (facts on hover, like on double-click). The cover must never get a tooltip of its own.
- Edge cases:
  - Facts arrive late (up to about 0.6 s): the artist stays until they are there.
  - The song changes while the cover is hovered: the artist line returns at once, and the new song's facts follow after the slide.
  - The mouse goes from the cover to the artist: the artist is back, and clickable, as soon as the mouse leaves the cover.
  - Double-click while the facts show: the heart pops over the cover and the facts stay.
  - A missing number is left out. With neither (podcasts, local files, ads), nothing changes.

## How it is built

- **`media/spotify-cli.js`** (new, main process): finds the tool, runs it, parses its JSON. `execFile` with argument arrays, no shell, 3 s limit, one read at a time.
- **Where the tool is:** `%LOCALAPPDATA%\Microsoft\WindowsApps\spotify_cli.exe` for the Store app; beside `Spotify.exe` in `%APPDATA%\Spotify` for the classic one (expected, see *Must check*). Never searched on `PATH`.
- **When it runs:** island open, Spotify is the current player. On open and on song change: the queue, then liked and facts for the current song. Again when the mouse moves onto Next and the queue is older than 2 s. No polling, nothing while closed. Facts are kept per song.
- **Right song:** results count only if the tool's current song matches the one Windows reports; otherwise one more try after 600 ms, then nothing is shown.
- **Jump:** `queue move <n> 0`, then `next`, with the song found again by its `uid` if the queue is older than 2 s. Rejected: `play <uri>` (probably loses the playlist) and pressing Next n times (plays a bit of every song and fills the history).
- **The page never sends commands or links.** It gets names, `liked` and facts, and sends only "jump to number n of queue revision r" and "toggle like". Main looks the song up in its own copy and accepts only `spotify:track:<22 letters and digits>`.
- **Scroll owner:** its own file without DOM, like `paging.js`, so Node can test it. The wheel handler in `island.html` asks it first.
- No new settings *(my call)*.

Docs to change with the code: README (features, usage, limitations), PRIVACY and SECURITY (island runs Spotify's tool; a double-click changes the user's library), ARCHITECTURE. New runtime files go into `build.files`.

## Order of work

Small commits to `main`, each working by itself:

1. The tool wrapper and the next song beside Next, with the last 5 seconds.
2. The scroll owner and the queue scroll.
3. Like.
4. Song facts.
5. Docs and version 1.1.0, for GitHub and the Store.

## Must check

These change something in Spotify or need Yatin's hands, so they were not done:

- **Done 2026-12-15** on Yatin's Store Spotify, with his OK: `queue move 2 0` then `next` played the third song and left the two skipped ones next in line (about 0.6 s); `library add` and `library remove` liked and unliked a song (about 0.26 s each).
- The jump with shuffle on.
- The scroll on a real touchpad and a real mouse wheel, also right after a page swipe.
- The song and artist tooltips and links with the facts on the cover.
- Spotify minimized, in the tray, and playing on another device.
- A free Spotify account, and the classic Spotify: the tool's place and that it answers.
- The tool started from the Store build of island.

## Not now

Shown in the demo, not chosen. Scope as found, in case they come back:

- **3. Drop a song to queue it.** `queue add <uri>` exists, untested. Drops go to the shelf today, so links would need their own path. What Spotify's window hands over in a drag is unknown.
- **4. Pulse to the beat.** The tool gives each song's tempo, not where the beats fall; that would come from the equalizer's lowest band. It repaints the glass on every beat, and open with glass and music already takes about 0.41 of a core.
- **5. Claude turns the music down.** The tool has `volume`, untested. Windows' own per-app volume looks better: it works for every player and leaves Spotify's slider alone. If island quits while the music is down, something must turn it back up.

Also rejected here: the next song in the name row (hides what is playing), a tip above Next (covers the progress bar), and text left of Previous (one button is hovered at a time, and Previous often restarts the song).
