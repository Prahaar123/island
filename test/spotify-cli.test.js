// media/spotify-cli.js with a fake runner: what is run, what comes back, and that
// nothing the tool does (missing, hanging, other output) is more than a null.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SpotifyCli, cliPath, factsText, runTool } = require('../media/spotify-cli');

const URI = 'spotify:track:3iICKiDTyIK5qoVl2hXB2f';
const STORE = 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify';
const json = (o) => ({ code: 0, out: JSON.stringify(o) });

function fake(answer) {
  const ran = [];
  const cli = new SpotifyCli({ path: () => 'C:\\x\\spotify_cli.exe', run: async (exe, args) => { ran.push(args); return typeof answer === 'function' ? answer(args) : answer; } });
  cli.setApp(STORE);
  return { cli, ran };
}

test('the tool is looked for beside the Spotify that plays, never on PATH', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'island-cli-'));
  const env = { LOCALAPPDATA: path.join(dir, 'local'), APPDATA: path.join(dir, 'roaming'), PATH: dir };
  fs.writeFileSync(path.join(dir, 'spotify_cli.exe'), '');
  assert.strictEqual(cliPath(STORE, env), null);
  assert.strictEqual(cliPath('Spotify.exe', env), null);
  const store = path.join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'spotify_cli.exe');
  const classic = path.join(env.APPDATA, 'Spotify', 'spotify_cli.exe');
  for (const f of [store, classic]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ''); }
  assert.strictEqual(cliPath(STORE, env), store);
  assert.strictEqual(cliPath('Spotify.exe', env), classic);
  assert.strictEqual(cliPath('Chrome', env), null);
  assert.strictEqual(cliPath('', env), null);
  assert.strictEqual(cliPath(STORE, {}), null);
});

test('queue: the current song and the next ones', async () => {
  const { cli, ran } = fake(json({
    currently_playing: { uri: URI, uid: 'a', name: 'Summer High', artist: 'AP Dhillon', provider: 'context' },
    // entries without a name are skipped, but still count as places in Spotify's queue
    next_tracks: [{ uid: 'z', uri: 'spotify:track:6SPLYHHBN0dKGaoD2Jcccs', name: '' }, { uri: 'spotify:track:6SPLYHHBN0dKGaoD2Jcccs', uid: 'b', name: 'Hills', artist: 'AP Dhillon, Shinda Kahlon', provider: 'context' }, { uid: 'c' }, null],
    revision: '1',
  }));
  assert.deepStrictEqual(await cli.queue(), {
    current: { uri: URI, name: 'Summer High' },
    next: [{ uri: 'spotify:track:6SPLYHHBN0dKGaoD2Jcccs', uid: 'b', name: 'Hills', artist: 'AP Dhillon, Shinda Kahlon', place: 1 }],
  });
  assert.deepStrictEqual(ran, [['queue', 'list', '--format', 'json']]);
});

test('anything unexpected from the tool is null', async () => {
  for (const r of [{ code: 1, out: 'failed: client connection failed' }, { code: 0, out: 'hello' }, { code: 0, out: '' }, json(null), json({}), json([]),
    json({ currently_playing: null, next_tracks: [] }), json({ currently_playing: { name: 'x' } })]) {
    assert.strictEqual(await fake(r).cli.queue(), null, r.out);
    assert.strictEqual(await fake(r).cli.liked(URI), null, r.out);
    assert.strictEqual(await fake(r).cli.facts(URI), null, r.out);
  }
  const boom = fake(() => { throw new Error('spawn'); }).cli;
  assert.strictEqual(await boom.queue(), null);
  assert.strictEqual(await boom.next(), false);
});

test('liked and facts', async () => {
  const a = fake(json({ contains: { [URI]: true } }));
  assert.strictEqual(await a.cli.liked(URI), true);
  assert.deepStrictEqual(a.ran, [['library', 'contains', URI, '--format', 'json']]);
  assert.strictEqual(await fake(json({ contains: { [URI]: false } })).cli.liked(URI), false);
  const b = fake(json({ entities: [{ uri: URI, metadata: [{ field: 'release_date', value: '2022-10-7' }, { field: 'total_plays', value: '47400331' }] }] }));
  assert.deepStrictEqual(await b.cli.facts(URI), { plays: 47400331, year: '2022' });
  assert.deepStrictEqual(b.ran, [['lookup', URI, '--fields', 'total_plays,release_date', '--format', 'json']]);
  // known song, no numbers
  assert.deepStrictEqual(await fake(json({ entities: [{ uri: URI, metadata: [] }] })).cli.facts(URI), { plays: 0, year: '' });
  assert.deepStrictEqual(await fake(json({ entities: [{ uri: URI, metadata: [{ field: 'total_plays', value: 'lots' }, { field: 'release_date', value: 'soon' }] }] })).cli.facts(URI), { plays: 0, year: '' });
});

test('commands: exact arguments, true only when the tool succeeded', async () => {
  const { cli, ran } = fake({ code: 0, out: 'ok' });
  assert.strictEqual(await cli.setLiked(URI, true), true);
  assert.strictEqual(await cli.setLiked(URI, false), true);
  assert.strictEqual(await cli.move(2, 0), true);
  assert.strictEqual(await cli.next(), true);
  assert.deepStrictEqual(ran, [['library', 'add', URI], ['library', 'remove', URI], ['queue', 'move', '2', '0'], ['next']]);
  assert.strictEqual(await fake({ code: 1, out: '' }).cli.next(), false);
});

test('only Spotify track links and whole numbers are ever passed on', async () => {
  const { cli, ran } = fake({ code: 0, out: '{}' });
  for (const bad of ['', null, '--help', 'spotify:episode:3iICKiDTyIK5qoVl2hXB2f', URI + ' --x', 'spotify:track:short', 'spotify:local:a:b:c:1', URI + '\n']) {
    assert.strictEqual(await cli.liked(bad), null);
    assert.strictEqual(await cli.facts(bad), null);
    assert.strictEqual(await cli.setLiked(bad, true), false);
  }
  for (const n of [-1, 1.5, '1', NaN]) assert.strictEqual(await cli.move(n, 0), false);
  assert.deepStrictEqual(ran, []);
});

test('without the tool nothing runs', async () => {
  let ran = 0;
  const cli = new SpotifyCli({ path: () => null, run: async () => { ran++; return { code: 0, out: '' }; } });
  cli.setApp(STORE);
  assert.strictEqual(cli.available, false);
  assert.strictEqual(await cli.queue(), null);
  assert.strictEqual(await cli.next(), false);
  assert.strictEqual(ran, 0);
});

test('a tool that hangs is ended after the time limit', async () => {
  const t = Date.now();
  const r = await runTool(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], 300);
  assert.notStrictEqual(r.code, 0);
  assert.ok(Date.now() - t < 2500);
  assert.notStrictEqual((await runTool(path.join(os.tmpdir(), 'no-such-tool.exe'), [], 300)).code, 0);
});

test('a tool that leaves a child holding its output open is not waited for', async () => {
  const t = Date.now();
  const leave = "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], { stdio: 'inherit', detached: true }).unref(); setInterval(() => {}, 1000)";
  const r = await runTool(process.execPath, ['-e', leave], 400);
  assert.notStrictEqual(r.code, 0);
  assert.ok(Date.now() - t < 2500, `${Date.now() - t} ms`);
});

test('facts as text', () => {
  const t = (plays, year = '') => factsText({ plays, year });
  assert.strictEqual(t(47400331, '2022'), '47.4M plays · 2022');
  assert.strictEqual(t(890000), '890K plays');
  assert.strictEqual(t(1234), '1.2K plays');
  assert.strictEqual(t(999950), '1M plays');
  assert.strictEqual(t(2100000000), '2.1B plays');
  assert.strictEqual(t(512), '512 plays');
  assert.strictEqual(t(1), '1 play');
  assert.strictEqual(t(0, '2022'), '2022');
  assert.strictEqual(t(0), '');
  assert.strictEqual(factsText(null), '');
});
