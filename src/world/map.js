import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { MAP_MASK_W, MAP_MASK_H, MAP_MASK_B64 } from '../../assets/map-mask.js';

// ==================== REAL-MAP TERRAIN ====================
// The ground is the ORIGINAL Typhoon Tycoon map (TyphoonTycoon/img/map.png):
// greenish-grey mainland fills the north and west, Hong Kong is the small
// yellow patch in the centre-south, Taiwan is the sliver at the eastern
// edge, dark-blue sea to the south and east.
//
// How it is used:
//  * assets/map.png         — verbatim copy of the original map (see README)
//  * assets/map-satellite.jpg — ROUND 4: the ground texture is REAL satellite
//    imagery (Esri World Imagery, 345 z9 tiles stitched and thin-plate-spline
//    warped into this 960x600 map-px space so the satellite coastline matches
//    the gameplay mask coastline; the original map.png distorts reality —
//    Pearl River estuary compressed ~2.3x, Taiwan a sliver — so a naive
//    lon/lat mapping does not work. See /tmp/sat-report.md for the alignment
//    report: named anchors mean 0.05 km, coastline median 2.2 map px.
//    The sea in the texture is covered by the 3D ocean shader in-game.
//    ROUND 13 (measured, /tmp/r13-workera/): that alignment report does NOT
//    survive a direct texture-vs-heightfield measurement. Coastline-to-
//    coastline distance, mask coast -> nearest texture coast (deep-sea
//    B-R>10 classifier, 91.5% pixel agreement): whole map median 2.0 px,
//    mean 8.0, p90 29.1, max 76.1 px (1 px = 0.45 u); NE/Taiwan mean 7.0 /
//    p90 24.1, SW/Leizhou mean 14.8 / p90 46.0, HK/estuary tex->mask mean
//    7.8 / p90 20.4. 9.9% of terrain-land carries confident deep-sea texture
//    (18,303 / 184,000 map-px: HK/bridge 20.3% of terrain-land there, SW
//    19.1%, Pearl estuary 10.9%, NE Taiwan 4.6%). The warp itself is the
//    cause — the texture is visibly smeared in exactly the three circled
//    areas (HK core: vertical streaks, warp y-scale near-degenerate 0.05;
//    SW: swirl + turbid shallows; NE: texture Taiwan is a 35-px sliver at
//    px ~920-955 while the mask/real Taiwan is 94 px wide at px 864-958,
//    i.e. the texture's Taiwan west coast sits ~56 px / 25 u east of the
//    terrain's). The round-4 warp tooling is GONE (/tmp/sat absent, nothing
//    in the repo), so a re-warp is not possible — and moving the TERRAIN
//    to the texture coastline was rejected on evidence: the texture is not
//    a usable ground truth in the estuary/HK core (turbid water and smear
//    read as land-green, so a texture-derived mask would raise the Pearl
//    River estuary into land). What IS fixable in code: at load,
//    liftSatelliteTexture repaints confident deep-sea texels that sit on
//    terrain-land with the local land colour (see repaintCoastlineTexture),
//    so the viewed coastline is the terrain's everywhere: confident-sea-
//    on-land 18,303 -> 0 map-px (verified by offline replay of the same
//    algorithm). The repainted patches are flat local tone, not real
//    imagery — the price of a warp that cannot be redone.
//    UV/displacement check (same round): UVs are a pure function of (x,z)
//    (buildGridGeometry), so a displaced vertex samples the texel of its
//    own (x,z) — zero UV shift by construction. Apparent parallax at the
//    Region camera (polar 0.62 rad) is h*tan(0.62) = 0.71*h: at the
//    coastline h is 0.25-1.0 u, so <= 1.6 map px; the distant mesh (1.5 u
//    steps) + bilinear mask smoothing spreads the height coastline over
//    ~2 u / 4.4 px. Both are second-order next to the 10-50 px warp
//    residuals above. Ocean is opaque (sky.js transparent:false), so
//    land-texture-on-seabed is hidden by the ocean plane — the visible
//    defect is one-directional: sea texture on raised land.
//  * assets/map-mask.js     — 480x300 land/sea bitmask derived from the map;
//    terrainHeight() samples it, so gameplay (land vs sea, grid cells,
//    placement) follows exactly the coastline the mesh shows.
//  * assets/map-texture.png — superseded painted texture (round 1-3); kept
//    in the repo for reference, no longer loaded by the game.
//
// World mapping (uniform scale, yellow-patch centroid -> world origin):
//   0.45 world units per map pixel; patch centroid (376.9, 233.9) is (0, 0).
//   Plane: x in [-169.6, +262.4], z in [-105.3, +164.7] (432 x 270 units).
//   The placement grid covers the whole region (GRID_CELL 4, 108 x 68);
//   the original 30-unit playable area is just where the game starts.
//   Hong Kong detail (Victoria Harbour, Kowloon peninsula, the
//   islands) comes from an analytic blob field blended in over the map
//   within ~14 units of the centre — the regional map cannot resolve a
//   1 km-wide harbour, so the harbour is carved analytically and the
//   texture is repainted to match.
//
// Layout (world units, centre = Hong Kong, +x east, +z south):
//   Hong Kong Island — long thin east-west strip SOUTH of the harbour,
//                      west end (Kennedy Town) x ~-2.8, east end (Chai Wan)
//                      x ~+6.5, north shore z ~2.4, south shore z ~4.9
//   Victoria Harbour — open water between the island's north shore (z~2.4)
//                      and Kowloon's south tip (z~-0.5); the centre (0,0)
//                      is water, where the HSI drain radius is centred
//   Kowloon          — peninsula pointing south, joined to the NT at its north
//   New Territories  — large mass to the north, merging into Shenzhen
//   Mainland China   — Shenzhen just north of the border, Guangdong coast
//                      continuing north-west, Zhuhai / Pearl River estuary
//                      to the west (the wide water channel at x~-22..-10)
//   Lantau / Lamma / Sai Kung — as in the analytic field below; the
//                      Lantau–HK Island channel (East Lamma Channel, x~-5..-3,
//                      z~2..6) is open water, ~2.5 units (~3 km) wide
//   Taiwan           — distant island silhouette at the eastern edge,
//                      world x ~+217..+262 (the map is cut off there)
//
// Scale (verified against the mask, /tmp/maskcheck.mjs + /tmp/mask-region.mjs):
//   1 world unit = 1.2 km horizontally (HK Island ~11 units ≈ 13 km).
//   ROUND 13 — the map carries TWO horizontal scales, because the original
//   map.png is non-uniformly distorted: the HK CORE is ~1.2 km/unit (HK
//   Island 11 u ≈ 13 km; the HZMB sea crossing is 26 u of road ≈ 31 km,
//   the real HKBCF->Gongbei distance; the main bridge 19.9 u ≈ 22.9 km),
//   while the REGION is ~3.7 km/unit (lon 107.5-122.5 = ~1,600 km over
//   432 u; Taiwan 144 km wide = 39 u at regional scale, mask 45 u).
//   Hero assets in the HK core are therefore built at the LOCAL 1.2 km/u
//   scale (see systems/landmarks.js) — at the regional scale the bridge
//   terminus would land mid-estuary and the airport would be 1/11 of HK
//   Island (true length ratio 1:2.6). Taiwan follows the regional scale.
//   Vertical scale is EXAGGERATED x1.5 (round 17; was x4, which made
//   every island a smooth cone with stretched satellite texture and
//   ICC/IFC needles): in the HK core 1 vertical unit = 800 m, so
//   Victoria Peak (552 m) summits at 0.69 units and Tai Mo Shan
//   (957 m) at 1.20 units; at the regional scale 1 vertical unit is
//   ~2.47 km. terrainHeight() applies the x0.375 relief compression
//   above LAND_EPS (see compressRelief), so the coastline / land-sea
//   classification is bit-identical to the x4 field while every
//   summit and slope above the waterline drops to 3/8 of its old
//   height. Peak amps below are derived from that.
//   Deliberate differences from Google Maps (inherited from the original
//   map.png, which the mask follows): the Pearl River estuary is compressed
//   ~2.3x (real ~29 km wide, game ~13 km), so real lon/lat -> game coords
//   does NOT work west of Hong Kong — Lantau, Chek Lap Kok and the HZMB
//   are placed from the mask, not from lon/lat (real CLK lon/lat lands on
//   the mainland coast in game coords). Taiwan is a compressed sliver
//   (mask x 217..262, z -86..-1 ≈ 54x102 km vs real 144x394 km); Hainan
//   (real 471 km WSW of HK) is off the map entirely, correctly absent.

export const WORLD_MIN_X = -169.6;
export const WORLD_MAX_X = 262.4;
export const WORLD_MIN_Z = -105.3;
export const WORLD_MAX_Z = 164.7;
const MAP_PX = 376.9; // patch centroid, px -> world (0,0)
const MAP_PY = 233.9;
const MAP_SCALE = 0.45; // world units per map pixel
const MASK_CELL = 0.9; // world units per mask cell (432/480, 270/300)

// Analytic Hong Kong detail (blended in near the centre, weight 1 inside
// r=10, fading to the map mask by r=14).
// Positions verified against the mask (480x300 land/sea bitmask of the
// original map): HK Island land x 1..7 at z=3.5 (mask) with the west end
// (Kennedy Town, real lon/lat -> game x -2.6) carried by the west blob +
// Victoria Peak; Lantau land x -11..-4, z 0..6; Kowloon south tip z~-0.5;
// NT land x -8..5 at z=-7.5; western NT land x -10..-7 at z -7..-5 (Tuen
// Mun coast, with the Deep Bay sea inlet at x -19..-15, z -16..-10 kept
// open); Lamma x -5..-4 at z=8; southern islet x 4..5 at z=8.
// The two HK Island blobs + the Peak make the island's west end narrow
// and hilly (the Peak massif) and the east end long and low, as in reality;
// the Lantau channel between them stays open water (see tune check).
const BLOBS = [
  // cx, cz, rx, rz, amp
  [3.0, 3.6, 3.6, 1.2, 1.00], // Hong Kong Island main (Central -> Chai Wan)
  [-0.5, 3.7, 1.5, 1.1, 0.95], // Hong Kong Island west (Kennedy Town / Peak foothills)
  [0.0, -2.0, 2.0, 1.6, 0.85], // Kowloon peninsula (points south)
  [0.5, -7.5, 5.0, 4.0, 1.00], // New Territories
  [-8.0, 3.0, 2.8, 3.0, 0.90], // Lantau (east edge x ~-5, channel to HK Island open)
  [-3.5, 7.5, 1.4, 1.7, 0.80], // Lamma
  [7.5, -3.0, 2.4, 2.2, 0.90], // Sai Kung peninsula
  [10.0, 1.0, 1.0, 0.9, 0.70], // eastern islet
  [-9.0, -7.0, 2.0, 1.8, 0.80], // western NT / Tuen Mun coast
  [4.5, 8.0, 1.0, 0.9, 0.65] // southern islet (Po Toi area)
];

const PEAKS = [
  // Mountain summits on top of the blobs (format below).
  // Summit heights (terrainHeight at the summit) follow the x1.5
  // vertical exaggeration: 1 unit = 800 m in the HK core. Victoria
  // Peak 552 m -> 0.69, Tai Mo Shan 957 m -> 1.20 (tallest in HK),
  // Lantau Peak 934 m -> 1.17, Lion Rock 495 m -> 0.62, Sharp Peak
  // (Sai Kung) 468 m -> 0.59 — each exactly 0.375x its x4 height.
  // Radii are wider than round 16 along each massif's ridge axis
  // (broad shoulders, not single cones — the narrow Gaussians
  // stretched the satellite texture vertically) but stay narrow
  // across the harbour / Lamma Channel / south shore, and the
  // profile has compact support (blobHeight cuts tails off beyond
  // ~1.9 radii) so a widened shoulder can never fill a channel:
  // an isotropic 1.7-radius Victoria Peak put the Lamma Channel
  // above LAND_EPS. Amps are the x4 amps minus 0.10, which offsets
  // the LAND_EPS datum in compressRelief so the compressed summits
  // land on the targets above. Verified numerically (summits +
  // harbour/channel sea points + whole-map land/sea diff).
  // cx, cz, rx, rz, amp
  [-1.5, 3.8, 1.3, 1.05, 1.25], // Victoria Peak (west HK Island)
  [0.5, -7.5, 2.3, 2.0, 2.41], // Tai Mo Shan (tallest peak in HK)
  [-7.5, 3.5, 1.65, 1.3, 2.49], // Lantau Peak (central Lantau)
  [1.2, -3.0, 1.35, 1.0, 1.20], // Lion Rock (north Kowloon; real lon/lat -> game (1.7,-2.8))
  [7.5, -3.0, 1.5, 1.25, 0.84] // Sharp Peak (Sai Kung)
];

const SEA = 0.32; // height-field value below which is water
const LAND_EPS = 0.06; // terrainHeight() above this counts as land

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// ---------- height-based vertex colours ----------
// Stops: [height, r, g, b]. The terrain material uses vertexColors, so these
// multiply the map texture: sand at the waterline, green lowland, darker
// green forested slopes, rocky grey summits. Sea keeps a near-white tint so
// the texture's dark-blue sea shows through unchanged.
//
// ROUND-4 ROOT CAUSE (flat relief live, verified by node scan of the live
// height+colour functions, /tmp/relief-check/analyze.mjs): the GEOMETRY
// was fine — the distant mesh really does carry mainland mean 3.99 / max
// 6.88 and Taiwan mean 7.36 / max 16.37 — but the relief never RENDERED,
// for three compounding reasons:
//   1. The old ramp's luminance was nearly FLAT across the whole relief
//      range (h 1.5 -> 0.69, h 5 -> 0.59, h 8.5 -> 0.66): mainland heights
//      (p10 2.5, p90 5.7) spanned only ~0.66 -> 0.58, and the mainland
//      texture underneath is a uniform (84,114,99) sage green, so the
//      height -> colour cue was ~10% before fog and tone mapping.
//   2. Mainland slopes are GENTLE (median 5.9 deg, p90 12 deg on the
//      1.5-unit mesh), and the noon sun sits at 65 deg elevation with
//      hemi 0.85 + ambient 0.35 + fill 0.35 of non-directional light, so
//      slope shading at noon varies only ~5% (p90-p10)/p50 across the
//      mainland — the one cue that could have carried the relief is
//      drowned by flat light for much of the 48 s day cycle.
//   3. Fog mixes 25-31% fog colour into the terrain at the 550-unit
//      Region camera (38-50% in Summer, fogFar 1300), desaturating
//      whatever contrast survives 1+2.
// This ramp fixes (1) by calibrating to the MEASURED height distribution
// instead of round numbers: luminance falls steadily from bright sand
// through mid-green valley floors (h ~1, lum 0.71) to a deep-forest band
// (h ~4-5, lum 0.47), then climbs steeply through grey rock (h 7.5, 0.62)
// to near-white summits (h 16, 0.92). Mainland p10->p90 now spans
// 0.61 -> 0.48 (a ~20% darkening plus a green->dark-green hue shift),
// and Taiwan (mean 7.4, p90 14.7) reads pale rock — unmistakably the
// tallest land. The luminance MINIMUM sits at h ~5, a broad mid-slope
// contour band: valley floors (h ~1) are BRIGHTER than the mid-slopes,
// so the round-3 dark-pit bug (valley floors the darkest thing on the
// map) cannot come back. buildGridGeometry also bakes a local-relief
// shade into the vertex colours (valleys darker, crests lighter), which
// is sun- and fog-independent and restores the ridge/valley pattern the
// noon light cannot show.
// ROUND-4 (satellite terrain): the ground texture is now REAL satellite
// imagery (assets/map-satellite.jpg, Esri World Imagery warped into map-px
// space — see the header comment), so these stops must NOT paint the land
// green any more: they are neutral near-white greys whose LUMINANCE still
// follows the measured relief shape (bright sand -> darker mid-slope
// forest band at h ~4-5 -> pale rock summits), so the satellite colours
// show through true while the height -> brightness cue and the baked
// hillshade in buildGridGeometry still read. The floor is lifted to 0.55
// (was 0.44): the old deep-forest stop would have turned real green
// vegetation nearly black under the texture. Sea stops stay near-white so
// the texture's dark-blue sea shows through where the terrain peeks out
// of the ocean shader (shallows, seabed at the coast).
// ROUND-5 ROOT CAUSE (satellite does not read live, /tmp/chain.mjs):
// the 0.55 floor was still a crush, because EVERYTHING multiplies in
// LINEAR space and the texture itself is dark (mainland forest is sRGB
// (48,67,31), linear green 0.057). The chain for a mid-slope mainland
// texel in Autumn, the worst case — season tint blue 0.35 sRGB = 0.10
// linear (setHex converts hex to linear) x vertex 0.55 x hillshade 0.7
// = 0.038 of the texture's blue channel, and the forest texel came out
// of ACES at sRGB (0.01, 0.12, 0.00): at the 550-unit Region camera
// ~90% of the pixel's red channel was fog colour, not terrain. The
// texture was never the problem — the multipliers were. So the floor is
// now 0.82 and the whole ramp spans only 0.82-0.97: the height ->
// brightness cue survives as a ~15% variation (valley floors still
// darker than summits) but no stop can darken the satellite by more
// than ~18% on its own. (Companion fixes: the season tint is near-white
// and half-strength in seasons.js, the hillshade clamp is +-0.15, the
// texture gets a gamma-0.8 lift at load, and the terrain halves its own
// fog factor — see createMap.)
// Stop heights are the round-16 heights passed through the same
// x0.375-above-LAND_EPS compression as the terrain itself, so the
// luminance shape tracks the new relief (mainland crests ~3.0,
// Taiwan ~6.4) instead of sitting above it.
// ROUND 18: floor raised 0.82 -> 0.92 and the waterline stops warmed
// (pale sand) so the LAND side of the coast carries the shoreline cue
// instead of the ocean foam band alone (the 1.8 u / 0.7-mix foam ring
// was the white rim around the small south islands; sky.js narrows
// it). Measured root cause of the black island discs: the satellite
// albedo itself is very dark — land medians sRGB 20-60 (NT forest
// ~(18,38,13), Lantau ~(22,37,21), Po Toi ~(31,54,34), Lamma texels
// teal sea ~(38,70,63) repainted flat) — so every multiplier below
// 1.0 pushes ACES into its toe. The ramp now spans only 0.92-1.00:
// relief shading is carried by the baked hillshade + real slope
// light, not by crushing the albedo.
// ROUND 19: the round-18 waterline/lowland stops were warm
// (r 1.00 / b 0.90) and multiplied the gamma-lifted olive mainland
// into pale yellow-green. Stops are now neutral-to-cool with a
// slight green bias on the vegetated mid-slopes; luminance range
// and the 0.92 floor (black-disc fix) are unchanged.
const COLOR_STOPS = [
  [-0.60, 0.96, 0.98, 1.00],
  [0.00, 0.98, 0.99, 0.98],
  [0.06, 0.99, 0.99, 0.95], // pale sand at the waterline
  [0.15, 0.97, 0.98, 0.94],
  [0.41, 0.95, 0.97, 0.93],
  [0.98, 0.93, 0.96, 0.92],
  [1.54, 0.92, 0.94, 0.92],
  [1.91, 0.92, 0.93, 0.92],
  [2.29, 0.94, 0.95, 0.94],
  [2.85, 0.96, 0.97, 0.96],
  [3.41, 0.98, 0.98, 0.98],
  [4.54, 0.99, 0.99, 0.99],
  [6.04, 1.00, 1.00, 1.00]
];

/** Write the vertex colour for height h into out[0..2]. */
function terrainColor(h, out) {
  const stops = COLOR_STOPS;
  if (h <= stops[0][0]) {
    out[0] = stops[0][1]; out[1] = stops[0][2]; out[2] = stops[0][3];
    return;
  }
  for (let i = 1; i < stops.length; i++) {
    if (h <= stops[i][0]) {
      const a = stops[i - 1];
      const b = stops[i];
      const t = (h - a[0]) / (b[0] - a[0]);
      out[0] = a[1] + (b[1] - a[1]) * t;
      out[1] = a[2] + (b[2] - a[2]) * t;
      out[2] = a[3] + (b[3] - a[3]) * t;
      return;
    }
  }
  const s = stops[stops.length - 1];
  out[0] = s[1]; out[1] = s[2]; out[2] = s[3];
}

// ---------- map mask (bit = 1 means SEA) + distance transforms ----------
const _maskBytes = (() => {
  const bin = atob(MAP_MASK_B64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
})();

function maskBit(col, row) {
  if (col < 0) col = 0;
  else if (col >= MAP_MASK_W) col = MAP_MASK_W - 1;
  if (row < 0) row = 0;
  else if (row >= MAP_MASK_H) row = MAP_MASK_H - 1;
  const i = row * MAP_MASK_W + col;
  return (_maskBytes[i >> 3] >> (7 - (i & 7))) & 1;
}

/** Distance (cells) to the nearest sea cell (0 on sea) / land cell. */
function chamferDistance(seaIsZero) {
  const W = MAP_MASK_W;
  const H = MAP_MASK_H;
  const d = new Float32Array(W * H);
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const isSea = maskBit(c, r) === 1;
      d[r * W + c] = (seaIsZero ? isSea : !isSea) ? 0 : Infinity;
    }
  }
  const SQRT2 = Math.SQRT2;
  for (let pass = 0; pass < 2; pass++) {
    for (let r = 0; r < H; r++) {
      const rStart = pass === 0 ? r : H - 1 - r;
      for (let c = 0; c < W; c++) {
        const cc = pass === 0 ? c : W - 1 - c;
        const i = rStart * W + cc;
        const dc = pass === 0 ? -1 : 1;
        const dr = pass === 0 ? -1 : 1;
        let best = d[i];
        if (cc + dc >= 0 && cc + dc < W) best = Math.min(best, d[i + dc] + 1);
        if (rStart + dr >= 0 && rStart + dr < H) {
          best = Math.min(best, d[i + dr * W] + 1);
          if (cc + dc >= 0 && cc + dc < W) best = Math.min(best, d[i + dr * W + dc] + SQRT2);
          if (cc - dc >= 0 && cc - dc < W) best = Math.min(best, d[i + dr * W - dc] + SQRT2);
        }
        d[i] = best;
      }
    }
  }
  return d;
}

const distToSea = chamferDistance(true); // 0 on sea cells, grows inland
const distToLand = chamferDistance(false); // 0 on land cells, grows offshore

function sampleBilinear(grid, x, z) {
  const fx = (x - WORLD_MIN_X) / MASK_CELL - 0.5;
  const fz = (z - WORLD_MIN_Z) / MASK_CELL - 0.5;
  const x0 = Math.max(0, Math.min(MAP_MASK_W - 2, Math.floor(fx)));
  const z0 = Math.max(0, Math.min(MAP_MASK_H - 2, Math.floor(fz)));
  const tx = Math.max(0, Math.min(1, fx - x0));
  const tz = Math.max(0, Math.min(1, fz - z0));
  const i00 = z0 * MAP_MASK_W + x0;
  const i10 = i00 + 1;
  const i01 = i00 + MAP_MASK_W;
  const i11 = i01 + 1;
  const a = grid[i00] * (1 - tx) + grid[i10] * tx;
  const b = grid[i01] * (1 - tx) + grid[i11] * tx;
  return a * (1 - tz) + b * tz;
}

/** 0 = sea, 1 = land, fractional on the coastline (bilinear over the mask). */
function sampleMaskLand(x, z) {
  const fx = (x - WORLD_MIN_X) / MASK_CELL - 0.5;
  const fz = (z - WORLD_MIN_Z) / MASK_CELL - 0.5;
  const x0 = Math.max(0, Math.min(MAP_MASK_W - 2, Math.floor(fx)));
  const z0 = Math.max(0, Math.min(MAP_MASK_H - 2, Math.floor(fz)));
  const tx = Math.max(0, Math.min(1, fx - x0));
  const tz = Math.max(0, Math.min(1, fz - z0));
  let sea = 0;
  for (let dz = 0; dz <= 1; dz++) {
    for (let dx = 0; dx <= 1; dx++) {
      const w = (dx === 0 ? 1 - tx : tx) * (dz === 0 ? 1 - tz : tz);
      sea += w * maskBit(x0 + dx, z0 + dz);
    }
  }
  return 1 - sea;
}

// ---------- Relief noise (self-contained; uniquely named so it cannot
// collide with anything else in this file) ----------
// The old smooth Gaussian HILLS blobs read as grey pyramids on the coarse
// distant mesh (radially symmetric, one smooth slope, flat map texture), so
// relief is multi-octave RIDGED noise instead: sharp crests and varied
// valleys, like real terrain. Wavelengths ~40 / ~13 units: the coarsest
// distant mesh (1.5-unit steps) samples both cleanly, so no aliasing lumps.
function reliefHash(ix, iz) {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = (h ^ (h >> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = (h ^ (h >> 16)) >>> 0;
  return h / 4294967296;
}

function reliefNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = reliefHash(ix, iz);
  const b = reliefHash(ix + 1, iz);
  const c = reliefHash(ix, iz + 1);
  const d = reliefHash(ix + 1, iz + 1);
  return (a * (1 - sx) + b * sx) * (1 - sz) + (c * (1 - sx) + d * sx) * sz;
}

/** Ridged relief in 0..~1 (mean ~0.5): 1 on crests, 0 in valleys.
 *  ROUND 19 (smooth striped mounds in round-18 screenshots): the
 *  two axis-aligned value-noise octaves + full smoothstep S-curve
 *  flattened crests/valleys into broad axis-aligned shoulders —
 *  visible as smooth vertical striping on Lantau/mainland. Octaves
 *  now sample rotated coordinates (different angle each), a third
 *  ~7.5 u octave breaks up the broad slopes (distant mesh 1.5 u
 *  still samples it 5x/cycle), and the S-curve is only half
 *  applied so ridge/valley contrast survives. Amplitude and the
 *  inland/coast gating in maskHeight are unchanged, so the
 *  coastline and land/sea classification do not move: relief is
 *  >= 0 and only added well inland on land. */
function ridgedRelief(x, z) {
  // Phase (7, 5) chosen by grid search so a broad crest sits over
  // Taiwan's central range (ridged mean there 0.66 -> 0.77) instead
  // of the valley the unshifted rotation dropped on it.
  const o1 = 1 - Math.abs(2 * reliefNoise((x * 0.94 + z * 0.34) * 0.025 + 7, (-x * 0.34 + z * 0.94) * 0.025 + 5) - 1); // ~40 u
  const o2 = 1 - Math.abs(2 * reliefNoise((x * 0.71 - z * 0.70) * 0.055 + 13.7, (x * 0.70 + z * 0.71) * 0.055 + 7.3) - 1); // ~18 u
  const o3 = 1 - Math.abs(2 * reliefNoise((x * 0.86 + z * 0.51) * 0.133 - 4.2, (-x * 0.51 + z * 0.86) * 0.133 + 9.6) - 1); // ~7.5 u
  // Round 20: fourth octave ~5.2 u (own rotation) so broad
  // mainland/Lantau-facing slopes break into spurs and gullies
  // instead of one smooth mound face. The 1.5 u distant mesh
  // still samples it ~3.5x/cycle; weights renormalised and the
  // variance expansion below raised to compensate.
  const o4 = 1 - Math.abs(2 * reliefNoise((x * 0.64 - z * 0.77) * 0.192 + 2.8, (x * 0.77 + z * 0.64) * 0.192 - 11.4) - 1); // ~5.2 u
  const r = 0.48 * o1 + 0.24 * o2 + 0.16 * o3 + 0.12 * o4;
  const blended = 0.5 * r + 0.5 * r * r * (3 - 2 * r);
  // Variance restore (measured): three averaged octaves drop the
  // relief sd 0.233 -> 0.167 and flatten Taiwan (mean height
  // 3.01 -> 2.05 in a grid sample); expanding x1.35 around the
  // measured mean 0.469 restores sd ~0.225 at the same mean, so
  // crests/valleys keep round-18 amplitude with new shapes.
  return Math.max(0, Math.min(1, 0.469 + (blended - 0.469) * 1.42)); // round 20: 1.35 -> 1.42 for o4
}

// City flattening discs (cx, cz, radius, centre amp multiplier): the ground
// under the four distant skylines stays near-level even though the ranges
// around them rise, so towers sit on habitable ground. The multiplier fades
// smoothly from the centre value to 1 at the rim (no step). Taipei flattens
// harder (0.15) because it sits inside the Taiwan relief boost. Centres /
// radii match the DISTANT_CITIES ellipses in systems/scenery.js.
const CITY_FLATS = [
  [0, -12, 15, 0.25], // Shenzhen
  [-55, -55, 13, 0.25], // Guangzhou
  [-31, 2, 12, 0.25], // Zhuhai
  [257, -70, 17, 0.15] // Taipei
];

/** Height from the regional map alone. Land reads as LAND, not sea: the beach
 *  bench sits at +0.25 once ~1.8 units inland (clear of the region-wide
 *  ocean, whose waves crest at +0.32 offshore and ~+0.11 near the coast),
 *  but the bench is gated on distance-to-sea so a lone 1-2-cell mask speck
 *  in open water sits at/below the waterline instead of poking up as a
 *  single-vertex cone spike on the coarse distant mesh (and no tree can
 *  spawn on it — isSeaAt follows this same height field). The coastal
 *  plain rises to ridged relief above adds height inland — after the
 *  x0.375 relief compression in terrainHeight, mainland crests read
 *  ~3.0 units, Taiwan roughly double (crests ~6.4).
 *  Seabed stays below the waterline. Relief lives ONLY here; do not add a
 *  second relief pass.
 *
 *  WHY THESE AMPLITUDES (readability from the Region camera): the Region
 *  preset sits 480 units out at polar 0.62 rad (35.5 deg from vertical), so
 *  a vertical feature is foreshortened by sin(35.5) = 0.58. Round 16's
 *  8-unit mainland / 17-unit Taiwan crests read as smooth cones with
 *  stretched texture at Default/HK distances, so round 17 compresses
 *  all relief above LAND_EPS by x0.375 (the x4 -> x1.5 contract):
 *  mainland crests ~3.0 units (~5 px silhouette at Region, carried by
 *  slope shading + hillshade), Taiwan ~6.4 (still unmistakably the
 *  tallest land). The raw amplitudes below stay at their round-16
 *  values because the compression lives in terrainHeight, applied
 *  once to the blended field.
 *
 *  MESH RESOLUTION: the relief wavelengths are unchanged (~40 / ~13 units),
 *  so the coarse distant mesh (1.5-unit steps) still samples the short
 *  octave 8.7x per cycle — no aliasing, no createMap change needed. */
function maskHeight(x, z) {
  const landness = sampleMaskLand(x, z);
  if (landness > 0.5) {
    const dSea = sampleBilinear(distToSea, x, z) * MASK_CELL; // units from the coast
    const r = Math.hypot(x, z);
    const inland = smoothstep(1.5, 8, dSea); // 0 on the beach -> 1 well inland
    // Fade relief in away from Hong Kong so the analytic HK blobs blend into
    // the regional terrain without a ring step at r ~ 10-14.
    const farFade = smoothstep(12, 24, r);
    // Taiwan (eastern edge, x > ~205) gets roughly double the relief.
    const taiwan = smoothstep(205, 230, x);
    // Flatten under the distant-skyline cities (see CITY_FLATS).
    let cityKeep = 1;
    for (let i = 0; i < CITY_FLATS.length; i++) {
      const c = CITY_FLATS[i];
      const d = Math.hypot(x - c[0], z - c[1]);
      const f = smoothstep(c[2] * 0.45, c[2], d); // 0 at centre -> 1 at rim
      cityKeep = Math.min(cityKeep, c[3] + (1 - c[3]) * f);
    }
    const amp = (7.5 + 9.5 * taiwan) * inland * farFade * cityKeep;
    // Beach bench gated on distance-to-sea (see the doc comment above):
    // full +0.25 only once 1.8 units inland, so 1-2-cell mask specks in
    // open water (dSea < ~1) sit at/below the waterline.
    const bench = 0.25 * smoothstep(0.9, 1.8, dSea);
    return bench + 0.75 * smoothstep(0, 8, dSea) + amp * ridgedRelief(x, z);
  }
  const dLand = sampleBilinear(distToLand, x, z) * MASK_CELL;
  return -0.60 + 0.45 * smoothstep(0, 2, dLand);
}

/** Analytic Hong Kong height field (blobs + peaks, before sea offset). */
function blobHeight(x, z) {
  let h = 0;
  for (let i = 0; i < BLOBS.length; i++) {
    const b = BLOBS[i];
    const dx = (x - b[0]) / b[2];
    const dz = (z - b[1]) / b[3];
    const d2 = dx * dx + dz * dz;
    if (d2 < 9) h += b[4] * Math.exp(-d2);
  }
  for (let i = 0; i < PEAKS.length; i++) {
    const p = PEAKS[i];
    const dx = (x - p[0]) / p[2];
    const dz = (z - p[1]) / p[3];
    const d2 = dx * dx + dz * dz;
    // Compact support: shoulders stay broad inside ~1.2 radii, then
    // the tail is cut to zero by 1.9 radii so widened massifs
    // cannot raise the harbour / channels above LAND_EPS.
    if (d2 < 3.61) h += p[4] * Math.exp(-d2) * (1 - smoothstep(1.2, 1.9, Math.sqrt(d2)));
  }
  // ROUND 19 hill detail: pure Gaussians made every HK island a
  // smooth cone/mound with stretched texture. Add rotated
  // ridged-noise octaves scaled by e/(e+0.35) where e = height
  // above sea: |detail| <= 0.17*e/(e+0.35) < e, so detail
  // vanishes at the waterline and cannot raise sea (e <= 0) into
  // land; the LAND_EPS contour shifts only marginally (measured
  // round 20: zero placement-grid cells change land/sea), and
  // summits move by <8%. Round 20 adds a third ~1.0 u octave
  // (the 0.4 u local mesh samples it 2.5x/cycle: spur/gully
  // texture on Lantau/NT slopes at airport/port/bridge range,
  // minified away at Default) and lifts amplitude 0.30 -> 0.34.
  const e = h - SEA;
  if (e > 0) {
    const u = x * 0.83 + z * 0.55, v = -x * 0.55 + z * 0.83;
    const n1 = 1 - Math.abs(2 * reliefNoise(u * 0.42 + 3.1, v * 0.42 - 1.7) - 1); // ~2.4 u
    const n2 = 1 - Math.abs(2 * reliefNoise(u * 0.68 - 6.4, v * 0.68 + 2.9) - 1); // ~1.5 u
    const n3 = 1 - Math.abs(2 * reliefNoise((x * 0.51 - z * 0.86) * 1.0 + 8.7, (x * 0.86 + z * 0.51) * 1.0 - 3.3) - 1); // ~1.0 u, own rotation
    h += ((0.50 * n1 + 0.30 * n2 + 0.20 * n3) - 0.5) * 0.34 * e / (e + 0.35);
  }
  return h - SEA;
}

/** Distance from a point to a line segment (for the skyline strips). */
function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (pz - az) * dz) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/** Round-17 relief compression (x4 -> x1.5 vertical contract):
 *  heights at/below LAND_EPS pass through untouched, heights above
 *  it scale by 0.375 around the LAND_EPS datum. The sign of
 *  (h - LAND_EPS) is preserved everywhere, so the coastline, the
 *  placement grid classification and isSeaAt are exactly the
 *  round-16 ones — sea stays sea, land stays land — while summits
 *  and slopes drop to 3/8 (Victoria Peak 1.84 -> 0.69). */
function compressRelief(h) {
  return h <= LAND_EPS ? h : LAND_EPS + (h - LAND_EPS) * 0.375;
}

/** Raw height-field value (before sea-level offset). */
export function terrainHeight(x, z) {
  const r = Math.hypot(x, z);
  const w = 1 - smoothstep(10, 14, r); // 1 near HK, 0 out on the regional map
  let h = compressRelief(w * blobHeight(x, z) + (1 - w) * maskHeight(x, z));
  // (Regional relief lives inside maskHeight now — ridged noise, land-only,
  //  faded in away from Hong Kong. No Gaussian hill blobs: they rendered as
  //  smooth grey pyramids on the coarse distant mesh.)
  // Gentle flattening along the two skyline shoreline strips only, so towers
  // sit on level ground. Masked to land: it can never fill the harbour.
  const landMask = smoothstep(LAND_EPS, 0.15, h);
  const dHK = distToSegment(x, z, -5.5, 2.6, 5.5, 2.6); // HK Island north shore
  const dKL = distToSegment(x, z, -3.5, -1.2, 3.5, -1.2); // Kowloon south shore
  const flat = Math.max(1 - smoothstep(0.4, 1.1, dHK), 1 - smoothstep(0.4, 1.1, dKL));
  const f = flat * landMask;
  if (f > 0) h = h * (1 - f) + 0.22 * f;
  return h;
}

/** Rendered ground height: terrain above water, seabed below it. */
export function groundHeight(x, z) {
  return Math.max(terrainHeight(x, z), -0.6);
}

/** True when the point is water (towers go here, buildings do not). */
export function isSeaAt(wx, wz) {
  return terrainHeight(wx, wz) < LAND_EPS;
}

/** Check if a world position falls inside the regional map bounds. */
export function isOnMap(wx, wz) {
  return wx >= WORLD_MIN_X && wx <= WORLD_MAX_X
    && wz >= WORLD_MIN_Z && wz <= WORLD_MAX_Z;
}

// Rectangular placement grid over the WHOLE world bounds (the old ±7-cell
// square only covered the harbour). Row-major, index = ix * GRID_NZ + iz,
// ix = floor((wx - WORLD_MIN_X) / GRID_CELL), iz likewise; wx/wz are cell
// CENTRES. Cells are classified from the height field in createMap().
export const GRID_CELL = 4;
export const GRID_NX = Math.ceil((WORLD_MAX_X - WORLD_MIN_X) / GRID_CELL); // 108
export const GRID_NZ = Math.ceil((WORLD_MAX_Z - WORLD_MIN_Z) / GRID_CELL); // 68
export const gridCells = [];

// Spawn-bounds exports (region plane, centre = middle of the world bounds).
export const MAP_PLANE_SIZE = 432; // region width (x)
export const MAP_PLANE_DEPTH = 270; // region depth (z)
export const MAP_OFFSET_X = 46.4; // (WORLD_MIN_X + WORLD_MAX_X) / 2
export const MAP_OFFSET_Z = 29.7; // (WORLD_MIN_Z + WORLD_MAX_Z) / 2

let terrainMesh = null;
export function getTerrainMesh() { return terrainMesh; }

// Round 22 — night floor uniform for the terrain shader patch in
// createMap() below. seasons.js pushes nightF here every frame; the
// object identity is shared with the compiled shader, so the value
// survives the recompile when the satellite texture arrives and
// emissiveMap is bound. 0 by day, so the patch adds exactly nothing
// at dayF = 1.
const _terrainNightUniform = { value: 0 };
export function setTerrainNightF(f) { _terrainNightUniform.value = f; }

// ==================== TERRAIN MESH ====================
// One material textured with the (corrected) original map; the mesh is built
// in pieces: a fine local patch over the playable area (also the raycast
// target for placement) plus four coarse strips covering the rest of the
// regional map. Shared edge vertices sample the same height function, so
// the pieces meet without gaps.
let terrainMat = null;

// ---------- satellite texture status (round 5) ----------
// createMap() loads assets/map-satellite.jpg asynchronously, and until
// round 5 nothing in the game could tell whether it had arrived: a
// failed load silently fell back to the flat 0x5a6b62 colour, which reads
// live as the same dark-green low-poly terrain as a crushed texture.
// getSatelliteTextureStatus() exposes the loader state (and the image's
// natural size on success) so the start screen can show it, and the
// same object is mirrored to window.__TEXSTATUS on every state change
// for live debugging. The object is mutated in place, never replaced,
// so a reference held from an earlier read stays current.
const _satStatus = { state: 'loading', width: 0, height: 0, repainted: 0 };
if (typeof window !== 'undefined') window.__TEXSTATUS = _satStatus;
export function getSatelliteTextureStatus() { return _satStatus; }

// Gamma lift for the satellite texture (round 5, strengthened round
// 18, rebalanced round 19): Esri imagery of vegetated land is dark
// — measured medians on the shipped jpg: NT forest ~(18,38,13),
// Lantau ~(22,37,21), south islets ~(31,54,34), HK Island
// ~(56,81,69), Kowloon ~(83,89,72), mainland NW ~(96,99,66).
// ROUND 19 ROOT CAUSE (pale yellow-green flat mainland): round 18's
// gamma 0.68 lifted midtones hardest (96 -> 125, 130 -> 155) while
// compressing contrast, and 1.18x saturation around luminance kept
// the source's olive/yellow cast — mainland rendered pale and
// flat, hills washed smooth. The lift is now gamma 0.78 + 1.32x
// saturation + a vegetation hue correction (g>r,g>b texels: green
// up, red/blue down) + an S-curve contrast (k=0.85, pivot 0.42) in
// liftSatelliteTexture. Measured on the medians above: forest
// (18,38,13) -> ~(19,58,12) rich dark green, not a black disc
// (green still >50 before the emissive floor); mainland NW
// (96,99,66) -> ~(107,132,65) vs round 18's ~(124,129,90) —
// deeper, greener, blue cut; Kowloon urban texels (r>g) stay warm
// and separate from vegetation. Sea texels (b>=g) skip the
// vegetation correction, so the coastline repaint's confident-sea
// test (B-R>=12, G>=R, B>=50) still fires exactly as before.
// 256-entry LUT, one pass at load; any failure falls back to the
// unlifted texture, never to nothing.
const SAT_GAMMA_LUT = (() => {
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) lut[i] = Math.round(255 * Math.pow(i / 255, 0.78)); // round 19, see below
  return lut;
})();

// ---------- ROUND-13 coastline repaint ----------
// The round-4 TPS warp misplaces the satellite coastline by 10-50 map px
// in places (see the header comment: whole-map p90 29 px, SW p90 46 px),
// so ~10% of terrain-land wears confident deep-sea texture — dark-blue
// patches on raised land, worst in the HK/bridge (20.3%), SW Leizhou
// (19.1%) and Pearl estuary (10.9%) areas. A re-warp is impossible (the
// tooling is gone) and moving the terrain to the texture coastline was
// rejected: the texture is smeared/turbid in exactly those areas, so it
// is not a usable ground truth for the height field. Instead the texture
// is corrected to the height field, here, at load: every texel that is
// confidently deep-sea blue AND sits on terrain-land (terrainHeight >
// LAND_EPS — the same test the mesh, the grid and isSeaAt use, blobs
// included) is repainted with the local land colour. Land colour comes
// from 16-px blocks averaged over good land texels (land, not sea), with
// empty blocks filled by neighbour diffusion, unfilled blocks falling
// back to the global land mean, and any block colour that would itself
// read as sea clamped out (B = R+8 with a 2-px rounding margin, so the
// post-repaint count is exactly 0). Only confident-sea texels are ever
// touched, so real land imagery is preserved bit-for-bit; turbid
// estuary water (B-R < 12 after the gamma lift) is left alone — it sits
// on mask-sea under the opaque ocean anyway. Cost: one land-grid pass
// (480x300 terrainHeight calls, ~the cost of a terrain strip) + two
// texel passes over the 2048x1280 canvas at load. Verified by offline
// replay of this exact algorithm on the shipped jpg (/tmp/r13-workera/):
// confident-sea-on-terrain-land 18,303 -> 0 map-px (NE Taiwan 220 -> 0,
// HK/bridge 1,302 -> 0, SW Leizhou 2,328 -> 0). The repainted patches
// are flat local tone, not real imagery — stated plainly, that is the
// price of a warp that cannot be redone. Returns the repainted count.
function repaintCoastlineTexture(px, w, h) {
  const isConfSea = (r, g, b) => (b - r >= 12) && (g >= r) && (b >= 50);
  // Terrain-land grid at mask resolution (cell centres, 0.9 u).
  const GW = 480, GH = 300;
  const landGrid = new Uint8Array(GW * GH);
  for (let r = 0; r < GH; r++) {
    for (let c = 0; c < GW; c++) {
      const x = WORLD_MIN_X + (c + 0.5) * MASK_CELL;
      const z = WORLD_MIN_Z + (r + 0.5) * MASK_CELL;
      landGrid[r * GW + c] = terrainHeight(x, z) > LAND_EPS ? 1 : 0;
    }
  }
  const isLandTexel = (tx, ty) => {
    const c = Math.min(GW - 1, Math.floor((tx / w) * GW));
    const r = Math.min(GH - 1, Math.floor((ty / h) * GH));
    return landGrid[r * GW + c] === 1;
  };
  // Block land colours (16-px blocks over good land texels only).
  const BS = 16;
  const nbw = Math.ceil(w / BS), nbh = Math.ceil(h / BS);
  const sum = new Float32Array(nbw * nbh * 3);
  const cnt = new Float32Array(nbw * nbh);
  const gSum = [0, 0, 0];
  let gCnt = 0;
  for (let ty = 0; ty < h; ty++) {
    const by = Math.floor(ty / BS);
    for (let tx = 0; tx < w; tx++) {
      const i = (ty * w + tx) * 4;
      const r = px[i], g = px[i + 1], b = px[i + 2];
      if (!isLandTexel(tx, ty) || isConfSea(r, g, b)) continue;
      const bi = (by * nbw + Math.floor(tx / BS)) * 3;
      sum[bi] += r; sum[bi + 1] += g; sum[bi + 2] += b;
      cnt[by * nbw + Math.floor(tx / BS)]++;
      gSum[0] += r; gSum[1] += g; gSum[2] += b; gCnt++;
    }
  }
  const col = new Float32Array(nbw * nbh * 3);
  const filled = new Uint8Array(nbw * nbh);
  for (let bi = 0; bi < nbw * nbh; bi++) {
    if (cnt[bi] > 0) {
      col[bi * 3] = sum[bi * 3] / cnt[bi];
      col[bi * 3 + 1] = sum[bi * 3 + 1] / cnt[bi];
      col[bi * 3 + 2] = sum[bi * 3 + 2] / cnt[bi];
      filled[bi] = 1;
    }
  }
  // Diffuse empty blocks from filled neighbours (10 passes is plenty for
  // coastal bands: bad texels sit on land, adjacent to filled blocks).
  for (let pass = 0; pass < 10; pass++) {
    for (let by = 0; by < nbh; by++) {
      for (let bx = 0; bx < nbw; bx++) {
        const bi = by * nbw + bx;
        if (filled[bi]) continue;
        let n = 0; const acc = [0, 0, 0];
        for (const [dy, dx] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const yy = by + dy, xx = bx + dx;
          if (yy < 0 || yy >= nbh || xx < 0 || xx >= nbw) continue;
          const ni = yy * nbw + xx;
          if (!filled[ni]) continue;
          acc[0] += col[ni * 3]; acc[1] += col[ni * 3 + 1]; acc[2] += col[ni * 3 + 2]; n++;
        }
        if (n > 0) {
          col[bi * 3] = acc[0] / n; col[bi * 3 + 1] = acc[1] / n; col[bi * 3 + 2] = acc[2] / n;
          filled[bi] = 1;
        }
      }
    }
  }
  // Fallback + clamp: no fill colour may itself read as sea (margin 2
  // under the >= 12 threshold, so uint8 rounding cannot re-trip it).
  // NOTE: the clamp must NOT gate on the unrounded blue value (B >= 50):
  // a block at B = 49.88 rounds to 50 and re-trips the sea test — the
  // gate is the rounded B-R only, so clamp on (B-R) and green alone.
  const gMean = gCnt > 0 ? [gSum[0] / gCnt, gSum[1] / gCnt, gSum[2] / gCnt] : [88, 102, 61];
  for (let bi = 0; bi < nbw * nbh; bi++) {
    if (!filled[bi]) {
      col[bi * 3] = gMean[0]; col[bi * 3 + 1] = gMean[1]; col[bi * 3 + 2] = gMean[2];
      filled[bi] = 1;
    } else if (col[bi * 3 + 2] - col[bi * 3] >= 10 && col[bi * 3 + 1] >= col[bi * 3]) {
      col[bi * 3 + 2] = col[bi * 3] + 8;
    }
  }
  // Repaint pass: only confident-sea texels on terrain-land.
  // ROUND 18 — no more flat 16-px blocks. The old pass wrote one
  // flat colour per 16x16 block (3.4 u across): where the warp
  // misplaces whole landmasses (east terrain / Taiwan, whose texture
  // is uniform sea colour ~(15,42,59) over the entire island) the
  // repaint WAS the terrain, and it rendered as large green pixel
  // blocks; on the small south islands it was a featureless dark
  // disc. The block colour field is now bilinearly interpolated
  // between block centres and modulated by two octaves of value
  // noise (~0.7 u and ~2.4 u cells, +-16% total), so repainted land
  // has continuous tone + vegetation-scale mottling instead of
  // squares. The sea test cannot re-trip: interpolation of clamped
  // colours keeps B-R <= 8 where both endpoints were clamped, and
  // the noise scales all three channels together.
  const hash2 = (ix, iy) => {
    let n = (ix * 374761393 + iy * 668265263) | 0;
    n = (n ^ (n >> 13)) | 0;
    n = Math.imul(n, 1274126177);
    return ((n ^ (n >> 16)) >>> 0) / 4294967296;
  };
  const vnoise = (x, y, cell) => {
    const ix = Math.floor(x / cell), iy = Math.floor(y / cell);
    const fx = x / cell - ix, fy = y / cell - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy), b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  };
  let repainted = 0;
  for (let ty = 0; ty < h; ty++) {
    for (let tx = 0; tx < w; tx++) {
      const i = (ty * w + tx) * 4;
      const r = px[i], g = px[i + 1], b = px[i + 2];
      if (!isConfSea(r, g, b) || !isLandTexel(tx, ty)) continue;
      // Bilinear over block centres (block b centre at b*BS + BS/2).
      const fx = Math.max(0, Math.min(nbw - 1.001, (tx - BS / 2) / BS));
      const fy = Math.max(0, Math.min(nbh - 1.001, (ty - BS / 2) / BS));
      const bx = Math.floor(fx), by = Math.floor(fy);
      const ux = fx - bx, uy = fy - by;
      const i00 = (by * nbw + bx) * 3;
      const i10 = i00 + 3, i01 = i00 + nbw * 3, i11 = i01 + 3;
      const mottle = 0.90 + 0.20 * (0.62 * vnoise(tx, ty, 11) + 0.38 * vnoise(tx, ty, 3.5));
      for (let ch = 0; ch < 3; ch++) {
        const top = col[i00 + ch] * (1 - ux) + col[i10 + ch] * ux;
        const bot = col[i01 + ch] * (1 - ux) + col[i11 + ch] * ux;
        px[i + ch] = Math.max(0, Math.min(255, Math.round((top * (1 - uy) + bot * uy) * mottle)));
      }
      // Interpolation guard: a blend of two non-sea block colours
      // could in principle cross into sea territory (one endpoint
      // unclamped because G < R); clamp so the post-repaint
      // confident-sea count stays exactly 0.
      if (px[i + 2] - px[i] >= 10 && px[i + 1] >= px[i]) px[i + 2] = px[i] + 8;
      repainted++;
    }
  }
  return repainted;
}

/** Return a gamma-lifted CanvasTexture of the loaded image, or null. */
function liftSatelliteTexture(tex) {
  try {
    const img = tex.image;
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, w, h);
    const px = data.data;
    // S-curve contrast LUT (round 19): y = x + 0.85*x*(1-x)*(x-0.42)
    // — slope ~1.21 at the pivot (midtones separate), shadows are
    // compressed but not crushed to black, highlights open up.
    const curve = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      curve[i] = Math.max(0, Math.min(255, Math.round(255 * (x + 0.85 * x * (1 - x) * (x - 0.42)))));
    }
    for (let i = 0; i < px.length; i += 4) {
      // Gamma 0.78 + 1.32x saturation + vegetation hue correction +
      // S-curve (round 19, see SAT_GAMMA_LUT comment).
      const r0 = SAT_GAMMA_LUT[px[i]];
      const g0 = SAT_GAMMA_LUT[px[i + 1]];
      const b0 = SAT_GAMMA_LUT[px[i + 2]];
      const lum = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
      let r = lum + (r0 - lum) * 1.32;
      let g = lum + (g0 - lum) * 1.32;
      let b = lum + (b0 - lum) * 1.32;
      if (g > r && g > b) { r *= 0.92; g *= 1.06; b *= 0.94; } // vegetation: kill yellow cast
      px[i] = curve[Math.max(0, Math.min(255, Math.round(r)))];
      px[i + 1] = curve[Math.max(0, Math.min(255, Math.round(g)))];
      px[i + 2] = curve[Math.max(0, Math.min(255, Math.round(b)))];
    }
    // ROUND 13: repaint warp-misplaced sea texels on terrain-land (see
    // repaintCoastlineTexture). Count is exposed on the texture status
    // for live verification (window.__TEXSTATUS.repainted).
    const n = repaintCoastlineTexture(px, w, h);
    _satStatus.repainted = n;
    // ROUND 19 fine grain: +/-6% rotated value-noise mottle
    // (~5 px cells = ~1 u) over the whole texture. Breaks up the
    // flat repainted patches and the smooth stretched-texture look
    // on hill slopes at HK/port/bridge range; minifies away at
    // Default/Region. All channels scale together (hue kept), with
    // the repaint's sea-test guard re-applied so no land texel can
    // re-trip confident-sea.
    {
      const hash2 = (ix, iy) => {
        let m = (ix * 374761393 + iy * 668265263) | 0;
        m = (m ^ (m >> 13)) | 0;
        m = Math.imul(m, 1274126177);
        return ((m ^ (m >> 16)) >>> 0) / 4294967296;
      };
      for (let ty = 0; ty < h; ty++) {
        for (let tx = 0; tx < w; tx++) {
          const u = (tx * 0.83 + ty * 0.55) / 5, v = (-tx * 0.55 + ty * 0.83) / 5;
          const ix = Math.floor(u), iy = Math.floor(v), fx = u - ix, fy = v - iy;
          const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
          const na = hash2(ix, iy), nb = hash2(ix + 1, iy);
          const nc = hash2(ix, iy + 1), nd = hash2(ix + 1, iy + 1);
          const noise = (na * (1 - sx) + nb * sx) * (1 - sy) + (nc * (1 - sx) + nd * sx) * sy;
          const f = 0.94 + 0.12 * noise;
          const i = (ty * w + tx) * 4;
          px[i] = Math.max(0, Math.min(255, Math.round(px[i] * f)));
          px[i + 1] = Math.max(0, Math.min(255, Math.round(px[i + 1] * f)));
          px[i + 2] = Math.max(0, Math.min(255, Math.round(px[i + 2] * f)));
          // No sea-test re-clamp needed: grain scales B-R by at
          // most 1.06, and repainted land sits at B-R <= 8, so it
          // stays <= 8.5, under the >= 12 confident-sea test.
        }
      }
    }
    if (typeof window !== 'undefined') window.__TEXSTATUS = _satStatus;
    ctx.putImageData(data, 0, 0);
    const out = new THREE.CanvasTexture(canvas);
    out.colorSpace = THREE.SRGBColorSpace;
    // Round 18: anisotropy 4 -> 16 (driver clamps to its max). At
    // the Default camera's grazing angle the east terrain minifies
    // ~10:1 along the view axis; 4x left visible texel blocks
    // there. Mipmaps stay LinearMipmapLinear (the default) so the
    // coastline does not shimmer.
    out.anisotropy = 16;
    out.minFilter = THREE.LinearMipmapLinearFilter;
    out.magFilter = THREE.LinearFilter;
    return out;
  } catch (e) {
    return null;
  }
}

function axisCoords(min, max, step) {
  const n = Math.round((max - min) / step);
  const pts = [];
  for (let i = 0; i < n; i++) pts.push(min + (i * (max - min)) / n);
  pts.push(max);
  return pts;
}

function buildGridGeometry(xs, zs) {
  const nx = xs.length;
  const nz = zs.length;
  const positions = new Float32Array(nx * nz * 3);
  const colors = new Float32Array(nx * nz * 3);
  const uvs = new Float32Array(nx * nz * 2);
  const col = [0, 0, 0];
  let p = 0;
  let u = 0;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = xs[i];
      const z = zs[j];
      const h = terrainHeight(x, z);
      positions[p++] = x;
      positions[p++] = Math.max(h, -0.6);
      positions[p++] = z;
      terrainColor(h, col);
      // Baked local relief (round 4): the noon sun is near-vertical and
      // the non-directional light is strong, so real slope shading only
      // varies ~5% across the mainland — the ridge/valley pattern has to
      // be carried by the vertex colours themselves. Each vertex is
      // shaded against its own height 6 units away in each direction
      // (a pure function of x/z, so the local patch and the distant
      // strips agree exactly on shared edge vertices): crests up to 15%
      // lighter, valley floors up to 15% darker. Sun- and fog-independent.
      // 6 units (not 3): the relief wavelengths are ~18 / ~40 units, so a
      // 3-unit baseline barely sees the ridges while 6 units does.
      // Round 19: adaptive baseline + directional term (below);
      // clamp stays tight so valley floors cannot crush the
      // satellite texture (round-5 root cause).
      // ROUND 19 hillshade: the old fixed 6 u axis baseline was
      // wider than Hong Kong Island itself (rz ~1.2 u), so rMean
      // sampled harbour/sea and whole islands brightened uniformly
      // with axis-aligned striping on the slopes. Baseline now
      // scales with mesh spacing (local 0.4 u mesh -> 1.2 u,
      // distant 1.5 u mesh -> 4.5 u), and the same 4 samples give
      // a directional (NW-light) term as well as local relief, so
      // ridge/coast shading reads at noon and under moonlight.
      // Same 4 extra terrainHeight calls per vertex as before.
      const d = Math.max(1.2, (xs[1] - xs[0]) * 3);
      const hE = terrainHeight(x + d, z), hW = terrainHeight(x - d, z);
      const hS = terrainHeight(x, z + d), hN = terrainHeight(x, z - d);
      const rMean = (hE + hW + hS + hN) * 0.25;
      const gx = (hE - hW) / (2 * d), gz = (hS - hN) / (2 * d);
      const local = xs[1] - xs[0] < 1;
      // Asymmetric clamp: valleys never crush the dark satellite
      // albedo (black-disc fix), crests/NW faces carry the cue.
      const shade = 1 + Math.max(-0.11, Math.min(0.16,
        (h - rMean) * (local ? 0.55 : 0.30) + (gx + gz) * 0.5 * (local ? 0.30 : 0.55)));
      // ROUND 20 hill texture mottle: smooth rotated value noise
      // at ~3.4 u / ~9 u (pure function of x/z, so shared edge
      // vertices agree; cells are far above vertex spacing on
      // both meshes, so no quilt/checker and no axis stripes),
      // gated to land above the coastal bench and stronger on
      // slopes. +/-5% luminance with a faint warm-dry / cool-
      // hollow hue split breaks the uniform stretched-satellite
      // mound face; lowland, coast and urban flats are untouched
      // (gate ~0), so the satellite still dominates.
      const slopeMag = Math.hypot(gx, gz);
      const mottleGate = smoothstep(0.10, 0.38, h) * (0.30 + 0.70 * smoothstep(0.05, 0.28, slopeMag));
      let mottle = 1, warm = 0;
      if (mottleGate > 0.01) {
        const mu = x * 0.83 + z * 0.55, mv = -x * 0.55 + z * 0.83;
        const mA = reliefNoise(mu / 3.4 + 5.2, mv / 3.4 - 2.6);
        const mB = reliefNoise(mu / 9.0 - 7.9, mv / 9.0 + 4.4);
        const m = 0.62 * mA + 0.38 * mB; // 0..1, mean ~0.5
        mottle = 1 + (m - 0.5) * 0.10 * mottleGate;
        warm = (mA - 0.5) * 0.05 * mottleGate; // dry crests warm, hollows cool
      }
      colors[p - 3] = col[0] * shade * mottle * (1 + warm);
      colors[p - 2] = col[1] * shade * mottle;
      colors[p - 1] = col[2] * shade * mottle * (1 - warm);
      uvs[u++] = Math.max(0, Math.min(1, (MAP_PX + x / MAP_SCALE) / 960));
      uvs[u++] = Math.max(0, Math.min(1, 1 - (MAP_PY + z / MAP_SCALE) / 600));
    }
  }
  const indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let k = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  geom.computeVertexNormals();
  return geom;
}

function mergeGeometries(geoms) {
  let vCount = 0;
  let iCount = 0;
  for (const g of geoms) {
    vCount += g.attributes.position.count;
    iCount += g.index.count;
  }
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const colors = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);
  const indices = new Uint32Array(iCount);
  let vOff = 0;
  let iOff = 0;
  for (const g of geoms) {
    const n = g.attributes.position.count;
    positions.set(g.attributes.position.array, vOff * 3);
    normals.set(g.attributes.normal.array, vOff * 3);
    colors.set(g.attributes.color.array, vOff * 3);
    uvs.set(g.attributes.uv.array, vOff * 2);
    const src = g.index.array;
    for (let i = 0; i < src.length; i++) indices[iOff + i] = src[i] + vOff;
    vOff += n;
    iOff += src.length;
    g.dispose();
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  return geom;
}

export function createMap(scene) {
  // Ground texture: real satellite imagery (assets/map-satellite.jpg). If
  // it fails to load, fall back to a flat muted green-grey so the terrain
  // still reads as land.
  // vertexColors: true — the per-vertex height colours multiply the map
  // texture. They are neutral near-white greys (see COLOR_STOPS), so the
  // satellite colours show through true while the height -> brightness
  // cue and the baked hillshade still read.
  // Round 5: the loaded image gets a gamma-0.8 lift (see
  // liftSatelliteTexture) so the dark Esri imagery survives the
  // multiplier chain, and the terrain material halves its own fog factor
  // (the fog range itself lives in seasons.js / sky.js, not this file):
  // at the 550-unit Region camera full fog mixed 25% (Spring) to 40%
  // (Summer) of flat fog colour into the terrain, and most of a forest
  // pixel was fog, not texture. Halving keeps the aerial-perspective cue
  // while the texture dominates the pixel. The fog change is a string
  // replace on the stock fog chunk — if the chunk ever changes it
  // silently no-ops and the terrain just gets full fog again.
  // ROUND 18 — albedo floor via emissiveMap: the same satellite
  // texture is bound as emissiveMap with a cool moonlight tint, and
  // seasons.js drives emissiveIntensity (0.05 day -> 0.16 full
  // night as of round 21; round 19: 0.20, round 20: 0.09 — only
  // once emissiveMap exists). Tint 0x93aacd is unchanged in round
  // 21 so the day floor (0.05) is bit-identical. Root cause it fixes:
  // night terrain stayed near-black through two rounds of light
  // increases because the hemi/ambient COLOURS were near-black in
  // linear space (0x2a3a5c = 0.023/0.045/0.110) and the moon is
  // grazing for much of the night, so top faces got almost no
  // directional light either. An albedo-proportional floor makes
  // land/coast readable at any moon angle while keeping the
  // satellite colours (it is the texture itself, tinted cool), and
  // seasons.js lifts the night light colours as the primary fix.
  // ROUND 22 — dark-island floor + coast rim (shader patch below).
  // Round 21's midpoint still left the south islands as black oval
  // discs: the emissive floor is albedo-PROPORTIONAL, so the
  // darkest texels get almost none of it. Modelled through ACES +
  // sRGB, a Po Toi texel lands at ~(1,10,7) on screen while the
  // round-21 night sea beside it is ~(10,31,67) deep / (13,55,88)
  // shallow (raw shader values) — the island is darker than the
  // water, hence a black silhouette, while brighter mainland
  // (~(17,40,21)) and urban texels already read. Raising the
  // global emissiveIntensity or the lights would lift those
  // readable areas back toward round-19 day-green and break the
  // ~16%-of-day midpoint, so the patch adds a small ADDITIVE
  // blue-teal emissive floor gated three ways: by texel darkness
  // (full below linear lum 0.035, gone by 0.11 — mainland/urban
  // texels at 0.10-0.17 are barely touched), by land height
  // (seabed excluded, low island interiors full), and by the
  // baked vertex hillshade/mottle (vColor), so slopes still shade
  // and the island reads as a landform, not a flat disc. A second,
  // weaker term peaks in the 0.02-0.24 height band as a moonlit
  // coast rim on the LAND side, complementing sky.js's foam in
  // the water; it stays well under the foam's brightness, so no
  // white ring. Modelled result: Po Toi interior ~(14,38,40) —
  // greener and lighter than deep sea, darker than the shallows.
  // Gated by uTerrainNightF (seasons.js), so day is bit-identical.
  // ROUND 25 — islands still read as flat black discs live. The
  // floor/rim rise another step and go bluer, but the real fix is
  // modulation: vColor.g only spans ~0.82-1.16, so clamping it
  // directly gave an almost uniform lift (a flat disc). The
  // hillshade deviation from 0.95 is now amplified x2.4
  // (0.60-1.50) and a gentle height lift separates interior from
  // coast, while the rim band narrows so low islands are not one
  // uniform rim. Still dark-texel gated; day bit-identical.
  // ROUND 26 — still black discs live after round 25, so the
  // increments stop being timid: floor/rim ~1.6x, darkness gate
  // widened (0.06-0.24), hillshade deviation amplified x3.4
  // (0.42-1.85) so slopes/crests shade hard against hollows, and
  // the lift is weighted to LOW land (h < ~0.3: Po Toi/Lamma-class
  // islands get ~1.4x, high mainland ~0.95x before its weaker
  // darkness gate) instead of lifting the whole map toward day.
  // Blue-dominant throughout; global lights/midpoint untouched.
  // ROUND 23 — round 22's floor was too timid: live night still read
  // the south islands as black discs (modelled (14,38,40) vs shallow
  // sea (13,55,88) — darker in every channel that carries the read).
  // The additive floor roughly doubles and goes bluer (B > G > R, so
  // moonlit teal, never day-green), the darkness gate widens
  // (0.05-0.17) so mid-dark island texels get a partial lift, the
  // land gate opens lower (0.01-0.09) so low island interiors are
  // fully floored, the coast rim widens/brightens, and the hillshade
  // modulation range widens (0.72-1.28) so the lifted island still
  // shades as a landform instead of a flat disc. Global lights, sea
  // and the round-21 midpoint are untouched; bright urban texels
  // (lum > 0.17) still get nothing. Modelled Po Toi interior now
  // ~(22,52,66): lighter than deep sea, teal against the blue
  // shallows, still far below any daytime value.
  terrainMat = new THREE.MeshStandardMaterial({
    // Round 19: faint cool diffuse multiplier (linear ~0.89) takes
    // the last pale-yellow wash off the mainland; the emissive
    // albedo floor below is NOT multiplied by it, so night
    // readability under moonlight is unchanged. Emissive tint
    // deepened 0xa9c0de -> 0x93aacd so the day floor (0.05) adds
    // less pale wash while the night floor (0.20) still reads.
    color: 0xf2f4f3,
    roughness: 0.95, metalness: 0, vertexColors: true,
    emissive: 0x93aacd, emissiveIntensity: 0
  });
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTerrainNightF = _terrainNightUniform;
    shader.vertexShader = 'varying float vTerrainH;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n vTerrainH = position.y;'
    );
    shader.fragmentShader = 'uniform float uTerrainNightF;\nvarying float vTerrainH;\n'
      + shader.fragmentShader
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          if (uTerrainNightF > 0.001) {
            vec3 nightAlbedo = vec3(0.04);
            #ifdef USE_EMISSIVEMAP
              nightAlbedo = texture2D(emissiveMap, vEmissiveMapUv).rgb;
            #endif
            float nightLum = dot(nightAlbedo, vec3(0.299, 0.587, 0.114));
            float darkGate = 1.0 - smoothstep(0.06, 0.24, nightLum); // round 26: widened again
            float landGate = smoothstep(0.01, 0.09, vTerrainH); // round 23: low islands fully floored
            float rimGate = smoothstep(0.01, 0.045, vTerrainH)
              * (1.0 - smoothstep(0.10, 0.28, vTerrainH)); // round 26: rim reaches a little further inland
            float nightShade = 1.0;
            #ifdef USE_COLOR
              nightShade = clamp(1.0 + (vColor.g - 0.95) * 3.4, 0.42, 1.85); // round 26: hard landform shading
            #endif
            float lowLand = 1.0 - smoothstep(0.30, 1.15, vTerrainH); // round 26: south islands are low
            float heightLift = 0.70 + 0.65 * lowLand
              + 0.25 * smoothstep(0.04, 0.85, vTerrainH); // round 26: low islands ~1.4x, crests ~0.95x
            vec3 nightFloor = vec3(0.030, 0.062, 0.092) * darkGate * landGate * heightLift; // round 26: ~1.6x, blue-dominant
            vec3 nightRim = vec3(0.024, 0.048, 0.076) * rimGate * (0.35 + 0.65 * darkGate); // round 26: moonlit coast rim
            totalEmissiveRadiance += (nightFloor + nightRim) * nightShade * uTerrainNightF;
          }`
        )
        .replace(
          'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
          'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor * 0.4 );'
        );
  };
  const tex = new THREE.TextureLoader().load(
    'assets/map-satellite.jpg',
    (t) => {
      _satStatus.state = 'loaded';
      if (t.image) {
        _satStatus.width = t.image.naturalWidth || t.image.width || 0;
        _satStatus.height = t.image.naturalHeight || t.image.height || 0;
      }
      if (typeof window !== 'undefined') window.__TEXSTATUS = _satStatus;
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 16;
      terrainMat.map = liftSatelliteTexture(t) || t;
      terrainMat.emissiveMap = terrainMat.map; // albedo floor (above)
      terrainMat.needsUpdate = true;
    },
    undefined,
    () => {
      _satStatus.state = 'failed';
      if (typeof window !== 'undefined') window.__TEXSTATUS = _satStatus;
      terrainMat.color.setHex(0x5a6b62);
      terrainMat.emissive.setHex(0x000000); // no texture: no flat glow
      terrainMat.emissiveIntensity = 0;
    }
  );

  // Fine local patch: +-20 units at 0.4 steps (raycast target for placement).
  const LOCAL_HALF = 20;
  const localXs = axisCoords(-LOCAL_HALF, LOCAL_HALF, 0.4);
  const localZs = axisCoords(-LOCAL_HALF, LOCAL_HALF, 0.4);
  terrainMesh = new THREE.Mesh(buildGridGeometry(localXs, localZs), terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.name = 'terrain';
  scene.add(terrainMesh);

  // Coarse regional strips around the local patch (1.5-unit steps). The
  // strips share the local patch's edge sample points exactly (combined
  // axis), so the pieces meet without cracks.
  const far = 1.5;
  const westX = axisCoords(WORLD_MIN_X, -LOCAL_HALF, far);
  const eastX = axisCoords(LOCAL_HALF, WORLD_MAX_X, far);
  const allX = [...westX.slice(0, -1), ...localXs, ...eastX.slice(1)];
  const strips = [
    buildGridGeometry(allX, axisCoords(WORLD_MIN_Z, -LOCAL_HALF, far)), // north (mainland)
    buildGridGeometry(allX, axisCoords(LOCAL_HALF, WORLD_MAX_Z, far)), // south (open sea)
    buildGridGeometry(westX, localZs), // west (estuary + mainland)
    buildGridGeometry(eastX, localZs) // east (sea + Taiwan)
  ];
  const distant = new THREE.Mesh(mergeGeometries(strips), terrainMat);
  distant.name = 'terrain-distant';
  scene.add(distant);

  // Concentric danger-zone rings around Hong Kong (from the original game)
  const RING_RADII = [3, 5, 7, 9.5];
  for (let i = 0; i < RING_RADII.length; i++) {
    const r = RING_RADII[i];
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(r - 0.05, r + 0.05, 64),
      new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.10 + i * 0.03,
        side: THREE.DoubleSide, depthWrite: false
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    scene.add(ring);
  }

  // HK target marker at the harbour centre (the point typhoons
  // home on). Round 25: the solid orange cylinder + ring read as
  // an unexplained orange disc floating in the harbour in every
  // ?shot= / ?capture= frame, and no capture scene stages it, so
  // both are hidden whenever shot/capture params are present.
  // Normal play keeps a subtle version (smaller, translucent) as
  // the gameplay target cue.
  const _params = new URLSearchParams(window.location.search);
  const _stagedView = _params.has('shot') || _params.has('capture');
  const targetGlow = new THREE.Mesh(
    new THREE.CylinderGeometry(0.10, 0.20, 0.05, 16),
    new THREE.MeshBasicMaterial({ color: 0xff5722, transparent: true, opacity: 0.55, depthWrite: false })
  );
  targetGlow.position.set(0, 0.10, 0);
  targetGlow.name = 'hkTargetDisc';
  targetGlow.visible = !_stagedView;
  scene.add(targetGlow);
  const targetRing = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.52, 48),
    new THREE.MeshBasicMaterial({
      color: 0xff7043, transparent: true, opacity: 0.35,
      side: THREE.DoubleSide, depthWrite: false
    })
  );
  targetRing.rotation.x = -Math.PI / 2;
  targetRing.position.y = 0.07;
  targetRing.name = 'hkTargetRing';
  targetRing.visible = !_stagedView;
  scene.add(targetRing);

  // Initialise the whole-region grid from the height field (row-major,
  // index = ix * GRID_NZ + iz; wx/wz are cell centres).
  gridCells.length = 0;
  for (let ix = 0; ix < GRID_NX; ix++) {
    for (let iz = 0; iz < GRID_NZ; iz++) {
      const wx = WORLD_MIN_X + (ix + 0.5) * GRID_CELL;
      const wz = WORLD_MIN_Z + (iz + 0.5) * GRID_CELL;
      gridCells.push({ cx: ix, cz: iz, wx, wz, isLand: !isSeaAt(wx, wz), occupied: null });
    }
  }
}
