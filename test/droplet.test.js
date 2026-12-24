// droplet's side of the pipe (activity/droplet.js, activity/hub.js): what counts
// as one of its lines, and that the pipe's two users don't touch each other.
const { test } = require('node:test');
const assert = require('node:assert');
const net = require('net');
const { Hub } = require('../activity/hub');
const droplet = require('../activity/droplet');

const ctl = { state: async () => ({ quns: 5, dnd: 0, fg: 0, fgRoot: 0 }), focus: async () => true };
const NOW = 1798131600000;
const msg = (over = {}) => ({ v: 1, src: 'droplet', event: 'Connection', kind: 'wifi', name: 'Home_5G', connected: true, t: NOW, ...over });
const parse = (over) => droplet.parseConnection(JSON.stringify(msg(over)), NOW);

// ---- one line ------------------------------------------------------------------

test('a line as droplet sends it', () => {
  assert.deepStrictEqual(parse(), { kind: 'wifi', name: 'Home_5G', connected: true });
  assert.deepStrictEqual(parse({ kind: 'bt', name: 'Headphones', connected: false }), { kind: 'bt', name: 'Headphones', connected: false });
  assert.deepStrictEqual(parse({ later: { x: 1 } }), { kind: 'wifi', name: 'Home_5G', connected: true }, 'unknown fields are ignored');
});

test('every field is checked, and a wrong one drops the line', () => {
  for (const over of [
    { v: 2 }, { v: '1' }, { v: undefined }, { src: 'claude' }, { src: 'Droplet' }, { event: 'connection' }, { event: 'Stop' },
    { kind: 'usb' }, { kind: 'constructor' }, { kind: ['wifi'] }, { connected: 1 }, { connected: 'true' }, { connected: undefined },
    { name: '' }, { name: '   ' }, { name: 5 }, { name: null }, { name: ['a'] }, { name: 'x'.repeat(249) },
    { t: NOW - 60001 }, { t: NOW + 60001 }, { t: String(NOW) }, { t: undefined }, { t: null },
  ]) assert.strictEqual(parse(over), null, JSON.stringify(over));
  for (const line of ['', 'null', '[]', '7', '{"v":1', '"droplet"']) assert.strictEqual(droplet.parseConnection(line, NOW), null, line);
  assert.strictEqual(parse({ pad: 'x'.repeat(4096) }), null, 'too long');
});

test('names are cut to 60 whole characters', () => {
  assert.strictEqual(parse({ name: 'n'.repeat(100) }).name, 'n'.repeat(60));
  assert.strictEqual(parse({ name: '🎧'.repeat(70) }).name, '🎧'.repeat(60));
  assert.strictEqual(parse({ name: '  Cafe  ' }).name, 'Cafe');
});

test('only a real src field makes a line droplet\'s', () => {
  assert.ok(droplet.isLine('{"v":1,"src":"droplet"}'));
  assert.ok(droplet.isLine('{"src" : "droplet"}'));
  assert.ok(!droplet.isLine(JSON.stringify({ src: 'claude', cwd: 'C:\\droplet', act: '{"src":"droplet"}' })));
});

test('installed is asked by its link', () => {
  const asked = [];
  const app = (name) => ({ getApplicationNameForProtocol: (u) => { asked.push(u); return name; } });
  assert.strictEqual(droplet.installed(app('droplet')), true);
  assert.strictEqual(droplet.installed(app('')), false);
  assert.deepStrictEqual(asked, ['prahaar-droplet://', 'prahaar-droplet://']);
});

// ---- peeks ---------------------------------------------------------------------------

const tick = () => new Promise((r) => { setImmediate(r); });
// A listening hub without a pipe or timers; `now` moves by hand (hub.tick reads Date.now).
function peekHub(t, state = { quns: 5, dnd: 0, fg: 0, fgRoot: 0 }) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const hub = new Hub({ ctl: { state: async () => state, focus: async () => true } });
  hub.server = { close() {} };
  hub.sources = { claude: true, droplet: true };
  const peeks = [], banners = [];
  hub.on('peek', (p) => peeks.push(p && [p.kind, p.label]));
  hub.on('banner', (p) => banners.push([p.kind, p.label]));
  const pass = async (ms) => {
    for (let left = ms; left > 0; left -= 250) { t.mock.timers.tick(250); hub.tick(); await tick(); await tick(); }
  };
  return { hub, state, peeks, banners, pass };
}
const wifi = (name, connected = true) => ({ kind: 'wifi', name, connected });
const bt = (name, connected = true) => ({ kind: 'bt', name, connected });
const claude = (hub, event, extra = {}) => hub.onLine(JSON.stringify({ v: 1, src: 'claude', session: 's1', cwd: 'C:\\w\\api', event, t: Date.now(), ...extra }));

test('a connection peeks for 5 s, silently, and can be clicked away', async (t) => {
  const { hub, peeks, pass } = peekHub(t);
  let last;
  hub.on('peek', (p) => { if (p) last = p; });
  hub.onConnection(wifi('Home_5G'));
  await pass(4750);
  assert.deepStrictEqual(peeks, [['connected', 'Home_5G']]);
  assert.deepStrictEqual([last.icon, last.chime, hub.openPage], ['wifi', false, 0], 'the island opens on Music from it');
  await pass(500);
  assert.deepStrictEqual(peeks, [['connected', 'Home_5G'], null]);
  await pass(1000);
  hub.onConnection(bt('Headphones', false));
  await pass(500);
  assert.deepStrictEqual(peeks[2], ['disconnected', 'Headphones']);
  await hub.jump(last.session);
  assert.strictEqual(peeks[3], null);
  await pass(1000);
  assert.strictEqual(peeks.length, 4);
});

test('only the latest about a device; Wi-Fi is one device', async (t) => {
  const { hub, state, peeks, pass } = peekHub(t, { quns: 3, dnd: 0, fg: 0, fgRoot: 0 });
  hub.onConnection(wifi('Home_5G', false));
  hub.onConnection(bt('Headphones'));
  hub.onConnection(bt('Mouse'));
  hub.onConnection(wifi('Library_WiFi'));
  hub.onConnection(bt('Headphones', false));
  state.quns = 5;
  await pass(20000);
  // 5 s each: by the third's turn it is more than 10 s old
  assert.deepStrictEqual(peeks.filter(Boolean), [['connected', 'Mouse'], ['connected', 'Library_WiFi']]);
});

test('at most three wait', async (t) => {
  const { hub } = peekHub(t, { quns: 3, dnd: 0, fg: 0, fgRoot: 0 });
  for (const n of ['A', 'B', 'C', 'D', 'E']) hub.onConnection(bt(n));
  assert.deepStrictEqual(hub.queue.map((q) => q.conn.name), ['C', 'D', 'E']);
});

test('fullscreen, Do Not Disturb and lock hold it; after 10 s it is dropped', async (t) => {
  for (const [hold, release] of [
    [(h, s) => { s.quns = 3; }, (h, s) => { s.quns = 5; }],
    [(h, s) => { s.dnd = 1; }, (h, s) => { s.dnd = 0; }],
    [(h) => h.setLocked(true), (h) => h.setLocked(false)],
  ]) {
    t.mock.timers.reset();
    const { hub, state, peeks, pass } = peekHub(t);
    hold(hub, state);
    hub.onConnection(wifi('Home_5G'));
    await pass(5000);
    assert.deepStrictEqual(peeks, []);
    release(hub, state);
    await pass(3000);
    assert.deepStrictEqual(peeks, [['connected', 'Home_5G']], 'soon enough: shown');
    await pass(5000);
    hold(hub, state);
    hub.onConnection(wifi('Home_5G', false));
    await pass(11000);
    release(hub, state);
    await pass(5000);
    assert.strictEqual(peeks.filter(Boolean).length, 1, 'too late: dropped');
    assert.strictEqual(hub.queue.length, 0);
  }
});

test('Claude needing you removes it at once, and nothing about connections shows until it is settled', async (t) => {
  const { hub, peeks, pass } = peekHub(t);
  claude(hub, 'UserPromptSubmit');
  hub.onConnection(wifi('Home_5G'));
  await pass(500);
  claude(hub, 'Notification', { ntype: 'permission_prompt' });
  assert.deepStrictEqual(peeks, [['connected', 'Home_5G'], null], 'gone in the same moment');
  await pass(1000);
  assert.deepStrictEqual(peeks[2], ['permission', 'api']);
  hub.onConnection(bt('Headphones'));
  await pass(9000);
  assert.strictEqual(peeks.length, 3, 'a needs-you peek does not give way to it');
  claude(hub, 'PostToolUse', { tool: 'Bash' });
  await pass(750);
  assert.deepStrictEqual(peeks.slice(3), [null, ['connected', 'Headphones']]);
});

test('a question that has not peeked yet counts too', async (t) => {
  const { hub, peeks, pass } = peekHub(t);
  const sock = { once() {}, end() {}, destroy() {} };
  hub.onConnection(wifi('Home_5G'));
  await pass(500);
  hub.onLine(JSON.stringify({ v: 1, src: 'claude', session: 's1', cwd: 'C:\\w\\api', event: 'PermissionRequest', tool: 'Bash', act: 'ls', ask: '0123456789abcdef', t: Date.now() }), sock);
  assert.deepStrictEqual(peeks, [['connected', 'Home_5G'], null]);
  hub.onConnection(bt('Headphones'));
  await pass(5000);
  assert.strictEqual(peeks.length, 2);
  hub.answer('0123456789abcdef', 'deny');
  await pass(1000);
  assert.deepStrictEqual(peeks[2], ['connected', 'Headphones']);
});

test('Claude\'s finished peek goes first', async (t) => {
  const { hub, peeks, pass } = peekHub(t);
  claude(hub, 'UserPromptSubmit');
  await pass(12000);
  hub.nextAt = Date.now() + 500;
  hub.onConnection(wifi('Home_5G'));
  claude(hub, 'Stop');
  await pass(3000);
  assert.deepStrictEqual(peeks, [['finished', 'api']]);
  await pass(4000);
  assert.deepStrictEqual(peeks.slice(1), [null, ['connected', 'Home_5G']]);
});

test('island open: a banner, but not while Claude waits; nothing is left for later', async (t) => {
  const { hub, peeks, banners, pass } = peekHub(t);
  hub.setIslandOpen(true);
  hub.onConnection(wifi('Home_5G'));
  await pass(500);
  assert.deepStrictEqual(banners, [['connected', 'Home_5G']]);
  claude(hub, 'Notification', { ntype: 'permission_prompt' });
  await pass(500);
  hub.onConnection(bt('Headphones'));
  await pass(500);
  assert.deepStrictEqual(banners.map((b) => b[0]), ['connected', 'permission']);
  assert.ok(!hub.queue.some((q) => q.conn));
  assert.deepStrictEqual(peeks, []);
});

test('switching one source off takes only its own peek away', async (t) => {
  const { hub, peeks, pass } = peekHub(t);
  hub.start = () => {}; // already listening
  hub.onConnection(wifi('Home_5G'));
  await pass(500);
  hub.setSources({ claude: false, droplet: true });
  assert.strictEqual(peeks.length, 1);
  hub.setSources({ claude: true, droplet: false });
  assert.deepStrictEqual(peeks, [['connected', 'Home_5G'], null]);
  assert.strictEqual(hub.queue.length, 0);
});

test('names are never logged', async (t) => {
  const { hub, pass } = peekHub(t);
  const lines = [];
  hub.log = (...a) => lines.push(a.join(' '));
  hub.onConnection(wifi('Home_5G'));
  hub.onConnection(bt('Headphones'));
  await pass(8000);
  assert.ok(lines.length >= 3);
  assert.ok(!/Home_5G|Headphones/.test(lines.join()), lines.join());
});

test('its links: whole numbers, and what Windows is asked to open is fixed', () => {
  assert.strictEqual(droplet.settingsLink(100, -200), 'prahaar-droplet://settings?x=100&y=-200');
  assert.strictEqual(droplet.settingsLink(99.6, 0.4), 'prahaar-droplet://settings?x=100&y=0');
  assert.strictEqual(droplet.DOWNLOAD_PAGE, 'https://github.com/Prahaar123/droplet/releases/latest');
});

// ---- the pipe's two users ----------------------------------------------------------

let n = 0;
function makeHub() {
  const hub = new Hub({ ctl, pipe: `\\\\.\\pipe\\island-test-${process.pid}-${++n}` });
  hub.got = [];
  hub.onConnection = (c) => hub.got.push(c);
  return hub;
}
const claudeLine = (over = {}) => JSON.stringify({ v: 1, src: 'claude', event: 'UserPromptSubmit', session: 's1', cwd: 'C:\\work\\api', t: Date.now(), ...over });
const dropletLine = (over = {}) => JSON.stringify(msg({ t: Date.now(), ...over }));

test('neither on: no pipe', () => {
  const hub = makeHub();
  hub.setSources({ claude: false, droplet: false });
  assert.strictEqual(hub.running, false);
});

test('each source alone: only its own lines count', (t) => {
  const hub = makeHub();
  t.after(() => hub.stop());
  hub.setSources({ claude: false, droplet: true });
  assert.strictEqual(hub.running, true);
  hub.onLine(claudeLine());
  hub.onLine(claudeLine({ event: 'Usage', five: { p: 40, r: Date.now() / 1000 + 600 } }));
  hub.onLine(dropletLine());
  assert.deepStrictEqual([hub.list().length, hub.usage, hub.got.length], [0, null, 1]);
  hub.setSources({ claude: true, droplet: false });
  hub.onLine(claudeLine());
  hub.onLine(dropletLine());
  assert.deepStrictEqual([hub.list().length, hub.got.length], [1, 1]);
});

test('Claude Code off while droplet keeps the pipe: sessions, usage and questions go, the pipe stays', (t) => {
  const hub = makeHub();
  t.after(() => hub.stop());
  hub.setSources({ claude: true, droplet: true });
  const server = hub.server;
  hub.onLine(claudeLine({ event: 'Usage', five: { p: 40, r: Date.now() / 1000 + 600 } }));
  let closed = false;
  const sock = { once() {}, destroy() { closed = true; } };
  assert.strictEqual(hub.onLine(claudeLine({ event: 'PermissionRequest', tool: 'Bash', ask: '0123456789abcdef', act: 'ls' }), sock), true);
  hub.setSources({ claude: false, droplet: true });
  assert.deepStrictEqual([hub.list().length, hub.usage, hub.questions.size, closed], [0, null, 0, true]);
  assert.strictEqual(hub.server, server, 'the same pipe, never closed in between');
});

test('a droplet flood is cut off and leaves Claude Code\'s limit alone', (t) => {
  const hub = makeHub();
  t.after(() => hub.stop());
  hub.setSources({ claude: true, droplet: true });
  for (let i = 0; i < 1000; i++) hub.onLine(dropletLine());
  assert.strictEqual(hub.got.length, 20);
  hub.onLine(claudeLine());
  assert.strictEqual(hub.list().length, 1);
});

test('over a real pipe with Claude Code off: droplet is heard, an ask is hung up on at once', async (t) => {
  const hub = makeHub();
  t.after(() => hub.stop());
  hub.setSources({ claude: false, droplet: true });
  const say = (line) => new Promise((resolve, reject) => {
    const s = net.connect(hub.pipe, () => s.write(line + '\n'));
    s.on('error', reject);
    s.on('close', () => resolve('closed'));
    if (line.includes('droplet')) setTimeout(() => s.end(), 100);
    else setTimeout(() => resolve('still open'), 1500).unref();
  });
  await say(dropletLine({ kind: 'bt', name: 'Kopfhörer' }));
  assert.deepStrictEqual(hub.got, [{ kind: 'bt', name: 'Kopfhörer', connected: true }]);
  assert.strictEqual(await say(claudeLine({ event: 'PermissionRequest', ask: '0123456789abcdef' })), 'closed');
});
