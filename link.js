// The one link other programs can open island with. droplet, the Control Center
// app, uses it to show island's settings where its own were:
//
//   yatin-island://settings              as a click on the tray icon
//   yatin-island://settings?x=100&y=200  with its top left corner there (DIP)
//
// Any website can open it too. So it only ever shows the settings: anything that
// is not exactly this is ignored, and whatever else comes on the same command
// line (a `--quit`, a `--start-with-windows on`) does not count (main.js).

const SCHEME = 'yatin-island:';
const MAX_LENGTH = 64;
const SETTINGS = /^yatin-island:\/\/settings\/?(\?.*)?$/i;
const POSITION = /^\?x=(-?\d{1,5})&y=(-?\d{1,5})$/;

// { at: null } or { at: { x, y } }; null when it is not a link island takes.
function parse(url) {
  if (typeof url !== 'string' || url.length > MAX_LENGTH) return null;
  const link = SETTINGS.exec(url);
  if (!link) return null;
  if (!link[1]) return { at: null };
  const pos = POSITION.exec(link[1]);
  return pos ? { at: { x: Number(pos[1]) + 0, y: Number(pos[2]) + 0 } } : null; // + 0: no -0
}

// What a command line asks for. null: no link in it. { ok: false }: a link that
// is not valid, so nothing at all may happen. { ok: true, at }: the settings.
function fromArgs(argv) {
  const url = argv.slice(1).find((a) => typeof a === 'string' && a.toLowerCase().startsWith(SCHEME));
  if (url === undefined) return null;
  const link = parse(url);
  return link ? { ok: true, at: link.at } : { ok: false };
}

// The top left corner for a window of w x h asked for at `at`: moved as little
// as needed to be whole inside the work area (its top left wins if it is too big).
function place(work, at, w, h) {
  const along = (want, start, room, size) => Math.max(start, Math.min(want, start + room - size));
  return { x: along(at.x, work.x, work.width, w), y: along(at.y, work.y, work.height, h) };
}

module.exports = { parse, fromArgs, place };
