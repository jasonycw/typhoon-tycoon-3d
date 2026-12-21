import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { scene, camera } from '../core/three-setup.js';
import { groundHeight } from '../world/map.js';

// ==================== REGIONAL LANDMARKS (scenery only) ====================
// ROUND 26 (live: ships read, quay detached; airport washed/details
// small; bridge fans/sails visible, not HZMB identity). ZERO new
// draw calls: material/parameter changes + extra instances in the
// existing cable/tower-beam/jet/marking collectors + extra merged
// plane parts in existing materials only. No footprint growth except
// documented px-minimums: parked plane x1.5 -> x1.72 (0.100 long;
// true 0.058 was a smudge, stands/jet bridges re-aimed to match),
// jet-bridge body w 0.062, control-tower cab r 0.055, markings
// ~1.3x wider. Runway/deck widths, tower heights, quay/ship
// footprints unchanged.
//  AIRPORT: washed = pale apron + pale roof + light grass + white
//  planes all in one value band. Apron/taxiway/asphalt/grass/glass
//  deepened, roof seams teal-dark, livery brighter; jet bridges
//  dark slate + wider body/roof/stripe/cab/bogie + telescoping
//  section; plane cheatline/engines/cockpit/wings bolder; tower
//  shaft/cab/disc/beacon larger; markings/stand outlines bolder.
//  PORT: quay top now the SAME apronDark as the working apron and
//  backland (one built-coast surface, no pale slab outline), body/
//  podium darkened to match, working apron + backland + podium
//  widened under warehouses/urban rows, urban rows pulled in to
//  touch the warehouses, end ramps/cheeks enlarged and lowered so
//  quay ends merge into the coast instead of ending as corners.
//  BRIDGE: identity = the three distinct tower forms + dark
//  roadway. Deck centre is now dark asphalt between white barriers
//  (highway, not pale ribbon); towers light steel (real HZMB
//  towers are pale; slim open legs avoid the R21 white wedge);
//  knot tower gets its crossing X (the Chinese-knot form), sail
//  mast leans further with thick back-struts forming the sail
//  triangle, dolphin legs converge more with a bigger fin.
// ROUND 25 (cheap polish, ZERO new draw calls: parameter/material
// tweaks + extra instances in existing collectors only):
//  BRIDGE: stays brighter (pale steel-blue, emissive up) and slightly
//  slimmer (r 0.016 -> 0.0145) with wider fans (twin +-1.55, sail
//  +1.60/-1.10) and bigger dark deck anchors, so the cable-stayed
//  fan reads as individual stays, not a mesh. Towers darker mid
//  steel-blue, legs slimmer/more tapered, sail mast inclined further
//  (offset 0.075), dolphin fin longer, dark base collars at deck
//  level ground each pylon; island buildings get dark roof caps and
//  wider road edge lines. DECK WIDTH UNCHANGED at the documented
//  px-minimum 0.062 (true 33.1 m = 0.028, sub-pixel at default
//  view) -- identity comes from towers/fans/islands, not a slab.
//  Western link arms stay deleted: no cross.
//  PORT/SHIP: rust freeboard band raised into the visible window
//  above the pinned water sheet (y 0.038..0.066 under the pale sheer
//  stripe), stack bays gapped (depth 0.030) with a tiered cross-
//  section (centre row taller), taller lashing bridges, wider
//  castle window bands/bridge glass, steel forecastle. Yard stacks
//  lowered slightly so the berthed ship, not the yard, is the tall
//  mass under the cranes. Quay working apron widened rail-to-yard,
//  backland strip/podium/cheek caps darkened to match, extra fender
//  dolphins + spring mooring lines + wider gangways tie ship to quay.
//  AIRPORT: runways/Y terminal geometry untouched; markings, stand
//  outlines and terminal ridge stripe widened for contrast, jet
//  bridges wider with a bolder roof stripe/cab/bogie, parked-plane
//  cheatline/engines/cockpit and apron shadow strengthened, control
//  tower steel shaft + wider cab/rim + accent roof disc so the
//  shaft/cab/disc silhouette reads at airport distance.
// ROUND 23 (black-triangle / moire / jet-bridge pass):
//  BRIDGE: R22 dark-on-dark read as black triangles with faint fans.
//  Towers are now mid steel-blue OPEN frames: legs slimmed
//  (twin r 0.027->0.013, sail 0.030->0.014; footprints/heights
//  unchanged px-minimum exceptions), knot X-bracing deleted,
//  crossbeams 4 -> 3 thin, dolphin columns converge less
//  (top lat +-0.020) with a smaller fin, plinth shrunk/lightened.
//  Fans: 6 (not 8) LIGHT steel-blue stays r 0.016 with emissive
//  lift, spread wider (twin +-1.40, sail +1.50/-1.00), dark anchor
//  nodes on the pale deck -- individual cable-stayed stays read
//  against dark sea instead of a faint dark mesh. Deck width /
//  tower heights unchanged; western link arms stay deleted (R21),
//  so no cross. Default framing untouched (no camera code here).
//  PORT: yard moire was the fine corrugated container texture on
//  block TOP faces + 10 px stripes at distance. Texture softened
//  (4x4 segments, low-contrast seams, anisotropy 8) and every yard
//  / ship stack gets a solid muted top cap covering the textured
//  top; yard lane lines halved. Ship less barge-like: pale sheer
//  stripe, tapered forecastle, 3 container rows across the beam
//  with stepped bay heights and occasional missing outer row,
//  accommodation window bands. Quay tied to coast/ship: wider end
//  transition aprons + cheek walls, backland podium shoulder,
//  fender piles, mooring lines + gangways to both berthed ships.
//  Ship/quay footprints and heights unchanged (R22 exceptions).
//  AIRPORT: jet bridges were dark boxes running into fuselage
//  centrelines. Now light bodies with dark roofs + yellow roof
//  stripe, rotunda/support/bogie/cab head, angled to the forward
//  door offset from the centreline; south stands pulled to
//  v 0.66 so tails clear the landside road, with painted stand
//  outlines grounding each parked plane. Plane cheatline/engines/
//  cockpit strengthened, shadow blob elongated/lighter (parked
//  x1.5 exception unchanged). Control tower: wider tapered shaft
//  with accent bands, wider glass cab with pale rim + roof disc,
//  same ~0.098 top. Runways/Y/island/default unchanged.
// ROUND 22 (bridge-silhouette / port-ship pass):
//  BRIDGE: R21 towers still read as white wedges and the pale cable
//  fans vanished at whole-crossing distance (cable dia 0.019 u ~1 px,
//  white-on-pale-sea/sky). Towers + cables are now DARK steel-blue
//  (silhouette against sea, sky and the pale deck ribbon alike;
//  emissive lift kept so they survive night), legs r 0.038/0.042,
//  cables r 0.014, fan anchors 6 -> 8 levels and spread widened
//  (twin to +-1.23 u, sail +1.37/-0.85), tower heights raised again
//  as a documented px-minimum vertical exception (knot 0.30, sail
//  0.34, dolphin 0.27 above sea; true 163/109/120 m = 0.20/0.14/
//  0.15 at 800 m/u). DECK WIDTH UNCHANGED at the documented
//  px-minimum 0.062 (true 33.1 m = 0.028, sub-pixel at default
//  view) -- silhouette comes from towers/cables, not a wider slab.
//  Sea islands enlarged (west 0.78x0.40, HKBCF 0.68x0.38) with a
//  dark seawall skirt/ring and mid-concrete (not pale) top so they
//  read as distinct reclaimed land; terminus unchanged and the
//  R21-deleted western link-road arms stay deleted (no cross).
//  PORT: berthed ship enlarged as a documented readability
//  exception (0.46x0.072 -> 0.62x0.098; true ULCS 0.34x0.052 read
//  as a barge under the cranes): longer tapered bow, rust
//  waterline band, 12 container bays in two rows across the beam
//  with lashing-bridge gaps (stack top ~0.155), full-beam white
//  accommodation + funnel to ~0.19 at the stern. Crane trolley/
//  spreader moved over the ship centreline (lx -0.338), spreader
//  raised clear of the taller stacks; crane legs/boom thickened,
//  cranes stay on the quay rails. Yard denser/taller (blocks
//  0.098x0.118, ~99% fill, 75% caps). Quay blended into the urban
//  coast: mid-concrete quay top (not a pale slab), end ramps at
//  both quay ends, green verge + coast road on the backland, and
//  a second taller urban block row behind the first.
//  AIRPORT: untouched (no shared-material changes reach it).
// ROUND 21 (landmarks pass):
//  WESTERN CROSS: R20's dark link roads still formed the cross --
//  measured arms Zhuhai 2.70 u (bounds x -28.15..-26.2, z 9.65..11.5,
//  w 0.05->0.016) and Macau 1.12 u (x -26.8..-26.2, z 11.5..12.45,
//  w 0.042->0.014) radiating from the pale terminus island at frame
//  edge, ~200 px arms at ?shot=bridge. Both link roads DELETED
//  (buildLinkRoad + link materials removed); terminus island +
//  port buildings only, top darkened to concrete when terrain-
//  grounded so it reads as landfall, not a pale cross hub.
//  TOWERS: white wedge bumps because above-deck height was only
//  0.07-0.12 (~7 px at bridge view) and fans spanned just +-0.52 u.
//  Heights raised as a documented px-minimum vertical exception
//  (knot 0.18->0.26, sail 0.21->0.30, dolphin 0.16->0.23 above sea;
//  true 163/109/120 m = 0.20/0.14/0.15 at 800 m/u, footprints and
//  deck width 0.062 unchanged), legs r 0.030/0.034, cables r 0.0095
//  fanning to +-0.95 u (sail +1.10/-0.70), dark steel crossbeams
//  r 0.011, plinth shrunk 0.30x0.19 -> 0.16x0.13 (it was the wedge).
//  Sea islands enlarged slightly with a dark seawall outline ring
//  under the pale top (west 0.66x0.34, HKBCF 0.58x0.32).
//  PORT: ship lengthened/widened as a documented px-minimum
//  exception (0.34x0.058 -> 0.46x0.072, 9 stack bays to ~0.12,
//  accommodation/funnel to ~0.14; quay/crane footprint unchanged),
//  yard made solid (16 rows pitch 0.13, blocks 0.092x0.11 -- R20's
//  0.26 pitch left 0.165 gaps = sparse stripes), pale backland
//  overlay narrowed to a 0.14 strip at the quay step, low urban
//  blocks added at lx 0.74 behind the warehouses for a coast/
//  urban edge. Cranes stay on the quay rails.
//  AIRPORT: jet bridges wider/darker (w 0.05, roof 0.054), control
//  tower shaft/cab/disc thickened, plane wings darkened. Runways,
//  Y terminal and island outline untouched.
// ROUND 20 (bridge-cross / port-integration / silhouette pass):
//  BRIDGE CROSS: the two western link stubs were full buildDeck()
//  calls -- 2.83 u and 5.56 u of elevated pale 0.062 ribbon with
//  barriers/piers/lamps. Terrain probe (map.js height field): stub A
//  floated ~0.10 above a dip (h 0.062 mid-route); stub B crossed a
//  deep channel (h -0.51 at (-27.6,12.3)) on piers, so the pair read
//  as a giant pale cross at the left edge of ?shot=bridge (terminus
//  was also at NDC x -0.97, hard on the frame edge). Fix: stubs are
//  now ground-hugging DARK asphalt link roads (buildLinkRoad):
//  segmented every ~0.18 u following terrainHeight + 0.005, width
//  tapering 0.05 -> 0.016, thin pale edges only, no barriers/piers/
//  lamps/centreline. Zhuhai link rerouted over land h 0.058..0.17
//  to (-28.15,9.65); Macau link shortened to a 1.15 u shore spur
//  ending (-26.8,12.45) h ~0.02 instead of crossing the channel.
//  Towers/cables thickened again (leg r 0.024, cable r 0.0075,
//  emissive lift) and the bridge camera reframed (terminus NDC
//  x -0.81) -- deck stays the documented 0.062 px-minimum ribbon.
//  PORT: quay read as a detached slab (east face stood 0.01-0.02
//  proud of terrain h 0.07-0.08 with nothing behind it). Added a
//  sloping paved backland apron (lx 0.24..0.78, top 0.088 -> 0.070,
//  buried where terrain rises past it) with lane markings, three
//  backland warehouses on it, denser/taller container yard
//  (8 rows, ~96% fill, second row 75%, third-tier caps), yard lane
//  lines, crane bogies + thicker/brighter crane members, and a
//  more readable berthed ship (beam 0.058 px-minimum, 7 taller
//  stack bays to ~0.115, taller white accommodation). Port camera
//  closer/lower (dist 4.0 -> 3.5). No km-scale growth: quay
//  footprint and ship length unchanged.
//  AIRPORT: jet bridges mid-grey + dark roof stripe and wider
//  (white-on-pale-apron was invisible), parked planes x1.5
//  documented exception with darker wings/engines and a stronger
//  apron shadow, control-tower shaft/cab/roof-disc thickened with
//  a dark cab band, terminal ridge stripe teal. Runways, Y and
//  island outline unchanged.
// ROUND 19 (live visual fail fix; root causes measured, not guessed):
//  PORT: the quay was axis-aligned N-S at x -3.90..-3.35 while the
//  Kwai Chung coast in the height field runs DIAGONAL (land starts
//  x -3.94 at z -5.8, x -2.23 at z -3.7), so the north end was buried
//  under terrain (h up to 0.09) and the south 2/3 stood offshore.
//  Worse, the ocean vertex floor-clamp (sky.js: y >= bedMax+0.02,
//  bedMax = max seabed over sea cells in 3x3, up to ~0.059 beside
//  this coast) pins a water sheet at up to y 0.080 over the old quay
//  footprint -- above quay top 0.025, yard tops <=0.047 and ship
//  stacks <=0.062. Only the cranes poked out: "ants in the sea".
//  Fix: quay rotated 0.68 rad to lie along the coast (berth edge in
//  water, yard against land), centre (-3.13,-4.69), QUAY_TOP 0.09
//  (clearance exception: clears the 0.080 clamp ceiling and the
//  0.075 terrain max under the footprint; relative to the local
//  pinned waterline the freeboard is a normal ~0.01). Two berthed
//  ULCS (0.34x0.052, deck 0.06, stacks to ~0.105) so the berth reads.
//  BRIDGE: the dotted line was the detail-LOD lane dashes (0.045
//  long every 0.12) + pale pier crossbeams every 0.18 + lamp posts,
//  all visible at bridge/default distance (detail maxDist 95), while
//  the dark 0.042 deck slab and 0.008 pale barriers aliased away
//  against dark sea. Fix: continuous pale deck ribbon 0.062 wide
//  (px minimum, ~74 m equiv; true 33 m = 0.028 is 0.3 px at the
//  default view), dashes deleted, piers dark/spaced 0.30, detail
//  LOD tightened to 34, tower legs r 0.021 / cables r 0.0062
//  (px minimums; heights/footprints unchanged), islands and portals
//  enlarged to px-readable size, island top 0.045 (calm offshore
//  crest ~0.047 washed the 0.03 top).
//  AIRPORT: ellipse outline -> straight-seawall Chek Lap Kok polygon
//  (same 5.0x2.58 bounds); AIRFIELD_TOP 0.03 -> 0.05 (ocean clamp
//  ceiling 0.045 over the north runway, 0.059 at the north edge);
//  grass stripes finer/lower-contrast, dry-grass board rectangles
//  replaced by irregular patches; tower cab/shaft and jet bridges
//  thickened (px minimums).
// ROUND 18 (live visual fail fix): R17 geometry was true-scale but
// sub-pixel at the framed views (runway centreline 1.3 px, threshold
// stripes 0.8 px at 1080p airport view; grass texture repeat made the
// mowing stripes sub-pixel so zones read as solid olive boards; dark
// glass + dark fascia + dark roof seams merged into a black Y outline).
// Fixes are contrast / marking-width / texture-period / silhouette
// thickness, NOT footprint growth: island top is now the grass texture
// itself (zones deleted), markings ~1.7x wider with emissive lift for
// night, runway width 0.085 px-minimum, terminal roof pale silver-teal
// with light fascia, bridge legs/cables ~1.4x thicker, port cranes
// 0.13 high with thicker struts and taller container stacks.
// ROUND 17 RESCALE. Scale contract: Hong Kong
// core 1.2 km/unit horizontally, vertical exaggeration x1.5 (was x4),
// so HK-core vertical 1u = 800 m and old solid heights scale x0.375.
// Footprints stay map-scale; readability comes from contrast, markings
// and framing, NOT giant geometry. Documented exceptions (px /
// clearance minimums, parent dimensions stay true):
//   - Ocean crest is <= ~0.06 (sky.js), so the HZMB deck surface sits
//     at y 0.09 (not 0.16x0.375=0.06, which waves would wash over) and
//     artificial-island / airfield / quay tops keep a ~0.025-0.03
//     clearance floor instead of sinking to ~0.01.
//   - Deck width 0.042 (true 0.028), runway width 0.06 (true 0.05),
//     cables/piers/markings/nav lights 0.002-0.01: at the ~121u
//     default view a true-width deck is 0.3 px; these minimums keep it
//     a readable line at HK/airport views without becoming a slab.
//   HZMB towers 0.16/0.19/0.14 above sea (was 0.42/0.50/0.36), wider
//   tapered legs + denser cable fans; shaped (straight-seawall)
//   islands, portals 0.055 wide x 0.03 high.
//   Chek Lap Kok island 5.0x2.6, top 0.03, three runways 3.17 long,
//   Y terminal 0.85 overall, roof 0.04 above island, tower 0.09.
//   Port quay 2.2x0.55, top 0.025; STS cranes 0.10 high (was 0.25),
//   outreach 0.054, backreach 0.021; yard blocks 0.08x0.025,
//   h 0.009-0.016; berthed ship 0.30x0.044, stack top ~0.05.
//   Airliner 0.058 long / 0.054 span (unchanged), height squashed
//   x0.5 (tail top ~0.03 above apron, was 0.062); flight arc
//   0.55-1.25 high so it reads in HK/airport views. Ferries/workboats
//   0.028-0.040 long, heights ~x0.6.
// LOD: detail groups (deck dashes/lamps, airport markings/lights/jet
// bridges, port trolley detail) hide beyond a camera distance; massing,
// cables, wakes, contrail and nav-light glows are the distance cues.
// Runtime bounds-audit names: asset-hzmb, asset-airport, asset-port,
// asset-ship, asset-ferry, asset-flying-plane, asset-parked-plane.
// Glow sprites / wakes / contrail live OUTSIDE the named groups so Box3
// measures the asset, not its screen-space cue. No gameplay effect.

export let landmarksGroup = null;

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _glowPos = new THREE.Vector3();

const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 10),
  cyl6: new THREE.CylinderGeometry(1, 1, 1, 6),
  sphere: new THREE.SphereGeometry(1, 8, 8),
  cone: new THREE.ConeGeometry(1, 1, 8)
};

function canvasTexture(draw, w = 256, h = 256) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
// Muted container-row texture for aggregate yard blocks / ship stacks:
// corrugated rows in desaturated shipping colours, never saturated sticks.
const containerTex = canvasTexture((ctx, w, h) => {
  // Muted but varied shipping colours, segmented into individual
  // containers along the row so aggregate blocks read as containers.
  // R23: 4x4 large segments, low-contrast seams. The old 6x5 grid
  // with 10 px corrugation stripes moired/shimmered at port distance,
  // especially on block top faces (now capped solid, see yard/ship).
  const cols = ['#a86a4a', '#4a7a8e', '#64825a', '#b08c52', '#6a628e',
    '#a85a5a', '#4a8578', '#866a86'];
  const rows = 4, segs = 4;
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < segs; q++) {
      ctx.fillStyle = cols[(r * 3 + q * 5 + ((r + q) % 2)) % cols.length];
      ctx.fillRect((q * w) / segs, (r * h) / rows, w / segs, h / rows);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    for (let q = 0; q <= segs; q++) ctx.fillRect((q * w) / segs - 1, (r * h) / rows, 2, h / rows);
    ctx.fillRect(0, (r * h) / rows, w, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(0, (r * h) / rows + 3, w, 2);
  }
});
const roofTex = canvasTexture((ctx, w, h) => {
  // Bright silver-teal standing-seam roof: must contrast with the pale
  // apron and dark glass so the terminal Y reads from above.
  ctx.fillStyle = '#c9ddd8'; ctx.fillRect(0, 0, w, h); // R26 teal-tinted, not washed white
  ctx.fillStyle = 'rgba(34,88,96,0.5)'; // R26 seams read at distance
  for (let x = 0; x < w; x += 16) ctx.fillRect(x, 0, 2, h);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  for (let x = 8; x < w; x += 16) ctx.fillRect(x, 0, 4, h);
});
const grassTex = canvasTexture((ctx, w, h) => {
  // Mowing stripes: breaks up flat grass zones so they read as airfield
  // turf flush with the island, not solid olive boards.
  // Round 19: low-contrast stripes + blotches. The old #8b9878/#7f8d6c
  // pair at repeat 0.7 made 0.18 u (37 px) bands that read as a striped
  // board; stripes are now ~0.09 u and barely separated in value.
  for (let x = 0; x < w; x += 32) {
    ctx.fillStyle = (x / 32) % 2 === 0 ? '#6e7f5a' : '#647552'; // R26 deeper turf vs pale apron/runways
    ctx.fillRect(x, 0, 32, h);
  }
  for (let i = 0; i < 46; i++) {
    ctx.fillStyle = i % 3 === 0 ? 'rgba(150,152,110,0.20)' : 'rgba(96,110,74,0.20)';
    ctx.beginPath();
    ctx.ellipse((i * 53) % w, (i * 97) % h, 18 + (i % 5) * 9, 10 + (i % 4) * 6, i, 0, 7);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(60,70,45,0.15)';
  for (let i = 0; i < 500; i++) ctx.fillRect((i * 37) % w, (i * 91) % h, 3, 2);
});
// ShapeGeometry/ExtrudeGeometry UVs are plan coords in world units, so
// repeat 0.7 gives a ~1.43 u texture tile = ~0.18 u mowing stripes
// (visible at airport view). R17's repeat 6 made stripes sub-pixel.
grassTex.repeat.set(1.4, 1.4);
const facadeTex = canvasTexture((ctx, w, h) => {
  ctx.fillStyle = '#8d979e'; ctx.fillRect(0, 0, w, h);
  for (let y = 8; y < h - 8; y += 18) {
    for (let x = 6; x < w - 6; x += 14) {
      ctx.fillStyle = (x + y) % 3 === 0 ? '#c8b98a' : '#46545e';
      ctx.fillRect(x, y, 9, 11);
    }
  }
});

const std = (color, roughness = 0.85, metalness = 0.05, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
const flat = (color, roughness = 0.95, extra = {}) =>
  std(color, roughness, 0, { side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, ...extra });

const M = {
  concrete: std(0xa8aca6, 0.92),
  concretePale: std(0xc4c6bc, 0.95),
  seawall: std(0x62665e, 0.95),
  deck: std(0x3e464e, 0.8, 0.15),
  deckTop: std(0x8f9791, 0.9, 0.05), // R26 mid-grey shoulder under dark asphalt centre (R19 ribbon)
  asphalt: flat(0x141a1e), // R26 near-black runway/road vs grass+apron
  taxiway: flat(0x43463f), // R26 darker taxiway/landside ribbons
  apron: flat(0xa3a69b), // R26 was washed pale, merged with planes/roof
  apronDark: flat(0x767c72), // R26 quay/backland/working surface, one coast tone
  grass: flat(0xffffff, 0.95, { map: grassTex }),
  grassDry: flat(0x8b9574),
  sand: flat(0xb3a67f),
  white: std(0xdfe3e4, 0.6, 0.1),
  steel: std(0x8a979e, 0.45, 0.55),
  steelDark: std(0x424c52, 0.55, 0.45),
  // R23: LIGHT steel-blue stays. R22 dark cables on dark sea were
  // faint; light stays + emissive read over water, and the mid-tone
  // towers / dark deck anchors give contrast where they cross land,
  // deck and sky. Fewer, thicker stays (r 0.016) do the rest.
  cable: std(0xdcecf2, 0.4, 0.5, { emissive: 0xa8c8d8, emissiveIntensity: 0.95 }), // R26 bright stays vs dark sea/roadway
  // R23: mid steel-blue tower legs. R22 near-black legs + X-bracing
  // merged into black triangles; R21 pale legs were white wedges.
  // Mid tone + slim open frame reads as a pylon from both sides.
  towerLeg: std(0x93a9b4, 0.5, 0.4, { emissive: 0x546e7c, emissiveIntensity: 0.5 }), // R26 pale steel like real HZMB towers; slim open legs, no R21 wedge
  seawallDark: std(0x3d4540, 0.95), // R22 island skirt/ring outline
  jetBridge: std(0x3d4a52, 0.65, 0.25), // R26 dark slate body + yellow stripe vs mid apron
  craneTeal: std(0x128a7c, 0.55, 0.3),
  craneWhite: std(0xe8eae4, 0.6, 0.25),
  craneAccent: std(0xc75b26, 0.6, 0.2),
  roof: std(0xffffff, 0.55, 0.25, { map: roofTex }),
  facade: std(0xffffff, 0.8, 0.05, { map: facadeTex }),
  // Lit glass; emissive is the window glow only, kept low.
  glass: std(0x2c4754, 0.25, 0.4, { emissive: 0xffc98a, emissiveIntensity: 0.28 }), // R26 dark glass band under roof / tower cab
  tunnelMouth: new THREE.MeshBasicMaterial({ color: 0x0b0d0e }),
  // Emissive lift so markings stay readable at night (edge lights alone
  // left black runway strips after dark in R17).
  markWhite: flat(0xf2f2ea, 0.9, { emissive: 0xffffff, emissiveIntensity: 0.52 }), // R26
  markYellow: flat(0xe8c84a, 0.9, { emissive: 0xffd54f, emissiveIntensity: 0.45 }), // R26
  taxiBlue: new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3d7bff).multiplyScalar(1.8) }),
  threshGreen: new THREE.MeshBasicMaterial({ color: new THREE.Color(0x2aff7a).multiplyScalar(1.8) }),
  threshRed: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff3b30).multiplyScalar(1.8) }),
  lamp: std(0xfff2c0, 0.4, 0, { emissive: 0xffdf8a, emissiveIntensity: 1.8 }),
  navRed: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2a2a).multiplyScalar(2) }),
  navGreen: new THREE.MeshBasicMaterial({ color: new THREE.Color(0x2aff5a).multiplyScalar(2) }),
  navWhite: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffffff).multiplyScalar(2) }),
  livery: std(0x0f7a48, 0.5, 0.2), // R26 brighter green cheatline/fin/ridge
  hullDark: std(0x2b3942, 0.65, 0.3),
  hullRust: std(0x8a5138, 0.75, 0.2), // R25 brighter freeboard band
  hullWhite: std(0xe4e6e2, 0.55, 0.15),
  yard: std(0xffffff, 0.8, 0.15, { map: containerTex }),
  wake: new THREE.MeshBasicMaterial({
    color: 0xdfeef2, transparent: true, opacity: 0.16,
    depthWrite: false, side: THREE.DoubleSide
  })
};

// ---------- small builders ----------
function box(w, h, d, mat, x, y, z, parent, ry = 0) {
  const m = new THREE.Mesh(G.box, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.rotation.y = ry;
  (parent || landmarksGroup).add(m);
  return m;
}
function cyl(r, h, mat, x, y, z, parent, seg = 10) {
  const m = new THREE.Mesh(seg === 6 ? G.cyl6 : G.cyl, mat);
  m.scale.set(r, h, r);
  m.position.set(x, y, z);
  (parent || landmarksGroup).add(m);
  return m;
}
/** Tapered cylinder between two points (tower legs, masts). */
function strutMesh(a, b, r0, r1, mat, parent) {
  _dir.copy(b).sub(a);
  const len = _dir.length();
  const geom = new THREE.CylinderGeometry(r1, r0, len, 8);
  const m = new THREE.Mesh(geom, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(_up, _dir.normalize());
  (parent || landmarksGroup).add(m);
  return m;
}
/** Box beam from (ax,az) to (bx,bz) in plan, base y0, height h, width w. */
function beam(ax, az, bx, bz, w, y0, h, mat, parent) {
  const len = Math.hypot(bx - ax, bz - az);
  return box(len, h, w, mat, (ax + bx) / 2, y0 + h / 2, (az + bz) / 2,
    parent, -Math.atan2(bz - az, bx - ax));
}
/** Flat polygon (points [x,z]) at height y. */
function flatShape(points, y, mat, parent) {
  const s = new THREE.Shape();
  points.forEach(([x, z], i) => (i === 0 ? s.moveTo(x, -z) : s.lineTo(x, -z)));
  s.closePath();
  const m = new THREE.Mesh(new THREE.ShapeGeometry(s), mat);
  m.geometry.rotateX(-Math.PI / 2);
  m.position.y = y;
  m.userData.noShadow = true;
  (parent || landmarksGroup).add(m);
  return m;
}
/** Extruded plan polygon from baseY up by depth (islands, quay, hulls). */
function extrudeShape(points, baseY, depth, mat, parent) {
  const s = new THREE.Shape();
  points.forEach(([x, z], i) => (i === 0 ? s.moveTo(x, -z) : s.lineTo(x, -z)));
  s.closePath();
  const geom = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
  geom.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geom, mat);
  m.position.y = baseY;
  (parent || landmarksGroup).add(m);
  return m;
}
/** Elongated rounded/teardrop outline, length x width, centred origin. */
function teardrop(len, wid, taper = 0.22, n = 28) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const cx = Math.cos(t);
    pts.push([cx * len / 2, Math.sin(t) * wid / 2 * (1 - taper * cx)]);
  }
  return pts;
}
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Instanced collector: one draw call per geometry/material pair. */
class Inst {
  constructor(geom, mat) { this.geom = geom; this.mat = mat; this.items = []; }
  add(x, y, z, sx, sy, sz, ry = 0, color = null) {
    this.items.push({ p: [x, y, z], s: [sx, sy, sz], ry, quat: null, color });
  }
  addStrut(a, b, r) {
    _dir.copy(b).sub(a);
    const len = _dir.length();
    if (len < 1e-5) return;
    const quat = new THREE.Quaternion().setFromUnitVectors(_up, _dir.normalize());
    this.items.push({
      p: [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2],
      s: [r, len, r], ry: 0, quat, color: null
    });
  }
  build(parent, name) {
    if (!this.items.length) return null;
    const mesh = new THREE.InstancedMesh(this.geom, this.mat, this.items.length);
    this.items.forEach((it, i) => {
      _dummy.position.set(it.p[0], it.p[1], it.p[2]);
      _dummy.scale.set(it.s[0], it.s[1], it.s[2]);
      if (it.quat) _dummy.quaternion.copy(it.quat);
      else _dummy.quaternion.setFromAxisAngle(_up, it.ry);
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
      if (it.color) mesh.setColorAt(i, it.color);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (name) mesh.name = name;
    parent.add(mesh);
    return mesh;
  }
}

/** Merge transformed unit-geometry parts grouped by material. */
function mergedParts(parts, parent, name) {
  const byMat = new Map();
  for (const part of parts) {
    // ExtrudeGeometry is non-indexed, Box/Cylinder indexed:
    // mergeGeometries refuses to mix them, so normalise first.
    const geom = part.geom.index ? part.geom.toNonIndexed() : part.geom.clone();
    _dummy.position.set(...(part.p || [0, 0, 0]));
    _dummy.scale.set(...(part.s || [1, 1, 1]));
    _dummy.rotation.set(...(part.r || [0, 0, 0]));
    _dummy.updateMatrix();
    geom.applyMatrix4(_dummy.matrix);
    if (!byMat.has(part.mat)) byMat.set(part.mat, []);
    byMat.get(part.mat).push(geom);
  }
  const group = new THREE.Group();
  if (name) group.name = name;
  for (const [mat, geoms] of byMat) {
    group.add(new THREE.Mesh(geoms.length === 1 ? geoms[0] : mergeGeometries(geoms), mat));
  }
  parent.add(group);
  return group;
}

// Detail LOD registry: {obj, centre, radius, maxDist} toggled in update.
const detailLods = [];
function registerDetail(obj, cx, cy, cz, radius, maxDist) {
  detailLods.push({ obj, centre: new THREE.Vector3(cx, cy, cz), radius, maxDist });
}

// ==================== HZMB BRIDGE ====================
const DECK_Y = 0.09;      // deck surface above sea (clears 0.06 crest)
const DECK_W = 0.062;     // px minimum (true 33.1 m = 0.028; R19: 0.042 aliased to dots)
const ISLAND_TOP = 0.045; // artificial-island top (calm offshore crest ~0.047)
const HKBCF = [-5.7, -1.8];
const WEST_ISLE = [-11.8, -2.3];
const TERMINUS = [-26.2, 11.5];

// Collectors shared across all deck segments (world space).
let pierInst, pierBeamInst, cableInst, towerBeamInst, lampInst, lampPostInst, anchorInst;

function buildDeck(parent, ax, az, bx, bz, y0 = DECK_Y, y1 = DECK_Y, towers = []) {
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz);
  const ux = dx / len, uz = dz / len;      // along-deck unit
  const latX = -uz, latZ = ux;             // lateral unit
  const angle = Math.atan2(dx, dz);        // box depth axis -> line dir
  const yAt = (t) => y0 + (y1 - y0) * t;
  const pt = (t, lat, y) => new THREE.Vector3(
    ax + dx * t + latX * lat, y, az + dz * t + latZ * lat);

  // Deck slab (thickness 0.012) + edge barriers, pitched on ramps.
  const pitch = Math.atan2(y1 - y0, len);
  for (const [w, h, lat, dy, mat] of [
    // Continuous pale ribbon first: at bridge/default distance this
    // unbroken light strip (not dashes/piers/lamps) is the bridge.
    [DECK_W, 0.01, 0, -0.005, M.deckTop],
    [0.048, 0.004, 0, 0.002, M.asphalt], // R26 dark roadway between barriers
    [0.011, 0.011, -0.026, 0.0055, M.white],
    [0.011, 0.011, 0.026, 0.0055, M.white],
    [0.011, 0.003, 0, 0.005, M.markYellow]
  ]) {
    const m = box(w, h, len, mat,
      (ax + bx) / 2 + latX * lat, (y0 + y1) / 2 + dy, (az + bz) / 2 + latZ * lat, parent);
    m.rotation.order = 'YXZ';
    m.rotation.y = angle;
    m.rotation.x = -pitch;
  }
  // Piers: instanced pairs every 0.18 u with a crossbeam, grounded on
  // the height field; skipped where land already reaches the deck.
  for (let d = 0.15; d < len - 0.04; d += 0.30) {
    const t = d / len;
    const cx = ax + dx * t, cz = az + dz * t;
    const baseY = groundHeight(cx, cz);
    const topY = yAt(t) - 0.008;
    if (topY - baseY < 0.03) continue;
    for (const side of [-1, 1]) {
      pierInst.add(cx + latX * 0.02 * side, (baseY + topY) / 2,
        cz + latZ * 0.02 * side, 0.0075, topY - baseY, 0.0075);
    }
    pierBeamInst.add(cx, topY - 0.003, cz, 0.068, 0.007, 0.012, angle); // R25 ties piers to deck edges
  }
  // NO lane dashes (R19: they were the dotted-line read at distance;
  // the continuous yellow centreline above replaces them). Lamps are
  // sparse detail, hidden beyond 34 u by the detail LOD.
  let lampSide = 1;
  for (let d = 0.36; d < len - 0.05; d += 0.72) {
    const t = d / len;
    lampSide = -lampSide;
    const p = pt(t, 0.026 * lampSide, yAt(t));
    lampPostInst.add(p.x, p.y + 0.006, p.z, 0.0018, 0.012, 0.0018);
    lampInst.add(p.x, p.y + 0.013, p.z, 0.0045, 0.0045, 0.0045);
  }
  // Cable-stayed towers: differentiated forms/heights (audit section 3).
  for (const tower of towers) {
    const { t, height, form } = tower;
    const base = pt(t, 0, 0);
    const groundY = Math.min(groundHeight(base.x, base.z), 0);
    const deckY = yAt(t);
    const topY = height; // above sea
    const fan = (anchorLat, anchorY, stations, deckLat) => {
      const a = pt(t, anchorLat, anchorY);
      for (const s of stations) {
        const tt = t + (s / len);
        if (tt < 0.01 || tt > 0.99) continue;
        const deckPt = pt(tt, deckLat, yAt(tt) + 0.005);
        cableInst.addStrut(a, deckPt, 0.015); // R26
        // Dark anchor node punctuates the stay on the pale deck.
        anchorInst.add(deckPt.x, deckPt.y + 0.002, deckPt.z, 0.017, 0.009, 0.017); // R26 anchor nodes punctuate dark roadway
      }
    };
    // Waterline plinth: grounds the pylon so it never reads as a
    // stick poking out of the sea / a ball island.
    const plinth = box(0.13, 0.045, 0.105, M.concrete, base.x, 0.01, base.z, parent);
    plinth.rotation.y = angle;
    const plinthRim = box(0.145, 0.009, 0.12, M.steelDark, base.x, 0.036, base.z, parent);
    plinthRim.rotation.y = angle;
    if (form === 'sail') {
      // Single inclined central mast, asymmetric fan (Jianghai sail).
      const foot = pt(t, 0, groundY);
      const top = pt(t, 0, topY); top.x -= ux * 0.11; top.z -= uz * 0.11; // R26 stronger sail lean
      strutMesh(foot, top, 0.030, 0.014, M.towerLeg, parent); // R26 sail mast
      const collar = pt(t, 0, deckY + 0.004);
      anchorInst.add(collar.x, collar.y, collar.z, 0.046, 0.011, 0.046); // R26 base collar
      // R26 sail triangle: thick back-struts mast -> deck behind,
      // distinct from the thin light fan stays (Jianghai sail form).
      for (const f of [0.55, 0.8, 1.0]) {
        const mp = pt(t, 0, deckY + (topY - deckY) * f);
        mp.x -= ux * 0.11 * f; mp.z -= uz * 0.11 * f;
        towerBeamInst.addStrut(mp, pt(t - 0.85 / len, 0, deckY + 0.005), 0.0075);
      }
      for (const f of [0.30, 0.44, 0.58, 0.72, 0.86, 1.0]) {
        const ay = deckY + (topY - deckY) * f;
        fan(0, ay, [0.55 + 1.05 * f, -(0.42 + 0.68 * f)], 0.026);
        fan(0, ay, [0.55 + 1.05 * f, -(0.42 + 0.68 * f)], -0.026);
      }
    } else {
      // Twin edge columns; 'dolphin' converges to a fin, 'knot' stays
      // parallel with cross-bracing between the columns.
      for (const side of [-1, 1]) {
        const foot = pt(t, 0.038 * side, groundY);
        // Dolphin converges only slightly (R23): near-closed A-frame
        // + fin was the solid black triangle.
        const topLat = form === 'dolphin' ? 0.015 * side : 0.042 * side; // R26 dolphin converges, knot splays
        const top = pt(t, topLat, topY);
        strutMesh(foot, top, 0.026, 0.013, M.towerLeg, parent); // R26 pale open frame
        const collar = pt(t, 0.038 * side, deckY + 0.004);
        anchorInst.add(collar.x, collar.y, collar.z, 0.04, 0.011, 0.04); // R26 base collar
        for (const f of [0.30, 0.44, 0.58, 0.72, 0.86, 1.0]) {
          const ay = deckY + (topY - deckY) * f;
          const aLat = 0.038 * side + (topLat - 0.038 * side) * f;
          fan(aLat, ay, [0.50 + 1.05 * f, -(0.50 + 1.05 * f)], 0.026 * side); // R25 wider fan
        }
      }
      // R23: 3 thin crossbeams, NO knot X-diagonals -- the braced
      // panel between the legs filled in as a black triangle.
      for (const f of [0.16, 0.50, 0.84]) {
        const y = deckY + (topY - deckY) * f;
        const lat = form === 'dolphin' ? 0.038 - 0.023 * f : 0.038 + 0.004 * f;
        towerBeamInst.addStrut(pt(t, -lat, y), pt(t, lat, y), 0.012); // R26
      }
      if (form === 'knot') {
        // R26 Chinese-knot crossing: one bold X between the splayed
        // legs (upper panel only, pale slim legs -- not the R22
        // filled black triangle). Existing tower-beam collector.
        const y0 = deckY + (topY - deckY) * 0.34, y1 = deckY + (topY - deckY) * 0.78;
        towerBeamInst.addStrut(pt(t, -0.039, y0), pt(t, 0.041, y1), 0.010);
        towerBeamInst.addStrut(pt(t, 0.039, y0), pt(t, -0.041, y1), 0.010);
      }
      if (form === 'dolphin') {
        // Slim fin cap above the columns (was a solid wedge).
        const fin = box(0.02, 0.062, 0.15, M.towerLeg, base.x, topY + 0.02, base.z, parent); // R26 dolphin fin silhouette
        fin.rotation.y = angle;
      }
    }
    // Tower-top aviation lamp (emissive dot, distance cue).
    lampInst.add(base.x, topY + (form === 'dolphin' ? 0.03 : 0.006), base.z, 0.005, 0.005, 0.005);
  }
  return len;
}

/** Shaped artificial island: straight seawall edges with pointed
 *  ends along the road axis (never a round ball), tiered skirt, pale
 *  top, flush grass insets beside a straight road strip. Returns top
 *  y. Terminus sits on field land, so its top is grounded on terrain
 *  instead of buried under it; sea islands use the clearance top. */
function islandOutline(len, wid) {
  return [
    [-len / 2, 0], [-len * 0.36, -wid / 2], [len * 0.3, -wid / 2],
    [len / 2, -wid * 0.16], [len / 2, wid * 0.16], [len * 0.3, wid / 2],
    [-len * 0.36, wid / 2]
  ];
}
function buildIsland(parent, cx, cz, len, wid, rotY, grounded = false) {
  const top = grounded ? Math.max(ISLAND_TOP, groundHeight(cx, cz) + 0.005) : ISLAND_TOP;
  const g = new THREE.Group();
  g.position.set(cx, 0, cz);
  g.rotation.y = rotY;
  parent.add(g);
  // Seawall skirt flares at the waterline, body rises to the top.
  extrudeShape(islandOutline(len * 1.1, wid * 1.22), -0.05, 0.045, M.seawallDark, g);
  extrudeShape(islandOutline(len, wid), -0.01, top + 0.01, M.seawallDark, g);
  // Dark seawall outline ring under the pale top (R21) so sea
  // islands read as distinct reclaimed land against the water;
  // terrain-grounded terminus gets a concrete (not pale) top.
  // R22: wider dark ring + mid-concrete top (pale top washed into
  // the sea glare); terminus keeps concrete too, no pale hub.
  extrudeShape(islandOutline(len * 1.0, wid * 0.98), top - 0.008, 0.005, M.seawallDark, g);
  extrudeShape(islandOutline(len * 0.9, wid * 0.8), top - 0.004, 0.005, M.concrete, g);
  // Flush grass insets either side of the road (flat, top + 0.0015).
  for (const side of [-1, 1]) {
    flatShape([
      [-len * 0.36, side * wid * 0.14], [len * 0.3, side * wid * 0.14],
      [len * 0.42, side * wid * 0.36], [-len * 0.28, side * wid * 0.42]
    ], top + 0.0015, M.grass, g);
  }
  // Road strip along the axis + pale edge lines.
  box(len * 0.92, 0.0025, DECK_W, M.asphalt, 0, top + 0.002, 0, g);
  for (const side of [-1, 1]) {
    box(len * 0.92, 0.003, 0.009, M.white, 0, top + 0.0025, side * 0.024, g); // R26 island road edges
  }
  return { group: g, top };
}

/** Tunnel portal: 0.055 wide x 0.03 high incl. frame (readability
 *  minimum over the 0.042 deck), dark mouth, wing walls, lamps.
 *  Local +Z faces out of the tunnel. */
function buildPortal(parent, px, pz, baseY, rotY) {
  const g = new THREE.Group();
  g.position.set(px, baseY, pz);
  g.rotation.y = rotY;
  parent.add(g);
  for (const side of [-1, 1]) {
    box(0.013, 0.042, 0.045, M.concrete, side * 0.031, 0.021, 0, g);
    const wing = box(0.007, 0.028, 0.07, M.seawall, side * 0.05, 0.014, 0.018, g);
    wing.rotation.y = side * 0.5;
    const lamp = new THREE.Mesh(G.sphere, M.lamp);
    lamp.scale.setScalar(0.005);
    lamp.position.set(side * 0.031, 0.047, 0.016);
    g.add(lamp);
  }
  box(0.075, 0.008, 0.045, M.concrete, 0, 0.038, 0, g);
  box(0.086, 0.007, 0.05, M.craneAccent, 0, 0.0455, 0, g); // R26 portal accent band
  box(0.05, 0.034, 0.004, M.tunnelMouth, 0, 0.017, 0.021, g);
  // Road throat running into the mouth.
  box(DECK_W, 0.002, 0.1, M.asphalt, 0, 0.001, 0.055, g);
  return g;
}

function islandBuilding(parent, x, z, w, d, h, top) {
  box(w, h, d, M.facade, x, top + h / 2, z, parent);
  box(w * 0.82, h * 0.68, 0.005, M.glass, x, top + h * 0.45, z + d / 2 + 0.001, parent); // R26 island building glass
  box(w + 0.02, 0.005, d + 0.02, M.roof, x, top + h + 0.002, z, parent); // R26 pale island roof vs dark seawall/sea
}

function buildBridge() {
  const g = new THREE.Group();
  g.name = 'asset-hzmb';
  g.userData.boundsNote = 'deck w 0.062 y 0.09 dark asphalt centre/white barriers (documented px-minimum, true 0.028, NOT widened); pale-steel open-frame towers maxY 0.30/0.34/0.27 knot X / sail lean 0.11 + back-struts / dolphin fin 0.15, bright cables r 0.015 fan +-1.55 sail +1.60/-1.10 6 levels (px-min vertical exception); islands 0.78x0.40/0.68x0.38/0.55x0.28 dark seawall ring top 0.045 pale-roof buildings (terminus terrain-grounded, NO link-road arms); portals 0.086 accent band (R26)';
  landmarksGroup.add(g);
  pierInst = new Inst(G.cyl, M.steelDark);
  pierBeamInst = new Inst(G.box, M.steelDark);
  cableInst = new Inst(G.cyl6, M.cable);
  towerBeamInst = new Inst(G.cyl6, M.towerLeg);
  anchorInst = new Inst(G.box, M.steelDark);
  lampInst = new Inst(G.sphere, M.lamp);
  lampPostInst = new Inst(G.cyl6, M.steelDark);

  const tunnelAngle = Math.atan2(WEST_ISLE[0] - HKBCF[0], WEST_ISLE[1] - HKBCF[1]);
  const bridgeAngle = Math.atan2(TERMINUS[0] - WEST_ISLE[0], TERMINUS[1] - WEST_ISLE[1]);

  // HKBCF island + boundary-crossing building.
  const hk = buildIsland(g, HKBCF[0], HKBCF[1], 0.68, 0.38, tunnelAngle + Math.PI / 2);
  islandBuilding(hk.group, 0.06, 0, 0.24, 0.13, 0.028, hk.top);
  // Western tunnel island + operations building.
  const west = buildIsland(g, WEST_ISLE[0], WEST_ISLE[1], 0.78, 0.40, tunnelAngle + Math.PI / 2);
  islandBuilding(west.group, -0.08, 0, 0.17, 0.10, 0.022, west.top);
  // Terminus island (grounded on coastal terrain) + Zhuhai/Macau ports.
  const term = buildIsland(g, TERMINUS[0], TERMINUS[1], 0.55, 0.28, bridgeAngle + Math.PI / 2, true);
  islandBuilding(term.group, 0, -0.07, 0.17, 0.08, 0.015, term.top);
  islandBuilding(term.group, 0, 0.07, 0.17, 0.08, 0.015, term.top);

  // Tunnel portals on the facing island edges (road dives between them;
  // deliberately no deck over the immersed tunnel).
  const tdx = WEST_ISLE[0] - HKBCF[0], tdz = WEST_ISLE[1] - HKBCF[1];
  const tLen = Math.hypot(tdx, tdz), tux = tdx / tLen, tuz = tdz / tLen;
  buildPortal(g, HKBCF[0] + tux * 0.27, HKBCF[1] + tuz * 0.27, hk.top,
    Math.atan2(tux, tuz));
  buildPortal(g, WEST_ISLE[0] - tux * 0.31, WEST_ISLE[1] - tuz * 0.31, west.top,
    Math.atan2(tux, tuz) + Math.PI);
  // Short ramps from island tops up to deck height at the portals' backs
  // are the road throats; the sea crossing itself is tunnel here.

  // HKBCF -> airport link ramp (deck 0.09 down to airfield level).
  buildDeck(g, HKBCF[0], HKBCF[1], -6.25, -5.1, DECK_Y, 0.058);
  // Main bridge: west island -> landfall start (2 u short of the
  // terminus), three differentiated cable-stayed towers (knot 0.26,
  // sail 0.30, dolphin 0.23 above sea, R21 px-min), then a segmented
  // terrain-following landfall causeway onto the terminus island.
  // R21 integration: a flat deck at y 0.09 was buried by the coastal
  // hill (h up to ~0.24) over the last ~1.4 u, so the ribbon dived
  // into the slope and the terminus read disconnected; each landfall
  // segment now rides max(DECK_Y, terrain + 0.025).
  const bdx = TERMINUS[0] - WEST_ISLE[0], bdz = TERMINUS[1] - WEST_ISLE[1];
  const bLen = Math.hypot(bdx, bdz), bux = bdx / bLen, buz = bdz / bLen;
  const landfall = [TERMINUS[0] - bux * 2.0, TERMINUS[1] - buz * 2.0];
  buildDeck(g, WEST_ISLE[0], WEST_ISLE[1], landfall[0], landfall[1], DECK_Y, DECK_Y, [
    { t: 0.30, height: 0.30, form: 'knot' },
    { t: 0.556, height: 0.34, form: 'sail' },
    { t: 0.813, height: 0.27, form: 'dolphin' }
  ]);
  const SEG = 8;
  const rampY = (t) => {
    if (t >= 1) return term.top + 0.004;
    const px = landfall[0] + (TERMINUS[0] - landfall[0]) * t;
    const pz = landfall[1] + (TERMINUS[1] - landfall[1]) * t;
    return Math.max(DECK_Y, groundHeight(px, pz) + 0.025);
  };
  for (let i = 0; i < SEG; i++) {
    const t0 = i / SEG, t1 = (i + 1) / SEG;
    buildDeck(g,
      landfall[0] + (TERMINUS[0] - landfall[0]) * t0,
      landfall[1] + (TERMINUS[1] - landfall[1]) * t0,
      landfall[0] + (TERMINUS[0] - landfall[0]) * t1,
      landfall[1] + (TERMINUS[1] - landfall[1]) * t1,
      rampY(t0), rampY(t1));
  }
  // R21: NO western link roads. R20's ground-hugging stubs (Zhuhai
  // 2.70 u to (-28.15,9.65), Macau 1.12 u to (-26.8,12.45)) still
  // radiated from the terminus as a giant cross at ?shot=bridge --
  // any arm long enough to reach land reads as a bridge arm at that
  // framing, so the bridge now lands on the terminus island only.

  pierInst.build(g, 'hzmb-piers');
  pierBeamInst.build(g, 'hzmb-pier-beams');
  cableInst.build(g, 'hzmb-cables');
  anchorInst.build(g, 'hzmb-cable-anchors');
  towerBeamInst.build(g, 'hzmb-tower-beams');
  const detail = new THREE.Group();
  detail.name = 'hzmb-detail';
  g.add(detail);
  lampPostInst.build(detail, 'hzmb-lamp-posts');
  lampInst.build(detail, 'hzmb-lamps');
  registerDetail(detail, -16, 0.1, 4.5, 11, 34); // R19: lamps only close-up
  return g;
}

// ==================== AIRPORT (Chek Lap Kok) ====================
// Centre nudged 0.18 SE from the round-13 anchor so the larger shaped
// 5.0x2.6 three-runway island stays off the Tuen Mun coast smear
// (max terrain in footprint ~0.0). Local +X = runway axis (071 deg),
// local +Z = south. Island width is asymmetric (north edge -1.0,
// south edge +1.6) following the reclaimed footprint.
const AIRPORT_CENTRE = { x: -8.3, z: -4.25 };
const RUNWAY_ANGLE = 0.332;
const RUNWAY_LEN = 3.17;
const RUNWAY_W = 0.085; // px minimum (true 60 m = 0.05; 0.06 was an 11 px black line)
const RUNWAY_V = [-0.88, -0.30, 0.87]; // north / centre / south
const AIRFIELD_TOP = 0.05; // R19: ocean clamp ceiling 0.045 over N runway

function airportWorld(u, v, y) {
  const ax = Math.cos(RUNWAY_ANGLE), az = -Math.sin(RUNWAY_ANGLE);
  const px = Math.sin(RUNWAY_ANGLE), pz = Math.cos(RUNWAY_ANGLE);
  return [AIRPORT_CENTRE.x + u * ax + v * px, y, AIRPORT_CENTRE.z + u * az + v * pz];
}

function buildAirport() {
  const g = new THREE.Group();
  g.name = 'asset-airport';
  g.userData.boundsNote = 'island 5.0x2.58 straight-seawall CLK polygon top 0.05 deep grass; runways 3x 3.17x0.085 span 1.75 near-black, markings ~1.3x wider emissive (R26 px-min, geometry kept); terminal 0.86 roof 0.041 teal-seam Y + dark glass kept; tower ~0.10 shaft r 0.034/0.017 cab r 0.055 accent disc r 0.06 (R26 px-min); jet bridges dark slate w 0.062 + bold stripe/cab/bogie to forward doors (R26 px-min)';
  g.position.set(AIRPORT_CENTRE.x, 0, AIRPORT_CENTRE.z);
  g.rotation.y = RUNWAY_ANGLE;
  landmarksGroup.add(g);

  // Chek Lap Kok platform (R19): straight reclaimed seawalls, not an
  // ellipse -- long straight north shore, angled NE/SE corners, east
  // end narrower, south shore with a shallow bay notch east of centre
  // and the original-island SW bulge. Bounds unchanged: u +-2.5,
  // v -0.98..1.60 (5.0x2.58). North runway v -0.88 keeps 0.10 margin.
  const outline = [
    [-2.5, 0.05], [-2.28, -0.68], [-1.92, -0.98], [1.85, -0.98],
    [2.42, -0.62], [2.5, -0.05], [2.38, 0.62], [1.95, 1.02],
    [1.15, 1.18], [0.75, 1.04], [0.2, 1.22], [-0.9, 1.3],
    [-1.75, 1.6], [-2.3, 1.05]
  ];
  extrudeShape(outline, -0.055, AIRFIELD_TOP + 0.055, M.seawall, g);
  const topOutline = outline.map(([u, v]) => [u * 0.99, 0.31 + (v - 0.31) * 0.98]);
  // Island top IS the mowing-striped grass (flush, island-shaped) —
  // no separate olive rectangles to read as floating boards.
  extrudeShape(topOutline, AIRFIELD_TOP - 0.004, 0.005, M.grass, g);

  // Ground zones, flush with the island top (y 0.0315, no slab edge):
  // mowing-striped grass insets tapered to the island outline and
  // broken by taxiway crossings, light concrete aprons. (Round 16's
  // big flat olive rectangles read as floating boards.)
  // Subtle dry-grass mow bands between the runways only, tapered to
  // the island and low-contrast against the grass top (no hard-edged
  // boards). Aprons/taxiways/runways provide the strong shapes.
  // Irregular dry patches (R19: the tapered rectangles read as boards
  // on the striped grass; these are low-contrast and off-axis).
  for (const patch of [
    [[-2.05, -0.68], [-0.7, -0.6], [-0.55, -0.46], [-1.9, -0.44], [-2.15, -0.56]],
    [[0.75, -0.66], [2.0, -0.58], [2.1, -0.44], [0.9, -0.42]],
    [[-2.0, 0.1], [-1.05, 0.02], [-0.92, 0.4], [-1.8, 0.55], [-2.12, 0.34]],
    [[1.15, 0.08], [2.05, 0.16], [1.95, 0.52], [1.05, 0.46]],
    [[-1.5, 1.02], [-0.2, 0.98], [0.35, 1.14], [-0.7, 1.24], [-1.65, 1.18]]
  ]) flatShape(patch, AIRFIELD_TOP + 0.0015, M.grassDry, g);
  flatShape([[-0.75, -0.02], [0.85, -0.02], [0.95, 0.78], [-0.65, 0.78]], AIRFIELD_TOP + 0.002, M.apron, g);
  flatShape([[-0.55, -0.72], [0.45, -0.72], [0.5, -0.44], [-0.5, -0.44]], AIRFIELD_TOP + 0.002, M.apron, g);

  const detail = new THREE.Group();
  detail.name = 'airport-detail';
  g.add(detail);
  const markInst = new Inst(G.box, M.markWhite);
  const yellowInst = new Inst(G.box, M.markYellow);
  const lightInst = new Inst(G.sphere, M.lamp);
  const taxiLightInst = new Inst(G.sphere, M.taxiBlue);
  const threshGreenInst = new Inst(G.sphere, M.threshGreen);
  const threshRedInst = new Inst(G.sphere, M.threshRed);

  // Taxiways: flat ribbons parallel to runways + connectors, yellow
  // centrelines in detail LOD.
  for (const v of [-0.58, 0.62]) {
    box(3.3, 0.003, 0.068, M.taxiway, 0, AIRFIELD_TOP + 0.003, v, g); // R26 taxiway ribbon
    for (const side of [-1, 1]) {
      markInst.add(0, AIRFIELD_TOP + 0.005, v + side * 0.028, 3.26, 0.0016, 0.008); // R26
      for (let u = -1.6; u <= 1.6; u += 0.2) {
        taxiLightInst.add(u, AIRFIELD_TOP + 0.007, v + side * 0.038, 0.005, 0.005, 0.005); // R26
      }
    }
    for (let u = -1.55; u <= 1.55; u += 0.16) {
      yellowInst.add(u, AIRFIELD_TOP + 0.005, v, 0.09, 0.0016, 0.012); // R26 taxiway centreline
    }
  }
  // Connectors are staggered segments between runway pairs, not a
  // continuous grid slicing through grass and terminal (round 16's
  // black line network).
  for (const [u, v0, v1] of [
    [-1.45, -0.88, -0.3], [-0.7, -0.3, 0.62], [0.1, -0.88, -0.3],
    [0.85, -0.3, 0.87], [1.5, -0.88, -0.3], [-1.1, 0.62, 0.87],
    [1.15, 0.62, 0.87]
  ]) {
    box(0.062, 0.003, v1 - v0, M.taxiway, u, AIRFIELD_TOP + 0.003, (v0 + v1) / 2, g); // R26 connector
    for (let v = v0 + 0.06; v <= v1 - 0.04; v += 0.16) {
      yellowInst.add(u, AIRFIELD_TOP + 0.005, v, 0.012, 0.0016, 0.09); // R26
    }
  }

  // Three runways: flat asphalt, threshold/touchdown/centreline/edge
  // markings instanced, edge lights instanced (detail LOD).
  for (const v of RUNWAY_V) {
    box(RUNWAY_LEN, 0.004, RUNWAY_W, M.asphalt, 0, AIRFIELD_TOP + 0.004, v, g);
    // Pale shoulder strips outline each dark runway against the grass.
    for (const side of [-1, 1]) {
      markInst.add(0, AIRFIELD_TOP + 0.003, v + side * 0.054, RUNWAY_LEN + 0.05, 0.0016, 0.019); // R26 runway shoulder outline
    }
    for (const end of [-1, 1]) {
      // Threshold piano keys: 6 wide stripes (0.008 = ~1.6 px at the
      // airport view; R17's 8x 0.004 aliased away).
      for (let i = 0; i < 6; i++) {
        markInst.add(end * (RUNWAY_LEN / 2 - 0.06), AIRFIELD_TOP + 0.0065,
          v - 0.0325 + i * 0.013, 0.10, 0.0016, 0.011); // R26 threshold keys
      }
      // Designator block + touchdown zone pairs.
      markInst.add(end * (RUNWAY_LEN / 2 - 0.17), AIRFIELD_TOP + 0.0065, v, 0.06, 0.0016, 0.052); // R26 designator
      for (const dv of [-0.02, 0.02]) {
        markInst.add(end * (RUNWAY_LEN / 2 - 0.32), AIRFIELD_TOP + 0.0065, v + dv,
          0.14, 0.0016, 0.017); // R26 touchdown
        markInst.add(end * (RUNWAY_LEN / 2 - 0.55), AIRFIELD_TOP + 0.0065, v + dv,
          0.09, 0.0016, 0.017);
      }
      // Threshold light bar: green on approach end, red far end.
      const threshInst = end < 0 ? threshGreenInst : threshRedInst;
      for (let i = 0; i < 5; i++) {
        threshInst.add(end * (RUNWAY_LEN / 2 + 0.015), AIRFIELD_TOP + 0.008,
          v - 0.04 + i * 0.02, 0.005, 0.005, 0.005);
      }
    }
    for (let u = -1.35; u <= 1.35; u += 0.27) {
      markInst.add(u, AIRFIELD_TOP + 0.0065, v, 0.17, 0.0016, 0.019); // R26 centreline
    }
    for (const side of [-1, 1]) {
      markInst.add(0, AIRFIELD_TOP + 0.0065, v + side * 0.036, RUNWAY_LEN - 0.06, 0.0016, 0.011); // R26 edge line
      for (let u = -1.5; u <= 1.5; u += 0.25) {
        lightInst.add(u, AIRFIELD_TOP + 0.009, v + side * 0.056, 0.006, 0.006, 0.006); // R26
      }
    }
  }

  // ---- Terminal complex: Y-shaped roof massing, 0.85 overall ----
  // Spine east-west, two arms diverging west; segmented roof strips
  // over dark glass walls with a dark fascia line under the bright
  // roof edge. Roof top 0.04 above island (was ~0.10).
  const term = new THREE.Group();
  term.name = 'airport-terminal';
  g.add(term);
  const roofSeg = (ax, az, bx, bz, w) => {
    const segs = 3;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs, t1 = (i + 0.92) / segs;
      const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0;
      const x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
      beam(x0, z0, x1, z1, w, AIRFIELD_TOP, 0.026, M.glass, term);
      beam(x0, z0, x1, z1, w + 0.04, AIRFIELD_TOP + 0.026, 0.007, M.steelDark, term);
      beam(x0, z0, x1, z1, w + 0.042, AIRFIELD_TOP + 0.031, 0.007, M.roof, term);
      beam(x0, z0, x1, z1, w * 0.58, AIRFIELD_TOP + 0.038, 0.005, M.livery, term); // R26 Y ridge
    }
  };
  roofSeg(-0.08, 0.30, 0.44, 0.30, 0.17);   // spine
  roofSeg(-0.08, 0.30, -0.42, 0.06, 0.135); // NW arm
  roofSeg(-0.08, 0.30, -0.42, 0.55, 0.135); // SW arm
  // Concourse fingers south from the spine + satellite/midfield massing.
  for (const u of [-0.02, 0.18, 0.38]) {
    beam(u, 0.36, u, 0.58, 0.05, AIRFIELD_TOP, 0.018, M.glass, term);
    beam(u, 0.36, u, 0.58, 0.064, AIRFIELD_TOP + 0.018, 0.005, M.roof, term);
  }
  beam(-0.42, -0.58, 0.30, -0.58, 0.06, AIRFIELD_TOP, 0.016, M.glass, term);
  beam(-0.42, -0.58, 0.30, -0.58, 0.074, AIRFIELD_TOP + 0.016, 0.005, M.roof, term);
  box(0.16, 0.015, 0.07, M.facade, 0.62, AIRFIELD_TOP + 0.0075, 0.32, term);
  box(0.17, 0.004, 0.08, M.roof, 0.62, AIRFIELD_TOP + 0.017, 0.32, term);
  // Landside road + car-park aggregate marks south of terminal.
  box(0.9, 0.003, 0.035, M.taxiway, 0.05, AIRFIELD_TOP + 0.0035, 0.72, g);
  flatShape([[-0.3, 0.76], [0.45, 0.76], [0.45, 0.84], [-0.3, 0.84]], AIRFIELD_TOP + 0.0025, M.apronDark, g);

  // Control tower 0.09 high (was 0.23): wide tapered white shaft,
  // dark glass cab band wider than the shaft, roof disc, antenna —
  // silhouette first, since at this height it is a few px tall.
  const tower = new THREE.Group();
  tower.position.set(0.58, AIRFIELD_TOP, -0.02);
  g.add(tower);
  box(0.13, 0.016, 0.08, M.facade, 0, 0.008, 0, tower); // R26 tower base
  box(0.14, 0.005, 0.09, M.steelDark, 0, 0.018, 0, tower); // R26
  // R23: wider tapered shaft + accent bands + wider cab with pale
  // rim under dark glass, so the tower reads as shaft/cab/disc at
  // airport distance instead of a thin white stick. Top unchanged.
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.034, 0.062, 10), M.steelDark); // R26 dark shaft vs pale sky/apron
  shaft.position.y = 0.037;
  tower.add(shaft);
  cyl(0.027, 0.005, M.craneAccent, 0, 0.032, 0, tower); // R26
  cyl(0.022, 0.005, M.craneAccent, 0, 0.054, 0, tower); // R26
  cyl(0.059, 0.006, M.white, 0, 0.07, 0, tower); // R26 cab rim
  cyl(0.055, 0.024, M.glass, 0, 0.082, 0, tower); // R26 cab
  cyl(0.061, 0.007, M.craneAccent, 0, 0.095, 0, tower); // R26 accent roof disc
  cyl(0.0012, 0.012, M.steel, 0, 0.089, 0, tower, 6);
  const beacon = new THREE.Mesh(G.sphere, M.lamp);
  beacon.scale.setScalar(0.010); // R26
  beacon.position.y = 0.098;
  tower.add(beacon);

  // Jet bridges + stand lead-in lines (detail LOD, instanced).
  // R23: bridges angle from the finger/satellite to the forward
  // door, offset from the fuselage centreline (they used to run
  // straight into the nose/centreline as dark boxes). Light body,
  // dark roof, yellow roof stripe, rotunda, support bogie, cab head.
  const jetInst = new Inst(G.box, M.jetBridge);
  const jetRoofInst = new Inst(G.box, M.steelDark);
  const jetStripeInst = new Inst(G.box, M.markYellow);
  const stands = [
    // [u, v, localYaw, jetFromU, jetFromV, jetToU, jetToV]
    [-0.02, 0.645, Math.PI / 2, -0.035, 0.565, -0.006, 0.61],
    [0.18, 0.645, Math.PI / 2, 0.165, 0.565, 0.194, 0.61],
    [0.38, 0.645, Math.PI / 2, 0.365, 0.565, 0.394, 0.61],
    [-0.30, 0.02, -0.6, -0.34, 0.10, -0.282, 0.048],
    [-0.30, 0.62, 0.6, -0.34, 0.52, -0.282, 0.592],
    [-0.05, -0.46, Math.PI / 2, -0.065, -0.545, -0.036, -0.485]
  ];
  for (const [u, v, yaw, ju, jv, tu, tv] of stands) {
    const mx = (tu + ju) / 2, mz = (tv + jv) / 2;
    const len = Math.hypot(tu - ju, tv - jv);
    const ang = -Math.atan2(tv - jv, tu - ju);
    jetInst.add(mx, AIRFIELD_TOP + 0.019, mz, len, 0.026, 0.062, ang); // R26 body px-minimum
    jetInst.add(ju + (tu - ju) * 0.72, AIRFIELD_TOP + 0.017, jv + (tv - jv) * 0.72,
      len * 0.5, 0.02, 0.048, ang); // R26 telescoping section toward cab
    jetRoofInst.add(mx, AIRFIELD_TOP + 0.034, mz, len, 0.006, 0.068, ang); // R26 roof
    jetStripeInst.add(mx, AIRFIELD_TOP + 0.038, mz, len * 0.95, 0.0025, 0.026, ang); // R26 bold stripe
    jetInst.add(ju, AIRFIELD_TOP + 0.017, jv, 0.068, 0.034, 0.068); // R26 rotunda
    jetRoofInst.add(tu, AIRFIELD_TOP + 0.019, tv, 0.062, 0.032, 0.056, ang + 0.5); // R26 cab
    const sx = ju + (tu - ju) * 0.68, sz = jv + (tv - jv) * 0.68;
    jetInst.add(sx, AIRFIELD_TOP + 0.007, sz, 0.017, 0.014, 0.017); // R26 support
    jetRoofInst.add(sx, AIRFIELD_TOP + 0.0025, sz, 0.04, 0.005, 0.022, ang); // R26 bogie
    // Painted stand outline grounds the parked plane on the apron.
    const ax = Math.cos(yaw), az = -Math.sin(yaw);
    const px = Math.sin(yaw), pz = Math.cos(yaw);
    for (const side of [-1, 1]) {
      yellowInst.add(u + px * 0.058 * side, AIRFIELD_TOP + 0.0055,
        v + pz * 0.058 * side, 0.13, 0.0012, 0.009, yaw); // R26 stand outline, x1.72 plane
      yellowInst.add(u + ax * 0.064 * side, AIRFIELD_TOP + 0.0055,
        v + az * 0.064 * side, 0.12, 0.0012, 0.009, yaw + Math.PI / 2);
    }
    for (let sd = -0.05; sd <= 0.05; sd += 0.025) {
      yellowInst.add(u + sd, AIRFIELD_TOP + 0.0055, v, 0.014, 0.0012, 0.007); // R26 lead-in
    }
  }
  // Service-vehicle aggregate dots on apron roads (detail only).
  const rand = seeded(1601);
  const vehicleInst = new Inst(G.box, M.white);
  const vehicleCols = [0xd8d8d2, 0xb8a888, 0x7d8a92, 0xa88a6a].map((c) => new THREE.Color(c));
  for (let i = 0; i < 26; i++) {
    vehicleInst.add(-0.6 + rand() * 1.3, AIRFIELD_TOP + 0.006, 0.08 + rand() * 0.6,
      0.021, 0.006, 0.009, rand() * Math.PI, vehicleCols[i % 4]); // R26 service vehicles
  }

  // Apron floodlight masts (night silhouette + light dots).
  for (const [fu, fv] of [[-0.55, 0.1], [0.55, 0.1], [-0.55, 0.7], [0.55, 0.7], [0, -0.48]]) {
    cyl(0.0045, 0.055, M.steelDark, fu, AIRFIELD_TOP + 0.027, fv, detail, 6); // R26 floodlight mast
    lightInst.add(fu, AIRFIELD_TOP + 0.057, fv, 0.009, 0.009, 0.009); // R26
  }
  markInst.build(detail, 'runway-markings');
  taxiLightInst.build(detail, 'taxiway-blue-lights');
  threshGreenInst.build(detail, 'threshold-green-lights');
  threshRedInst.build(detail, 'threshold-red-lights');
  yellowInst.build(detail, 'taxiway-markings');
  lightInst.build(detail, 'runway-edge-lights');
  jetInst.build(detail, 'jet-bridges');
  jetRoofInst.build(detail, 'jet-bridge-roofs');
  jetStripeInst.build(detail, 'jet-bridge-stripes');
  vehicleInst.build(detail, 'service-vehicles');
  registerDetail(detail, AIRPORT_CENTRE.x, 0.05, AIRPORT_CENTRE.z, 2.5, 85);
  return stands;
}

// ==================== CONTAINER PORT ====================
// Quay aggregate 2.2 x 0.55 along the Kwai Chung coast. ROUND 19:
// the coast here runs diagonal (land x -3.94 at z -5.8 -> x -2.23 at
// z -3.7), so the quay group is rotated 0.68 rad to lie along it:
// local -X berth edge in open water (terrain -0.01..-0.03), local
// +X yard edge against rising land (terrain <=0.075 under the
// footprint). Centre (-3.13,-4.69) sits 0.10 seaward of the
// h=0.06 coastline at z -4.75. QUAY_TOP 0.09 is a clearance
// exception: the ocean floor-clamp pins water up to y 0.080 beside
// this coast (see header), which submerged the old 0.025 top, the
// yard and the ship. Cranes on rails along the berth edge, yard
// blocks behind them, two ULCS berthed alongside under the booms.
const PORT_CENTRE = { x: -3.13, z: -4.69 };
const PORT_ROT = 0.68;
const QUAY_TOP = 0.09;

function buildPort() {
  const g = new THREE.Group();
  g.name = 'asset-port';
  g.userData.boundsNote = 'quay 2.2x0.55 rot 0.68 centre (-3.13,-4.69) top 0.09 (ocean-clamp clearance; boom tip x -0.36 local, trolley over ship centre lx -0.338); R26 one-tone apronDark quay top/working apron/backland/podium, backland+podium widened to lx ~0.95 under warehouses/urban, urban rows lx 0.68/0.86 touching warehouses, enlarged lowered end ramps/cheeks; cranes h 0.14 above quay leg r 0.0105 on quay rails; yard dense 16 rows blocks 0.098x0.118 solid top caps h 0.026-0.06; fender dolphins/spring moorings/gangways to ships lx -0.338';
  g.position.set(PORT_CENTRE.x, 0, PORT_CENTRE.z);
  g.rotation.y = PORT_ROT;
  landmarksGroup.add(g);

  // Shaped quay: straight berth edge west, east edge cut back at the
  // north end where the coast rises.
  extrudeShape([
    [-0.275, -1.1], [0.14, -1.1], [0.275, -0.78], [0.275, 1.1], [-0.275, 1.1]
  ], -0.055, QUAY_TOP + 0.055, M.seawallDark, g); // R26 dark waterline body
  extrudeShape([
    [-0.265, -1.08], [0.13, -1.08], [0.265, -0.78], [0.265, 1.08], [-0.265, 1.08]
  ], QUAY_TOP - 0.004, 0.005, M.apronDark, g); // R26 same tone as backland: no slab outline
  // R22 end ramps: quay ends slope down into the coast instead of
  // ending as detached slab corners.
  for (const end of [-1, 1]) {
    // R23 wider transition apron overlapping quay end + backland,
    // with cheek walls angled landward so ends merge into coast.
    const ramp = box(0.88, 0.02, 0.64, M.apronDark, 0.16, QUAY_TOP - 0.032, end * 1.30, g); // R26 end apron merges to coast
    ramp.rotation.x = end * 0.10; // R26 gentler end slope
    const rampRoad = box(0.11, 0.004, 0.60, M.asphalt, 0.20, QUAY_TOP - 0.020, end * 1.30, g); // R26
    rampRoad.rotation.x = end * 0.10; // R26
    // Cheek runs from berth corner landward/outward to backland.
    const cheek = box(0.9, 0.075, 0.055, M.seawallDark, 0.12, QUAY_TOP - 0.040, end * 1.24, g); // R26
    cheek.rotation.y = -end * 0.36;
    const cheekCap = box(0.9, 0.008, 0.07, M.apronDark, 0.12, QUAY_TOP + 0.001, end * 1.24, g); // R26
    cheekCap.rotation.y = -end * 0.36;
  }
  // Dark yard apron behind the crane rails so container blocks and
  // crane legs contrast with the ground they stand on.
  box(0.64, 0.003, 2.14, M.apronDark, 0.04, QUAY_TOP + 0.0015, 0, g); // R26 rail-to-warehouse one surface
  // Berth edge stripe, crane rails, yard roads.
  box(0.02, 0.004, 2.16, M.markYellow, -0.262, QUAY_TOP + 0.002, 0, g);
  for (const rx of [-0.262, -0.225]) {
    box(0.006, 0.004, 2.1, M.steelDark, rx, QUAY_TOP + 0.002, 0, g);
  }
  for (const rz of [-0.72, -0.24, 0.24, 0.72]) {
    box(0.42, 0.0025, 0.035, M.taxiway, 0.03, QUAY_TOP + 0.0015, rz, g);
  }
  // Backland apron (R20): sloping paved wedge east of the quay so
  // the slab merges into the coast instead of standing detached.
  // Top falls 0.088 at lx 0.24 to 0.070 at lx 0.78; terrain there
  // rises 0.077 -> ~0.10, so the wedge visibly bridges the step
  // near the quay and is buried where the land takes over.
  const backSlope = Math.atan2(0.088 - 0.070, 0.54);
  const backland = box(0.74, 0.02, 2.34, M.apronDark, 0.58, 0.067, 0, g); // R26 extends under urban rows
  backland.rotation.z = -backSlope;
  // R23 podium shoulder under warehouses/verge/road, tying quay
  // backland to the urban rows as one built-coast platform.
  box(0.64, 0.032, 2.4, M.apronDark, 0.64, 0.056, 0, g); // R26 podium same tone, to lx 0.96
  // R21: pale overlay narrowed to the quay step only -- the full-
  // width pale slab was the detached grey sheet behind the yard.
  const backEdge = box(0.22, 0.004, 2.3, M.apronDark, 0.33, 0.0845, 0, g); // R26 quay-to-backland shoulder
  backEdge.rotation.z = -backSlope;
  // Lane markings on the backland: two longitudinal truck lanes
  // following the slope + transverse crossings at the yard roads.
  for (const lx of [0.36, 0.52, 0.68]) {
    const ly = 0.088 - (lx - 0.24) * Math.tan(backSlope) + 0.003;
    const lane = box(0.008, 0.002, 2.18, M.markWhite, lx, ly, 0, g);
    lane.rotation.z = -backSlope;
  }
  // R22 green verge + dark coast road along the backland so the
  // quay reads as part of the built coast, not a slab on the hill.
  const verge = box(0.09, 0.003, 2.3, M.grassDry, 0.60, 0.079, 0, g); // R26 coast verge
  verge.rotation.z = -backSlope;
  const coastRoad = box(0.11, 0.003, 2.3, M.asphalt, 0.68, 0.0765, 0, g); // R26 coast road
  coastRoad.rotation.z = -backSlope;
  for (const rz of [-0.72, -0.24, 0.24, 0.72]) {
    const cross = box(0.5, 0.002, 0.03, M.taxiway, 0.51, 0.082, rz, g);
    cross.rotation.z = -backSlope;
  }
  // Backland warehouses on the apron (R20): three long sheds fill
  // the gap between yard and hillside; bases embedded at y 0.068
  // so no floating edge shows where terrain dips at the south end.
  for (const wz of [-0.68, 0, 0.68]) {
    box(0.24, 0.04, 0.52, M.facade, 0.47, 0.088, wz, g);
    box(0.27, 0.007, 0.55, M.steelDark, 0.47, 0.1115, wz, g);
    box(0.27, 0.008, 0.55, M.craneTeal, 0.47, 0.105, wz, g);
  }
  // Urban edge (R21): low city blocks behind the warehouses at
  // lx 0.74, bases buried at y 0.05, tops 0.11-0.16, so the quay
  // backland merges into a built coast instead of ending at a slab
  // edge against the hill. Heights vary; footprint is aggregate.
  const urbanRand = seeded(3107);
  for (let uz = -1.02; uz <= 1.02; uz += 0.17) {
    const uh = 0.06 + urbanRand() * 0.05;
    box(0.18, uh, 0.15, M.facade, 0.68, 0.05 + uh / 2, uz, g); // R26 touches warehouses
    box(0.19, 0.005, 0.16, M.steelDark, 0.68, 0.052 + uh, uz, g);
  }
  // R22 second, taller staggered row behind the first: the quay
  // backland now steps up into a city edge instead of stopping.
  for (let uz = -0.94; uz <= 1.02; uz += 0.19) {
    const uh = 0.09 + urbanRand() * 0.06;
    box(0.20, uh, 0.17, M.facade, 0.86, 0.05 + uh / 2, uz, g); // R26 city edge on podium
    box(0.21, 0.005, 0.18, M.steelDark, 0.86, 0.052 + uh, uz, g);
  }

  // ---- STS cranes: 0.10 high (was 0.25), outreach 0.054, backreach
  // 0.021, span 0.025. Shorter but chunkier: thick teal legs, white
  // lattice boom + tie rods, rust machinery house — silhouette and
  // colour contrast carry identification at HK/airport distance.
  const tealStruts = new Inst(G.cyl6, M.craneTeal);
  const whiteStruts = new Inst(G.cyl6, M.craneWhite);
  const detail = new THREE.Group();
  detail.name = 'port-detail';
  g.add(detail);
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const craneZ = [-0.52, -0.28, 0.02, 0.44, 0.66]; // over berthed ships at z -0.40 / +0.55
  for (const cz of craneZ) {
    const legX = [-0.262, -0.225];       // waterside / landside rails (span 0.037)
    const legZ = [cz - 0.03, cz + 0.03];
    const boomY = QUAY_TOP + 0.09;
    const topY = QUAY_TOP + 0.14;
    for (const lx of legX) {
      for (const lz of legZ) {
        tealStruts.addStrut(V3(lx, QUAY_TOP, lz), V3(lx, boomY, lz), 0.0105);
      }
    }
    // Bogies on the rails: feet planted on the quay edge (R20).
    for (const lx of legX) {
      box(0.026, 0.014, 0.095, M.craneAccent, lx, QUAY_TOP + 0.007, cz, g);
    }
    // Portal bracing on both leg frames + sill / mid beams.
    for (const lx of legX) {
      tealStruts.addStrut(V3(lx, QUAY_TOP + 0.006, legZ[0]), V3(lx, boomY, legZ[1]), 0.0036);
      tealStruts.addStrut(V3(lx, QUAY_TOP + 0.006, legZ[1]), V3(lx, boomY, legZ[0]), 0.0036);
      tealStruts.addStrut(V3(lx, boomY, legZ[0]), V3(lx, boomY, legZ[1]), 0.0046);
      tealStruts.addStrut(V3(lx, QUAY_TOP + 0.04, legZ[0]),
        V3(lx, QUAY_TOP + 0.04, legZ[1]), 0.0038);
    }
    for (const lz of legZ) {
      tealStruts.addStrut(V3(legX[0], boomY, lz), V3(legX[1], boomY, lz), 0.0046);
      // A-frame tower legs to apex.
      whiteStruts.addStrut(V3(legX[0], boomY, lz), V3(-0.243, topY, cz), 0.005);
      whiteStruts.addStrut(V3(legX[1], boomY, lz), V3(-0.243, topY, cz), 0.005);
    }
    // Boom lattice: outreach to x -0.34, over the berthed ship's
    // centreline (-0.315); backreach to x -0.19 over the yard.
    const boomTipX = -0.36, backX = -0.19;
    for (const dz of [-0.013, 0.013]) {
      whiteStruts.addStrut(V3(boomTipX, boomY, cz + dz), V3(backX, boomY, cz + dz), 0.0085);
      whiteStruts.addStrut(V3(boomTipX, boomY + 0.016, cz + dz),
        V3(backX, boomY + 0.016, cz + dz), 0.0036);
      for (let i = 0; i < 8; i++) {
        const x0 = boomTipX + (backX - boomTipX) * (i / 8);
        const x1 = boomTipX + (backX - boomTipX) * ((i + 1) / 8);
        whiteStruts.addStrut(V3(x0, boomY, cz + dz), V3(x1, boomY + 0.016, cz + dz), 0.0026);
      }
    }
    // Tie rods apex -> boom tip / backreach end.
    for (const dz of [-0.013, 0.013]) {
      whiteStruts.addStrut(V3(-0.243, topY, cz), V3(boomTipX + 0.004, boomY + 0.016, cz + dz), 0.003);
      whiteStruts.addStrut(V3(-0.243, topY, cz), V3(backX - 0.004, boomY + 0.016, cz + dz), 0.003);
    }
    // Machinery house, operator cab, trolley + spreader over the ship.
    box(0.045, 0.018, 0.042, M.craneAccent, -0.215, boomY + 0.024, cz, g);
    box(0.02, 0.012, 0.02, M.glass, -0.32, boomY - 0.012, cz, detail);
    // Trolley/spreader over the R22 ship centreline lx -0.338,
    // spreader held just above the taller container stacks.
    box(0.024, 0.007, 0.026, M.craneAccent, -0.338, boomY - 0.004, cz, detail);
    for (const dz of [-0.01, 0.01]) {
      tealStruts.addStrut(V3(-0.338, boomY - 0.007, cz + dz),
        V3(-0.338, QUAY_TOP + 0.078, cz + dz), 0.003); // R25 hoist cables read over stacks
    }
    box(0.03, 0.006, 0.042, M.craneAccent, -0.338, QUAY_TOP + 0.075, cz, detail);
    const lamp = new THREE.Mesh(G.sphere, M.lamp);
    lamp.scale.setScalar(0.0055);
    lamp.position.set(-0.243, topY + 0.006, cz);
    detail.add(lamp);
  }
  tealStruts.build(g, 'sts-crane-teal');
  whiteStruts.build(g, 'sts-crane-white');

  // Container yard: aggregate blocks 0.08x0.025, h 0.009-0.016,
  // textured rows; near-white instance tints so the container colours
  // themselves carry (dark tints muddied them to grey in round 16).
  const yardInst = new Inst(G.box, M.yard);
  // R23 solid top caps: textured box tops were the moire source
  // from above; a muted solid cap reads as container roofs.
  const yardCapInst = new Inst(G.box, M.white);
  const capCols = [0x9a6a52, 0x5a7f8e, 0x71855f, 0xa88a5c, 0x7a7292, 0x9c6666]
    .map((c) => new THREE.Color(c));
  const rand = seeded(2407);
  const tints = [0xf2ece2, 0xe4ecee, 0xe8eee0, 0xf2e4da, 0xe8e2f0]
    .map((c) => new THREE.Color(c));
  let yi = 0;
  // R21 solid yard: 16 rows at 0.13 pitch, aggregate blocks
  // 0.092x0.11 (R20's 0.04-deep blocks at 0.26 pitch left 0.165
  // bare gaps -- the sparse-stripe read), ~97% fill, caps on 50%.
  // Footprint unchanged (bx -0.10..0.215, bz -0.975..0.975).
  for (let row = 0; row < 16; row++) {
    for (let col = 0; col < 4; col++) {
      if (rand() < 0.01) continue;
      const bx = -0.10 + col * 0.105, bz = -0.975 + row * 0.13;
      const h = 0.026 + rand() * 0.016; // R25 yard below ship stacks
      yardInst.add(bx, QUAY_TOP + h / 2, bz, 0.098, h, 0.118, 0, tints[yi++ % tints.length]);
      let topY = QUAY_TOP + h;
      if (rand() < 0.62) {
        const hCap = 0.010 + rand() * 0.008;
        yardInst.add(bx, QUAY_TOP + h + hCap / 2, bz, 0.094, hCap, 0.112, 0,
          tints[yi++ % tints.length]);
        topY += hCap;
      }
      yardCapInst.add(bx, topY + 0.0018, bz, 0.092, 0.0036, 0.112, 0,
        capCols[yi % capCols.length]);
    }
  }
  yardInst.build(g, 'container-yard');
  yardCapInst.build(g, 'container-yard-caps');
  // Yard lane lines between container rows + truck lane along the
  // crane rails (detail LOD markings, instanced).
  const yardMarkInst = new Inst(G.box, M.markWhite);
  for (let row = 0; row < 16; row += 2) { // R23 halved: fine lines moired
    yardMarkInst.add(0.055, QUAY_TOP + 0.003, -0.975 + row * 0.13 - 0.062,
      0.42, 0.0016, 0.005);
  }
  for (let mz = -1.0; mz <= 1.0; mz += 0.125) {
    yardMarkInst.add(-0.175, QUAY_TOP + 0.003, mz, 0.007, 0.0016, 0.06);
  }
  yardMarkInst.build(detail, 'yard-lane-markings');
  // Backland warehouse sheds at both ends of the yard.
  for (const wz of [-0.98, 0.98]) {
    box(0.3, 0.026, 0.16, M.facade, 0.06, QUAY_TOP + 0.013, wz, g);
    box(0.32, 0.006, 0.18, M.roof, 0.06, QUAY_TOP + 0.029, wz, g);
  }
  // Berth bollards/fenders along the quay edge (detail).
  const bollardInst = new Inst(G.box, M.steelDark);
  for (let bz = -1.05; bz <= 1.05; bz += 0.15) {
    bollardInst.add(-0.272, QUAY_TOP - 0.012, bz, 0.008, 0.03, 0.02);
  }
  bollardInst.build(detail, 'berth-fenders');
  // R23 fender piles in the water gap + mooring lines/gangways
  // tying both berthed ships (centres z -0.40/+0.55, hull edge
  // lx -0.289) to the quay, so ship/quay/coast read as one berth.
  const pileInst = new Inst(G.cyl6, M.steelDark);
  for (let bz = -1.05; bz <= 1.05; bz += 0.21) {
    pileInst.add(-0.282, 0.025, bz, 0.006, 0.09, 0.006);
  }
  // R25 fender dolphins at each berthed ship's bow/stern quarters.
  for (const cz of [-0.40, 0.55]) {
    for (const dz of [-0.34, 0.34]) {
      pileInst.add(-0.285, 0.03, cz + dz, 0.009, 0.11, 0.009);
      pileInst.add(-0.285, 0.03, cz + dz + 0.03, 0.007, 0.11, 0.007);
    }
  }
  pileInst.build(g, 'berth-piles');
  const mooringInst = new Inst(G.cyl6, M.steelDark);
  for (const cz of [-0.40, 0.55]) {
    mooringInst.addStrut(V3(-0.27, QUAY_TOP + 0.004, cz - 0.44),
      V3(-0.292, 0.082, cz - 0.25), 0.0026);
    mooringInst.addStrut(V3(-0.27, QUAY_TOP + 0.004, cz + 0.44),
      V3(-0.292, 0.082, cz + 0.25), 0.0026);
    mooringInst.addStrut(V3(-0.27, QUAY_TOP + 0.004, cz - 0.10),
      V3(-0.292, 0.082, cz - 0.02), 0.0022);
    // R25 spring lines crossing toward midship: berthed, not floating.
    mooringInst.addStrut(V3(-0.27, QUAY_TOP + 0.004, cz - 0.18),
      V3(-0.292, 0.082, cz + 0.05), 0.0022);
    mooringInst.addStrut(V3(-0.27, QUAY_TOP + 0.004, cz + 0.18),
      V3(-0.292, 0.082, cz - 0.05), 0.0022);
    const gangway = box(0.05, 0.004, 0.028, M.craneAccent, -0.28, 0.096, cz + 0.255, g);
    gangway.rotation.z = 0.18;
  }
  mooringInst.build(g, 'mooring-lines');
  // Yard light masts (detail).
  const mastInst = new Inst(G.cyl6, M.steelDark);
  const yardLampInst = new Inst(G.sphere, M.lamp);
  for (const mz of [-0.9, -0.3, 0.3, 0.9]) {
    mastInst.add(0.22, QUAY_TOP + 0.016, mz, 0.002, 0.032, 0.002);
    yardLampInst.add(0.22, QUAY_TOP + 0.034, mz, 0.004, 0.004, 0.004);
  }
  mastInst.build(detail, 'yard-masts');
  yardLampInst.build(detail, 'yard-lamps');
  registerDetail(detail, PORT_CENTRE.x, 0.1, PORT_CENTRE.z, 1.1, 75);
  return g;
}

/** Berthed ULCS 0.62 long x 0.098 beam (R22 readability exception;
 *  true 408x62 m = 0.34x0.052, R21's 0.46x0.072 still read as a
 *  barge under the cranes), alongside the berth edge: local centre
 *  x -0.338 (east hull edge -0.289, 0.014 clear of the quay face),
 *  rotated with the port. Ships at localZ -0.40/+0.55 span
 *  -0.71..-0.09 / +0.24..+0.86, inside the 2.2 quay. Deck y 0.08 /
 *  stacks to ~0.155 / funnel to ~0.19: the ocean clamp pins local
 *  water up to ~0.059 here, so freeboard is measured from that
 *  sheet, not from y 0 (see header). Sibling of asset-port so the
 *  quay bounds stay the audit aggregate; the second ship is a
 *  separate group so asset-ship bounds stay one vessel. */
function buildShip(localZ, name) {
  const g = new THREE.Group();
  g.name = name;
  g.userData.boundsNote = 'ship 0.62 long x 0.098 beam (R22 readability exception, true ULCS 0.34x0.052); deck 0.08, rust freeboard 0.038-0.066 + sheer stripe (R25), 12 gapped bays x3 tiered rows solid caps top ~0.16, steel forecastle/window bands/bridge wings, accommodation/funnel top ~0.19';
  const lx = -0.338;
  g.position.set(
    PORT_CENTRE.x + lx * Math.cos(PORT_ROT) + localZ * Math.sin(PORT_ROT), 0,
    PORT_CENTRE.z - lx * Math.sin(PORT_ROT) + localZ * Math.cos(PORT_ROT));
  g.rotation.y = PORT_ROT;
  landmarksGroup.add(g);
  // Hull plan (length along Z, bow north): long tapered bow, square
  // stern, extruded from below water to deck y 0.08.
  const hullPts = [
    [-0.049, 0.26], [-0.049, -0.14], [-0.036, -0.25], [0, -0.31],
    [0.036, -0.25], [0.049, -0.14], [0.049, 0.26], [0.038, 0.31], [-0.038, 0.31]
  ];
  extrudeShape(hullPts, -0.02, 0.10, M.hullDark, g);           // deck y 0.08
  // Rust waterline band proud of the hull sides (visible freeboard
  // stripe above the pinned water sheet).
  extrudeShape(hullPts.map(([x, z]) => [x * 1.04, z]), 0.038, 0.028, M.hullRust, g); // R25 visible above pinned water
  // R23 pale sheer stripe around the hull top edge: separates hull
  // from deck/stacks so the vessel stops reading as a flat barge.
  extrudeShape(hullPts.map(([x, z]) => [x * 1.03, z]), 0.066, 0.009, M.hullWhite, g);
  box(0.096, 0.004, 0.54, M.steelDark, 0, 0.081, 0.005, g);   // deck plate / bulwark line
  // Tapered raised forecastle following the bow plan + windlass.
  extrudeShape([[-0.042, -0.20], [-0.036, -0.26], [0, -0.305],
    [0.036, -0.26], [0.042, -0.20]], 0.08, 0.013, M.steelDark, g); // R25 forecastle deck
  box(0.05, 0.012, 0.036, M.craneAccent, 0, 0.099, -0.255, g); // windlass
  box(0.012, 0.014, 0.012, M.craneAccent, 0, 0.1, -0.285, g); // bow gear
  // Container bays (R23): 12 bays, THREE narrower rows across the
  // beam, stepped profile (low at bow, high amidships), occasional
  // missing outer row and solid top caps -- breaks the single-slab
  // barge read and the textured-top moire. Lashing bridges remain.
  const stackInst = new Inst(G.box, M.yard);
  const stackCapInst = new Inst(G.box, M.white);
  const rand = seeded(name === 'asset-ship' ? 907 : 1207);
  const tints = [0xf2ece2, 0xe4ecee, 0xe8eee0, 0xf2e4da].map((c) => new THREE.Color(c));
  const capCols = [0x9a6a52, 0x5a7f8e, 0x71855f, 0xa88a5c, 0x7a7292]
    .map((c) => new THREE.Color(c));
  let si = 0;
  for (let bay = 0; bay < 12; bay++) {
    const bz = -0.19 + bay * 0.036; // bays -0.208..0.225, clear of forecastle/castle
    const profile = bay < 2 ? 0.036 : bay > 9 ? 0.048 : 0.058;
    for (const rowX of [-0.031, 0, 0.031]) {
      if (rowX !== 0 && rand() < 0.12) continue; // gap in outer row
      // R25 tiered cross-section: centre row tallest, outer rows
      // stepped down -- a loaded ULCS profile, not a flat slab.
      const h = profile + (rowX === 0 ? 0.008 : -0.004) + rand() * 0.010; // top <=0.161, clear of spreader 0.165
      stackInst.add(rowX, 0.083 + h / 2, bz, 0.028, h, 0.030, 0,
        tints[si++ % tints.length]);
      stackCapInst.add(rowX, 0.0848 + h, bz, 0.026, 0.0036, 0.028, 0,
        capCols[si % capCols.length]);
    }
    if (bay < 11) box(0.092, 0.026, 0.004, M.steelDark, 0, 0.096, bz + 0.018, g); // lashing bridge
  }
  stackInst.build(g, 'ship-stacks');
  stackCapInst.build(g, 'ship-stack-caps');
  // Full-beam white accommodation + bridge wings + funnel at the
  // stern, tall enough to read as the ship's castle at port view.
  box(0.082, 0.072, 0.05, M.hullWhite, 0, 0.083 + 0.036, 0.255, g);
  // R23 window bands on castle front/sides (plain white block read
  // as barge superstructure / warehouse).
  for (const wy of [0.104, 0.124]) {
    box(0.076, 0.008, 0.003, M.glass, 0, wy, 0.2285, g);
    for (const side of [-1, 1]) box(0.003, 0.008, 0.04, M.glass, side * 0.042, wy, 0.255, g);
  }
  box(0.098, 0.016, 0.052, M.glass, 0, 0.147, 0.255, g);      // bridge deck + wings
  box(0.088, 0.005, 0.054, M.steelDark, 0, 0.157, 0.255, g);
  box(0.042, 0.034, 0.03, M.craneAccent, 0, 0.172, 0.288, g); // funnel
  box(0.044, 0.007, 0.032, M.hullWhite, 0, 0.178, 0.288, g);  // funnel band
  box(0.044, 0.007, 0.032, M.steelDark, 0, 0.192, 0.288, g);
  const mast = new THREE.Mesh(G.cyl6, M.steelDark);
  mast.scale.set(0.0035, 0.05, 0.0035);
  mast.position.set(0, 0.108, -0.27);
  g.add(mast);
  for (const [mat, x, z] of [[M.navRed, -0.042, -0.18], [M.navGreen, 0.042, -0.18]]) {
    const light = new THREE.Mesh(G.sphere, mat);
    light.scale.setScalar(0.005);
    light.position.set(x, 0.088, z);
    g.add(light);
  }
  return g;
}

// ==================== AIRCRAFT (true scale) ====================
// One model, parked and flying: length 0.058, span 0.054 (footprint
// unchanged), vertical squashed x0.5 by the wrapper scale so the fin
// top is ~0.03 above ground parked (was 0.062). Forward +X, origin
// at fuselage centre. Parts merged by material.
function wingGeom(halfSpan, rootLE, rootTE, tipLE, tipTE, sign, thickness) {
  const s = new THREE.Shape();
  s.moveTo(rootLE, 0);
  s.lineTo(rootTE, 0);
  s.lineTo(tipTE, sign * halfSpan);
  s.lineTo(tipLE, sign * halfSpan);
  s.closePath();
  const geom = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false });
  geom.rotateX(-Math.PI / 2); // shape +Y (span) -> -Z, thickness -> +Y
  geom.translate(0, -thickness / 2, 0);
  return geom;
}

function makePlane(parked = false) {
  const parts = [];
  const add = (geom, mat, p, s, r) => parts.push({ geom, mat, p, s, r });
  // Fuselage: constant section + tapered nose + upswept tail cone.
  add(new THREE.CylinderGeometry(0.0048, 0.0048, 0.038, 10), M.hullWhite,
    [0, 0, 0], [1, 1, 1], [0, 0, Math.PI / 2]);
  add(new THREE.CylinderGeometry(0.0012, 0.0048, 0.010, 10), M.hullWhite,
    [0.024, -0.0005, 0], [1, 1, 1], [0, 0, -Math.PI / 2]);
  add(new THREE.CylinderGeometry(0.0016, 0.0048, 0.010, 10), M.hullWhite,
    [-0.024, 0.0015, 0], [1, 1, 1], [0, 0, Math.PI / 2 - 0.18]);
  add(G.box, M.steelDark, [0.020, 0.0032, 0], [0.010, 0.0042, 0.009], [0, 0, -0.35]); // R26 cockpit
  add(G.box, M.livery, [-0.004, -0.0042, 0], [0.034, 0.0022, 0.007]); // R26 belly stripe
  add(G.box, M.livery, [-0.021, 0.0028, 0], [0.009, 0.004, 0.006]); // R26 tail-cone livery
  for (const side of [-1, 1]) {
    add(G.box, M.livery, [0.001, 0.0006, side * 0.0047], [0.044, 0.006, 0.0016]); // R26 cheatline
    // Swept tapered wing, slight dihedral via winglet; engine + pylon.
    add(wingGeom(0.027, 0.009, -0.007, -0.009, -0.014, side, 0.0032), // R26 wing thickness
      M.steelDark, [0.001, -0.002, 0]);
    add(G.box, M.livery, [-0.0115, 0.002, side * 0.0258], [0.005, 0.0085, 0.0012],
      [side * -0.2, 0, 0]);
    add(new THREE.CylinderGeometry(0.0046, 0.0046, 0.013, 8), M.livery, // R26 engines
      [0.004, -0.0055, side * 0.011], [1, 1, 1], [0, 0, Math.PI / 2]);
    add(new THREE.CylinderGeometry(0.0036, 0.0036, 0.0016, 8), M.steelDark, // R26 intake
      [0.0092, -0.0055, side * 0.011], [1, 1, 1], [0, 0, Math.PI / 2]);
    add(G.box, M.hullWhite, [0.003, -0.0032, side * 0.011], [0.004, 0.003, 0.0016]);
    // Tailplane.
    add(wingGeom(0.0095, 0.004, -0.003, -0.004, -0.007, side, 0.001),
      M.hullWhite, [-0.024, 0.003, 0]);
  }
  // Vertical fin in livery green; top at +0.030 local (x0.5 squash).
  const finShape = new THREE.Shape();
  finShape.moveTo(0.006, 0);
  finShape.lineTo(-0.006, 0);
  finShape.lineTo(-0.009, 0.027);
  finShape.lineTo(-0.003, 0.027);
  finShape.closePath();
  const finGeom = new THREE.ExtrudeGeometry(finShape, { depth: 0.0016, bevelEnabled: false });
  finGeom.translate(0, 0, -0.0008);
  add(finGeom, M.livery, [-0.020, 0.003, 0]);
  if (parked) {
    for (const [gx, gz] of [[0.018, 0], [-0.002, 0.006], [-0.002, -0.006]]) {
      add(G.cyl6, M.steelDark, [gx, -0.016, gz], [0.0009, 0.02, 0.0009]);
      add(G.sphere, M.steelDark, [gx, -0.027, gz], [0.0022, 0.0022, 0.0022]);
    }
  }
  const g = new THREE.Group();
  mergedParts(parts, g);
  // Navigation lights: readability-minimum spheres; the visible cue at
  // distance is the constant-screen-size glow sprite (attachNavGlow).
  for (const [mat, x, y, z] of [
    [M.navRed, -0.0115, 0.001, -0.0255],
    [M.navGreen, -0.0115, 0.001, 0.0255],
    [M.navWhite, -0.0275, 0.003, 0]
  ]) {
    const light = new THREE.Mesh(G.sphere, mat);
    light.scale.setScalar(0.0016);
    light.position.set(x, y, z);
    g.add(light);
  }
  return g;
}

// ---------- Navigation-light glow sprites ----------
// Additive billboards sized per frame to a constant screen size, faded
// by camera distance so a true-scale plane does not smear the default
// view: flying 3.5/3 px visible inside ~35-70 u (airport/HK views),
// parked 2.5 px inside 15-30 u. Sprites sit on the wrapper group,
// outside the named asset group, so bounds audits measure the plane.
let _navGlowTex = null;
function navGlowTexture() {
  if (_navGlowTex) return _navGlowTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.3, 'rgba(255,255,255,0.7)');
  grad.addColorStop(0.65, 'rgba(255,255,255,0.15)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  _navGlowTex = new THREE.CanvasTexture(c);
  _navGlowTex.colorSpace = THREE.SRGBColorSpace;
  return _navGlowTex;
}
const planeGlows = [];
const NAV_GLOW_DEFS = [
  { color: 0xff2a2a, x: -0.0115, y: 0.001, z: -0.0255, key: 'wing' },
  { color: 0x2aff5a, x: -0.0115, y: 0.001, z: 0.0255, key: 'wing' },
  { color: 0xffffff, x: -0.0275, y: 0.003, z: 0, key: 'strobe' }
];
function attachNavGlow(wrapper, { wingtipPx, strobePx, fadeNear, fadeFar }) {
  const tex = navGlowTexture();
  const items = NAV_GLOW_DEFS.map((d) => {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      color: new THREE.Color(d.color).multiplyScalar(2),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      toneMapped: false,
      fog: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(d.x, d.y, d.z);
    sprite.scale.setScalar(0.001);
    sprite.renderOrder = 10;
    wrapper.add(sprite);
    return { sprite, mat, targetPx: d.key === 'strobe' ? strobePx : wingtipPx, isWhite: d.key === 'strobe' };
  });
  planeGlows.push({ group: wrapper, items, fadeNear, fadeFar });
}

// ==================== VESSELS ====================
// Ferries/workboats 0.028-0.040 long: shaped hull, cabin, mast, nav
// lights; readability from wake + movement + lights, not hull size.
function makeVessel(len, hullMat, cabinMat = M.hullWhite) {
  const wrapper = new THREE.Group();
  const g = new THREE.Group();
  wrapper.add(g);
  const beamW = len * 0.26;
  const hullPts = [
    [-len / 2, -beamW / 2], [len * 0.28, -beamW / 2], [len / 2, 0],
    [len * 0.28, beamW / 2], [-len / 2, beamW / 2]
  ];
  extrudeShape(hullPts, -0.003, 0.006, hullMat, g);
  box(len * 0.52, 0.005, beamW * 0.78, cabinMat, -len * 0.08, 0.0055, 0, g);
  box(len * 0.54, 0.002, beamW * 0.82, M.glass, -len * 0.08, 0.007, 0, g);
  box(len * 0.56, 0.0015, beamW * 0.86, M.steelDark, -len * 0.08, 0.0085, 0, g);
  const mast = new THREE.Mesh(G.cyl6, M.steelDark);
  mast.scale.set(0.0008, 0.01, 0.0008);
  mast.position.set(len * 0.12, 0.013, 0);
  g.add(mast);
  for (const [mat, x, y, z] of [
    [M.navRed, len * 0.2, 0.005, -beamW / 2],
    [M.navGreen, len * 0.2, 0.005, beamW / 2],
    [M.navWhite, len * 0.12, 0.019, 0]
  ]) {
    const light = new THREE.Mesh(G.sphere, mat);
    light.scale.setScalar(0.0016);
    light.position.set(x, y, z);
    g.add(light);
  }
  // Wake: flat fading V behind the stern (outside the named group).
  const wake = flatShape(
    [[-len / 2, 0], [-len * 2.6, -len * 0.42], [-len * 2.6, len * 0.42]],
    0.0035, M.wake, wrapper);
  wake.renderOrder = 2;
  return { wrapper, hull: g };
}

const boats = [];
let plane = null;        // wrapper (position/rotation/glows)
let planeAngle = 0;
let clock = 0;
let contrail = null;
let contrailPos = null;
let contrailTimer = 0;
const CONTRAIL_POINTS = 42;

function addBoat(len, hullMat, points, speed, phase, name = null) {
  const { wrapper, hull } = makeVessel(len, hullMat);
  if (name) { hull.name = name; hull.userData.boundsNote = 'ferry 0.034 long; wake excluded (sibling)'; }
  wrapper.position.set(points[0][0], 0, points[0][1]);
  landmarksGroup.add(wrapper);
  boats.push({ mesh: wrapper, points, seg: 0, t: phase, speed });
}

export function initLandmarks() {
  if (landmarksGroup) scene.remove(landmarksGroup);
  boats.length = 0;
  planeGlows.length = 0;
  detailLods.length = 0;
  plane = null;
  contrail = null;
  clock = 0;
  planeAngle = Math.random() * Math.PI * 2;

  landmarksGroup = new THREE.Group();
  landmarksGroup.name = 'landmarks';
  scene.add(landmarksGroup);

  buildBridge();
  const stands = buildAirport();
  buildPort();
  buildShip(-0.40, 'asset-ship');
  buildShip(0.55, 'asset-ship-2');

  // Parked aircraft at terminal/midfield stands, same true scale.
  // Wrappers live outside asset-airport (glow sprites would pollute
  // its bounds); positions computed from airport-local stand coords.
  stands.forEach(([u, v, localYaw], i) => {
    const wrapper = new THREE.Group();
    const [wx, , wz] = airportWorld(u, v, 0);
    wrapper.position.set(wx, AIRFIELD_TOP + 0.022, wz); // gear touches apron at x1.5/y0.7
    wrapper.rotation.y = RUNWAY_ANGLE + localYaw;
    // Parked footprint x1.72 documented exception (0.100 long):
    // true-scale 0.058 was an 11 px smudge at the airport view and
    // x1.5 still read small live (R20/R26). Stands pulled north so
    // tails clear the landside road; span 0.093 < 0.20 stand pitch.
    wrapper.scale.set(1.72, 0.7, 1.72);
    const model = makePlane(true);
    if (i === 0) { model.name = 'asset-parked-plane'; model.userData.boundsNote = 'parked plane 0.100 long x 0.093 span (x1.72 px-minimum exception R26); fin top ~0.045 above apron; glow excluded (wrapper)'; }
    wrapper.add(model);
    // Dark apron shadow blob: white fuselage on pale apron needs a
    // ground cue to read as a parked plane at airport distance.
    const blob = new THREE.Mesh(new THREE.CircleGeometry(0.038, 20), // R26
      new THREE.MeshBasicMaterial({ color: 0x1c201a, transparent: true, opacity: 0.52, depthWrite: false })); // R26 ground cue
    blob.rotation.x = -Math.PI / 2;
    blob.scale.set(1.55, 0.9, 1); // elongated along fuselage, not a disc
    blob.position.y = -0.027;
    blob.renderOrder = 1;
    wrapper.add(blob);
    attachNavGlow(wrapper, { wingtipPx: 3, strobePx: 3, fadeNear: 18, fadeFar: 40 });
    landmarksGroup.add(wrapper);
  });

  // Ferries across Victoria Harbour, workboats in the estuary (passing
  // under the 0.09 deck), a workboat south of Hong Kong Island.
  addBoat(0.034, M.hullWhite, [[-5, 1.2], [5, 1.2], [5, 2.2], [-5, 2.2]], 0.16, 0, 'asset-ferry');
  addBoat(0.032, M.livery, [[5, 2.2], [-5, 2.2], [-5, 1.2], [5, 1.2]], 0.15, 0.5);
  addBoat(0.040, M.hullRust, [[-15, 0], [-19, 0], [-19, 4], [-15, 4]], 0.13, 0.2);
  addBoat(0.028, M.hullDark, [[-19, 4], [-15, 4], [-15, 0], [-19, 0]], 0.14, 0.7);
  addBoat(0.028, M.hullWhite, [[2, 5.5], [6, 4.5], [6, 7], [2, 7]], 0.20, 0.1);

  // Flying airliner on an arrival/departure arc around Chek Lap Kok:
  // ellipse aligned to the runway heading, height 0.55-1.25 (low
  // enough to read in HK/airport views, clear of the rescaled hills).
  plane = new THREE.Group();
  plane.rotation.order = 'YXZ';
  plane.scale.y = 0.5; // vertical rescale, footprint untouched
  const flying = makePlane(false);
  flying.name = 'asset-flying-plane';
  flying.userData.boundsNote = 'plane 0.058 long x 0.054 span; arc h 0.55-1.25; glow/contrail excluded (wrapper/sibling)';
  plane.add(flying);
  attachNavGlow(plane, { wingtipPx: 3.5, strobePx: 3, fadeNear: 35, fadeFar: 70 });
  landmarksGroup.add(plane);

  // Contrail: preallocated line trail, shifted in update (no alloc).
  contrailPos = new Float32Array(CONTRAIL_POINTS * 3);
  const contrailGeom = new THREE.BufferGeometry();
  contrailGeom.setAttribute('position', new THREE.BufferAttribute(contrailPos, 3));
  contrail = new THREE.Line(contrailGeom, new THREE.LineBasicMaterial({
    color: 0xe8f0f2, transparent: true, opacity: 0.32, depthWrite: false
  }));
  contrail.frustumCulled = false;
  contrail.renderOrder = 3;
  landmarksGroup.add(contrail);
  updatePlane(0, true);

  landmarksGroup.traverse((c) => {
    if (c.isMesh && !c.userData.noShadow) c.castShadow = true;
  });
}

function updatePlane(dt, snap = false) {
  if (!plane) return;
  if (!snap) planeAngle += dt * 0.07;
  const a = planeAngle;
  // Ellipse in airport-local axes, centre NW of the airfield.
  const cu = -0.4, cv = -1.9, ru = 3.1, rv = 1.75;
  const u = cu + Math.cos(a) * ru;
  const v = cv + Math.sin(a) * rv;
  const h = 0.9 + Math.sin(a + 0.9) * 0.35; // 0.55 .. 1.25
  const [wx, , wz] = airportWorld(u, v, 0);
  plane.position.set(wx, h, wz);
  // Velocity in local axes -> world, for heading/pitch/bank.
  const du = -Math.sin(a) * ru, dv = Math.cos(a) * rv;
  const dh = Math.cos(a + 0.9) * 0.35;
  const ax = Math.cos(RUNWAY_ANGLE), az = -Math.sin(RUNWAY_ANGLE);
  const px = Math.sin(RUNWAY_ANGLE), pz = Math.cos(RUNWAY_ANGLE);
  const vx = du * ax + dv * px, vz = du * az + dv * pz;
  plane.rotation.y = Math.atan2(-vz, vx);
  plane.rotation.z = Math.atan2(dh, Math.hypot(du, dv)); // pitch
  plane.rotation.x = 0.32; // bank into the turn
  if (snap && contrailPos) {
    for (let i = 0; i < CONTRAIL_POINTS; i++) {
      contrailPos[i * 3] = wx;
      contrailPos[i * 3 + 1] = h;
      contrailPos[i * 3 + 2] = wz;
    }
    contrail.geometry.attributes.position.needsUpdate = true;
  }
}

export function updateLandmarks(dt) {
  if (!landmarksGroup) return;
  clock += dt;

  // Vessels follow waypoint loops; gentle bob within the reduced sea.
  for (const b of boats) {
    const pts = b.points;
    const a = pts[b.seg];
    const c = pts[(b.seg + 1) % pts.length];
    const segLen = Math.hypot(c[0] - a[0], c[1] - a[1]);
    b.t += (b.speed * dt) / segLen;
    if (b.t >= 1) {
      b.t = 0;
      b.seg = (b.seg + 1) % pts.length;
    }
    const nx = a[0] + (c[0] - a[0]) * b.t;
    const nz = a[1] + (c[1] - a[1]) * b.t;
    b.mesh.position.set(nx, 0.002 + Math.sin(clock * 1.4 + nx * 2) * 0.003, nz);
    b.mesh.rotation.y = Math.atan2(-(c[1] - a[1]), c[0] - a[0]);
    b.mesh.rotation.z = Math.sin(clock * 1.1 + nz) * 0.015;
  }

  updatePlane(dt);
  // Contrail trail: shift history every 0.18 s, head at the tail.
  if (contrail && plane) {
    contrailTimer += dt;
    if (contrailTimer > 0.18) {
      contrailTimer = 0;
      contrailPos.copyWithin(3, 0, (CONTRAIL_POINTS - 1) * 3);
      contrailPos[0] = plane.position.x;
      contrailPos[1] = plane.position.y;
      contrailPos[2] = plane.position.z;
      contrail.geometry.attributes.position.needsUpdate = true;
    }
  }

  // Nav-light glows: constant screen size, distance fade, strobe pulse.
  for (const rec of planeGlows) {
    rec.group.getWorldPosition(_glowPos);
    const d = camera.position.distanceTo(_glowPos);
    const fade = d <= rec.fadeNear ? 1 : d >= rec.fadeFar ? 0
      : 1 - (d - rec.fadeNear) / (rec.fadeFar - rec.fadeNear);
    const worldPerPx = (2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)))
      / (window.innerHeight || 959);
    for (const it of rec.items) {
      const s = Math.max(it.targetPx * worldPerPx, 0.001);
      it.sprite.scale.set(s, s * 2, 1); // wrappers squash y x0.5; keep glow round
      it.mat.opacity = fade * (it.isWhite ? 0.65 + 0.35 * Math.sin(clock * 5) : 1);
    }
  }

  // Detail LOD by camera distance (massing always visible).
  for (const lod of detailLods) {
    lod.obj.visible =
      camera.position.distanceTo(lod.centre) - lod.radius < lod.maxDist;
  }

  M.lamp.emissiveIntensity = 1.7 + Math.sin(clock * 3) * 0.35;
}
