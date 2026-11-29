(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const app = $('#app');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LETTERS = ['A', 'B', 'C', 'D'];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // ---------- сессия ----------
  const getToken = () => { try { return localStorage.getItem('ba_token') || ''; } catch { return ''; } };
  // Рабочая часть закрыта входом и на сервере: любой запрос к своему /api из модулей сайта получает токен,
  // даже если модуль вызывает fetch напрямую (теория, вузы, рейтинги…). Чужие адреса не трогаем.
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input?.url || '';
    const same = url.startsWith('/api/') || url.startsWith(location.origin + '/api/');
    const tok = getToken();
    if (!same || !tok) return nativeFetch(input, init);
    const headers = new Headers(init.headers || (typeof input === 'object' ? input.headers : undefined) || {});
    if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${tok}`);
    return nativeFetch(input, { ...init, headers });
  };
  const setToken = t => { try { t ? localStorage.setItem('ba_token', t) : localStorage.removeItem('ba_token'); } catch {} };
  // Несколько аккаунтов на одном устройстве: токены хранятся списком, активный — в ba_token.
  const getAccounts = () => { try { return JSON.parse(localStorage.getItem('ba_accounts') || '[]'); } catch { return []; } };
  const setAccounts = list => { try { localStorage.setItem('ba_accounts', JSON.stringify(list)); } catch {} };
  const rememberAccount = (token, u) => {
    if (!token || !u) return;
    const list = getAccounts().filter(a => a.token !== token && a.id !== u.id);
    list.unshift({ token, id: u.id, username: u.username, name: u.name, avatar: u.avatar || null, photo: u.photo || null, rating: u.rating });
    setAccounts(list.slice(0, 6));
  };
  const forgetAccount = token => setAccounts(getAccounts().filter(a => a.token !== token));
  const socket = io({ autoConnect: false, transports: ['websocket', 'polling'], auth: cb => cb({ token: getToken() }) });
  async function api(path, opts = {}) {
    const r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}`, ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const data = await r.json().catch(() => ({ error: 'server' }));
    if (r.status === 401 && path !== '/api/login') { signOut(); throw Object.assign(new Error('auth'), { code: 'auth' }); }
    if (!r.ok) throw Object.assign(new Error(data.error || 'server'), { code: data.error || 'server' });
    return data;
  }

  // ---------- язык ----------
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} }
  };
  let lang = store.get('ba_lang') || (/^kk/i.test(navigator.language) ? 'kk' : 'ru');
  let L = I18N[lang];
  const pick = obj => (obj && typeof obj === 'object' ? obj[lang] ?? obj.ru : obj);
  const LANGN = { kk: 'Қазақша', ru: 'Русский', en: 'English' };
  // Язык вопросов баттла: если хост выбрал язык, все видят задания на нём.
  const qp = o => (room?.lang && o && typeof o === 'object' ? (o[room.lang] ?? o.ru) : pick(o));
  const cityName = c => (lang === 'kk' ? (CITIES.find(x => x[0] === c)?.[1] || (c === 'Другой город' ? L.otherCity : c)) : c);

  // Ошибка формы: текст в общем блоке, поле помечено программно (aria-invalid) и получает фокус.
  const FIELD_OF = { username: 'username', taken: 'username', wrong: 'username', password: 'password', name: 'name', city: 'city', school: 'school', consent: 'consent', resetCode: 'code' };
  const formError = (form, errEl, code) => {
    form.querySelectorAll('[aria-invalid]').forEach(el => { el.removeAttribute('aria-invalid'); if (el.getAttribute('aria-describedby') === errEl.id) el.removeAttribute('aria-describedby'); });
    errEl.textContent = code ? (L.err[code] || L.err.server) : '';
    const el = code && form.elements[FIELD_OF[code]];
    if (el && el.offsetParent !== null) { el.setAttribute('aria-invalid', 'true'); el.setAttribute('aria-describedby', errEl.id); el.focus(); }
  };
  // Пустые и слишком короткие поля ловим до отправки: первое такое поле получает фокус.
  const firstMissing = (form, names) => {
    for (const n of names) {
      const el = form.elements[n]; if (!el || el.offsetParent === null) continue;
      if (el.type === 'checkbox' ? !el.checked : !el.value.trim() || (el.minLength > 0 && el.value.length < el.minLength)) return n;
    }
    return null;
  };
  // Клавиатура на телефоне не должна открываться сама: автофокус только при мыши.
  const focusIfDesktop = el => { if (el && matchMedia('(pointer: fine)').matches) el.focus(); };

  function applyStatic() {
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = L[el.dataset.i18n]; });
    document.querySelectorAll('[data-i18n-ph]').forEach(el => { el.placeholder = L[el.dataset.i18nPh]; });
    // Подписи для программ чтения с экрана у кнопок без текста.
    document.querySelectorAll('[data-i18n-aria]').forEach(el => { const v = L[el.dataset.i18nAria]; if (v) { el.setAttribute('aria-label', v); if (el.hasAttribute('title')) el.title = v; } });
    const seg = $('#langSeg'); seg.dataset.active = lang;
    seg.querySelectorAll('[data-lang]').forEach(b => { const on = b.dataset.lang === lang; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; });
    const sel = $('#citySelect'), cur = sel.value;
    sel.innerHTML = `<option value="">${L.fCityPick}</option>` + CITIES.map(([ru, kk]) => `<option value="${ru}">${lang === 'kk' ? kk : ru}</option>`).join('') + `<option value="Другой город">${L.otherCity}</option>`;
    sel.value = cur;
    renderChip();
  }

  let meta = { subjects: {}, mandatory: [], combos: {}, count: 0 };
  let me = null, room = null, current = null, picked = null, tick = null, lastEnd = null, lastReveal = null;
  let cleanup = [];

  const setLang = next => {
    if (next === lang) return;
    lang = next; L = I18N[lang]; store.set('ba_lang', lang);
    applyStatic(); fitNav();
    if (room && room.state === 'playing' && current) viewQuestion(true);
    else if (room && room.state === 'lobby') viewLobby();
    else if (room && room.state === 'done' && lastEnd) viewResult(lastEnd);
    else if (!room) route();
  };
  $('#langSeg').addEventListener('click', e => { const b = e.target.closest('[data-lang]'); if (b) setLang(b.dataset.lang); });
  $('#langSeg').addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault(); setLang(lang === 'ru' ? 'kk' : 'ru'); $(`#langSeg [data-lang="${lang}"]`).focus();
  });

  const topicName = t => {
    if (!t) return '';
    if (t.startsWith('combo:')) { const [a, b] = meta.combos[t.slice(6)] || []; return a ? `${pick(meta.subjects[a])} — ${pick(meta.subjects[b])}` : ''; }
    return pick(meta.subjects[t]);
  };

  // ---------- профиль ----------
  function renderChip() {
    const chip = $('#profileChip');
    document.body.classList.toggle('guest', !me);
    if (!me) { chip.hidden = true; return; }
    chip.hidden = false;
    chip.innerHTML = ACC.avatar(me, 'sm');
    chip.title = `${me.name} · ${L.meTitle}`;
    chip.setAttribute('aria-label', chip.title);
    rememberAccount(getToken(), me);
  }

  function signIn(token, user) {
    setToken(token); me = user; useSettings(user.settings); renderChip();
    socket.connect();
  }
  function signOut() {
    forgetAccount(getToken());
    const next = getAccounts()[0];
    setToken(next ? next.token : ''); me = null; room = null; current = null; lastEnd = null;
    socket.disconnect(); renderChip();
    history.replaceState({}, '', next ? '/me' : '/login');
    route();
  }
  function switchTo(token) {
    leaveRoom();
    setToken(token); me = null;
    socket.disconnect(); renderChip();
    go('/me');
  }

  function openProfile() {
    return new Promise(resolve => {
      const dlg = $('#profileDlg'), form = $('#profileForm'), err = $('#profileError'), f = form.elements;
      attachSchoolSuggest(f.school, f.city);
      f.name.value = me.name; f.school.value = schoolName(me.school); f.city.value = me.city;
      err.textContent = '';
      $('#profileCancel').onclick = () => { dlg.close(); resolve(null); };
      form.onsubmit = async e => {
        e.preventDefault();
        try {
          const r = await api('/api/me', { method: 'PATCH', body: { name: f.name.value, school: f.school.value, city: f.city.value } });
          me = { ...me, ...r.user }; renderChip(); socket.emit('profile_updated');
          dlg.close(); resolve(me);
        } catch (x) { err.textContent = L.err[x.code] || L.err.server; }
      };
      dlg.showModal();
    });
  }

  $('#profileChip').onclick = () => go('/me');

  socket.on('connect', () => {
    if (room && room.code && room.state !== 'done') socket.emit('join', { code: room.code }, () => {});
  });
  socket.on('connect_error', e => { if (e.message === 'auth') signOut(); });

  // ---------- утилиты ----------
  let toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2800); }
  function go(path) { history.pushState({}, '', path); route(); }
  function reset() { closeMenu?.(); cleanup.forEach(f => f()); cleanup = []; clearInterval(tick); tick = null; }
  function setTitle(t) { document.title = t ? `${t} — Bilim Arena` : L.titleDefault; }

  document.addEventListener('click', e => {
    const a = e.target.closest('a[data-link]');
    if (!a || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    if (room && room.state !== 'done' && room.state !== 'lobby' && !confirm(L.leaveConfirm)) return;
    leaveRoom();
    go(a.getAttribute('href'));
  });
  window.addEventListener('popstate', () => { leaveRoom(); route(); });

  function leaveRoom() { if (room) socket.emit('leave', { code: room.code }); room = null; current = null; lastEnd = null; }

  // ---------- маршруты ----------
  // Пришёл по приглашению (?ref=логин) — запоминаем, чтобы засчитать при регистрации.
  try { const rf = new URLSearchParams(location.search).get('ref'); if (rf && /^[a-z0-9_.]{3,20}$/i.test(rf)) localStorage.setItem('ba_ref', rf.toLowerCase()); } catch {}
  const refOf = () => { try { return localStorage.getItem('ba_ref') || undefined; } catch { return undefined; } };
  // Шапка: подсвечиваем раздел, в котором находится человек, и прячем ссылки, которым не хватает места
  // (порядок: сначала вузы, потом игры, теория, пробный ЕНТ, тренировка — все они есть в меню).
  const NAV = [['.nav__practice', p => p === '/practice'], ['.nav__ent', p => p.startsWith('/ent')], ['.nav__theory', p => p.startsWith('/theory')],
    ['.nav__games', p => p.startsWith('/games') || p === '/play'], ['.nav__unis', p => p.startsWith('/unis')], ['#chatBtn', p => p.startsWith('/chat')], ['#friendsBtn', p => p.startsWith('/friends')]];
  function markNav(path) {
    for (const [sel, ok] of NAV) { const a = document.querySelector('#mainNav ' + sel); if (!a) continue; const on = ok(path); a.classList.toggle('is-active', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); }
    fitNav();
  }
  const DROP = ['.nav__unis', '.nav__games', '.nav__theory', '.nav__ent', '.nav__practice'];
  function fitNav() {
    const inner = document.querySelector('.top__in'), logo = inner?.querySelector('.logo'), nav = document.getElementById('mainNav');
    if (!inner || !nav) return;
    const links = DROP.map(s => nav.querySelector(s)).filter(Boolean);
    links.forEach(a => a.classList.remove('nav--fold'));
    const fits = () => nav.scrollWidth <= nav.clientWidth + 1 && logo.getBoundingClientRect().right + (innerWidth < 700 ? 12 : 24) <= nav.getBoundingClientRect().left && nav.getBoundingClientRect().right <= inner.getBoundingClientRect().right + 1;
    const top = inner.closest('.top'); top?.classList.remove('top--tight');
    for (const a of links) { if (fits()) break; a.classList.add('nav--fold'); }
    if (!fits()) top?.classList.add('top--tight'); // совсем узко: прячем надпись у логотипа, остаётся значок
  }
  const refit = () => { cancelAnimationFrame(fitNav.f); fitNav.f = requestAnimationFrame(fitNav); };
  addEventListener('resize', refit);
  // Ссылки «только для вошедших» и аватар появляются позже — пересчитываем, когда меняются размеры элементов шапки.
  if (window.ResizeObserver) { const ro = new ResizeObserver(refit); document.querySelectorAll('#mainNav > *, .top__in > .logo').forEach(el => ro.observe(el)); }
  document.fonts?.ready?.then(fitNav);

  async function route() {
    reset();
    const path = location.pathname;
    const tab = path === '/' ? 'home' : path.startsWith('/ent') ? 'ent' : path === '/practice' ? 'practice' : path === '/games' || path === '/play' || path.startsWith('/b/') ? 'games' : path === '/me' || path.startsWith('/me/') || path.startsWith('/settings') ? 'me' : '';
    document.querySelectorAll('#tabbar [data-tab]').forEach(a => a.toggleAttribute('aria-current', a.dataset.tab === tab));
    markNav(path);
    document.body.classList.toggle('on-auth', ['/login', '/register', '/forgot'].includes(path));
    window.scrollTo(0, 0);
    app.classList.remove('fx-page'); void app.offsetWidth; app.classList.add('fx-page');
    if (!me && getToken()) {
      try { const r = await api('/api/me'); me = r.user; window.BA_MK = r.mk; useSettings(me.settings); renderChip(); socket.connect(); SOC.refreshBadge(); CHAT.refreshBadge(); }
      catch (x) { return x.code === 'auth' ? undefined : viewOffline(); } // при 401 signOut() уже перерисовал страницу входа
    }
    // Без входа доступны только вход, регистрация, восстановление пароля, документы и ссылка для родителей.
    if (path === '/privacy') return viewPrivacy();
    if (path === '/terms') return viewTerms();
    if (path.startsWith('/parent/')) return PLAN.view(path);
    if (path === '/forgot') return me ? go('/') : viewForgot();
    if (path === '/login' || path === '/register') {
      // ?add=1 — добавить ещё один аккаунт, оставаясь во входе текущего.
      const adding = new URLSearchParams(location.search).has('add');
      if (me && !adding) { history.replaceState({}, '', nextPath()); return route(); }
      return viewAuth(adding);
    }
    if (path === '/try') return viewNotFound(); // старая ссылка на демо
    if (!me) {
      const want = path + location.search;
      history.replaceState({}, '', path === '/' ? '/login' : '/login?next=' + encodeURIComponent(want));
      return viewAuth(false);
    }
    if (!meta.count) meta = await api('/api/subjects').catch(() => meta);
    if (path === '/unis' || path.startsWith('/unis/')) return UNI.view(path);
    if (path === '/theory' || path.startsWith('/theory/')) return THEORY.view(path);
    if (path === '/admin') return ADMIN.view();
    if (path === '/about') return viewAbout();
    if (path === '/friends') return SOC.view();
    if (path === '/games') return GAMES.view(path);
    if (path === '/plan') return PLAN.view(path);
    if (path === '/chat' || path.startsWith('/chat/')) return CHAT.view(path);
    const m = path.match(/^\/b\/([A-Z0-9]{5})$/i);
    if (m) return joinFlow(m[1].toUpperCase());
    if (path === '/play') return viewSetup();
    if (path === '/rating' || path === '/tournaments' || path.startsWith('/t/') || path === '/practice' || path === '/teacher' || path.startsWith('/teacher/') || path.startsWith('/join/')) return EDU.view(eduCtx, path);
    if (path === '/me' || path.startsWith('/me/') || path === '/settings' || path.startsWith('/settings/') || path.startsWith('/u/')) return ACC.view(accCtx, path);
    if (path === '/about') return viewAbout();
    if (path === '/ent/register' || path.startsWith('/ent/s/')) return SES.view(path);
    if (path === '/ent' || path.startsWith('/ent/')) return ENT.view(entCtx, path);
    if (path === '/' || path === '/index.html') return viewHome();
    viewNotFound();
  }

  // Настройки аккаунта: тема и оформление сразу, язык — без лишней перерисовки.
  function useSettings(st) {
    if (!st) return;
    ACC.applySettings(st);
    if (st.lang && st.lang !== lang) { lang = st.lang; L = I18N[lang]; store.set('ba_lang', lang); applyStatic(); }
  }
  const accCtx = {
    app, api, esc, pick: o => pick(o), L: () => L, lang: () => lang, setLang: v => setLang(v), meta: () => meta, go, setTitle, toast, footer,
    cityName: c => cityName(c), topicName: t => topicName(t), route: () => route(),
    me: () => me, setMe: u => { me = { ...me, ...u }; renderChip(); },
    accounts: () => getAccounts(), currentToken: () => getToken(), switchTo: t => switchTo(t),
    profileUpdated: () => socket.emit('profile_updated'),
    attachSchoolSuggest: (i, c) => attachSchoolSuggest(i, c), googleButton: (el, cb) => googleButton(el, cb),
    logout: async () => { try { await api('/api/logout', { method: 'POST' }); } catch {} signOut(); },
    forget: () => signOut()
  };
  const closeMenu = ACC.init(accCtx);
  const entCtx = {
    chooseLang, LANGN, cityName: c => cityName(c),
    app, api, esc, pick: o => pick(o), L: () => L, lang: () => lang, meta: () => meta, go, setTitle, toast, footer,
    onCleanup: f => cleanup.push(f)
  };
  const eduCtx = {
    ...entCtx, token: () => getToken(), cityName: c => cityName(c), topicName: t => topicName(t),
    me: () => me, setMe: u => { me = { ...me, ...u }; renderChip(); }
  };
  accCtx.edu = eduCtx;
  const socCtx = { ...eduCtx, socket, joinRoom: code => { if (room) leaveRoom(); reset(); joinFlow(code, true); } };
  SOC.init(socCtx);
  CHAT.init(socCtx);
  SES.init(eduCtx);
  UNI.init(eduCtx);
  GAMES.init(eduCtx);
  PLAN.init(eduCtx);
  PWA.init(eduCtx);
  THEORY.init(eduCtx);
  ADMIN.init(eduCtx);

  // ---------- главная ----------
  // Полоса «Сегодня»: серия дней, норма на сегодня и цель — см. plan.js.

  // Главная для вошедшего ученика: продолжить, четыре понятных действия, что повторить, вопрос дня.
  const HT = () => lang === 'kk' ? {
    hello: n => `Сәлем, ${n}!`, lead: 'Бүгін немен айналысамыз?',
    cont: 'Жалғастыру', contEnt: 'Сынақ ҰБТ', contEntLeft: m => `аяқталуына ${m} мин қалды`, contPs: (i, n) => `${i} / ${n} сұрақ`, contBm: 'Бетбелгілер',
    a1s: 'Тақырыптар', startK: 'Бастау', startGo: 'Таңдау', a1: 'Пән мен тақырып таңдау', a1p: '10 сұрақтан жаттығу, әр жауаптан кейін талдау',
    a2: 'Сынақ ҰБТ', a2p: '120 тапсырма, 4 сағат, 140 балл — ҰБТ форматында',
    a3: 'Қателермен жұмыс', a3p: n => n ? `${n} тапсырма түзетуді күтіп тұр` : 'Жаттығу, сынақ ҰБТ және турнир қателері осында жиналады',
    go1: 'Дайындықты жалғастыру', go1new: 'Тақырыпты таңдап, 10 сұрақ шешіңіз', go2: 'Әлсіз тақырыптар', go2p: n => n ? `${n} тақырыпта дұрыс жауап 75%-дан аз` : 'Бірнеше жаттығудан кейін пайда болады',
    a4: 'Прогресс', a4p: 'Балдар, пәндер мен тақырыптар бойынша дәлдік',
    rec: 'Қайталауға кеңес', recLead: 'Сіздің жауаптарыңыз бойынша — дұрыс жауабы 75%-дан аз тақырыптар.', recEmpty: 'Кеңес беру үшін жауаптар жеткіліксіз. Бірнеше жаттығу немесе сынақ ҰБТ тапсырыңыз.',
    train: 'Жаттығу', acc: (p, n) => `дұрыс ${p}% · ${n} жауап`, more: 'Сайтта тағы', all: 'Барлық тақырыптар →'
  } : {
    hello: n => `Привет, ${n}!`, lead: 'Чем займёмся сегодня?',
    cont: 'Продолжить', contEnt: 'Пробный ЕНТ', contEntLeft: m => `до конца ${m} мин`, contPs: (i, n) => `${i} из ${n} ${plural(n, 'вопроса', 'вопросов', 'вопросов')}`, contBm: 'Закладки',
    a1s: 'Темы', startK: 'Начать', startGo: 'Выбрать', a1: 'Выбрать предмет и тему', a1p: 'Тренировка по 10 вопросов с разбором после каждого ответа',
    a2: 'Пробный ЕНТ', a2p: '120 заданий, 4 часа, 140 баллов — в формате ЕНТ',
    a3: 'Работа над ошибками', a3p: n => n ? `${n} ${plural(n, 'задание ждёт', 'задания ждут', 'заданий ждут')} исправления` : 'Сюда попадают ошибки из тренировок, пробного ЕНТ и турниров',
    go1: 'Продолжить подготовку', go1new: 'Выберите тему и решите 10 вопросов', go2: 'Слабые темы', go2p: n => n ? `${n} ${plural(n, 'тема', 'темы', 'тем')}, где меньше 75% верных` : 'Появятся после нескольких тренировок',
    a4: 'Прогресс', a4p: 'Баллы, точность по предметам и темам',
    rec: 'Стоит повторить', recLead: 'По вашим ответам — темы, где меньше 75% верных.', recEmpty: 'Пока мало ответов, чтобы что-то советовать. Пройдите пару тренировок или пробный ЕНТ.',
    train: 'Тренировать', acc: (p, n) => `верно ${p}% · ответов: ${n}`, more: 'Ещё на сайте', all: 'Все темы →'
  };
  function viewHome() {
    setTitle();
    if (me?.role === 'teacher') return viewHomeTeacher();
    const T = HT();
    // Четыре точки входа: первая — главный акцент, остальные — одной сеткой ниже, у каждой короткий статус.
    const go = (id, href, ico, h, p, main) => `<li${main ? ' class="hgo__main"' : ''}><a href="${href}" data-link id="${id}"><i>${toolIcon(ico)}</i><span><b>${h}</b><small>${p}</small></span></a></li>`;
    app.innerHTML = `
    <section class="home">
      <div class="wrap">
        <h1 class="home__h">${esc(T.hello(me.name))}</h1>
        <p class="home__lead">${T.lead}</p>
        <ul class="hgo">
          ${go('homeGo', '/practice#subjects', 'practice', T.go1, T.go1new, true)}
          ${go('homeWeak', '/practice#weak', 'rating', T.go2, '…')}
          ${go('homeEnt', '/ent', 'ent', T.a2, T.a2p)}
          ${go('homeMist', '/practice#mistakes', 'mist', T.a3, '…')}
        </ul>
      </div>
    </section>
    <section class="block" id="homeRec"><div class="wrap"><div class="block__head"><h2>${T.rec}</h2><a href="/practice#subjects" data-link class="btn btn--ghost btn--sm">${T.all}</a></div><div id="homeRecBody">${SKEL(2)}</div></div></section>
    <section class="pwa-wrap" id="homePush" hidden></section>
    <section class="block block--daily" id="homeDaily" hidden></section>
    <section class="block block--tour" id="homeTour" hidden></section>
    <section class="block">
      <div class="wrap">
        <div class="block__head"><h2>${T.more}</h2></div>
        <ul class="links">${homeTools().map(([href, ico, h, p]) => `<li><a href="${href}" data-link><i>${toolIcon(ico)}</i><span><b>${h}</b><small>${p}</small></span></a></li>`).join('')}</ul>
      </div>
    </section>
    ${footer()}`;
    homeContinue(); homeRec(); dailyQ(); PWA.banner(document.getElementById('homePush'));
    EDU.homeBlock(eduCtx, $('#homeTour'));
    EDU.checkAwards(eduCtx);
  }
  // «Продолжить подготовку»: идущий пробный ЕНТ, незаконченная тренировка или выбор темы.
  async function homeContinue() {
    const a = $('#homeGo'), T = HT();
    const [e, r] = await Promise.all([api('/api/ent/active').catch(() => ({})), api('/api/practice/resume').catch(() => ({}))]);
    if (!a || !document.body.contains(a)) return;
    const sub = a.querySelector('small');
    if (e.id) {
      const left = Math.max(0, Math.round((e.endsAt - e.now) / 60000));
      a.href = `/ent/${e.id}`; sub.textContent = `${T.contEnt}${e.combo ? ' · ' + topicName('combo:' + e.combo) : ''} — ${T.contEntLeft(left)}`;
    } else if (r.session) {
      const x = r.session;
      a.href = '/practice?resume=1';
      sub.textContent = `${x.src === 'bm' ? T.contBm : x.k ? pick(meta.subjects[x.k]) || x.k : T.a3}${x.tpName ? ' · ' + pick(x.tpName) : ''} — ${T.contPs(x.i, x.items.length)}`;
    }
  }
  async function homeRec() {
    const T = HT();
    let d; try { d = await api('/api/practice'); } catch { $('#homeRec')?.remove(); ['#homeWeak', '#homeMist'].forEach(s => { const el = $(s + ' small'); if (el) el.textContent = L.loadFailT; }); return; }
    const body = $('#homeRecBody'); if (!body) return;
    const m = $('#homeMist'); if (m) { m.querySelector('small').textContent = T.a3p(d.total); if (d.total) m.href = '/practice?mist=1'; }
    const wk = $('#homeWeak'); if (wk) { const n = (d.weakTopics || []).length; wk.querySelector('small').textContent = T.go2p(n); if (!n) wk.href = '/practice#subjects'; }
    const w = (d.weakTopics || []).slice(0, 3);
    body.innerHTML = w.length ? `<ul class="prlist">${w.map(x => `<li class="prow"><div class="prow__name"><b>${esc(pick(x.name))}</b><span class="muted">${esc(pick(meta.subjects[x.s]) || x.s)} · ${T.acc(x.pct, x.answered)}</span></div><div class="acc__bar"><i style="width:${x.pct}%" class="${x.pct < 40 ? 'low' : x.pct < 70 ? 'mid' : 'high'}"></i></div><a class="btn btn--sm" href="/practice?s=${x.s}&tp=${x.k}" data-link>${T.train}</a></li>`).join('')}</ul>`
      : `<p class="muted">${T.recEmpty}</p>`;
  }
  // Учителю на главной — его классы и инструменты.
  function viewHomeTeacher() {
    const kk = lang === 'kk';
    app.innerHTML = `<section class="home"><div class="wrap"><h1 class="home__h">${esc(HT().hello(me.name))}</h1>
      <div class="start">
        <a class="start__a" href="/teacher" data-link><i>${toolIcon('class')}</i><b>${kk ? 'Мұғалім кабинеті' : 'Кабинет учителя'}</b><span>${kk ? 'Сыныптар, үй тапсырмасы, нәтижелер' : 'Классы, домашние задания, результаты'}</span></a>
        <a class="start__a" href="/tournaments" data-link><i>${toolIcon('tour')}</i><b>${kk ? 'Турнирлер' : 'Турниры'}</b><span>${kk ? 'Сынып немесе мектеп ішінде жарыс' : 'Соревнования класса или школы'}</span></a>
        <a class="start__a" href="/theory" data-link><i>${toolIcon('practice')}</i><b>${kk ? 'Теория' : 'Теория'}</b><span>${kk ? 'Тақырыптар мен шешілген мысалдар' : 'Темы и разобранные задания'}</span></a>
        <a class="start__a" href="/ent" data-link><i>${toolIcon('ent')}</i><b>${L.navEnt}</b><span>${kk ? 'Өзіңіз тапсырып көріңіз' : 'Пройдите сами, чтобы знать формат'}</span></a>
      </div></div></section>
      <section class="block block--tour" id="homeTour" hidden></section>${footer()}`;
    EDU.homeBlock(eduCtx, $('#homeTour'));
  }

  const TOOL_ICONS = {
    ent: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    practice: '<path d="M4 19V5M4 19h16"/><path d="M8 15l3-4 3 2 5-6"/>',
    duel: '<path d="M5 19 19 5M14 5h5v5M5 5l5 5M14 14l5 5M5 19l3-3"/>',
    class: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 19c0-3 3-5 6-5s6 2 6 5M15 14c3 0 6 1.5 6 4.5"/>',
    games: '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>',
    tour: '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H4v2a3 3 0 0 0 4 3M16 6h4v2a3 3 0 0 1-4 3M12 13v4M8 21h8M10 17h4v4h-4z"/>',
    unis: '<path d="M3 9 12 4l9 5-9 5z"/><path d="M7 11v5c3 2 7 2 10 0v-5M21 9v6"/>',
    rating: '<path d="M6 20V10M12 20V4M18 20v-7"/>',
    mist: '<path d="M4 4h16v12H8l-4 4z"/><path d="M10 8l4 4M14 8l-4 4"/>'
  };
  const toolIcon = k => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TOOL_ICONS[k]}</svg>`;
  const homeTools = () => lang === 'kk' ? [
    ['/play?mode=duel', 'duel', 'Досыңмен баттл', 'Сілтеме арқылы бірге-бір'], (me?.role === 'teacher' ? ['/teacher', 'class', 'Мұғалім кабинеті', 'Сыныптар мен жарыстар'] : ['/me/class', 'class', 'Менің сыныбым', 'Сыныптастар мен мұғалім жарыстары']),
    ['/games', 'games', 'Мини-ойындар', 'Блиц, Аман қалу, Дұрыс па'], ['/tournaments', 'tour', 'Турнирлер', 'Мектептер мен сыныптар үшін'],
    ['/unis', 'unis', 'ЖОО және грант', 'Шекті және өту балдары'], ['/rating', 'rating', 'Рейтинг', 'Мектептер мен оқушылар']
  ] : [
    ['/play?mode=duel', 'duel', 'Баттл с другом', 'Один на один по ссылке'], (me?.role === 'teacher' ? ['/teacher', 'class', 'Кабинет учителя', 'Классы и соревнования'] : ['/me/class', 'class', 'Мой класс', 'Одноклассники и соревнования учителя']),
    ['/games', 'games', 'Мини-игры', 'Блиц, Выживание, Верно или нет'], ['/tournaments', 'tour', 'Турниры', 'Для школ и классов'],
    ['/unis', 'unis', 'Вузы и гранты', 'Пороговые и проходные баллы'], ['/rating', 'rating', 'Рейтинг', 'Школы и ученики']
  ];

  // Вопрос дня: один вопрос для всех, после ответа видно, сколько людей ответили верно.
  async function dailyQ() {
    const box = document.getElementById('homeDaily'); if (!box) return;
    const T = lang === 'kk'
      ? { h: 'Күн сұрағы', stat: (p, n) => `Дұрыс жауап бергендер: ${p}% (${n} адам)`, first: 'Сіз бірінші жауап бердіңіз', ok: 'Дұрыс!', no: 'Қате', ans: 'Дұрыс жауап', next: 'Жаңа сұрақ ертең' }
      : { h: 'Вопрос дня', stat: (p, n) => `Верно ответили ${p}% из ${n}`, first: 'Вы ответили первым', ok: 'Верно!', no: 'Неверно', ans: 'Правильный ответ', next: 'Новый вопрос завтра' };
    let d; try { d = await api('/api/daily?lang=' + lang); } catch { return; }
    if (!document.body.contains(box) || !d.q) return;
    const statLine = st => st.n > 1 ? T.stat(Math.round(st.ok * 100 / st.n), st.n) : T.first;
    const render = () => {
      const r = d.mine;
      box.innerHTML = `<div class="wrap"><div class="daily">
        <div class="daily__head"><span>${T.h} · ${esc(d.subject)}</span>${r ? `<span>${statLine(d.stat)}</span>` : ''}</div>
        <p class="daily__q">${esc(d.q.t).replace(/\n/g, '<br>')}</p>${d.q.img ? `<div class="qfig">${d.q.img}</div>` : ''}
        <div class="daily__opts">${d.q.o.map((o, i) => `<button class="g-opt${r ? (i === r.a ? ' ok' : i === r.choice ? ' no' : '') : ''}" data-i="${i}" ${r ? 'disabled' : ''}><span>${'ABCD'[i]}</span>${esc(o)}</button>`).join('')}</div>
        ${r ? `<p class="daily__res ${r.ok ? 'ok' : 'no'}"><b>${r.ok ? T.ok : T.no}</b>${r.e ? ` — ${esc(r.e)}` : ''} <span class="muted">${T.next}</span></p>` : ''}
      </div></div>`;
      box.querySelectorAll('[data-i]:not([disabled])').forEach(b => b.onclick = async () => {
        box.querySelectorAll('[data-i]').forEach(x => x.disabled = true);
        try { const res = await api('/api/daily', { method: 'POST', body: { choice: +b.dataset.i, lang } }); d.mine = res.mine; d.stat = res.stat; } catch {}
        render();
      });
    };
    render(); box.hidden = false;
  }

  // Подвал: ссылки. Тему меняют в меню и настройках после входа; без входа сайт следует теме устройства.
  function footer() {
    return `<footer class="foot"><div class="wrap foot__in"><span>© ${new Date().getFullYear()} <span translate="no">Bilim Arena</span> · ${me ? `<a href="/theory" data-link>${lang === 'kk' ? 'ҰБТ теориясы' : 'Теория ЕНТ'}</a> · <a href="/about" data-link>${L.navAbout}</a> · ` : ''}<a href="/terms" data-link>${lang === 'kk' ? 'Ережелер' : 'Правила'}</a> · <a href="/privacy" data-link>${L.privTitle}</a></span></div></footer>`;
  }

  // ---------- выбор языка сдачи ----------
  function chooseLang() {
    return new Promise(resolve => {
      const dlg = document.createElement('dialog');
      dlg.className = 'dlg';
      const last = store.get('ba_qlang') || lang;
      dlg.innerHTML = `<form method="dialog" class="dlg__body">
        <h2>${L.qlangTitle}</h2><p class="muted">${L.qlangHint}</p>
        <div class="qlang">${['kk', 'ru'].map(l => `<button type="button" class="qlang__opt" data-l="${l}" ${l === last ? 'autofocus' : ''}>
          <b>${LANGN[l]}</b><span>${L.qlangSub[l]}</span></button>`).join('')}</div>
        <div class="dlg__actions"><button class="btn btn--ghost" value="cancel">${L.cancel}</button></div>
      </form>`;
      document.body.appendChild(dlg);
      let chosen = null;
      dlg.querySelectorAll('[data-l]').forEach(b => b.onclick = () => { chosen = b.dataset.l; store.set('ba_qlang', chosen); dlg.close(); });
      dlg.addEventListener('close', () => { dlg.remove(); resolve(chosen); });
      dlg.showModal();
    });
  }

  // ---------- выбор режима ----------
  function viewSetup() {
    setTitle(L.setupTitle);
    const params = new URLSearchParams(location.search);
    const mode = ['duel', 'class', 'solo'].includes(params.get('mode')) ? params.get('mode') : 'duel';
    const qTopic = params.get('topic');
    const saved = (qTopic && (meta.subjects[qTopic] || qTopic.startsWith('combo:')) ? qTopic : null) || store.get('ba_topic') || 'combo:math-physics';
    const isCombo = saved.startsWith('combo:');
    const comboKeys = Object.keys(meta.combos);
    const profileSubs = Object.keys(meta.subjects).filter(k => !meta.mandatory.includes(k));
    const qsize = [2, 4, 5, 10].includes(+store.get('ba_qsize')) ? +store.get('ba_qsize') : 2;
    const radio = (k, label) => `<label><input type="radio" name="topic" value="${k}" ${k === saved ? 'checked' : ''}><span>${esc(label)}</span></label>`;

    app.innerHTML = `
    <div class="page"><div class="wrap narrow">
      <h1>${L.setupTitle}</h1>
      <p class="page__lead">${L.setupLead}</p>
      <form class="choose" id="setup">
        <div>
          <div class="choose__label">${L.modeLabel}</div>
          <div class="seg">
            ${[['duel', L.modeDuel], ['class', L.modeClass], ['solo', L.modeSolo]].map(([v, [b, s]]) =>
              `<label><input type="radio" name="mode" value="${v}" ${v === mode ? 'checked' : ''}><div class="opt"><b>${b}</b><span>${s}</span></div></label>`).join('')}
          </div>
        </div>
        <div>
          <div class="choose__label">${L.whatLabel}</div>
          <div class="tabs-sm" role="tablist">
            <button type="button" role="tab" data-kind="combo" aria-selected="${isCombo}">${L.tabCombo}</button>
            <button type="button" role="tab" data-kind="section" aria-selected="${!isCombo}">${L.tabSection}</button>
          </div>
          <div id="comboPane" ${isCombo ? '' : 'hidden'}>
            <div class="combos">
              ${comboKeys.map(k => `<label><input type="radio" name="topic" value="combo:${k}" ${'combo:' + k === saved ? 'checked' : ''}><div class="opt">${esc(topicName('combo:' + k))}</div></label>`).join('')}
            </div>
            <p class="hint">${L.comboHint}</p>
          </div>
          <div id="sectionPane" ${isCombo ? 'hidden' : ''}>
            <div class="group"><p class="group-label">${L.groupMandatory}</p><div class="subjects">${meta.mandatory.map(k => radio(k, pick(meta.subjects[k]))).join('')}</div></div>
            <div class="group"><p class="group-label">${L.groupProfile}</p><div class="subjects">${profileSubs.map(k => radio(k, pick(meta.subjects[k]))).join('')}</div></div>
          </div>
        </div>
        <p class="form-error" id="setupError" role="alert"></p>
        <div id="sizeBox">
          <div class="choose__label">${L.sizeLabel}</div>
          <div class="sizes" role="radiogroup">${[2, 4, 5, 10].map(n => `<label><input type="radio" name="size" value="${n}" ${n === qsize ? 'checked' : ''}><span><b>${n === 2 ? '1 × 1' : n}</b><small>${n === 2 ? L.sizeDuel : L.sizePlayers}</small></span></label>`).join('')}</div>
          <p class="hint">${L.sizeHint}</p>
        </div>
        <div class="choose__actions">
          <button class="btn btn--ghost" id="createBtn"></button>
          <button class="btn" type="button" id="quickBtn"></button>
        </div>
      </form>
      <div id="quickWait" hidden class="qwait">
        <div class="qwait__spin" aria-hidden="true"><span></span></div>
        <h2 id="qwTitle"></h2>
        <p class="muted" id="qwText"></p>
        <div class="qwait__slots" id="qwSlots"></div>
        <p class="hint" id="qwNote"></p>
        <button class="btn btn--ghost btn--block" id="quickCancel">${L.quickCancel}</button>
      </div>
    </div></div>`;

    const form = $('#setup');
    const paneSel = combo => (combo ? '#comboPane' : '#sectionPane');
    if (!form.querySelector('input[name=topic]:checked')) $(`${paneSel(isCombo)} input[name=topic]`).checked = true;
    const topic = () => form.querySelector('input[name=topic]:checked')?.value;

    app.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => {
      const combo = b.dataset.kind === 'combo';
      app.querySelectorAll('[data-kind]').forEach(x => x.setAttribute('aria-selected', x === b));
      $('#comboPane').hidden = !combo; $('#sectionPane').hidden = combo;
      ($(`${paneSel(combo)} input[data-last]`) || $(`${paneSel(combo)} input`)).checked = true;
    });
    form.addEventListener('change', e => {
      if (e.target.name === 'topic') { e.target.closest('#comboPane, #sectionPane').querySelectorAll('input').forEach(i => i.removeAttribute('data-last')); e.target.setAttribute('data-last', ''); }
    });
    const checked = form.querySelector('input[name=topic]:checked'); if (checked) checked.setAttribute('data-last', '');

    const sync = () => {
      const duel = form.mode.value === 'duel';
      $('#quickBtn').hidden = !duel; $('#sizeBox').hidden = !duel;
      $('#quickBtn').textContent = +form.size.value === 2 ? L.quickBtn : L.quickBtnN(+form.size.value);
      $('#createBtn').textContent = form.mode.value === 'solo' ? L.startSoloBtn : duel ? L.createLink : L.createBtn;
      $('#createBtn').className = duel ? 'btn btn--ghost' : 'btn';
    };
    form.addEventListener('change', sync); sync();

    form.onsubmit = async e => {
      e.preventDefault();
      const t = topic(); store.set('ba_topic', t);
      const ql = await chooseLang(); if (!ql) return;
      socket.emit('create', { mode: form.mode.value, subject: t, lang: ql }, r => {
        if (r?.error) { $('#setupError').textContent = L.err[r.error] || r.error; return; }
        history.replaceState({}, '', `/b/${r.code}`);
      });
    };

    let qInfo = null;
    const drawWait = d => {
      qInfo = { ...qInfo, ...d };
      const { n = 1, size = 2, startsIn = null, players = [] } = qInfo;
      const list = players.length ? players : [me];
      $('#qwTitle').textContent = size === 2 ? L.qwTitle1 : L.qwTitleN(n, size);
      $('#qwSlots').innerHTML = Array.from({ length: size }, (_, i) => {
        const p = list[i];
        return p ? `<div class="qslot is-on">${ACC.avatar(p, 'md')}<b>${esc(p.name)}</b><small>@${esc(p.username)}</small>${p.username === me.username ? `<em>${L.you}</em>` : ''}</div>`
          : `<div class="qslot"><span class="qslot__empty" aria-hidden="true">?</span><b>${L.qwFree}</b><small>&nbsp;</small></div>`;
      }).join('');
      $('#qwNote').textContent = size === 2 ? L.qwNote1 : startsIn != null ? L.qwStartsIn(Math.ceil(startsIn / 1000)) : L.qwNoteN;
    };
    $('#quickBtn').onclick = async () => {
      const t = topic(); store.set('ba_topic', t);
      const size = +form.size.value; store.set('ba_qsize', size);
      const ql = await chooseLang(); if (!ql) return;
      $('#qwText').textContent = `${topicName(t)} · ${LANGN[ql]}`;
      qInfo = null;
      socket.emit('quick', { subject: t, lang: ql, size }, r => {
        if (r?.error) { $('#setupError').textContent = L.err[r.error] || r.error; return; }
        if (r.code) return joinFlow(r.code, true);
        form.hidden = true; $('#quickWait').hidden = false; drawWait(r); window.scrollTo(0, 0);
      });
    };
    const onQueue = d => { if (!$('#quickWait')?.hidden) drawWait(d); };
    socket.on('queue', onQueue);
    cleanup.push(() => socket.off('queue', onQueue));
    $('#quickCancel').onclick = () => { socket.emit('cancel_quick'); $('#quickWait').hidden = true; form.hidden = false; };
    const onMatch = ({ code }) => joinFlow(code, true);
    socket.on('matched', onMatch);
    cleanup.push(() => { socket.off('matched', onMatch); socket.emit('cancel_quick'); });
  }

  // ---------- вход в баттл ----------
  async function joinFlow(code, push) {
    if (push) history.pushState({}, '', `/b/${code}`);
    if (room?.code === code) return;
    app.innerHTML = `<div class="page"><div class="wrap narrow"><h1>${L.joinTitle}</h1><p class="page__lead">${L.joinLead}</p><div style="margin-top:24px"><button class="btn" id="joinBtn">${L.joinBtn}</button></div></div></div>`;
    const doJoin = () => {
      socket.emit('join', { code }, r => {
        if (r?.error) app.innerHTML = `<div class="page"><div class="wrap narrow"><h1>${L.joinFail}</h1><p class="page__lead">${esc(L.err[r.error] || r.error)}</p><div style="margin-top:24px"><a href="/play" data-link class="btn">${L.createOwn}</a></div></div></div>`;
      });
    };
    $('#joinBtn').onclick = doJoin;
    if (socket.connected) doJoin(); else socket.once('connect', doJoin);
  }

  // ---------- события баттла ----------
  socket.on('room', r => {
    const prev = room;
    room = r;
    if (location.pathname !== `/b/${r.code}`) history.replaceState({}, '', `/b/${r.code}`);
    if (r.state === 'lobby') viewLobby();
    else if (r.state === 'playing' && current) updateGameBar();
    else if (r.state === 'countdown' && prev?.state !== 'countdown') viewCountdown(3);
  });
  socket.on('countdown', ({ seconds }) => viewCountdown(seconds));
  socket.on('question', q => { current = q; picked = null; lastReveal = null; viewQuestion(); });
  socket.on('reveal', d => { if (d.room) room = d.room; lastReveal = d; showReveal(d); });
  socket.on('invite', ({ code, name }) => {
    const box = document.querySelector('.result__actions');
    if (!box || room?.state !== 'done') return;
    box.insertAdjacentHTML('beforebegin', `<div class="panel" style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:16px"><span>${esc(L.rematchCall(name))}</span><button class="btn btn--sm" id="acceptRematch">${L.accept}</button></div>`);
    $('#acceptRematch').onclick = () => { room = null; joinFlow(code, true); };
  });
  socket.on('end', d => { room = d.room; current = null; lastEnd = d; viewResult(d); });

  function viewLobby() {
    reset();
    const topic = pick(room.subjectName) + (room.lang ? ` · ${LANGN[room.lang]}` : '');
    const titleMode = room.mode === 'class' ? L.lobbyClass : room.mode === 'solo' ? L.lobbySolo : room.mode === 'arena' ? L.lobbyArena : L.lobbyDuel;
    setTitle(titleMode);
    const link = `${location.origin}/b/${room.code}`;
    const isHost = room.hostSid === socket.id;
    const msg = room.mode === 'class' ? L.shareClass(topic, link) : L.shareDuel(topic, link);
    const players = room.players;
    const playerLi = p => `<li><span class="who">${p.username ? ACC.avatar(p, 'sm') : ''}<span>${esc(p.name)}${p.sid === socket.id ? ` <span class="tag">${L.you}</span>` : ''}<br><span class="sub">${p.username ? '@' + esc(p.username) + ' · ' : ''}${esc(schoolName(p.school))}${p.city ? ', ' + esc(cityName(p.city)) : ''}</span></span></span>${p.sid === room.hostSid ? `<span class="tag">${L.host}</span>` : ''}</li>`;
    const mine = players.find(p => p.sid === socket.id);

    app.innerHTML = `
    <div class="page"><div class="wrap">
      <h1>${titleMode}: ${esc(topic)}</h1>
      <p class="page__lead">${room.mode === 'class' ? L.lobbyLeadClass : L.lobbyLeadDuel}</p>
      <div class="lobby">
        <div class="panel">
          <div class="muted" style="font-size:14px">${L.battleCode}</div>
          <div class="code">${room.code}</div>
          <div class="linkbox"><input readonly value="${esc(link)}" aria-label="${L.battleCode}" id="linkInput"><button class="btn btn--ghost" id="copyBtn">${L.copy}</button></div>
          <div class="share">
            <a class="btn btn--wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(msg)}">${L.toWa}</a>
            <a class="btn btn--tg" target="_blank" rel="noopener" href="https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(msg.replace(': ' + link, ''))}">${L.toTg}</a>
            ${navigator.share ? `<button class="btn btn--ghost" id="shareBtn">${L.other}</button>` : ''}
          </div>
        </div>
        <div class="panel">
          ${room.mode === 'class' ? `
            <b>${L.participants(players.length)}</b>
            <div class="teams">
              ${['A', 'B'].map(t => `<div class="team team--${t}"><h3><span>${L.team(t === 'A' ? 1 : 2)}</span><span class="num">${players.filter(p => p.team === t).length}</span></h3>
                <ul class="plist">${players.filter(p => p.team === t).map(playerLi).join('') || `<li class="sub">${L.nobody}</li>`}</ul>
                ${mine && mine.team !== t ? `<button class="btn btn--ghost btn--sm btn--block" style="margin-top:10px" data-team="${t}">${L.moveHere}</button>` : ''}</div>`).join('')}
            </div>
            ${isHost ? `<button class="btn btn--block" style="margin-top:16px" id="startBtn">${L.startGame}</button><p class="form-error" id="startError"></p>` : `<div class="wait"><span class="dots"><i></i><i></i><i></i></span>${L.waitHost}</div>`}
          ` : `
            <b>${L.players}${room.expect ? ` <span class="num muted">${players.length} / ${room.expect}</span>` : ''}</b>
            <ul class="plist">${players.map(playerLi).join('')}</ul>
            ${room.mode === 'arena' ? `<div class="wait"><span class="dots"><i></i><i></i><i></i></span>${L.waitArena}</div>` : players.length < 2 ? `<div class="wait"><span class="dots"><i></i><i></i><i></i></span>${L.waitOpp}</div>` : ''}
          `}
        </div>
      </div>
      ${(room.mode === 'class' || (room.mode === 'duel' && players.length < 2)) ? '<div id="lobbyInvite" class="lobby__invite"></div>' : ''}
      <div class="lobby__leave"><button class="btn btn--ghost" id="leaveBtn">${L.leaveLobby}</button></div>
    </div></div>`;

    $('#leaveBtn').onclick = () => { leaveRoom(); go('/play'); };
    if ($('#lobbyInvite')) SOC.lobbyBox($('#lobbyInvite'), room);
    $('#copyBtn').onclick = async () => {
      try { await navigator.clipboard.writeText(link); } catch { $('#linkInput').select(); document.execCommand('copy'); }
      toast(L.copied);
    };
    $('#shareBtn')?.addEventListener('click', () => navigator.share({ title: 'Bilim Arena', text: msg.replace(': ' + link, ''), url: link }).catch(() => {}));
    app.querySelectorAll('[data-team]').forEach(b => b.onclick = () => socket.emit('team', { code: room.code, team: b.dataset.team }));
    $('#startBtn')?.addEventListener('click', () => socket.emit('start', { code: room.code }, r => { if (r?.error) $('#startError').textContent = L.err[r.error] || r.error; }));
  }

  function viewCountdown(n) {
    reset();
    setTitle(L.ready);
    app.innerHTML = `<div class="count"><div><p class="muted">${esc(pick(room?.subjectName))}</p><b class="num" id="cnt">${n}</b><p class="muted">${L.ready}</p></div></div>`;
    let k = n;
    tick = setInterval(() => { k--; const el = $('#cnt'); if (el && k > 0) el.textContent = k; if (k <= 0) clearInterval(tick); }, 1000);
  }

  function gameBarHTML() {
    if (!room) return '';
    const ps = room.players;
    if (room.mode === 'duel' && ps.length === 2) {
      const a = ps.find(p => p.sid === socket.id) || ps[0], b = ps.find(p => p !== a);
      return `<div class="board__score">
        <div class="side"><div class="side__name">${a.username ? ACC.avatar(a, 'xs') : ''}${esc(a.name)}</div><div class="side__school">${a.answered ? L.answered : L.thinking}</div></div>
        <div class="score"><span>${a.score}</span><span>:</span><span>${b.score}</span></div>
        <div class="side side--r"><div class="side__name">${esc(b.name)}${b.connected ? '' : L.left}${b.username ? ACC.avatar(b, 'xs') : ''}</div><div class="side__school">${b.answered ? L.answered : L.thinking}</div></div></div>`;
    }
    if (room.mode === 'class') {
      const mine = ps.find(p => p.sid === socket.id);
      return `<div class="board__score">
        <div class="side"><div class="side__name">${L.team(1)}${mine?.team === 'A' ? L.yours : ''}</div><div class="side__school">${L.nPlayers(room.teams.A.players)}</div></div>
        <div class="score"><span>${room.teams.A.avg}</span><span>:</span><span>${room.teams.B.avg}</span></div>
        <div class="side side--r"><div class="side__name">${L.team(2)}${mine?.team === 'B' ? L.yours : ''}</div><div class="side__school">${L.nPlayers(room.teams.B.players)}</div></div></div>
        <div class="gbar__progress"><span>${L.teamAvg}</span><span>${L.yourScore(mine?.score ?? 0)}</span></div>`;
    }
    if (room.mode === 'arena') {
      const sorted = [...ps].sort((a, b) => b.score - a.score);
      const me = sorted.find(p => p.sid === socket.id) || sorted[0];
      const place = sorted.indexOf(me) + 1;
      return `<div class="arena">${sorted.slice(0, 5).map((p, i) => `<div class="arena__p ${p.sid === socket.id ? 'is-me' : ''} ${p.connected ? '' : 'is-off'}"><span class="arena__n">${i + 1}</span><span class="arena__name">${p.username ? ACC.avatar(p, 'xs') : ''}${esc(p.name)}</span>${p.answered ? '<i class="arena__ok" aria-hidden="true"></i>' : ''}<b class="num">${p.score}</b></div>`).join('')}
        ${place > 5 ? `<div class="arena__p is-me"><span class="arena__n">${place}</span><span class="arena__name">${me.username ? ACC.avatar(me, 'xs') : ''}${esc(me.name)}</span><b class="num">${me.score}</b></div>` : ''}</div>
        <div class="gbar__progress"><span>${L.arenaPlace(place, sorted.length)}</span><span>${L.yourScore(me?.score ?? 0)}</span></div>`;
    }
    const mine = ps.find(p => p.sid === socket.id) || ps[0];
    return `<div class="board__score"><div class="side"><div class="side__name">${esc(mine?.name)}</div><div class="side__school">${L.practice}</div></div><div class="score"><span>${mine?.score ?? 0}</span></div><div></div></div>`;
  }

  // Обновление табло: изменившиеся цифры счёта «подпрыгивают».
  function updateGameBar() {
    const g = $('#gbar'); if (!g) return;
    const nums = () => [...g.querySelectorAll('.score > span, .arena__p .num')].map(x => x.textContent);
    const before = nums();
    g.innerHTML = gameBarHTML();
    const now = [...g.querySelectorAll('.score > span, .arena__p .num')];
    now.forEach((el, i) => { if (before[i] !== undefined && before[i] !== el.textContent && /\d/.test(el.textContent)) FX.pop(el); });
  }

  function viewQuestion(keepState) {
    reset();
    const q = current;
    setTitle(L.qOf(q.i + 1, q.total));
    app.innerHTML = `
    <div class="game">
      <div class="gbar" id="gbar">${gameBarHTML()}</div>
      <div class="qcard">
        <div class="qcard__meta"><span>${L.qOf(q.i + 1, q.total)} · ${esc(qp(q.s))}</span><span class="num" id="qSec"></span></div>
        <div class="qcard__text">${esc(qp(q.t))}</div>
        ${q.img ? `<figure class="qfig qfig--battle">${q.img}</figure>` : ''}
        <div class="qtimer" id="qTimer"><i id="qBar"></i></div>
        <div class="answers" id="answers">
          ${qp(q.o).map((o, i) => `<button class="answer${keepState && picked === i ? ' picked' : ''}" data-i="${i}" ${keepState && picked !== null ? 'disabled' : ''}><span class="k">${LETTERS[i]}</span><span>${esc(o)}</span></button>`).join('')}
        </div>
        <div id="explain"></div>
      </div>
      <div class="game__leave"><button class="linkbtn" id="quitBtn">${L.quitGame}</button></div>
    </div>`;
    $('#quitBtn').onclick = () => { if (confirm(L.leaveConfirm)) { leaveRoom(); go('/play'); } };
    if (keepState && lastReveal?.i === q.i) return showReveal(lastReveal);
    const bar = $('#qBar'), sec = $('#qSec');
    const draw = () => {
      const left = Math.max(0, q.endsAt - Date.now());
      bar.style.transform = `scaleX(${left / q.duration})`;
      sec.textContent = `${Math.ceil(left / 1000)} ${L.sec}`;
      $('#qTimer').classList.toggle('low', left < 5000);
    };
    draw(); tick = setInterval(draw, 100);
    $('#answers').addEventListener('click', e => {
      const b = e.target.closest('.answer');
      if (!b || picked !== null || b.disabled) return;
      picked = +b.dataset.i;
      b.classList.add('picked');
      $('#answers').querySelectorAll('.answer').forEach(x => x.disabled = true);
      socket.emit('answer', { code: room.code, i: q.i, choice: picked });
    });
    const onKey = e => { const k = { '1': 0, '2': 1, '3': 2, '4': 3, a: 0, b: 1, c: 2, d: 3 }[e.key.toLowerCase()]; if (k !== undefined) $(`.answer[data-i="${k}"]`)?.click(); };
    document.addEventListener('keydown', onKey);
    cleanup.push(() => document.removeEventListener('keydown', onKey));
  }

  function showReveal(d) {
    if (!current || d.i !== current.i) return;
    clearInterval(tick);
    app.querySelectorAll('.answer').forEach(b => { b.disabled = true; const i = +b.dataset.i; if (i === d.a) b.classList.add('right'); else if (i === picked) b.classList.add('wrong'); });
    const mine = d.picks[socket.id];
    const myBtn = picked !== null ? app.querySelector(`.answer[data-i="${picked}"]`) : null;
    if (mine?.gained) FX.floatText(myBtn, '+' + mine.gained);
    else if (myBtn) FX.shake(myBtn);
    FX.glow(app.querySelector(`.answer[data-i="${d.a}"]`));
    $('#explain').innerHTML = `<div class="explain">${mine?.gained ? `<span class="gained">+${mine.gained}</span> ` : picked === null ? `<b>${L.timeUp}</b> ` : `<b>${L.wrong}</b> `}${esc(qp(d.e))}</div>`;
    updateGameBar();
  }

  function viewResult(d) {
    reset();
    const mine = d.ranking.find(p => p.sid === socket.id);
    const n = d.review.length;
    const correct = d.review.filter((q, i) => d.mine[i] === q.a).length;
    let title;
    if (d.mode === 'duel') title = d.winner === null ? L.draw : d.winner === socket.id ? L.win : L.lose;
    else if (d.mode === 'class') { const myTeam = room.players.find(p => p.sid === socket.id)?.team; title = d.winner === null ? L.draw : d.winner === myTeam ? L.teamWin : L.teamLose; }
    else if (d.mode === 'arena') { const pl = d.ranking.findIndex(p => p.sid === socket.id) + 1; title = pl === 1 ? L.win : L.arenaRes(pl, d.ranking.length); }
    else title = L.soloRes(correct, n);
    setTitle(title);
    const delta = d.change;
    const opp = d.mode === 'duel' ? d.ranking.find(p => p.sid !== socket.id) : null;
    const lead = d.mode === 'duel' && opp ? `${esc(mine?.name)} ${mine?.score} : ${opp.score} ${esc(opp.name)}.` : d.mode === 'class' ? L.classLead(d.teams.A.avg, d.teams.B.avg, mine?.score ?? 0) + '.' : d.mode === 'arena' ? L.soloLead(mine?.score ?? 0) + '.' : L.soloLead(mine?.score ?? 0) + '.';

    app.innerHTML = `
    <div class="page"><div class="wrap narrow">
      <div class="result__head">
        <h1>${title}</h1>
        <p class="page__lead">${lead} ${L.correctN(correct, n)}</p>
        ${d.mode !== 'solo' ? `<span class="delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : 'zero'} num"><span id="resDelta">${delta > 0 ? '+' : ''}${delta}</span> ${L.toRating}</span>` : ''}
      </div>
      <div class="result__actions">
        ${d.mode === 'duel' ? `<button class="btn" id="rematch">${L.again}</button>` : d.mode === 'arena' ? `<a href="/play?mode=duel" data-link class="btn">${L.again}</a>` : `<a href="/play?mode=${d.mode}" data-link class="btn">${d.mode === 'solo' ? L.again : L.newBattle}</a>`}
        <a href="/rating" data-link class="btn btn--ghost">${L.navRating}</a>
      </div>
      ${d.mode === 'arena' ? `<h2 style="font-size:22px;margin-bottom:12px">${L.arenaTable}</h2><table class="table" style="margin-bottom:36px"><tbody>${d.ranking.map((p, i) => `<tr class="${i < 3 ? 'top3' : ''} ${p.sid === socket.id ? 'is-me' : ''}"><td class="pos">${i + 1}</td><td><span class="who">${p.username ? ACC.avatar(p, 'sm') : ''}<span>${esc(p.name)}<div class="sub">${p.username ? '@' + esc(p.username) + ' · ' : ''}${L.correctN(p.correct, n)}</div></span></span></td><td class="r">${p.score}</td></tr>`).join('')}</tbody></table>` : ''}
      ${d.mode === 'class' ? `<h2 style="font-size:22px;margin-bottom:12px">${L.bestPlayers}</h2><table class="table" style="margin-bottom:36px"><tbody>${d.ranking.slice(0, 10).map((p, i) => `<tr class="${i < 3 ? 'top3' : ''}"><td class="pos">${i + 1}</td><td>${esc(p.name)}<div class="sub">${L.team(p.team === 'A' ? 1 : 2)}</div></td><td class="r">${p.score}</td></tr>`).join('')}</tbody></table>` : ''}
      <h2 style="font-size:22px;margin-bottom:12px">${L.review}</h2>
      <label class="filter"><input type="checkbox" id="onlyMiss" ${correct < n ? 'checked' : ''}> ${L.onlyMiss}</label>
      <div class="review" id="review"></div>
    </div></div>`;

    const drawReview = () => {
      const only = $('#onlyMiss').checked;
      const items = d.review.map((q, i) => ({ q, i, my: d.mine[i] })).filter(x => !only || x.my !== x.q.a);
      $('#review').innerHTML = items.length ? items.map(({ q, i, my }) => {
        const o = qp(q.o);
        return `<div class="review__item ${my === q.a ? 'hit' : 'miss'}">
          <div class="muted" style="font-size:13px;margin-bottom:4px">${i + 1}. ${esc(qp(q.s))}</div>
          <h3>${esc(qp(q.t))}</h3>
          <div class="review__ans">
            ${my !== q.a ? `<span class="y">${L.yourAns}: ${my === null ? L.noAns : esc(o[my])}</span>` : ''}
            <span class="c">${L.rightAns}: ${esc(o[q.a])}</span>
          </div>
          <p class="e">${esc(qp(q.e))}</p>
        </div>`;
      }).join('') : `<div class="empty">${L.noMistakes}</div>`;
    };
    $('#onlyMiss').onchange = drawReview; drawReview();
    // Победа — конфетти; рейтинг набегает.
    const won = title === L.win || title === L.teamWin;
    app.querySelector('.result__head')?.classList.add('fx-rise', won ? 'is-win' : 'is-other');
    if (won) setTimeout(() => FX.confetti(), 250);
    if (delta) FX.countTo($('#resDelta'), delta, { ms: 800, fmt: v => (delta > 0 ? '+' : '') + Math.round(v) });

    $('#rematch')?.addEventListener('click', () => {
      const subject = room.subject, from = room.code, rlang = room.lang;
      room = null; lastEnd = null;
      socket.emit('create', { mode: 'duel', subject, lang: rlang }, r => {
        if (!r?.code) return;
        history.replaceState({}, '', `/b/${r.code}`);
        socket.emit('invite', { from, code: r.code });
      });
    });
  }

  // ---------- подсказки школ ----------
  const schoolLists = new Map();
  const loadSchools = city => {
    if (!city) return Promise.resolve([]);
    if (!schoolLists.has(city)) schoolLists.set(city, fetch(`/api/schools?city=${encodeURIComponent(city)}`).then(r => r.json()).then(d => d.schools || []).catch(() => []));
    return schoolLists.get(city);
  };
  const norm = t => String(t).toLowerCase().replace(/ё/g, 'е').replace(/[«»"'.,()№-]/g, ' ').replace(/\s+/g, ' ').trim();
  // Номер школы — по номеру, слова — по началу слов: «гим 12» найдёт «Школа-гимназия № 12».
  // Название школы на языке интерфейса: в базе — как в реестре, на казахском показываем перевод.
  window.schoolName = s => (s && lang === 'kk' ? SCHOOLKK.toKk(s) : s || '');
  function matchSchools(list, query) {
    const q = norm(query);
    const label = [...new Set(list.map(schoolName))];
    if (!q) return label.slice(0, 8);
    const toks = q.split(' ');
    const nums = toks.filter(t => /^\d+$/.test(t)), words = toks.filter(t => !/^\d+$/.test(t));
    // Ищем и по русскому, и по казахскому названию.
    return [...new Set(list.filter(name => {
      const n = norm(name + ' ' + SCHOOLKK.toKk(name)), nameNums = n.match(/\d+/g) || [], nameWords = n.split(' ');
      return nums.every(x => nameNums.includes(x)) && words.every(w => nameWords.some(nw => nw.startsWith(w)) || n.includes(w));
    }).map(schoolName))].slice(0, 8);
  }
  // Превращает поле «Школа» в поле с выпадающими подсказками для выбранного города.
  function attachSchoolSuggest(input, citySelect) {
    if (!input || input.dataset.suggest) return;
    input.dataset.suggest = '1';
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    const id = 'sl' + Math.random().toString(36).slice(2, 8);
    const box = document.createElement('ul');
    box.className = 'suggest'; box.id = id; box.setAttribute('role', 'listbox'); box.hidden = true;
    input.setAttribute('aria-controls', id);
    input.parentElement.classList.add('suggest-wrap');
    input.insertAdjacentElement('afterend', box);
    let items = [], active = -1, seq = 0;
    const close = () => { box.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
    const choose = v => { input.value = v; close(); input.dispatchEvent(new Event('change', { bubbles: true })); };
    const paint = () => {
      box.querySelectorAll('li[role=option]').forEach((li, i) => {
        li.setAttribute('aria-selected', i === active);
        if (i === active) { input.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); }
      });
    };
    const update = async () => {
      const my = ++seq;
      const city = citySelect.value;
      if (!city) { items = []; box.innerHTML = `<li class="suggest__note">${L.schoolPickCity}</li>`; box.hidden = document.activeElement !== input; input.setAttribute('aria-expanded', String(!box.hidden)); return; }
      const list = await loadSchools(city);
      if (my !== seq) return;
      const q = input.value.trim();
      // Только существующие школы: из реестра и указанные учениками этого города.
      items = matchSchools(list, q);
      if (items.length) box.innerHTML = items.map((v, i) => `<li role="option" id="${id}-${i}" data-i="${i}">${esc(v)}</li>`).join('');
      else box.innerHTML = `<li class="suggest__note">${q ? L.schoolNotFound : (list.length ? L.schoolHint : L.schoolNoList)}</li>`;
      active = -1;
      box.hidden = !box.innerHTML || document.activeElement !== input;
      input.setAttribute('aria-expanded', String(!box.hidden));
    };
    input.addEventListener('input', update);
    input.addEventListener('focus', update);
    input.addEventListener('blur', () => setTimeout(close, 120));
    citySelect.addEventListener('change', () => { loadSchools(citySelect.value); if (document.activeElement === input) update(); });
    box.addEventListener('mousedown', e => { const li = e.target.closest('li[role=option]'); if (li) { e.preventDefault(); choose(items[+li.dataset.i]); } });
    input.addEventListener('keydown', e => {
      if (box.hidden || !items.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; paint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; paint(); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(items[active]); }
      else if (e.key === 'Escape') { close(); }
    });
    if (citySelect.value) loadSchools(citySelect.value);
  }

  // ---------- Google ----------
  let gConfig = null, gScript = null;
  async function googleReady() {
    if (!gConfig) gConfig = await fetch('/api/config').then(r => r.json()).catch(() => ({}));
    if (!gConfig.googleClientId) return false;
    if (!gScript) gScript = new Promise(res => {
      const sc = document.createElement('script');
      sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true;
      sc.onload = () => res(true); sc.onerror = () => res(false);
      document.head.appendChild(sc);
    });
    return gScript;
  }
  // Встроенные браузеры (Instagram, Facebook, TikTok, Telegram, WebView) Google не пускает ко входу.
  const inApp = /FBAN|FBAV|Instagram|Line\/|TikTok|musical_ly|Telegram|; wv\)|WebView|GSA\//i.test(navigator.userAgent);
  // Рисует официальную кнопку Google в элементе el; onCredential получает подписанный токен.
  // Вход идёт переходом на страницу Google и обратно (без всплывающего окна, которое на телефонах остаётся белым).
  // Фокус внутри чужого iframe Google не всегда даёт :focus-within, поэтому рамку
  // фокуса для клавиатуры ставим сами: только после Tab, не при клике мышью.
  let gFocusOn = false;
  function gFocusRing() {
    if (gFocusOn) return; gFocusOn = true;
    let kb = false;
    const sync = () => document.querySelectorAll('.gbtn').forEach(b => b.classList.toggle('is-kbfocus', kb && b.contains(document.activeElement)));
    addEventListener('keydown', e => { if (e.key === 'Tab') kb = true; }, true);
    addEventListener('pointerdown', () => { kb = false; sync(); }, true);
    addEventListener('blur', () => setTimeout(sync, 0));
    addEventListener('focus', sync);
    document.addEventListener('focusin', sync);
  }

  async function googleButton(el, onCredential) {
    if (!el) return false;
    // Вернулись от Google: токен уже ждёт в sessionStorage.
    let cred = null, gerr = null;
    try { cred = sessionStorage.getItem('ba_gcred'); gerr = sessionStorage.getItem('ba_gerr'); sessionStorage.removeItem('ba_gcred'); sessionStorage.removeItem('ba_gerr'); } catch {}
    if (cred) setTimeout(() => onCredential(cred), 0);
    else if (gerr) toast(L.err.google || L.err.server);
    if (inApp) {
      el.innerHTML = `<p class="gnote">${L.gInApp}</p><button type="button" class="btn btn--ghost btn--sm" id="gCopy">${L.gCopyLink}</button>`;
      el.closest('.gblock')?.removeAttribute('hidden');
      $('#gCopy').onclick = async () => { try { await navigator.clipboard.writeText(location.origin + location.pathname); toast(L.gCopied); } catch { toast(location.origin); } };
      return false;
    }
    if (!(await googleReady()) || !window.google?.accounts?.id) return false;
    google.accounts.id.initialize({ client_id: gConfig.googleClientId, ux_mode: 'redirect', login_uri: `${location.origin}/api/google/redirect`, callback: r => onCredential(r.credential), cancel_on_tap_outside: true });
    // Официальная кнопка Google рисуется в iframe: меняем только разрешённые параметры
    // (тема, размер, форма, ширина). Логотип, цвета и текст задаёт сам Google.
    const draw = () => {
      if (!el.isConnected) return;
      const t = document.documentElement.dataset.theme;
      const dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
      el.innerHTML = '';
      el.dataset.gtheme = dark ? 'dark' : 'light';
      google.accounts.id.renderButton(el, {
        theme: dark ? 'filled_black' : 'outline', size: 'large', shape: 'rectangular', text: 'signin_with', logo_alignment: 'center',
        width: Math.max(200, Math.min(el.clientWidth || 360, 400)), locale: lang === 'kk' ? 'kk' : 'ru',
        click_listener: () => { try { sessionStorage.setItem('ba_greturn', location.pathname + location.search); } catch {} }
      });
    };
    // Блок показываем до отрисовки, чтобы ширина кнопки совпала с шириной полей формы.
    el.closest('.gblock')?.removeAttribute('hidden');
    draw();
    const mq = matchMedia('(prefers-color-scheme: dark)');
    let lastW = el.clientWidth, rt = 0;
    const onScheme = () => { if (!el.isConnected) return mq.removeEventListener?.('change', onScheme); draw(); };
    const onResize = () => {
      if (!el.isConnected) return removeEventListener('resize', onResize);
      clearTimeout(rt); rt = setTimeout(() => { if (Math.abs(el.clientWidth - lastW) > 8) { lastW = el.clientWidth; draw(); } }, 250);
    };
    mq.addEventListener?.('change', onScheme);
    addEventListener('resize', onResize);
    gFocusRing();
    try { sessionStorage.setItem('ba_greturn', location.pathname + location.search); } catch {}
    el.closest('.gblock')?.removeAttribute('hidden');
    return true;
  }

  function viewGoogleProfile(pending, name, uname = '') {
    setTitle(L.gTitle);
    app.innerHTML = `
    <div class="page"><div class="wrap narrow" style="max-width:480px">
      <h1>${L.gTitle}</h1>
      <p class="page__lead">${L.gLead}</p>
      <form id="gForm" class="auth__form panel" style="margin-top:24px" novalidate>
        <label class="field"><span>${L.fUsername}</span><input name="username" maxlength="20" autocapitalize="none" spellcheck="false" value="${esc(uname)}"><small>${L.fUsernameHint}</small></label>
        <div class="field"><span>${lang === 'kk' ? 'Мен' : 'Я'}</span><div class="rolepick"><label><input type="radio" name="role" value="student" checked><span>${lang === 'kk' ? 'Оқушымын' : 'Ученик'}</span></label><label><input type="radio" name="role" value="teacher"><span>${lang === 'kk' ? 'Мұғаліммін' : 'Учитель'}</span></label></div><small class="rolepick__hint" hidden>${lang === 'kk' ? 'Мұғалім сынып ашып, оқушыларды кодпен қосады, жарыс өткізеді және әр оқушының нәтижесін көреді.' : 'Учитель открывает класс, приглашает учеников по коду, проводит соревнования и видит результаты каждого.'}</small></div>
            <label class="field"><span>${L.fName}</span><input name="name" maxlength="24" value="${esc(name)}" placeholder="${L.fNamePh}"></label>
        ${optSchool()}
        ${consentsHtml()}
        <p class="form-error" id="gError" role="alert"></p>
        <button class="btn btn--block" id="gBtn">${L.gFinish}</button>
      </form>
    </div></div>`;
    const f = $('#gForm').elements;
    roleHint($('#gForm')); wireConsents($('#gForm'));
    attachSchoolSuggest(f.school, f.city);
    $('#gForm').onsubmit = async e => {
      e.preventDefault();
      const miss = consentError(f);
      fieldError($('#gForm'), miss, $('#gError')); if (miss) return;
      $('#gBtn').disabled = true;
      try {
        const r = await api('/api/google/complete', { method: 'POST', body: { pending, ref: refOf(), username: f.username.value, name: f.name.value, city: f.city.value, school: f.school.value, ...readConsents(f) } });
        signIn(r.token, r.user);
        if (f.role.value === 'teacher') return becomeTeacher();
        history.replaceState({}, '', nextPath());
        route();
      } catch (x) {
        if (x.code === 'expired') return viewAuth();
        fieldError($('#gForm'), x.code || 'server', $('#gError')); $('#gBtn').disabled = false;
      }
    };
    focusIfDesktop(f.username.value ? f.name.value ? f.city : f.name : f.username);
  }

  // Регистрация учителем: ставим роль и сразу открываем кабинет учителя.
  async function becomeTeacher() {
    try { const r = await api('/api/me/role', { method: 'POST', body: { role: 'teacher' } }); me = { ...me, ...r.user }; renderChip(); } catch {}
    history.replaceState({}, '', '/teacher');
    route();
  }
  const roleHint = root => root.querySelectorAll('input[name=role]').forEach(i => i.addEventListener('change', () => { const h = root.querySelector('.rolepick__hint'); if (h) h.hidden = root.querySelector('input[name=role]:checked').value !== 'teacher'; }));

  // ---------- вход и регистрация ----------
  const AT = () => lang === 'kk' ? {
    h: 'ҰБТ-ға тақырып бойынша дайындық',
    lead: '10 сұрақтан жаттығу, әр жауаптан кейін қатенің талдауы, теория, сынақ ҰБТ және ЖОО таңдау. Тегін, қазақ және орыс тілінде.',
    facts: ['Әр жауаптан кейін шешуі мен теориясы', 'Әлсіз тақырыптар мен қателер тізімі бір жерде', 'Сынақ ҰБТ: 240 минут, нәтиже пәндер бойынша'],
    login: 'Пошта немесе логин', loginPh: 'aigerim_07 немесе пошта', userHint: 'Латын әріптері, сандар, «_» және «.», 3–20 таңба. Логин профиліңіздің сілтемесінде басқаларға көрінеді.',
    email: 'Пошта (міндетті емес)', emailHint: 'Поштамен кіру үшін. Басқаларға көрсетілмейді.',
    passHint: 'Кемінде 6 таңба', show: 'Көрсету', hide: 'Жасыру', showLbl: 'Құпиясөзді көрсету', hideLbl: 'Құпиясөзді жасыру',
    nameHint: 'Басқа оқушыларға көрінеді: профильде, баттлда, чатта және рұқсат етсеңіз — рейтингте. Шын атыңыздың орнына лақап ат жазуға болады.',
    optTitle: 'Мектеп пен қала — қаласаңыз', optText: 'Профильде және мектеп рейтингінде көрінеді, мектеп чаты мен турнирлері үшін керек. Кейін толтыруға болады.',
    consent: 'Атым мен мектебімді оқушылар рейтингінде көрсету (баптауларда өзгертуге болады)',
    ageQ: 'Жасыңыз', adult: '18 жастан асқанмын', minor: '18-ге толмағанмын',
    parent: 'Ата-анам немесе заңды өкілім тіркелуімді біледі және ережелер мен құпиялық саясатымен келіседі',
    terms: (a, b) => `${a} және ${b} оқыдым, келісемін`, termsA: 'Ережелерді', termsB: 'құпиялық саясатын',
    forgot: 'Құпиясөзді ұмыттыңыз ба?', noAcc: 'Аккаунтыңыз жоқ па?', haveAcc: 'Аккаунтыңыз бар ма?',
    docs: 'Құжаттар', gated: 'Бұл бет кіргеннен кейін ашылады.'
  } : {
    h: 'Подготовка к ЕНТ по темам',
    lead: 'Тренировки по 10 вопросов с разбором каждой ошибки, теория, пробный ЕНТ и подбор вузов. Бесплатно, на казахском и русском.',
    facts: ['Решение и теория после каждого ответа', 'Слабые темы и список ошибок в одном месте', 'Пробный ЕНТ на 240 минут с итогом по предметам'],
    login: 'Почта или логин', loginPh: 'aigerim_07 или почта', userHint: 'Латиница, цифры, «_» и «.», от 3 до 20 символов. Логин виден другим в ссылке на ваш профиль.',
    email: 'Почта (необязательно)', emailHint: 'Чтобы входить по почте. Другим не показывается.',
    passHint: 'Не короче 6 символов', show: 'Показать', hide: 'Скрыть', showLbl: 'Показать пароль', hideLbl: 'Скрыть пароль',
    nameHint: 'Видно другим ученикам: в профиле, баттлах, чатах и — если разрешите — в рейтинге. Можно указать ник вместо настоящего имени.',
    optTitle: 'Школа и город — по желанию', optText: 'Видны в профиле и рейтинге школы, нужны для чата и турниров школы. Можно заполнить позже.',
    consent: 'Показывать моё имя и школу в рейтинге учеников (можно изменить в настройках)',
    ageQ: 'Возраст', adult: 'Мне 18 лет или больше', minor: 'Мне меньше 18 лет',
    parent: 'Мой родитель или законный представитель знает о регистрации и согласен с правилами и политикой конфиденциальности',
    terms: (a, b) => `Я прочитал(а) и принимаю ${a} и ${b}`, termsA: 'правила', termsB: 'политику конфиденциальности',
    forgot: 'Забыли пароль?', noAcc: 'Нет аккаунта?', haveAcc: 'Уже есть аккаунт?',
    docs: 'Документы', gated: 'Эта страница откроется после входа.'
  };
  const optSchool = () => `<details class="optf"><summary>${AT().optTitle}</summary><p class="muted">${AT().optText}</p>
    <label class="field"><span>${L.fCity}</span><select name="city">${$('#citySelect').innerHTML}</select></label>
    <label class="field"><span>${L.fSchool}</span><input name="school" maxlength="60" autocomplete="off" placeholder="${L.fSchoolPh}"></label></details>`;
  // Обязательные согласия (правила, политика, согласие родителя для младше 18) — общие для обычной регистрации и входа через Google.
  const consentsHtml = () => {
    const T = AT(), docA = `<a href="/terms" target="_blank" rel="noopener">${T.termsA}</a>`, docB = `<a href="/privacy" target="_blank" rel="noopener">${T.termsB}</a>`;
    return `<label class="check"><input type="checkbox" name="consent"> <span>${T.consent}</span></label>
      <fieldset class="field agepick" id="ageSet"><legend>${T.ageQ}</legend>
        <label class="radio"><input type="radio" name="age" value="adult"> <span>${T.adult}</span></label>
        <label class="radio"><input type="radio" name="age" value="minor"> <span>${T.minor}</span></label>
      </fieldset>
      <label class="check" id="parentRow" hidden><input type="checkbox" name="parent"> <span>${T.parent}</span></label>
      <label class="check"><input type="checkbox" name="terms"> <span>${T.terms(docA, docB)}</span></label>`;
  };
  const wireConsents = form => {
    const sync = () => { const minor = form.querySelector('input[name=age]:checked')?.value === 'minor'; form.querySelector('#parentRow').hidden = !minor; if (!minor) form.elements.parent.checked = false; };
    form.querySelectorAll('input[name=age]').forEach(i => i.addEventListener('change', sync));
  };
  const readConsents = f => ({ terms: f.terms.checked, age: f.age.value || null, parent: f.parent.checked, consent: f.consent.checked });
  // Проверка согласий до отправки: возвращает код ошибки для первого незаполненного.
  const consentError = f => !f.age.value ? 'age' : f.age.value === 'minor' && !f.parent.checked ? 'parent' : !f.terms.checked ? 'terms' : null;

  // Куда вернуть после входа: только адрес этого сайта и не сама страница входа.
  const nextPath = () => {
    const n = new URLSearchParams(location.search).get('next') || '';
    return /^\/(?!\/)/.test(n) && !/^\/(login|register|forgot)\b/.test(n) ? n : '/';
  };

  // Ошибка рядом с полем: текст под полем, поле помечено для экранного диктора и получает фокус.
  const AUTH_FIELD = { wrong: 'login', username: 'username', taken: 'username', email: 'email', emailTaken: 'email', password: 'password', name: 'name', city: 'city', school: 'school', terms: 'terms', age: 'age', parent: 'parent' };
  function fieldError(form, code, generalEl) {
    form.querySelectorAll('.ferr').forEach(el => el.remove());
    form.querySelectorAll('[aria-invalid]').forEach(el => { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-errormessage'); });
    generalEl.textContent = '';
    if (!code) return;
    const msg = L.err[code] || L.err.server;
    const name = AUTH_FIELD[code];
    let el = name && form.elements[name];
    if (el && el instanceof RadioNodeList) el = el[0];
    if (!el) { generalEl.textContent = msg; return; }
    if (el.closest('details')) el.closest('details').open = true;
    const host = el.closest('fieldset') || el.closest('.field') || el.closest('.check');
    const id = 'ferr-' + name;
    host.insertAdjacentHTML('beforeend', `<small class="ferr" id="${id}" role="alert">${esc(msg)}</small>`);
    (el.closest('fieldset') ? el.closest('fieldset').querySelectorAll('input') : [el]).forEach(i => { i.setAttribute('aria-invalid', 'true'); i.setAttribute('aria-errormessage', id); });
    el.focus();
  }
  const pwField = (name, ac) => `<span class="pw"><input name="${name}" type="password" maxlength="72" autocomplete="${ac}" required><button type="button" class="pw__eye" aria-pressed="false" aria-label="${AT().showLbl}">${AT().show}</button></span>`;
  const wirePw = root => root.querySelectorAll('.pw__eye').forEach(b => b.onclick = () => {
    const i = b.previousElementSibling, on = i.type === 'password';
    i.type = on ? 'text' : 'password'; b.textContent = on ? AT().hide : AT().show;
    b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', on ? AT().hideLbl : AT().showLbl);
  });

  // Стартовый экран: кратко о проекте и вкладки «Войти / Регистрация». Работает без входа на ru и kk.
  function viewAuth(adding) {
    setTitle(L.tabLogin);
    document.body.classList.add('on-auth');
    // Без входа — только тема устройства; свою тему ученик выберет в настройках после входа.
    if (!me) { document.documentElement.dataset.theme = 'system'; window.baThemeColor?.(); }
    const T = AT();
    const qmode = new URLSearchParams(location.search).get('mode');
    const gated = !adding && nextPath() !== '/';
    let tab = (['login', 'register'].includes(qmode) ? qmode : null) || (location.pathname === '/register' ? 'register' : null) || sessionStorage.getItem('ba_authtab') || 'login';
    app.innerHTML = `
    <section class="auth start">
      <div class="wrap auth__grid">
        <div class="auth__pitch">
          <p class="start__brand" translate="no">Bilim Arena</p>
          <h1>${T.h}</h1>
          <p class="hero__lead">${gated ? `<b>${T.gated}</b> ` : ''}${T.lead}</p>
          <ul class="start__facts">${T.facts.map(x => `<li>${x}</li>`).join('')}</ul>
        </div>
        <div class="auth__card panel">
          ${adding && me ? `<div class="addacc"><span>${L.acc.addingNote}</span><a href="/me" data-link>${L.cancel}</a></div>` : ''}
          <div class="tabs-sm" role="tablist" aria-label="${L.tabLogin} / ${L.tabRegister}">
            <button type="button" role="tab" id="tab-login" aria-controls="loginPanel" data-auth="login">${L.tabLogin}</button>
            <button type="button" role="tab" id="tab-register" aria-controls="regPanel" data-auth="register">${L.tabRegister}</button>
          </div>
          <div class="gblock" hidden>
            <div id="gBtnBox" class="gbtn"></div>
            <div class="or"><span>${L.or}</span></div>
          </div>
          <p class="form-error" id="gAuthError" role="alert"></p>
          <div role="tabpanel" id="loginPanel" aria-labelledby="tab-login"><form id="loginForm" class="auth__form" novalidate>
            <label class="field"><span>${T.login}</span><input name="login" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="120" required placeholder="${T.loginPh}"></label>
            <label class="field"><span>${L.fPassword}</span>${pwField('password', 'current-password')}</label>
            <p class="form-error" id="loginError" role="alert"></p>
            <button class="btn btn--block" id="loginBtn">${L.loginBtn}</button>
            <p class="auth__alt"><a href="/forgot" data-link>${T.forgot}</a></p>
          </form></div>
          <div role="tabpanel" id="regPanel" aria-labelledby="tab-register"><form id="regForm" class="auth__form" novalidate>
            <label class="field"><span>${L.fUsername}</span><input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="20" required placeholder="aigerim_07"><small>${T.userHint}</small></label>
            <label class="field"><span>${T.email}</span><input name="email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="120" placeholder="name@mail.kz"><small>${T.emailHint}</small></label>
            <label class="field"><span>${L.fPassword}</span>${pwField('password', 'new-password')}<small>${T.passHint}</small></label>
            <label class="field"><span>${L.fName}</span><input name="name" maxlength="24" autocomplete="nickname" required placeholder="${L.fNamePh}"><small>${T.nameHint}</small></label>
            <fieldset class="field"><legend>${lang === 'kk' ? 'Мен' : 'Я'}</legend><div class="rolepick"><label><input type="radio" name="role" value="student" checked><span>${lang === 'kk' ? 'Оқушымын' : 'Ученик'}</span></label><label><input type="radio" name="role" value="teacher"><span>${lang === 'kk' ? 'Мұғаліммін' : 'Учитель'}</span></label></div><small class="rolepick__hint" hidden>${lang === 'kk' ? 'Мұғалім сынып ашып, оқушыларды кодпен қосады, жарыс өткізеді және әр оқушының нәтижесін көреді.' : 'Учитель открывает класс, приглашает учеников по коду, проводит соревнования и видит результаты каждого.'}</small></fieldset>
            ${optSchool()}
            ${consentsHtml()}
            <p class="form-error" id="regError" role="alert"></p>
            <button class="btn btn--block" id="regBtn">${L.registerBtn}</button>
          </form></div>
          <p class="auth__docs muted">${T.docs}: <a href="/terms" data-link>${lang === 'kk' ? 'Ережелер' : 'Правила'}</a> · <a href="/privacy" data-link>${L.privTitle}</a></p>
        </div>
      </div>
    </section>
    ${footer()}`;
    const lf = $('#loginForm'), rf = $('#regForm');
    const setTab = (t, focus) => {
      tab = t; try { sessionStorage.setItem('ba_authtab', t); } catch {}
      app.querySelectorAll('[role=tab][data-auth]').forEach(b => { const on = b.dataset.auth === t; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; });
      $('#loginPanel').hidden = t !== 'login'; $('#regPanel').hidden = t !== 'register';
      if (focus) (t === 'login' ? lf.elements.login : rf.elements.username).focus();
    };
    app.querySelectorAll('[data-auth]').forEach(b => b.onclick = () => setTab(b.dataset.auth, b.getAttribute('role') !== 'tab'));
    // Стрелки переключают вкладки, как положено для role=tablist.
    app.querySelector('[role=tablist]').addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      setTab(tab === 'login' ? 'register' : 'login'); app.querySelector(`#tab-${tab}`).focus();
    });
    setTab(tab);
    wirePw(app); roleHint(rf); wireConsents(rf);
    attachSchoolSuggest(rf.elements.school, rf.elements.city);
    const done = r => {
      try { sessionStorage.setItem('ba_authtab', 'login'); } catch {} // в следующий раз — сразу вход
      leaveRoom(); socket.disconnect();
      signIn(r.token, r.user);
      if (r.isNew && rf.elements.role.value === 'teacher') return becomeTeacher();
      history.replaceState({}, '', adding && getAccounts().length > 1 ? '/me' : nextPath());
      route();
    };
    const busy = (btn, on) => { btn.disabled = on; btn.classList.toggle('is-busy', on); };
    lf.onsubmit = async e => {
      e.preventDefault();
      const f = lf.elements, btn = $('#loginBtn'); if (btn.disabled) return;
      const miss = !f.login.value.trim() ? 'wrong' : !f.password.value ? 'password' : null;
      fieldError(lf, miss, $('#loginError')); if (miss) return;
      busy(btn, true);
      try { done(await api('/api/login', { method: 'POST', body: { login: f.login.value, password: f.password.value } })); }
      catch (x) { busy(btn, false); x.code === 'wrong' ? ($('#loginError').textContent = L.err.wrong, f.password.focus()) : fieldError(lf, x.code || 'server', $('#loginError')); }
    };
    rf.onsubmit = async e => {
      e.preventDefault();
      const f = rf.elements, btn = $('#regBtn'); if (btn.disabled) return;
      const uname = f.username.value.trim();
      const miss = !/^[a-z0-9_.]{3,20}$/i.test(uname) ? 'username'
        : f.email.value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.value.trim()) ? 'email'
        : f.password.value.length < 6 ? 'password' : f.name.value.trim().length < 2 ? 'name' : consentError(f);
      fieldError(rf, miss, $('#regError')); if (miss) return;
      busy(btn, true);
      try {
        const r = await api('/api/register', { method: 'POST', body: { ref: refOf(), username: uname, email: f.email.value.trim(), password: f.password.value, name: f.name.value, city: f.city.value, school: f.school.value, ...readConsents(f) } });
        done({ ...r, isNew: true });
      } catch (x) { busy(btn, false); fieldError(rf, x.code || 'server', $('#regError')); }
    };
    focusIfDesktop(tab === 'login' ? lf.elements.login : rf.elements.username);
    googleButton($('#gBtnBox'), async credential => {
      $('#gAuthError').textContent = '';
      try {
        const r = await api('/api/google', { method: 'POST', body: { credential } });
        if (r.needProfile) return viewGoogleProfile(r.pending, r.name, r.username);
        socket.disconnect(); signIn(r.token, r.user);
        history.replaceState({}, '', adding ? '/me' : nextPath());
        route();
      } catch (x) { $('#gAuthError').textContent = L.err[x.code] || L.err.server; }
    });
  }

  function viewForgot() {
    const kk = lang === 'kk';
    const T = kk ? {
      h: 'Құпиясөзді қалпына келтіру', lead: 'Поштасыз және SMS-сіз: кодпен жаңа құпиясөз қоясыз.',
      w1: 'Google арқылы кірген болсаңыз', w1p: 'Кіру бетінде «Google арқылы жалғастыру» батырмасын басыңыз — құпиясөз керек емес.',
      w2: 'Кодыңыз бар болса', w2p: 'Код: баптаулардағы жеке қалпына келтіру коды немесе мұғалімнен алынған код (24 сағат жарамды).',
      w3: 'Код жоқ болса', w3p: 'Сынып мұғалімінен сұраңыз: Мұғалім кабинеті → сынып → оқушы → «Кіру коды».',
      user: 'Логин', code: 'Код', codePh: 'ABCDE-12345', pass: 'Жаңа құпиясөз', passHint: 'Кемінде 6 таңба', btn: 'Құпиясөзді өзгерту', done: 'Құпиясөз өзгертілді. Кіріп жатырмыз…', back: 'Кіру бетіне'
    } : {
      h: 'Восстановление пароля', lead: 'Без почты и SMS: новый пароль задаётся по коду.',
      w1: 'Если вы входили через Google', w1p: 'На странице входа нажмите «Продолжить с Google» — пароль не нужен.',
      w2: 'Если у вас есть код', w2p: 'Подойдёт личный код восстановления из настроек или код от учителя (действует 24 часа).',
      w3: 'Если кода нет', w3p: 'Попросите учителя класса: Кабинет учителя → класс → ученик → «Код для входа».',
      user: 'Логин', code: 'Код', codePh: 'ABCDE-12345', pass: 'Новый пароль', passHint: 'Не короче 6 символов', btn: 'Сменить пароль', done: 'Пароль изменён. Входим…', back: 'Ко входу'
    };
    setTitle(T.h);
    app.innerHTML = `<div class="page"><div class="wrap narrow" style="max-width:560px">
      <h1>${T.h}</h1><p class="page__lead">${T.lead}</p>
      <ol class="ways"><li><b>${T.w1}</b><p>${T.w1p}</p></li><li><b>${T.w2}</b><p>${T.w2p}</p></li><li><b>${T.w3}</b><p>${T.w3p}</p></li></ol>
      <form id="fgForm" class="auth__form panel" novalidate>
        <label class="field"><span>${T.user}</span><input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="20" required></label>
        <label class="field"><span>${T.code}</span><input name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="16" placeholder="${T.codePh}" required></label>
        <label class="field"><span>${T.pass}</span><input name="password" type="password" autocomplete="new-password" minlength="6" maxlength="72" required><small>${T.passHint}</small></label>
        <p class="form-error" id="fgErr" role="alert"></p>
        <button class="btn btn--block" id="fgBtn">${T.btn}</button>
        <a href="/login?mode=login" data-link style="justify-self:center">${T.back}</a>
      </form></div></div>${footer()}`;
    const form = $('#fgForm'), f = form.elements;
    form.onsubmit = async e => {
      e.preventDefault();
      const btn = $('#fgBtn'); if (btn.disabled) return;
      const miss = firstMissing(form, ['username', 'code', 'password']);
      if (miss) return formError(form, $('#fgErr'), { username: 'username', code: 'resetCode', password: 'password' }[miss]);
      formError(form, $('#fgErr'), null);
      btn.disabled = true; btn.classList.add('is-busy');
      try {
        const r = await api('/api/reset', { method: 'POST', body: { username: f.username.value, code: f.code.value, password: f.password.value } });
        $('#fgErr').textContent = ''; toast(T.done);
        const s = await api('/api/login', { method: 'POST', body: { username: r.username, password: f.password.value } });
        signIn(s.token, s.user); history.replaceState({}, '', '/'); route();
      } catch (x) { btn.disabled = false; btn.classList.remove('is-busy'); formError(form, $('#fgErr'), x.code || 'server'); }
    };
    focusIfDesktop(f.username);
  }

  // ---------- кабинет ----------
  async function viewMe() {
    setTitle(L.meTitle);
    app.innerHTML = `<div class="page"><div class="wrap narrow">${SKEL()}</div></div>`;
    let d;
    try { d = await api('/api/me'); } catch (x) { return window.BA_LOADFAIL(x); }
    me = { ...me, ...d.user }; renderChip();
    const u = d.user;
    const answered = d.subjects.reduce((n, x) => n + x.answered, 0), right = d.subjects.reduce((n, x) => n + x.correct, 0);
    const acc = answered ? Math.round(right / answered * 100) : null;
    const subs = d.subjects.filter(x => x.answered > 0).map(x => ({ ...x, pct: Math.round(x.correct / x.answered * 100) })).sort((a, b) => a.pct - b.pct);
    const since = u.createdAt ? fmtDate(u.createdAt, lang, true) : '';
    const fmt = iso => fmtDate(iso, lang);
    app.innerHTML = `
    <div class="page"><div class="wrap narrow">
      <div class="me__head">
        <div>
          <h1>${esc(u.name)}</h1>
          <p class="page__lead">@${esc(u.username)} · ${esc([schoolName(u.school), cityName(u.city)].filter(Boolean).join(', '))}</p>
          ${since ? `<p class="muted" style="font-size:14px;margin-top:4px">${L.memberSince(since)}</p>` : ''}
        </div>
        <div class="me__actions"><button class="btn btn--ghost btn--sm" id="editBtn">${L.editProfile}</button><button class="btn btn--ghost btn--sm" id="logoutBtn">${L.logout}</button></div>
      </div>
      <div class="glink">
        ${u.google ? `<span class="glink__ok">${L.gLinked}</span>` : `<div class="glink__row"><span>${L.gLinkLead}</span><div class="gblock" hidden><div id="gLinkBox" class="gbtn"></div></div></div><p class="form-error" id="gLinkError" role="alert"></p>`}
      </div>
      <div class="tiles">
        <div><b class="num">${u.rating}</b><span>${L.tRating}</span></div>
        <div><b class="num">${u.games}</b><span>${L.tGames}</span></div>
        <div><b class="num">${u.wins}</b><span>${L.tWins}</span></div>
        <div><b class="num">${acc === null ? `<small class="muted">${lang === 'kk' ? 'әлі жоқ' : 'пока нет'}</small>` : acc + '%'}</b><span>${L.tAcc}</span></div>
      </div>
      <h2 class="me__h2">${L.subjectsTitle}</h2>
      ${subs.length ? `<p class="muted" style="margin:-6px 0 14px">${L.subjectsLead}</p><ul class="acc">${subs.map((x, i) => `
        <li>
          <div class="acc__top"><span>${esc(pick(meta.subjects[x.subject]) || x.subject)}${i === 0 && subs.length > 1 && x.pct < 70 ? ` <span class="acc__weak">${L.weak}</span>` : ''}</span><span class="num"><b>${x.pct}%</b> <span class="muted">· ${L.rightOf(x.correct, x.answered)}</span></span></div>
          <div class="acc__bar"><i style="width:${x.pct}%" class="${x.pct < 50 ? 'low' : x.pct < 75 ? 'mid' : ''}"></i></div>
          <a href="/play?mode=solo&topic=${x.subject}" data-link class="acc__train">${L.train}</a>
        </li>`).join('')}</ul>` : `<div class="empty">${L.subjectsEmpty}<br><a href="/play" data-link class="btn">${L.play}</a></div>`}
      <h2 class="me__h2">${L.recentTitle}</h2>
      ${d.recent.length ? `<table class="table"><tbody>${d.recent.map(g => `
        <tr><td><b>${L.modeName[g.mode] || g.mode}</b><div class="sub">${esc(topicName(g.topic))} · ${fmt(g.created_at)}</div></td>
        <td class="num hide-sm">${L.rightOf(g.correct, g.total)}</td>
        <td class="r">${g.mode === 'solo' ? g.score : `<span class="${g.delta > 0 ? 'pos-d' : g.delta < 0 ? 'neg-d' : ''}">${g.delta > 0 ? '+' : ''}${g.delta}</span>`}</td></tr>`).join('')}</tbody></table>` : `<div class="empty">${L.recentEmpty}</div>`}
    </div></div>${footer()}`;
    $('#editBtn').onclick = async () => { if (await openProfile()) viewMe(); };
    $('#logoutBtn').onclick = async () => { try { await api('/api/logout', { method: 'POST' }); } catch {} signOut(); };
    if (!u.google) googleButton($('#gLinkBox'), async credential => {
      try { const r = await api('/api/google/link', { method: 'POST', body: { credential } }); me = { ...me, ...r.user }; toast(L.gLinkedToast); viewMe(); }
      catch (x) { $('#gLinkError').textContent = L.err[x.code] || L.err.server; }
    });
  }

  // ---------- политика конфиденциальности (открыта без входа) ----------
  function viewPrivacy() {
    setTitle(L.privTitle);
    app.innerHTML = `
    <div class="page"><div class="wrap narrow">
      <h1>${L.privTitle}</h1>
      <p class="page__lead">${L.privUpdated}</p>
      ${L.privSections.map(([h, t]) => `<div class="about__block"><h2>${h}</h2><p>${t}</p></div>`).join('')}
      <div style="margin-top:32px"><a href="/" data-link class="btn">${me ? L.aboutCta : L.loginBtn}</a></div>
    </div></div>${footer()}`;
  }

  function viewTerms() {
    setTitle(L.termsTitle);
    app.innerHTML = `
    <div class="page"><div class="wrap narrow">
      <h1>${L.termsTitle}</h1>
      <p class="page__lead">${L.termsUpdated}</p>
      ${L.termsSections.map(([h, t]) => `<div class="about__block"><h2>${h}</h2><p>${t}</p></div>`).join('')}
      <div style="margin-top:32px"><a href="/" data-link class="btn">${me ? L.aboutCta : L.loginBtn}</a></div>
    </div></div>${footer()}`;
  }
  // Раздел не загрузился (сеть, сервер): честное сообщение и «Повторить», а не вечная заглушка.
  // При 401 api() уже перевёл на вход — ничего не рисуем.
  window.BA_LOADFAIL = x => {
    if (x?.code === 'auth') return;
    app.innerHTML = `<div class="page"><div class="wrap narrow empty-state" role="alert"><h1>${L.loadFailT}</h1><p class="page__lead">${L.loadFailP}</p><button type="button" class="btn" id="retryBtn">${L.retry}</button></div></div>${footer()}`;
    $('#retryBtn').onclick = () => route();
  };
  // Адрес, которого нет на сайте.
  function viewNotFound() {
    setTitle(L.nfT);
    app.innerHTML = `<div class="page"><div class="wrap narrow empty-state"><h1>${L.nfT}</h1><p class="page__lead">${location.pathname === '/try' ? L.nfTry : L.nfP}</p><a class="btn" href="/" data-link>${L.nfHome}</a></div></div>${footer()}`;
  }
  // Сайт не ответил при загрузке аккаунта: не выкидываем из аккаунта, а предлагаем повторить.
  function viewOffline() {
    setTitle(L.offlineT);
    app.innerHTML = `<div class="page"><div class="wrap narrow empty-state" role="alert"><h1>${L.offlineT}</h1><p class="page__lead">${L.offlineP}</p><button type="button" class="btn" id="retryBtn">${L.retry}</button></div></div>`;
    $('#retryBtn').onclick = () => route();
  }

  // ---------- о проекте ----------
  async function viewAbout() {
    setTitle(L.navAbout);
    const order = ['users', 'schools', 'cities', 'games', 'answers', 'questions'];
    app.innerHTML = `
    <div class="page"><div class="wrap narrow">
      <h1>${L.aboutTitle}</h1>
      <p class="page__lead">${L.aboutLead}</p>
      <h2 class="me__h2">${L.statsTitle}</h2>
      <div class="tiles tiles--6" id="siteStats" aria-busy="true">${order.map(k => `<div><b class="num"><span class="sr-only">${L.loading || '…'}</span></b><span>${L.statLabels[k]}</span></div>`).join('')}</div>
      <div class="about__block"><h2>${L.formatTitle}</h2><p>${L.formatText}</p></div>
      <div class="about__block"><h2>${L.scoringTitle}</h2><p>${L.scoringText}</p></div>
      <div class="about__block"><h2>${L.privacyTitle}</h2><p>${L.privacyText}</p></div>
      <p class="muted" style="margin-top:24px">${L.footer}</p>
      <div style="margin-top:32px"><a href="${me ? '/play' : '/'}" data-link class="btn">${me ? L.aboutCta : L.tabRegister}</a></div>
    </div></div>${footer()}`;
    // Только реальные числа из базы; если не загрузились — честное сообщение вместо прочерков.
    try {
      const r = await fetch('/api/site'); if (!r.ok) throw 0;
      const st = await r.json();
      $('#siteStats').innerHTML = order.map(k => `<div><b class="num">${Number(st[k] || 0).toLocaleString(lang === 'kk' ? 'kk-KZ' : 'ru-RU')}</b><span>${L.statLabels[k]}</span></div>`).join('');
      $('#siteStats').insertAdjacentHTML('afterend', `<p class="muted fsmall">${L.statsAt(new Date(st.at).toLocaleString(lang === 'kk' ? 'kk-KZ' : 'ru-RU'))}</p>`);
    } catch { $('#siteStats').outerHTML = `<p class="form-error" role="alert">${L.statsFail}</p>`; }
  }

  // ---------- рейтинг ----------
  function schoolTable(rows) {
    return `<table class="table"><thead><tr><th><span class="sr-only">${L.place}</span></th><th>${L.thSchool}</th><th class="hide-sm">${L.thPlayers}</th><th class="r">${L.thRating}</th></tr></thead><tbody>
      ${rows.map((s, i) => `<tr class="${i < 3 ? 'top3' : ''}"><td class="pos">${i + 1}</td><td>${esc(schoolName(s.name))}<div class="sub">${esc(cityName(s.city || ''))}</div></td><td class="hide-sm num">${s.players}</td><td class="r">${s.rating}</td></tr>`).join('')}
    </tbody></table>`;
  }

  async function viewRating() {
    setTitle(L.navRating);
    app.innerHTML = `
    <div class="page"><div class="wrap narrow">
      <h1>${L.navRating}</h1>
      <p class="page__lead">${L.ratingLead}</p>
      <div style="margin-top:28px">
        <div class="tabs" role="tablist">
          <button role="tab" data-tab="schools" aria-selected="true">${L.tabSchools}</button>
          <button role="tab" data-tab="players" aria-selected="false">${L.tabPlayers}</button>
          <button role="tab" data-tab="cities" aria-selected="false">${L.tabCities}</button>
        </div>
        <div id="rTable">${SKEL()}</div>
      </div>
    </div></div>${footer()}`;
    let data;
    try { data = await fetch('/api/leaders').then(r => r.json()); }
    catch { $('#rTable').innerHTML = `<div class="empty">${L.loadFail}</div>`; return; }
    const draw = tab => {
      app.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
      const rows = data[tab] || [];
      if (!rows.length) { $('#rTable').innerHTML = `<div class="empty">${L.ratingEmpty}<br><a href="/play" data-link class="btn">${L.play}</a></div>`; return; }
      if (tab === 'schools') $('#rTable').innerHTML = schoolTable(rows);
      else if (tab === 'players') $('#rTable').innerHTML = `<table class="table"><thead><tr><th><span class="sr-only">${L.place}</span></th><th>${L.thPlayer}</th><th class="hide-sm">${L.thWins}</th><th class="r">${L.thRating}</th></tr></thead><tbody>
        ${rows.map((p, i) => `<tr class="${i < 3 ? 'top3' : ''}"><td class="pos">${i + 1}</td><td>${p.username ? `<a class="plink" href="/u/${esc(p.username)}" data-link>${esc(p.name)}</a>` : esc(p.name)}<div class="sub">${esc(schoolName(p.school))}${p.city ? ', ' + esc(cityName(p.city)) : ''}</div></td><td class="hide-sm num">${L.winsOf(p.wins, p.games)}</td><td class="r">${p.rating}</td></tr>`).join('')}</tbody></table>`;
      else $('#rTable').innerHTML = `<table class="table"><thead><tr><th><span class="sr-only">${L.place}</span></th><th>${L.thCity}</th><th class="hide-sm">${L.thPlayers}</th><th class="r">${L.thRating}</th></tr></thead><tbody>
        ${rows.map((c, i) => `<tr class="${i < 3 ? 'top3' : ''}"><td class="pos">${i + 1}</td><td>${esc(cityName(c.name))}</td><td class="hide-sm num">${c.players}</td><td class="r">${c.rating}</td></tr>`).join('')}</tbody></table>`;
    };
    app.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => draw(b.dataset.tab));
    draw('schools');
  }

  applyStatic();
  // Рисунки к заданиям получают краткое описание для программ чтения с экрана (рисунок одинаков для обоих языков).
  const labelFigs = () => document.querySelectorAll('#app svg.qsvg:not([aria-label])').forEach(el => el.setAttribute('aria-label', lang === 'kk' ? 'Тапсырмаға арналған сурет' : 'Рисунок к заданию'));
  new MutationObserver(labelFigs).observe($('#app'), { childList: true, subtree: true });
  route();
})();
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
