/* Cofre & Nuvem — interface. A parte nativa (dados, flashcards, lembretes, bandeja) fica no Rust (src-tauri). */
(function () {
  'use strict';

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);

  // Datas locais no formato AAAA-MM-DD (só para exibição e cálculo do plano)
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => dateStr(new Date());
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return dateStr(d); };
  const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
  const PASS_SCORE = 0.7;

  const TRACKS = {
    devops: {
      id: 'devops', name: 'DevOps', icon: '⚙️',
      desc: 'Linux, Docker, observabilidade, CI/CD, AWS (com preparação para as certificações Cloud Practitioner e Solutions Architect), redes na nuvem, Terraform, Ansible, Kubernetes e SRE.',
      lessons: CONTENT.devops,
    },
    cyber: {
      id: 'cyber', name: 'Cibersegurança', icon: '🛡️',
      desc: 'Fundamentos, redes, criptografia, IAM, OWASP, hardening, pentest, SOC, resposta a incidentes e cloud security.',
      lessons: CONTENT.cyber,
    },
  };
  const PLAN_OPTIONS = {
    beginner: { weeks: 24, label: '6 meses' },
    fast: { weeks: 8, label: '2 meses' },
    normal: { weeks: 12, label: '3 meses' },
  };

  // ---------- Estado ----------
  const defaultState = () => ({
    profile: null, // { name, github: {login, name, avatar_url, html_url, public_repos, bio} | null }
    activeTrack: null,
    tracks: {}, // trackId -> { level, pace, weeks, startDate, completed: {lessonId: {date, score}}, read: {url: true} }
    cards: {}, // cardId -> estado SRS
    studyDays: {}, // 'YYYY-MM-DD' -> { lessons, reviews, quizzes, done }
    settings: { notifications: true, minimizeToTray: true },
  });

  let state = defaultState();
  function save() {
    invoke('save_state', { state }).catch((err) => toast(`⚠️ ${err}`));
  }

  // ---------- Utilidades ----------
  const $app = document.getElementById('app');
  const $top = document.getElementById('topbar');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const fmtDate = (s) => { const d = parse(s); return `${d.getDate()} de ${MONTHS[d.getMonth()]}`; };
  const fmtShort = (s) => { const d = parse(s); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;

  let toastTimer;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  // ---------- Conteúdo / plano ----------
  const ALL_LESSONS = {};
  [...CONTENT.fundamentos, ...CONTENT.devops, ...CONTENT.cyber].forEach((l) => { ALL_LESSONS[l.id] = l; });

  const CARD_DEFS = {};
  Object.values(ALL_LESSONS).forEach((l) => {
    l.cards.forEach((c, i) => {
      CARD_DEFS[`${l.id}-c${i}`] = { lessonId: l.id, type: 'concept', front: c.front, back: c.back };
    });
    l.quiz.forEach((q, i) => {
      CARD_DEFS[`${l.id}-q${i}`] = { lessonId: l.id, type: 'interview', front: q.q, back: `${q.options[q.answer]}\n\n${q.explain}`, company: q.company };
    });
  });

  function trackState(id = state.activeTrack) { return state.tracks[id]; }

  function buildPlan(trackId = state.activeTrack) {
    const t = state.tracks[trackId];
    if (!t) return [];
    const fund = t.level === 'beginner' ? CONTENT.fundamentos.map((l) => ({ ...l, section: 'fundamentos' })) : [];
    const lessons = fund.concat(TRACKS[trackId].lessons.map((l) => ({ ...l, section: trackId })));
    // Cada lição recebe um orçamento em DIAS DE ESTUDO (não em dias do calendário).
    // As datas são só uma previsão: se a pessoa não estuda num dia, tudo se ajusta sozinho.
    const totalDays = t.weeks * 7, n = lessons.length;
    const target = (i) => Math.round(((i + 1) * totalDays) / n);
    const studied = studiedDaysCount(t);
    const studiedToday = !!(t.days && t.days[today()]);
    const toDate = (dayNumber) => addDays(today(), dayNumber - studied - (studiedToday ? 0 : 1));
    let prev = null;
    return lessons.map((l, i) => {
      const budget = target(i) - (i ? target(i - 1) : 0);
      const out = { ...l, index: i, budget, studyDay: target(i), dueDate: null, over: 0 };
      if (!t.completed[l.id]) {
        // a primeira lição pendente nunca fica com prazo no passado; as seguintes empurram a fila
        const d = prev === null ? Math.max(target(i), studied + 1) : Math.max(target(i), prev + budget);
        if (prev === null && target(i) <= studied) out.over = studied - target(i) + 1;
        prev = d;
        out.projectedDay = d;
        if (studied > 0) out.dueDate = toDate(d);
      }
      return out;
    });
  }

  function hasActivity(x) { return !!(x && (x.lessons || x.reviews || x.quizzes || x.reads)); }
  function studiedDaysCount(t) {
    if (!t.days) { // migração: dados antigos não separavam os dias por trilha
      t.days = {};
      Object.keys(state.studyDays).forEach((d) => { if (d >= t.startDate && hasActivity(state.studyDays[d])) t.days[d] = true; });
    }
    return Object.keys(t.days).length;
  }

  function lessonStatus(plan, i) {
    const t = trackState();
    const l = plan[i];
    if (t.completed[l.id]) return 'done';
    if (i === 0 || t.completed[plan[i - 1].id]) return 'current';
    return 'locked';
  }

  function nextLesson(plan) { return plan.find((l) => !trackState().completed[l.id]); }

  // ---------- Flashcards ----------
  function unlockedCardIds() { return Object.keys(state.cards).filter((id) => CARD_DEFS[id]); }
  function dueCardIds() {
    const t = today();
    return unlockedCardIds().filter((id) => state.cards[id].due <= t)
      .sort((a, b) => state.cards[a].due.localeCompare(state.cards[b].due));
  }
  async function unlockCards(lessonId) {
    const ids = Object.keys(CARD_DEFS).filter((id) => CARD_DEFS[id].lessonId === lessonId && !state.cards[id]);
    if (!ids.length) return 0;
    const template = await invoke('srs_new_card');
    ids.forEach((id) => { state.cards[id] = { ...template }; });
    return ids.length;
  }

  // ---------- Dias de estudo ----------
  function logActivity(kind) {
    const d = today();
    const day = state.studyDays[d] || { lessons: 0, reviews: 0, quizzes: 0, reads: 0, done: false };
    day[kind] = (day[kind] || 0) + 1;
    const tr = trackState();
    if (tr) { studiedDaysCount(tr); tr.days[d] = true; } // dia conta para a trilha ativa
    const wasDone = day.done;
    day.done = day.lessons >= 1 || day.reviews >= 10 || (day.reviews >= 1 && dueCardIds().length === 0);
    state.studyDays[d] = day;
    save();
    if (!wasDone && day.done) toast('✅ Dia de estudos cumprido! Marcado no calendário.');
  }
  function lastStudyDate() {
    const days = Object.keys(state.studyDays).filter((d) => hasActivity(state.studyDays[d])).sort();
    return days[days.length - 1] || null;
  }
  function daysIdle() {
    const last = lastStudyDate();
    if (!last) {
      const start = trackState()?.startDate;
      return start ? diffDays(start, today()) : 0;
    }
    return diffDays(last, today());
  }
  function streaks() {
    const done = new Set(Object.keys(state.studyDays).filter((d) => state.studyDays[d].done));
    let cur = 0;
    let d = done.has(today()) ? today() : addDays(today(), -1);
    while (done.has(d)) { cur++; d = addDays(d, -1); }
    let best = 0, run = 0, prev = null;
    [...done].sort().forEach((x) => { run = prev && diffDays(prev, x) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = x; });
    return { cur, best, total: done.size };
  }

  // Notificações e lembretes ficam no Rust (src-tauri/src/reminders.rs).

  // ---------- Roteamento ----------
  let route = { view: 'home', params: {} };
  let quiz = null;     // sessão de questionário
  let review = null;   // sessão de flashcards
  let ob = null;       // estado do onboarding
  let calMonth = null; // mês exibido no calendário

  function go(view, params = {}) {
    route = { view, params };
    render();
    window.scrollTo(0, 0);
  }

  function render() {
    if (ob || !state.profile || !state.activeTrack || !trackState()) {
      if (!ob) ob = { step: state.profile ? 2 : 1, name: state.profile?.name || '', github: state.profile?.github || null };
      $top.innerHTML = '';
      return renderOnboarding();
    }
    renderTopbar();
    const views = { home: renderHome, plan: renderPlan, lesson: renderLesson, quiz: renderQuiz, flashcards: renderFlashcards, review: renderReview, calendar: renderCalendar, profile: renderProfile };
    (views[route.view] || renderHome)();
  }

  function renderTopbar() {
    if (!state.profile || !trackState()) return;
    const due = dueCardIds().length;
    const p = state.profile;
    const item = (v, label, extra = '') => `<button data-go="${v}" class="${route.view === v || (v === 'plan' && ['lesson', 'quiz'].includes(route.view)) || (v === 'flashcards' && route.view === 'review') ? 'active' : ''}">${label}${extra}</button>`;
    $top.innerHTML = `
      <div class="logo" data-go="home"><span class="br">{</span> Cofre <span class="accent">&amp;</span> Nuvem <span class="br">}</span></div>
      <nav class="nav">
        ${item('home', 'Início')}
        ${item('plan', 'Plano de estudos')}
        ${item('flashcards', 'Flashcards', due ? `<span class="badge">${due}</span>` : '')}
        ${item('calendar', 'Calendário')}
      </nav>
      <div class="row" style="gap:10px;flex-wrap:nowrap">
        <div class="track-switch" title="Alternar trilha">${Object.values(TRACKS).map((tr) => `<button class="${tr.id === state.activeTrack ? 'on' : ''}" data-action="toggle-track" data-track="${tr.id}" title="${state.tracks[tr.id] ? `Ir para ${tr.name}` : `Começar a trilha de ${tr.name}`}">${tr.icon} ${tr.name}${state.tracks[tr.id] || tr.id === state.activeTrack ? '' : ' <span class="new">novo</span>'}</button>`).join('')}</div>
        <div class="user-chip" data-go="profile">${avatarHtml(p)} <span>${esc(p.github?.login || p.name)}</span></div></div>`;
  }

  function avatarHtml(p, cls = '') {
    if (p?.github?.avatar_url) return `<img class="avatar ${cls}" src="${esc(p.github.avatar_url)}" alt="">`;
    const initial = (p?.name || '?').trim().charAt(0).toUpperCase();
    return `<span class="avatar ${cls}">${esc(initial)}</span>`;
  }

  // ---------- Onboarding ----------
  function renderOnboarding() {
    const steps = `<div class="steps">${[1, 2, 3, 4].map((s) => `<span class="${s <= ob.step ? 'on' : ''}"></span>`).join('')}</div>`;
    let html = '';
    if (ob.step === 1) {
      html = `
        <div class="hero"><h1>Bem-vindo ao <span style="color:var(--yellow)">Cofre <span style="color:var(--green)">&amp;</span> Nuvem</span></h1>
        <p>Aprenda DevOps ou Cibersegurança com um plano guiado, questionários de entrevista e flashcards.</p></div>
        ${steps}
        <div class="narrow panel">
          <h2>Como devemos te chamar?</h2>
          <p class="muted">Associe sua conta do GitHub (opcional) — usamos seu perfil público para exibir foto e nome. Ou simplesmente digite seu nome.</p>
          <label class="field"><span>Usuário do GitHub</span>
            <div class="row" style="flex-wrap:nowrap"><input type="text" id="gh-user" placeholder="ex.: octocat" value="${esc(ob.github?.login || '')}"><button class="btn" data-action="gh-lookup">Buscar</button></div>
          </label>
          <div id="gh-result">${ob.github ? ghPreview(ob.github) : ''}</div>
          <div class="divider">ou</div>
          <label class="field"><span>Seu nome</span><input type="text" id="ob-name" placeholder="Digite seu nome" value="${esc(ob.github ? '' : ob.name)}"></label>
          <button class="btn primary block lg" data-action="ob-identity">Continuar</button>
        </div>`;
    } else if (ob.step === 2) {
      html = `
        <div class="hero"><h1>Escolha sua trilha</h1><p>Você poderá trocar depois — o progresso de cada trilha fica salvo.</p></div>
        ${steps}
        <div class="narrow grid-2">
          ${Object.values(TRACKS).map((t) => `
            <button class="choice" data-action="ob-track" data-track="${t.id}">
              <span class="ico">${t.icon}</span><h3>${t.name}</h3><p>${esc(t.desc)}</p>
              <span class="tag">${t.lessons.length} lições · ${t.lessons.length * 4} perguntas de entrevista</span>
              ${state.tracks[t.id] ? '<span class="tag" style="display:block">✔ progresso salvo</span>' : ''}
            </button>`).join('')}
        </div>
        ${state.activeTrack ? '<p class="center mt"><button class="btn ghost" data-action="ob-cancel">Cancelar</button></p>' : ''}`;
    } else if (ob.step === 3) {
      html = `
        <div class="hero"><h1>Qual é a sua experiência?</h1><p>Vamos montar o plano de estudos ideal para você.</p></div>
        ${steps}
        <div class="narrow grid-2">
          <button class="choice" data-action="ob-level" data-level="beginner">
            <span class="ico">🌱</span><h3>Sou completamente iniciante</h3>
            <p>Nunca programei. Começo pelos fundamentos: internet, Linux, Git, Python, redes, Bash e SQL.</p>
            <span class="tag">Plano de 6 meses · ${CONTENT.fundamentos.length + TRACKS[ob.track].lessons.length} lições</span>
          </button>
          <button class="choice" data-action="ob-level" data-level="experienced">
            <span class="ico">💻</span><h3>Já sei programar</h3>
            <p>Já tenho base em programação e terminal. Vou direto ao conteúdo da trilha.</p>
            <span class="tag">Plano de 2 ou 3 meses · ${TRACKS[ob.track].lessons.length} lições</span>
          </button>
        </div>
        <p class="center mt">${ob.fromSwitch ? '' : '<button class="btn ghost" data-action="ob-back">← Voltar</button> '}${trackState() ? '<button class="btn ghost" data-action="ob-cancel">Cancelar</button>' : ''}</p>`;
    } else if (ob.step === 4) {
      html = `
        <div class="hero"><h1>Qual o seu ritmo?</h1><p>Cada pessoa aprende de um jeito. Escolha o que cabe na sua rotina.</p></div>
        ${steps}
        <div class="narrow grid-2">
          <button class="choice" data-action="ob-pace" data-pace="fast">
            <span class="ico">🚀</span><h3>Aprendo rápido</h3><p>Mais lições por semana. Ideal para quem tem bastante tempo livre.</p>
            <span class="tag">Plano de 2 meses (8 semanas)</span>
          </button>
          <button class="choice" data-action="ob-pace" data-pace="normal">
            <span class="ico">🐢</span><h3>Prefiro um ritmo tranquilo</h3><p>Mais tempo para ler, praticar e revisar cada assunto.</p>
            <span class="tag">Plano de 3 meses (12 semanas)</span>
          </button>
        </div>
        <p class="center mt"><button class="btn ghost" data-action="ob-back">← Voltar</button></p>`;
    }
    $app.innerHTML = `<div class="container">${html}</div>`;
  }

  function ghPreview(g) {
    return `<div class="gh-preview">${avatarHtml({ github: g }, 'lg')}
      <div><strong>${esc(g.name || g.login)}</strong> <span class="dim">@${esc(g.login)}</span><br>
      <span class="muted">${esc(g.bio || '')}</span><br><span class="dim">${g.public_repos} repositórios públicos</span></div></div>`;
  }

  async function githubLookup(username) {
    try { return await invoke('github_user', { username }); } catch (err) { throw new Error(String(err)); }
  }

  function startTrack(trackId, level, pace) {
    const weeks = level === 'beginner' ? PLAN_OPTIONS.beginner.weeks : PLAN_OPTIONS[pace].weeks;
    state.tracks[trackId] = { level, pace: level === 'beginner' ? 'beginner' : pace, weeks, startDate: today(), completed: {}, read: {}, days: {} };
    state.activeTrack = trackId;
    if (!state.profile) state.profile = { name: ob.name, github: ob.github };
    save();
    ob = null;
    go('home');
    toast(`Plano de ${PLAN_OPTIONS[level === 'beginner' ? 'beginner' : pace].label} criado. Bons estudos!`);
  }

  // ---------- Início ----------
  function renderHome() {
    const t = trackState();
    const plan = buildPlan();
    const done = plan.filter((l) => t.completed[l.id]).length;
    const pct = Math.round((done / plan.length) * 100);
    const due = dueCardIds().length;
    const idle = daysIdle();
    const s = streaks();
    const nxt = nextLesson(plan);
    const studied = studiedDaysCount(t);
    const totalDays = t.weeks * 7;
    const endDate = plan.length ? plan[plan.length - 1].dueDate : null;
    const name = state.profile.github?.name || state.profile.name || state.profile.github?.login;
    const tr = TRACKS[state.activeTrack];

    const alerts = [];
    if (due > 0) alerts.push(`<div class="alert warn"><span class="ico">📚</span><div class="txt"><strong>Você tem ${plural(due, 'flashcard', 'flashcards')} para revisar hoje.</strong><br><span class="muted">Revisar no dia certo é o que fixa o conteúdo na memória.</span></div><button class="btn primary" data-action="start-review">Revisar agora</button></div>`);
    if (idle >= 2) alerts.push(`<div class="alert danger"><span class="ico">⏰</span><div class="txt"><strong>Faz ${idle} dias que você não estuda.</strong><br><span class="muted">Que tal retomar com uma lição curta ou alguns flashcards?</span></div></div>`);
    if (nxt && nxt.over > 0) alerts.push(`<div class="alert info"><span class="ico">📅</span><div class="txt">Esta lição já passou ${plural(nxt.over, 'dia de estudo', 'dias de estudo')} do previsto. Sem pressa: o importante é a constância, as próximas datas já foram reajustadas.</div></div>`);
    if (done === plan.length) alerts.push(`<div class="alert success"><span class="ico">🏆</span><div class="txt"><strong>Parabéns! Você concluiu a trilha de ${tr.name}.</strong> Continue revisando os flashcards para não esquecer.</div></div>`);

    $app.innerHTML = `<div class="container">
      <div class="row mb">${avatarHtml(state.profile, 'lg')}
        <div><h1 style="margin:0">Olá, ${esc(name)}!</h1>
        <div class="muted">${tr.icon} Trilha de ${tr.name} · plano de ${PLAN_OPTIONS[t.pace].label} · ${studied ? `${plural(studied, 'dia estudado', 'dias estudados')} de ~${totalDays} previstos` : 'ainda não começou'}</div></div></div>
      ${alerts.join('')}
      <div class="grid-4 mb">
        <div class="stat"><div class="num">${pct}%</div><div class="lbl">da trilha concluída</div></div>
        <div class="stat"><div class="num">🔥 ${s.cur}</div><div class="lbl">dias seguidos (recorde: ${s.best})</div></div>
        <div class="stat"><div class="num">${due}</div><div class="lbl">flashcards para hoje</div></div>
        <div class="stat"><div class="num">${s.total}</div><div class="lbl">dias de estudo cumpridos</div></div>
      </div>
      <div class="panel">
        <div class="row"><h3 style="margin:0">Progresso</h3><span class="spacer"></span><span class="dim">${done}/${plan.length} lições · ${done === plan.length ? 'trilha concluída' : endDate ? `previsão de término: ${fmtDate(endDate)}` : 'a previsão aparece no seu primeiro dia de estudo'}</span></div>
        <div class="progress mt-s"><div style="width:${pct}%"></div></div>
      </div>
      ${nxt ? `<div class="panel">
        <span class="dim mono">PRÓXIMA LIÇÃO · ${plural(nxt.budget, 'DIA', 'DIAS').toUpperCase()} DE ESTUDO PREVISTOS</span>
        <h2 class="mt-s">${esc(nxt.title)}</h2>
        <p class="muted">${esc(nxt.summary)}</p>
        <div class="row"><button class="btn primary lg" data-action="open-lesson" data-id="${nxt.id}">${t.read && nxt.articles.some((a) => t.read[a.url]) ? 'Continuar lição' : 'Começar lição'} →</button>
        <span class="dim">${nxt.dueDate ? `Previsão: ${fmtDate(nxt.dueDate)} <span title="Recalculada todo dia: só os dias em que você estuda contam.">ⓘ</span>` : 'A previsão começa a contar no seu primeiro dia de estudo.'}</span></div>
      </div>` : ''}
    </div>`;
  }

  // ---------- Plano ----------
  function renderPlan() {
    const t = trackState();
    const plan = buildPlan();
    const tr = TRACKS[state.activeTrack];
    const sections = [];
    if (t.level === 'beginner') sections.push({ id: 'fundamentos', title: 'Fundamentos de programação e infraestrutura', icon: '🌱' });
    sections.push({ id: state.activeTrack, title: `Trilha de ${tr.name}`, icon: tr.icon });

    const rows = (sec) => plan.filter((l) => l.section === sec.id).map((l) => {
      const st = lessonStatus(plan, l.index);
      const weekLbl = plural(l.budget, 'dia de estudo', 'dias de estudo');
      let pill = l.dueDate ? `<span class="pill" title="Previsão recalculada conforme você estuda">~${fmtShort(l.dueDate)}</span>` : '';
      if (st === 'done') pill = `<span class="pill ok">${t.completed[l.id].score}% ✔</span>`;
      else if (l.over > 0) pill = `<span class="pill late" title="Dias de estudo além do previsto">+${l.over} ${l.over === 1 ? 'dia' : 'dias'}</span>`;
      return `<div class="lesson-row ${st === 'locked' ? 'locked' : ''}" ${st === 'locked' ? 'data-action="locked"' : `data-action="open-lesson" data-id="${l.id}"`}>
        <span class="check ${st === 'done' ? 'done' : st === 'current' ? 'current' : ''}">${st === 'done' ? '✓' : st === 'locked' ? '🔒' : ''}</span>
        <div class="t">${esc(l.title)}<small>${weekLbl} · ${l.articles.length} artigos · ${l.quiz.length} perguntas</small></div>
        ${pill}</div>`;
    }).join('');

    $app.innerHTML = `<div class="container">
      <h1>Plano de estudos</h1>
      <p class="muted">${tr.icon} ${tr.name} · ${t.level === 'beginner' ? 'iniciante' : 'já programa'} · ${PLAN_OPTIONS[t.pace].label} (${t.weeks} semanas) · início em ${fmtDate(t.startDate)}</p>
      <div class="alert info"><span class="ico">🗓️</span><div class="txt">As datas são <strong>previsões</strong> e só avançam nos dias em que você estuda (ler um artigo, fazer um questionário ou revisar flashcards). Se você não estudar hoje, elas se reajustam sozinhas, então nada fica "atrasado" por causa de uma pausa.</div></div>
      ${sections.map((sec) => {
        const ls = plan.filter((l) => l.section === sec.id);
        const d = ls.filter((l) => t.completed[l.id]).length;
        return `<div class="block"><div class="block-head"><span style="font-size:1.6rem">${sec.icon}</span><h2>${esc(sec.title)}</h2><span class="spacer"></span><span class="dim mono">${d}/${ls.length}</span></div>${rows(sec)}</div>`;
      }).join('')}
    </div>`;
  }

  // ---------- Lição ----------
  function renderLesson() {
    const plan = buildPlan();
    const l = plan.find((x) => x.id === route.params.id);
    if (!l) return go('plan');
    const t = trackState();
    t.read = t.read || {};
    const allRead = l.articles.every((a) => t.read[a.url]);
    const done = t.completed[l.id];
    $app.innerHTML = `<div class="container narrow">
      <div class="breadcrumb"><a data-go="plan">Plano de estudos</a> › Lição ${l.index + 1}</div>
      <h1>${esc(l.title)}</h1>
      ${done ? `<div class="alert success"><span class="ico">✅</span><div class="txt">Lição concluída em ${fmtDate(done.date)} com ${done.score}% de acerto. Os flashcards dela já estão no seu baralho.</div></div>` : ''}
      <div class="panel"><p>${esc(l.summary)}</p><h3>Objetivos</h3><ul class="objectives">${l.objectives.map((o) => `<li>${esc(o)}</li>`).join('')}</ul></div>
      <div class="panel">
        <h3>📖 Leituras</h3>
        <p class="muted">Leia cada artigo (abre no seu navegador) e marque como lido.</p>
        ${l.articles.map((a, i) => `<div class="article ${t.read[a.url] ? 'read' : ''}">
          <span class="pill lang">${a.lang}</span>
          <div class="a-title"><a data-action="open-link" data-url="${esc(a.url)}">${esc(a.title)} ↗</a><small>${esc(a.url)}</small></div>
          <label class="toggle-read"><input type="checkbox" data-action="toggle-read" data-url="${esc(a.url)}" ${t.read[a.url] ? 'checked' : ''}> lido</label>
        </div>`).join('')}
      </div>
      <div class="panel"><h3>🛠️ Prática</h3><div class="practice">${esc(l.practice)}</div></div>
      <div class="panel center">
        <h3>📝 Questionário de entrevista</h3>
        <p class="muted">${l.quiz.length} perguntas que costumam cair em entrevistas de emprego. Acerte pelo menos ${Math.round(PASS_SCORE * 100)}% para concluir a lição e liberar ${l.cards.length + l.quiz.length} flashcards.</p>
        <button class="btn primary lg" data-action="start-quiz" data-id="${l.id}" ${allRead ? '' : 'disabled'}>${done ? 'Refazer questionário' : 'Fazer questionário'}</button>
        ${allRead ? '' : '<p class="dim mt-s">Marque todos os artigos como lidos para liberar o questionário.</p>'}
      </div>
    </div>`;
  }

  // ---------- Questionário ----------
  function startQuiz(id) {
    const l = ALL_LESSONS[id];
    quiz = {
      lessonId: id, idx: 0, correct: 0, selected: null, checked: false, finished: false,
      order: l.quiz.map((q) => shuffle(q.options.map((_, i) => i))),
    };
    go('quiz');
  }

  function renderQuiz() {
    if (!quiz) return go('plan');
    const l = ALL_LESSONS[quiz.lessonId];
    if (quiz.finished) {
      const score = Math.round((quiz.correct / l.quiz.length) * 100);
      const passed = score >= PASS_SCORE * 100;
      $app.innerHTML = `<div class="container narrow center">
        <div class="panel">
          <div class="score-big" style="color:${passed ? 'var(--green)' : 'var(--red)'}">${score}%</div>
          <h2>${passed ? 'Lição concluída! 🎉' : 'Quase lá!'}</h2>
          <p class="muted">Você acertou ${quiz.correct} de ${l.quiz.length} perguntas.</p>
          ${passed ? `<p>${quiz.newCards ? `<strong>${quiz.newCards} novos flashcards</strong> foram adicionados ao seu baralho e já podem ser revisados hoje.` : 'Seus flashcards desta lição continuam no baralho.'}</p>`
            : `<p class="muted">É preciso ${Math.round(PASS_SCORE * 100)}% para concluir. Releia os artigos e tente novamente.</p>`}
          <div class="row" style="justify-content:center">
            ${passed ? `<button class="btn primary" data-go="plan">Voltar ao plano</button><button class="btn" data-action="start-review">Revisar flashcards</button>`
              : `<button class="btn primary" data-action="start-quiz" data-id="${l.id}">Tentar novamente</button><button class="btn" data-action="open-lesson" data-id="${l.id}">Voltar à lição</button>`}
          </div>
        </div></div>`;
      return;
    }
    const q = l.quiz[quiz.idx];
    const order = quiz.order[quiz.idx];
    const letters = 'ABCD';
    const optHtml = order.map((oi, pos) => {
      let cls = '';
      if (quiz.checked) { if (oi === q.answer) cls = 'correct'; else if (oi === quiz.selected) cls = 'wrong'; }
      else if (oi === quiz.selected) cls = 'selected';
      return `<button class="option ${cls}" data-action="quiz-select" data-opt="${oi}" ${quiz.checked ? 'disabled' : ''}><span class="k">${letters[pos]}</span>${esc(q.options[oi])}</button>`;
    }).join('');
    const ok = quiz.selected === q.answer;
    $app.innerHTML = `<div class="container narrow">
      <div class="breadcrumb"><a data-action="open-lesson" data-id="${l.id}">${esc(l.title)}</a> › Questionário</div>
      <div class="row mb"><span class="mono dim">Pergunta ${quiz.idx + 1} de ${l.quiz.length}</span><span class="spacer"></span><div class="progress" style="width:240px"><div style="width:${(quiz.idx / l.quiz.length) * 100}%"></div></div></div>
      <div class="panel">
        ${companyTag(q.company)}
        <div class="quiz-q">${esc(q.q)}</div>
        ${optHtml}
        ${quiz.checked ? `<div class="feedback ${ok ? 'ok' : 'bad'}"><strong>${ok ? '✔ Correto!' : '✘ Não foi dessa vez.'}</strong><br>${esc(q.explain)}</div>` : ''}
        <div class="row" style="justify-content:flex-end">
          ${quiz.checked ? `<button class="btn primary" data-action="quiz-next">${quiz.idx + 1 < l.quiz.length ? 'Próxima pergunta →' : 'Ver resultado'}</button>`
            : `<button class="btn primary" data-action="quiz-check" ${quiz.selected === null ? 'disabled' : ''}>Verificar resposta</button>`}
        </div>
      </div>
      <p class="dim center">Atalhos: <span class="kbd">1</span>–<span class="kbd">4</span> escolher · <span class="kbd">Enter</span> confirmar</p>
    </div>`;
  }

  function companyTag(company) {
    return company
      ? `<span class="company">🏢 ${esc(company)}</span>`
      : `<span class="company generic">💼 Pergunta frequente em entrevistas</span>`;
  }

  async function finishQuiz() {
    const l = ALL_LESSONS[quiz.lessonId];
    const score = Math.round((quiz.correct / l.quiz.length) * 100);
    quiz.finished = true;
    logActivity('quizzes');
    if (score >= PASS_SCORE * 100) {
      const t = trackState();
      const first = !t.completed[l.id];
      const prev = t.completed[l.id]?.score || 0;
      t.completed[l.id] = { date: first ? today() : t.completed[l.id].date, score: Math.max(prev, score) };
      quiz.newCards = await unlockCards(l.id);
      save();
      if (first) logActivity('lessons');
    }
    save();
  }

  // ---------- Flashcards ----------
  function renderFlashcards() {
    const plan = buildPlan();
    const due = dueCardIds();
    const unlocked = unlockedCardIds();
    const newToday = unlocked.filter((id) => state.cards[id].reps === 0 && state.cards[id].due <= today()).length;
    // agrupa por lição (inclui lições de outras trilhas já estudadas)
    const lessonIds = [...new Set(unlocked.map((id) => CARD_DEFS[id].lessonId))];
    const order = (id) => { const i = plan.findIndex((l) => l.id === id); return i < 0 ? 999 : i; };
    lessonIds.sort((a, b) => order(a) - order(b));
    const nextDue = unlocked.map((id) => state.cards[id].due).filter((d) => d > today()).sort()[0];

    $app.innerHTML = `<div class="container">
      <h1>Flashcards</h1>
      <p class="muted">Repetição espaçada: cada cartão volta no momento certo, com base em quão bem você lembrou. Os cartões são liberados ao concluir cada lição e incluem conceitos e perguntas de entrevista.</p>
      <div class="grid-3 mb">
        <div class="stat"><div class="num">${due.length}</div><div class="lbl">para revisar hoje</div></div>
        <div class="stat"><div class="num" style="color:var(--blue)">${newToday}</div><div class="lbl">novos (nunca vistos)</div></div>
        <div class="stat"><div class="num" style="color:var(--muted)">${unlocked.length}</div><div class="lbl">cartões no baralho</div></div>
      </div>
      ${unlocked.length === 0 ? `<div class="panel empty"><span class="big">🗂️</span>Nenhum flashcard ainda.<br>Conclua sua primeira lição para liberar os cartões.<p class="mt"><button class="btn primary" data-go="plan">Ir para o plano</button></p></div>` : `
      <div class="panel center">
        ${due.length ? `<h2>Hora de revisar!</h2><p class="muted">${plural(due.length, 'cartão está', 'cartões estão')} esperando por você.</p><button class="btn primary lg" data-action="start-review">Revisar agora (${due.length})</button>`
          : `<h2>Tudo em dia! 🎉</h2><p class="muted">Não há revisões pendentes hoje.${nextDue ? ` Próxima revisão: ${fmtDate(nextDue)}.` : ''}</p><button class="btn lg" data-action="free-review" data-lesson="">Revisão livre (todos os cartões)</button>`}
      </div>
      <div class="block mt"><div class="block-head"><h2>Baralhos por lição</h2><span class="spacer"></span><span class="dim" style="font-size:.85rem">Revisão livre não altera o agendamento</span></div>
        ${lessonIds.map((lid) => {
          const ids = unlocked.filter((id) => CARD_DEFS[id].lessonId === lid);
          const d = ids.filter((id) => state.cards[id].due <= today()).length;
          return `<div class="deck-row"><div class="t">${esc(ALL_LESSONS[lid].title)}<br><small class="dim">${ids.filter((i) => CARD_DEFS[i].type === 'concept').length} conceitos · ${ids.filter((i) => CARD_DEFS[i].type === 'interview').length} de entrevista</small></div>
            <span class="count due" title="Para hoje">${d}</span><span class="count dim" title="Total">${ids.length}</span>
            <button class="btn sm" data-action="free-review" data-lesson="${lid}">Rever</button></div>`;
        }).join('')}
      </div>`}
    </div>`;
  }

  function startReview(mode, lessonId) {
    let queue;
    if (mode === 'due') queue = dueCardIds();
    else queue = shuffle(unlockedCardIds().filter((id) => !lessonId || CARD_DEFS[id].lessonId === lessonId));
    if (!queue.length) { toast(mode === 'due' ? 'Nenhum flashcard pendente hoje!' : 'Nenhum cartão neste baralho.'); return; }
    review = { mode, queue, showBack: false, done: 0, total: queue.length, lessonId };
    go('review');
  }

  async function renderReview() {
    if (!review) return go('flashcards');
    if (!review.queue.length) {
      $app.innerHTML = `<div class="container narrow center"><div class="panel">
        <span style="font-size:3.5rem">🎉</span><h2>Sessão concluída!</h2>
        <p class="muted">Você revisou ${plural(review.done, 'cartão', 'cartões')}.${review.mode === 'due' ? ' Volte amanhã para as próximas revisões.' : ''}</p>
        <div class="row" style="justify-content:center"><button class="btn primary" data-go="flashcards">Voltar aos flashcards</button><button class="btn" data-go="home">Início</button></div>
      </div></div>`;
      return;
    }
    const id = review.queue[0];
    const def = CARD_DEFS[id];
    const card = state.cards[id];
    const backHtml = esc(def.back).replace(/\n/g, '<br>');
    const lbl = review.showBack && review.mode === 'due' ? await invoke('srs_labels', { card }) : [];
    if (review.queue[0] !== id) return; // a fila mudou enquanto calculava
    const rateBtns = review.mode === 'due'
      ? `<div class="rate-bar">
          <button class="btn r1" data-action="rate" data-r="1">Errei<small>${lbl[0]} · 1</small></button>
          <button class="btn r2" data-action="rate" data-r="2">Difícil<small>${lbl[1]} · 2</small></button>
          <button class="btn r3" data-action="rate" data-r="3">Bom<small>${lbl[2]} · 3</small></button>
          <button class="btn r4" data-action="rate" data-r="4">Fácil<small>${lbl[3]} · 4</small></button></div>`
      : `<div class="grid-2 mt"><button class="btn r1" data-action="free-rate" data-r="0">Errei (rever de novo) · 1</button><button class="btn r3" data-action="free-rate" data-r="1">Acertei · 2</button></div>`;
    $app.innerHTML = `<div class="container narrow">
      <div class="row mb"><a class="breadcrumb" data-go="flashcards" style="cursor:pointer;margin:0">← Flashcards</a><span class="spacer"></span>
        <span class="mono dim">${review.mode === 'due' ? 'Revisão do dia' : 'Revisão livre'} · restam ${review.queue.length}</span></div>
      <div class="flashcard">
        <div class="meta"><span>${def.type === 'interview' ? '💼 ENTREVISTA' : '💡 CONCEITO'}</span><span>${esc(ALL_LESSONS[def.lessonId].title)}</span></div>
        ${def.type === 'interview' ? companyTag(def.company) : ''}
        <div class="side">${esc(def.front)}</div>
        ${review.showBack ? `<div class="back">${backHtml}</div>` : ''}
      </div>
      ${review.showBack ? rateBtns : `<button class="btn primary block lg mt" data-action="show-back">Mostrar resposta <span class="kbd">espaço</span></button>`}
    </div>`;
  }

  let rating = false;
  async function rateCard(r) {
    if (rating || !review.showBack) return;
    rating = true;
    const id = review.queue[0];
    try { state.cards[id] = await invoke('srs_rate', { card: state.cards[id], rating: r }); } finally { rating = false; }
    review.queue.shift();
    if (r === 1) review.queue.push(id); // volta para o fim da fila nesta sessão
    review.done++;
    review.showBack = false;
    save();
    logActivity('reviews');
    render();
  }

  function freeRate(ok) {
    const id = review.queue.shift();
    if (!ok) review.queue.push(id);
    review.done++;
    review.showBack = false;
    render();
  }

  // ---------- Calendário ----------
  function renderCalendar() {
    const now = parse(today());
    if (!calMonth) calMonth = { y: now.getFullYear(), m: now.getMonth() };
    const { y, m } = calMonth;
    const first = new Date(y, m, 1);
    const startOffset = first.getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const plan = buildPlan();
    const t = trackState();
    const dueDates = new Set(plan.filter((l) => l.dueDate).map((l) => l.dueDate));
    const cells = [];
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
    for (let i = 0; i < totalCells; i++) {
      const d = new Date(y, m, 1 - startOffset + i);
      const ds = dateStr(d);
      const info = state.studyDays[ds];
      const cls = ['cal-day'];
      if (d.getMonth() !== m) cls.push('out');
      if (ds === today()) cls.push('today');
      if (info?.done) cls.push('done'); else if (hasActivity(info)) cls.push('partial');
      if (dueDates.has(ds)) cls.push('lesson-due');
      const mini = info ? [info.lessons ? `${info.lessons}L` : '', info.reviews ? `${info.reviews}F` : ''].filter(Boolean).join(' ') : '';
      cells.push(`<div class="${cls.join(' ')}" title="${info ? `${info.lessons || 0} lição(ões), ${info.reviews || 0} revisão(ões), ${info.quizzes || 0} questionário(s)` : ''}">${d.getDate()}${info?.done ? '<span class="mark">✅</span>' : ''}${mini ? `<span class="mini">${mini}</span>` : ''}</div>`);
    }
    const s = streaks();
    const monthDone = Object.keys(state.studyDays).filter((d) => d.startsWith(`${y}-${String(m + 1).padStart(2, '0')}`) && state.studyDays[d].done).length;
    $app.innerHTML = `<div class="container">
      <h1>Calendário de estudos</h1>
      <p class="muted">Um dia é marcado como <strong>cumprido</strong> quando você conclui uma lição, revisa 10 flashcards ou zera as revisões pendentes do dia.</p>
      <div class="grid-4 mb">
        <div class="stat"><div class="num">🔥 ${s.cur}</div><div class="lbl">sequência atual</div></div>
        <div class="stat"><div class="num">${s.best}</div><div class="lbl">maior sequência</div></div>
        <div class="stat"><div class="num">${monthDone}</div><div class="lbl">dias cumpridos neste mês</div></div>
        <div class="stat"><div class="num">${s.total}</div><div class="lbl">dias cumpridos no total</div></div>
      </div>
      <div class="panel">
        <div class="cal-head"><button class="btn sm" data-action="cal-prev">← Anterior</button><h2 style="margin:0;text-transform:capitalize">${MONTHS[m]} ${y}</h2><button class="btn sm" data-action="cal-next">Próximo →</button></div>
        <div class="cal-grid">${['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((d) => `<div class="cal-dow">${d}</div>`).join('')}${cells.join('')}</div>
        <div class="legend"><span class="l-done">dia cumprido</span><span class="l-partial">estudou um pouco</span><span class="l-today">hoje</span><span class="l-due">previsão de término de lição</span><span class="dim">L = lições · F = flashcards</span></div>
      </div>
    </div>`;
  }

  // ---------- Perfil ----------
  async function renderProfile() {
    const p = state.profile;
    const t = trackState();
    $app.innerHTML = `<div class="container narrow">
      <h1>Perfil e configurações</h1>
      <div class="panel">
        <div class="row">${avatarHtml(p, 'lg')}<div><h2 style="margin:0">${esc(p.github?.name || p.name || p.github?.login)}</h2>
          ${p.github ? `<span class="muted">GitHub: <a data-action="open-link" data-url="${esc(p.github.html_url)}" style="cursor:pointer">@${esc(p.github.login)} ↗</a> · ${p.github.public_repos} repositórios</span>` : '<span class="dim">Conta do GitHub não associada</span>'}</div></div>
        <div class="mt">
          ${p.github ? `<div class="row"><button class="btn sm" data-action="gh-refresh">Atualizar dados do GitHub</button><button class="btn sm ghost" data-action="gh-unlink">Desassociar GitHub</button></div>`
            : `<label class="field"><span>Associar conta do GitHub</span><div class="row" style="flex-wrap:nowrap"><input type="text" id="gh-user" placeholder="seu usuário do GitHub"><button class="btn" data-action="gh-link">Associar</button></div></label>`}
          <label class="field mt"><span>Nome de exibição</span><div class="row" style="flex-wrap:nowrap"><input type="text" id="p-name" value="${esc(p.name || '')}" placeholder="Seu nome"><button class="btn" data-action="save-name">Salvar</button></div></label>
        </div>
      </div>
      <div class="panel">
        <h3>Trilha atual</h3>
        <p>${TRACKS[state.activeTrack].icon} <strong>${TRACKS[state.activeTrack].name}</strong> — ${t.level === 'beginner' ? 'iniciante' : 'já programa'}, plano de ${PLAN_OPTIONS[t.pace].label}, iniciado em ${fmtDate(t.startDate)}.</p>
        <div class="row"><button class="btn" data-action="switch-track">Trocar de trilha</button><button class="btn ghost" data-action="reset-track">Refazer plano desta trilha</button></div>
      </div>
      <div class="panel">
        <h3>Notificações e sistema</h3>
        <label class="switch"><div>Lembretes na área de trabalho<small>Avisa quando há flashcards para hoje e quando você fica 2+ dias sem estudar.</small></div><input type="checkbox" data-action="set-notif" ${state.settings.notifications ? 'checked' : ''}></label>
        <label class="switch"><div>Continuar rodando na bandeja ao fechar<small>Necessário para receber lembretes com a janela fechada.</small></div><input type="checkbox" data-action="set-tray" ${state.settings.minimizeToTray ? 'checked' : ''}></label>
        <label class="switch"><div>Iniciar junto com o computador<small>Abre minimizado na bandeja e verifica suas revisões.</small></div><input type="checkbox" id="autostart" data-action="set-autostart"></label>
        <div class="mt-s"><button class="btn sm" data-action="test-notif">Testar notificação</button></div>
      </div>
      <div class="panel">
        <h3>Sobre as perguntas de entrevista</h3>
        <p class="muted" style="font-size:.92rem">As perguntas foram selecionadas entre as mais recorrentes em entrevistas técnicas de DevOps/SRE e Segurança. Quando uma empresa é indicada, ela se baseia em relatos públicos de candidatos (ex.: Glassdoor, blogs e guias de preparação) — processos seletivos mudam com o tempo, então trate como referência, não como garantia.</p>
      </div>
      <div class="panel"><h3>Zona de perigo</h3><button class="btn danger" data-action="reset-all">Apagar todos os dados</button></div>
    </div>`;
    document.getElementById('autostart').checked = await invoke('get_autostart');
  }

  // ---------- Eventos ----------
  document.addEventListener('click', async (e) => {
    const goEl = e.target.closest('[data-go]');
    if (goEl) { go(goEl.dataset.go); return; }
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    const t = trackState();

    switch (a) {
      // onboarding
      case 'gh-lookup': {
        const box = document.getElementById('gh-result');
        box.innerHTML = '<p class="dim">Buscando...</p>';
        try { ob.github = await githubLookup(document.getElementById('gh-user').value); box.innerHTML = ghPreview(ob.github); }
        catch (err) { ob.github = null; box.innerHTML = `<p style="color:var(--red)">${esc(err.message)}</p>`; }
        break;
      }
      case 'ob-identity': {
        const name = document.getElementById('ob-name').value.trim();
        const ghInput = document.getElementById('gh-user').value.trim();
        if (ghInput && (!ob.github || ob.github.login.toLowerCase() !== ghInput.replace(/^@/, '').toLowerCase())) {
          try { ob.github = await githubLookup(ghInput); } catch (err) { toast(err.message); return; }
        }
        if (!ob.github && !name) { toast('Digite seu nome ou associe sua conta do GitHub.'); return; }
        ob.name = name || ob.github?.name || ob.github?.login;
        state.profile = { name: ob.name, github: ob.github };
        save();
        ob.step = 2; renderOnboarding();
        break;
      }
      case 'ob-track': {
        ob.track = el.dataset.track;
        if (state.tracks[ob.track]) { state.activeTrack = ob.track; save(); ob = null; go('home'); toast(`Trilha de ${TRACKS[state.activeTrack].name} retomada.`); return; }
        ob.step = 3; renderOnboarding();
        break;
      }
      case 'ob-level':
        if (el.dataset.level === 'beginner') startTrack(ob.track, 'beginner');
        else { ob.step = 4; renderOnboarding(); }
        break;
      case 'ob-pace': startTrack(ob.track, 'experienced', el.dataset.pace); break;
      case 'ob-back': ob.step -= 1; renderOnboarding(); break;
      case 'ob-cancel': ob = null; go('home'); break;

      // lições
      case 'open-lesson': go('lesson', { id: el.dataset.id }); break;
      case 'locked': toast('🔒 Conclua a lição anterior para desbloquear esta.'); break;
      case 'open-link': e.preventDefault(); invoke('open_link', { url: el.dataset.url }).catch((err) => toast(String(err))); break;
      case 'toggle-read':
        t.read = t.read || {};
        t.read[el.dataset.url] = el.checked;
        save();
        if (el.checked) logActivity('reads');
        renderLesson();
        break;

      // questionário
      case 'start-quiz': startQuiz(el.dataset.id); break;
      case 'quiz-select': quiz.selected = Number(el.dataset.opt); renderQuiz(); break;
      case 'quiz-check': quizCheck(); break;
      case 'quiz-next': quizNext(); break;

      // flashcards
      case 'start-review': startReview('due'); break;
      case 'free-review': startReview('free', el.dataset.lesson || null); break;
      case 'show-back': review.showBack = true; renderReview(); break;
      case 'rate': rateCard(Number(el.dataset.r)); break;
      case 'free-rate': freeRate(el.dataset.r === '1'); break;

      // calendário
      case 'cal-prev': calMonth.m--; if (calMonth.m < 0) { calMonth.m = 11; calMonth.y--; } renderCalendar(); break;
      case 'cal-next': calMonth.m++; if (calMonth.m > 11) { calMonth.m = 0; calMonth.y++; } renderCalendar(); break;

      // perfil
      case 'gh-link':
      case 'gh-refresh': {
        const user = a === 'gh-link' ? document.getElementById('gh-user').value : state.profile.github.login;
        try {
          state.profile.github = await githubLookup(user);
          save(); renderTopbar(); renderProfile(); toast('Conta do GitHub associada!');
        } catch (err) { toast(err.message); }
        break;
      }
      case 'gh-unlink':
        if (!state.profile.name) state.profile.name = state.profile.github.name || state.profile.github.login;
        state.profile.github = null; save(); renderTopbar(); renderProfile();
        break;
      case 'save-name': {
        const n = document.getElementById('p-name').value.trim();
        if (!n) { toast('O nome não pode ficar vazio.'); return; }
        state.profile.name = n; save(); renderTopbar(); toast('Nome salvo.');
        break;
      }
      case 'toggle-track': {
        const id = el.dataset.track;
        if (id === state.activeTrack) break;
        if (state.tracks[id]) {
          state.activeTrack = id; save(); calMonth = null; go(['lesson', 'quiz'].includes(route.view) ? 'plan' : route.view === 'review' ? 'flashcards' : route.view);
          toast(`${TRACKS[id].icon} Trilha de ${TRACKS[id].name} — seu progresso foi mantido.`);
        } else {
          ob = { step: 3, track: id, name: state.profile.name, github: state.profile.github, fromSwitch: true };
          render();
        }
        break;
      }
      case 'switch-track': ob = { step: 2, name: state.profile.name, github: state.profile.github }; $top.innerHTML = ''; renderOnboarding(); break;
      case 'reset-track':
        if (confirm('Refazer o plano desta trilha? O progresso das lições será zerado (os flashcards são mantidos).')) {
          const id = state.activeTrack;
          delete state.tracks[id];
          ob = { step: 3, track: id, name: state.profile.name, github: state.profile.github };
          save(); $top.innerHTML = ''; renderOnboarding();
        }
        break;
      case 'set-notif': state.settings.notifications = el.checked; save(); break;
      case 'set-tray': state.settings.minimizeToTray = el.checked; save(); break;
      case 'set-autostart': {
        const v = await invoke('set_autostart', { enabled: el.checked });
        el.checked = !!v;
        toast(v ? 'O Cofre & Nuvem vai iniciar com o computador.' : 'Início automático desativado.');
        break;
      }
      case 'test-notif': invoke('test_notification'); break;
      case 'reset-all':
        if (confirm('Apagar TODOS os dados (perfil, progresso, flashcards e calendário)? Isso não pode ser desfeito.')) {
          await invoke('reset_state'); state = defaultState(); ob = null; quiz = null; review = null; go('home');
        }
        break;
    }
  });

  function quizCheck() {
    if (quiz.selected === null || quiz.checked) return;
    quiz.checked = true;
    if (quiz.selected === ALL_LESSONS[quiz.lessonId].quiz[quiz.idx].answer) quiz.correct++;
    renderQuiz();
  }
  async function quizNext() {
    const l = ALL_LESSONS[quiz.lessonId];
    quiz.idx++; quiz.selected = null; quiz.checked = false;
    if (quiz.idx >= l.quiz.length) await finishQuiz();
    renderQuiz();
  }

  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') {
      if (e.key === 'Enter' && e.target.id === 'gh-user') document.querySelector('[data-action="gh-lookup"],[data-action="gh-link"]')?.click();
      return;
    }
    if (route.view === 'review' && review?.queue.length) {
      if (!review.showBack && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); review.showBack = true; renderReview(); return; }
      if (review.showBack) {
        if (review.mode === 'due' && ['1', '2', '3', '4'].includes(e.key)) rateCard(Number(e.key));
        if (review.mode === 'free' && ['1', '2'].includes(e.key)) freeRate(e.key === '2');
      }
    }
    if (route.view === 'quiz' && quiz && !quiz.finished) {
      const q = ALL_LESSONS[quiz.lessonId].quiz[quiz.idx];
      const n = Number(e.key);
      if (!quiz.checked && n >= 1 && n <= q.options.length) { quiz.selected = quiz.order[quiz.idx][n - 1]; renderQuiz(); }
      if (e.key === 'Enter') { e.preventDefault(); quiz.checked ? quizNext() : quizCheck(); }
    }
  });

  window.__TAURI__.event.listen('navigate', ({ payload: r }) => {
    if (!state.profile || !trackState()) return;
    if (r === 'flashcards' && dueCardIds().length) startReview('due');
    else go(r);
  });

  // ---------- Inicialização ----------
  (async () => {
    try {
      const loaded = await invoke('load_state');
      if (loaded.state) state = Object.assign(defaultState(), loaded.state);
      delete state.notified; // campo da versão antiga (lembretes agora ficam no Rust)
      // Lições concluídas ganham os flashcards que forem adicionados ao conteúdo depois
      for (const t of Object.values(state.tracks)) {
        for (const id of Object.keys(t.completed || {})) if (ALL_LESSONS[id]) await unlockCards(id);
      }
      if (loaded.state) save();
      render();
      if (loaded.imported) toast('📦 Seus dados da versão anterior (TrilhaTech) foram importados.');
    } catch (err) {
      $app.innerHTML = `<div class="container narrow panel"><h2>Não foi possível carregar seus dados</h2><p class="muted">${esc(String(err))}</p></div>`;
    }
  })();
  // Atualiza a interface ao virar o dia (badge de flashcards, banners)
  let lastDay = today();
  setInterval(() => { if (today() !== lastDay) { lastDay = today(); render(); } }, 60 * 1000);
})();
