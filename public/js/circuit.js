// Page publique du RAGE Circuit 2027 : classements par jeu, structures, derniers défis, inscription
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const fmtDate = (iso) => new Date(iso).toLocaleDateString('fr-FR', {day: 'numeric', month: 'short', timeZone: 'Indian/Reunion'});
  let D = null;
  let tab = (location.hash || '').slice(1);

  function render() {
    const games = Object.entries(D.games);
    if (!tab || (!D.games[tab] && tab !== 'structures')) tab = games[0][0];
    $('#steps').innerHTML = D.etapes.map((e) => `<div class="cx-step ${e.mult ? 'fin' : ''}"><b>${esc(e.mois)}</b><span>${esc(e.name)} · ${esc(e.ville)}</span></div>`).join('');
    $('#tabs').innerHTML = games.map(([id, g]) => `<button type="button" data-tab="${id}" style="--c:${g.color}" class="${tab === id ? 'on' : ''}">${esc(g.name)}</button>`).join('')
      + `<button type="button" data-tab="structures" class="${tab === 'structures' ? 'on' : ''}">Structures</button>`;
    $('#view').innerHTML = tab === 'structures' ? structuresHtml() : gameHtml(tab);
    $('#feed').innerHTML = feedHtml();
  }

  function gameHtml(id) {
    const g = D.games[id], list = D.standings[id];
    const head = `<p class="note" style="margin:0 0 10px">${esc(g.format)} · ${g.team ? `équipes de ${g.size}` : 'solo'}</p>`;
    if (!list.length) return `${head}<div class="cx-wrap" style="--c:${g.color}"><p class="cx-empty">Personne n'est encore inscrit en ${esc(g.name)}. <a href="#inscription">Sois le premier</a>.</p></div>`;
    return `${head}<div class="cx-wrap" style="--c:${g.color}"><table class="cx-table"><thead><tr><th>#</th><th>${g.team ? 'Équipe' : 'Joueur'}</th><th class="n">Points</th><th class="n">ELO</th><th class="n">V-D</th><th class="n">LAN</th></tr></thead><tbody>
      ${list.map((x) => `<tr class="${x.rank <= 3 ? 'top' : ''}"><td class="rk">${x.rank}</td><td><b>${esc(x.name)}</b>${x.finale ? '<span class="cx-badge">Finale</span>' : ''}${x.structure ? `<span class="struct">${esc(x.structure)}</span>` : ''}</td>
        <td class="n pts">${x.points}</td><td class="n">${x.elo}</td><td class="n">${x.w}-${x.l}</td><td class="n">${x.lans}</td></tr>`).join('')}
    </tbody></table></div><p class="note">« Finale » : dans le top 8 avec au moins 2 LAN jouées. En cas d'égalité de points, l'ELO départage.</p>`;
  }

  function structuresHtml() {
    if (!D.structures.length) return `<div class="cx-wrap"><p class="cx-empty">Aucune structure pour l'instant. Indique la tienne à l'inscription : les points de tous tes joueurs s'additionnent ici.</p></div>`;
    return `<p class="note" style="margin:0 0 10px">Les points de tous les joueurs et équipes d'une structure, tous jeux confondus.</p><div class="cx-wrap"><table class="cx-table"><thead><tr><th>#</th><th>Structure</th><th class="n">Points</th><th class="n">Inscrits</th><th>Jeux</th></tr></thead><tbody>
      ${D.structures.map((s, i) => `<tr class="${i < 3 ? 'top' : ''}"><td class="rk">${i + 1}</td><td><b>${esc(s.name)}</b></td><td class="n pts">${s.points}</td><td class="n">${s.members}</td><td class="note">${esc(s.games.join(', '))}</td></tr>`).join('')}
    </tbody></table></div>`;
  }

  function feedHtml() {
    const rows = D.recent.slice(0, 12);
    return `<h3>Derniers défis</h3>${rows.length ? rows.map((c) => {
      const w = c.winner === c.from ? c.fromName : c.toName, l = c.winner === c.from ? c.toName : c.fromName;
      const d = c.elo && c.elo[c.winner];
      return `<div class="it"><b>${esc(w)}</b> bat ${esc(l)}${c.score ? ` <span class="note">(${esc(c.score)})</span>` : ''}${c.status !== 'done' ? ' <span class="note">par forfait</span>' : ''}${c.prime ? '<span class="cx-badge">Prime top 3</span>' : ''}
        <small>${esc(D.games[c.game].name)} · ${fmtDate(c.doneAt)}${d ? ` · <span class="cx-up">+${d} ELO</span>` : ''}</small></div>`;
    }).join('') : `<p class="note">${D.open ? 'Aucun défi joué pour l\'instant.' : `Les défis ouvrent le ${new Date(D.start).toLocaleDateString('fr-FR', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Indian/Reunion'})}. Inscris-toi dès maintenant.`}</p>`}`;
  }

  // ---------- Inscription ----------
  function pickHtml() {
    $('#pick').innerHTML = Object.entries(D.games).map(([id, g], i) => `<label style="--c:${g.color}"><input type="radio" name="game" value="${id}" ${i === 0 ? 'checked' : ''}><span class="display">${esc(g.name)}</span><small>${g.team ? `Équipe de ${g.size}` : 'Solo'}</small></label>`).join('');
    const upd = () => { const g = D.games[document.querySelector('input[name=game]:checked').value]; $('#l-name').textContent = g.team ? "Nom de l'équipe" : 'Pseudo'; };
    $('#pick').addEventListener('change', upd); upd();
  }
  $('#reg').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('#reg-msg');
    const b = {game: document.querySelector('input[name=game]:checked')?.value, name: $('#f-name').value, contact: $('#f-contact').value, email: $('#f-email').value,
      structure: $('#f-struct').value, consent: $('#f-consent').checked};
    try {
      const r = await fetch('/api/circuit/inscription', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(b)});
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Erreur');
      const url = location.origin + d.link;
      msg.innerHTML = `<div class="alert ok"><b>C'est fait, tu es inscrit !</b> Voici ton espace personnel, garde ce lien${d.mail ? ' (on te l\'envoie aussi par e-mail)' : ''} :<br><a href="${esc(d.link)}" style="word-break:break-all">${esc(url)}</a></div>`;
      $('#reg').reset(); pickHtml(); load();
    } catch (err) { msg.innerHTML = `<div class="alert err">${esc(err.message)}</div>`; }
  });
  $('#lost').addEventListener('submit', async (e) => {
    e.preventDefault();
    await fetch('/api/circuit/lien', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email: $('#l-email').value})}).catch(() => {});
    $('#lost-msg').innerHTML = '<div class="alert info">Si cette adresse est inscrite, tu vas recevoir ton lien par e-mail.</div>';
  });

  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]'); if (!b) return;
    tab = b.dataset.tab; history.replaceState(null, '', '#' + tab); render();
  });

  async function load() {
    try {
      const first = !D;
      D = await (await fetch('/api/circuit', {cache: 'no-store'})).json();
      if (first) pickHtml();
      render();
    } catch { $('#view').innerHTML = '<div class="alert err">Impossible de charger le classement.</div>'; }
  }
  load();
  setInterval(() => { if (!document.hidden) load(); }, 60e3);
})();
