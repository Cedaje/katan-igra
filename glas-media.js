// Velike datoteke za igru "Pozajmi glas" (video scene i zvuk bez glasa).
// Sa DATABASE_URL se cuvaju u Postgres bazi (tabela ot_media, u komadima od 2 MB), inace u folderu data/media.
// Za brzo slanje igracima svaka datoteka se pri prvom citanju kopira u privremeni folder servera.
const fs = require('fs');
const os = require('os');
const path = require('path');
const STORE = require('./store');

const PART = 2 * 1024 * 1024;
const DIR = process.env.MEDIA_DIR || path.join(__dirname, 'data', 'media');
const CACHE = path.join(os.tmpdir(), 'glas-media');
const safe = (id) => /^[a-z0-9-]{3,60}$/.test(id);

let tableReady = null;
function table() {
  const pool = STORE.pool();
  if (!tableReady) tableReady = pool.query('CREATE TABLE IF NOT EXISTS ot_media (id text, part int, mime text, data bytea, PRIMARY KEY (id, part))');
  return tableReady;
}

async function put(id, buf, mime) {
  if (!safe(id)) throw new Error('los naziv datoteke');
  const pool = STORE.pool();
  if (pool) {
    await table();
    await pool.query('DELETE FROM ot_media WHERE id = $1', [id]);
    for (let i = 0, n = 0; i < buf.length || n === 0; i += PART, n++) {
      await pool.query('INSERT INTO ot_media (id, part, mime, data) VALUES ($1, $2, $3, $4)', [id, n, mime, buf.subarray(i, i + PART)]);
    }
  } else {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(path.join(DIR, id), buf);
    fs.writeFileSync(path.join(DIR, id + '.mime'), mime);
  }
  dropCache(id);
}

async function del(id) {
  if (!safe(id)) return;
  const pool = STORE.pool();
  if (pool) { await table(); await pool.query('DELETE FROM ot_media WHERE id = $1', [id]); } else {
    for (const f of [id, id + '.mime']) try { fs.unlinkSync(path.join(DIR, f)); } catch (_) { /* */ }
  }
  dropCache(id);
}

function dropCache(id) { for (const f of [id, id + '.mime']) try { fs.unlinkSync(path.join(CACHE, f)); } catch (_) { /* */ } }

// vraca { file, mime } za slanje (iz privremenog foldera), ili null ako datoteka ne postoji
const loading = new Map();
async function local(id) {
  if (!safe(id)) return null;
  const pool = STORE.pool();
  if (!pool) {
    const f = path.join(DIR, id);
    if (!fs.existsSync(f)) return null;
    let mime = 'application/octet-stream'; try { mime = fs.readFileSync(f + '.mime', 'utf8'); } catch (_) { /* */ }
    return { file: f, mime };
  }
  const f = path.join(CACHE, id);
  if (fs.existsSync(f) && fs.existsSync(f + '.mime')) return { file: f, mime: fs.readFileSync(f + '.mime', 'utf8') };
  if (!loading.has(id)) {
    loading.set(id, (async () => {
      await table();
      const r = await pool.query('SELECT mime, data FROM ot_media WHERE id = $1 ORDER BY part', [id]);
      if (!r.rows.length) return null;
      fs.mkdirSync(CACHE, { recursive: true });
      const tmp = f + '.tmp' + process.pid;
      const fd = fs.openSync(tmp, 'w');
      for (const row of r.rows) fs.writeSync(fd, row.data);
      fs.closeSync(fd);
      fs.renameSync(tmp, f);
      fs.writeFileSync(f + '.mime', r.rows[0].mime || 'application/octet-stream');
      return { file: f, mime: r.rows[0].mime };
    })().finally(() => loading.delete(id)));
  }
  return loading.get(id);
}

// koliko prostora zauzimaju sve datoteke (u bajtovima)
async function usage() {
  const pool = STORE.pool();
  if (pool) { await table(); const r = await pool.query('SELECT COALESCE(SUM(octet_length(data)), 0)::bigint AS n FROM ot_media'); return Number(r.rows[0].n); }
  try { return fs.readdirSync(DIR).filter((f) => !f.endsWith('.mime')).reduce((a, f) => a + fs.statSync(path.join(DIR, f)).size, 0); } catch (_) { return 0; }
}

module.exports = { put, del, local, usage };
