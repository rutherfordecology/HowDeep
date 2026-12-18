/* HowDeep: the leaderboards, one for each marine reserve, for points from sea life found while swimming in it (finds.js).
   scoreBoard(slug) opens a reserve's, or with none the choice of them (window.scorePlaces(): [{ slug, short }]).
   The scores are kept by a Cloudflare Worker, howdeep-scores. Nothing is sent until you put your name in and choose to: then
   it's the name and which species you've found there. Each player has one place on each, their best; this browser holds a random number that says
   which is theirs. ?scores=local uses the Worker running on this computer.
   Needs depth-core.js ($, esc) and finds.js. */
(() => {
  const AT = new URLSearchParams(location.search).get('scores') === 'local' ? 'http://localhost:8799/scores' : 'https://howdeep-scores.rutherfordecology.workers.dev/scores';
  const KEY = 'howdeep.web.player';
  const css = `
#scores { border: 0; padding: 0; width: 440px; max-width: calc(100vw - 20px); max-height: calc(100vh - 30px); background: var(--bg); color: var(--text); border-radius: 8px; box-shadow: 0 6px 30px rgba(0,0,0,.4); font: 14px/1.45 var(--font); }
#scores::backdrop { background: rgba(0,0,0,.45); }
#scores .in { padding: 14px 18px 16px; } #scores h2 { font-size: 19px; margin: 0 30px 2px 0; } #scores p { margin: 4px 0 8px; color: var(--grey); font-size: 12.5px; }
#scores .x { position: absolute; right: 10px; top: 10px; width: 32px; height: 32px; border: 0; background: none; color: var(--grey); font-size: 16px; cursor: pointer; }
#scores ol { list-style: none; margin: 8px 0; padding: 0; } #scores li { display: flex; gap: 10px; align-items: baseline; padding: 5px 8px; border-bottom: 1px solid var(--rule); font-variant-numeric: tabular-nums; }
#scores li.you { background: var(--wash); font-weight: 600; } #scores li i { font-style: normal; width: 22px; flex: none; text-align: right; color: var(--grey); } #scores li b { flex: 1; min-width: 0; overflow-wrap: anywhere; font-weight: 600; }
#scores li span { text-align: right; white-space: nowrap; } #scores li .md { font-style: normal; margin-right: 6px; letter-spacing: 1px; } #scores li .md i { width: auto; color: inherit; } #scores li small { display: block; color: var(--grey); font-weight: 400; font-size: 11.5px; } #scores li.gap { border: 0; padding: 0 8px; color: var(--grey); }
#scores select { width: 100%; min-height: 38px; padding: 0 8px; border: 1px solid var(--rule); background: var(--bg); color: var(--text); font: 600 15px var(--font); }
#scores form { display: flex; gap: 8px; margin: 10px 0 4px; } #scores input { flex: 1; min-width: 0; padding: 0 10px; min-height: 38px; border: 1px solid var(--rule); background: var(--bg); color: var(--text); font: 16px var(--font); } #scores form .btn { flex: none; }
#scores .said { min-height: 1.4em; color: var(--text); } #scores .off { border: 0; background: none; padding: 0; color: var(--grey); text-decoration: underline; font: inherit; font-size: 12.5px; cursor: pointer; }`;
  let me = {}; try { me = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
  if (!me.on || typeof me.on !== 'object') me.on = {}; // the reserves whose boards you're on
  let at = ''; // the one that's open
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(me)); } catch (e) {} };
  // randomUUID needs a secure page, so it's made from random bytes
  const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0')).join('');
  async function call(method, body) {
    let r, j; try { r = await fetch(AT + '?board=' + at, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(me.on[at] ? { 'X-Player': me.id } : {}) }, body: body && JSON.stringify(body) }); j = await r.json(); } catch (e) { throw new Error('Couldn’t reach the leaderboard. Try again in a while.'); }
    if (!r.ok) throw new Error(j.error || 'The leaderboard isn’t working just now'); return j;
  }
  const medalsOf = (s) => window.missions && s.medals ? '<em class="md" title="Mission medals">' + String(s.medals).split(' ').map(id => missions.byId(id)).filter(Boolean).map(m => '<i title="' + esc(m.say) + '">' + m.icon + '</i>').join('') + '</em> ' : ''; // beside the points
  const num = (n) => Number(n).toLocaleString('en-NZ'), day = (d) => new Date(d + 'T12:00').toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' });
  const row = (s, place, you) => '<li' + (you ? ' class="you"' : '') + '><i>' + place + '</i><b>' + esc(s.name) + '<small>' + day(s.date) + '</small></b><span>' + medalsOf(s) + num(s.points) + ' point' + (s.points === 1 ? '' : 's') + '<small>' + num(s.kinds) + ' kind' + (s.kinds === 1 ? '' : 's') + (s.nudis ? ', ' + num(s.nudis) + ' nudibranch' + (s.nudis === 1 ? '' : 's') : '') + '</small></span></li>';
  let box = null;
  const say = (t) => { box.querySelector('.said').textContent = t || ''; };
  function list(j) {
    box.querySelector('ol').innerHTML = j.scores.map((s, i) => row(s, i + 1, s.you)).join('') + (j.you && j.you.place > j.scores.length ? '<li class="gap">…</li>' + row(j.you, j.you.place, true) : '');
    box.querySelector('.none').hidden = j.scores.length > 0;
  }
  function mine() { // your line: the form if you've found anything
    const pts = finds.total(at) - finds.bonus(at), got = finds.in(at).filter(f => f.pts != null), n = got.length, on = me.on[at], board = at;
    box.querySelector('.mine').innerHTML = n ? '<form><input maxlength="24" placeholder="Your name" aria-label="Your name" autocomplete="off" value="' + esc(me.name || '') + '"><button class="btn">' + (on ? 'Update my score' : 'Add my score') + '</button></form><p>You have ' + num(pts) + ' point' + (pts === 1 ? '' : 's') + ' from ' + num(n) + ' kind' + (n === 1 ? '' : 's') + ' here. Everyone can see your name and score, so a nickname is fine.' + (on ? ' <button type="button" class="off">Take me off</button>' : '') + '</p>'
      : '<p>Take this reserve’s Dive Challenge first: dive in it, swim up to a marker and open it.' + (on ? ' <button type="button" class="off">Take me off</button>' : '') + '</p>';
    const form = box.querySelector('form'), off = box.querySelector('.off');
    if (form) form.onsubmit = async (e) => {
      e.preventDefault(); const name = form.querySelector('input').value.trim(), b = form.querySelector('button'); if (!name) { say('Enter a name first.'); return; }
      b.disabled = true; say('Saving…');
      try {
        if (!me.id) me.id = newId(); me.name = name; keep();
        const j = await call('POST', { v: 2, id: me.id, name, finds: got.map(f => [f.name, f.pts, f.group === 'nudi' ? 1 : 0]), medals: window.missions ? missions.medals(board) : [] }); // medals: the missions done here (missions.js), each worth missions.PTS
        me.on[board] = true; me.name = j.you.name; keep(); if (at !== board) return; list(j); mine(); say('You’re number ' + num(j.you.place) + ' of ' + num(j.players) + '.' + (j.you.points > pts ? ' Your best, ' + num(j.you.points) + ', still stands.' : ''));
      } catch (er) { say(er.message); b.disabled = false; }
    };
    if (off) off.onclick = async () => { off.disabled = true; say('Taking you off…'); try { const j = await call('DELETE', { id: me.id }); delete me.on[board]; keep(); if (at !== board) return; list(j); mine(); say('You’re off the leaderboard.'); } catch (er) { say(er.message); off.disabled = false; } };
  }
  async function show(slug) {
    at = slug; const board = slug; box.querySelector('ol').innerHTML = ''; box.querySelector('.none').hidden = true; box.querySelector('.mine').innerHTML = '';
    if (!at) { say(''); return; }
    finds.catchUp(); mine(); say('Getting the scores…');
    try { const j = await call('GET'); if (at !== board) return; list(j); say(''); } catch (e) { if (at === board) say(e.message); }
  }
  async function scoreBoard(slug) {
    if (document.pointerLockElement) document.exitPointerLock();
    if (!box) {
      const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
      document.body.insertAdjacentHTML('beforeend', '<dialog id="scores" aria-labelledby="scoresH"><div class="in"><h2 id="scoresH">Leaderboards</h2><p>Each marine reserve has its own Dive Challenge: dive inside it and find its sea life. The rarer it is in New Zealand, the more points.</p><select aria-label="Marine reserve"></select><button type="button" class="x" aria-label="Close">✕</button><div class="mine"></div><p class="said" role="status"></p><ol></ol><p class="none" hidden>No scores here yet. Be the first.</p></div></dialog>');
      box = $('scores'); box.querySelector('.x').onclick = () => box.close(); box.querySelector('select').onchange = (e) => show(e.target.value); box.onclick = (e) => { if (e.target === box) box.close(); };
      for (const t of ['keydown', 'keyup']) box.addEventListener(t, e => e.stopPropagation()); // not for swimming
    }
    const places = window.scorePlaces ? scorePlaces() : [], sel = box.querySelector('select');
    sel.innerHTML = '<option value="">' + (places.length ? 'Choose a marine reserve…' : 'The list of reserves hasn’t loaded: try again') + '</option>' + places.map(p => '<option value="' + esc(p.slug) + '">' + esc(p.short) + '</option>').join('');
    sel.value = slug || ''; if (!sel.value) sel.value = '';
    box.showModal(); await show(sel.value);
  }
  window.scoreBoard = scoreBoard;
})();
