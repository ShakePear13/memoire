/* Interface. Données stockées sur l'appareil (localStorage). Sauvegarde : export JSON via la feuille de partage. */
(function () {
  'use strict';
  var KEY = 'memoire.v1';
  var app = document.getElementById('app');
  var nav = document.getElementById('nav');
  var cards = Core.allCards(DATA), byId = {}, modById = {};
  cards.forEach(function (c) { byId[c.id] = c; });
  DATA.modules.forEach(function (m) { modById[m.id] = m; });

  var state = load();
  var S = null;        // séance en cours
  var timer = null;
  var tab = 'home';
  var resetOpen = false, backedUpNow = false;

  function today() { return Core.ymd(new Date()); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fresh() {
    var st = { v: 1, created: today(), niveau: 1, streak: 0, cards: {}, history: [], lastBackup: null, seeded: false };
    Core.seedState(st, DATA, today());
    return st;
  }
  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.v === 1 && s.cards) return s;
    } catch (e) { /* ignore */ }
    return fresh();
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* stockage indisponible */ } }
  if (navigator.storage && navigator.storage.persist) { try { navigator.storage.persist(); } catch (e) { /* ignore */ } }

  function show(html) { app.innerHTML = html; window.scrollTo(0, 0); }
  function dots(l) { return '●'.repeat(l) + '○'.repeat(5 - l); }
  function mm(sec) { sec = Math.max(0, sec); return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2); }

  /* ---------- navigation ---------- */
  function renderNav() {
    if (S) { nav.innerHTML = ''; return; }
    var items = [['home', '🏠', 'Accueil'], ['lib', '📚', 'Cartes'], ['prog', '📈', 'Bilan'], ['set', '⚙️', 'Réglages']];
    nav.innerHTML = items.map(function (i) {
      return '<button data-act="tab" data-arg="' + i[0] + '" class="' + (tab === i[0] ? 'on' : '') + '"><b>' + i[1] + '</b>' + i[2] + '</button>';
    }).join('');
  }
  function go(t) { tab = t; S = null; resetOpen = false; stopTimer(); renderNav(); ({ home: home, lib: library, prog: progress, set: settings })[t](); }

  /* ---------- accueil ---------- */
  function backupAge() {
    if (!state.lastBackup) return null;
    return Core.diffDays(state.lastBackup, today());
  }
  function needsBackup() {
    if (!state.history.length) return false;
    var a = backupAge();
    return a === null || a >= 7;
  }
  function home() {
    var t = today();
    var due = Core.dueIds(state, DATA, t).length;
    var last = state.history[state.history.length - 1];
    var banner = needsBackup()
      ? '<div class="banner"><b>Sauvegarde conseillée</b><br><span class="small">' +
        (state.lastBackup ? 'Dernière sauvegarde il y a ' + backupAge() + ' jours.' : 'Aucune sauvegarde pour l\'instant.') +
        ' Un tap, puis « Enregistrer dans Fichiers ».</span><button class="btn primary" data-act="backup">Sauvegarder maintenant</button></div>'
      : '';
    var mods = DATA.modules.map(function (m) {
      var intro = m.cartes.filter(function (c) { return state.cards[c.id]; }).length;
      return '<div class="card"><div class="row between"><h3>' + m.icone + ' ' + esc(m.nom) + '</h3><span class="muted small">' + intro + '/' + m.cartes.length + '</span></div>' +
        '<div class="bar"><i style="width:' + Math.round(100 * intro / m.cartes.length) + '%"></i></div></div>';
    }).join('');
    show('<div class="row between"><h1>Mémoire</h1><span class="pill">Niveau ' + state.niveau + '</span></div>' +
      '<p class="muted">Séance de 10 minutes : rappel, une notion, exercice, bilan.</p>' + banner +
      '<div class="stats"><div class="stat"><b>' + due + '</b><span>à réviser</span></div>' +
      '<div class="stat"><b>' + state.history.length + '</b><span>séances</span></div>' +
      '<div class="stat"><b>' + (last ? last.pct + ' %' : '–') + '</b><span>dernier score</span></div></div>' +
      '<button class="btn primary" data-act="start">Séance du jour</button>' + mods);
  }

  /* ---------- séance ---------- */
  function startTimer(sec) {
    stopTimer();
    S.deadline = Date.now() + sec * 1000; S.timeUp = false;
    tick();
    timer = setInterval(tick, 500);
  }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
  function tick() {
    if (!S || !S.deadline) return;
    var left = Math.ceil((S.deadline - Date.now()) / 1000);
    var el = document.getElementById('timer');
    if (left <= 0 && !S.timeUp) { S.timeUp = true; }
    if (el) { el.textContent = S.timeUp ? '⏱ 0:00' : mm(left); el.className = 'timer' + (S.timeUp ? ' up' : ''); }
  }

  function startSession() {
    var t = today();
    var plan = Core.buildSession(state, DATA, t);
    S = { plan: plan, date: t, niveau: state.niveau, results: [], phase: 'rappel', queue: [], i: 0, timeUp: false, deadline: null, newId: plan.neu, answered: false };
    renderNav();
    if (!plan.rappel.length) {
      infoScreen('1/4 · Rappel', 'Rien à rappeler aujourd\'hui', 'Aucune carte n\'est à réviser. On passe à la notion du jour.', 'Continuer', toNotion);
      return;
    }
    infoScreen('1/4 · Rappel (2 min)', plan.rappel.length + ' carte' + (plan.rappel.length > 1 ? 's' : '') + ' à rappeler',
      'Réponds de tête, sans aide, avant de voir la réponse. Les cartes de plusieurs thèmes sont mélangées exprès.', 'Commencer',
      function () { runPhase('rappel', plan.rappel, 120, toNotion); });
  }
  function infoScreen(chip, title, text, btn, fn) {
    S.onInfo = fn;
    show('<div class="topbar"><span class="chip">' + esc(chip) + '</span><button class="chip" data-act="quit" style="border:0">Quitter</button></div>' +
      '<div class="card big"><p class="q">' + esc(title) + '</p><p class="muted">' + esc(text) + '</p></div>' +
      '<button class="btn primary" data-act="info">' + esc(btn) + '</button>');
  }
  function runPhase(name, queue, seconds, done) {
    S.phase = name; S.queue = queue; S.i = 0; S.done = done; S.answered = false;
    startTimer(seconds);
    nextCard();
  }
  function nextCard() {
    if (S.i >= S.queue.length || S.timeUp) { stopTimer(); S.deadline = null; return S.done(); }
    question();
  }
  function question() {
    var q = S.queue[S.i], c = byId[q.id], m = modById[c.module];
    S.answered = false;
    var label = S.phase === 'rappel' ? '1/4 Rappel' : '3/4 Exercice';
    var field = c.type === 'typed'
      ? '<input type="text" id="ans" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Ta réponse">'
      : '<textarea id="ans" rows="3" placeholder="Écris ce que tu sais (ou « ? » si tu sèches)"></textarea>';
    show('<div class="topbar"><span class="chip">' + m.icone + ' ' + esc(m.nom) + '</span><span class="timer" id="timer"></span></div>' +
      '<p class="muted small">' + label + ' · carte ' + (S.i + 1) + '/' + S.queue.length + '</p>' +
      '<div class="card big"><p class="q">' + esc(c.q) + '</p></div>' +
      '<form data-form="answer">' + field +
      '<button class="btn primary" id="ok" disabled>' + (c.type === 'typed' ? 'Valider' : 'Voir la réponse') + '</button>' +
      '<button type="button" class="btn ghost" data-act="seche">Je sèche</button></form>');
    tick();
    var ans = document.getElementById('ans'), ok = document.getElementById('ok');
    ans.addEventListener('input', function () { ok.disabled = ans.value.trim() === ''; });
    try { ans.focus(); } catch (e) { /* ignore */ }
  }
  function mnemoHtml(c) {
    return c.learn ? '<div class="mnemo">🖼️ ' + esc(c.learn.image) + (c.learn.retenir ? '<br><span class="muted">' + esc(c.learn.retenir) + '</span>' : '') + '</div>' : '';
  }
  function record(result, answer) {
    var q = S.queue[S.i];
    var cs = state.cards[q.id] || (state.cards[q.id] = { level: 0, due: today(), seen: 0, ok: 0, ko: 0 });
    Core.applyResult(cs, result, q.mode, today());
    S.results.push({ id: q.id, result: result, mode: q.mode, phase: S.phase, answer: answer });
    save();
  }
  function answered(input, forced) {
    if (S.answered) return;
    S.answered = true;
    var q = S.queue[S.i], c = byId[q.id];
    var mine = input ? '<p class="muted">Ta réponse : ' + esc(input) + '</p>' : '';
    if (c.type === 'typed') {
      var good = !forced && Core.checkTyped(c, input);
      record(good ? 1 : 0, input);
      show('<div class="topbar"><span class="chip">' + modById[c.module].icone + ' ' + esc(modById[c.module].nom) + '</span><span class="timer" id="timer"></span></div>' +
        '<div class="card result ' + (good ? 'ok' : 'ko') + '"><p class="answer">' + (good ? '✅ Juste' : (forced ? '⬜ Tu as séché' : '❌ Raté')) + '</p>' + mine +
        '<p><b>Réponse :</b> ' + esc(c.a) + '</p>' + mnemoHtml(c) + '</div>' +
        '<button class="btn primary" data-act="next">Suivant</button>');
      tick();
    } else if (forced) {
      record(0, input);
      show('<div class="topbar"><span class="chip">' + modById[c.module].icone + ' ' + esc(modById[c.module].nom) + '</span><span class="timer" id="timer"></span></div>' +
        '<div class="card result ko"><p class="answer">⬜ Tu as séché</p><p><b>Réponse :</b> ' + esc(c.a) + '</p>' + mnemoHtml(c) + '</div>' +
        '<button class="btn primary" data-act="next">Suivant</button>');
      tick();
    } else {
      show('<div class="topbar"><span class="chip">' + modById[c.module].icone + ' ' + esc(modById[c.module].nom) + '</span><span class="timer" id="timer"></span></div>' +
        '<div class="card result"><p class="muted">Ta réponse :</p><p>' + esc(input) + '</p><p class="muted">Réponse :</p><p class="answer">' + esc(c.a) + '</p>' + mnemoHtml(c) + '</div>' +
        '<p class="muted small">Note-toi franchement : « Presque » = l\'idée y est mais il manque un élément (année, nombre de jours…).</p>' +
        '<div class="grades"><button class="btn ok" data-act="grade" data-arg="1">✅ Juste</button><button class="btn mid" data-act="grade" data-arg="0.5">🟠 Presque</button><button class="btn ko" data-act="grade" data-arg="0">❌ Raté</button></div>');
      tick();
      S.answered = 'self';
      S.pendingInput = input;
    }
  }

  function toNotion() {
    S.phase = 'notion';
    if (!S.newId) { infoScreen('2/4 · Nouvelle notion', 'Plus de nouvelle notion', 'Tu as vu toutes les cartes disponibles. On passe à l\'exercice.', 'Passer à l\'exercice', toExercice); return; }
    var c = byId[S.newId], m = modById[c.module];
    startTimer(120);
    show('<div class="topbar"><span class="chip">2/4 Notion · ' + m.icone + ' ' + esc(m.nom) + '</span><span class="timer" id="timer"></span></div>' +
      '<div class="card big"><p class="q">' + esc(c.titre) + '</p><p>' + esc(c.learn.texte) + '</p>' +
      '<div class="mnemo">🖼️ <b>Image à visualiser (5 s) :</b><br>' + esc(c.learn.image) + '</div>' +
      (c.learn.retenir ? '<p class="muted">À retenir : ' + esc(c.learn.retenir) + '</p>' : '') + '</div>' +
      '<p class="muted small">Prends le temps de voir l\'image, ferme les yeux, puis passe à l\'exercice.</p>' +
      '<button class="btn primary" data-act="notionOk">J\'ai compris, passer à l\'exercice</button>');
    tick();
  }
  function toExercice() {
    stopTimer();
    var queue = (S.newId ? [{ id: S.newId, mode: 'due' }] : []).concat(S.plan.exercice);
    if (S.newId && !state.cards[S.newId]) state.cards[S.newId] = { level: 0, due: today(), seen: 0, ok: 0, ko: 0 };
    save();
    if (!queue.length) { return finish(); }
    infoScreen('3/4 · Exercice (5 min)', queue.length + ' carte' + (queue.length > 1 ? 's' : '') + ', chronométrées',
      'La notion du jour d\'abord, puis un mélange de ce que tu as déjà vu. Réponds avant de voir les réponses.', 'C\'est parti',
      function () { runPhase('exercice', queue, 300, finish); });
  }

  function finish() {
    stopTimer();
    var res = S.results;
    if (!res.length) { S = null; renderNav(); show('<div class="card"><p>Aucune carte travaillée cette fois.</p></div><button class="btn primary" data-act="tab" data-arg="home">Accueil</button>'); return; }
    var pts = res.reduce(function (a, r) { return a + r.result; }, 0);
    var pct = Math.round(100 * pts / res.length);
    var errs = {};
    res.forEach(function (r) { if (r.result < 1) errs[r.id] = true; });
    var errList = Object.keys(errs).map(function (id) { return { id: id, titre: byId[id].titre, due: state.cards[id].due }; });
    var nivBefore = S.niveau;
    var msg = Core.updateNiveau(state, pct);
    var touched = {};
    res.forEach(function (r) { touched[byId[r.id].module] = true; });
    var next = nextDue();
    var suivi = Core.buildSuivi({
      date: S.date, niveau: nivBefore, pts: pts, total: res.length, pct: pct, errors: errList,
      modules: DATA.modules.filter(function (m) { return touched[m.id]; }).map(function (m) { return m.court || m.nom.toLowerCase(); }), next: next
    });
    state.history.push({ date: S.date, niveau: nivBefore, pct: pct, pts: pts, total: res.length, errors: Object.keys(errs) });
    save();
    S = { bilan: true, suivi: suivi };
    renderNav();
    var errHtml = errList.length
      ? errList.map(function (e) { return '<div class="item"><span>' + esc(e.titre) + '</span><span class="muted small">revu le ' + Core.frShort(e.due) + '</span></div>'; }).join('')
      : '<p class="muted">Rien de raté, bravo.</p>';
    show('<h1>Bilan</h1><div class="card"><div class="row between"><div><b style="font-size:34px">' + pct + ' %</b><br><span class="muted">' + Core.fmt(pts) + ' / ' + res.length + '</span></div><span class="pill">Niveau ' + state.niveau + '</span></div>' +
      '<p class="muted small">' + esc(msg) + '</p></div>' +
      '<h2>À revoir</h2><div class="card list">' + errHtml + '</div>' +
      (next ? '<p class="muted">Prochaine révision : ' + Core.fr(next.date) + ' (' + next.count + ' carte' + (next.count > 1 ? 's' : '') + ').</p>' : '') +
      '<h2>Bloc SUIVI</h2><pre class="suivi" id="suivi">' + esc(suivi) + '</pre>' +
      '<button class="btn" data-act="copy">Copier le bloc SUIVI</button>' +
      '<button class="btn primary" data-act="backup">Sauvegarder (Fichiers)</button>' +
      '<button class="btn ghost" data-act="tab" data-arg="home">Terminer</button>');
  }
  function nextDue() {
    var min = null, n = 0, t = today();
    Object.keys(state.cards).forEach(function (id) {
      var d = state.cards[id].due; if (d <= t) d = Core.addDays(t, 1);
      if (min === null || d < min) { min = d; n = 1; } else if (d === min) n++;
    });
    return min ? { date: min, count: n } : null;
  }

  /* ---------- cartes ---------- */
  function library() {
    var html = '<h1>Cartes</h1><p class="muted">●●●●● = bien ancré. Une carte revient plus tard à chaque réussite.</p>';
    DATA.modules.forEach(function (m) {
      html += '<h2>' + m.icone + ' ' + esc(m.nom) + '</h2><div class="card list">' + m.cartes.map(function (c) {
        var s = state.cards[c.id];
        return '<div class="item"><span>' + esc(c.titre) + '</span>' + (s
          ? '<span class="small"><span class="dots">' + dots(s.level) + '</span><br><span class="muted">' + (s.due <= today() ? 'à réviser' : 'le ' + Core.frShort(s.due)) + '</span></span>'
          : '<span class="muted small">pas encore vue</span>') + '</div>';
      }).join('') + '</div>';
    });
    show(html);
  }

  /* ---------- bilan global ---------- */
  function progress() {
    var h = state.history, html = '<h1>Bilan</h1>';
    if (!h.length) { show(html + '<div class="card"><p>Pas encore de séance. Lance la première depuis l\'accueil.</p></div>'); return; }
    var last = h.slice(-10);
    var avg = Math.round(last.reduce(function (a, x) { return a + x.pct; }, 0) / last.length);
    var seen = Object.keys(state.cards).length, solid = Object.keys(state.cards).filter(function (id) { return state.cards[id].level >= 3; }).length;
    html += '<div class="stats"><div class="stat"><b>' + h.length + '</b><span>séances</span></div><div class="stat"><b>' + avg + ' %</b><span>moyenne récente</span></div><div class="stat"><b>' + solid + '/' + seen + '</b><span>cartes solides</span></div></div>';
    html += '<div class="card"><h3>Derniers scores</h3><div class="hist">' + last.map(function (x) { return '<div style="height:' + Math.max(3, x.pct) + '%"><span>' + x.pct + '</span></div>'; }).join('') + '</div></div>';
    html += '<div class="card list">' + h.slice().reverse().slice(0, 15).map(function (x) {
      return '<div class="item"><span>' + Core.fr(x.date) + '</span><span><b>' + x.pct + ' %</b> <span class="muted small">niv. ' + x.niveau + ' · ' + Core.fmt(x.pts) + '/' + x.total + '</span></span></div>';
    }).join('') + '</div>';
    show(html);
  }

  /* ---------- réglages / sauvegarde ---------- */
  function settings() {
    show('<h1>Réglages</h1>' +
      '<div class="card"><h3>Sauvegarde</h3><p class="muted">' + (state.lastBackup ? 'Dernière : ' + Core.fr(state.lastBackup) : 'Aucune sauvegarde faite.') + '</p>' +
      '<button class="btn primary" data-act="backup">Sauvegarder (Fichiers)</button>' +
      '<label class="btn">Restaurer une sauvegarde<input type="file" id="imp" accept=".json,application/json"></label>' +
      '<p class="muted small">Dans la feuille de partage : « Enregistrer dans Fichiers », puis choisis un dossier iCloud Drive. La fois suivante, iOS rouvre en général le même dossier.</p></div>' +
      '<div class="card"><h3>Niveau</h3><p class="muted">Niveau ' + state.niveau + '/5. Il monte après deux séances à 80 % ou plus d\'affilée, et baisse sous 50 %. Plus le niveau est haut, plus la séance contient de cartes.</p></div>' +
      '<div class="card"><h3>Données</h3><p class="muted small">Tout reste sur ton téléphone. Rien n\'est envoyé sur Internet.</p><button class="btn ko" data-act="reset">Tout effacer</button></div>');
    var imp = document.getElementById('imp');
    imp.addEventListener('change', function () { if (imp.files[0]) importBackup(imp.files[0]); });
  }
  function resetScreen() {
    resetOpen = true;
    show('<h1>Tout effacer</h1>' +
      '<div class="card"><p>Cela supprime définitivement tes cartes, ton niveau et ton historique sur ce téléphone.</p>' +
      '<p class="muted">Sauvegarde d\'abord : tu pourras tout restaurer depuis Réglages.</p></div>' +
      (backedUpNow ? '<div class="card result ok"><p class="answer">✅ Sauvegarde faite</p><p class="muted small">Vérifie dans Fichiers que le fichier est bien là avant d\'effacer.</p></div>' : '') +
      '<button class="btn primary" data-act="backup">' + (backedUpNow ? 'Sauvegarder à nouveau' : 'Sauvegarder d\'abord') + '</button>' +
      '<button class="btn ko" data-act="doReset">Effacer maintenant</button>' +
      '<button class="btn ghost" data-act="cancelReset">Annuler</button>');
  }
  function exportBackup() {
    var name = 'memoire-sauvegarde-' + today() + '.json';
    var json = JSON.stringify({ app: 'memoire', exportedAt: new Date().toISOString(), state: state }, null, 1);
    var file;
    try { file = new File([json], name, { type: 'application/json' }); } catch (e) { file = null; }
    function mark() {
      state.lastBackup = today(); save();
      if (resetOpen) { backedUpNow = true; resetScreen(); }
      else if (!S && (tab === 'home' || tab === 'set')) go(tab);
    }
    function download() {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      a.download = name; document.body.appendChild(a); a.click(); a.remove(); mark();
    }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: 'Sauvegarde Mémoire' }).then(mark, function (e) { if (e && e.name !== 'AbortError') download(); });
    } else download();
  }
  function importBackup(f) {
    var r = new FileReader();
    r.onload = function () {
      try {
        var d = JSON.parse(r.result);
        if (!d || d.app !== 'memoire' || !d.state || !d.state.cards) throw new Error('format');
        if (!confirm('Remplacer tes données actuelles par cette sauvegarde ?')) return;
        state = d.state; save(); go('home');
      } catch (e) { alert('Ce fichier n\'est pas une sauvegarde Mémoire valide.'); }
    };
    r.readAsText(f);
  }

  /* ---------- actions ---------- */
  var actions = {
    tab: function (a) { go(a); },
    start: startSession,
    info: function () { var f = S && S.onInfo; if (f) { S.onInfo = null; f(); } },
    seche: function () { var ans = document.getElementById('ans'); answered(ans ? ans.value.trim() : '', true); },
    next: function () { S.i++; nextCard(); },
    grade: function (a) { record(parseFloat(a), S.pendingInput); S.i++; nextCard(); },
    notionOk: function () { toExercice(); },
    quit: function () { if (confirm('Quitter la séance ? Les cartes déjà notées restent enregistrées.')) go('home'); },
    backup: exportBackup,
    copy: function () {
      var txt = S && S.suivi ? S.suivi : '';
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(function () { alert('Bloc SUIVI copié.'); }, function () { alert(txt); });
      else alert(txt);
    },
    reset: function () { backedUpNow = false; resetScreen(); },
    cancelReset: function () { go('set'); },
    doReset: function () {
      var msg = backedUpNow ? 'Effacer toutes tes données maintenant ?' : 'Tu n\'as pas sauvegardé. Effacer quand même, définitivement ?';
      if (confirm(msg)) { state = fresh(); save(); go('home'); }
    }
  };
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    var f = actions[el.getAttribute('data-act')];
    if (f) f(el.getAttribute('data-arg'));
  });
  document.addEventListener('submit', function (e) {
    if (e.target.getAttribute('data-form') !== 'answer') return;
    e.preventDefault();
    var ans = document.getElementById('ans');
    if (ans && ans.value.trim()) answered(ans.value.trim(), false);
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && !S && tab === 'home') home(); });

  go('home');
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () { /* ignore */ }); });
  }
  window.__memoire = { get state() { return state; }, get S() { return S; } }; // pour les tests
})();
