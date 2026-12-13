# HowDeep

The seabed round New Zealand, and the depth at any point you type in, paste or click.

- **Your points**: latitude and longitude (decimal, degrees and minutes, or degrees, minutes and seconds), NZTM2000, NZMG, Topo50 grid references, or a GPX, KML or CSV file. Each gets its depth, and the list downloads as CSV or GPX. Points are kept in the browser only.
- **Map**: depths coloured and shaded, with contours. The colours follow the water on screen unless set.
- **Profile**: draw a line and see the seabed side on, with every point along it as CSV.
- **Measure**: occurd.'s distance and area tools (`measure.js`, loaded from its site).

**Not for navigation.**

## Depths

| | Near shore | Offshore |
|---|---|---|
| Source | LINZ coastal LiDAR, national 1 m DEM | GEBCO_2026 Grid |
| Spacing | 1 m | 15 arc-seconds, about 400 m |
| Coverage | surveyed stretches, as deep as the laser reached | 163° E to 175° W, 50° S to 32° S |
| Shown as | 12.3 m | ≈ 123 m |

LiDAR is used wherever it exists; GEBCO fills the rest. Heights are from roughly mean sea level. LINZ doesn't state the coastal set's vertical datum; compared with LINZ's land LiDAR (NZVD2016) on seven sheets, the median difference on land was under 0.1 m on each.

GEBCO's type identifier grid is packed in too, so each offshore reading says whether it was measured or estimated. About 54% of the sea cells in the area were measured.

## HowDeep web

`web/index.html` is a computer version (`/web/`, linked from the phone version on a wide screen as **Computer version**). Draw an area (a shape, a rectangle or a circle, up to 100 ha) for the LiDAR under it: how much was surveyed, the deepest and shallowest water (marked on the map), the average depth and the share in each depth band. **View in 3D** shows that seabed as one point a square metre (three.js, after HowTall?'s 3D view), and **Swim** in it puts you at the sea surface with game keys, diving while Space is held. While you swim, a round map of the aerial photo shows where you are, and markers coloured by group stand where sea life has been recorded (iNaturalist and GBIF, placed to within 150 m; `web/sealife.js`): swim up and open one to see what it is. Birds float at the surface, the rest are underwater. A dive that starts in a marine reserve is that reserve's challenge: you stay inside its boundary, and finds score points by how seldom they are recorded in New Zealand, nudibranchs double. Elsewhere markers just have the species' names on. Finds are kept in the browser (`web/finds.js`). The leaderboards (`web/scores.js`), one for each marine reserve, are kept by a Cloudflare Worker, `howdeep-scores`, in its own folder beside this one; `?scores=local` uses one running on your computer. It has the profile across the bottom of the screen, the same map and Layers box, and Share. Only the LiDAR is used for an area; there's no point cloud, as LINZ's coastal point clouds are only on the LINZ Data Service, which a web page can't read.

## Te Tapuwae o Rongokako

`web/tetapuwaeorongokako/index.html` is a page for Te Tapuwae o Rongokako Marine Reserve: DOC's boundary (from DOC Marine Reserves, built in), the seabed's numbers from LINZ's coastal LiDAR, a 3D view of where people snorkel at the Pouawa end, worked out from the cluster of sea-life sightings (a point every metre: coastal LiDAR, then LINZ's land LiDAR, then GEBCO past where the laser reached; a no-reading patch the LiDAR closes round stays a hole), or of what's on the map when zoomed in, and the iNaturalist sightings with photos in the reserve or within about 300 m of it, read live. The 3D view is `web/view3d.js`, shared with HowDeep web.

## How it works

Static files, no build step. `depth-data.js` and `depth-core.js` hold what both pages share. The first has the readers, with nothing of the page in it, and is also loaded by `depth-worker.js`, the background workers that work out the map's tiles; raise `TILE_V` in it when depths are worked out differently, so tiles kept on people's devices are redone. Between them: LINZ's Cloud-Optimised GeoTIFFs (one per Topo50 sheet, with overviews) read block by block straight from the [nz-coastal](https://registry.opendata.aws/nz-coastal/) bucket, so new surveys appear when LINZ adds them; GEBCO; a spot's depth (a spot with no LiDAR value but LiDAR within about 50 m is a gap, not open sea); the depth shading and its colours; the Layers box; the profile; sharing. `howdeep.css` is the shared look. `index.html` (phones, and computers) and `web/index.html` (computers) each set up their own map and panel, so a fix to the depth maths is made once, in `depth-data.js`.

GEBCO ships in `gebco/` (about 16 MB in 100 files of 2° squares, plus an overview used when zoomed out); `tools/bake-gebco.mjs` made them and says how. `surveys.json` (10 KB) is LINZ's survey outlines, simplified, drawn in pink when zoomed out (an outline only from zoom 9 to 12); `tools/bake-surveys.mjs` remakes it (re-run and push when LINZ adds a survey).

Serve the folder (`python tools/serve.py`; plain `http.server` can't send part of a file, which `surveys/` needs) and open it, or `/web/`.

## Sources

- [New Zealand Coastal Elevation](https://registry.opendata.aws/nz-coastal/), Toitū Te Whenua Land Information New Zealand, CC BY 4.0.
- GEBCO Bathymetric Compilation Group 2026 (2026). The GEBCO_2026 Grid - a continuous terrain model for oceans and land at 15 arc-second intervals. NERC EDS British Oceanographic Data Centre NOC. [doi:10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa](https://doi.org/10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa). Public domain; GEBCO does not endorse this app.
- Maps: Esri World Imagery; © OpenStreetMap contributors.

## Licence

Code: PolyForm Strict 1.0.0. Words and images: CC BY-NC-ND 4.0. See [LICENSE](LICENSE).
