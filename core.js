/* Moteur : dates, correction, planification espacée, séance croisée, niveau, bloc SUIVI. Sans DOM. */
(function (root) {
  'use strict';
  var INT = [1, 3, 7, 21, 60, 120]; // jours avant la prochaine révision après une réussite au niveau 0..5

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(s, n) { var d = parse(s); d.setDate(d.getDate() + n); return ymd(d); }
  function diffDays(a, b) {
    var A = a.split('-'), B = b.split('-');
    return Math.round((Date.UTC(+B[0], +B[1] - 1, +B[2]) - Date.UTC(+A[0], +A[1] - 1, +A[2])) / 86400000);
  }
  function fr(s) { var p = s.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
  function frShort(s) { var p = s.split('-'); return p[2] + '/' + p[1]; }
  function fmt(x) { return (Math.round(x * 10) / 10).toString().replace('.', ','); }

  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[’'`]/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function checkTyped(card, input) {
    var n = ' ' + norm(input) + ' ';
    if (n.trim() === '') return false;
    var acc = card.accept || [];
    function has(a) { return n.indexOf(' ' + norm(a) + ' ') !== -1; }
    return card.all ? acc.every(has) : acc.some(has);
  }

  function allCards(data) {
    var out = [];
    data.modules.forEach(function (m) {
      m.cartes.forEach(function (c) { var x = {}; for (var k in c) x[k] = c[k]; x.module = m.id; out.push(x); });
    });
    return out;
  }

  function seedState(state, data, today) {
    allCards(data).forEach(function (c) {
      if (c.seed && !state.cards[c.id]) {
        state.cards[c.id] = { level: 0, due: c.fragile ? addDays(today, -1) : today, seen: 0, ok: 0, ko: 0 };
      }
    });
    state.seeded = true;
    return state;
  }

  function dueIds(state, data, today) {
    return allCards(data).filter(function (c) { var s = state.cards[c.id]; return s && s.due <= today; }).map(function (c) { return c.id; });
  }

  function interleave(list, modOf) {
    var rest = list.slice(), out = [], last = null;
    while (rest.length) {
      var k = -1;
      for (var i = 0; i < rest.length; i++) { if (modOf(rest[i]) !== last) { k = i; break; } }
      if (k < 0) k = 0;
      var x = rest.splice(k, 1)[0];
      out.push(x); last = modOf(x);
    }
    return out;
  }

  // Prochaine notion : module le moins avancé, pondéré (la culture générale passe en priorité).
  function pickNew(state, data) {
    var best = null, bestScore = Infinity;
    data.modules.forEach(function (m) {
      var total = m.cartes.length, intro = 0, first = null;
      m.cartes.forEach(function (c) { if (state.cards[c.id]) intro++; else if (!first) first = c; });
      if (!first) return;
      var score = (intro / total) / (m.poids || 1);
      if (score < bestScore) { bestScore = score; best = first; }
    });
    return best ? best.id : null;
  }

  function buildSession(state, data, today, rand) {
    rand = rand || Math.random;
    var cards = allCards(data), byId = {};
    cards.forEach(function (c) { byId[c.id] = c; });
    var niveau = state.niveau || 1;
    var capR = 5 + niveau;
    var exSize = 6 + 2 * niveau;
    var modOf = function (x) { return byId[x.id].module; };

    var pool = cards.filter(function (c) { return state.cards[c.id]; }).map(function (c) {
      var s = state.cards[c.id];
      return { id: c.id, due: s.due, level: s.level || 0, r: rand(), isDue: s.due <= today };
    });
    var dueList = pool.filter(function (x) { return x.isDue; }).sort(function (a, b) {
      if (a.due !== b.due) return a.due < b.due ? -1 : 1;
      if (a.level !== b.level) return a.level - b.level;
      return a.r - b.r;
    });
    var rappel = interleave(dueList.slice(0, capR).map(function (x) { return { id: x.id, mode: 'due' }; }), modOf);
    var used = {};
    rappel.forEach(function (x) { used[x.id] = true; });

    var neu = pickNew(state, data);
    var rest = pool.filter(function (x) { return !used[x.id]; }).sort(function (a, b) {
      if (a.isDue !== b.isDue) return a.isDue ? -1 : 1;
      if (a.isDue && a.due !== b.due) return a.due < b.due ? -1 : 1;
      if (a.level !== b.level) return a.level - b.level;
      return a.r - b.r;
    });
    var take = neu ? exSize - 1 : exSize;
    var exercice = interleave(rest.slice(0, take).map(function (x) { return { id: x.id, mode: x.isDue ? 'due' : 'extra' }; }), modOf);
    return { rappel: rappel, neu: neu, exercice: exercice };
  }

  // result : 1 juste, 0.5 presque, 0 raté. mode : 'due' (planifiée) ou 'extra' (entraînement hors échéance).
  function applyResult(cs, result, mode, today) {
    cs.seen = (cs.seen || 0) + 1;
    if (result === 1) cs.ok = (cs.ok || 0) + 1; else if (result === 0) cs.ko = (cs.ko || 0) + 1;
    cs.last = today;
    var L = cs.level || 0;
    if (mode === 'extra') {
      if (result === 0) { cs.level = Math.max(0, L - 1); cs.due = addDays(today, 1); }
      return cs;
    }
    if (result === 1) { cs.level = Math.min(5, L + 1); cs.due = addDays(today, INT[L]); }
    else if (result === 0.5) { cs.due = addDays(today, 1); }
    else { cs.level = Math.max(0, L - 2); cs.due = addDays(today, 1); }
    return cs;
  }

  // Monte après deux séances à 80 % ou plus d'affilée ; baisse sous 50 %.
  function updateNiveau(state, pct) {
    var msg = '';
    if (pct >= 80) {
      state.streak = (state.streak || 0) + 1;
      if (state.streak >= 2) {
        if (state.niveau < 5) { state.niveau++; msg = 'Deux séances à 80 % ou plus : niveau ' + state.niveau + ' (séances plus longues).'; }
        else msg = 'Niveau maximum atteint.';
        state.streak = 0;
      } else msg = 'Encore une séance à 80 % ou plus pour monter de niveau.';
    } else if (pct < 50) {
      state.streak = 0;
      if (state.niveau > 1) { state.niveau--; msg = 'Sous 50 % : niveau abaissé à ' + state.niveau + '.'; }
      else msg = 'Sous 50 % : on reste au niveau 1.';
    } else { state.streak = 0; msg = 'Entre 50 et 80 % : même niveau.'; }
    return msg;
  }

  function buildSuivi(info) {
    // info : {date, niveau, pts, total, pct, errors:[{titre, due}], modules:[noms], next:{date,count}|null}
    var L = [];
    L.push('SUIVI');
    L.push('Date : ' + fr(info.date));
    L.push('Niveau : ' + info.niveau + ' (' + info.modules.join(', ') + ')');
    L.push('Score : ' + fmt(info.pts) + '/' + info.total + ' (' + info.pct + ' %)');
    if (info.errors.length) {
      L.push('À revoir : ' + info.errors.map(function (e) { return e.titre + ' (le ' + frShort(e.due) + ')'; }).join(' ; '));
    } else L.push('À revoir : rien de raté');
    if (info.next) L.push('Prochaine révision : ' + fr(info.next.date) + ' (' + info.next.count + ' carte' + (info.next.count > 1 ? 's' : '') + ')');
    L.push('Commande : séance');
    return L.join('\n');
  }

  var Core = {
    INT: INT, ymd: ymd, addDays: addDays, diffDays: diffDays, fr: fr, frShort: frShort, fmt: fmt,
    norm: norm, checkTyped: checkTyped, allCards: allCards, seedState: seedState, dueIds: dueIds,
    interleave: interleave, pickNew: pickNew, buildSession: buildSession, applyResult: applyResult,
    updateNiveau: updateNiveau, buildSuivi: buildSuivi
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Core; else root.Core = Core;
})(typeof window !== 'undefined' ? window : this);
