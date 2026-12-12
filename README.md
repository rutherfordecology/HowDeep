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

## How it works

One static `index.html`, no build step. LINZ's Cloud-Optimised GeoTIFFs (one per Topo50 sheet, with overviews) are read block by block straight from the [nz-coastal](https://registry.opendata.aws/nz-coastal/) bucket, so new surveys appear when LINZ adds them to the national grid. GEBCO ships with the app in `gebco/` (about 16 MB in 100 files of 2° squares, plus an overview used when zoomed out); `tools/bake-gebco.mjs` made them and says how.

Serve the folder (`python -m http.server`) and open it.

## Sources

- [New Zealand Coastal Elevation](https://registry.opendata.aws/nz-coastal/), Toitū Te Whenua Land Information New Zealand, CC BY 4.0.
- GEBCO Bathymetric Compilation Group 2026 (2026). The GEBCO_2026 Grid - a continuous terrain model for oceans and land at 15 arc-second intervals. NERC EDS British Oceanographic Data Centre NOC. [doi:10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa](https://doi.org/10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa). Public domain; GEBCO does not endorse this app.
- Maps: Esri World Imagery; © OpenStreetMap contributors.

## Licence

Code: PolyForm Strict 1.0.0. Words and images: CC BY-NC-ND 4.0. See [LICENSE](LICENSE).
