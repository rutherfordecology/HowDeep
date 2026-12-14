/* Works out map tiles' depths in the background, so the map never waits for them (DepthLayer in depth-core.js starts a few of
   these). The libraries' addresses come in this file's own, so they're always the ones the page uses.
   In: { id, co, offshore } to work one out, { drop: id } if it's no longer wanted. Out: { id, t, part: true } for a rough
   version, then { id, t } (t.g null: nothing there), or { id, err }. */
const q = new URLSearchParams(location.search);
importScripts(...q.getAll('lib'), 'depth-data.js?v=' + q.get('v'));
const wanted = new Set();
onmessage = async ({ data: { id, co, offshore, drop, keep } }) => {
  if (keep !== undefined) { keeping = keep; return; }
  if (drop) { wanted.delete(drop); return; }
  wanted.add(id);
  const alive = () => wanted.has(id), key = tileKey(co, offshore), send = (m) => { if (alive()) postMessage({ id, ...m }, m.t && m.t.g && !m.part ? [m.t.g.buffer, m.t.off.buffer] : []); };
  try {
    let t = await tileKept(key).catch(() => undefined);
    if (t === undefined && alive()) {
      t = await tileGrid(co, offshore, (t) => send({ t, part: true }), alive);
      if (t && t.ok) await tileKeep(key, t).catch(() => {});
    }
    send({ t });
  } catch (e) { send({ err: String(e && e.message || e) }); }
  wanted.delete(id);
};
