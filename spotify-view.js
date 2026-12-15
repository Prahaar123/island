// The next song beside the Next button, scrolling there through the queue, and the cover:
// double-click to like the song, hover for its facts. Spotify
// only: main (media/spotify-extras.js) sends the songs; without them nothing here shows
// and the Music page works as it does for any other player.
// Loaded after island.html's own script, whose globals it uses ($, body, page, pager,
// PAGE_W, media, isPlaying, reduceMotion) and whose `nextSong` hooks it fills in.
(() => {
  const DWELL_MS = 120;      // the mouse on Next before the text shows
  const LAST_MS = 5000;      // the text shows by itself this close to the end of a song
  const FACTS_MS = 300;      // the mouse on the cover before the facts show
  const FRESH_MS = 8000;     // this close to the end the queue is read once more, for the text above
  const AFTER_JUMP_MS = 1000; // a jump worked: the new song is reported within this
  const next = $('next'), side = $('side'), line = $('sideName');

  let list = [], rev = 0;
  let at = 0;                // the song shown: 0 = the next one
  let over = false;          // the mouse itself moved onto Next, with Music at rest
  let hover = false;         // ... long enough, and Next wasn't clicked since
  let spent = false;         // clicked, or the song changed: stay away until the mouse comes back
  let auto = false;          // the last seconds of the song
  let shown = false;
  let waiting = false;       // the songs are on their way from main
  let jumping = 0;           // a jump is running: its number, else 0
  let jumps = 0, timer = 0, roll = [];

  const nth = (n) => n + (n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
  const usable = () => list.length > 0 && !next.disabled;

  // A name wider than its line waits, scrolls to its end, waits and returns.
  function rollName() {
    roll.forEach((a) => a.cancel());
    roll = [];
    for (const l of [line, $('sideArtist')]) l.classList.toggle('long', l.firstElementChild.offsetWidth > l.clientWidth);
    const text = line.firstElementChild;
    if (!shown || reduceMotion.matches || !line.classList.contains('long')) return;
    const d = text.offsetWidth - line.clientWidth + 12, go = d / 32 * 1000, all = go + 2500;
    const when = [0, 1000 / all, (1000 + go) / all, (2100 + go) / all, 1];
    const run = (el, frames) => el.animate(frames.map((f, i) => ({ ...f, offset: when[i] })), { duration: all, iterations: Infinity });
    roll = [
      run(text, [0, 0, -d, -d, 0].map((x) => ({ transform: `translateX(${x}px)` }))),
      run(line, [0, 0, 10, 10, 0].map((x) => ({ '--fade-in': x + 'px' }))),
    ];
  }

  function label() {
    const s = list[at];
    line.firstElementChild.textContent = s.name;
    const who = $('sideArtist').firstElementChild;
    who.textContent = at && s.artist ? ' · ' + s.artist : s.artist;
    if (at) {
      const place = document.createElement('b');
      place.textContent = nth(at + 1);
      who.prepend(place);
    }
    rollName();
  }

  function render() {
    const want = (hover || auto) && usable();
    if (want === shown) return;
    shown = want;
    if (want) { at = 0; label(); }
    side.classList.toggle('on', want);
    if (!want) rollName();
  }

  // Next's own tooltip would cover the text, so it is there only without songs.
  function describe() {
    const s = usable() ? list[0] : null;
    if (s) next.removeAttribute('title');
    else next.title = 'Next';
    next.setAttribute('aria-label', s ? `Next: ${s.name}${s.artist ? ' by ' + s.artist : ''}` : 'Next');
    // Also while the songs are still coming: a scroll right after a song change is for them.
    nextSong.armed = over && !next.disabled && (list.length > 0 || waiting);
  }

  function leave() {
    over = hover = spent = false;
    clearTimeout(timer);
    if (shown && auto && at) { at = 0; label(); }
    describe();
    render();
  }

  function arrive() {
    over = true;
    describe();
    window.island.spotifyRefresh();
    clearTimeout(timer);
    timer = setTimeout(() => { hover = over && !spent; render(); }, DWELL_MS);
  }

  // Moved by hand only: a page or a fresh layout sliding under a resting mouse sends
  // events too, without movement.
  next.addEventListener('pointermove', (e) => {
    if (over || (!e.movementX && !e.movementY) || page !== 0 || !body.classList.contains('open')) return;
    if (Math.abs(pager.pos) < 0.5) arrive();
  });
  next.addEventListener('pointerleave', leave);

  nextSong.disarm = () => { if (over || shown) { auto = false; leave(); } };

  nextSong.step = (dir) => {
    if (!usable()) { spent = false; hover = true; return; } // shows when the songs arrive
    if (!shown) { spent = false; hover = true; render(); return; } // scrolling asks for it, also after a click
    hover = true;
    const to = Math.max(0, Math.min(list.length - 1, at + dir));
    if (to === at) return;
    at = to;
    label();
    if (reduceMotion.matches) return;
    $('sideText').animate([{ transform: `translateY(${dir * 9}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
      { duration: 170, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)' });
  };

  // Next was clicked. True: handled here (a jump to the song shown).
  nextSong.click = () => {
    if (jumping) return true; // one at a time, or Spotify would skip twice
    const n = shown ? at : 0;
    clearTimeout(timer);
    spent = over;
    hover = auto = false;
    render();
    if (!n) return false;
    const mine = jumping = ++jumps;
    const done = () => { if (jumping === mine) jumping = 0; };
    window.island.spotifyJump(rev, n).catch(() => false).then((ok) => {
      if (ok) { setTimeout(done, AFTER_JUMP_MS); return; }
      if (jumping !== mine) return; // the song changed meanwhile
      done();
      if (!over) return;
      spent = false; // nothing happened in Spotify: the text comes back
      hover = true;
      render();
    });
    return true;
  };

  nextSong.songChanged = () => {
    clearTimeout(timer);
    jumping = 0;
    spent = over;
    hover = auto = false;
    list = [];
    apply();
  };

  // With every progress update: `left` ms to the end, null when unknown.
  let wasDisabled = next.disabled; // ads can't be skipped; the button changes after the song does
  let autoFor = -1; // the last seconds show once per song, and not again after a click
  let freshFor = -1;
  nextSong.tick = (left) => {
    if (left !== null && left <= FRESH_MS && freshFor !== song && usable() && isPlaying() && body.classList.contains('open')) {
      freshFor = song;
      window.island.spotifyRefresh(); // queued or shuffled since it was read?
    }
    const end = left !== null && left <= LAST_MS && isPlaying() && media.repeat !== 'track'
      && page === 0 && body.classList.contains('open') && usable();
    if (!end) {
      if (left === null || left > LAST_MS) autoFor = -1;
      if (left === null || left > FRESH_MS) freshFor = -1;
      if (auto) { auto = false; render(); }
    } else if (!auto && autoFor !== song) {
      autoFor = song;
      auto = true;
      render();
    }
    if (next.disabled !== wasDisabled) { wasDisabled = next.disabled; describe(); render(); }
  };

  // Main's last word, and whether it is about the song on show. The two arrive separately
  // and in either order: at startup an older "nothing playing" could come after both, and
  // the songs stayed away although main had sent them.
  let last = null;
  let song = 0;
  function onSpotify(p) {
    if (!p || (last && p.rev < last.rev)) return; // an older answer that arrived late
    last = p;
    apply();
  }

  const NONE = { song: -1, rev: -1, next: [], waiting: false, liked: null, facts: '' };
  function apply() {
    const p = last && !media.none && last.title === media.title && last.artist === (media.artist || '')
      && last.album === (media.album || '') ? last : NONE;
    const was = list[at];
    song = p.song;
    waiting = !!p.waiting;
    if (p.rev !== rev || !list.length) {
      rev = p.rev;
      list = Array.isArray(p.next) ? p.next : [];
      if (shown && usable()) { // the queue changed under the mouse: stay on the song shown if it is still there
        const i = was ? list.findIndex((s) => s.name === was.name && s.artist === was.artist) : -1;
        at = at && i > 0 ? i : 0;
        label();
      }
    }
    describe();
    render();
    liked = typeof p.liked === 'boolean' ? p.liked : null;
    facts = typeof p.facts === 'string' ? p.facts : '';
    renderCover();
  }

  // ===== The cover =====
  const cover = $('cover');
  let liked = null;          // null: unknown, or not something that can be liked
  let facts = '';
  let onCover = false, coverTimer = 0;

  // The corner heart on whole device pixels, with the same space on both sides of it: at
  // 125 % the circle was 22.5 pixels wide and the heart sat half a pixel to the left.
  function layoutLiked() {
    const dpr = window.devicePixelRatio || 1, mark = $('liked'), icon = mark.firstElementChild;
    const px = (v) => v / dpr + 'px';
    const d = Math.round(18 * dpr);
    const h = d - 2 * Math.round((d - 11 * dpr) / 2); // the circle and the heart both even, or both odd
    // The cover is at (22, 16) of the 380 wide page; the circle hangs 5 px over its corner.
    // (innerWidth is rounded; at 125 % the page can be a fraction of a px wide.)
    const x = document.documentElement.getBoundingClientRect().width / 2 - 190 + 22, y = 16;
    mark.style.width = mark.style.height = px(d);
    mark.style.left = Math.round((x + 35) * dpr) / dpr - x + 'px';
    mark.style.top = Math.round((y + 35) * dpr) / dpr - y + 'px';
    icon.style.width = icon.style.height = px(h);
    icon.style.left = icon.style.top = px((d - h) / 2);
  }
  addEventListener('resize', layoutLiked);
  layoutLiked();

  function renderCover() {
    cover.classList.toggle('is-liked', liked === true);
    cover.setAttribute('aria-label', liked ? 'Cover, in your Liked Songs' : 'Cover'); // not a tooltip
    if (onCover && facts) $('fact').textContent = facts; // kept while it fades out
    cover.parentElement.classList.toggle('facts', onCover && !!facts);
  }

  cover.addEventListener('pointerenter', () => {
    clearTimeout(coverTimer); // a mouse passing over it on its way doesn't flash them
    coverTimer = setTimeout(() => { onCover = true; renderCover(); }, FACTS_MS);
  });
  cover.addEventListener('pointerleave', () => { clearTimeout(coverTimer); onCover = false; renderCover(); });

  cover.addEventListener('dblclick', () => {
    if (liked === null) return;
    liked = !liked; // shown at once; main puts it back when Spotify refuses
    renderCover();
    window.island.spotifyLike(song, liked);
    if (!liked) return;
    const still = [{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }];
    $('heart').animate(reduceMotion.matches ? still : [
      { opacity: 0, transform: 'scale(0.3)' }, { opacity: 1, transform: 'scale(1.25)', offset: 0.28 },
      { opacity: 1, transform: 'scale(1)', offset: 0.55 }, { opacity: 0, transform: 'scale(1.1)' },
    ], { duration: 850, easing: 'ease-out' });
  });

  nextSong.onSpotify = onSpotify;
  apply();
  onSpotify(nextSong.early); // sent before this script was here
})();
