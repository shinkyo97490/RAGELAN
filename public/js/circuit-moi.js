// Espace personnel du RAGE Circuit (lien secret id + k) : défis à lancer, à accepter, scores à déclarer et à confirmer
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const q = new URLSearchParams(location.search);
  const id = q.get('id'), k = q.get('k');
  const when = (iso) => new Date(iso).toLocaleString('fr-FR', {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Indian/Reunion'});
  let D = null, msg = '';

  async function post(body) {
    const r = await fetch('/api/circuit/defi', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id, k, ...body})});
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Erreur');
    D = d; render();
  }
  async function act(body, ok) {
    try { await post(body); msg = ok ? `<div class="alert ok">${ok}</div>` : ''; render(); }
    catch (e) { msg = `<div class="alert err">${esc(e.message)}</div>`; render(); }
  }

  function chHtml(c) {
    const me = D.me.id, them = c.mine === 'from' ? c.toName : c.fromName;
    const won = c.winner === me, finished = ['done', 'forfeit', 'declined'].includes(c.status);
    const cls = finished ? (won ? 'win' : 'lose') : ['pending', 'accepted', 'reported', 'disputed'].includes(c.status) ? 'act' : '';
    let body = '';
    if (c.status === 'pending' && c.mine === 'to') body = `<p class="meta">Réponds avant le ${when(c.acceptBy)}. Sans réponse ou en cas de refus, ${esc(them)} gagne par forfait.</p>
      <div class="acts"><button class="btn small" data-a="accept" data-c="${c.id}">Accepter</button><button class="btn small ghost" data-a="decline" data-c="${c.id}">Refuser (forfait)</button></div>`;
    else if (c.status === 'pending') body = `<p class="meta">En attente de la réponse de ${esc(them)} jusqu'au ${when(c.acceptBy)}.</p><div class="acts"><button class="btn small ghost" data-a="cancel" data-c="${c.id}">Annuler le défi</button></div>`;
    else if (c.status === 'accepted') body = `<p class="meta">Organisez le match sur Discord${c.opponentContact ? ` : contacte <b>${esc(c.opponentContact)}</b>` : ''}. Vous avez 7 jours pour jouer. Ensuite, déclare le score.</p>
      <div class="acts" data-report="${c.id}"><select data-w><option value="">Qui a gagné ?</option><option value="me">${D.me.team ? 'Mon équipe' : 'Moi'}</option><option value="them">${esc(them)}</option></select>
        <input type="text" data-s placeholder="Score (ex. 13-9, 3-1)" maxlength="40"><label class="btn small ghost" style="cursor:pointer">Capture<input type="file" data-p accept="image/png,image/jpeg,image/webp" hidden></label><button class="btn small" data-a="report" data-c="${c.id}">Déclarer</button></div>`;
    else if (c.status === 'reported' && c.reportedBy !== me) body = `<p class="meta">${esc(them)} déclare : victoire de <b>${esc(c.reportWinner === me ? D.me.name : them)}</b>${c.score ? ` (${esc(c.score)})` : ''}. Validé automatiquement le ${when(c.confirmBy)}.${c.proof ? ` <a href="${c.proof}" target="_blank" rel="noopener">Voir la capture</a>` : ''}</p>
      <div class="acts"><button class="btn small" data-a="confirm" data-c="${c.id}">Confirmer</button><input type="text" data-r placeholder="Pourquoi tu contestes ?" maxlength="300" style="flex:1;min-width:200px"><button class="btn small ghost" data-a="dispute" data-c="${c.id}">Contester</button></div>`;
    else if (c.status === 'reported') body = `<p class="meta">Score déclaré, en attente de confirmation par ${esc(them)} (automatique le ${when(c.confirmBy)}).</p>`;
    else if (c.status === 'disputed') body = '<p class="meta">Litige en cours : un admin RushXP va trancher.</p>';
    else if (finished) {
      const pts = (c.pts && c.pts[me]) || 0, elo = c.elo && c.elo[me];
      body = `<p class="meta">${won ? 'Victoire' : 'Défaite'}${c.score ? ` ${esc(c.score)}` : ''}${c.note ? ` · ${esc(c.note)}` : ''} · +${pts} pt${pts > 1 ? 's' : ''}${elo ? ` · <span class="${elo > 0 ? 'cx-up' : 'cx-down'}">${elo > 0 ? '+' : ''}${elo} ELO</span>` : ''}${c.prime && won ? ' · prime top 3' : ''}</p>`;
    } else body = `<p class="meta">${esc(c.statusTxt)}</p>`;
    return `<div class="cx-ch ${cls}"><div class="top"><span class="vs">${c.mine === 'from' ? 'Défi lancé à' : 'Défi reçu de'} ${esc(them)}</span><span class="pill ${finished ? (won ? 'paid' : 'expired') : 'pending'}">${esc(c.status === 'done' || c.status === 'forfeit' || c.status === 'declined' ? (won ? 'Gagné' : 'Perdu') : c.statusTxt)}</span></div>${body}</div>`;
  }

  function render() {
    const m = D.me;
    const open = D.challenges.filter((c) => ['pending', 'accepted', 'reported', 'disputed'].includes(c.status));
    const past = D.challenges.filter((c) => !open.includes(c));
    const startTxt = new Date(D.start).toLocaleDateString('fr-FR', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Indian/Reunion'});
    $('#view').innerHTML = `<span class="kicker">${esc(m.gameName)}${m.structure ? ` · ${esc(m.structure)}` : ''}</span><h1 style="font-size:clamp(40px,6vw,72px)">${esc(m.name)}</h1>
      <div class="cx-me">
        <div class="stat"><div class="display">${m.rank}<sup style="font-size:.4em">${m.rank === 1 ? 'er' : 'e'}</sup></div><small>au classement</small></div>
        <div class="stat"><div class="display">${m.points}</div><small>points (${m.online} en ligne, ${m.lan} en LAN)</small></div>
        <div class="stat"><div class="display">${m.elo}</div><small>ELO · ${m.w} V - ${m.l} D</small></div>
        <div class="stat"><div class="display">${m.monthPts}<span style="font-size:.45em;color:var(--muted)">/${D.rules.monthCap}</span></div><small>points en ligne ce mois-ci</small></div>
      </div>
      ${msg}
      ${open.length ? `<h2 style="font-size:32px;margin:26px 0 12px">Défis en cours</h2>${open.map(chHtml).join('')}` : ''}
      <div class="cx-grid2" style="margin-top:26px">
        <div><h2 style="font-size:32px;margin-bottom:12px">Historique</h2>${past.length ? past.map(chHtml).join('') : '<p class="note">Aucun défi terminé pour l\'instant.</p>'}</div>
        <aside class="cx-feed"><h3>Lancer un défi</h3>
          ${D.open ? `<p class="note" style="margin-top:0">Tu peux défier les ${m.team ? 'équipes' : 'joueurs'} à ±${D.rules.range} ELO, ou jusqu'à ${D.rules.ranksAbove} places au-dessus de toi.</p>
            ${D.targets.length ? D.targets.map((t) => `<div class="cx-tg ${t.ok ? '' : 'off'}"><span><b>${esc(t.name)}</b><br><small>${t.rank}${t.rank === 1 ? 'er' : 'e'} · ${t.elo} ELO${t.why ? ` · ${esc(t.why)}` : ''}</small></span>${t.ok ? `<button class="btn small" data-a="create" data-t="${t.id}">Défier</button>` : ''}</div>`).join('') : '<p class="note">Personne d\'autre n\'est encore inscrit dans ce jeu.</p>'}`
            : `<p class="note" style="margin-top:0">Les défis ouvrent le <b>${startTxt}</b>. Ton inscription est bien enregistrée.</p>`}
          <p class="note">Garde le lien de cette page : il est personnel${m.team ? ' (partage-le seulement avec ton équipe)' : ''}.</p>
        </aside>
      </div>`;
  }

  $('#view').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const a = b.dataset.a, c = b.dataset.c;
    if (a === 'create') return act({action: 'create', to: b.dataset.t}, 'Défi lancé ! Ton adversaire a 72 h pour répondre.');
    if (a === 'decline' && !confirm('Refuser ce défi ? Ton adversaire gagne par forfait.')) return;
    if (a === 'cancel' && !confirm('Annuler ce défi ?')) return;
    if (a === 'report') {
      const box = b.closest('[data-report]');
      const winner = box.querySelector('[data-w]').value, score = box.querySelector('[data-s]').value, file = box.querySelector('[data-p]').files[0];
      if (!winner) { msg = '<div class="alert err">Indique qui a gagné.</div>'; return render(); }
      let proof = '';
      if (file) {
        if (file.size > 4 * 1024 * 1024) { msg = '<div class="alert err">Capture trop lourde (4 Mo maximum).</div>'; return render(); }
        proof = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
      }
      return act({action: 'report', challenge: c, winner, score, proof}, 'Score déclaré. Ton adversaire a 48 h pour le confirmer.');
    }
    if (a === 'dispute') {
      const reason = b.parentElement.querySelector('[data-r]').value;
      if (!reason.trim()) { msg = '<div class="alert err">Explique en quelques mots pourquoi tu contestes.</div>'; return render(); }
      return act({action: 'dispute', challenge: c, reason}, 'Contestation envoyée : un admin va trancher.');
    }
    const ok = {accept: 'Défi accepté ! Organisez le match.', decline: 'Défi refusé.', cancel: 'Défi annulé.', confirm: 'Score confirmé, les points sont comptés.'}[a];
    act({action: a, challenge: c}, ok);
  });

  async function load() {
    try {
      const r = await fetch(`/api/circuit/moi?id=${encodeURIComponent(id || '')}&k=${encodeURIComponent(k || '')}`, {cache: 'no-store'});
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Erreur');
      D = d; render();
    } catch (e) {
      $('#view').innerHTML = `<div class="alert err">${esc(e.message)} Vérifie le lien reçu à l'inscription, ou <a href="circuit.html#inscription">demande-le à nouveau</a>.</div>`;
    }
  }
  load();
})();
