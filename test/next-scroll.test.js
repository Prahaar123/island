// next-scroll.js in front of the real paging.js: a swipe belongs to the songs on Next or
// to the pages, never to both, whatever device it comes from. The swipes are made up in
// the shape of the recorded ones (big finger steps, one event without a delta when the
// fingers lift, about a second of fading momentum).
const { test } = require('node:test');
const assert = require('node:assert');
const { createPager } = require('../paging');
const { createNextScroll, wheelKind } = require('../next-scroll');

const ON = () => true, OFF = () => false;

// A wheel event the way Chromium describes it, per device. `units` = wheel units down/right.
const touch = (t, dx, dy) => ({ t, deltaX: dx, deltaY: dy, deltaMode: 0, wheelDeltaX: -dx, wheelDeltaY: -dy });
const wheel = (t, units, o = {}) => ({ t, deltaX: 0, deltaY: units / 1.2, deltaMode: 0, wheelDeltaX: 0, wheelDeltaY: -units, ...o });
const tilt = (t, units) => ({ t, deltaX: units / 1.2, deltaY: 0, deltaMode: 0, wheelDeltaX: -units, wheelDeltaY: 0 });

function swipe(t0, dx, dy, { wobble = 0, swap = false } = {}) {
  const ev = [];
  let t = t0;
  [0.06, 0.35, 0.9, 1, 0.8, 0.55, 0.3].forEach((k, i) => { ev.push(touch(t, Math.round(dx * k + wobble * (i % 2 ? 1 : -1)), Math.round(dy * k))); t += 16; });
  ev.push(touch(t, 0, 0)); t += 16;
  for (let i = 0, m = 0.9; i < 55; i++, m *= 0.92, t += 16) {
    const s = swap && i % 3 === 0;
    ev.push(touch(t, Math.round((s ? dy : dx) * m), Math.round((s ? -dx || 3 : dy) * m)));
  }
  return ev;
}
const slow = (t0, dy, n) => [...Array.from({ length: n }, (_, i) => touch(t0 + i * 16, i % 4 ? 0 : 1, dy)), touch(t0 + n * 16, 0, 0)];

// Plays the events into the two, with frames in between; `armed(t)`: the mouse is on Next.
function play(events, armed, { start = 0, plain = false } = {}) {
  const pager = createPager({ width: 380, count: 3 });
  pager.jump(start);
  const steps = [];
  const toPages = (e) => pager.wheel({ t: e.t, dx: e.dx, dy: e.dy, notch: e.kind === 'click' });
  const scroll = createNextScroll({ onStep: (d) => steps.push(d), toPages, pagesActive: (t) => pager.active(t) });
  const from = pager.pos;
  let far = 0, i = 0;
  for (let t = 0; t <= events.at(-1).t + 1500; t += 4) {
    while (i < events.length && events[i].t <= t) {
      const e = events[i++];
      const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 380 : 1;
      const o = { t: e.t, dx: e.deltaX * k, dy: e.deltaY * k, ux: -e.wheelDeltaX, uy: -e.wheelDeltaY, kind: wheelKind(e), ctrl: !!e.ctrlKey };
      if (plain) toPages(o); else scroll.wheel(o, armed(e.t));
    }
    if (t % 16 === 0) { pager.frame(t + 1); far = Math.max(far, Math.abs(pager.pos - from)); }
  }
  return { songs: steps.length, net: steps.reduce((a, b) => a + b, 0), page: pager.page, far: Math.round(far) };
}
const songsOnly = (r, min, max = min) => {
  assert.strictEqual(r.page, 0, 'page stays');
  assert.strictEqual(r.far, 0, 'the pages do not move at all');
  assert.ok(r.songs >= min && r.songs <= max, `${r.songs} songs, wanted ${min}-${max}`);
};
const pageOnly = (r, page) => { assert.strictEqual(r.songs, 0, 'no song'); assert.strictEqual(r.page, page); };

test('which device an event comes from', () => {
  assert.strictEqual(wheelKind(touch(0, 3, 40)), 'touch');
  assert.strictEqual(wheelKind(touch(0, 0, 120)), 'touch', 'a touchpad step that happens to be 120');
  assert.strictEqual(wheelKind(touch(0, 0, 0)), 'touch');
  assert.strictEqual(wheelKind(wheel(0, 120)), 'click');
  assert.strictEqual(wheelKind(wheel(0, -240)), 'click');
  assert.strictEqual(wheelKind(wheel(0, 120, { deltaY: 33.3 })), 'click', 'Windows set to one line per click');
  assert.strictEqual(wheelKind(wheel(0, 120, { deltaY: 3, deltaMode: 1 })), 'click');
  assert.strictEqual(wheelKind(wheel(0, 120, { deltaY: 1, deltaMode: 2 })), 'click', 'one screen per click');
  assert.strictEqual(wheelKind(wheel(0, 15)), 'smooth');
  assert.strictEqual(wheelKind(wheel(0, 48)), 'smooth');
  assert.strictEqual(wheelKind(tilt(0, 120)), 'click');
});

test('before: a flick on Next went to the Shelf', () => {
  assert.strictEqual(play(swipe(10, 0, 300), ON, { plain: true }).page, 1);
});

test('touchpad on Next: songs only', () => {
  songsOnly(play(swipe(10, 0, 300), ON), 1, 2);
  songsOnly(play(swipe(10, 0, 1000), ON), 1, 2);
  songsOnly(play(slow(10, 12, 30), ON), 3, 6);
  songsOnly(play(swipe(10, 200, 220), ON), 1, 2);
  songsOnly(play(swipe(10, 180, 200, { swap: true }), ON), 1, 2);
  songsOnly(play(swipe(10, 0, 250, { wobble: 60 }), ON), 1, 2);
  songsOnly(play(swipe(10, 0, 300), (t) => t < 60), 1, 2); // the mouse slides off Next
  assert.strictEqual(play(swipe(10, 0, -300), ON).net, -1);
});

test('touchpad: two flicks on Next, the second into the momentum of the first', () => {
  songsOnly(play([...swipe(10, 0, 300).filter((e) => e.t < 400), ...swipe(408, 0, 300)], ON), 2, 3);
});

test('touchpad: fingers resting before they lift do not hand the next flick to the pages', () => {
  // slow scroll, 300 ms still, lift, and a new flick right after
  const first = slow(10, 12, 12).slice(0, -1), lift = first.at(-1).t + 300;
  songsOnly(play([...first, touch(lift, 0, 0), ...swipe(lift + 60, 0, 300)], ON), 2, 5);
});

test('touchpad: turning back right after a flick', () => {
  const down = swipe(10, 0, 300).filter((e) => e.t < 380);
  const up = Array.from({ length: 12 }, (_, i) => touch(384 + i * 16, 0, -14));
  const r = play([...down, ...up, touch(384 + 12 * 16, 0, 0)], ON);
  assert.strictEqual(r.page, 0);
  assert.ok(r.net <= 0 && r.songs >= 2, `${r.songs} songs, net ${r.net}`);
});

test('touchpad: sideways on Next, and every swipe elsewhere, goes to the pages', () => {
  pageOnly(play(swipe(10, 300, 10), ON), 1);
  pageOnly(play(swipe(10, -300, 10), ON, { start: 1 }), 0);
  pageOnly(play(swipe(10, 0, 300), OFF), 1);
  pageOnly(play(swipe(10, 0, 300), (t) => t > 60), 1); // a page swipe that ends up over Next
  pageOnly(play([...swipe(10, 0, -300), ...swipe(1600, 0, 300)], OFF, { start: 1 }), 1); // the mouse just rests there
});

test('touchpad: songs first, then a page swipe', () => {
  const quick = play([...swipe(10, 0, 300).filter((e) => e.t < 600), ...swipe(608, 300, 0)], (t) => t < 400);
  assert.ok(quick.songs >= 1);
  assert.strictEqual(quick.page, 1);
  const later = play([...swipe(10, 0, 300), ...swipe(1400, 0, 300)], (t) => t < 1200);
  assert.ok(later.songs >= 1);
  assert.strictEqual(later.page, 1);
});

test('touchpad: off Next the pages get exactly what they get today', () => {
  for (const ev of [swipe(10, 0, 300), swipe(10, 300, 40), swipe(10, 180, 200, { swap: true }), slow(10, 12, 30), [wheel(10, 120), wheel(900, 120)]]) {
    const a = play(ev, OFF), b = play(ev, OFF, { plain: true });
    assert.deepStrictEqual(a, b);
  }
});

test('mouse wheel on Next: one click, one song, however fast', () => {
  songsOnly(play([wheel(10, 120), wheel(200, 120), wheel(420, 120)], ON), 3);
  songsOnly(play([wheel(10, 120), wheel(40, 120), wheel(70, 120)], ON), 3);
  songsOnly(play([wheel(10, 240)], ON), 2);
  assert.strictEqual(play([wheel(10, 120), wheel(100, -120), wheel(200, -120)], ON).net, -1);
  songsOnly(play([wheel(10, 120, { deltaY: 33.3 }), wheel(300, 120, { deltaY: 3, deltaMode: 1 }), wheel(600, 120, { deltaY: 1, deltaMode: 2 })], ON), 3);
});

test('mouse wheel: each click goes where the mouse is', () => {
  pageOnly(play([wheel(10, 120)], OFF), 1);
  const r = play([wheel(10, 120), wheel(100, 120), wheel(180, 120)], (t) => t < 150);
  assert.strictEqual(r.songs, 2);
  assert.strictEqual(r.page, 1);
});

test('smooth and free-spinning wheels on Next', () => {
  songsOnly(play(Array.from({ length: 8 }, (_, i) => wheel(10 + i * 16, 15)), ON), 1);
  songsOnly(play(Array.from({ length: 50 }, (_, i) => wheel(10 + i * 20, 48)), ON), 4, 8); // 2400 units in a second
  songsOnly(play(Array.from({ length: 3 }, (_, i) => wheel(10 + i * 16, 15)), ON), 0); // a nudge
  // a wheel that keeps spinning after the mouse left Next turns no page
  songsOnly(play(Array.from({ length: 50 }, (_, i) => wheel(10 + i * 20, 48)), (t) => t < 300), 1, 8);
});

test('tilt wheel, Shift + wheel and pinch on Next', () => {
  pageOnly(play([tilt(10, 120)], ON), 1);
  pageOnly(play([{ ...tilt(10, 120), shiftKey: true }], ON), 1);
  const pinch = play(Array.from({ length: 20 }, (_, i) => ({ ...touch(10 + i * 16, 0, 12), ctrlKey: true })), ON);
  songsOnly(pinch, 0);
});

test('5,000 random flicks on Next: no page moves, every flick moves a song', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 5000; k++) {
    const dy = (rnd() < 0.5 ? -1 : 1) * (60 + rnd() * 940), dx = dy * (rnd() * 1.2 - 0.6);
    const opts = { wobble: rnd() * Math.abs(dy) * 0.25, swap: rnd() < 0.3 };
    let pages = 0;
    const steps = [];
    const s = createNextScroll({ onStep: (d) => steps.push(d), toPages: () => pages++, pagesActive: () => false });
    for (const e of swipe(10, dx, dy, opts)) s.wheel({ t: e.t, dx: e.deltaX, dy: e.deltaY, ux: e.deltaX, uy: e.deltaY, kind: 'touch', ctrl: false }, true);
    assert.strictEqual(pages, 0, `flick ${k}: ${dx},${dy}`);
    assert.ok(steps.length >= 1 && steps.length <= 2 && steps.every((d) => d === Math.sign(dy)), `flick ${k}: ${steps}`);
  }
});
