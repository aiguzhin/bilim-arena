// Проверка ключевых сценариев Bilim Arena в настоящем браузере: npm test
// Поднимает сайт на свободном порту с временной базой в памяти (рабочие данные не трогает),
// проходит сценарии и печатает итог. Нужен Playwright с Chromium: npm i -D playwright && npx playwright install chromium
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let chromium, devices;
try { ({ chromium, devices } = require('playwright')); } catch {
  console.error('Не найден Playwright. Установите: npm i -D playwright && npx playwright install chromium');
  process.exit(1);
}
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const PORT = 5600 + Math.floor(Math.random() * 300);
const B = `http://localhost:${PORT}`;
const DATA = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ba-test-')), 'db.json');
let failed = 0, passed = 0;
const ok = (cond, name, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };
const section = t => console.log(`\n${t}`);

// Каждый запрос регистрации — со своего «адреса», чтобы не упереться в ограничение попыток.
let ipN = 1;
const post = async (p, body) => (await fetch(B + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.0.${ipN++}` }, body: JSON.stringify(body) })).json();

async function startServer() {
  const env = { ...process.env, PORT: String(PORT), DATA_FILE: DATA };
  delete env.DATABASE_URL;
  const srv = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(B + '/healthz')).ok) return srv; } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  srv.kill(); throw new Error('Сайт не запустился:\n' + log);
}

async function main() {
  const srv = await startServer();
  const br = await chromium.launch();
  const cspErrors = [];
  // bypass — только для axe: его скрипт вставляется в страницу, и CSP сайта справедливо его блокирует.
  const ctx = async ({ token = null, lang = 'ru', scheme = 'light', mobile = false, width, bypass = false } = {}) => {
    const c = await br.newContext({ ...(mobile ? devices['iPhone 13'] : { viewport: { width: width || 1366, height: 860 } }), colorScheme: scheme, bypassCSP: bypass });
    await c.addInitScript(([t, l]) => { if (t) localStorage.setItem('ba_token', t); localStorage.setItem('ba_lang', l); }, [token, lang]);
    c.on('console', m => { if (/Content Security Policy/i.test(m.text())) cspErrors.push(m.text().slice(0, 200)); });
    return c;
  };
  const open = async (c, p) => { const page = await c.newPage(); await page.goto(B + p, { waitUntil: 'networkidle' }).catch(() => {}); await page.waitForTimeout(400); return page; };
  const axe = async page => {
    await page.addScriptTag({ content: AXE });
    return page.evaluate(async () => (await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] } }))
      .violations.map(v => `${v.id}: ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(', ')}`));
  };

  try {
    const sname = 'test_s' + Date.now() % 1e6;
    const stud = (await post('/api/register', { username: sname, email: sname + '@mail.kz', password: 'secret12', name: 'Тест Ученик', terms: true, age: 'minor', parent: true })).token;
    if (!stud) throw new Error('Не удалось зарегистрировать тестового ученика');

    section('Заголовки безопасности');
    const h = (await fetch(B + '/')).headers;
    ok(/default-src 'self'/.test(h.get('content-security-policy') || ''), 'CSP задан');
    ok(h.get('x-content-type-options') === 'nosniff', 'X-Content-Type-Options: nosniff');
    ok(h.get('x-frame-options') === 'DENY' && /frame-ancestors 'none'/.test(h.get('content-security-policy')), 'сайт нельзя встроить во фрейм');
    ok(!!h.get('referrer-policy'), 'Referrer-Policy задан');
    ok(!h.get('x-powered-by'), 'нет X-Powered-By');
    ok(!h.get('strict-transport-security'), 'HSTS не отправляется по обычному HTTP');
    const hs = (await fetch(B + '/', { headers: { 'X-Forwarded-Proto': 'https' } })).headers;
    ok(/max-age=\d+/.test(hs.get('strict-transport-security') || ''), 'HSTS отправляется за HTTPS-прокси');

    section('Вход обязателен');
    for (const u of ['/api/subjects', '/api/theory', '/api/ratings', '/api/leaders', '/api/unis', '/api/tours', '/api/practice', '/api/me', '/api/users/' + sname, '/api/daily'])
      ok((await fetch(B + u)).status === 401, `без входа ${u} → 401`);
    ok((await fetch(B + '/p/' + sname)).status === 401, 'фото профиля без ключа не отдаётся');
    ok((await fetch(B + '/api/config')).status === 200, 'настройки входа доступны без аккаунта');
    const reg = async b => (await fetch(B + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.1.0.${ipN++}` }, body: JSON.stringify({ username: 'c' + Date.now() % 1e7, password: 'secret12', name: 'Тест', ...b }) })).json();
    ok((await reg({ age: 'adult' })).error === 'terms', 'регистрация без принятия правил отклоняется');
    ok((await reg({ terms: true })).error === 'age', 'регистрация без возрастной группы отклоняется');
    ok((await reg({ terms: true, age: 'minor' })).error === 'parent', 'младше 18 без согласия родителя — отказ');
    ok(!!(await reg({ terms: true, age: 'adult' })).token, 'взрослый с принятыми правилами регистрируется');
    {
      const c = await ctx(); const p = await open(c, '/ent?x=1');
      ok(p.url().endsWith('/login?next=%2Fent%3Fx%3D1'), 'закрытая страница → вход с адресом возврата', p.url());
      ok(!(await p.$('#tabbar:visible')) && !(await p.$('.nav__theory:visible')), 'гость не видит разделов платформы');
      await p.fill('#loginForm input[name=login]', sname + '@mail.kz'); await p.fill('#loginForm input[name=password]', 'secret12');
      await p.click('#loginBtn'); await p.waitForTimeout(900);
      ok(new URL(p.url()).pathname === '/ent', 'после входа по почте — возврат на запрошенную страницу', p.url());
      await c.close();
      for (const lang of ['ru', 'kk']) {
        const k = await ctx({ lang }); const q = await open(k, '/');
        await q.click('#tab-register');
        ok(await q.isVisible('#regForm input[name=terms]') && await q.isVisible('#regForm input[name=age]'), `регистрация с согласиями на ${lang}`);
        await q.fill('#regForm input[name=username]', 'kk_' + Date.now() % 1e6); await q.fill('#regForm input[name=password]', 'secret12'); await q.fill('#regForm input[name=name]', 'Айгерім');
        await q.click('#regBtn'); await q.waitForTimeout(200);
        ok(await q.evaluate(() => document.activeElement?.name === 'age' && !!document.querySelector('#ferr-age')), `${lang}: без возраста — ошибка у поля и фокус`);
        ok(await q.inputValue('#regForm input[name=name]') === 'Айгерім', `${lang}: введённые данные сохраняются при ошибке`);
        await k.close();
      }
    }

    section('Кнопка меню и подписи');
    for (const [lang, want] of [['ru', 'Меню'], ['kk', 'Мәзір']]) {
      const c = await ctx({ token: stud, lang }); const p = await open(c, '/');
      ok(await p.getAttribute('#menuBtn', 'aria-label') === want, `кнопка меню называется «${want}» (${lang})`);
      ok(await p.evaluate(() => getComputedStyle(document.querySelector('.skip')).position === 'fixed'), `есть ссылка «к содержимому» (${lang})`);
      await c.close();
    }

    section('Тема и цвет строки браузера');
    {
      const c = await ctx({ token: stud }); const p = await open(c, '/');
      await p.click('#menuBtn'); await p.click('[data-qtheme="dark"]'); await p.waitForTimeout(200);
      const dark = await p.$$eval('meta[name="theme-color"]', m => m.map(x => x.content));
      ok(dark.every(v => v === '#0E1522'), 'тёмная тема → тёмный цвет строки', dark.join(','));
      await p.click('[data-qtheme="light"]'); await p.waitForTimeout(200);
      const light = await p.$$eval('meta[name="theme-color"]', m => m.map(x => x.content));
      ok(light.every(v => v === '#FFFFFF'), 'светлая тема → светлый цвет строки', light.join(','));
      await p.click('[data-qtheme="system"]'); await c.close();
    }

    section('Формы с ошибками');
    {
      const c = await ctx(); const p = await open(c, '/login?mode=login');
      await p.click('#loginBtn'); await p.waitForTimeout(200);
      ok(await p.evaluate(() => document.activeElement?.name === 'login' && document.activeElement.getAttribute('aria-invalid') === 'true'), 'вход: пустое поле получает фокус и aria-invalid');
      ok(!!(await p.$('#loginForm .ferr')), 'вход: текст ошибки рядом с полем');
      await p.fill('#loginForm input[name="login"]', 'nobody_here'); await p.fill('#loginForm input[name="password"]', 'wrongpass1'); await p.click('#loginBtn'); await p.waitForTimeout(600);
      ok((await p.textContent('#loginError')).trim().length > 0, 'вход: неверный пароль — сообщение об ошибке');
      const f = await open(c, '/forgot');
      ok(await f.evaluate(() => document.activeElement?.name === 'username'), 'восстановление: на компьютере фокус в поле логина');
      await f.click('#fgBtn'); await f.waitForTimeout(200);
      ok(await f.evaluate(() => document.activeElement?.getAttribute('aria-invalid') === 'true'), 'восстановление: пустая форма — фокус на первом поле с ошибкой');
      await c.close();
      const m = await ctx({ mobile: true }); const mp = await open(m, '/login?mode=login');
      ok(await mp.evaluate(() => !document.activeElement || document.activeElement === document.body || document.activeElement.tagName === 'A'), 'телефон: клавиатура не открывается сама на входе');
      await m.close();
    }

    section('Каталог: темы, теория, ошибки из тренировок');
    {
      const api = async (p, body) => (await fetch(B + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + stud }, body: body ? JSON.stringify(body) : undefined })).json();
      const th = await api('/api/theory');
      ok(th.subjects.length === 16, 'теория есть по всем 16 предметам', String(th.subjects.length));
      for (const s of ['history', 'reading', 'worldhistory', 'kazlit', 'ruslang', 'english']) ok((th.subjects.find(x => x.s === s)?.topics.length || 0) >= 4, `темы теории: ${s}`);
      const st = await api('/api/practice/start', { subject: 'physics' });
      ok(st.items.length === 10 && st.items.every(i => i.fmt && i.lv), 'у заданий тренировки есть формат и уровень');
      let wrong = null;
      for (const it of st.items) {
        const n = it.q.o.ru.length, ans = it.q.type === 'm' ? [0] : it.q.type === 'p' ? it.q.l.ru.map(() => 0) : 0;
        const r = await api('/api/practice/check', { id: it.id, ord: it.ord, answer: ans });
        if (r.got < r.max) { wrong = it.id; break; }
      }
      {
        const c = await ctx({ token: stud, lang: 'kk' }); const pg = await open(c, '/theory/history/khan');
        ok(/1465/.test(await pg.textContent('#app')), 'страница теории открывается после входа (kk)');
        const rt = await open(c, '/rating');
        ok(!!(await rt.$('#app table, #app .empty')) && !/401|auth/.test(await rt.textContent('#app')), 'рейтинг загружается после входа');
        await c.close();
      }
      const pr = await api('/api/practice');
      ok(wrong && pr.total >= 1, 'ошибка из тренировки попала в «Работу над ошибками»');
    }

    section('Тренировка и разбор ответа');
    {
      const c = await ctx({ token: stud }); const p = await open(c, '/practice?s=physics&tp=kin');
      ok(await p.$('h1') !== null, 'на экране вопроса есть h1');
      ok(!!(await p.getAttribute('.ps__prog', 'aria-label')), 'у полосы прогресса есть подпись', await p.getAttribute('.ps__prog', 'aria-label'));
      await p.click('#psQ .eopt[data-n="0"]'); await p.click('#psCheck'); await p.waitForTimeout(700);
      ok(await p.isVisible('.rv'), 'после ответа показан разбор');
      ok(/[✓✗±]/.test(await p.textContent('.rv__verdict')), 'итог ответа показан не только цветом');
      ok(await p.isVisible('#psNext'), 'есть кнопка «Дальше»');
      await c.close();
    }

    section('Доступность (axe) в светлой и тёмной теме');
    const pages = [[null, ['/login', '/forgot', '/terms', '/privacy']], [stud, ['/', '/practice', '/theory', '/unis', '/settings/account', '/rating', '/chat', '/plan']]];
    for (const scheme of ['light', 'dark']) for (const [token, list] of pages) {
      const c = await ctx({ token, scheme, bypass: true });
      for (const p of list) { const page = await open(c, p); const v = await axe(page); ok(!v.length, `${scheme} ${token ? 'ученик' : 'гость'} ${p}`, v.join('; ')); await page.close(); }
      await c.close();
    }
    {
      const c = await ctx({ token: stud, scheme: 'dark', bypass: true }); const p = await open(c, '/practice?s=physics&tp=kin');
      await p.click('#psQ .eopt[data-n="0"]'); await p.click('#psCheck'); await p.waitForTimeout(700);
      const v = await axe(p); ok(!v.length, 'dark разбор ответа', v.join('; ')); await c.close();
    }

    section('Нет горизонтальной прокрутки');
    for (const width of [320, 390, 768, 1366]) {
      const c = await ctx({ token: stud, width });
      for (const p of ['/', '/practice']) { const page = await open(c, p); const ov = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(ov <= 0, `${width}px ${p}`, `${ov}px`); await page.close(); }
      await c.close();
    }

    section('CSP не мешает сайту');
    ok(!cspErrors.length, 'нет нарушений CSP в консоли', [...new Set(cspErrors)].slice(0, 3).join(' | '));
  } finally {
    await br.close(); srv.kill();
    fs.rmSync(path.dirname(DATA), { recursive: true, force: true });
  }
  console.log(`\nИтого: ${passed} прошло, ${failed} не прошло`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
