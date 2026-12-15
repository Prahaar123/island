// Scrolling on the Next button moves through the queue; scrolling anywhere else on the
// island moves the pages (paging.js). Each swipe gets one owner, songs or pages, at its
// start and keeps it to its end, momentum included: a swipe meant for the songs must
// never turn a page, and the other way round.
//
// `armed` (from the page): the mouse itself was moved onto Next while the Music page was
// at rest. A page that slides in under a resting mouse doesn't arm it, so swiping on from
// page to page works wherever the mouse is.
//
// Devices differ, so every event is sorted first (wheelKind):
// - touch: a precision touchpad. Many events, one without a delta when the fingers lift,
//   then about a second of momentum (see paging.js). Songs follow the fingers only.
// - click: a mouse wheel with clicks. No momentum, so each click goes where the mouse is.
// - smooth: free-spinning and high-resolution wheels, older touchpads, pointing sticks:
//   small parts of a click, without a lift event.
//
// No DOM here. Loaded as a plain script (window.createNextScroll) and, for tests, by Node.

(function (root) {
  const CLICK = 120;          // wheel units of one click
  const QUIET_MS = 200;       // no events this long: the swipe (and its momentum) is over
  const DECIDE_PX = 8;        // travel before a swipe on Next gets its owner
  const SIDEWAYS = 2;         // this much more sideways than up or down: for the pages
  const SIDEWAYS_EVENTS = 3;  // seen over this many events, as the first ones can be shaky
  const FIRST_PX = 30;        // finger travel for the first song of a swipe ...
  const STEP_PX = 60;         // ... and for each one after it
  const GAP_MS = 130;         // at most one song in this time (not for wheel clicks)
  // A new flick into the momentum of the last one, as in paging.js
  const AFTER_LIFT_MS = 150;
  const KICK_MIN = 20;
  const KICK_RATIO = 2.5;
  const TURN_MIN = 3;

  // e: a WheelEvent.
  function wheelKind(e) {
    if (e.deltaMode !== 0) return 'click'; // a wheel set to lines or screens per click
    const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    const units = Math.abs(sideways ? e.wheelDeltaX : e.wheelDeltaY);
    const px = Math.abs(sideways ? e.deltaX : e.deltaY);
    // A touchpad reports the same number in both; a wheel click 120 units and about 100 px.
    if (!units || Math.abs(units - px) <= 1) return 'touch';
    return units % CLICK === 0 ? 'click' : 'smooth';
  }

  // onStep(1 | -1): a later or an earlier song. toPages(e): the event is the pages'.
  // pagesActive(t): a page swipe is running.
  function createNextScroll({ onStep, toPages, pagesActive }) {
    let g = null; // the swipe in progress

    function songs(e, armed) {
      if (!e.dx && !e.dy) { g.lifted = true; g.liftAt = e.t; g.back = 0; return; }
      if (g.lifted || !armed) return; // momentum, or the mouse left Next
      const smooth = e.kind === 'smooth';
      const d = smooth ? e.uy : e.dy;
      if (d) g.dir = Math.sign(d);
      g.sum = Math.sign(g.sum) === Math.sign(d) ? g.sum + d : d;
      const need = smooth ? CLICK : g.steps ? STEP_PX : FIRST_PX;
      if (Math.abs(g.sum) < need || e.t - g.stepAt < GAP_MS) return;
      g.stepAt = e.t;
      g.steps++;
      onStep(Math.sign(g.sum));
      g.sum = 0;
    }

    function give(e, armed) {
      if (g.owner === 'pages') toPages(e);
      else if (g.owner === 'songs') songs(e, armed);
    }

    // e: { t (ms), dx, dy (px), ux, uy (wheel units, same signs), kind, ctrl }
    function wheel(e, armed) {
      const sideways = Math.abs(e.dx) > Math.abs(e.dy);
      if (e.kind === 'click' && !(armed && e.ctrl)) {
        g = null;
        if (!armed || sideways) { toPages(e); return; }
        for (let n = Math.max(1, Math.round(Math.abs(e.uy) / CLICK)); n > 0; n--) onStep(Math.sign(e.dy));
        return;
      }
      const mag = Math.max(Math.abs(e.dx), Math.abs(e.dy));
      if (g && e.t - g.lastT > QUIET_MS) g = null;
      if (g && g.owner === 'songs' && g.lifted && e.t - g.liftAt >= AFTER_LIFT_MS && mag >= KICK_MIN && mag > g.lastMag * KICK_RATIO) {
        if (armed) { g.lifted = false; g.sum = 0; g.steps = 0; } else g = null;
      }
      // Turning back into the momentum: twice in a row, since one event of it can point anywhere.
      if (g && g.owner === 'songs' && g.lifted && armed && e.t - g.liftAt >= AFTER_LIFT_MS && mag) {
        g.back = Math.sign(e.dy) === -g.dir && Math.abs(e.dy) >= TURN_MIN ? g.back + 1 : 0;
        if (g.back >= 2) { g.lifted = false; g.sum = 0; g.steps = 0; }
      }
      if (!g && !mag && armed) return; // the fingers lift after resting: no swipe starts with it
      if (!g) {
        const owner = !armed || pagesActive(e.t) ? 'pages' : e.ctrl ? 'none' : null; // Ctrl: a pinch
        g = { owner, held: [], x: 0, y: 0, sum: 0, steps: 0, stepAt: -Infinity, dir: 0, back: 0, lifted: false, liftAt: 0, lastT: 0, lastMag: 0 };
      }
      g.lastT = e.t;
      g.lastMag = mag;
      if (g.owner) { give(e, armed); return; }
      g.x += Math.abs(e.dx);
      g.y += Math.abs(e.dy);
      g.held.push(e);
      if (mag && Math.max(g.x, g.y) < DECIDE_PX) return;
      const side = g.x >= SIDEWAYS * g.y;
      if (mag && side && g.held.length < SIDEWAYS_EVENTS) return;
      g.owner = side ? 'pages' : 'songs';
      const held = g.held;
      g.held = [];
      for (const h of held) give(h, armed);
    }

    return { wheel };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createNextScroll, wheelKind };
  else { root.createNextScroll = createNextScroll; root.wheelKind = wheelKind; }
})(typeof window !== 'undefined' ? window : globalThis);
