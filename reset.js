// Восстановление доступа без почты и SMS.
// Код сброса выдаёт: сам ученик заранее (личный резервный код в настройках), учитель класса или администратор.
// В базе (kv['reset:<id>']) хранится только хеш кода; коды учителя и администратора действуют 24 часа и одноразовые.
const crypto = require('crypto');

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // без похожих символов: 0/O, 1/I
const DAY = 24 * 3600 * 1000;
const norm = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashOf = c => crypto.createHash('sha256').update('ba-reset:' + norm(c)).digest('hex');
function newCode() {
  const b = crypto.randomBytes(10);
  const s = Array.from(b, x => ALPHA[x % ALPHA.length]).join('');
  return `${s.slice(0, 5)}-${s.slice(5, 10)}`;
}

module.exports = function (app, { db, auth, wrap, limited, hashPassword }) {
  const key = pid => 'reset:' + pid;
  const codesOf = async pid => ((await db.kvGet(key(pid)))?.val?.codes || []).filter(c => !c.until || c.until > Date.now());

  // kind: 'own' — личный резервный код (без срока, заменяет предыдущий), 'teacher' / 'admin' — на сутки.
  async function issue(pid, kind) {
    const code = newCode();
    let codes = await codesOf(pid);
    if (kind === 'own') codes = codes.filter(c => c.kind !== 'own');
    codes.push({ h: hashOf(code), kind, at: Date.now(), until: kind === 'own' ? null : Date.now() + DAY });
    await db.kvSet(key(pid), { codes: codes.slice(-6) });
    return code;
  }

  app.post('/api/reset', wrap(async (req, res) => {
    if (limited(req)) return res.status(429).json({ error: 'limit' });
    const b = req.body || {};
    const username = String(b.username || '').trim().toLowerCase();
    const password = String(b.password || '');
    if (password.length < 6 || password.length > 72) return res.status(400).json({ error: 'password' });
    const p = username && await db.findByUsername(username);
    const codes = p ? await codesOf(p.id) : [];
    const h = hashOf(b.code);
    const hit = codes.find(c => crypto.timingSafeEqual(Buffer.from(c.h), Buffer.from(h)));
    if (!p || !hit) return res.status(400).json({ error: 'resetCode' });
    await db.setPassword(p.id, await hashPassword(password));
    await db.dropSessions(p.id, null);
    // Коды учителя и администратора одноразовые; личный код после использования тоже меняется — его нужно создать заново.
    await db.kvSet(key(p.id), { codes: codes.filter(c => c !== hit) });
    res.json({ ok: true, username: p.username });
  }));

  app.get('/api/me/recovery', auth, wrap(async (req, res) => {
    const own = (await codesOf(req.player.id)).find(c => c.kind === 'own');
    res.json({ has: !!own, at: own?.at || null });
  }));
  app.post('/api/me/recovery', auth, wrap(async (req, res) => {
    res.json({ code: await issue(req.player.id, 'own') });
  }));

  return { issue };
};
