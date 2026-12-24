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
