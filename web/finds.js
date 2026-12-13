/* HowDeep: the sea life you've found while swimming (view3d.js), and its points. Kept in this browser (localStorage).
   finds.list             [{ name, common, group, when, href, n, pts, tier, at }], newest first; n: records in New Zealand; pts null until that's known;
                          at: the marine reserves it's been found in (slugs), each of which has its own leaderboard
   finds.has(name)
   finds.add(kind, href, reserve)  the first of a kind in each reserve counts for its challenge; with no reserve it's just seen. Gives back { entry, fresh, here }
   finds.rate(entry)      works out its points, a promise; finds.catchUp() does any still to do
   finds.in(reserve), finds.total(reserve) (with none, all of them), finds.clear(reserve)
   Points are for how seldom a species is recorded in New Zealand (GBIF, which has iNaturalist's checked sightings too). A find
   only named to a genus or higher gets the least, as there's no telling how rare it is. Nudibranchs are worth double. */
(() => {
  const KEY = 'howdeep.web.finds', NZ = 6803; // iNaturalist's number for New Zealand
  const TIERS = [[50, 'Very rare', 10], [150, 'Rare', 7], [500, 'Scarce', 4], [1500, 'Uncommon', 2], [Infinity, 'Common', 1]]; // fewer records than this
  let list = []; try { list = JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) {}
  if (!Array.isArray(list)) list = [];
  for (const f of list) if (!f.s) { f.s = 2; if (f.pts != null) f.pts = Math.round(f.pts / 10); } // points were ten times as many before 1.16; s: 2 for those since
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) {} };
  const json = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(new URL(u).host + ' returned ' + r.status); return r.json(); };
  async function records(f) { // how many of it in New Zealand
    let key = f.gbifKey;
    if (!key) { const m = await json('https://api.gbif.org/v1/species/match?name=' + encodeURIComponent(f.name)); if (m.usageKey && m.matchType !== 'HIGHERRANK' && m.matchType !== 'NONE') key = m.speciesKey || m.usageKey; }
    if (key) return (await json('https://api.gbif.org/v1/occurrence/search?limit=0&country=NZ&taxonKey=' + key)).count;
    return f.inat ? (await json('https://api.inaturalist.org/v1/observations?per_page=0&place_id=' + NZ + '&taxon_id=' + f.inat)).total_results : null;
  }
  const double = (f) => f.group === 'nudi' ? 2 : 1;
  async function rate(f) {
    if (f.pts != null) return f;
    if (!/\s/.test(f.name)) { f.tier = 'Not named to species'; f.pts = double(f); }
    else {
      const n = await records(f), t = n == null ? ['', 'Rarity not known', 1] : TIERS.find(q => n < q[0]);
      f.n = n; f.tier = t[1]; f.pts = t[2] * double(f);
    }
    save(); return f;
  }
  let busy = false, next = 0;
  async function catchUp() { // those whose count didn't come, one at a time; after a miss, not for half a minute
    if (busy || performance.now() < next) return; busy = true;
    try { for (const f of list.filter(q => q.pts == null && (q.at || []).length)) await rate(f); } catch (e) { next = performance.now() + 3e4; } finally { busy = false; }
  }
  window.finds = {
    get list() { return list; }, has: (name) => list.some(f => f.name === name), rate, catchUp,
    in: (slug) => slug ? list.filter(f => (f.at || []).includes(slug)) : list,
    add(k, href, slug) {
      const old = list.find(f => f.name === k.name), here = !!slug && !(old && (old.at || []).includes(slug));
      if (old) { if (here) { (old.at = old.at || []).push(slug); save(); } return { entry: old, fresh: false, here }; }
      const f = { name: k.name, common: k.common || '', group: k.group, when: new Date().toISOString().slice(0, 10), href, inat: k.inat || 0, gbifKey: k.gbifKey || 0, n: null, pts: null, tier: '', at: slug ? [slug] : [], s: 2 };
      list.unshift(f); save(); return { entry: f, fresh: true, here };
    },
    named(name, common) { const f = list.find(q => q.name === name); if (f && !f.common) { f.common = common; save(); } },
    total: (slug) => window.finds.in(slug).reduce((t, f) => t + (f.pts || 0), 0),
    clear(slug) { for (const f of list) f.at = (f.at || []).filter(a => a !== slug); save(); } // that reserve's challenge again; they stay on the list of what you've seen
  };
})();
