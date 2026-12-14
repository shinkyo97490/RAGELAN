// RAGE Circuit 2027 : classement annuel alimenté par les défis en ligne (ELO) et les 4 étapes en LAN.
// Données dans DATA_DIR/circuit.json, séparées des inscriptions et des tournois de la RAGE LAN 2026.
// Seuls les événements bruts sont stockés (joueurs, défis, résultats LAN) : ELO et points sont recalculés à chaque lecture.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const GAMES = {
  valorant: {name: 'Valorant', team: true, size: 5, color: '#ff4655', format: 'Défis en 5v5, partie personnalisée'},
  rocketleague: {name: 'Rocket League', team: true, size: 3, color: '#2e8bff', format: 'Défis en 2v2 en ligne, 3v3 en LAN'},
  tekken8: {name: 'Tekken 8', team: false, size: 1, color: '#f2c94c', format: 'Défis en 1v1, premier à 3 manches'},
  cod: {name: 'Call of Duty', team: true, size: 4, color: '#8bc34a', format: 'Défis en 4v4, modes CDL'},
  fortnite: {name: 'Fortnite', team: false, size: 1, color: '#a66bff', format: 'Défis en box fight 1v1, Battle Royale en LAN'},
  brawlstars: {name: 'Brawl Stars', team: true, size: 3, color: '#ffc21a', format: 'Défis en 3v3 sur mobile'},
};
const ETAPES = [
  {n: 1, mois: 'Mars', ville: 'Saint-Denis', name: 'Étape 1'},
  {n: 2, mois: 'Avril', ville: 'Saint-Paul', name: 'Étape 2'},
  {n: 3, mois: 'Juillet', ville: 'Saint-Paul', name: 'Étape 3'},
  {n: 4, mois: 'Octobre', ville: 'Saint-Denis', name: 'Grande finale', mult: 1.5},
];
const RULES = {
  eloStart: 1000, k: 32,
  win: 15, loss: 5, prime: 10, primeTop: 3, monthCap: 100, // points en ligne
  range: 150, ranksAbove: 5, // qui peut-on défier
  pairPerMonth: 3, openMax: 3, // limites
  acceptHours: 72, confirmHours: 48, playDays: 7,
  lan: [[1, 500], [2, 350], [4, 250], [8, 150], [16, 80]], lanParticipation: 40,
  finaleTop: 8, finaleMinLan: 2,
};
const OPEN = ['pending', 'accepted', 'reported', 'disputed'];
const STATUS_TXT = {pending: 'En attente de réponse', accepted: 'À jouer', reported: 'Score à confirmer', disputed: 'Litige (admin)',
  done: 'Terminé', forfeit: 'Gagné par forfait', declined: 'Refusé (forfait)', cancelled: 'Annulé', expired: 'Non joué'};

module.exports = function circuit({DATA_DIR, BASE_URL, MAILER, send, readBody, rateLimited, parseImage, START}) {
  const FILE = path.join(DATA_DIR, 'circuit.json');
  const PROOF_DIR = path.join(DATA_DIR, 'circuit-preuves');
  const START_AT = new Date(START || '2027-01-01T00:00:00+04:00');
  const empty = () => ({players: [], challenges: [], lan: []});

  function load() {
    try { return {...empty(), ...JSON.parse(fs.readFileSync(FILE, 'utf8'))}; } catch { return empty(); }
  }
  function save(c) {
    fs.mkdirSync(DATA_DIR, {recursive: true});
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(c, null, 2));
    fs.renameSync(tmp, FILE);
  }
  const uid = (n = 6) => crypto.randomBytes(n).toString('hex');
  const now = () => new Date().toISOString();
  const safeEq = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const monthOf = (iso) => new Date(new Date(iso).getTime() + 4 * 3600e3).toISOString().slice(0, 7); // mois à l'heure de La Réunion
  const txt = (v, n) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, n) : '');
  const norm = (s) => String(s || '').trim().toLowerCase();
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // ---------- Échéances : défis sans réponse, scores non confirmés, défis jamais joués ----------
  function tick(c) {
    const t = Date.now();
    let changed = false;
    for (const ch of c.challenges) {
      if (ch.status === 'pending' && t > Date.parse(ch.createdAt) + RULES.acceptHours * 3600e3) {
        Object.assign(ch, {status: 'forfeit', winner: ch.from, doneAt: new Date(Date.parse(ch.createdAt) + RULES.acceptHours * 3600e3).toISOString(), note: 'Pas de réponse en 72 h'});
        changed = true;
      } else if (ch.status === 'reported' && t > Date.parse(ch.report.at) + RULES.confirmHours * 3600e3) {
        Object.assign(ch, {status: 'done', winner: ch.report.winner, doneAt: new Date(Date.parse(ch.report.at) + RULES.confirmHours * 3600e3).toISOString(), note: 'Confirmé automatiquement après 48 h'});
        changed = true;
      } else if (ch.status === 'accepted' && t > Date.parse(ch.acceptedAt) + RULES.playDays * 86400e3) {
        Object.assign(ch, {status: 'expired', doneAt: now()});
        changed = true;
      }
    }
    if (changed) save(c);
    return c;
  }

  // ---------- Calcul : ELO (rejoué dans l'ordre) et points du circuit ----------
  function lanPoints(place, etape) {
    const row = RULES.lan.find(([max]) => place <= max);
    const base = row ? row[1] : RULES.lanParticipation;
    return Math.round(base * (ETAPES[etape - 1]?.mult || 1));
  }
  function compute(c) {
    const S = {};
    for (const p of c.players) {
      S[p.id] = {elo: RULES.eloStart, w: 0, l: 0, online: 0, lanPts: 0, lans: [], months: {}, played: 0};
    }
    const add = (id, pts, iso) => {
      const s = S[id]; if (!s) return 0;
      const m = monthOf(iso);
      const room = Math.max(0, RULES.monthCap - (s.months[m] || 0));
      const got = Math.min(room, pts);
      s.months[m] = (s.months[m] || 0) + got; s.online += got;
      return got;
    };
    // Rang ELO parmi ceux qui ont déjà joué (sinon, en début de saison, tout le monde à 1000 serait « top 3 »)
    const eloRank = (game, id) => {
      if (!S[id].played) return Infinity;
      const list = c.players.filter((p) => p.game === game && !p.hidden && S[p.id].played).sort((a, b) => S[b.id].elo - S[a.id].elo);
      return list.findIndex((p) => p.id === id) + 1;
    };
    const res = {};
    const done = c.challenges.filter((ch) => (ch.status === 'done' || ch.status === 'forfeit' || ch.status === 'declined') && ch.winner)
      .sort((a, b) => Date.parse(a.doneAt) - Date.parse(b.doneAt));
    for (const ch of done) {
      const W = ch.winner, L = W === ch.from ? ch.to : ch.from;
      if (!S[W] || !S[L]) continue;
      const r = {pts: {}, elo: {}};
      if (ch.status === 'done') {
        const primed = eloRank(ch.game, L) <= RULES.primeTop;
        const ew = 1 / (1 + 10 ** ((S[L].elo - S[W].elo) / 400));
        const d = Math.round(RULES.k * (1 - ew));
        S[W].elo += d; S[L].elo -= d; r.elo = {[W]: d, [L]: -d};
        S[W].w++; S[L].l++; S[W].played++; S[L].played++;
        r.pts[W] = add(W, RULES.win + (primed ? RULES.prime : 0), ch.doneAt);
        r.pts[L] = add(L, RULES.loss, ch.doneAt);
        if (primed) r.prime = true;
      } else {
        // Forfait : points d'une victoire, mais l'ELO ne bouge pas (on ne monte pas sans jouer)
        S[W].w++;
        r.pts[W] = add(W, RULES.win, ch.doneAt);
      }
      res[ch.id] = r;
    }
    for (const e of c.lan) {
      for (const {playerId, place} of e.results) {
        const s = S[playerId]; if (!s) continue;
        const pts = lanPoints(place, e.etape);
        s.lanPts += pts; s.lans.push({etape: e.etape, place, pts});
      }
    }
    return {S, res};
  }

  function standings(c, game, S) {
    const list = c.players.filter((p) => p.game === game && !p.hidden).map((p) => {
      const s = S[p.id];
      return {id: p.id, name: p.name, structure: p.structure || '', elo: s.elo, w: s.w, l: s.l, online: s.online, lan: s.lanPts,
        lans: s.lans.length, points: s.online + s.lanPts};
    });
    list.sort((a, b) => b.points - a.points || b.elo - a.elo || a.name.localeCompare(b.name, 'fr'));
    list.forEach((x, i) => { x.rank = i + 1; x.finale = i < RULES.finaleTop && x.lans >= RULES.finaleMinLan; });
    const byElo = [...list].sort((a, b) => b.elo - a.elo);
    byElo.forEach((x, i) => { x.eloRank = i + 1; });
    return list;
  }
  function structures(c, S) {
    const m = {};
    for (const p of c.players) {
      if (p.hidden || !p.structure) continue;
      const k = norm(p.structure);
      m[k] = m[k] || {name: p.structure, points: 0, members: 0, games: new Set()};
      m[k].points += S[p.id].online + S[p.id].lanPts; m[k].members++; m[k].games.add(GAMES[p.game].name);
    }
    return Object.values(m).map((x) => ({...x, games: [...x.games]})).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'fr'));
  }
  const pub = (c, ch, res) => {
    const name = (id) => c.players.find((p) => p.id === id)?.name || '?';
    return {id: ch.id, game: ch.game, from: ch.from, to: ch.to, fromName: name(ch.from), toName: name(ch.to), status: ch.status, statusTxt: STATUS_TXT[ch.status],
      winner: ch.winner || null, score: ch.report?.score || '', doneAt: ch.doneAt || null, createdAt: ch.createdAt, note: ch.note || '',
      pts: res?.pts || null, elo: res?.elo || null, prime: Boolean(res?.prime)};
  };

  // Qui ce joueur peut-il défier ? (±150 ELO, ou jusqu'à 5 places au-dessus au classement ELO)
  function targets(c, me, S) {
    const list = standings(c, me.game, S);
    const mine = list.find((x) => x.id === me.id);
    const month = monthOf(now());
    const openOf = (id) => c.challenges.filter((ch) => OPEN.includes(ch.status) && (ch.from === id || ch.to === id)).length;
    return list.filter((x) => x.id !== me.id).map((x) => {
      const pair = c.challenges.filter((ch) => monthOf(ch.createdAt) === month && !['cancelled', 'expired'].includes(ch.status)
        && ((ch.from === me.id && ch.to === x.id) || (ch.from === x.id && ch.to === me.id))).length;
      const inRange = Math.abs(x.elo - mine.elo) <= RULES.range || (x.eloRank < mine.eloRank && mine.eloRank - x.eloRank <= RULES.ranksAbove);
      const busy = c.challenges.some((ch) => OPEN.includes(ch.status) && ((ch.from === me.id && ch.to === x.id) || (ch.from === x.id && ch.to === me.id)));
      let why = '';
      if (!inRange) why = 'Hors de ta portée';
      else if (busy) why = 'Défi déjà en cours';
      else if (pair >= RULES.pairPerMonth) why = '3 défis ce mois-ci';
      else if (openOf(x.id) >= RULES.openMax) why = 'Déjà 3 défis en cours';
      return {id: x.id, name: x.name, structure: x.structure, elo: x.elo, rank: x.rank, ok: !why, why};
    }).sort((a, b) => b.ok - a.ok || Math.abs(a.elo - mine.elo) - Math.abs(b.elo - mine.elo));
  }

  // ---------- E-mails ----------
  function layout(title, body) {
    return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title></head>
<body style="margin:0;background:#0c0a09;font-family:Arial,Helvetica,sans-serif;color:#f4f1ed">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0c0a09"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#16130f;border-top:6px solid #f7941d">
<tr><td style="padding:28px 28px 8px"><img src="${BASE_URL}/assets/da/logo-rage-lan-2.png" alt="RAGE LAN" width="160" style="display:block;width:160px;height:auto"></td></tr>
<tr><td style="padding:8px 28px 28px;font-size:16px;line-height:1.55;color:#f4f1ed">
<h1 style="margin:10px 0 16px;font-size:26px;line-height:1.15;color:#ffffff;text-transform:uppercase">${esc(title)}</h1>${body}</td></tr>
<tr><td style="padding:18px 28px;background:#f7941d;color:#0c0a09;font-size:13px;line-height:1.5"><b>RAGE Circuit 2027</b> · organisé par RushXP · <a href="${BASE_URL}/circuit.html" style="color:#0c0a09">ragelan.rushxp.re/circuit</a></td></tr>
</table></td></tr></table></body></html>`;
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]));
  const btn = (href, label) => `<p style="margin:22px 0"><a href="${href}" style="display:inline-block;background:#f7941d;color:#0c0a09;font-weight:bold;text-decoration:none;padding:14px 22px;text-transform:uppercase">${esc(label)}</a></p>`;
  const toText = (html) => html.replace(/<br\s*\/?>/g, '\n').replace(/<\/(p|div|h1)>/g, '\n').replace(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g, '$2 ($1)')
    .replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\n{3,}/g, '\n\n').trim();
  const link = (p) => `${BASE_URL}/circuit-moi.html?id=${p.id}&k=${p.key}`;
  function mail(to, subject, title, body) {
    if (!MAILER || !MAILER.enabled || !to) return;
    setImmediate(() => MAILER.send({to, subject, html: layout(title, body), text: toText(body)}).catch((e) => console.error('Circuit mail :', e.message)));
  }
  const mailWelcome = (p) => mail(p.email, `Ton espace RAGE Circuit 2027 · ${GAMES[p.game].name}`, 'Bienvenue dans le circuit',
    `<p>${GAMES[p.game].team ? "L'équipe" : 'Le joueur'} <b>${esc(p.name)}</b> est inscrit au RAGE Circuit 2027 en <b>${esc(GAMES[p.game].name)}</b>.</p>
     <p>Ton espace personnel te permet de lancer des défis, d'accepter ceux qu'on t'envoie et de déclarer tes scores. Garde ce lien, il est personnel :</p>${btn(link(p), 'Mon espace circuit')}
     <p style="font-size:14px;color:#c9c2b9">Ne le partage qu'avec ${GAMES[p.game].team ? 'les joueurs de ton équipe' : 'personne'} : il donne accès à tes défis.</p>`);
  const mailChallenge = (c, ch) => {
    const a = c.players.find((p) => p.id === ch.from), b = c.players.find((p) => p.id === ch.to);
    mail(b.email, `Nouveau défi de ${a.name} · RAGE Circuit`, 'Tu as été défié',
      `<p><b>${esc(a.name)}</b> te lance un défi en <b>${esc(GAMES[ch.game].name)}</b>.</p><p>Tu as <b>72 heures</b> pour l'accepter. Sans réponse, ${esc(a.name)} gagne par forfait.</p>${btn(link(b), 'Répondre au défi')}`);
  };
  const mailReport = (c, ch) => {
    const other = c.players.find((p) => p.id === (ch.report.by === ch.from ? ch.to : ch.from));
    const winner = c.players.find((p) => p.id === ch.report.winner);
    mail(other.email, 'Score à confirmer · RAGE Circuit', 'Score déclaré',
      `<p>Le score de votre défi en ${esc(GAMES[ch.game].name)} a été déclaré : victoire de <b>${esc(winner.name)}</b>${ch.report.score ? ` (${esc(ch.report.score)})` : ''}.</p>
       <p>Confirme-le ou conteste-le sous 48 heures. Sans réponse, il sera validé automatiquement.</p>${btn(link(other), 'Confirmer le score')}`);
  };

  // ---------- API publique ----------
  function auth(c, id, k) {
    const p = c.players.find((x) => x.id === id);
    return p && !p.hidden && safeEq(String(k || ''), p.key) ? p : null;
  }
  function meView(c, p) {
    const {S, res} = compute(c);
    const st = standings(c, p.game, S).find((x) => x.id === p.id);
    const mine = c.challenges.filter((ch) => ch.from === p.id || ch.to === p.id).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const contact = (id) => c.players.find((x) => x.id === id)?.contact || '';
    return {
      me: {id: p.id, game: p.game, gameName: GAMES[p.game].name, team: GAMES[p.game].team, name: p.name, structure: p.structure, contact: p.contact, ...st,
        months: S[p.id].months, monthPts: S[p.id].months[monthOf(now())] || 0, lansDetail: S[p.id].lans},
      challenges: mine.map((ch) => ({...pub(c, ch, res[ch.id]), mine: ch.from === p.id ? 'from' : 'to', reportedBy: ch.report?.by || null, reportWinner: ch.report?.winner || null,
        proof: ch.report?.proof ? `/api/circuit/preuve/${ch.id}` : '',
        opponentContact: ['accepted', 'reported', 'disputed'].includes(ch.status) ? contact(ch.from === p.id ? ch.to : ch.from) : '',
        acceptBy: ch.status === 'pending' ? new Date(Date.parse(ch.createdAt) + RULES.acceptHours * 3600e3).toISOString() : null,
        confirmBy: ch.status === 'reported' ? new Date(Date.parse(ch.report.at) + RULES.confirmHours * 3600e3).toISOString() : null})),
      targets: targets(c, p, S),
      open: Date.now() >= START_AT.getTime(), start: START_AT.toISOString(), rules: RULES,
    };
  }

  async function publicApi(req, res, url, ip) {
    if (!url.pathname.startsWith('/api/circuit')) return false;
    const fail = (code, error) => (send(res, code, {error}), true);
    const body = async (max) => { try { return JSON.parse(await readBody(req, max)); } catch { return null; } };

    if (req.method === 'GET' && url.pathname === '/api/circuit') {
      const c = tick(load());
      const {S, res: R} = compute(c);
      const st = {};
      for (const g of Object.keys(GAMES)) st[g] = standings(c, g, S);
      const recent = c.challenges.filter((ch) => ['done', 'forfeit', 'declined'].includes(ch.status)).sort((a, b) => Date.parse(b.doneAt) - Date.parse(a.doneAt)).slice(0, 30).map((ch) => pub(c, ch, R[ch.id]));
      send(res, 200, {games: GAMES, etapes: ETAPES, rules: RULES, start: START_AT.toISOString(), open: Date.now() >= START_AT.getTime(),
        standings: st, structures: structures(c, S), recent, lan: c.lan.map((e) => ({etape: e.etape, game: e.game}))});
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/circuit/inscription') {
      if (rateLimited(ip)) return fail(429, 'Trop de tentatives, réessaie plus tard.');
      const b = await body(); if (!b) return fail(400, 'Requête invalide.');
      const game = String(b.game || '');
      if (!GAMES[game]) return fail(400, 'Choisis un jeu.');
      const p = {id: uid(), key: uid(12), game, name: txt(b.name, 30), structure: txt(b.structure, 40), contact: txt(b.contact, 60),
        email: txt(b.email, 120).toLowerCase(), createdAt: now()};
      const errors = [];
      if (p.name.length < 2) errors.push(GAMES[game].team ? "Nom d'équipe manquant." : 'Pseudo manquant.');
      if (!EMAIL_RE.test(p.email)) errors.push('E-mail invalide.');
      if (p.contact.length < 2) errors.push('Pseudo Discord manquant (pour organiser les défis).');
      if (!b.consent) errors.push('Accepte le règlement du circuit.');
      const c = load();
      if (c.players.some((x) => x.game === game && !x.hidden && norm(x.name) === norm(p.name))) errors.push(`« ${p.name} » est déjà inscrit en ${GAMES[game].name}.`);
      if (errors.length) return fail(400, errors.join(' '));
      c.players.push(p); save(c);
      mailWelcome(p);
      send(res, 200, {ok: true, id: p.id, link: `/circuit-moi.html?id=${p.id}&k=${p.key}`, mail: Boolean(MAILER && MAILER.enabled)});
      return true;
    }

    // Lien perdu : renvoi par e-mail de tous les espaces liés à cette adresse (réponse identique dans tous les cas)
    if (req.method === 'POST' && url.pathname === '/api/circuit/lien') {
      if (rateLimited(ip, 10)) return fail(429, 'Trop de tentatives, réessaie plus tard.');
      const b = await body(); if (!b) return fail(400, 'Requête invalide.');
      const email = txt(b.email, 120).toLowerCase();
      for (const p of load().players.filter((x) => !x.hidden && x.email === email)) mailWelcome(p);
      send(res, 200, {ok: true});
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/circuit/moi') {
      const c = tick(load());
      const p = auth(c, url.searchParams.get('id'), url.searchParams.get('k'));
      if (!p) return fail(403, 'Lien invalide.');
      send(res, 200, meView(c, p));
      return true;
    }

    const pm = url.pathname.match(/^\/api\/circuit\/preuve\/([0-9a-f]{12})$/);
    if (req.method === 'GET' && pm) {
      const ch = load().challenges.find((x) => x.id === pm[1]);
      const f = ch?.report?.proof && path.join(PROOF_DIR, ch.report.proof);
      if (!f || !fs.existsSync(f)) return fail(404, 'Introuvable.');
      res.writeHead(200, {'Content-Type': {png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp'}[path.extname(f).slice(1)], 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff'});
      fs.createReadStream(f).pipe(res);
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/circuit/defi') {
      const b = await body(6 * 1024 * 1024); if (!b) return fail(400, 'Requête invalide (capture de 4 Mo maximum).');
      const c = tick(load());
      const p = auth(c, b.id, b.k);
      if (!p) return fail(403, 'Lien invalide.');
      const ok = () => (save(c), send(res, 200, meView(c, p)), true);

      if (b.action === 'create') {
        if (Date.now() < START_AT.getTime()) return fail(409, `Les défis ouvrent le ${START_AT.toLocaleDateString('fr-FR', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Indian/Reunion'})}.`);
        const {S} = compute(c);
        const t = targets(c, p, S).find((x) => x.id === b.to);
        if (!t) return fail(404, 'Adversaire introuvable.');
        if (!t.ok) return fail(409, t.why + '.');
        if (c.challenges.filter((ch) => OPEN.includes(ch.status) && (ch.from === p.id || ch.to === p.id)).length >= RULES.openMax) return fail(409, 'Tu as déjà 3 défis en cours : termine-les avant d\'en lancer un autre.');
        const ch = {id: uid(), game: p.game, from: p.id, to: t.id, status: 'pending', createdAt: now()};
        c.challenges.push(ch);
        mailChallenge(c, ch);
        return ok();
      }
      const ch = c.challenges.find((x) => x.id === b.challenge && (x.from === p.id || x.to === p.id));
      if (!ch) return fail(404, 'Défi introuvable.');
      const other = ch.from === p.id ? ch.to : ch.from;

      if (b.action === 'cancel') {
        if (ch.status !== 'pending' || ch.from !== p.id) return fail(409, 'Ce défi ne peut plus être annulé.');
        Object.assign(ch, {status: 'cancelled', doneAt: now()});
        return ok();
      }
      if (b.action === 'accept' || b.action === 'decline') {
        if (ch.status !== 'pending' || ch.to !== p.id) return fail(409, 'Ce défi n\'attend pas ta réponse.');
        if (b.action === 'accept') Object.assign(ch, {status: 'accepted', acceptedAt: now()});
        else Object.assign(ch, {status: 'declined', winner: ch.from, doneAt: now(), note: 'Défi refusé'});
        return ok();
      }
      if (b.action === 'report') {
        if (ch.status !== 'accepted') return fail(409, 'Le score ne peut pas être déclaré maintenant.');
        if (b.winner !== 'me' && b.winner !== 'them') return fail(400, 'Indique qui a gagné.');
        ch.report = {by: p.id, winner: b.winner === 'me' ? p.id : other, score: txt(b.score, 40), at: now()};
        if (b.proof) {
          const img = parseImage(b.proof, 4 * 1024 * 1024);
          if (!img) return fail(400, 'Capture invalide (PNG, JPEG ou WebP, 4 Mo maximum).');
          fs.mkdirSync(PROOF_DIR, {recursive: true});
          ch.report.proof = `${ch.id}.${img.ext}`;
          fs.writeFileSync(path.join(PROOF_DIR, ch.report.proof), img.buf);
        }
        ch.status = 'reported';
        mailReport(c, ch);
        return ok();
      }
      if (b.action === 'confirm' || b.action === 'dispute') {
        if (ch.status !== 'reported' || ch.report.by === p.id) return fail(409, 'Rien à confirmer pour toi sur ce défi.');
        if (b.action === 'confirm') Object.assign(ch, {status: 'done', winner: ch.report.winner, doneAt: now()});
        else Object.assign(ch, {status: 'disputed', dispute: {by: p.id, reason: txt(b.reason, 300), at: now()}});
        return ok();
      }
      return fail(400, 'Action inconnue.');
    }
    return fail(404, 'Introuvable.');
  }

  // ---------- API admin (mot de passe vérifié par server.js) ----------
  async function adminApi(req, res, url) {
    if (url.pathname !== '/api/admin/circuit') return false;
    const fail = (code, error) => (send(res, code, {error}), true);
    const full = (c) => {
      const {S, res: R} = compute(c);
      const st = {};
      for (const g of Object.keys(GAMES)) st[g] = standings(c, g, S);
      return {games: GAMES, etapes: ETAPES, rules: RULES, start: START_AT.toISOString(), standings: st,
        players: c.players.map((p) => ({...p, ...(S[p.id] || {}), link: `/circuit-moi.html?id=${p.id}&k=${p.key}`})),
        challenges: c.challenges.map((ch) => ({...pub(c, ch, R[ch.id]), report: ch.report || null, dispute: ch.dispute || null,
          proof: ch.report?.proof ? `/api/circuit/preuve/${ch.id}` : ''})).reverse(),
        lan: c.lan};
    };
    if (req.method === 'GET') { send(res, 200, full(tick(load()))); return true; }
    if (req.method !== 'POST') return fail(405, 'Méthode non autorisée.');
    let b; try { b = JSON.parse(await readBody(req, 256 * 1024)); } catch { return fail(400, 'Requête invalide.'); }
    const c = tick(load());
    const ok = () => (save(c), send(res, 200, full(c)), true);

    // Litige : l'admin désigne le vainqueur ou annule le défi
    if (b.action === 'resolve') {
      const ch = c.challenges.find((x) => x.id === b.challenge);
      if (!ch || !['disputed', 'reported', 'accepted'].includes(ch.status)) return fail(404, 'Défi introuvable ou déjà terminé.');
      if (b.winner === 'cancel') Object.assign(ch, {status: 'cancelled', doneAt: now(), note: 'Annulé par l\'admin'});
      else if (b.winner === ch.from || b.winner === ch.to) Object.assign(ch, {status: 'done', winner: b.winner, doneAt: now(), note: 'Tranché par l\'admin'});
      else return fail(400, 'Vainqueur invalide.');
      return ok();
    }
    // Résultats d'une étape LAN pour un jeu : liste {playerId, place}, remplace la saisie précédente de cette étape et de ce jeu
    if (b.action === 'lan') {
      const etape = Number(b.etape);
      if (!ETAPES[etape - 1] || !GAMES[b.game]) return fail(400, 'Étape ou jeu invalide.');
      const results = (Array.isArray(b.results) ? b.results : []).map((r) => ({playerId: String(r.playerId), place: Math.round(Number(r.place))}))
        .filter((r) => c.players.some((p) => p.id === r.playerId && p.game === b.game) && r.place >= 1 && r.place <= 256);
      c.lan = c.lan.filter((e) => !(e.etape === etape && e.game === b.game));
      if (results.length) c.lan.push({etape, game: b.game, results, at: now()});
      return ok();
    }
    // Ajout par l'admin (joueur venu en LAN sans s'être inscrit en ligne) ; e-mail facultatif
    if (b.action === 'addPlayer') {
      if (!GAMES[b.game]) return fail(400, 'Jeu invalide.');
      const p = {id: uid(), key: uid(12), game: b.game, name: txt(b.name, 30), structure: txt(b.structure, 40), contact: txt(b.contact, 60),
        email: EMAIL_RE.test(txt(b.email, 120)) ? txt(b.email, 120).toLowerCase() : '', createdAt: now(), byAdmin: true};
      if (p.name.length < 2) return fail(400, 'Nom manquant.');
      if (c.players.some((x) => x.game === p.game && !x.hidden && norm(x.name) === norm(p.name))) return fail(409, 'Ce nom existe déjà dans ce jeu.');
      c.players.push(p);
      if (p.email) mailWelcome(p);
      return ok();
    }
    // Modification d'un joueur ; « hidden » le retire du classement sans effacer ses données
    if (b.action === 'player') {
      const p = c.players.find((x) => x.id === b.id);
      if (!p) return fail(404, 'Joueur introuvable.');
      if (b.name !== undefined && txt(b.name, 30).length >= 2) p.name = txt(b.name, 30);
      if (b.structure !== undefined) p.structure = txt(b.structure, 40);
      if (b.contact !== undefined) p.contact = txt(b.contact, 60);
      if (b.hidden !== undefined) p.hidden = Boolean(b.hidden);
      return ok();
    }
    return fail(400, 'Action inconnue.');
  }

  return {publicApi, adminApi, GAMES, ETAPES, RULES};
};
