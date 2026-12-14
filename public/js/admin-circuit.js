// Admin du RAGE Circuit 2027 : litiges, inscrits (ajout, masquage), défis, saisie des résultats des étapes LAN
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const when = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Indian/Reunion'}) : '');
  let pwd = sessionStorage.getItem('rl-admin') || '';
  let tab = (location.hash || '#litiges').slice(1);
  let D = null, lanSel = {etape: 1, game: 'valorant'};

  async function call(body) {
    const res = await fetch('/api/admin/circuit', body ? {method: 'POST', headers: {'Content-Type': 'application/json', 'x-admin-password': pwd}, body: JSON.stringify(body)}
      : {headers: {'x-admin-password': pwd}, cache: 'no-store'});
    if (res.status === 401) throw Object.assign(new Error('Mot de passe incorrect.'), {auth: true});
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || 'Erreur');
    return d;
  }
  async function act(body) { try { D = await call(body); render(); } catch (e) { alert(e.message); } }
  const pname = (id) => D.players.find((p) => p.id === id)?.name || '?';

  function chRow(c, actions) {
    return `<tr><td>${esc(D.games[c.game].name)}</td><td><b>${esc(c.fromName)}</b> → ${esc(c.toName)}</td><td><span class="pill ${c.status === 'disputed' ? 'pending' : ''}">${esc(c.statusTxt)}</span></td>
      <td>${c.report ? `${esc(pname(c.report.winner))} gagne${c.report.score ? ` (${esc(c.report.score)})` : ''} · déclaré par ${esc(pname(c.report.by))}` : ''}${c.proof ? ` · <a href="${c.proof}" target="_blank">capture</a>` : ''}
        ${c.dispute ? `<br><span class="note">Contesté par ${esc(pname(c.dispute.by))} : « ${esc(c.dispute.reason)} »</span>` : ''}${c.note ? `<br><span class="note">${esc(c.note)}</span>` : ''}</td>
      <td class="note">${when(c.createdAt)}</td><td>${actions ? `<div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn small" data-res="${c.id}" data-w="${c.from}">${esc(c.fromName)} gagne</button><button class="btn small" data-res="${c.id}" data-w="${c.to}">${esc(c.toName)} gagne</button>
        <button class="btn small ghost" data-res="${c.id}" data-w="cancel">Annuler</button></div>` : ''}</td></tr>`;
  }
  const chTable = (list, actions) => (list.length ? `<table><thead><tr><th>Jeu</th><th>Défi</th><th>Statut</th><th>Score</th><th>Lancé le</th><th></th></tr></thead><tbody>${list.map((c) => chRow(c, actions)).join('')}</tbody></table>` : '<p class="note">Rien à afficher.</p>');

  function litiges() {
    const d = D.challenges.filter((c) => c.status === 'disputed');
    const pend = D.challenges.filter((c) => ['reported', 'accepted'].includes(c.status));
    return `<h2 style="font-size:30px;margin-bottom:12px">Litiges à trancher (${d.length})</h2>${chTable(d, true)}
      <h2 style="font-size:30px;margin:30px 0 12px">En cours (${pend.length})</h2><p class="note">Tu peux aussi trancher un défi en cours si les joueurs te le demandent.</p>${chTable(pend, true)}`;
  }

  function joueurs() {
    const opts = Object.entries(D.games).map(([id, g]) => `<option value="${id}">${esc(g.name)}</option>`).join('');
    return `<div class="panel"><h2 style="font-size:26px">Ajouter un joueur ou une équipe</h2><p class="note" style="margin-top:-8px">Pour quelqu'un venu en LAN sans s'être inscrit en ligne. L'e-mail est facultatif.</p>
      <form id="add" class="fields" style="align-items:end"><div class="field"><label>Jeu</label><select name="game">${opts}</select></div><div class="field"><label>Nom</label><input name="name"></div>
      <div class="field"><label>Structure</label><input name="structure"></div><div class="field"><label>Discord</label><input name="contact"></div><div class="field"><label>E-mail</label><input name="email" type="email"></div><div><button class="btn small">Ajouter</button></div></form></div>
      <table><thead><tr><th>Jeu</th><th>Nom</th><th>Structure</th><th>Discord</th><th>E-mail</th><th>ELO</th><th>Points</th><th>Inscrit le</th><th></th></tr></thead><tbody>
      ${D.players.map((p) => `<tr style="${p.hidden ? 'opacity:.45' : ''}"><td>${esc(D.games[p.game].name)}</td><td><b>${esc(p.name)}</b>${p.byAdmin ? ' <span class="note">(admin)</span>' : ''}</td><td>${esc(p.structure)}</td><td>${esc(p.contact)}</td><td>${esc(p.email)}</td>
        <td>${p.elo}</td><td>${(p.online || 0) + (p.lanPts || 0)}</td><td class="note">${when(p.createdAt)}</td>
        <td><div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn small ghost" data-copy="${esc(p.link)}">Lien</button><button class="btn small ghost" data-edit="${p.id}">Modifier</button>
        <button class="btn small ghost" data-hide="${p.id}" data-v="${p.hidden ? '' : '1'}">${p.hidden ? 'Réafficher' : 'Masquer'}</button></div></td></tr>`).join('')}
      </tbody></table>`;
  }

  function lan() {
    const players = D.players.filter((p) => p.game === lanSel.game && !p.hidden).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    const cur = (D.lan.find((e) => e.etape === lanSel.etape && e.game === lanSel.game) || {results: []}).results;
    const placeOf = (id) => cur.find((r) => r.playerId === id)?.place || '';
    return `<div class="fields" style="max-width:640px;margin-bottom:14px"><div class="field"><label>Étape</label><select id="l-etape">${D.etapes.map((e) => `<option value="${e.n}" ${e.n === lanSel.etape ? 'selected' : ''}>${esc(e.name)} · ${esc(e.mois)} · ${esc(e.ville)}</option>`).join('')}</select></div>
      <div class="field"><label>Jeu</label><select id="l-game">${Object.entries(D.games).map(([id, g]) => `<option value="${id}" ${id === lanSel.game ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div></div>
      <p class="note">Indique la place finale de chaque participant (1 = vainqueur, ex aequo autorisés : deux 3e). Laisse vide pour ceux qui ne sont pas venus. Barème : 1er 500, 2e 350, 3e-4e 250, 5e-8e 150, 9e-16e 80, au-delà 40${lanSel.etape === 4 ? ', le tout × 1,5 pour la finale' : ''}.</p>
      ${players.length ? `<table style="max-width:640px"><thead><tr><th>Participant</th><th>Place</th></tr></thead><tbody>${players.map((p) => `<tr><td><b>${esc(p.name)}</b> <span class="note">${esc(p.structure)}</span></td><td><input type="number" min="1" max="256" data-place="${p.id}" value="${placeOf(p.id)}" style="width:90px;padding:8px;background:var(--bg);color:var(--text);border:1px solid var(--line-2)"></td></tr>`).join('')}</tbody></table>
      <p><button class="btn" id="l-save">Enregistrer les résultats</button></p>` : '<p class="note">Aucun inscrit dans ce jeu : ajoute les participants dans l\'onglet Inscrits.</p>'}`;
  }

  function render() {
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    const n = D.challenges.filter((c) => c.status === 'disputed').length;
    $('#tabs [data-tab=litiges]').textContent = `Litiges${n ? ` (${n})` : ''}`;
    $('#view').innerHTML = tab === 'joueurs' ? joueurs() : tab === 'defis' ? chTable(D.challenges, false) : tab === 'lan' ? lan() : litiges();
  }

  $('#view').addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.res) { if (confirm('Confirmer cette décision ?')) act({action: 'resolve', challenge: t.dataset.res, winner: t.dataset.w}); }
    else if (t.dataset.copy) navigator.clipboard.writeText(location.origin + t.dataset.copy).then(() => { t.textContent = 'Copié !'; setTimeout(() => (t.textContent = 'Lien'), 1400); }, () => prompt('Lien :', location.origin + t.dataset.copy));
    else if (t.dataset.hide !== undefined) act({action: 'player', id: t.dataset.hide, hidden: Boolean(t.dataset.v)});
    else if (t.dataset.edit) {
      const p = D.players.find((x) => x.id === t.dataset.edit);
      const name = prompt('Nom', p.name); if (name === null) return;
      const structure = prompt('Structure', p.structure || ''); if (structure === null) return;
      act({action: 'player', id: p.id, name, structure});
    } else if (t.id === 'l-save') {
      const results = [...document.querySelectorAll('[data-place]')].filter((i) => i.value).map((i) => ({playerId: i.dataset.place, place: Number(i.value)}));
      act({action: 'lan', etape: lanSel.etape, game: lanSel.game, results});
    }
  });
  $('#view').addEventListener('change', (e) => {
    if (e.target.id === 'l-etape') { lanSel.etape = Number(e.target.value); render(); }
    if (e.target.id === 'l-game') { lanSel.game = e.target.value; render(); }
  });
  $('#view').addEventListener('submit', (e) => {
    if (e.target.id !== 'add') return;
    e.preventDefault();
    act({action: 'addPlayer', ...Object.fromEntries(new FormData(e.target))});
  });
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.tab; history.replaceState(null, '', '#' + tab); render(); });

  async function load() {
    try { D = await call(); $('#login').classList.add('hide'); $('#app').classList.remove('hide'); render(); }
    catch (e) { $('#app').classList.add('hide'); $('#login').classList.remove('hide'); if (pwd) $('#login-err').innerHTML = `<div class="alert err">${esc(e.message)}</div>`; }
  }
  $('#login').addEventListener('submit', (e) => { e.preventDefault(); pwd = $('#pwd').value; sessionStorage.setItem('rl-admin', pwd); load(); });
  $('#refresh').addEventListener('click', load);
  load();
})();
