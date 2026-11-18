import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const defaultPublic = fileURLToPath(new URL('./public/', import.meta.url));
const defaultDb = fileURLToPath(new URL('./.data/sideby.sqlite', import.meta.url));
const cookieName = 'sideby_session';
const maxAge = 60 * 60 * 24 * 30;
const mime = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'], ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'], ['.png', 'image/png'], ['.ico', 'image/x-icon'],
]);
const areas = new Set(['大安區', '中山區', '信義區']);
const categories = new Set(['散步', '藝文', '運動', '桌遊']);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (message) => { throw new RequestError(400, message); };
const conflict = (message) => { throw new RequestError(409, message); };
const digest = (token) => createHash('sha256').update(token).digest('hex');

export function validateEvent(input, now = Date.now()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) bad('請確認活動資料。');
  const field = (key, label, max, multiline = false) => {
    const raw = input[key];
    if (typeof raw !== 'string') bad(`請填寫${label}。`);
    const value = raw.trim();
    if (!value || [...value].length > max) bad(`${label}請填寫 1 到 ${max} 字。`);
    const normalized = multiline ? value.replace(/\r\n?/g, '\n') : value;
    const test = multiline ? normalized.replace(/\n/g, '') : normalized;
    if (/[\x00-\x1f\x7f]/u.test(test)) bad(`${label}包含不支援的字元。`);
    return normalized;
  };
  const title = field('title', '活動名稱', 50);
  const place = field('place', '公共集合地點', 80);
  const description = field('description', '活動介紹', 500, true);
  const { area, category, capacity } = input;
  if (!areas.has(area)) bad('請選擇有效的行政區。');
  if (!categories.has(category)) bad('請選擇有效的活動類型。');
  if (!Number.isInteger(capacity) || capacity < 2 || capacity > 20) bad('人數上限須為 2 到 20 人（含主辦人）。');
  const start = typeof input.start === 'string' &&
    /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(input.start);
  if (!start) bad('請選擇有效的開始時間。');
  const [, year, month, day] = start;
  const calendar = new Date(`${year}-${month}-${day}T00:00:00.000Z`);
  const ms = Date.parse(input.start);
  if (!Number.isFinite(ms) || !Number.isFinite(calendar.valueOf()) ||
      calendar.toISOString().slice(0, 10) !== `${year}-${month}-${day}`) bad('請選擇有效的開始時間。');
  if (ms <= now) bad('開始時間必須晚於現在。');
  return { title, place, description, area, category, capacity, start: new Date(ms).toISOString() };
}

export function sampleEvents(now = Date.now()) {
  const day = new Date(now + 8 * 3600000);
  day.setUTCHours(0, 0, 0, 0);
  const start = (offset, hour, minutes = 0) =>
    new Date(+day + (offset * 24 + hour - 8) * 3600000 + minutes * 60000).toISOString();
  return [
    ['sample-park', '大安森林公園晨間散步', '大安區', '散步', '大安森林公園捷運站出口廣場', start(1, 9, 30), 6, '想找幾位喜歡慢慢走的搭子。繞公園一圈，散步約一小時。請帶水、穿好走的鞋；下雨就改天。', '小葵'],
    ['sample-gallery', '午後看展搭子', '中山區', '藝文', '臺北市立美術館入口廣場', start(2, 14), 5, '一起看展，不趕行程。先在入口廣場集合，入場費各自負擔。看完可以自由分享最喜歡的一件作品。', '阿澄'],
    ['sample-run', '信義夜跑 3 公里', '信義區', '運動', '信義廣場公共步道', start(3, 19, 30), 4, '不計時、不比配速，跑走都歡迎。路線走照明良好的公共步道，請準備水與好走的鞋。', '阿夏'],
    ['sample-games', '下班來一局輕桌遊', '中山區', '桌遊', '中山捷運站四號出口廣場', start(4, 19), 6, '從簡單的遊戲開始，第一次玩也沒問題。先在站外公共廣場集合，再一起去附近的公開營業場地，費用各自負擔。', '小米'],
    ['sample-photo', '午後光影攝影散步', '信義區', '藝文', '松山文創園區正門', start(5, 15), 8, '一起找街角的光影。手機或相機都可以，不偷拍路人；約一小時後在原地解散。', '小宇'],
    ['sample-coffee', '上午公園慢走', '大安區', '散步', '大安森林公園捷運站出口廣場', start(6, 10, 30), 4, '用一小時走出好心情。路線平緩，走到一半會休息，需要的話可以提早離開。', '阿庭'],
  ].map(([id, title, area, category, place, start, capacity, description, hostName]) =>
    ({ id, title, area, category, place, start, capacity, description, hostId: `host-${id}`, hostName }));
}

function initialize(db) {
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS identities (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT UNIQUE, expires INTEGER
    ) STRICT;
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, area TEXT NOT NULL, category TEXT NOT NULL,
      place TEXT NOT NULL, start TEXT NOT NULL, capacity INTEGER NOT NULL CHECK(capacity BETWEEN 2 AND 20),
      description TEXT NOT NULL, host_id TEXT NOT NULL REFERENCES identities(id),
      cancelled INTEGER NOT NULL DEFAULT 0 CHECK(cancelled IN (0,1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS guests (
      event_id TEXT NOT NULL REFERENCES events(id), identity_id TEXT NOT NULL REFERENCES identities(id),
      PRIMARY KEY(event_id, identity_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS setup (key TEXT PRIMARY KEY) STRICT;
  `);
  transaction(db, () => {
    if (!db.prepare('INSERT OR IGNORE INTO setup VALUES (?)').run('sample-v1').changes) return;
    const host = db.prepare('INSERT INTO identities (id,name) VALUES (?,?)');
    const event = db.prepare('INSERT INTO events (id,title,area,category,place,start,capacity,description,host_id) VALUES (?,?,?,?,?,?,?,?,?)');
    const guest = db.prepare('INSERT INTO guests VALUES (?,?)');
    const guestCounts = [2, 3, 3, 2, 4, 1];
    sampleEvents().forEach((e, idx) => {
      host.run(e.hostId, e.hostName);
      event.run(e.id, e.title, e.area, e.category, e.place, e.start, e.capacity, e.description, e.hostId);
      for (let i = 1; i <= guestCounts[idx]; i++) {
        const guestId = `guest-${e.id}-${i}`;
        host.run(guestId, `示範參加者 ${i}`);
        guest.run(e.id, guestId);
      }
    });
  });
}

function transaction(db, callback) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = callback();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function checkOrigin(req, origin, secure) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') {
    throw new RequestError(403, '請直接在 Sideby 頁面上操作。');
  }
  const sent = req.headers.origin;
  const expected = origin ?? `${secure ? 'https' : 'http'}://${req.headers.host}`;
  if (sent && sent !== expected) throw new RequestError(403, '請直接在 Sideby 頁面上操作。');
}

function tokenFrom(req) {
  const raw = (req.headers.cookie ?? '').split(';').map(x => x.trim()).find(x => x.startsWith(`${cookieName}=`));
  const value = raw?.slice(cookieName.length + 1);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, '請以 JSON 傳送活動資料。');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 8192) {
      req.resume();
      throw new RequestError(413, '活動資料太長。');
    }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { bad('無法讀取活動資料。'); }
}

function json(res, value, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

export async function createApp({ dbPath = defaultDb, publicDir = defaultPublic, origin = null, secureCookies = false } = {}) {
  if (origin && (new URL(origin).origin !== origin || !/^https?:\/\//.test(origin))) {
    throw new Error('ORIGIN must be a canonical HTTP(S) origin with no path or trailing slash.');
  }
  if (dbPath !== ':memory:') await mkdir(dirname(resolve(dbPath)), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath);
  try { initialize(db); } catch (error) { db.close(); throw error; }

  const getSession = db.prepare('SELECT id,name FROM identities WHERE token_hash = ? AND expires > ?');
  const addSession = db.prepare('INSERT INTO identities (id,name,token_hash,expires) VALUES (?,?,?,?)');
  const getState = db.prepare(`
    SELECT e.id,e.title,e.area,e.category,e.place,e.start,e.capacity,e.description,
      e.host_id AS hostId, i.name AS hostName, e.cancelled,
      1 + (SELECT COUNT(*) FROM guests WHERE event_id = e.id) AS count,
      EXISTS(SELECT 1 FROM guests WHERE event_id = e.id AND identity_id = ?) AS joined
    FROM events e JOIN identities i ON i.id = e.host_id
    ORDER BY e.start, e.id
  `);
  const getEvent = db.prepare('SELECT * FROM events WHERE id = ?');
  const getGuest = db.prepare('SELECT 1 FROM guests WHERE event_id = ? AND identity_id = ?');
  const countGuests = db.prepare('SELECT COUNT(*) AS total FROM guests WHERE event_id = ?');
  const create = db.prepare('INSERT INTO events (id,title,area,category,place,start,capacity,description,host_id) VALUES (?,?,?,?,?,?,?,?,?)');
  const edit = db.prepare('UPDATE events SET title=?,area=?,category=?,place=?,start=?,capacity=?,description=? WHERE id=?');
  const cancel = db.prepare('UPDATE events SET cancelled = 1 WHERE id = ?');
  const join = db.prepare('INSERT INTO guests VALUES (?,?)');
  const withdraw = db.prepare('DELETE FROM guests WHERE event_id = ? AND identity_id = ?');
  const base = resolve(publicDir);
  const publicHost = origin && new URL(origin).host;
  const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/i;

  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    try {
      // Do not trust an arbitrary Host header when constructing the expected origin.
      // Public reverse proxies must forward the configured external Host.
      const requestedHost = req.headers.host ?? '';
      if (publicHost ? requestedHost !== publicHost : !loopbackHost.test(requestedHost)) {
        throw new RequestError(403, '這個網址未設定為 Sideby 的服務網址。');
      }
      const { pathname } = new URL(req.url, 'http://local.invalid');
      if (pathname.startsWith('/api/')) {
        checkOrigin(req, origin, secureCookies);
        const token = tokenFrom(req);
        let me = token ? getSession.get(digest(token), Date.now()) : null;
        if (pathname === '/api/state' && req.method === 'GET') {
          if (!me) {
            const secret = randomBytes(32).toString('base64url');
            const id = randomUUID();
            me = { id, name: `訪客 ${id.slice(0, 4).toUpperCase()}` };
            addSession.run(id, me.name, digest(secret), Date.now() + maxAge * 1000);
            res.setHeader('Set-Cookie', `${cookieName}=${secret}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`);
          }
          const events = getState.all(me.id).map(row => ({
            ...row, cancelled: Boolean(row.cancelled), joined: Boolean(row.joined)
          }));
          return json(res, { me, events });
        }
        const match = /^\/api\/events\/([a-z0-9-]+)(?:\/(join|withdraw|cancel))?$/.exec(pathname);
        const createRequest = pathname === '/api/events' && req.method === 'POST';
        const editRequest = match && !match[2] && req.method === 'PATCH';
        const actionRequest = match && match[2] && req.method === 'POST';
        if (!createRequest && !editRequest && !actionRequest) throw new RequestError(404, '找不到這個功能。');
        if (!me) throw new RequestError(401, '訪客身分已失效，請重新整理後再試。');
        const updated = createRequest || editRequest ? validateEvent(await readJson(req)) : null;
        if (createRequest) {
          const id = randomUUID();
          const { title, area, category, place, start, capacity, description } = updated;
          create.run(id, title, area, category, place, start, capacity, description, me.id);
          return json(res, { ok: true, id }, 201);
        }
        const [, id, action] = match;
        transaction(db, () => {
          const existing = getEvent.get(id);
          if (!existing) throw new RequestError(404, '找不到這個活動。');
          const host = existing.host_id === me.id;
          if ((editRequest || action === 'cancel') && !host) throw new RequestError(403, '只有主辦人可以修改或取消活動。');
          if (action === 'withdraw') {
            if (host) conflict('主辦人無法退出自己主辦的活動。');
            withdraw.run(id, me.id);
            return;
          }
          if (action === 'cancel' && existing.cancelled) return;
          if (existing.cancelled) conflict('這場活動已取消。');
          if (action === 'join' && getGuest.get(id, me.id)) return;
          if (action === 'join' && host) conflict('你是這場活動的主辦人，已保留名額。');
          if (Date.parse(existing.start) <= Date.now()) conflict('這場活動已開始，無法再操作。');
          if (action === 'cancel') return void cancel.run(id);
          const count = countGuests.get(id).total + 1;
          if (editRequest) {
            const { title, area, category, place, start, capacity, description } = updated;
            if (capacity < count) conflict('上限不可少於目前參加人數。');
            edit.run(title, area, category, place, start, capacity, description, id);
          } else if (action === 'join') {
            if (count >= existing.capacity) conflict('名額已滿，請看看其他活動。');
            join.run(id, me.id);
          }
        });
        return json(res, { ok: true });
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') throw new RequestError(405, '此頁面不支援這個操作。');
      const decoded = decodeURIComponent(pathname);
      const relative = decoded === '/' ? 'index.html' : decoded.slice(1);
      if (!/^[A-Za-z0-9][A-Za-z0-9_/.-]*$/.test(relative) || relative.split('/').some(part => part.startsWith('.'))) {
        throw new RequestError(404, '找不到頁面。');
      }
      const file = resolve(base, relative);
      const contentType = mime.get(extname(file));
      if (!file.startsWith(base + sep) || !contentType) throw new RequestError(404, '找不到頁面。');
      const data = await readFile(file).catch(error => {
        if (error.code === 'ENOENT' || error.code === 'EISDIR') throw new RequestError(404, '找不到頁面。');
        throw error;
      });
      res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': data.length, 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) {
      if (!res.headersSent && !res.destroyed) {
        if (error instanceof RequestError) json(res, { error: error.message }, error.status);
        else if (error instanceof URIError) json(res, { error: '網址格式不正確。' }, 400);
        else {
          console.error('Sideby request failed:', error.code ?? error.name);
          json(res, { error: '暫時無法完成，請稍後再試。' }, 500);
        }
      }
    }
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const host = process.env.HOST ?? '127.0.0.1';
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be an integer between 0 and 65535.');
  const server = await createApp({
    dbPath: process.env.DB_PATH, origin: process.env.ORIGIN ?? null, secureCookies: process.env.SECURE_COOKIES === '1',
  });
  server.listen(port, host, () => {
    const bound = server.address().port;
    console.log(`Sideby listening on http://${host.includes(':') ? '[' + host + ']' : host}:${bound}`);
  });
}
