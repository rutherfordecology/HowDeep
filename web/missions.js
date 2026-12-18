/* HowDeep: missions in a marine reserve's Dive Challenge. Random mission picks one that can be done in this reserve (enough kinds
   still to find, or deep enough), one you haven't won here first. Three minutes to do it: done in time, its points and its medal,
   once for each reserve. Kept on this device (howdeep.web.medals: { reserve: [mission, ...] }) and sent with your score.
   The Worker (howdeep-scores) knows the same ids and points: change both together. */
(() => {
  const KEY = 'howdeep.web.medals', TIME = 180, PTS = 25;
  const CRAB = /crab|brachyura|hermit|pagur|hemigrapsus|leptograpsus|plagusia|petrolisthes|notomithrax|halicarcinus|eriphia|cyclograpsus|ovalipes|nectocarcinus|metacarcinus|cancer\b/i;
  const LIST = [
    { id: 'nudi5', icon: '🐌', say: 'Find 5 nudibranchs', n: 5, ok: (k) => k.group === 'nudi' },
    { id: 'fish5', icon: '🐟', say: 'Find 5 kinds of fish', n: 5, top: 'fish10', ok: (k) => k.group === 'fish' },
    { id: 'weed5', icon: '🌿', say: 'Find 5 seaweeds', n: 5, top: 'weed10', ok: (k) => k.group === 'weed' },
    { id: 'crab5', icon: '🦀', say: 'Find 5 crabs', n: 5, ok: (k) => CRAB.test(k.name + ' ' + (k.common || '')) },
    { id: 'deep20', icon: '⏬', say: 'Dive to 20 m', n: 20, depth: true }];
  // Keep going to 10 in the same 3 minutes: its gold medal, triple points, in place of the 5's medal
  const TOP = { fish10: { icon: '🐟', say: 'Find 10 kinds of fish', n: 10, of: 'fish5' }, weed10: { icon: '🌿', say: 'Find 10 seaweeds', n: 10, of: 'weed5' } };
  const ptsOf = (id) => TOP[id] ? PTS * 3 : PTS;
  let got = {}; try { got = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(got)); } catch (e) {} };
  let now = null; // the mission on: { m, slug, end, have: Set of names, deep }
  const count = () => now.m.depth ? Math.floor(now.deep) : now.have.size;
  function done() { // its medal, if it's new here. A mission with a top goes on to it: the 10 replaces the 5's medal
    const n = now, mine = got[n.slug] = got[n.slug] || [], t = n.m.top && TOP[n.m.top];
    if (t && n.half) { // reached 10
      const had = mine.includes(n.m.top), before = mine.includes(n.m.id) ? PTS : 0;
      if (!had) { got[n.slug] = mine.filter(id => id !== n.m.id).concat(n.m.top); save(); }
      now = null; return { won: true, top: true, m: { icon: t.icon, say: t.say }, fresh: !had, pts: had ? 0 : PTS * 3 - before };
    }
    const fresh = !mine.includes(n.m.id) && !(t && mine.includes(n.m.top)); if (fresh) { mine.push(n.m.id); save(); }
    if (t) { n.half = true; return { won: true, more: true, m: n.m, fresh, pts: fresh ? PTS : 0 }; } // still on, to 10
    now = null; return { won: true, m: n.m, fresh, pts: fresh ? PTS : 0 };
  }
  const goal = () => now.half ? TOP[now.m.top].n : now.m.n;
  window.missions = {
    LIST, PTS, TIME,
    byId: (id) => LIST.find(m => m.id === id) || TOP[id],
    medals: (slug) => (got[slug] || []).filter(id => LIST.some(m => m.id === id) || TOP[id]),
    points: (slug) => slug ? window.missions.medals(slug).reduce((t, id) => t + ptsOf(id), 0) : Object.keys(got).reduce((t, s) => t + window.missions.points(s), 0),
    clear(slug) { delete got[slug]; save(); if (now && now.slug === slug) now = null; },
    get on() { return now; },
    // left: the kinds still to find here (their markers not opened); deepest: m, the deepest seabed known here. Null if none can be done
    pick(slug, left, deepest) {
      const can = LIST.filter(m => m.depth ? deepest >= m.n + .5 : new Set(left.filter(m.ok).map(k => k.name)).size >= m.n);
      const fresh = can.filter(m => !(got[slug] || []).includes(m.top || m.id)), from = fresh.length ? fresh : can;
      if (!from.length) return null;
      now = { m: from[Math.floor(Math.random() * from.length)], slug, end: performance.now() + TIME * 1000, have: new Set(), deep: 0 }; return now;
    },
    found(k) { if (!now || now.m.depth || !now.m.ok(k)) return null; now.have.add(k.name); return count() >= goal() ? done() : { won: false }; },
    depth(h) { if (!now || !now.m.depth) return null; now.deep = Math.max(now.deep, -h); return count() >= now.m.n ? done() : null; },
    tick(t) { if (now && t > now.end) { const m = now.m, half = now.half; now = null; return half ? { ended: true, m } : { lost: true, m }; } return null; },
    stop() { now = null; },
    // What the HUD shows: '🐌 Find 5 nudibranchs · 2 of 5 · 2:31'
    status(t) {
      if (!now) return ''; const g = goal(), s = Math.max(0, Math.ceil((now.end - t) / 1000)), c = Math.min(count(), g);
      return now.m.icon + ' ' + (now.half ? TOP[now.m.top].say + ' for triple points' : now.m.say) + ' · ' + (now.m.depth ? c + ' m' : c + ' of ' + g) + ' · ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }
  };
})();
