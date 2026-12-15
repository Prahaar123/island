// media/spotify-extras.js: when Spotify's tool runs, and that nothing of one song
// (next songs, like, facts) ever shows on, or acts on, another. The fake tool's
// answers are handed out by the test.
const { test } = require('node:test');
const assert = require('node:assert');
const { SpotifyExtras } = require('../media/spotify-extras');

const uri = (c) => 'spotify:track:' + c.repeat(22);
const APP = 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify';
const song = (title, app = APP, album = 'Album') => ({ app, title, artist: 'Someone', album, status: 'playing' });
const list = (...names) => names.map((n, i) => ({ uri: uri(n[0]), uid: 'id-' + n, name: n, artist: n + ' Artist, Guest', place: i }));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// Each call waits in `calls` until the test answers it.
function setup(opts = {}) {
  const calls = [];
  const call = (name) => (...args) => new Promise((resolve) => {
    const c = { name, args, answer: async (v) => { calls.splice(calls.indexOf(c), 1); resolve(v); await tick(); } };
    calls.push(c);
  });
  const cli = { available: true, setApp(a) { this.app = a; } };
  for (const n of ['queue', 'liked', 'facts', 'setLiked', 'move', 'next']) cli[n] = call(n);
  const clock = { t: 1000 };
  const x = new SpotifyExtras({ cli, artist: (t) => t.split(', ')[0], now: () => clock.t, retryMs: 20, ...opts });
  const seen = [];
  x.on('change', (p) => seen.push(JSON.parse(JSON.stringify(p))));
  const names = () => calls.map((c) => c.name).join();
  const answer = async (name, v) => {
    const c = calls.find((k) => k.name === name);
    assert.ok(c, `${name} was not called (waiting: ${names() || 'none'})`);
    await c.answer(v);
    return c.args;
  };
  return { x, cli, calls, names, answer, seen, clock };
}
const queue = (now, ...next) => ({ current: { uri: uri(now[0]), name: now }, next: list(...next) });

// Open with a song whose queue, like and facts have arrived.
async function ready(now = 'Alpha', next = ['Bravo', 'Charlie', 'Delta', 'Echo']) {
  const s = setup();
  s.x.update({ open: true, media: song(now) });
  await tick();
  await s.answer('queue', queue(now, ...next));
  await s.answer('liked', false);
  await s.answer('facts', { plays: 47400331, year: '2022' });
  assert.strictEqual(s.names(), '');
  return s;
}

test('nothing runs while closed, with another player or without a song', async () => {
  const s = setup();
  s.x.update({ open: false, media: song('Alpha') });
  s.x.update({ open: true, media: song('Alpha', 'Chrome') });
  s.x.update({ open: true, media: { none: true } });
  s.x.update({ open: true, media: song('') });
  s.x.refresh();
  await tick(40);
  assert.strictEqual(s.names(), '');
  assert.deepStrictEqual(s.x.payload.next, []);
});

test('opening reads the queue, the like and the facts, once', async () => {
  const s = await ready();
  const p = s.x.payload;
  assert.deepStrictEqual(p.next.slice(0, 2), [{ name: 'Bravo', artist: 'Bravo Artist' }, { name: 'Charlie', artist: 'Charlie Artist' }]);
  assert.strictEqual(p.liked, false);
  assert.strictEqual(p.facts, '47.4M plays · 2022');
  assert.ok(!JSON.stringify(p).includes('spotify:'), 'no links reach the page');
  assert.strictEqual(s.cli.app, APP);
  // Windows reports the same song every few seconds
  s.x.update({ open: true, media: song('Alpha') });
  await tick();
  assert.strictEqual(s.names(), '');
});

test('closing and opening reads the queue and the like again, not the facts', async () => {
  const s = await ready();
  s.x.update({ open: false, media: song('Alpha') });
  s.x.update({ open: true, media: song('Alpha') });
  await tick();
  await s.answer('queue', queue('Alpha', 'Echo'));
  await s.answer('liked', true);
  assert.strictEqual(s.names(), '');
  assert.deepStrictEqual(s.x.payload.next, [{ name: 'Echo', artist: 'Echo Artist' }]);
  assert.strictEqual(s.x.payload.liked, true);
  assert.strictEqual(s.x.payload.facts, '47.4M plays · 2022');
});

test('a song change empties everything at once and drops late answers', async () => {
  const s = await ready();
  const before = s.x.payload.song;
  s.clock.t += 5000;
  s.x.refresh(); // a read for the old song is still running
  await tick();
  s.x.update({ open: true, media: song('Bravo') });
  assert.deepStrictEqual({ ...s.seen.at(-1), song: 0, rev: 0 }, { song: 0, rev: 0, title: 'Bravo', artist: 'Someone', album: 'Album', next: [], waiting: true, liked: null, facts: '' });
  assert.notStrictEqual(s.x.payload.song, before);
  await s.answer('queue', queue('Alpha', 'Zulu'));
  assert.deepStrictEqual(s.x.payload.next, []);
  await s.answer('queue', queue('Bravo', 'Charlie'));
  assert.strictEqual(s.x.payload.next[0].name, 'Charlie');
  // the song changes again while the like is being read
  s.x.update({ open: true, media: song('Charlie') });
  await s.answer('liked', true);
  assert.strictEqual(s.x.payload.liked, null);
});

test('another player empties it', async () => {
  const s = await ready();
  s.x.update({ open: true, media: song('Alpha', 'Chrome') });
  assert.deepStrictEqual(s.x.payload.next, []);
  assert.strictEqual(s.x.payload.liked, null);
  assert.strictEqual(s.x.payload.facts, '');
});

test('the tool is still on the song before: one more try, then nothing', async () => {
  const s = setup();
  s.x.update({ open: true, media: song('Bravo') });
  await tick();
  await s.answer('queue', queue('Alpha', 'Bravo'));
  assert.deepStrictEqual(s.x.payload.next, []);
  assert.strictEqual(s.names(), '');
  await tick(40);
  await s.answer('queue', queue('Alpha', 'Bravo'));
  await tick(40);
  assert.strictEqual(s.names(), '', 'only one retry');
  assert.deepStrictEqual(s.x.payload.next, []);
  // a retry that works
  s.x.update({ open: true, media: song('Charlie') });
  await tick();
  await s.answer('queue', null);
  await tick(40);
  await s.answer('queue', queue('Charlie', 'Delta'));
  assert.strictEqual(s.x.payload.next[0].name, 'Delta');
});

test('closing stops a retry', async () => {
  const s = setup();
  s.x.update({ open: true, media: song('Bravo') });
  await tick();
  await s.answer('queue', null);
  s.x.update({ open: false, media: song('Bravo') });
  await tick(40);
  assert.strictEqual(s.names(), '');
});

test('titles are compared without case, width or quote differences', async () => {
  const s = setup();
  s.x.update({ open: true, media: song('Don’t  Stop') });
  await tick();
  await s.answer('queue', { current: { uri: uri('D'), name: "Don't Stop" }, next: list('Echo') });
  assert.strictEqual(s.x.payload.next.length, 1);
});

test('reaching Next reads the queue again when it is older than 2 s, and keeps the old one meanwhile', async () => {
  const s = await ready();
  s.clock.t += 1900;
  s.x.refresh();
  await tick();
  assert.strictEqual(s.names(), '');
  s.clock.t += 200;
  s.x.refresh();
  s.x.refresh();
  await tick();
  assert.strictEqual(s.names(), 'queue', 'one read at a time');
  assert.strictEqual(s.x.payload.next[0].name, 'Bravo');
  const rev = s.x.payload.rev;
  await s.answer('queue', queue('Alpha', 'Delta'));
  assert.strictEqual(s.x.payload.next[0].name, 'Delta');
  assert.notStrictEqual(s.x.payload.rev, rev);
  assert.strictEqual(s.names(), '', 'the like and the facts are not read again');
});

test('reaching Next while the facts are still loading does not lose them', async () => {
  const s = setup();
  s.x.update({ open: true, media: song('Alpha') });
  await tick();
  await s.answer('queue', queue('Alpha', 'Bravo'));
  await s.answer('liked', true);
  s.clock.t += 3000;
  s.x.refresh();
  await tick();
  assert.strictEqual(s.names(), 'facts');
  await s.answer('facts', { plays: 1, year: '' });
  assert.strictEqual(s.x.payload.facts, '1 play');
});

test('a fresh read with the same queue keeps its number, so a click during it still counts', async () => {
  const s = await ready();
  const rev = s.x.payload.rev, changes = s.seen.length;
  s.clock.t += 3000;
  s.x.refresh();
  await tick();
  await s.answer('queue', queue('Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'));
  assert.strictEqual(s.x.payload.rev, rev);
  assert.strictEqual(s.seen.length, changes);
});

test('jump: moves the song shown to the front, then skips to it', async () => {
  const s = await ready();
  const done = s.x.jump(s.x.payload.rev, 2);
  await tick();
  assert.strictEqual(await s.x.jump(s.x.payload.rev, 1), false, 'one jump at a time');
  await s.answer('queue', queue('Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'));
  assert.deepStrictEqual(await s.answer('move', true), [2, 0]);
  await s.answer('next', true);
  assert.strictEqual(await done, true);
  const first = s.x.jump(s.x.payload.rev, 0);
  await tick();
  await s.answer('queue', queue('Alpha', 'Bravo', 'Charlie'));
  assert.strictEqual(s.names(), 'next', 'the next song needs no move');
  await s.answer('next', true);
  assert.strictEqual(await first, true);
});

test('jump: an old list or a place that does not exist does nothing', async () => {
  const s = await ready();
  for (const [rev, n] of [[s.x.payload.rev - 1, 1], [s.x.payload.rev, 4], [s.x.payload.rev, -1], [s.x.payload.rev, 1.5], [undefined, 1], [s.x.payload.rev, '1']]) {
    assert.strictEqual(await s.x.jump(rev, n), false);
  }
  assert.strictEqual(s.names(), '');
});

test('jump: the song is looked for again, where it is now', async () => {
  const s = await ready();
  const done = s.x.jump(s.x.payload.rev, 2); // Delta
  await tick();
  await s.answer('queue', queue('Alpha', 'Xray', 'Bravo', 'Charlie', 'Delta'));
  assert.deepStrictEqual(await s.answer('move', true), [3, 0]);
  await s.answer('next', true);
  assert.strictEqual(await done, true);
  // gone from the queue: nothing plays, and the page gets the queue as it is
  const gone = s.x.jump(s.x.payload.rev, 1);
  await tick();
  await s.answer('queue', queue('Alpha', 'Xray', 'Yankee'));
  assert.strictEqual(await gone, false);
  assert.strictEqual(s.names(), '');
  assert.strictEqual(s.x.payload.next[0].name, 'Xray');
});

test('jump: a failed move skips nothing; a song that ends meanwhile is not skipped twice', async () => {
  const s = await ready();
  const failed = s.x.jump(s.x.payload.rev, 2);
  await tick();
  await s.answer('queue', queue('Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'));
  await s.answer('move', false);
  assert.strictEqual(await failed, false);
  assert.strictEqual(s.names(), '');
  const late = s.x.jump(s.x.payload.rev, 2);
  await tick();
  await s.answer('queue', queue('Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'));
  s.x.update({ open: true, media: song('Delta') }); // moved to the front, then the song ended by itself
  await s.answer('move', true);
  await late;
  assert.ok(!s.names().includes('next'));
});

test('like: the page shows it at once; a refusal puts it back', async () => {
  const s = await ready();
  const ok = s.x.like(s.x.payload.song, true);
  await tick();
  assert.deepStrictEqual(await s.answer('setLiked', true), [uri('A'), true]);
  assert.strictEqual(await ok, true);
  assert.strictEqual(s.x.payload.liked, true);
  const no = s.x.like(s.x.payload.song, false);
  await tick();
  assert.strictEqual(s.x.payload.liked, false, 'anything else sent meanwhile carries the new state');
  await s.answer('setLiked', false);
  assert.strictEqual(await no, false);
  assert.strictEqual(s.seen.at(-1).liked, true);
});

test('like: never on another song', async () => {
  const s = await ready();
  const old = s.x.payload.song;
  s.x.update({ open: true, media: song('Bravo') });
  assert.strictEqual(await s.x.like(old, true), false);
  assert.strictEqual(await s.x.like(s.x.payload.song, true), false, 'not known yet whether it is liked');
  assert.ok(!s.names().includes('setLiked'));
  // a like that finishes after the song changed doesn't mark the new one
  const t = await ready();
  const p = t.x.like(t.x.payload.song, true);
  await tick();
  t.x.update({ open: true, media: song('Bravo') });
  await t.answer('setLiked', true);
  await p;
  assert.strictEqual(t.x.payload.liked, null);
});

test('like: quick changes run in order and only the last one is reported', async () => {
  const s = await ready();
  const n = s.x.payload.song, changes = s.seen.length;
  const a = s.x.like(n, true), b = s.x.like(n, false);
  await tick();
  assert.strictEqual(s.names(), 'setLiked');
  await s.answer('setLiked', true);
  assert.strictEqual(s.seen.length, changes);
  await s.answer('setLiked', true);
  await Promise.all([a, b]);
  assert.strictEqual(s.x.payload.liked, false);
});

test('podcasts and local files: next songs, but no like or facts', async () => {
  const s = setup();
  s.x.update({ open: true, media: song('Episode 1') });
  await tick();
  await s.answer('queue', { current: { uri: 'spotify:episode:' + 'e'.repeat(22), name: 'Episode 1' }, next: list('Bravo') });
  assert.strictEqual(s.names(), '');
  assert.strictEqual(s.x.payload.next.length, 1);
  assert.strictEqual(s.x.payload.liked, null);
});

test('at most 20 songs reach the page', async () => {
  const s = setup();
  s.x.update({ open: true, media: song('Alpha') });
  await tick();
  await s.answer('queue', queue('Alpha', ...Array.from({ length: 60 }, (_, i) => 'Song ' + i)));
  assert.strictEqual(s.x.payload.next.length, 20);
});

test('without the tool nothing runs', async () => {
  const s = setup();
  s.cli.available = false;
  s.x.update({ open: true, media: song('Alpha') });
  await tick(40);
  s.x.refresh();
  assert.strictEqual(s.names(), '');
});

// ===== From the code review (2026-12-15) =====

test('jump: places are those of the queue in Spotify, not of the list the page saw', async () => {
  const s = await ready();
  const done = s.x.jump(s.x.payload.rev, 2);
  await tick();
  const q = queue('Alpha', 'Bravo', 'Charlie', 'Delta');
  q.next.forEach((t, i) => { t.place = i + 1; }); // an entry without a name sits before them
  await s.answer('queue', q);
  assert.deepStrictEqual(await s.answer('move', true), [3, 0]);
  await s.answer('next', true);
  assert.strictEqual(await done, true);
});

test('waiting: true from the song change until the queue is known, also over the retry', async () => {
  const s = setup();
  assert.strictEqual(s.x.payload.waiting, false);
  s.x.update({ open: true, media: song('Alpha') });
  assert.strictEqual(s.seen.at(-1).waiting, true);
  await tick();
  await s.answer('queue', null);
  assert.strictEqual(s.x.payload.waiting, true, 'one more try to come');
  await tick(40);
  await s.answer('queue', queue('Alpha', 'Bravo'));
  assert.strictEqual(s.seen.at(-1).waiting, false);
  s.x.update({ open: true, media: song('Bravo') });
  await tick();
  await s.answer('queue', null);
  await tick(40);
  await s.answer('queue', null);
  assert.strictEqual(s.seen.at(-1).waiting, false, 'given up: scrolling works as with any player');
  s.x.update({ open: true, media: song('Charlie') });
  s.x.update({ open: false, media: song('Charlie') });
  assert.strictEqual(s.x.payload.waiting, false);
  s.cli.available = false;
  s.x.update({ open: true, media: song('Delta') });
  assert.strictEqual(s.x.payload.waiting, false, 'no tool, nothing to wait for');
});

test('after both tries failed, reaching Next brings the like and the facts too', async () => {
  const s = setup();
  s.x.update({ open: true, media: song('Alpha') });
  await tick();
  await s.answer('queue', null);
  await tick(40);
  await s.answer('queue', null);
  s.x.refresh();
  await tick();
  await s.answer('queue', queue('Alpha', 'Bravo'));
  await s.answer('liked', true);
  await s.answer('facts', { plays: 2, year: '' });
  assert.strictEqual(s.x.payload.liked, true);
  assert.strictEqual(s.x.payload.facts, '2 plays');
});

test('the same title and artist from another album is another song', async () => {
  const s = await ready();
  const before = s.x.payload.song;
  s.x.update({ open: true, media: song('Alpha', APP, 'Alpha (Live)') });
  assert.notStrictEqual(s.x.payload.song, before);
  assert.strictEqual(s.x.payload.liked, null);
  assert.strictEqual(await s.x.like(before, true), false);
});

test('a like check that fails keeps what is known', async () => {
  const s = await ready();
  const done = s.x.like(s.x.payload.song, true);
  await tick();
  await s.answer('setLiked', true);
  await done;
  s.x.update({ open: false, media: song('Alpha') });
  s.x.update({ open: true, media: song('Alpha') });
  await tick();
  await s.answer('queue', queue('Alpha', 'Bravo'));
  await s.answer('liked', null);
  assert.strictEqual(s.x.payload.liked, true);
});

test('a like made while the queue is read again is not undone by the check after it', async () => {
  const s = await ready();
  s.x.update({ open: false, media: song('Alpha') });
  s.x.update({ open: true, media: song('Alpha') });
  await tick();
  const done = s.x.like(s.x.payload.song, true);
  await tick();
  await s.answer('queue', queue('Alpha', 'Bravo'));
  await s.answer('setLiked', true);
  await done;
  if (s.names().includes('liked')) await s.answer('liked', false); // asked before the add took effect
  assert.strictEqual(s.x.payload.liked, true);
});
