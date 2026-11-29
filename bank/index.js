// Собирает банк: базовые вопросы (questions.js) + файлы предметов в этой папке.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const BASE = require('../questions');
const NAMES = {
  informatics: { ru: 'Информатика', kk: 'Информатика' },
  worldhistory: { ru: 'Всемирная история', kk: 'Дүниежүзі тарихы' },
  law: { ru: 'Основы права', kk: 'Құқық негіздері' },
  english: { ru: 'Английский язык', kk: 'Ағылшын тілі' },
  kazlang: { ru: 'Казахский язык', kk: 'Қазақ тілі' },
  kazlit: { ru: 'Казахская литература', kk: 'Қазақ әдебиеті' },
  ruslang: { ru: 'Русский язык', kk: 'Орыс тілі' },
  ruslit: { ru: 'Русская литература', kk: 'Орыс әдебиеті' }
};
const ORDER = ['history', 'mathlit', 'reading', 'math', 'physics', 'informatics', 'chemistry', 'biology', 'geography',
  'worldhistory', 'law', 'english', 'kazlang', 'kazlit', 'ruslang', 'ruslit'];
const BANK = {};
for (const k of ORDER) {
  // Файлы предмета: math.js, math2.js, math3.js…
  const extra = fs.readdirSync(__dirname).filter(f => new RegExp(`^${k}\\d*\\.js$`).test(f)).sort()
    .flatMap(f => require('./' + f).map((q, i) => ({ ...q, src: `${f.slice(0, -3)}#${i}` })));
  const name = BASE[k]?.name || NAMES[k];
  const q = [...(BASE[k]?.q || []), ...extra].map(x => ({
    ...x, id: k + ':' + crypto.createHash('sha1').update(JSON.stringify([x.t, x.o, x.l || null])).digest('hex').slice(0, 10)
  }));
  if (q.length) BANK[k] = { name, q };
}

// Английская версия: bank/en/<файл>.js — переводы по номеру задания в исходном файле (ключ «math2#0»).
const enDir = path.join(__dirname, 'en');
const EN = {}, ENCTX = {};
if (fs.existsSync(enDir)) for (const f of fs.readdirSync(enDir)) {
  const m = require(path.join(enDir, f));
  Object.assign(EN, m.q || {}); Object.assign(ENCTX, m.ctx || {});
}
for (const s of Object.values(BANK)) for (const q of s.q) {
  const tr = EN[q.src];
  if (!tr) continue;
  if (q.c && !ENCTX[q.c]) continue;
  q.t = { ...q.t, en: tr.t };
  q.o = { ...q.o, en: tr.o || q.o.ru };
  if (q.l) q.l = { ...q.l, en: tr.l || q.l.ru };
  q.e = { ...q.e, en: tr.e || '' };
  if (q.c) { q.ctx.en = ENCTX[q.c]; }
}
const ENNAMES = { history: 'History of Kazakhstan', mathlit: 'Mathematical literacy', reading: 'Reading literacy', math: 'Mathematics', physics: 'Physics',
  informatics: 'Computer science', chemistry: 'Chemistry', biology: 'Biology', geography: 'Geography', worldhistory: 'World history', law: 'Fundamentals of law',
  english: 'English', kazlang: 'Kazakh language', kazlit: 'Kazakh literature', ruslang: 'Russian language', ruslit: 'Russian literature' };
for (const [k, s] of Object.entries(BANK)) s.name = { ...s.name, en: ENNAMES[k] };

// Убранные задания (bank/retired.js) не попадают в тесты и игры, но по id их ещё можно найти — для старых результатов.
const RETIRED = require('./retired');
const ALL = new Map();
const { topicOf } = require('./topics');
const { TOPICS } = require('./topics');
for (const [k, s] of Object.entries(BANK)) { for (const q of s.q) { ALL.set(q.id, q); q.tp = topicOf(k, q); } s.q = s.q.filter(q => !RETIRED.has(q.id)); }

// ---------- Повторы (аудит ноябрь 2026) ----------
// 1) Точные повторы (тот же текст и те же варианты) — оставляем первое задание.
// 2) Шаблонные варианты «то же условие, другие числа» — оставляем не больше двух на шаблон,
//    чтобы в одной тренировке или пробном не попадались почти одинаковые задания.
// Убранные остаются в ALL (старые результаты открываются), список — BANK.DUPES для отчёта.
const norm = t => String(t || '').replace(/ё/g, 'е').replace(/[«»"“”„.,:;!?()\-–—]/g, ' ').replace(/\s+/g, ' ').trim();
const DUPES = [];
for (const [k, s] of Object.entries(BANK)) {
  const exact = new Set(), tmpl = new Map();
  s.q = s.q.filter(q => {
    const t = norm(q.t.ru), key = `${t}#${(q.o?.ru || []).map(norm).sort().join('|')}#${norm(q.ctx?.ru || '').slice(0, 200)}`;
    if (exact.has(key)) { DUPES.push({ id: q.id, why: 'exact' }); return false; }
    exact.add(key);
    if (q.ctx || q.type || t.length < 25) return true; // вопросы к тексту и форматы с выбором — не шаблоны
    q.tk = `${k}#${t.toLowerCase().replace(/\d+([.,]\d+)?/g, 'N')}`;
    const n = (tmpl.get(q.tk) || 0) + 1; tmpl.set(q.tk, n);
    if (n > 2) { DUPES.push({ id: q.id, why: 'template' }); return false; }
    return true;
  });
}

// ---------- Разобранные примеры для теории ----------
// По две задачи на тему уходят в теорию как разобранные примеры и не попадают в тренировки и пробные,
// чтобы ученик не встречал в тесте задание, решение которого уже прочитал.
for (const [k, s] of Object.entries(BANK)) {
  s.ex = [];
  for (const t of TOPICS[k] || []) {
    if (!t.note) continue;
    const pool = s.q.filter(q => q.tp === t.k && !q.type && !q.c && !q.ctx && q.e?.ru && q.e.ru.length > 20 && q.t.ru.length < 260);
    if (pool.length < 8) continue; // в маленькой теме примеры не забираем — справка остаётся без них
    const step = Math.floor(pool.length / 2);
    for (const q of [pool[0], pool[step]]) s.ex.push(q);
  }
  const ex = new Set(s.ex.map(q => q.id));
  s.q = s.q.filter(q => !ex.has(q.id));
}

// ---------- Формат и уровень ----------
// Формат ЕНТ: single — один ответ, ctx — по контексту, m — один или несколько ответов, p — на соответствие.
// Уровень A/B/C определяется автоматически по формату и объёму решения — это ориентир, а не оценка НЦТ.
const level = q => {
  if (q.type === 'm' || q.type === 'p') return 'C';
  const e = (q.e?.ru || '').length, t = (q.t?.ru || '').length;
  const steps = (q.e?.ru || '').split(/[.;]|⇒|→|=/).length;
  if (q.ctx) return e > 160 || steps > 5 ? 'C' : 'B';
  if (e > 160 || steps > 6 || t > 220) return 'C';
  if (e > 60 || steps > 3 || t > 110) return 'B';
  return 'A';
};
for (const s of Object.values(BANK)) for (const q of [...s.q, ...s.ex]) { q.fmt = q.type || (q.ctx || q.c ? 'ctx' : 'single'); q.lv = level(q); }

// ---------- Пояснения ----------
// Пояснения, дописанные после аудита (bank/explain.js): id → [ru, kk]. Заменяют пустые и слишком короткие.
const EXPLAIN = require('./explain');
for (const q of ALL.values()) {
  const add = EXPLAIN[q.id];
  if (add) q.e = { ...(q.e || {}), ru: add[0], kk: add[1] || add[0] };
}
// Задания на соответствие без пояснения: показываем верные пары — это и есть ход решения для такого формата.
for (const q of ALL.values()) {
  if (q.type !== 'p' || (q.e?.ru || '').trim() || !q.l) continue;
  const pairs = lang => (q.l[lang] || q.l.ru).map((l, i) => `${l} — ${(q.o[lang] || q.o.ru)[q.a[i]]}`).join('; ');
  q.e = { ...(q.e || {}), ru: `Верные пары: ${pairs('ru')}.`, kk: `Дұрыс жұптар: ${pairs('kk')}.` };
}
Object.defineProperty(BANK, 'ALL', { value: ALL, enumerable: false });
Object.defineProperty(BANK, 'DUPES', { value: DUPES, enumerable: false });
module.exports = BANK;
