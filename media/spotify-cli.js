// Spotify's own command-line tool (spotify_cli.exe, shipped with its desktop app since
// late 2026): the queue, likes and play counts of the running, logged-in Spotify, with
// no Web API and no key. It is undocumented, so whatever goes wrong here (missing,
// blocked, hanging, other output) is a null or false, never an error.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const TRACK = /^spotify:track:[0-9A-Za-z]{22}$/;
const isTrack = (uri) => typeof uri === 'string' && uri.length === 36 && TRACK.test(uri);

// Beside the Spotify that plays. The Store app's is an execution alias, which
// lstat can read but stat can't open.
function cliPath(app, env = process.env) {
  const id = String(app || '');
  let file = null;
  if (/^SpotifyAB\.SpotifyMusic/i.test(id)) {
    if (env.LOCALAPPDATA) file = path.join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'spotify_cli.exe');
  } else if (/spotify/i.test(id) && env.APPDATA) {
    file = path.join(env.APPDATA, 'Spotify', 'spotify_cli.exe');
  }
  try { return file && fs.lstatSync(file) ? file : null; } catch { return null; }
}

// { code, out }: code 0 only when the tool ran and succeeded.
function runTool(exe, args, timeout) {
  return new Promise((resolve) => {
    try {
      const child = execFile(exe, args, { windowsHide: true, timeout, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
        (err, out) => resolve({ code: err ? err.code || 1 : 0, out: String(out || '') }));
      child.on('error', () => {}); // reported through the callback
    } catch (e) {
      resolve({ code: e.code || 1, out: '' });
    }
  });
}

const text = (v) => (typeof v === 'string' ? v : '');

class SpotifyCli {
  constructor({ path: find = cliPath, run = runTool, timeout = 3000 } = {}) {
    this.find = find;
    this.run = run;
    this.timeout = timeout;
    this.exe = null;
  }

  // The player Windows reports; looked up again each time, since Spotify updates itself.
  setApp(app) { this.exe = this.find(app) || null; }

  get available() { return !!this.exe; }

  async exec(args) {
    if (!this.exe) return { code: 1, out: '' };
    try { return await this.run(this.exe, args, this.timeout); } catch { return { code: 1, out: '' }; }
  }

  async read(args) {
    const r = await this.exec([...args, '--format', 'json']);
    if (r.code !== 0) return null;
    try {
      const v = JSON.parse(r.out);
      return v && typeof v === 'object' ? v : null;
    } catch { return null; }
  }

  async queue() {
    const v = await this.read(['queue', 'list']);
    const now = v && v.currently_playing;
    if (!now || !text(now.uri) || !text(now.name)) return null;
    const next = (Array.isArray(v.next_tracks) ? v.next_tracks : [])
      .map((t, place) => t && { uri: t.uri, uid: text(t.uid), name: t.name, artist: text(t.artist), place }) // place: for move()
      .filter((t) => t && text(t.uri) && text(t.name));
    return { current: { uri: now.uri, name: now.name }, next };
  }

  async liked(uri) {
    if (!isTrack(uri)) return null;
    const v = await this.read(['library', 'contains', uri]);
    const on = v && v.contains && v.contains[uri];
    return typeof on === 'boolean' ? on : null;
  }

  async facts(uri) {
    if (!isTrack(uri)) return null;
    const v = await this.read(['lookup', uri, '--fields', 'total_plays,release_date']);
    const song = v && Array.isArray(v.entities) && v.entities.find((e) => e && e.uri === uri);
    if (!song) return null;
    const field = (name) => {
      const f = (Array.isArray(song.metadata) ? song.metadata : []).find((m) => m && m.field === name);
      return f ? String(f.value) : '';
    };
    const plays = Number(field('total_plays'));
    const year = /^(\d{4})(-|$)/.exec(field('release_date')); // "2022-10-7"
    return { plays: Number.isSafeInteger(plays) && plays > 0 ? plays : 0, year: year ? year[1] : '' };
  }

  async command(args) { return (await this.exec(args)).code === 0; }

  async setLiked(uri, on) { return isTrack(uri) && this.command(['library', on ? 'add' : 'remove', uri]); }

  async move(from, to) {
    if (![from, to].every((n) => Number.isSafeInteger(n) && n >= 0)) return false;
    return this.command(['queue', 'move', String(from), String(to)]);
  }

  async next() { return this.command(['next']); }
}

// "47.4M plays · 2022"; a part that is missing is left out.
function factsText(f) {
  if (!f) return '';
  let plays = '';
  if (f.plays > 0) {
    let n = f.plays, unit = '';
    for (const u of ['K', 'M', 'B']) {
      if (n < 999.95) break; // 999,950 reads 1M, not 1000K
      n /= 1000;
      unit = u;
    }
    const shown = unit ? String(Math.round(n * 10) / 10) : String(n);
    plays = `${shown}${unit} ${f.plays === 1 ? 'play' : 'plays'}`;
  }
  return [plays, f.year].filter(Boolean).join(' · ');
}

module.exports = { SpotifyCli, cliPath, runTool, factsText, isTrack };
