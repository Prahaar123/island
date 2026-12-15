// The next songs, the like and the song facts of the song Spotify is playing, read with
// Spotify's own tool (spotify-cli.js) while the island is open, and the two things the
// page can ask for: jump to a song in the queue, like the playing song.
//
// Two programs tell the song: Windows (media state, what the island shows) and the tool.
// Around a song change they disagree for a moment, so an answer counts only when its
// current song is the one shown, and everything belongs to a song number: what arrives
// late, or is asked for late, for another song is dropped.
const { EventEmitter } = require('events');
const { isSpotify, normalize } = require('./artists');
const { factsText, isTrack } = require('./spotify-cli');

const MAX_NEXT = 20;      // songs the page can scroll through
const FRESH_MS = 2000;    // an older queue is read again when it matters
const FACTS_KEPT = 200;

class SpotifyExtras extends EventEmitter {
  constructor({ cli, artist = (t) => t, now = Date.now, retryMs = 600 }) {
    super();
    this.cli = cli;
    this.artist = artist;
    this.now = now;
    this.retryMs = retryMs;
    this.active = false;   // open, with a song of Spotify's
    this.key = '';         // the song shown
    this.title = '';
    this.by = '';
    this.album = '';
    this.song = 0;         // goes up with every song
    this.rev = 0;          // goes up with every different queue
    this.uri = null;
    this.list = [];        // the tool's entries behind payload.next
    this.liked = null;     // what the page shows: a like counts at once ...
    this.confirmed = null; // ... and goes back to this when Spotify refuses
    this.facts = '';
    this.factsOf = new Map();
    this.readAt = -Infinity;
    this.seq = 0;          // the read that counts
    this.reading = false;
    this.waiting = false;  // this song's queue is on its way (see payload)
    this.complete = false; // the like and the facts were read for this song
    this.retryTimer = null;
    this.jumping = false;
    this.likes = Promise.resolve();
    this.likesWaiting = 0;
    this.likeSeq = 0;
  }

  // What the page gets: names and numbers, no links. The title and artist say which song
  // it is for, since the page hears of songs and of this separately. `waiting`: the
  // queue is being read, so a scroll on Next is already meant for the songs.
  get payload() {
    return {
      song: this.song, rev: this.rev, title: this.title, artist: this.by, album: this.album, waiting: this.waiting,
      next: this.list.map((t) => ({ name: t.name, artist: this.artist(t.artist) })),
      liked: this.liked, facts: this.facts,
    };
  }

  changed() { this.emit('change', this.payload); }

  // On open, on close and with every media state (the same song comes every few seconds).
  update({ open, media }) {
    const ours = !!media && !media.none && isSpotify(media.app) && !!media.title;
    const key = ours ? [media.app, media.title, media.artist, media.album].join('\u0001') : '';
    const was = this.active;
    this.active = !!open && ours;
    if (key !== this.key) {
      this.key = key;
      this.title = ours ? media.title : '';
      this.by = ours ? media.artist || '' : '';
      this.album = ours ? media.album || '' : '';
      this.stop();
      this.song++;
      this.rev++;
      this.uri = null;
      this.liked = this.confirmed = null;
      this.facts = '';
      this.complete = false;
      const had = this.list.length;
      this.list = [];
      if (this.active) this.cli.setApp(media.app);
      this.waiting = this.active && this.cli.available;
      if (ours || had) this.changed();
      if (this.active) this.read(true);
    } else if (this.active && !was) {
      this.cli.setApp(media.app);
      this.read(true);
    } else if (!this.active && was) {
      const told = this.waiting;
      this.stop();
      if (told) this.changed();
    }
  }

  // Forget the read in progress and a planned retry.
  stop() {
    this.seq++;
    this.reading = false;
    this.waiting = false;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  // The mouse reached Next.
  refresh() {
    if (!this.active || this.reading || this.retryTimer || this.now() - this.readAt <= FRESH_MS) return;
    this.read(!this.complete);
  }

  // `full`: the like and the facts too, not only the queue.
  async read(full, again = false) {
    if (!this.cli.available) return;
    const told = this.waiting;
    this.stop();
    const seq = this.seq, likeSeq = this.likeSeq;
    this.reading = true;
    this.waiting = !this.list.length;
    if (this.waiting !== told) this.changed();
    const asked = this.now();
    const q = await this.cli.queue();
    const right = !!q && normalize(q.current.name) === normalize(this.title);
    this.emit('read', { ms: this.now() - asked, result: !q ? 'no answer' : right ? 'ok' : 'another song', late: seq !== this.seq });
    if (seq !== this.seq) return;
    if (!right) {
      this.reading = false;
      if (!again) this.retryTimer = setTimeout(() => { this.retryTimer = null; this.read(full, true); }, this.retryMs);
      else {
        const had = this.list.length;
        if (had) this.setList([]);
        if (had || this.waiting) { this.waiting = false; this.changed(); }
      }
      return;
    }
    this.readAt = this.now();
    this.uri = isTrack(q.current.uri) ? q.current.uri : null;
    const waited = this.waiting;
    this.waiting = false;
    if (this.setList(q.next) || waited) this.changed();
    if (!full || !this.uri) { this.reading = false; return; }
    const uri = this.uri;
    const liked = await this.cli.liked(uri);
    if (seq !== this.seq) return;
    // Not when the check failed, nor over a like made since this read began.
    if (liked !== null && likeSeq === this.likeSeq && !this.likesWaiting && liked !== this.liked) { this.liked = this.confirmed = liked; this.changed(); }
    if (!this.factsOf.has(uri)) {
      const f = await this.cli.facts(uri);
      if (f) {
        if (this.factsOf.size >= FACTS_KEPT) this.factsOf.delete(this.factsOf.keys().next().value);
        this.factsOf.set(uri, factsText(f));
      }
      if (seq !== this.seq) return;
    }
    this.reading = false;
    this.complete = this.liked !== null && this.factsOf.has(uri);
    const facts = this.factsOf.get(uri) || '';
    if (facts !== this.facts) { this.facts = facts; this.changed(); }
  }

  // True when the queue is another one; the same one keeps its number, so that a click
  // made while it was read again still counts.
  setList(next) {
    const list = next.slice(0, MAX_NEXT);
    const id = (l) => l.map((t) => t.uid + ' ' + t.uri).join('\n');
    if (id(list) === id(this.list)) return false;
    this.list = list;
    this.rev++;
    return true;
  }

  // Play the song at place n (0 = the next one) of the queue numbered `rev`. The songs
  // before it stay next in line. Resolves to whether Spotify was told to.
  async jump(rev, n) {
    const want = Number.isSafeInteger(n) ? this.list[n] : null;
    if (this.jumping || !this.active || rev !== this.rev || !want) return false;
    this.jumping = true;
    try {
      const song = this.song;
      // Always looked up again: a move takes a place, and another song may be there by now.
      const q = await this.cli.queue();
      if (!q || song !== this.song) return false;
      const found = q.next.find((t) => t.uid === want.uid && t.uri === want.uri);
      if (!found) {
        if (this.setList(q.next)) this.changed();
        return false;
      }
      this.readAt = -Infinity; // the order changes now
      if (found.place > 0 && !(await this.cli.move(found.place, 0))) return false;
      // The song ended by itself meanwhile: the wanted one is already playing.
      if (song !== this.song) return true;
      return await this.cli.next();
    } finally {
      this.jumping = false;
    }
  }

  // Like (or stop liking) the playing song, if it is still song number `song`.
  async like(song, on) {
    const uri = this.uri;
    if (!this.active || song !== this.song || !uri || this.liked === null) return false;
    this.likeSeq++;
    this.likesWaiting++;
    this.liked = !!on;
    const run = this.likes.then(() => this.cli.setLiked(uri, !!on));
    this.likes = run.catch(() => {});
    const ok = await run;
    this.likesWaiting--;
    if (song === this.song) {
      if (ok) this.confirmed = !!on;
      if (!this.likesWaiting) { this.liked = this.confirmed; this.changed(); }
    }
    return ok;
  }
}

module.exports = { SpotifyExtras };
