/* HowDeep: missions in a marine reserve's Dive Challenge. Random mission picks one that can be done in this reserve (enough kinds
   still to find, or deep enough), one you haven't won here first. Three minutes to do it: done in time, its points and its medal,
   once for each reserve. Kept on this device (howdeep.web.medals: { reserve: [mission, ...] }) and sent with your score.
   The Worker (howdeep-scores) knows the same ids and points: change both together. */
(() => {
  const KEY = 'howdeep.web.medals', TIME = 180, PTS = 25;
  const CRAB = /crab|brachyura|hermit|pagur|hemigrapsus|leptograpsus|plagusia|petrolisthes|notomithrax|halicarcinus|eriphia|cyclograpsus|ovalipes|nectocarcinus|metacarcinus|cancer\b/i;
  const LIST = [
    { id: 'nudi5', icon: '🐌', say: 'Find 5 nudibranchs', n: 5, ok: (k) => k.group === 'nudi' },
    { id: 'fish10', icon: '🐟', say: 'Find 10 kinds of fish', n: 10, ok: (k) => k.group === 'fish' },
    { id: 'weed10', icon: '🌿', say: 'Find 10 seaweeds', n: 10, ok: (k) => k.group === 'weed' },
    { id: 'crab5', icon: '🦀', say: 'Find 5 crabs', n: 5, ok: (k) => CRAB.test(k.name + ' ' + (k.common || '')) },
    { id: 'deep20', icon: '⏬', say: 'Dive to 20 m', n: 20, depth: true }];
  let got = {}; try { got = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(got)); } catch (e) {} };
  let now = null; // the mission on: { m, slug, end, have: Set of names, deep }
  const count = () => now.m.depth ? Math.floor(now.deep) : now.have.size;
  function done() { // its medal, if it's new here
    const n = now, mine = got[n.slug] = got[n.slug] || [], fresh = !mine.includes(n.m.id); if (fresh) { mine.push(n.m.id); save(); }
    now = null; return { won: true, m: n.m, fresh, pts: fresh ? PTS : 0 };
  }
  window.missions = {
    LIST, PTS, TIME,
    byId: (id) => LIST.find(m => m.id === id),
    medals: (slug) => (got[slug] || []).filter(id => LIST.some(m => m.id === id)),
    points: (slug) => slug ? window.missions.medals(slug).length * PTS : Object.keys(got).reduce((t, s) => t + window.missions.medals(s).length * PTS, 0),
    clear(slug) { delete got[slug]; save(); if (now && now.slug === slug) now = null; },
    get on() { return now; },
    // left: the kinds still to find here (their markers not opened); deepest: m, the deepest seabed known here. Null if none can be done
    pick(slug, left, deepest) {
      const can = LIST.filter(m => m.depth ? deepest >= m.n + .5 : new Set(left.filter(m.ok).map(k => k.name)).size >= m.n);
      const fresh = can.filter(m => !(got[slug] || []).includes(m.id)), from = fresh.length ? fresh : can;
      if (!from.length) return null;
      now = { m: from[Math.floor(Math.random() * from.length)], slug, end: performance.now() + TIME * 1000, have: new Set(), deep: 0 }; return now;
    },
    found(k) { if (!now || now.m.depth || !now.m.ok(k)) return null; now.have.add(k.name); return count() >= now.m.n ? done() : { won: false }; },
    depth(h) { if (!now || !now.m.depth) return null; now.deep = Math.max(now.deep, -h); return count() >= now.m.n ? done() : null; },
    tick(t) { if (now && t > now.end) { const m = now.m; now = null; return { lost: true, m }; } return null; },
    stop() { now = null; },
    // What the HUD shows: '🐌 Find 5 nudibranchs · 2 of 5 · 2:31'
    status(t) {
      if (!now) return ''; const s = Math.max(0, Math.ceil((now.end - t) / 1000)), c = Math.min(count(), now.m.n);
      return now.m.icon + ' ' + now.m.say + ' · ' + (now.m.depth ? c + ' m' : c + ' of ' + now.m.n) + ' · ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }
  };
})();
