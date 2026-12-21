import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { scene, camera, controls, applyCloseRangePixelCap, HK_PERF_MODE } from '../core/three-setup.js';
import { state } from '../core/state.js';
import { terrainHeight, WORLD_MIN_X, WORLD_MAX_X, WORLD_MIN_Z, WORLD_MAX_Z } from '../world/map.js';
import { effects } from './effects.js';
import { playBuildingDestroySound, playTreeDestroySound } from './audio.js';

// ==================== SCENERY (ROUND 16 REBUILD, ROUND 17 RESCALE) =====
// Scale contract: Hong Kong core 1.2 km/unit, whole region
//   3.7 km/unit, one x1.5 vertical exaggeration for every solid
//   asset (round 17; was x4 — ICC/IFC read as giant needles and HK
//   as pink/grey confetti live). Core vertical 1 u = 800 m,
//   regional 1 u = ~2.47 km; every height below is 0.375x its
//   round-16 value, footprints widened so height:width stays
//   plausible. Individual houses /
//   trees / ferries are sub-pixel at Default/Region, so this file
//   AGGREGATES: city blocks, village clusters, grove canopy masses and
//   subdivided field systems, each aggregate still sized plausibly for
//   what it represents. Micro-detail (roof plant, trunks, hedgerows,
//   roof caps) fades out with camera distance before it can read as
//   coloured confetti; far views read as muted urban/vegetation
//   texture plus emissive windows / city-light points at night.
//   Harbour boats are NOT duplicated here: landmarks.js owns the
//   moving harbour craft (true-scale ferries/workboats + wakes), so
//   the old 0.9-1.2 u kilometre boats in this file are deleted.
//   Every placement samples meshGroundHeight() — the height of the
//   RENDERED terrain mesh — never the analytic field alone, so
//   nothing floats or sinks on slopes. Farm/pond geometry is built
//   subdivided in world space with every vertex on that mesh.
//
// Instance dimension ranges (for the bounds audit; a whole
// InstancedMesh Box3 is the aggregate extent, not one instance):
//   HK block footprint 0.065-0.115 u, total height 0.075-0.265 u
//     (few harbour-centre towers 0.24-0.32 u); ICC 0.60 u on a
//     0.23x0.184 u rectangular shaft / 0.33 u podium, IFC 0.52 u
//     on 0.21x0.172 / 0.30 u (round 26; readability exception).
//   Regional block footprint 0.05-0.11 u, height 0.011-0.083 u.
//   Taipei 101 podium 0.06 u, shaft ~0.033 u, total 0.21 u.
//   Village cluster 0.08-0.16 u across; core height <=0.019 u,
//     regional height <=0.009 u (sub-houses are row aggregates;
//     separation at distance is roof/wall colour, not height).
//   Field system 0.13-0.31 u across, lift 0.002-0.006 u, alpha 0.66-0.80 feathered.
//   Grove core 0.10-0.24 u across / 0.015-0.034 u high; regional
//     0.08-0.20 u across / 0.006-0.015 u high (flat canopy masses).
//   District urban ground tint (round 19: faint alpha 0.20-0.30,
//     irregular, height/slope/noise-gated — satellite dominates;
//     the round-18 alpha-0.7 street-grid quilt is gone). Block
//     meshes hide beyond ~190 u where they are sub-pixel confetti.
// ROUND 20 (farm/village confetti on hills at airport/port/bridge):
//   villages/farms had NO slope gate, a high height percentile, a
//   uniform-random scatter, saturated per-parcel/per-house colours
//   and NO distance fade — bright rectangles/boxes sprinkled over
//   Lantau/NT slopes at every camera. Now: muted palettes with
//   per-system/per-cluster colour coherence, lowland + slope +
//   cluster-noise placement (settlements/fields gather in flat
//   pockets and belts, counts preserved by more attempts),
//   alpha-feathered field/pond edges so satellite shows through,
//   and distance LOD fades for houses/fields/ponds/hedges/groves.
//   IFC gets its own massing (curved taper, corner fins, band
//   rings, recessed crown + mast beacon, silvery glass); ICC is
//   byte-for-byte the round-19 tower (opts default to it).
// ROUND 21 (Jason: ?shot=hk skyline tiny boxes on a tan patch,
//   ICC a lighthouse, IFC invisible, hills smooth mounds):
//   harbour camera moved closer (camera-controls.js) AND the
//   skyline itself strengthened — harbour-zone density up, height
//   distribution centred higher (still <=0.32 u, below ICC/IFC),
//   facade glass darkened against a lighter frame, instance/roof
//   tints darkened so blocks separate from the ground by value.
//   ICC/IFC keep x1.5 heights (0.60/0.52 u); footprints stay the
//   documented readability exception (shaft 0.16/0.15 u, podium
//   ~0.28/0.26 u — true ~60 m plates would be 0.05 u needles).
//   ICC now distinct from IFC: deep teal, flat wide stepped crown,
//   no mast/fins, rotated to the West Kowloon waterfront; IFC
//   silvery, finned, mast. District tint alpha cut again in the
//   core (HK 0.30 -> 0.18, Kowloon 0.28 -> 0.17) and cooled, so
//   the satellite texture — not a tan patch — is the urban ground.
//   Hills: a slope/curvature relief drape over the HK core
//   (placeHillRelief) darkens gullies/steep faces and pales
//   ridges at alpha <=0.26 with noise breakup (no quilt, no
//   stripes, alpha 0 on water/flat urban), fading out by 150 u
//   so Default/Region are essentially unchanged; core groves
//   denser/taller with stronger canopy speckle.
// ROUND 22 (Jason: HK shot still too far; ICC black lighthouse,
//   IFC grey lighthouse, sparse village boxes on a tan patch,
//   smooth mound hills): harbour camera much closer and diagonal
//   (camera-controls.js, dist 10.3 -> 5.7) so both shores face the
//   lens; explicit near-continuous waterfront tower rows scanned
//   off the rendered shoreline on BOTH shores (HK north shore,
//   Kowloon south + west shores) over a dark paved promenade
//   apron, harbour grid tightened (step 0.105 -> 0.088, wider
//   aggregate footprints, taller centre distribution, cap 0.34 u
//   = 272 m, still below IFC/ICC). Three facade families (blue
//   glass grid / warm residential balconies / dark curtain strips)
//   selected per instance in the facade shader. ICC/IFC get
//   dedicated glass textures (saturated teal vs silvery) at low
//   metalness — metalness 0.38-0.5 with no env map was rendering
//   them black/grey — glass crowns instead of pale lighthouse
//   caps, tiny beacons. District tint alpha cut again and cooled
//   (satellite-led ground, no tan patch); hill relief finer
//   (step 0.16), stronger (alpha <= 0.38), rock/gully/ridge tones
//   with a fine noise octave; core groves denser. Heights stay
//   x1.5 (ICC 0.60 / IFC 0.52 u); footprints remain the
//   documented px-minimum readability exception.
// ROUND 23 (live ?shot=hk hung unresponsive twice; other shots
//   loaded): the close grazing harbour camera is FILL-bound, not
//   draw-call-bound. Both shores stack many tower layers over most
//   of the frame at pixelRatio up to 2, and every facade fragment
//   sampled 3 diffuse families + emissive, while roofs / houses /
//   groves / trunks sat in the transparent pass at opacity 1 and
//   the transparent hill/district/farm drapes sampled the shadow
//   map. Core groves were ~400 tris/instance and cast shadows.
//   Fixes below, skyline counts/heights unchanged: one-sample
//   facade atlas, fade-only materials opaque until actually
//   fading, no shadow sampling on faint drapes, detail-0 groves
//   with no shadow casting, real bounding spheres so off-screen
//   instanced cities cull, close-range pixel-ratio cap
//   (three-setup.js), harbour camera a little farther back
//   (camera-controls.js). Also: LOD now re-runs when camera
//   distance changes, not only on dt — frozen ?shot= mode has
//   dt 0, so the hk shot previously kept Default-distance fades
//   (semi-transparent roofs/houses/hills = extra overdraw).

// ROUND 24 EMERGENCY (live ?shot=hk STILL hung after round 23):
// simulation shows towers cover only ~0.9 screen layers; the
// real load is ~730k scenery tris/frame, over half off-screen
// geometry never frustum-culled (regional groves ~215k, farms
// ~140k, trunks ~97k, houses ~58k) plus transparent drapes.
// Close safe mode (dist < 12, ?hkperf=full default) hides those
// systems and the district drape, keeps every HK tower/podium/
// roof, waterfront row, ICC/IFC, apron, core groves and hill
// drape, and three-setup.js caps pixelRatio at 1.0 with shadows
// off. Scenery falls to ~220k tris/frame, skyline unchanged.
// ROUND 25 (ICC/IFC still cone/lighthouse, tan shoreline strip,
// flat shadows-off close view, smooth hills): the landmark
// shafts were 4-sided cylinders — smooth radial normals shade a
// square plan like a cone, and every one of 10 stacked segments
// repeated the full floor-count texture (1600 floors of stripe
// moire). Shafts are now ONE flat-faced rectangular frustum mesh
// each (wider than deep, gentler taper, continuous UVs, baked
// per-face value + base AO in vertex colours), ICC with wide
// stepped flat glass crown, IFC finned with mast. Fake contact
// shadows (one instanced soft-quad mesh) + facade base-AO /
// contrast in the instanced shader replace the missing close
// shadows. The promenade apron extends seaward over the tan
// waterline and inland under waterfront rows 1-2 with an
// irregular cool-pavement edge. Hills gain baked NW hillshade
// + a cheap speckle map on the existing drape. Safe mode and
// budgets untouched; landmark draw calls drop (10 segs -> 1).
// ROUND 26 (live HK: ICC silver tapered lighthouse, IFC small
// lattice tower, tan shoreline strip, smooth hills): at HK range
// the landmarks are ~25 px wide, so 16 pale-mullioned bays x 139
// floor bands mip-averaged to silver/lattice whatever the pane
// colour. Glass is now BOLD: 6 bays x ~30 bands, dark mullions
// on ICC, no white highlight strip, low specular wash; shafts
// wider and far less tapered (ICC 0.23 u -> 0.78, IFC 0.21 ->
// 0.72) with taller/wider stepped crowns, thicker IFC fins/bands/
// mast, stronger baked face-value steps. Apron reaches 0.16 u
// seaward (over the tan waterline, above the water sheet) and
// 0.60 u inland, denser + higher lift so terrain cannot poke
// through, cooler/darker throughout. Hill drape alpha/hillshade/
// speckle contrast up on the SAME geometry. Safe mode, counts
// and draw calls unchanged.
export const sceneryGroup = new THREE.Group();
sceneryGroup.name = 'asset-scenery';
scene.add(sceneryGroup);
export const scenery = []; // { type, worldX, worldZ, alive, ... } — mirrors 2.5D API
export const destroyedSpots = [];
export const growingTrees = [];
const REGROW_COOLDOWN = 5;
const REGROW_CHANCE_PER_SEC = 0.15;

export const sceneryCounts = {
  trees: { broadleaf: 0, conifer: 0, palm: 0, willow: 0, umbrella: 0, bamboo: 0, total: 0 },
  treesByRegion: {},
  groves: { core: 0, regional: 0 },
  houses: 0,
  housesByCluster: {},
  houseForms: {},
  roofs: {},
  clutter: 0,
  villages: 0,
  farms: 0,
  farmsByType: {},
  cities: {},
  hkSkyline: 0,
  instances: 0,
  drawCallsApprox: 0
};

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// Deterministic value noise for urban clustering / district breakup
// (round 19): cities must gather in irregular patches along the
// harbour and in valley floors, not sprinkle uniformly over an
// ellipse — uniform random placement over a tinted ellipse was the
// "grey boxes scattered on a quilt" read. Rotated sample coords so
// the noise lattice never aligns with streets or the terrain grid.
function hash2d(ix, iz) {
  let n = (ix * 374761393 + iz * 668265263) | 0;
  n = (n ^ (n >> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >> 16)) >>> 0) / 4294967296;
}
function clusterNoise(x, z, cell) {
  const u = (x * 0.83 + z * 0.55) / cell, v = (-x * 0.55 + z * 0.83) / cell;
  const ix = Math.floor(u), iz = Math.floor(v), fx = u - ix, fz = v - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2d(ix, iz), b = hash2d(ix + 1, iz);
  const c = hash2d(ix, iz + 1), d = hash2d(ix + 1, iz + 1);
  return (a * (1 - sx) + b * sx) * (1 - sz) + (c * (1 - sx) + d * sx) * sz;
}
// Local terrain slope (rise/run) on the rendered mesh; buildings and
// district tint are gated on it so neither climbs the hills.
function groundSlope(x, z, d = 0.12) {
  const gx = (groundY(x + d, z) - groundY(x - d, z)) / (2 * d);
  const gz = (groundY(x, z + d) - groundY(x, z - d)) / (2 * d);
  return Math.hypot(gx, gz);
}

// ---------- rendered-mesh height (round 14, kept + corner cache) ----------
// meshGroundHeight replicates buildGridGeometry (map.js): same vertex
// axes (local 0.4 steps inside +-20, regional 1.5 steps outside, shared
// edges), same max(h, -0.6) vertex clamp, same per-quad diagonal
// (a,c,b) / (b,c,d). If map.js changes its grid steps this must change
// with it. Corner heights are cached (exact same values) because
// Round 16 samples tens of thousands of placements / farm vertices.
const MESH_LOCAL_HALF = 20;
function meshAxisCoords(min, max, step) {
  const n = Math.round((max - min) / step);
  const pts = [];
  for (let i = 0; i < n; i++) pts.push(min + (i * (max - min)) / n);
  pts.push(max);
  return pts;
}
const _meshLocalX = meshAxisCoords(-MESH_LOCAL_HALF, MESH_LOCAL_HALF, 0.4);
const _meshLocalZ = meshAxisCoords(-MESH_LOCAL_HALF, MESH_LOCAL_HALF, 0.4);
const _meshWestX = meshAxisCoords(WORLD_MIN_X, -MESH_LOCAL_HALF, 1.5);
const _meshEastX = meshAxisCoords(MESH_LOCAL_HALF, WORLD_MAX_X, 1.5);
const _meshAllX = [..._meshWestX.slice(0, -1), ..._meshLocalX, ..._meshEastX.slice(1)];
const _meshWestZ = meshAxisCoords(WORLD_MIN_Z, -MESH_LOCAL_HALF, 1.5);
const _meshEastZ = meshAxisCoords(MESH_LOCAL_HALF, WORLD_MAX_Z, 1.5);
const _meshAllZ = [..._meshWestZ.slice(0, -1), ..._meshLocalZ, ..._meshEastZ.slice(1)];

function _meshBracket(axis, v) {
  if (v <= axis[0]) return 0;
  if (v >= axis[axis.length - 1]) return axis.length - 2;
  let lo = 0;
  let hi = axis.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (axis[m] <= v) lo = m; else hi = m;
  }
  return lo;
}

const _cornerCache = new Map();
function _cornerHeight(x, z) {
  const key = `${x.toFixed(4)},${z.toFixed(4)}`;
  let h = _cornerCache.get(key);
  if (h === undefined) {
    if (_cornerCache.size > 80000) _cornerCache.clear();
    h = Math.max(terrainHeight(x, z), -0.6);
    _cornerCache.set(key, h);
  }
  return h;
}

/** Height of the RENDERED terrain mesh at (x, z). See note above. */
export function meshGroundHeight(x, z) {
  let X, Z;
  if (Math.abs(x) <= MESH_LOCAL_HALF && Math.abs(z) <= MESH_LOCAL_HALF) {
    X = _meshLocalX; Z = _meshLocalZ;
  } else if (Math.abs(z) <= MESH_LOCAL_HALF) {
    X = x < 0 ? _meshWestX : _meshEastX; Z = _meshLocalZ;
  } else {
    X = _meshAllX; Z = _meshAllZ;
  }
  const i = _meshBracket(X, x);
  const j = _meshBracket(Z, z);
  const x0 = X[i], x1 = X[i + 1], z0 = Z[j], z1 = Z[j + 1];
  const u = (x - x0) / (x1 - x0);
  const v = (z - z0) / (z1 - z0);
  const ha = _cornerHeight(x0, z0);
  const hb = _cornerHeight(x1, z0);
  const hc = _cornerHeight(x0, z1);
  const hd = _cornerHeight(x1, z1);
  if (u + v <= 1) return ha + u * (hb - ha) + v * (hc - ha);
  return hb + (u + v - 1) * (hd - hb) + (1 - u) * (hc - hb);
}

// Land test on the visible mesh (LAND_EPS in map.js is 0.06 on the
// analytic field; the mesh value is what the player sees).
const LAND_Y = 0.06;
function groundY(x, z) { return meshGroundHeight(x, z); }

function sampleLandHeights(cx, cz, rx, rz, n = 240) {
  const hs = [];
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const rr = Math.sqrt(Math.random());
    const x = cx + Math.cos(a) * rr * rx;
    const z = cz + Math.sin(a) * rr * rz;
    const h = groundY(x, z);
    if (h > LAND_Y) hs.push(h);
  }
  hs.sort((p, q) => p - q);
  return hs;
}

function percentile(sorted, f) {
  if (!sorted.length) return 0.45;
  return sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];
}

// ---------- canvas textures ----------
function canvasTex(w, h, draw) {
  const cvs = document.createElement('canvas');
  cvs.width = w; cvs.height = h;
  draw(cvs.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(cvs);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

// Facade tile = 8 window bays x 8 floors. Diffuse + emissive canvases
// are drawn in the same pass so lit windows line up; the emissive map
// is black except lit windows, so night glow is windows only, never a
// glowing solid box. Per-instance repeat (aFacade attribute) scales
// the tile by the block's real bay/floor count.
// Round 22: three facade families sharing one lit-window pattern
// (so the single emissive map aligns with every variant):
//   0 blue-grey glass grid (round 21), 1 warm residential with
//   balcony slabs, 2 dark curtain-wall vertical strips. The
//   instanced shader picks a family per block from the aFacade
//   seed — one draw call, no more one-texture village boxes.
const FACADE_LIT = [];
for (let i = 0; i < 64; i++) FACADE_LIT.push(Math.random());
function makeFacadeTextures(variant = 0) {
  const lit = FACADE_LIT;
  // Round 18 facade contrast: frame lightened (#9aa0a4 -> #c9ced2),
  // glazing darkened to blue-grey glass (#2f3d49 family), slab lines
  // stronger. Round 17 buildings did not read at Default/HK because
  // pale tint x mid-grey facade sat at the same value as the pale
  // district tint under them; the value separation now comes from
  // dark glass + light frame + darker instance tints (URBAN_TINTS).
  const diffuse = canvasTex(256, 256, (ctx) => {
    if (variant === 1) {
      // Warm residential: cream/ochre frame, smaller teal-brown
      // windows, balcony slab + rail under every bay.
      ctx.fillStyle = '#c9bda6'; ctx.fillRect(0, 0, 256, 256);
      const glass = ['#33454c', '#40555a', '#2c3e46', '#54655e', '#3d4a42'];
      for (let fy = 0; fy < 8; fy++) {
        ctx.fillStyle = fy % 2 ? 'rgba(120,96,64,0.14)' : 'rgba(255,248,232,0.13)';
        ctx.fillRect(0, fy * 32, 256, 32);
        for (let bx = 0; bx < 8; bx++) {
          const x = bx * 32, y = fy * 32, r = lit[fy * 8 + bx];
          ctx.fillStyle = glass[Math.floor(r * 41) % glass.length];
          ctx.fillRect(x + 7, y + 4, 18, 17);
          ctx.fillStyle = 'rgba(255,255,255,0.20)';
          ctx.fillRect(x + 7, y + 4, 18, 3);
          ctx.fillStyle = '#8d7c62'; // balcony slab
          ctx.fillRect(x + 3, y + 23, 26, 4);
          ctx.fillStyle = 'rgba(60,52,40,0.55)'; // rail shadow
          ctx.fillRect(x + 3, y + 21, 26, 2);
          if (r > 0.72) { ctx.fillStyle = '#a89a82'; ctx.fillRect(x + 22, y + 13, 7, 8); } // AC unit
        }
        ctx.fillStyle = 'rgba(74,60,42,0.5)';
        ctx.fillRect(0, fy * 32 + 30, 256, 2);
      }
      return;
    }
    if (variant === 2) {
      // Dark curtain wall: near-continuous teal/blue glass strips,
      // pale vertical mullions, faint floor lines only.
      ctx.fillStyle = '#1d2c36'; ctx.fillRect(0, 0, 256, 256);
      const glass = ['#274b5c', '#1f3d4e', '#326075', '#24424f', '#3a6a7d', '#1c3442'];
      for (let bx = 0; bx < 8; bx++) {
        for (let fy = 0; fy < 8; fy++) {
          const r = lit[fy * 8 + bx];
          ctx.fillStyle = r > 0.88 ? '#7d9aa6' : glass[Math.floor(r * 53) % glass.length];
          ctx.fillRect(bx * 32 + 2, fy * 32 + 1, 28, 30);
          ctx.fillStyle = 'rgba(190,220,235,0.16)';
          ctx.fillRect(bx * 32 + 2, fy * 32 + 1, 9, 30); // sheen edge
        }
        ctx.fillStyle = '#b9c6ca';
        ctx.fillRect(bx * 32, 0, 2, 256); // mullion
      }
      ctx.fillStyle = 'rgba(160,180,190,0.28)';
      for (let fy = 0; fy < 8; fy++) ctx.fillRect(0, fy * 32, 256, 1);
      return;
    }
    // Round 19: per-bay glass hue/value variation (blue-grey, teal,
    // warm bronze-grey, occasional pale reflective or solid panel
    // bay) and per-floor frame tone, so a wall of blocks is not one
    // uniform dark-grey grid. Instance tints multiply this further.
    ctx.fillStyle = '#d2d7d9'; ctx.fillRect(0, 0, 256, 256); // round 21: lighter frame
    const glass = ['#22313e', '#2e4356', '#1f3038', '#3a4f5e', '#2a444e', '#47443a']; // round 21: darker glass
    for (let fy = 0; fy < 8; fy++) {
      ctx.fillStyle = fy % 3 === 0 ? 'rgba(255,252,244,0.16)' : 'rgba(70,80,88,0.13)';
      ctx.fillRect(0, fy * 32, 256, 32); // floor band tone
      for (let bx = 0; bx < 8; bx++) {
        const x = bx * 32, y = fy * 32, r = lit[fy * 8 + bx];
        ctx.fillStyle = r > 0.93 ? '#aeb8ba' // solid panel bay
          : r > 0.84 ? '#6d8894' // pale reflective glass
            : glass[Math.floor(r * 37) % glass.length];
        ctx.fillRect(x + 4, y + 5, 24, 21);
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(x + 4, y + 5, 24, 4);
        if (r < 0.3) { // mullion split on some bays
          ctx.fillStyle = 'rgba(210,216,218,0.5)';
          ctx.fillRect(x + 15, y + 5, 2, 21);
        }
      }
      ctx.fillStyle = 'rgba(18,26,34,0.72)'; // round 21: stronger slab line
      ctx.fillRect(0, fy * 32 + 29, 256, 3); // floor slab line
    }
  });
  const emissive = canvasTex(256, 256, (ctx) => {
    ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 256, 256);
    for (let fy = 0; fy < 8; fy++) {
      for (let bx = 0; bx < 8; bx++) {
        const r = lit[fy * 8 + bx];
        if (r >= 0.38) continue;
        ctx.fillStyle = r < 0.27 ? '#ffd98a' : '#bfe0f2';
        ctx.fillRect(bx * 32 + 5, fy * 32 + 6, 22, 20);
      }
    }
  });
  return { diffuse, emissive };
}
const facadeTex = makeFacadeTextures(0);
const facadeTexB = makeFacadeTextures(1);
const facadeTexC = makeFacadeTextures(2);
// Round 23: the three families packed side by side into one atlas
// so the instanced shader takes ONE diffuse sample (was 3 diffuse
// + emissive per fragment — the close HK shot is fill-bound).
// Individual textures stay for the non-instanced landmark path.
const facadeAtlas = canvasTex(768, 256, (ctx) => {
  ctx.drawImage(facadeTex.diffuse.image, 0, 0);
  ctx.drawImage(facadeTexB.diffuse.image, 256, 0);
  ctx.drawImage(facadeTexC.diffuse.image, 512, 0);
});
facadeAtlas.wrapS = facadeAtlas.wrapT = THREE.ClampToEdgeWrapping;

// Round 22 dedicated landmark glass, round 26 BOLD tile: 6 bays
// x 8 floors of large panes. The round-25 12x12 tile repeated
// 1.3 x ~11.5 put ~16 pale mullions and 139 floor lines across a
// ~25 px shaft — mip averaging turned ICC silver and IFC into a
// lattice regardless of pane colour. Now ~6 bays x ~30 bands at
// HK range, mullions dark on ICC (pale only on IFC, its silver
// fin identity), no white highlight strip. ICC = deep teal,
// IFC = silvery blue-grey; low metalness/roughness wash.
function makeTowerGlass(glass, mullion, sheen) {
  const lit = [];
  for (let i = 0; i < 48; i++) lit.push(Math.random());
  const diffuse = canvasTex(256, 256, (ctx) => {
    ctx.fillStyle = glass[0]; ctx.fillRect(0, 0, 256, 256);
    const cw = 256 / 6, ch = 256 / 8;
    for (let fy = 0; fy < 8; fy++) {
      for (let bx = 0; bx < 6; bx++) {
        const r = lit[fy * 6 + bx];
        ctx.fillStyle = r > 0.92 ? sheen : glass[Math.floor(r * 61) % glass.length];
        ctx.fillRect(bx * cw + 2, fy * ch + 2, cw - 4, ch - 4);
      }
    }
    ctx.fillStyle = mullion;
    for (let bx = 0; bx <= 6; bx++) ctx.fillRect(bx * cw - 2, 0, 4, 256);
    ctx.save(); ctx.globalAlpha = 0.55;
    for (let fy = 0; fy <= 8; fy++) ctx.fillRect(0, fy * ch - 1, 256, 3);
    ctx.restore();
    // Diagonal sheen bands, drawn wrapped so the tile seams hide.
    ctx.save();
    ctx.globalAlpha = 0.05;
    ctx.fillStyle = '#ffffff';
    for (const ox of [-256, 0, 256]) {
      ctx.beginPath();
      ctx.moveTo(ox + 30, 256); ctx.lineTo(ox + 120, 0);
      ctx.lineTo(ox + 168, 0); ctx.lineTo(ox + 78, 256);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  });
  const emissive = canvasTex(256, 256, (ctx) => {
    ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 256, 256);
    const cw = 256 / 6, ch = 256 / 8;
    for (let fy = 0; fy < 8; fy++) {
      for (let bx = 0; bx < 6; bx++) {
        const r = lit[fy * 6 + bx];
        if (r >= 0.4) continue;
        ctx.fillStyle = r < 0.28 ? '#ffd98a' : '#cfe8f4';
        ctx.fillRect(bx * cw + 4, fy * ch + 4, cw - 8, ch - 8);
      }
    }
  });
  return { diffuse, emissive };
}
// Round 26: ICC deep saturated teal with DARK teal mullions (the
// pale mullions were the silver read); IFC silvery blue-grey
// panes with pale silver mullions/fins — the two identities are
// now opposite in both pane value and frame value.
const iccGlass = makeTowerGlass(
  ['#0f4d66', '#14607c', '#0b4258', '#1a6d89', '#12566f', '#08384e'], '#0a3040', '#2a7d9c');
const ifcGlass = makeTowerGlass(
  ['#6f93a6', '#87a9ba', '#5d8196', '#9db8c6', '#779cae', '#4f7288'], '#e9f1f4', '#c3d9e4');
const podiumTex = canvasTex(256, 64, (ctx) => {
  ctx.fillStyle = '#7c838a'; ctx.fillRect(0, 0, 256, 64); // round 22: cool concrete, not tan
  for (let bx = 0; bx < 8; bx++) {
    ctx.fillStyle = bx % 3 === 0 ? '#5f6a72' : '#33424e';
    ctx.fillRect(bx * 32 + 4, 18, 24, 40); // storefront glazing
  }
  ctx.fillStyle = '#4c565e'; ctx.fillRect(0, 0, 256, 12); // signage band
});
const wallTex = canvasTex(128, 128, (ctx) => {
  ctx.fillStyle = '#c6bda6'; ctx.fillRect(0, 0, 128, 128); // round 20: muted (was #d6cfbe, glowed on hills)
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = Math.random() < 0.5 ? 'rgba(120,110,92,0.18)' : 'rgba(255,252,240,0.16)';
    ctx.fillRect(Math.random() * 128, Math.random() * 128, 3, 3);
  }
  ctx.fillStyle = '#4a4f52';
  ctx.fillRect(18, 34, 22, 28); ctx.fillRect(84, 34, 22, 28); // windows
  ctx.fillStyle = '#5d5044'; ctx.fillRect(54, 72, 20, 56); // door
  ctx.fillStyle = 'rgba(90,82,68,0.5)'; ctx.fillRect(0, 64, 128, 3);
});
const roofTex = canvasTex(128, 128, (ctx) => {
  ctx.fillStyle = '#7e7062'; ctx.fillRect(0, 0, 128, 128); // round 20: muted
  for (let y = 0; y < 128; y += 10) {
    ctx.fillStyle = 'rgba(52,42,34,0.34)'; ctx.fillRect(0, y, 128, 2); // round 20: softer tile lines
    for (let x = (y % 20 === 0 ? 0 : 8); x < 128; x += 16) {
      ctx.fillStyle = 'rgba(52,42,34,0.22)'; ctx.fillRect(x, y, 2, 10);
    }
  }
});
const canopyTex = canvasTex(128, 128, (ctx) => {
  // Round 18: brighter base + stronger speckle contrast so grove
  // masses read as textured canopy, not dark blobs, at Default.
  ctx.fillStyle = '#7f9070'; ctx.fillRect(0, 0, 128, 128); // round 20: muted canopy base (groves blend into hills)
  for (let i = 0; i < 4600; i++) { // round 22: finer, denser speckle
    const r = Math.random();
    ctx.fillStyle = r < 0.42 ? 'rgba(30,50,24,0.60)' : r < 0.78 ? 'rgba(84,116,58,0.46)' : 'rgba(166,182,120,0.40)';
    ctx.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
  }
});

// Round 25 hill speckle: greyscale canopy-clump value noise
// multiplied into the hill-relief drape (rotated world UVs, tile
// ~0.55 u) so slopes have texture at HK range instead of smooth
// mound shading. One extra sample on an existing drape only.
const hillTex = canvasTex(128, 128, (ctx) => {
  ctx.fillStyle = '#d8d8d8'; ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 3400; i++) { // round 26: stronger clump contrast
    const r = Math.random();
    ctx.fillStyle = r < 0.45 ? 'rgba(28,28,28,0.55)'
      : r < 0.8 ? 'rgba(105,105,105,0.42)' : 'rgba(255,255,255,0.45)';
    const s = 2 + Math.random() * 6;
    ctx.fillRect(Math.random() * 128, Math.random() * 128, s, s * 0.8);
  }
});
hillTex.anisotropy = 2;

// Round 25 fake contact shadow: one soft dark quad under each HK
// block / landmark, replacing the grounding the disabled close
// shadow map used to give. Alpha is baked into the texture
// (max ~0.5) so material opacity stays free for the distance
// LOD fade. One instanced draw, 2 tris per block.
const contactTex = canvasTex(128, 128, (ctx) => {
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 63);
  grad.addColorStop(0, 'rgba(8,14,18,0.52)');
  grad.addColorStop(0.55, 'rgba(8,14,18,0.34)');
  grad.addColorStop(1, 'rgba(8,14,18,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
});
contactTex.wrapS = contactTex.wrapT = THREE.ClampToEdgeWrapping;
function makeContactMaterial() {
  return new THREE.MeshBasicMaterial({
    map: contactTex, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
  });
}

// Baked base AO for unit-box materials (podiums): darken the
// bottom of the local box so it sits on the ground when the
// close shadow map is off. No extra samples or draw calls.
function addBaseAO(mat, floor = 0.58) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying float vAoY;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n vAoY = position.y;');
    shader.fragmentShader = 'varying float vAoY;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>\n diffuseColor.rgb *= mix(${floor.toFixed(2)}, 1.0, smoothstep(-0.5, -0.05, vAoY));`);
  };
  mat.customProgramCacheKey = () => 'scenery-base-ao';
  return mat;
}

// Lit facade material. Instanced variant reads aFacade = (repeatX,
// repeatY, seedOffset) so window size follows floors/bays per block.
const glowMats = [];
function makeFacadeMaterial({ instanced = false, tint = 0xffffff, roughness = 0.55, metalness = 0.08 } = {}) { // round 22: low metalness (no env map -> metal renders black)
  const mat = new THREE.MeshStandardMaterial({
    color: tint, roughness, metalness,
    map: facadeTex.diffuse,
    emissive: 0xffffff, emissiveMap: facadeTex.emissive, emissiveIntensity: 0.05
  });
  if (instanced) {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.mapAtlas = { value: facadeAtlas };
      shader.vertexShader = 'attribute vec3 aFacade;\nvarying vec3 vFacade;\nvarying float vLocalY;\n' +
        shader.vertexShader.replace('#include <uv_vertex>',
          '#include <uv_vertex>\n vFacade = aFacade;\n vLocalY = position.y;');
      // Round 22: aFacade.z seed encodes family (floor(z*3)) +
      // uv offset (fract(z*3)). Round 23: ONE atlas sample —
      // fract() wraps the tile inside its atlas cell (2% inset
      // guards mip bleed into the neighbouring family); the
      // emissive map keeps the un-inset uv so lit windows align.
      shader.fragmentShader = 'uniform sampler2D mapAtlas;\nvarying vec3 vFacade;\nvarying float vLocalY;\n' + shader.fragmentShader
        .replace('#include <map_fragment>',
          'float facadeSeed = vFacade.z * 2.999;\n' +
          'float facadeFam = floor(facadeSeed);\n' +
          'vec2 facadeUv = vMapUv * vFacade.xy + vec2(fract(facadeSeed), 0.0);\n' +
          'vec2 atlasUv = vec2((fract(facadeUv.x) * 0.96 + 0.02 + facadeFam) / 3.0,\n' +
          '  fract(facadeUv.y) * 0.96 + 0.02);\n' +
          'vec4 facadeTexel = texture2D( mapAtlas, atlasUv );\n' +
          // Round 25 shadows-off compensation, no extra samples:
          // contrast curve so glass/frame separate, plus baked
          // base AO (unit box local y -0.5..0.5; roof face at
          // +0.5 is unaffected) grounding every tower.
          'facadeTexel.rgb = clamp((facadeTexel.rgb - 0.5) * 1.16 + 0.5, 0.0, 1.0);\n' +
          'facadeTexel.rgb *= mix(0.55, 1.0, smoothstep(-0.5, -0.26, vLocalY));\n' +
          'diffuseColor *= facadeTexel;')
        .replace('#include <emissivemap_fragment>',
          'totalEmissiveRadiance *= texture2D( emissiveMap, facadeUv ).rgb;');
    };
    mat.customProgramCacheKey = () => 'scenery-facade-instanced-v4-ao';
  }
  glowMats.push(mat);
  return mat;
}

const boxGeom = new THREE.BoxGeometry(1, 1, 1);

function hideInstances(mesh, count) {
  _q.identity(); _s.setScalar(0); _v.set(0, -10, 0);
  _m.compose(_v, _q, _s);
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, _m);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false; // instances span the region; bounds would cull wrongly
}

// Round 23: give an instanced mesh a REAL bounding sphere (the
// aggregate extent of its instances) and re-enable frustum
// culling. hideInstances disables culling because the unit-box
// geometry bounds would cull wrongly; with correct aggregate
// bounds, off-screen cities (Guangzhou/Taipei from the HK shot)
// skip vertex processing in both the main and shadow passes.
function setInstancedBounds(mesh, cx, cy, cz, r) {
  mesh.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), r);
  mesh.frustumCulled = true;
}

// Instanced box mesh with per-instance facade repeat attribute.
function makeBlockMesh(cap, name, tint) {
  const geom = boxGeom.clone();
  const facade = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
  facade.setUsage(THREE.StaticDrawUsage);
  geom.setAttribute('aFacade', facade);
  const mesh = new THREE.InstancedMesh(geom, makeFacadeMaterial({ instanced: true, tint }), cap);
  mesh.name = name;
  hideInstances(mesh, cap);
  return mesh;
}

function setBlock(mesh, i, x, yBase, z, w, h, d, rot, floors, tintHex) {
  _q.setFromAxisAngle(_up, rot);
  _s.set(w, h, d);
  _v.set(x, yBase + h / 2, z);
  _m.compose(_v, _q, _s);
  mesh.setMatrixAt(i, _m);
  const attr = mesh.geometry.getAttribute('aFacade');
  // Tile = 8 bays x 8 floors; bay ~0.011 u of footprint, floor from
  // the caller (real floor count at the local scale).
  attr.setXYZ(i, clamp(w / 0.088, 0.5, 1.6), clamp(floors / 8, 0.6, 9), Math.random());
  _c.setHex(tintHex);
  mesh.setColorAt(i, _c);
}

function finishInstanced(mesh, count) {
  mesh.count = count;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  const attr = mesh.geometry.getAttribute('aFacade');
  if (attr) attr.needsUpdate = true;
  sceneryCounts.instances += count;
  sceneryCounts.drawCallsApprox += 1;
}

// Muted urban palette — glass/concrete, no saturated confetti.
// Round 18: widened and darkened (was all 0x97-0xba pale) so blocks
// separate from the pale district ground by value and hue
// (blue-grey glass vs warm concrete) at Default/HK.
// Round 21: darkened ~15% and cooled — pale tints x mid facade
// washed out against the pale/tan ground at the HK camera.
const URBAN_TINTS = [0xb9c8d2, 0x93aebc, 0xd8cbb2, 0xa9bcae, 0xcabfa8, 0x87a2b4,
  0xbfae96, 0xa4bcb2, 0xd2ccc0, 0x9db0bc, 0xb8ab98, 0xa8c0b2]; // round 22: paler/neutral, texture family carries hue
// Round 19 rooftop palette (per-instance colour on the roof meshes):
// from above a city is mostly roofs, and one flat 0x565e66 for every
// block was the "grey boxes" read. Muted concrete / warm / teal /
// brown-grey variation, still no saturated confetti.
const ROOF_TINTS_URBAN = [0x596066, 0x686e6a, 0x776c5e, 0x4f5c62, 0x877f74,
  0x63564c, 0x546862, 0x726556, 0x5e6872, 0x7f7466]; // round 21: darker roofs
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// ---------- Hong Kong skyline (dense instanced blocks, destructible) ----------
const HK_MAX = 4800; // round 22: tighter harbour grid + waterfront rows, NT zones not starved
const hkGroup = new THREE.Group();
hkGroup.name = 'asset-hk-skyline';
sceneryGroup.add(hkGroup);
let hkTowerMesh = null, hkPodiumMesh = null, hkRoofMesh = null, hkContactMesh = null;
const _qFlat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const _qYaw = new THREE.Quaternion();
const hkData = []; // {x,z,y,w,d,h,podiumH,rot,alive}
const landmarkGroups = []; // ICC / IFC groups (toggle visible on destroy/reset)
const beaconPositions = []; // tall-tower roof points (night cue)
const cityLightPositions = []; // subset of block tops (far night texture)

function makeRoofDetailGeometry() {
  // Unit roof: slab + offset plant box + small tank. Instance scale
  // (towerW, roofH, towerD); fades out beyond ~90 u camera distance.
  const slab = new THREE.BoxGeometry(1.02, 0.22, 1.02); slab.translate(0, 0.11, 0);
  const plant = new THREE.BoxGeometry(0.42, 0.78, 0.36); plant.translate(-0.16, 0.61, 0.1);
  const tank = new THREE.CylinderGeometry(0.13, 0.13, 0.6, 7); tank.translate(0.28, 0.52, -0.22);
  return mergeGeometries([slab, plant, tank]);
}
// Round 19: white base x per-instance ROOF_TINTS_URBAN (see above);
// LOD extended below.
// Round 23: transparent only while the distance LOD is actually
// fading (updateScenery flips it); at opacity 1 these belong in
// the opaque pass with early-z, not the transparent pass.
const roofDetailMat = new THREE.MeshStandardMaterial({
  color: 0xffffff, roughness: 0.9
});
const detailFadeMats = []; // {mat, near, far, meshes:[...]}

function setHKMatrix(i, scale) {
  const b = hkData[i];
  if (!b) return;
  _q.setFromAxisAngle(_up, b.rot);
  if (scale <= 0.01) {
    _s.setScalar(0); _v.set(0, -10, 0); _m.compose(_v, _q, _s);
    hkTowerMesh.setMatrixAt(i, _m);
    hkPodiumMesh.setMatrixAt(i, _m);
    hkRoofMesh.setMatrixAt(i, _m);
    if (hkContactMesh) hkContactMesh.setMatrixAt(i, _m);
  } else {
    const tw = b.w * b.inset, td = b.d * b.inset;
    const towerH = Math.max(0.012, b.h - b.podiumH - b.roofH);
    _s.set(tw * scale, towerH * scale, td * scale);
    _v.set(b.x, b.y + (b.podiumH + towerH / 2) * scale, b.z);
    _m.compose(_v, _q, _s); hkTowerMesh.setMatrixAt(i, _m);
    if (b.podiumH > 0) {
      _s.set(b.w * scale, b.podiumH * scale, b.d * scale);
      _v.set(b.x, b.y + (b.podiumH / 2) * scale, b.z);
    } else { _s.setScalar(0); _v.set(0, -10, 0); }
    _m.compose(_v, _q, _s); hkPodiumMesh.setMatrixAt(i, _m);
    _s.set(tw * scale, b.roofH * scale, td * scale);
    _v.set(b.x, b.y + (b.h - b.roofH) * scale, b.z);
    _m.compose(_v, _q, _s); hkRoofMesh.setMatrixAt(i, _m);
    if (hkContactMesh) {
      // Soft quad ~1.7x footprint, just above the apron/terrain.
      _qYaw.setFromAxisAngle(_up, b.rot).multiply(_qFlat);
      _s.set(b.w * 1.7 * scale, b.d * 1.7 * scale, 1);
      _v.set(b.x, b.y + 0.016, b.z);
      _m.compose(_v, _qYaw, _s); hkContactMesh.setMatrixAt(i, _m);
    }
  }
  hkTowerMesh.instanceMatrix.needsUpdate = true;
  hkPodiumMesh.instanceMatrix.needsUpdate = true;
  hkRoofMesh.instanceMatrix.needsUpdate = true;
  if (hkContactMesh) hkContactMesh.instanceMatrix.needsUpdate = true;
}

// Round 22 shoreline scan on the RENDERED mesh: first land cell
// walking inland from open harbour water. HK north shore walks
// south (+z), Kowloon south shore walks north (-z), West Kowloon
// shore walks east (+x). Waterfront rows and the promenade apron
// both hang off these, so they hug the visible coastline instead
// of a guessed polyline.
function shoreHK(x) {
  for (let z = 1.3; z <= 3.8; z += 0.04) if (groundY(x, z) > LAND_Y) return z;
  return null;
}
function shoreKowloon(x) {
  for (let z = 0.8; z >= -3.4; z -= 0.04) if (groundY(x, z) > LAND_Y) return z;
  return null;
}
function shoreWestKowloon(z) {
  for (let x = -3.8; x <= -0.6; x += 0.04) if (groundY(x, z) > LAND_Y) return x;
  return null;
}

// Dark paved promenade apron along both harbour shores (round
// 22, widened rounds 25-26): live round 25 still showed a tan
// shoreline strip — the seaward row sat at y ~0.051, under the
// water sheet / below the tan waterline smear, and the coarse
// ribbon (0.15 u pts, 0.006 lift) let terrain poke through
// between vertices. Now: 0.16 u seaward with a quay-deck y floor
// above the water sheet, 0.60 u inland under all three
// waterfront rows, 0.10 u pts, 0.014 lift, cooler/darker tones,
// noise-jittered inland edge. Same single draw call.
function placeWaterfrontApron() {
  const pos = [], col = [], idx = [];
  const seawall = new THREE.Color(0x2f3d44); // dark wet seawall at the waterline
  const edge = new THREE.Color(0x54646c); // quay edge (cool, not pale tan)
  const pave = new THREE.Color(0x424e56); // asphalt promenade
  const inner = new THREE.Color(0x4f5b61); // concrete under tower rows 1-3
  const fade = new THREE.Color(0x59646a); // inland blend toward satellite grey
  const c = new THREE.Color();
  const ribbon = (pts, inland) => {
    // pts: shoreline points; inland: unit-ish [dx, dz] direction.
    // [offset, tone, minY]: seaward rows floor above the water
    // sheet so the quay deck covers the tan waterline smear.
    const rows = [[-0.16, seawall, 0.062], [-0.07, seawall, 0.070], [0.0, edge, 0.078],
      [0.09, pave, 0], [0.24, inner, 0], [0.42, inner, 0], [0.60, fade, 0]];
    const base = pos.length / 3;
    pts.forEach(([px, pz], i) => {
      rows.forEach(([off, tone, minY], r) => {
        // Inland edge wanders with noise; inner rows barely move.
        const wander = r === rows.length - 1
          ? (clusterNoise(px, pz, 0.55) - 0.5) * 0.22
          : (clusterNoise(px + 7.3, pz - 3.1, 0.4) - 0.5) * 0.02;
        const o = off + wander;
        const x = px + inland[0] * o, z = pz + inland[1] * o;
        pos.push(x, Math.max(groundY(x, z) + 0.014, minY), z);
        const jitter = 0.88
          + clusterNoise(x, z, 0.35) * 0.16
          + clusterNoise(x - 11.7, z + 5.9, 0.11) * 0.08;
        c.copy(tone).multiplyScalar(jitter);
        col.push(c.r, c.g, c.b);
      });
      if (i === 0) return;
      const a = base + (i - 1) * rows.length, b = base + i * rows.length;
      for (let r = 0; r < rows.length - 1; r++) {
        idx.push(a + r, b + r, a + r + 1, b + r, b + r + 1, a + r + 1);
      }
    });
  };
  const hkPts = [], klPts = [], wkPts = [];
  for (let x = -3.6; x <= 5.8; x += 0.10) { const z = shoreHK(x); if (z !== null) hkPts.push([x, z]); }
  for (let x = -2.8; x <= 3.4; x += 0.10) { const z = shoreKowloon(x); if (z !== null) klPts.push([x, z]); }
  for (let z = -3.6; z <= -0.7; z += 0.10) { const x = shoreWestKowloon(z); if (x !== null) wkPts.push([x, z]); }
  ribbon(hkPts, [0, 1]);
  ribbon(klPts, [0, -1]);
  ribbon(wkPts, [1, 0]);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geom.setIndex(idx);
  geom.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.95, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'asset-harbour-promenade';
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  hkGroup.add(mesh);
  sceneryCounts.drawCallsApprox += 1;
}

function placeSkyline() {
  hkTowerMesh = makeBlockMesh(HK_MAX, 'asset-hk-skyline-towers', 0xffffff);
  hkTowerMesh.castShadow = true; hkTowerMesh.receiveShadow = true;
  hkPodiumMesh = new THREE.InstancedMesh(boxGeom.clone(),
    addBaseAO(new THREE.MeshStandardMaterial({ color: 0x9aa4aa, roughness: 0.85, map: podiumTex })), HK_MAX); // round 22 cool podium, round 25 base AO
  hkPodiumMesh.name = 'asset-hk-skyline-podiums';
  hideInstances(hkPodiumMesh, HK_MAX);
  hkPodiumMesh.receiveShadow = true;
  hkRoofMesh = new THREE.InstancedMesh(makeRoofDetailGeometry(), roofDetailMat, HK_MAX);
  hkRoofMesh.name = 'asset-hk-skyline-roofs';
  hideInstances(hkRoofMesh, HK_MAX);
  hkContactMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), makeContactMaterial(), HK_MAX);
  hkContactMesh.name = 'asset-hk-contact-shadows';
  hideInstances(hkContactMesh, HK_MAX);
  hkContactMesh.renderOrder = 2; // over apron/district (1), under farm drapes elsewhere
  hkGroup.add(hkTowerMesh, hkPodiumMesh, hkRoofMesh, hkContactMesh);
  // Contact quads fade with the towers they ground (round 25);
  // no `fade` flag — the material is transparent at every range.
  detailFadeMats.push({ mat: hkContactMesh.material, near: 120, far: 165, meshes: [hkContactMesh] });
  // Round 18: roof LOD 40-70 -> 120-165. At Default (~121 u) the
  // camera mostly sees rooftops; round 17 faded them out by 70 u,
  // leaving facade-textured box tops at the same value as the
  // district tint. Roofs now carry the Default city read and fade
  // only before Region, with the towers.
  detailFadeMats.push({ mat: roofDetailMat, near: 120, far: 165, meshes: [hkRoofMesh], fade: true });
  // Individual blocks are sub-pixel confetti beyond ~190 u (Region);
  // the district ground tint + city-light points carry the urban
  // read there. Non-transparent mats: opacity is ignored, the
  // visible toggle in updateScenery does the work.
  detailFadeMats.push({ mat: hkTowerMesh.material, near: 170, far: 190, meshes: [hkTowerMesh, hkPodiumMesh] });

  // One HK block instance (tower + podium + roof detail),
  // destructible via hkData/scenery. Shared by the zone grid and
  // the round-22 waterfront rows.
  let placed = 0;
  const addHKBlock = (x, z, y, h, w, d, rot) => {
    if (placed >= HK_MAX) return;
    const hasPodium = Math.random() < 0.7;
    const b = {
      x, z, y: y - 0.008, w, d, h,
      podiumH: hasPodium ? rand(0.012, 0.022) : 0,
      inset: hasPodium ? rand(0.82, 0.95) : 1,
      roofH: rand(0.007, 0.012),
      rot, alive: true
    };
    hkData[placed] = b;
    // Floors at core scale: h u = h*800 m real, ~3 m/floor.
    setBlock(hkTowerMesh, placed, x, b.y + b.podiumH, z,
      w * b.inset, Math.max(0.012, h - b.podiumH - b.roofH), d * b.inset,
      b.rot, (h * 800) / 3, pick(URBAN_TINTS));
    _c.setHex(pick([0xaeb6ba, 0x9aa4a8, 0xbcc2c0, 0x8e979c, 0xa4a89e, 0xc2c6c2])); // round 22: cool podiums
    hkPodiumMesh.setColorAt(placed, _c);
    _c.setHex(pick(ROOF_TINTS_URBAN));
    hkRoofMesh.setColorAt(placed, _c);
    setHKMatrix(placed, 1);
    scenery.push({ type: 'building', parts: [], worldX: x, worldZ: z, alive: true, hkIndex: placed, height: h });
    if (h > 0.23) beaconPositions.push(x, y + h + 0.008, z);
    if (placed % 3 === 0) cityLightPositions.push(x, y + h * rand(0.5, 0.95), z);
    placed++;
  };
  // Plaza clearings around the ICC/IFC spots (nominal + the
  // land-snapped spots findLandSpot actually returns) so neither
  // landmark is buried in a block.
  const nearLandmark = (x, z) =>
    Math.hypot(x + 2.5, z + 0.55) < 0.26 || Math.hypot(x + 1.96, z + 1.49) < 0.26 ||
    Math.hypot(x + 0.25, z - 2.05) < 0.26 || Math.hypot(x + 0.25, z - 2.41) < 0.26;

  // Urban zones on a jittered street grid: HK Island north shore,
  // Kowloon peninsula, NT new towns. Round 22: harbour zones step
  // 0.105 -> 0.088 u (106 m) with wider aggregate footprints so
  // the massing is near-continuous at the closer HK camera;
  // density and height fall off from the harbour / zone centre
  // and with terrain height, so the Peak and ridges stay green.
  const zones = [
    { x0: -6.2, x1: 6.8, z0: 1.75, z1: 4.7, angle: -0.12, cx: 0, cz: 2.2, rx: 6.5, rz: 1.6, dens: 0.98, hBoost: 1, step: 0.088, harbour: true },
    { x0: -4.6, x1: 5.2, z0: -6.2, z1: -0.15, angle: 0.05, cx: 0.2, cz: -1.4, rx: 4.6, rz: 3.2, dens: 0.94, hBoost: 0.95, step: 0.088, harbour: true },
    { x0: -7.6, x1: -5.2, z0: -7.2, z1: -4.8, angle: 0.3, cx: -6.4, cz: -6, rx: 1.3, rz: 1.3, dens: 0.7, hBoost: 0.55, step: 0.105 }, // Tsuen Wan side
    { x0: -1.2, x1: 1.6, z0: -9.2, z1: -6.6, angle: -0.2, cx: 0.2, cz: -7.9, rx: 1.5, rz: 1.4, dens: 0.7, hBoost: 0.55, step: 0.105 }, // Sha Tin side
    { x0: 3.8, x1: 6.2, z0: -10.2, z1: -7.8, angle: 0.15, cx: 5, cz: -9, rx: 1.3, rz: 1.3, dens: 0.65, hBoost: 0.5, step: 0.105 } // Tseung Kwan O side
  ];
  for (const zn of zones) {
    for (let gx = zn.x0; gx <= zn.x1 && placed < HK_MAX; gx += zn.step) {
      for (let gz = zn.z0; gz <= zn.z1 && placed < HK_MAX; gz += zn.step) {
        const x = gx + rand(-0.02, 0.02);
        const z = gz + rand(-0.02, 0.02);
        const rn = Math.hypot((x - zn.cx) / zn.rx, (z - zn.cz) / zn.rz);
        // Round 19 clustering: two noise octaves gather blocks into
        // irregular harbour/urban-core patches with satellite-green
        // gaps between, instead of a uniform sprinkle over the zone
        // ellipse (and over the hills inside it). Round 22: the
        // harbour core floor widens (rn < 0.6) so Central/Kowloon
        // read as one continuous mass at the close camera.
        const cl = 0.62 * clusterNoise(x, z, 0.95) + 0.38 * clusterNoise(x + 9.1, z - 4.3, 0.38);
        const clusterF = Math.max(rn < (zn.harbour ? 0.75 : 0.45) ? 1 : 0.04, sstep(0.36, 0.82, cl) * 1.45);
        const dens = zn.dens * clamp(zn.harbour ? 1.25 - rn * rn * 0.7 : 1.15 - rn * rn * 0.85, 0.04, 1) * clusterF;
        if (Math.random() > dens) continue;
        const y = groundY(x, z);
        if (y <= LAND_Y || y > 0.33) continue; // land only, off the peaks (compressed terrain)
        // Round 22: hillside thinning is slope-gated — the flat
        // urban plateau sits at y ~0.22, so the old height-only
        // thin deleted half of Central/Kowloon (sparse village
        // boxes). Flat plateau keeps every block; slopes thin.
        const sl = groundSlope(x, z);
        if (y > 0.18 && sl > 0.12 && Math.random() > 1.02 - y * 2.2) continue;
        if (sl > 0.34 && Math.random() > 0.06) continue; // not on steep slopes
        if (nearLandmark(x, z)) continue;
        const centre = clamp(1.1 - rn, 0.15, 1);
        // Height distribution (x1.5 contract): harbour blocks
        // centre on 30-70 floors (0.11-0.26 u), a few offices to
        // 0.34 u = 272 m, still well below IFC 0.52 / ICC 0.60.
        // Isolated blocks outside a cluster core stay low.
        let h = (zn.harbour ? 0.09 : 0.075) + 0.20 * Math.pow(Math.random(), 1.3) * centre * zn.hBoost;
        if (cl < 0.42) h = Math.min(h, 0.14);
        if (cl > 0.55 && Math.random() < 0.045 * centre) h = rand(0.26, 0.34); // few taller offices
        h = clamp(h, 0.075, 0.34);
        const w = zn.harbour ? rand(0.075, 0.125) : rand(0.065, 0.115);
        const d = zn.harbour ? rand(0.075, 0.125) : rand(0.065, 0.115);
        addHKBlock(x, z, y, h, w, d, zn.angle + rand(-0.07, 0.07));
      }
    }
  }

  // Round 22 waterfront wall: three near-continuous tower rows
  // hung off the scanned shoreline on both shores, tallest at the
  // water (the classic harbour silhouette), heights peaking near
  // Central / Tsim Sha Tsui and easing toward the ends. Footprint
  // along-shore 0.082-0.105 u at 0.092 u spacing = a continuous
  // wall with varied depth, not sparse village boxes. Same
  // instanced meshes / destructible entries as the grid.
  const waterfrontRow = (shorePts, inland, centreX) => {
    const rows = [
      { off: 0.11, hMin: 0.15, hMax: 0.31, keep: 0.97 },
      { off: 0.24, hMin: 0.13, hMax: 0.27, keep: 0.93 },
      { off: 0.38, hMin: 0.11, hMax: 0.23, keep: 0.86 }
    ];
    for (const [sx, sz, ang] of shorePts) {
      const peak = clamp(1.15 - Math.abs(sx - centreX) * 0.16, 0.45, 1);
      for (const row of rows) {
        if (Math.random() > row.keep) continue;
        const x = sx + inland[0] * row.off + rand(-0.012, 0.012);
        const z = sz + inland[1] * row.off + rand(-0.012, 0.012);
        const y = groundY(x, z);
        if (y <= LAND_Y || y > 0.34) continue;
        if (groundSlope(x, z) > 0.4) continue;
        if (nearLandmark(x, z)) continue;
        const h = rand(row.hMin, row.hMin + (row.hMax - row.hMin) * peak);
        addHKBlock(x, z, y, h, rand(0.082, 0.105), rand(0.07, 0.11), ang + rand(-0.04, 0.04));
      }
    }
  };
  const hkShore = [], klShore = [], wkShore = [];
  for (let x = -3.4; x <= 5.6; x += 0.092) {
    const z = shoreHK(x);
    if (z === null) continue;
    const dz = (shoreHK(x + 0.2) ?? z) - (shoreHK(x - 0.2) ?? z);
    hkShore.push([x, z, -Math.atan2(dz, 0.4)]);
  }
  for (let x = -2.6; x <= 3.2; x += 0.092) {
    const z = shoreKowloon(x);
    if (z === null) continue;
    const dz = (shoreKowloon(x + 0.2) ?? z) - (shoreKowloon(x - 0.2) ?? z);
    klShore.push([x, z, -Math.atan2(dz, 0.4)]);
  }
  for (let z = -3.4; z <= -0.8; z += 0.092) {
    const x = shoreWestKowloon(z);
    if (x === null) continue;
    wkShore.push([x, z, Math.PI / 2]);
  }
  waterfrontRow(hkShore, [0, 1], 0); // Central peak
  waterfrontRow(klShore, [0, -1], -0.4); // TST peak
  waterfrontRow(wkShore, [1, 0], -2.2); // West Kowloon, ICC shoulder
  placeWaterfrontApron();
  finishInstanced(hkTowerMesh, placed);
  finishInstanced(hkPodiumMesh, placed);
  finishInstanced(hkRoofMesh, placed);
  finishInstanced(hkContactMesh, placed);
  // Aggregate extent of every zone + waterfront row (round 23).
  setInstancedBounds(hkTowerMesh, 0, 0.3, -1.2, 10.5);
  setInstancedBounds(hkPodiumMesh, 0, 0.3, -1.2, 10.5);
  setInstancedBounds(hkRoofMesh, 0, 0.3, -1.2, 10.5);
  setInstancedBounds(hkContactMesh, 0, 0.3, -1.2, 10.5);
  sceneryCounts.hkSkyline = placed;
  placeHKILandmarks();
}

// ICC / IFC-class landmarks: tapered silhouettes on wide podiums
// at x1.5 heights (ICC 484 m -> 0.60 u, IFC 415 m -> 0.52 u at
// core 800 m/u) with shafts widened to real massing — round 16's
// 0.064 u shaft under a 1.61 u height was a needle (25:1); the
// new height:shaft is ~4.3:1 (ICC) / 4:1 (IFC), podium included.
function findLandSpot(cx, cz, maxR) {
  for (let r = 0; r <= maxR; r += 0.12) {
    for (let a = 0; a < 12; a++) {
      const x = cx + Math.cos((a / 12) * Math.PI * 2) * r;
      const z = cz + Math.sin((a / 12) * Math.PI * 2) * r;
      const y = groundY(x, z);
      if (y > LAND_Y && y < 0.35) return { x, z, y };
    }
  }
  return null;
}

// Round 25 landmark shaft: ONE flat-faced RECTANGULAR frustum
// (wider than deep, like both real towers), built as non-indexed
// quads so every face has a true flat normal. This replaces the
// 4-sided cylinders whose smooth radial normals shaded a square
// plan like a cone, stacked in 10 segments that each repeated
// the full floor-count texture. UVs are continuous: u 0..1 per
// face, v 0..1 over the whole shaft, so the glass repeat is the
// real bay/floor count exactly once. Vertex colours bake a
// per-face value step (form reads with shadows off / flat light)
// plus base AO darkening into the podium. opts.glass is a
// dedicated makeTowerGlass pair; white tint + low metalness so
// the glass colour survives lighting (round 22).
function taperedTower(name, spot, totalH, baseW, topRatio, rings, crownH, tint, opts = {}) {
  const profilePow = opts.profilePow ?? 1; // >1: straighter shaft, taper gathers near the crown
  const depthRatio = opts.depthRatio ?? 0.75; // rectangular plan, not square
  const widthAt = (f) => baseW * (1 - (1 - topRatio) * Math.pow(f, profilePow));
  const depthAt = (f) => widthAt(f) * depthRatio;
  const g = new THREE.Group();
  g.name = name;
  const mat = makeFacadeMaterial({ tint, roughness: opts.roughness ?? 0.24, metalness: opts.metalness ?? 0.08 });
  mat.vertexColors = true; // baked face value + base AO (shaft/crown geometry carries colour)
  const glass = opts.glass ?? facadeTex;
  const podiumH = 0.035;
  const shaftH = totalH - crownH - podiumH;
  mat.map = glass.diffuse.clone();
  mat.map.needsUpdate = true;
  // Bold counts once (round 26): ~6 bays x ~30 floor bands per
  // face at HK range — real floor counts mip-average to lattice.
  mat.map.repeat.set(opts.facadeRepeatX ?? 1.0,
    opts.facadeRepeatY ?? (shaftH * 800) / 3 / 12);
  mat.emissiveMap = glass.emissive.clone();
  mat.emissiveMap.needsUpdate = true;
  mat.emissiveMap.repeat.copy(mat.map.repeat);
  // Podium: wide low rectangular base block (Elements / IFC mall
  // massing), so the tower rises from a city block, not a point.
  const podiumW = baseW * (opts.podiumScale ?? 1.7);
  const podiumD = baseW * depthRatio * 1.55; // round 26: wider shaft, podium stays in its plaza
  const podium = new THREE.Mesh(
    new THREE.BoxGeometry(podiumW, podiumH, podiumD),
    new THREE.MeshStandardMaterial({ color: 0x8f9aa0, roughness: 0.85, map: podiumTex }));
  podium.position.y = podiumH / 2;
  podium.receiveShadow = true;
  g.add(podium);
  // Fake contact shadow under the podium (round 25).
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(podiumW * 1.9, podiumD * 2.1), makeContactMaterial());
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = 0.004;
  contact.renderOrder = 2;
  g.add(contact);
  // Shaft frustum. Face corner pairs wound outward; shade is the
  // baked value step between faces.
  const faces = [
    { shade: 1.0, corner: (hw, hd) => [[-hw, hd], [hw, hd]] }, // +z
    { shade: 0.80, corner: (hw, hd) => [[hw, hd], [hw, -hd]] }, // +x
    { shade: 0.66, corner: (hw, hd) => [[hw, -hd], [-hw, -hd]] }, // -z
    { shade: 0.76, corner: (hw, hd) => [[-hw, -hd], [-hw, hd]] } // -x
    // round 26: stronger face-value steps — rectangular form must
    // read at ~25 px with shadows off, not shade like a cone.
  ];
  const pos = [], uv = [], col = [];
  const vert = (x, y, z, u, v, shade) => {
    pos.push(x, y, z);
    uv.push(u, v);
    const ao = 0.60 + 0.40 * sstep(0, 0.15, v); // base AO into podium
    const s = shade * ao;
    col.push(s, s, s);
  };
  for (const face of faces) {
    for (let i = 0; i < rings; i++) {
      const f0 = i / rings, f1 = (i + 1) / rings;
      const [a0, b0] = face.corner(widthAt(f0) / 2, depthAt(f0) / 2);
      const [a1, b1] = face.corner(widthAt(f1) / 2, depthAt(f1) / 2);
      const y0 = podiumH + shaftH * f0, y1 = podiumH + shaftH * f1;
      vert(a0[0], y0, a0[1], 0, f0, face.shade);
      vert(b0[0], y0, b0[1], 1, f0, face.shade);
      vert(b1[0], y1, b1[1], 1, f1, face.shade);
      vert(a0[0], y0, a0[1], 0, f0, face.shade);
      vert(b1[0], y1, b1[1], 1, f1, face.shade);
      vert(a1[0], y1, a1[1], 0, f1, face.shade);
    }
  }
  // Flat top cap so the shaft is never a hollow tube under a
  // recessed crown (IFC step 1 is narrower than the shaft top).
  {
    const hw = widthAt(1) / 2, hd = depthAt(1) / 2, y = podiumH + shaftH;
    vert(-hw, y, -hd, 0, 1, 1.0); vert(-hw, y, hd, 0, 1, 1.0); vert(hw, y, hd, 1, 1, 1.0);
    vert(-hw, y, -hd, 0, 1, 1.0); vert(hw, y, hd, 1, 1, 1.0); vert(hw, y, -hd, 1, 1, 1.0);
  }
  const shaftGeom = new THREE.BufferGeometry();
  shaftGeom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  shaftGeom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  shaftGeom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  shaftGeom.computeVertexNormals(); // non-indexed => flat face normals
  const shaft = new THREE.Mesh(shaftGeom, mat);
  shaft.castShadow = true;
  g.add(shaft);
  if (opts.fins) {
    // IFC articulation: four pale corner fins leaning in with the
    // rectangular taper (separate x/z tilts) + two slim band
    // rings, so the shaft reads finned, not ICC's plain taper.
    const finMat = new THREE.MeshStandardMaterial({
      color: 0xf2f7f9, roughness: 0.35, metalness: 0.12,
      emissive: 0x9fc0d4, emissiveIntensity: 0.18 // round 26: fins must survive at HK range
    });
    const tiltZ = Math.atan2((baseW - widthAt(1)) / 2, shaftH);
    const tiltX = Math.atan2((depthAt(0) - depthAt(1)) / 2, shaftH);
    const midHW = (baseW + widthAt(1)) / 4;
    const midHD = (depthAt(0) + depthAt(1)) / 4;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.015, shaftH * 1.01, 0.015), finMat); // round 26: 0.008 fins were sub-pixel
        fin.position.set(sx * midHW, podiumH + shaftH / 2, sz * midHD);
        fin.rotation.z = sx * tiltZ;
        fin.rotation.x = -sz * tiltX;
        g.add(fin);
      }
    }
    for (const f of [0.34, 0.67]) {
      const band = new THREE.Mesh(
        new THREE.BoxGeometry(widthAt(f) + 0.014, 0.011, depthAt(f) + 0.014), finMat); // round 26: readable band rings
      band.position.y = podiumH + shaftH * f;
      g.add(band);
    }
    sceneryCounts.drawCallsApprox += 6;
  }
  // Crown: wide stepped FLAT glass steps (ICC) or recessed steps
  // + mast (IFC), in the shaft glass — never a narrow pale cap.
  // Step widths are factors of the shaft-top width, heights
  // factors of the crown zone; a thin pale rim slab caps the top
  // step only. Box geometry gets a constant vertex tint so it can
  // share the vertex-coloured shaft material.
  const crownMat = new THREE.MeshStandardMaterial({
    color: opts.crownColor ?? 0xd6dee2, roughness: 0.45, metalness: 0.10,
    emissive: opts.crownEmissive ?? 0x8fa8bc, emissiveIntensity: opts.crownGlow ?? 0.10
  });
  const tintBox = (w, h, d, shade) => {
    const geom = new THREE.BoxGeometry(w, h, d);
    const n = geom.getAttribute('position').count;
    const colors = new Float32Array(n * 3).fill(shade);
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geom;
  };
  // Crown glass clone with its own repeat (~12 floors over the
  // crown zone) — sharing the shaft repeat would compress 140
  // floors into each shallow step as stripe moire.
  const crownGlassMat = mat.clone();
  crownGlassMat.map = glass.diffuse.clone();
  crownGlassMat.map.needsUpdate = true;
  crownGlassMat.map.repeat.set(opts.facadeRepeatX ?? 1.0, 0.8);
  crownGlassMat.emissiveMap = glass.emissive.clone();
  crownGlassMat.emissiveMap.needsUpdate = true;
  crownGlassMat.emissiveMap.repeat.copy(crownGlassMat.map.repeat);
  glowMats.push(crownGlassMat); // night window glow follows the shaft
  const steps = opts.crownSteps ?? [[1.0, 0.6], [0.85, 0.4]];
  const capFrac = opts.mast ? 0.60 : 1; // mast carries the rest (IFC, round 26: longer visible mast)
  let cy = podiumH + shaftH;
  let topStepW = widthAt(1);
  for (const [wF, hF] of steps) {
    const w = widthAt(1) * wF;
    const h = crownH * capFrac * hF;
    const step = new THREE.Mesh(tintBox(w, h, w * depthRatio, 0.97), crownGlassMat);
    step.position.y = cy + h / 2;
    step.castShadow = true;
    g.add(step);
    cy += h;
    topStepW = w;
  }
  const rim = new THREE.Mesh(
    new THREE.BoxGeometry(topStepW * 1.05, 0.009, topStepW * depthRatio * 1.05), crownMat);
  rim.position.y = cy + 0.0045;
  g.add(rim);
  cy += 0.009;
  if (opts.mast) {
    const mastH = Math.max(0.01, totalH - cy);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.0075, mastH, 6), crownMat); // round 26: visible mast, not a hair
    mast.position.y = cy + mastH / 2;
    g.add(mast);
    sceneryCounts.drawCallsApprox += 1;
  }
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(opts.beaconR ?? 0.007, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xff4455 }));
  beacon.position.y = totalH + 0.01;
  g.add(beacon);
  g.position.set(spot.x, spot.y + 0.010, spot.z); // round 26: podium sits on the raised promenade deck, not buried in it
  g.rotation.y = opts.rotY ?? 0; // align to waterfront, not axis grid
  hkGroup.add(g);
  landmarkGroups.push(g);
  scenery.push({
    type: 'building', parts: [g], worldX: spot.x, worldZ: spot.z,
    alive: true, landmarkGroup: g, height: totalH
  });
  beaconPositions.push(spot.x, spot.y + totalH + 0.008, spot.z);
  sceneryCounts.drawCallsApprox += steps.length + 5; // podium, contact, shaft, rim, beacon + steps
  return g;
}

function placeHKILandmarks() {
  const iccSpot = findLandSpot(-2.5, -0.55, 1.2); // West Kowloon waterfront
  // Round 26 ICC identity: deep teal glass + dark mullions, wide
  // rectangular plan (0.23 x 0.184 u) tapering only to 0.78 of
  // base, tall three-step flat glass crown with a TEAL rim (the
  // pale rim was the lighthouse cap), no fins/mast. Cyan tint
  // guarantees the teal survives mip averaging; roughness up so
  // sun specular cannot wash it silver. Height 0.60 u unchanged.
  if (iccSpot) taperedTower('asset-hk-icc', iccSpot, 0.60, 0.23, 0.78, 7, 0.075, 0xa8e0ea, {
    glass: iccGlass, beaconR: 0.0055, rotY: 0.10, depthRatio: 0.80,
    crownSteps: [[1.06, 0.38], [0.96, 0.34], [0.84, 0.28]], podiumScale: 1.45,
    roughness: 0.42, metalness: 0.02, facadeRepeatX: 1.0, facadeRepeatY: 3.6,
    crownColor: 0x0e4a61, crownEmissive: 0x1a6d89, crownGlow: 0.10
  });
  const ifcSpot = findLandSpot(-0.25, 2.05, 1.2); // Central waterfront
  // Round 26 IFC identity: silvery glass + pale mullions, wider
  // rectangular plan (0.21 x 0.172 u), taper to 0.72 gathering
  // near the crown, THICK pale corner fins + band rings, stepped
  // crown with a visible mast — opposite value/frame identity to
  // ICC, and wide enough not to read as a small lattice tower.
  // Height 0.52 u unchanged.
  if (ifcSpot) taperedTower('asset-hk-ifc', ifcSpot, 0.52, 0.21, 0.72, 7, 0.08, 0xf4f8fa, {
    glass: ifcGlass, profilePow: 1.15, fins: true, mast: true, beaconR: 0.0055, rotY: -0.06,
    depthRatio: 0.82, crownSteps: [[0.98, 0.55], [0.84, 0.45]], podiumScale: 1.45,
    roughness: 0.34, metalness: 0.02, facadeRepeatX: 1.0, facadeRepeatY: 3.3,
    crownColor: 0xe8f0f2, crownEmissive: 0xa8c8dc, crownGlow: 0.12
  });
}

// ---------- regional cities (Shenzhen / Guangzhou / Zhuhai / Taipei) ----------
// Aggregate blocks 0.05-0.11 u footprint, 0.011-0.083 u high, density
// and height falling off from each centre. Pure geography (not in
// `scenery`), like before. City-light points (seasons.js) plus the
// emissive facade windows carry the night read.
const DISTANT_CITIES = [
  // Round 19: base density up, but multiplied by cluster noise
  // (below) so blocks gather into urban cores with green gaps
  // instead of a sparse uniform sprinkle of isolated grey boxes.
  { name: 'Shenzhen', cx: 0, cz: -12, rx: 12, rz: 6, cap: 4200, step: 0.085, dens: 0.36, hMax: 0.083, angle: 0.08, tint: 0xaebac0 },
  { name: 'Guangzhou', cx: -55, cz: -55, rx: 10, rz: 10, cap: 2600, step: 0.11, dens: 0.26, hMax: 0.075, angle: -0.15, tint: 0xb6b0a2 },
  { name: 'Zhuhai', cx: -31, cz: 2, rx: 9, rz: 7, cap: 1700, step: 0.11, dens: 0.28, hMax: 0.049, angle: 0.2, tint: 0xbabfbc },
  { name: 'Taipei', cx: 257, cz: -70, rx: 5, rz: 14, cap: 2200, step: 0.11, dens: 0.36, hMax: 0.068, angle: 0.35, tint: 0xb0bac0 }
];
const cityRoofMat = new THREE.MeshStandardMaterial({
  color: 0xffffff, roughness: 0.92 // x per-instance ROOF_TINTS_URBAN; opaque until fading (round 23)
});

function placeDistantSkylines() {
  const roofMeshes = [];
  const blockMeshes = [];
  for (const city of DISTANT_CITIES) {
    const capH = percentile(sampleLandHeights(city.cx, city.cz, city.rx, city.rz), 0.65);
    const cityTints = [[0, 0], [-0.02, -0.07], [0.015, 0.05], [-0.01, -0.11], [0.03, -0.03], [0, 0.09]]
      .map(([dh, dl]) => new THREE.Color(city.tint).offsetHSL(dh, 0.03, dl).getHex());
    const mesh = makeBlockMesh(city.cap, `asset-city-${city.name.toLowerCase()}`, 0xffffff);
    const roof = new THREE.InstancedMesh(boxGeom.clone(), cityRoofMat, city.cap);
    roof.name = `asset-city-${city.name.toLowerCase()}-roof`;
    hideInstances(roof, city.cap);
    roofMeshes.push(roof);
    let placed = 0;
    for (let gx = city.cx - city.rx; gx <= city.cx + city.rx && placed < city.cap; gx += city.step) {
      for (let gz = city.cz - city.rz; gz <= city.cz + city.rz && placed < city.cap; gz += city.step) {
        const x = gx + rand(-city.step * 0.22, city.step * 0.22);
        const z = gz + rand(-city.step * 0.22, city.step * 0.22);
        const rn = Math.hypot((x - city.cx) / city.rx, (z - city.cz) / city.rz);
        if (rn > 1) continue;
        const cl = 0.62 * clusterNoise(x, z, 1.7) + 0.38 * clusterNoise(x - 13.7, z + 6.1, 0.65);
        const clusterF = Math.max(rn < 0.35 ? 0.65 : 0.06, sstep(0.32, 0.80, cl) * 1.35);
        const dens = city.dens * Math.pow(clamp(1.12 - rn * rn, 0, 1), 1.4) * clusterF;
        if (Math.random() > dens) continue;
        const y = groundY(x, z);
        if (y <= LAND_Y || y > capH) continue;
        if (groundSlope(x, z, 0.3) > 0.55 && Math.random() > 0.10) continue;
        const centre = clamp(1.05 - rn, 0.12, 1);
        let h = clamp(0.011 + (city.hMax - 0.011) * Math.pow(Math.random(), 1.7) * (0.3 + 0.7 * centre), 0.011, 0.083);
        if (Math.random() < 0.012 * centre) h = rand(city.hMax * 0.78, city.hMax); // centre landmarks
        const w = rand(0.05, 0.11);
        const d = rand(0.05, 0.11);
        const rot = city.angle + rand(-0.09, 0.09);
        // Floors at regional scale: h u = h*2467 m real, ~3 m/floor.
        setBlock(mesh, placed, x, y - 0.006, z, w, h, d, rot, (h * 2467) / 3, pick(cityTints));
        _q.setFromAxisAngle(_up, rot);
        _s.set(w * 0.94, 0.0035, d * 0.94);
        _v.set(x, y - 0.006 + h + 0.0018, z);
        _m.compose(_v, _q, _s);
        roof.setMatrixAt(placed, _m);
        _c.setHex(pick(ROOF_TINTS_URBAN));
        roof.setColorAt(placed, _c);
        if (placed % 6 === 0) cityLightPositions.push(x, y + h * rand(0.5, 0.95), z);
        placed++;
      }
    }
    finishInstanced(mesh, placed);
    finishInstanced(roof, placed);
    setInstancedBounds(mesh, city.cx, 0.3, city.cz, Math.hypot(city.rx, city.rz) + 0.5);
    setInstancedBounds(roof, city.cx, 0.3, city.cz, Math.hypot(city.rx, city.rz) + 0.5);
    blockMeshes.push(mesh);
    sceneryGroup.add(mesh, roof);
    sceneryCounts.cities[city.name] = placed;
  }
  detailFadeMats.push({ mat: cityRoofMat, near: 110, far: 160, meshes: roofMeshes, fade: true });
  // Same far-LOD rule as HK: blocks hide past ~190 u, district
  // tint + city lights carry Shenzhen/Guangzhou/Zhuhai/Taipei.
  for (const m of blockMeshes) {
    detailFadeMats.push({ mat: m.material, near: 170, far: 190, meshes: [m] });
  }
  placeTaipei101();
}

// Taipei 101: podium 0.06 u, shaft ~0.033 u, total 0.21 u
// (508 m at regional x1.5, 2467 m/u). Eight flared stacked
// modules + spire on a wide podium; height:shaft ~6:1, matching
// the real tower's slenderness without round 16's needle read.
function placeTaipei101() {
  const spot = findLandSpot(257, -70, 3) || { x: 257, z: -70, y: Math.max(groundY(257, -70), 0.07) };
  const g = new THREE.Group();
  g.name = 'asset-taipei101';
  const mat = makeFacadeMaterial({ tint: 0xaebfc6, roughness: 0.45 });
  mat.map = facadeTex.diffuse.clone(); mat.map.needsUpdate = true;
  mat.map.repeat.set(1.0, 9);
  mat.emissiveMap = facadeTex.emissive.clone(); mat.emissiveMap.needsUpdate = true;
  mat.emissiveMap.repeat.copy(mat.map.repeat);
  const podium = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.022, 0.06), mat);
  podium.position.y = 0.011;
  g.add(podium);
  let y = 0.022;
  const moduleH = (0.175 - y) / 8;
  for (let i = 0; i < 8; i++) {
    // Each module flares outward toward its top (bamboo-segment read).
    const wBot = 0.030, wTop = 0.036;
    const geom = new THREE.CylinderGeometry(wTop / Math.SQRT2, wBot / Math.SQRT2, moduleH, 4, 1);
    geom.rotateY(Math.PI / 4);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.y = y + moduleH / 2;
    g.add(mesh);
    y += moduleH;
  }
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.012, 0.026), mat);
  cap.position.y = y + 0.006; g.add(cap); y += 0.012;
  const spireH = 0.21 - y;
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.0015, 0.006, spireH, 6), mat);
  spire.position.y = y + spireH / 2;
  g.add(spire);
  g.position.set(spot.x, spot.y + 0.010, spot.z); // round 26: podium sits on the raised promenade deck, not buried in it
  g.rotation.y = 0.4;
  sceneryGroup.add(g);
  sceneryCounts.cities.Taipei101 = 1;
  sceneryCounts.drawCallsApprox += 11;
}


// ---------- district urban ground tint ----------
// ROUND 19 ROOT CAUSE (Jason, round-18 screenshots): this patch WAS
// the map. Alpha 0.66-0.74 over a texture of explicit 32-px block
// cells + dark streets every 64/128 px, tiled at 0.85 u (core) /
// 2.2 u (regional), draped over huge ellipses (Shenzhen 25x13 u,
// Kowloon 9.6x6.8 u) with alpha gated ONLY by ellipse rim and
// coastline — so a regular checker/quilt grid covered hills,
// coast and mainland at Default/HK/port/bridge and buried the
// satellite imagery it was meant to sit on. Sha Tin's ellipse is
// even centred on Tai Mo Shan (terrainHeight 1.14 there).
// Round 19 keeps only a whisper of it, so satellite dominates:
//  * alpha 0.66-0.74 -> 0.20-0.30 (70-80% satellite shows through);
//  * texture has NO cells and NO streets: overlapping irregular
//    soft blobs (wrapped at tile edges) in muted urban tones, on a
//    much larger tile (3.4 u core / 7.5 u regional) — there is no
//    repeating grid left to see at any camera;
//  * ellipses shrunk ~25-35% and alpha additionally gated by
//    terrain height (per-district h0/h1: hills fade out), terrain
//    slope, and two octaves of cluster noise (irregular breakup,
//    satellite patches inside the footprint), with the rim falloff
//    starting at rn 0.55 instead of a solid core to 0.78;
//  * finer drape step (0.22 core / 0.55 regional) so the height/
//    slope/coast alpha edges actually follow the terrain;
//  * night emissive floor cut (updateScenery) so it cannot glow
//    as a quilt under moonlight; windows + city lights carry night.
// Urban read at Default/Region now comes from the clustered blocks
// + roofs + this faint ground tone over the real satellite urban
// fabric already in the texture.
const districtTex = canvasTex(512, 512, (ctx) => {
  ctx.fillStyle = '#939ca2'; ctx.fillRect(0, 0, 512, 512);
  // Round 21: warm/tan tones removed — with the core alpha cut
  // below, the satellite texture is the urban ground and this is
  // only a cool grey whisper over it, never a tan patch.
  const tones = ['#a8b0b6', '#98a4ae', '#aeb6b4', '#8b98a4', '#9aa6ac',
    '#9aa8a2', '#aeb4ae', '#93a0ac', '#9aa4a6', '#7e8c96', '#6d8563', '#8a9aa2'];
  // Irregular overlapping blobs, drawn wrapped so the tile has no
  // seam and no period the eye can lock onto.
  const blob = (x, y, rx, ry, rot, col, alpha) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = col;
    for (const ox of [-512, 0, 512]) {
      for (const oy of [-512, 0, 512]) {
        ctx.beginPath();
        ctx.ellipse(x + ox, y + oy, rx, ry, rot, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  };
  for (let i = 0; i < 520; i++) {
    blob(Math.random() * 512, Math.random() * 512,
      22 + Math.random() * 68, 14 + Math.random() * 44, Math.random() * Math.PI,
      tones[Math.floor(Math.random() * tones.length)], 0.10 + Math.random() * 0.16);
  }
  for (let i = 0; i < 900; i++) { // rooftop-scale speckle, still soft/irregular
    blob(Math.random() * 512, Math.random() * 512,
      4 + Math.random() * 13, 3 + Math.random() * 9, Math.random() * Math.PI,
      tones[Math.floor(Math.random() * tones.length)], 0.12 + Math.random() * 0.20);
  }
});
districtTex.anisotropy = 4; // round 23: was 8, fill cost at grazing angles

const DISTRICTS = [
  // cx, cz, rx, rz, angle, alpha, uvScale (u per texture tile), step,
  // lift, tint, h0/h1 (height fade), slope0/slope1, noiseCell
  { cx: 0.3, cz: 2.95, rx: 6.2, rz: 1.05, angle: -0.06, alpha: 0.11, uv: 3.4, step: 0.22, lift: 0.007, tint: 0x93a8b2, h0: 0.30, h1: 0.50, s0: 0.16, s1: 0.34, nc: 1.3 }, // HK Island north shore (round 22 alpha 0.18 -> 0.11, cooler/darker: satellite-led, no tan)
  { cx: 0.2, cz: -2.2, rx: 4.2, rz: 2.7, angle: 0.05, alpha: 0.11, uv: 3.4, step: 0.22, lift: 0.007, tint: 0x90a4ae, h0: 0.30, h1: 0.50, s0: 0.16, s1: 0.34, nc: 1.3 }, // Kowloon (round 22 alpha 0.17 -> 0.11, cooler/darker)
  { cx: -6.4, cz: -6, rx: 1.15, rz: 1.05, angle: 0.3, alpha: 0.15, uv: 3.4, step: 0.22, lift: 0.007, tint: 0xaebac0, h0: 0.30, h1: 0.50, s0: 0.16, s1: 0.34, nc: 0.9 }, // Tsuen Wan
  { cx: 0.2, cz: -7.9, rx: 1.3, rz: 1.15, angle: -0.2, alpha: 0.15, uv: 3.4, step: 0.22, lift: 0.007, tint: 0xaebac0, h0: 0.30, h1: 0.50, s0: 0.16, s1: 0.34, nc: 0.9 }, // Sha Tin (height gate keeps it off Tai Mo Shan)
  { cx: 5, cz: -9, rx: 1.15, rz: 1.05, angle: 0.15, alpha: 0.15, uv: 3.4, step: 0.22, lift: 0.007, tint: 0xaebac0, h0: 0.30, h1: 0.50, s0: 0.16, s1: 0.34, nc: 0.9 }, // Tseung Kwan O
  { cx: 0, cz: -12, rx: 9.5, rz: 4.6, angle: 0.08, alpha: 0.24, uv: 7.5, step: 0.55, lift: 0.014, tint: 0xb4c0c8, h0: 0.55, h1: 0.85, s0: 0.20, s1: 0.45, nc: 3.0 }, // Shenzhen
  { cx: -55, cz: -55, rx: 8, rz: 8, angle: -0.15, alpha: 0.22, uv: 7.5, step: 0.55, lift: 0.014, tint: 0xc2bba8, h0: 0.95, h1: 1.45, s0: 0.20, s1: 0.45, nc: 3.0 }, // Guangzhou
  { cx: -31, cz: 2, rx: 7.5, rz: 5.8, angle: 0.2, alpha: 0.22, uv: 7.5, step: 0.55, lift: 0.014, tint: 0xb8c0ba, h0: 0.70, h1: 1.05, s0: 0.20, s1: 0.45, nc: 3.0 }, // Zhuhai
  { cx: 257, cz: -70, rx: 4.2, rz: 11, angle: 0.35, alpha: 0.22, uv: 7.5, step: 0.55, lift: 0.014, tint: 0xb7c0c4, h0: 1.00, h1: 1.70, s0: 0.20, s1: 0.45, nc: 3.0 } // Taipei
];

let districtMat = null; // driven in updateScenery (night albedo floor)
let districtMesh = null; // round 24: hidden in close safe mode
function placeDistrictTints() {
  const pos = [], col = [], alp = [], uv = [], idx = [];
  const tint = new THREE.Color();
  for (const d of DISTRICTS) {
    tint.setHex(d.tint);
    const cosA = Math.cos(d.angle), sinA = Math.sin(d.angle);
    const nu = Math.max(2, Math.round((d.rx * 2) / d.step));
    const nv = Math.max(2, Math.round((d.rz * 2) / d.step));
    const base = pos.length / 3;
    const alphas = new Float32Array((nu + 1) * (nv + 1));
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const lu = -d.rx + (2 * d.rx * i) / nu;
        const lv = -d.rz + (2 * d.rz * j) / nv;
        const x = d.cx + lu * cosA - lv * sinA;
        const z = d.cz + lu * sinA + lv * cosA;
        const rn = Math.hypot(lu / d.rx, lv / d.rz);
        const gy = groundY(x, z);
        // Alpha conforms to the urban footprint only: ellipse rim
        // (from rn 0.55), coastline, low ground (h0/h1), gentle
        // slope (s0/s1), and irregular noise breakup so the edge
        // is never a clean ellipse and satellite shows through
        // inside the footprint.
        const breakup = 0.25 + 0.75 * sstep(0.28, 0.78, // round 21: more satellite showing through
          0.62 * clusterNoise(x, z, d.nc) + 0.38 * clusterNoise(x + 21.4, z - 8.9, d.nc * 0.42));
        const a = d.alpha * (1 - sstep(0.55, 1.0, rn))
          * sstep(LAND_Y, LAND_Y + 0.05, gy)
          * (1 - sstep(d.h0, d.h1, gy))
          * (1 - sstep(d.s0, d.s1, groundSlope(x, z, d.step * 0.6)))
          * breakup;
        alphas[j * (nu + 1) + i] = a;
        pos.push(x, gy + d.lift, z);
        const warm = clusterNoise(x, z, 2.2);
        const cool = clusterNoise(x + 37.5, z - 11.3, 3.1);
        const jitter = 0.97 + Math.random() * 0.06;
        col.push(
          Math.min(1, tint.r * jitter * (0.94 + 0.10 * warm)),
          Math.min(1, tint.g * jitter * (0.96 + 0.06 * warm)),
          Math.min(1, tint.b * jitter * (0.94 + 0.10 * cool)));
        alp.push(a);
        uv.push(x / d.uv, z / d.uv);
      }
    }
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const a = base + j * (nu + 1) + i;
        const b = a + 1, c = a + nu + 1, e = c + 1;
        const ai = j * (nu + 1) + i;
        if (alphas[ai] < 0.01 && alphas[ai + 1] < 0.01 &&
            alphas[ai + nu + 1] < 0.01 && alphas[ai + nu + 2] < 0.01) continue;
        idx.push(a, c, b, b, c, e);
      }
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geom.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alp, 1));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geom.setIndex(idx);
  geom.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    map: districtTex, vertexColors: true, transparent: true,
    depthWrite: false, roughness: 0.95, metalness: 0,
    // Faint albedo floor like the terrain (map.js), intensity
    // driven by nightF in updateScenery — round 19 cut so the
    // patch cannot glow as a quilt under moonlight.
    emissive: 0x9db4cc, emissiveMap: districtTex, emissiveIntensity: 0.015,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1
  });
  districtMat = mat;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute float aAlpha;\nvarying float vAlpha;\n' +
      shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n vAlpha = aAlpha;');
    shader.fragmentShader = 'varying float vAlpha;\n' + shader.fragmentShader
      .replace('#include <color_fragment>',
        '#include <color_fragment>\n diffuseColor.a *= vAlpha;');
  };
  mat.customProgramCacheKey = () => 'scenery-district-tint';
  const mesh = new THREE.Mesh(geom, mat);
  districtMesh = mesh;
  mesh.name = 'asset-district-urban-tint';
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  // Round 23: no shadow sampling on faint transparent drapes —
  // alpha <= 0.24 over terrain that already receives the shadow;
  // the PCF taps per fragment were pure fill cost at close range.
  mesh.receiveShadow = false;
  sceneryGroup.add(mesh);
  sceneryCounts.drawCallsApprox += 1;
}


// ---------- hill relief drape (round 21) ----------
// Jason: HK hills read as smooth mounds. The terrain mesh itself
// (map.js, not this file) is coarse, so relief detail is added
// here as a terrain-conforming drape over the HK core only
// (x/z +-15, step 0.25): per-vertex alpha/colour from slope,
// height and curvature (Laplacian) of the RENDERED mesh —
// gullies and steep faces darken, ridge crests pale — broken up
// by two octaves of cluster noise. No periodic function anywhere,
// so no quilt/stripes; alpha is 0 on water (land gate) and on
// flat urban ground (slope/height gate), max 0.26, so the
// satellite texture stays dominant and placement land/sea is
// untouched (this is paint, not height). Fades 90 -> 150 u, so
// the Default (~121 u) view is only faintly textured and Region
// is unchanged; full strength at HK/airport/port/bridge range.
function placeHillRelief() {
  const HALF = 15, STEP = 0.16; // round 22: finer drape (was 0.25)
  const n = Math.round((HALF * 2) / STEP);
  const pos = [], col = [], alp = [], uv = [], idx = [];
  const alphas = new Float32Array((n + 1) * (n + 1));
  const gully = new THREE.Color(0x1c2c1a); // round 26: deeper gully green
  const steep = new THREE.Color(0x354d2c);
  const rock = new THREE.Color(0x777a6e); // exposed rock on steep faces
  const ridge = new THREE.Color(0xa8b47e); // round 26: paler ridge crests
  const c = new THREE.Color();
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const x = -HALF + i * STEP, z = -HALF + j * STEP;
      const y = groundY(x, z);
      const gx = (groundY(x + 0.3, z) - groundY(x - 0.3, z)) / 0.6;
      const gz = (groundY(x, z + 0.3) - groundY(x, z - 0.3)) / 0.6;
      const slope = Math.hypot(gx, gz);
      const lap = (groundY(x + 0.35, z) + groundY(x - 0.35, z)
        + groundY(x, z + 0.35) + groundY(x, z - 0.35)) / 4 - y;
      const ridgeF = sstep(0.004, 0.03, -lap);
      const gullyF = sstep(0.004, 0.03, lap);
      const gate = Math.max(sstep(0.03, 0.16, slope), sstep(0.22, 0.48, y) * 0.9)
        * sstep(LAND_Y, LAND_Y + 0.08, y); // round 26: compressed terrain slopes are gentle
      // Round 22: third fine octave (cell 0.18) so the drape has
      // canopy-scale texture at the close HK camera, not smooth
      // mound shading; alpha cap 0.26 -> 0.38.
      const breakup = 0.45 + 0.55 * sstep(0.22, 0.82,
        0.45 * clusterNoise(x, z, 1.1) + 0.30 * clusterNoise(x - 17.3, z + 6.7, 0.45)
        + 0.25 * clusterNoise(x + 8.4, z + 19.2, 0.18));
      const a = Math.min(0.58, // round 26: 0.42 over similar-green satellite was invisible
        (0.36 * sstep(0.06, 0.42, slope) + 0.14 * sstep(0.14, 0.50, y)
          + 0.14 * ridgeF + 0.18 * gullyF) * gate * breakup);
      alphas[j * (n + 1) + i] = a;
      pos.push(x, y + 0.012, z); // round 26 lift: no terrain poke-through
      // Rotated UVs so the speckle tile never aligns with the
      // terrain grid or streets (no quilt).
      uv.push((x * 0.83 + z * 0.55) / 0.42, (-x * 0.55 + z * 0.83) / 0.42); // round 26: finer speckle tile
      c.copy(steep).lerp(rock, sstep(0.45, 0.9, slope) * 0.55)
        .lerp(ridge, ridgeF * 0.7).lerp(gully, gullyF * 0.8);
      // Round 25 baked NW hillshade: NW-facing slopes (height
      // rising to the SE, gx/gz > 0) brighten, SE faces darken —
      // relief reads even with shadows off and flat light.
      const hillshade = clamp(1 + (gx * 0.8 + gz * 0.55) * 0.85, 0.42, 1.65);
      const jitter = (0.80 + clusterNoise(x + 31.1, z - 12.9, 0.3) * 0.34
        + clusterNoise(x - 5.7, z + 23.4, 0.22) * 0.16) * hillshade; // round 26 relief contrast
      col.push(Math.min(1, c.r * jitter), Math.min(1, c.g * jitter), Math.min(1, c.b * jitter));
      alp.push(a);
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const ai = j * (n + 1) + i;
      if (alphas[ai] < 0.01 && alphas[ai + 1] < 0.01 &&
          alphas[ai + n + 1] < 0.01 && alphas[ai + n + 2] < 0.01) continue;
      const a = ai, b = ai + 1, cc = ai + n + 1, e = cc + 1;
      idx.push(a, cc, b, b, cc, e);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geom.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alp, 1));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geom.setIndex(idx);
  geom.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    map: hillTex, vertexColors: true, transparent: true, depthWrite: false,
    roughness: 1, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute float aAlpha;\nvarying float vAlpha;\n' +
      shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n vAlpha = aAlpha;');
    shader.fragmentShader = 'varying float vAlpha;\n' + shader.fragmentShader
      .replace('#include <color_fragment>',
        '#include <color_fragment>\n diffuseColor.a *= vAlpha;');
  };
  mat.customProgramCacheKey = () => 'scenery-hill-relief';
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'asset-hill-relief';
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  mesh.receiveShadow = false; // round 23: see district tint note
  sceneryGroup.add(mesh);
  detailFadeMats.push({ mat, near: 90, far: 150, meshes: [mesh] });
  sceneryCounts.drawCallsApprox += 1;
}

// ---------- villages (aggregate clusters of row-houses) ----------
// One cluster = 0.09-0.20 u across: 2-3 rows of sub-houses (each a
// row aggregate, not one dwelling) with a lane gap between rows.
// Wall box + roof prism are two InstancedMeshes for every village on
// the map. Core clusters (near HK) are destructible scenery as one
// entry per cluster; regional clusters are pure geography.
const HOUSE_MAX = 5200;
const villageGroup = new THREE.Group();
villageGroup.name = 'asset-villages';
sceneryGroup.add(villageGroup);
let houseWallMesh = null, houseRoofMesh = null;
const houseData = []; // {x,z,y,w,d,h,roofH,rot,alive}
let houseCount = 0;
const villageClusters = []; // {x,z,y,core,alive,houseIndices:[]}

// Round 20: round-18's bright walls + saturated terracotta were
// half the hillside confetti (pale/orange boxes on dark satellite
// green). Palettes are now desaturated earth/grey tones close to
// the satellite's own settlement colours; a cluster picks ONE
// wall/roof family and houses vary only in lightness (below), so
// a village reads as one muted settlement mass, not confetti.
const WALL_TINTS = [0xcac2ae, 0xbfb49c, 0xb2a68e, 0xc4bda9, 0xa99c84, 0xb4bab0];
const ROOF_TINTS = [0x8a6a56, 0x7d5f4e, 0x6f5f52, 0x93765e, 0x716452, 0x5f6a6e];

const SETTLEMENTS = [
  // Inland Guangdong towns / Taiwan settlements (regional scale).
  { cx: -40, cz: -30, r: 4, n: 26 }, { cx: -70, cz: -15, r: 4, n: 24 },
  { cx: -50, cz: 20, r: 4, n: 22 }, { cx: -95, cz: -55, r: 5, n: 24 },
  { cx: -25, cz: -50, r: 4, n: 20 }, { cx: -110, cz: 10, r: 5, n: 22 },
  { cx: -100, cz: 20, r: 4, n: 18 }, { cx: -60, cz: -70, r: 4, n: 18 },
  { cx: -135, cz: -30, r: 5, n: 18 }, { cx: -40, cz: 9, r: 4, n: 11 },
  { cx: -85, cz: -80, r: 4, n: 13 }, { cx: -120, cz: -45, r: 4, n: 13 },
  { cx: -85, cz: 26, r: 4, n: 11 },
  { cx: 250, cz: -58, r: 3, n: 11 }, { cx: 259, cz: -72, r: 3, n: 9 },
  { cx: 247, cz: -42, r: 2.5, n: 8 },
  // Lantau / outlying islands / New Territories (core scale).
  { cx: -9.5, cz: 2.5, r: 2, n: 12 }, { cx: -2.5, cz: 7.5, r: 1.5, n: 8 },
  { cx: 7.5, cz: -3, r: 2, n: 10 }, { cx: 9.5, cz: 1.5, r: 1, n: 5 },
  { cx: -8.5, cz: -6.5, r: 1, n: 5 }, { cx: 4.5, cz: 8, r: 1, n: 5 }, // Tung Chung side (old -6.5,-5.5 is sea)
  { cx: 0.5, cz: -7.5, r: 3.5, n: 14 }, { cx: 5, cz: -9, r: 2, n: 8 }
];

function makeVillageInstances() {
  houseWallMesh = new THREE.InstancedMesh(boxGeom.clone(),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, map: wallTex }), HOUSE_MAX); // opaque until fading (round 23)
  houseWallMesh.name = 'asset-villages-walls';
  hideInstances(houseWallMesh, HOUSE_MAX);
  // Gabled prism roof: 3-sided cylinder, apex up. After rotations the
  // triangle spans x [-0.433,0.433], y [-0.25,0.5], z [-0.5,0.5].
  const prism = new THREE.CylinderGeometry(0.5, 0.5, 1, 3, 1);
  prism.rotateX(Math.PI / 2);
  prism.rotateZ(Math.PI);
  houseRoofMesh = new THREE.InstancedMesh(prism,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, map: roofTex }), HOUSE_MAX);
  houseRoofMesh.name = 'asset-villages-roofs';
  hideInstances(houseRoofMesh, HOUSE_MAX);
  villageGroup.add(houseWallMesh, houseRoofMesh);
  // Round 20 distance LOD: houses had none, so 0.03 u boxes stayed
  // full-contrast speckle at Default/Region. They now fade
  // 85 -> 140 u (full at HK/airport/port/bridge range, a whisper
  // at Default ~121 u, gone before Region); satellite settlement
  // texture carries the far read.
  detailFadeMats.push({ mat: houseWallMesh.material, near: 85, far: 140, meshes: [houseWallMesh], fade: true });
  detailFadeMats.push({ mat: houseRoofMesh.material, near: 85, far: 140, meshes: [houseRoofMesh], fade: true });
}

function setHouseMatrix(i, scale) {
  const hd = houseData[i];
  if (!hd) return;
  _q.setFromAxisAngle(_up, hd.rot);
  if (scale <= 0.01) {
    _s.setScalar(0); _v.set(0, -10, 0); _m.compose(_v, _q, _s);
    houseWallMesh.setMatrixAt(i, _m);
    houseRoofMesh.setMatrixAt(i, _m);
  } else {
    _s.set(hd.w * scale, hd.h * scale, hd.d * scale);
    _v.set(hd.x, hd.y + (hd.h * scale) / 2, hd.z);
    _m.compose(_v, _q, _s);
    houseWallMesh.setMatrixAt(i, _m);
    _s.set((hd.w * 1.08 / 0.866) * scale, (hd.roofH / 0.75) * scale, hd.d * 1.08 * scale);
    _v.set(hd.x, hd.y + hd.h * scale + (hd.roofH * scale) / 3, hd.z);
    _m.compose(_v, _q, _s);
    houseRoofMesh.setMatrixAt(i, _m);
  }
  houseWallMesh.instanceMatrix.needsUpdate = true;
  houseRoofMesh.instanceMatrix.needsUpdate = true;
}

function spawnVillageCluster(cx, cz, core, angle) {
  // Round 20: slightly smaller, tighter clusters (less lane/gap)
  // so a village is one contiguous mass, not scattered boxes.
  const across = rand(0.08, 0.16);
  const rows = Math.random() < 0.45 ? 3 : 2;
  const perRow = 3 + Math.floor(Math.random() * 3); // 3-5
  const lane = across * 0.11;
  const rowDepth = (across - lane * (rows - 1)) / rows;
  const houseW = (across / perRow) * rand(0.86, 0.96);
  const clusterWall = pick(WALL_TINTS); // one family per village
  const clusterRoof = pick(ROOF_TINTS);
  const maxTotalH = core ? rand(0.009, 0.019) : rand(0.004, 0.009);
  const cosA = Math.cos(angle), sinA = Math.sin(angle);
  const indices = [];
  for (let rI = 0; rI < rows; rI++) {
    const localZ = -across / 2 + rowDepth / 2 + rI * (rowDepth + lane);
    for (let cI = 0; cI < perRow; cI++) {
      if (houseCount >= HOUSE_MAX) break;
      if (Math.random() < 0.07) continue; // gaps in the row
      const localX = -across / 2 + (across / perRow) * (cI + 0.5) + rand(-0.004, 0.004);
      const x = cx + localX * cosA - localZ * sinA;
      const z = cz + localX * sinA + localZ * cosA;
      const y = groundY(x, z);
      if (y <= LAND_Y) continue;
      const totalH = maxTotalH * rand(0.72, 1);
      const roofH = totalH * rand(0.3, 0.42);
      const i = houseCount++;
      // Sink by local slope so downhill corners never float and
      // the box beds into the hillside instead of perching on it.
      const sink = 0.003 + groundSlope(x, z) * houseW * 0.45;
      houseData[i] = {
        x, z, y: y - sink, w: houseW, d: rowDepth * rand(0.88, 1),
        h: totalH - roofH, roofH, rot: angle + rand(-0.05, 0.05), alive: true
      };
      _c.setHex(clusterWall).offsetHSL(0, 0, rand(-0.035, 0.035));
      houseWallMesh.setColorAt(i, _c);
      _c.setHex(clusterRoof).offsetHSL(rand(-0.008, 0.008), 0, rand(-0.04, 0.04));
      houseRoofMesh.setColorAt(i, _c);
      setHouseMatrix(i, 1);
      indices.push(i);
      sceneryCounts.houses++;
    }
  }
  if (!indices.length) return;
  const cluster = { x: cx, z: cz, y: groundY(cx, cz), core, alive: true, houseIndices: indices };
  const ci = villageClusters.length;
  villageClusters.push(cluster);
  sceneryCounts.villages++;
  if (core) {
    scenery.push({
      type: 'building', parts: [], worldX: cx, worldZ: cz, alive: true,
      villageIndex: ci, height: maxTotalH
    });
  }
}

function placeVillages() {
  for (const st of SETTLEMENTS) {
    const core = Math.hypot(st.cx, st.cz) < 16;
    // Round 20 lowland gate: percentile 0.7 put villages up the
    // Lantau / Tai Mo Shan / Sai Kung slopes. The cap is now the
    // disc's lower half (core also an absolute 0.36 u ceiling —
    // HK villages sit in valley/coastal pockets, not on ridges);
    // regional discs keep a relative cap (their plateau heights
    // are legitimately high). Slope + cluster-noise gates below
    // do the rest; attempts rise so counts are preserved by
    // relocating into flat pockets, not by deleting villages.
    const capH = Math.max(0.16, percentile(sampleLandHeights(st.cx, st.cz, st.r, st.r), core ? 0.48 : 0.55));
    const angle = Math.random() * Math.PI;
    let placed = 0;
    for (let attempt = 0; attempt < st.n * 240 && placed < st.n; attempt++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * st.r;
      const x = st.cx + Math.cos(a) * rr;
      const z = st.cz + Math.sin(a) * rr;
      const y = groundY(x, z);
      if (y <= LAND_Y || y > capH) continue;
      if (core && y > 0.36) continue;
      // Gather into settlement pockets (valley floors / coast)
      // instead of a uniform sprinkle over the whole disc.
      const cl = clusterNoise(x, z, core ? 0.9 : 2.4);
      if (Math.random() > 0.22 + 0.78 * sstep(0.32, 0.74, cl)) continue;
      const slope = groundSlope(x, z, core ? 0.12 : 0.35);
      if (slope > (core ? 0.30 : 0.20)) continue; // no hillside perch
      if (slope > (core ? 0.18 : 0.12) && Math.random() > 0.35) continue;
      if (Math.abs(x) < 6.5 && z > 1.6 && z < 4.8) continue; // HK skyline strips
      if (Math.abs(x) < 5 && z > -6.4 && z < 0.1) continue;
      let ok = true;
      for (const vc of villageClusters) {
        const dx = vc.x - x, dz = vc.z - z;
        if (dx * dx + dz * dz < 0.24 * 0.24) { ok = false; break; }
      }
      if (!ok) continue;
      spawnVillageCluster(x, z, core, angle + rand(-0.35, 0.35));
      placed++;
    }
    sceneryCounts.housesByCluster[`${st.cx},${st.cz}`] = placed;
  }
  finishInstanced(houseWallMesh, houseCount);
  finishInstanced(houseRoofMesh, houseCount);
}

// ---------- farms / fields / ponds (terrain-conforming merged) ----------
// Each field system (0.14-0.38 u across) is subdivided strips/parcels
// built in world space; every vertex sits on meshGroundHeight + a
// 0.002-0.006 u lift, so fields drape slopes instead of floating as
// cards. Hedgerow + irrigation lines are a separate merged mesh that
// fades at distance. Ponds are irregular conforming polygons.
const farmGroup = new THREE.Group();
farmGroup.name = 'asset-farms';
sceneryGroup.add(farmGroup);
// Round 20: round-18/19 crop hues (yellow-green / teal paddy /
// ploughed brown, randomly per strip) were the colourful
// rectangular confetti on the hills. Colours are now desaturated
// olive/sage/earth tones near the satellite's own farmland, each
// SYSTEM picks one base colour and its parcels vary only slightly
// (below), and the whole patch is alpha-feathered into the
// terrain — agriculture reads as a muted tonal patch, not a
// checkerboard of saturated rectangles.
const CROP_COLOURS = [0x7d8a5c, 0x66784e, 0x77624e, 0x6d8478, 0x8a845f, 0x5c7048, 0x7f6d55, 0x75825a, 0x6a7d58];
const POND_COLOURS = [0x5f747c, 0x667e78, 0x55686f, 0x6e858a];

function makeGeomBuilder() {
  return { pos: [], col: [], alp: [], idx: [], n: 0 };
}
function builderVertex(b, x, y, z, color, jitter, alpha = 1) {
  b.pos.push(x, y, z);
  const j = 1 + (Math.random() - 0.5) * jitter;
  b.col.push(Math.min(1, color.r * j), Math.min(1, color.g * j), Math.min(1, color.b * j));
  b.alp.push(alpha);
  return b.n++;
}
// Subdivided quad patch draped on the terrain mesh. Corners are
// world XZ; lift is height above the mesh surface.
// opts.alpha: patch opacity (satellite shows through).
// opts.feather {l,r,b,t}: which sides are the OUTER edge of a
// field system — alpha falls to 30% there so the rectangle
// dissolves into the terrain instead of ending in a hard line.
function drapeQuad(b, x00, z00, x10, z10, x01, z01, x11, z11, segX, segZ, lift, color, opts = {}) {
  const baseAlpha = opts.alpha ?? 1;
  const fe = opts.feather || {};
  const base = b.n;
  for (let j = 0; j <= segZ; j++) {
    for (let i = 0; i <= segX; i++) {
      const u = i / segX, v = j / segZ;
      const x = (x00 * (1 - u) + x10 * u) * (1 - v) + (x01 * (1 - u) + x11 * u) * v;
      const z = (z00 * (1 - u) + z10 * u) * (1 - v) + (z01 * (1 - u) + z11 * u) * v;
      let edge = 1;
      if (fe.l) edge = Math.min(edge, u);
      if (fe.r) edge = Math.min(edge, 1 - u);
      if (fe.b) edge = Math.min(edge, v);
      if (fe.t) edge = Math.min(edge, 1 - v);
      const alpha = baseAlpha * (0.30 + 0.70 * sstep(0, 0.34, edge));
      builderVertex(b, x, groundY(x, z) + lift, z, color, 0.05, alpha);
    }
  }
  for (let j = 0; j < segZ; j++) {
    for (let i = 0; i < segX; i++) {
      const a = base + j * (segX + 1) + i;
      const c = a + segX + 1;
      b.idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
}
function builderMesh(b, material, name) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  geom.setAttribute('aAlpha', new THREE.Float32BufferAttribute(b.alp, 1));
  geom.setIndex(b.idx);
  geom.computeVertexNormals();
  const mesh = new THREE.Mesh(geom, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.receiveShadow = false; // round 23: see district tint note
  sceneryCounts.drawCallsApprox += 1;
  return mesh;
}

// Vertex-alpha material for the draped farm meshes (same shader
// injection as the district tint): diffuse alpha *= aAlpha, and
// material.opacity still applies on top for the distance LOD.
function farmAlphaMaterial(params) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, transparent: true, depthWrite: false, ...params
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute float aAlpha;\nvarying float vAlpha;\n' +
      shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n vAlpha = aAlpha;');
    shader.fragmentShader = 'varying float vAlpha;\n' + shader.fragmentShader
      .replace('#include <color_fragment>',
        '#include <color_fragment>\n diffuseColor.a *= vAlpha;');
  };
  mat.customProgramCacheKey = () => 'scenery-farm-alpha';
  return mat;
}

function placeFarmland() {
  const fields = makeGeomBuilder();
  const hedges = makeGeomBuilder();
  const ponds = makeGeomBuilder();
  // Round 20: lower height percentiles + per-box cluster cell.
  // Fields belong in lowland belts (Pearl Delta, NT valley
  // floors, Taiwan west plain), not draped over foothills.
  const boxes = [
    { x0: -140, x1: -18, z0: -90, z1: 55, target: 430, pct: 0.34, nc: 6 }, // Guangdong lowlands
    { x0: -60, x1: -10, z0: -5, z1: 30, target: 150, pct: 0.26, nc: 4 }, // Pearl Delta ponds/fields
    { x0: -10, x1: 10, z0: -13, z1: -3, target: 70, pct: 0.38, nc: 1.2, core: true }, // New Territories
    { x0: 243, x1: 260, z0: -80, z1: -40, target: 80, pct: 0.30, nc: 2.5 } // Taiwan west plain
  ];
  // Coarse village grid: fields cluster near settlements (real
  // agriculture does), which also keeps them off empty hillsides.
  const villageCells = new Set();
  for (const vc of villageClusters) {
    villageCells.add(`${Math.floor(vc.x)},${Math.floor(vc.z)}`);
  }
  const nearVillage = (x, z) => {
    const cx = Math.floor(x), cz = Math.floor(z);
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        if (villageCells.has(`${cx + a},${cz + b}`)) return true;
      }
    }
    return false;
  };
  const placedAt = [];
  let systems = 0, strips = 0, pondCount = 0;
  const col = new THREE.Color();
  for (const box of boxes) {
    const capH = percentile(sampleLandHeights(
      (box.x0 + box.x1) / 2, (box.z0 + box.z1) / 2,
      (box.x1 - box.x0) / 2, (box.z1 - box.z0) / 2), box.pct);
    let placed = 0;
    for (let attempt = 0; attempt < box.target * 340 && placed < box.target; attempt++) {
      const cx = rand(box.x0, box.x1);
      const cz = rand(box.z0, box.z1);
      const y = groundY(cx, cz);
      if (y <= LAND_Y || y > capH) continue;
      if (box.core && y > 0.30) continue; // NT fields stay in valley floors
      // Cluster into agricultural belts / near villages instead
      // of a uniform scatter over the whole box.
      const cl = clusterNoise(cx, cz, box.nc);
      const accept = 0.14 + 0.86 * sstep(0.34, 0.74, cl);
      if (Math.random() > accept && !nearVillage(cx, cz)) continue;
      // Slope gate: a draped rectangle on a steep hillside is
      // exactly the confetti read; flat lowland only.
      const slope = groundSlope(cx, cz, box.core ? 0.12 : 0.35);
      if (slope > (box.core ? 0.16 : 0.13)) continue;
      if (Math.abs(cx) < 6.8 && cz > -6.5 && cz < 4.9) continue; // HK urban zones
      if (Math.hypot(cx + 6.4, cz + 6) < 1.4 || Math.hypot(cx - 0.2, cz + 7.9) < 1.4 ||
          Math.hypot(cx - 5, cz + 9) < 1.4) continue; // NT new towns
      let ok = true;
      for (const p of placedAt) {
        const dx = p.x - cx, dz = p.z - cz;
        if (dx * dx + dz * dz < 0.34 * 0.34) { ok = false; break; } // belts can nearly touch
      }
      if (!ok) continue;
      for (const vc of villageClusters) {
        const dx = vc.x - cx, dz = vc.z - cz;
        if (dx * dx + dz * dz < 0.26 * 0.26) { ok = false; break; }
      }
      if (!ok) continue;
      placedAt.push({ x: cx, z: cz });
      placed++; systems++;
      const across = rand(0.13, 0.31);
      const depth = across * rand(0.55, 1);
      const systemCol = new THREE.Color(pick(CROP_COLOURS));
      const systemAlpha = rand(0.66, 0.80); // satellite always shows through
      const ang = Math.random() * Math.PI;
      const cosA = Math.cos(ang), sinA = Math.sin(ang);
      const toWorld = (lx, lz) => [cx + lx * cosA - lz * sinA, cz + lx * sinA + lz * cosA];
      const cols = 3 + Math.floor(Math.random() * 4); // 3-6 strips
      const rows = 1 + Math.floor(Math.random() * 3); // 1-3 parcel rows
      const lift = rand(0.0025, 0.005);
      for (let ci = 0; ci < cols; ci++) {
        for (let ri = 0; ri < rows; ri++) {
          const gap = 0.0035;
          const lx0 = -across / 2 + (across / cols) * ci + gap;
          const lx1 = -across / 2 + (across / cols) * (ci + 1) - gap;
          const lz0 = -depth / 2 + (depth / rows) * ri + gap;
          const lz1 = -depth / 2 + (depth / rows) * (ri + 1) - gap;
          const [ax, az] = toWorld(lx0, lz0);
          const [bx, bz] = toWorld(lx1, lz0);
          const [cxp, czp] = toWorld(lx0, lz1);
          const [dxp, dzp] = toWorld(lx1, lz1);
          if (groundY(ax, az) <= LAND_Y || groundY(dxp, dzp) <= LAND_Y) continue;
          // Parcel colour = system colour with small lightness /
          // hue drift; only occasionally a neighbouring crop,
          // lerped halfway — no per-strip hue jumps.
          col.copy(systemCol).offsetHSL(rand(-0.012, 0.012), rand(-0.03, 0.03), rand(-0.045, 0.045));
          if (Math.random() < 0.22) col.lerp(new THREE.Color(pick(CROP_COLOURS)), 0.45);
          drapeQuad(fields, ax, az, bx, bz, cxp, czp, dxp, dzp, 3, 3, lift, col, {
            alpha: systemAlpha,
            feather: { l: ci === 0, r: ci === cols - 1, b: ri === 0, t: ri === rows - 1 }
          });
          strips++;
        }
      }
      // Hedgerow along the long edges + one irrigation line across.
      col.setHex(0x4a5a42); // round 20: softer hedgerow (was near-black outline)
      for (const lz of [-depth / 2, depth / 2]) {
        const [ax, az] = toWorld(-across / 2, lz - 0.006);
        const [bx, bz] = toWorld(across / 2, lz - 0.006);
        const [cxp, czp] = toWorld(-across / 2, lz + 0.006);
        const [dxp, dzp] = toWorld(across / 2, lz + 0.006);
        drapeQuad(hedges, ax, az, bx, bz, cxp, czp, dxp, dzp, 4, 1, 0.006, col, { alpha: 0.5 });
      }
      col.setHex(0x6d7f82);
      {
        const [ax, az] = toWorld(-across / 2, -0.0025);
        const [bx, bz] = toWorld(across / 2, -0.0025);
        const [cxp, czp] = toWorld(-across / 2, 0.0025);
        const [dxp, dzp] = toWorld(across / 2, 0.0025);
        drapeQuad(hedges, ax, az, bx, bz, cxp, czp, dxp, dzp, 4, 1, 0.004, col, { alpha: 0.45 });
      }
      // Irregular pond inside ~35% of systems: jittered polygon fan,
      // centre + ring, every vertex draped on the mesh.
      if (Math.random() < 0.35) {
        const pr = across * rand(0.16, 0.28);
        const [pcx, pcz] = toWorld(rand(-across / 4, across / 4), rand(-depth / 4, depth / 4));
        if (groundY(pcx, pcz) > LAND_Y) {
          col.setHex(pick(POND_COLOURS));
          const centreIdx = builderVertex(ponds, pcx, groundY(pcx, pcz) + 0.0045, pcz, col, 0.04, 0.88);
          const ring = [];
          const nSeg = 9;
          for (let i = 0; i < nSeg; i++) {
            const a = (i / nSeg) * Math.PI * 2;
            const rr = pr * rand(0.65, 1.15);
            const x = pcx + Math.cos(a) * rr;
            const z = pcz + Math.sin(a) * rr * 0.75;
            ring.push(builderVertex(ponds, x, groundY(x, z) + 0.0045, z, col, 0.04, 0.38)); // feathered shore
          }
          for (let i = 0; i < nSeg; i++) {
            ponds.idx.push(centreIdx, ring[(i + 1) % nSeg], ring[i]);
          }
          pondCount++;
        }
      }
    }
  }
  const fieldMat = farmAlphaMaterial({ roughness: 0.96 });
  const fieldMesh = builderMesh(fields, fieldMat, 'asset-farms-fields');
  const hedgeMat = farmAlphaMaterial({ roughness: 0.95 });
  const hedgeMesh = builderMesh(hedges, hedgeMat, 'asset-farms-hedgerows');
  const pondMat = farmAlphaMaterial({ roughness: 0.35, metalness: 0.08 });
  const pondMesh = builderMesh(ponds, pondMat, 'asset-farms-ponds');
  fieldMesh.renderOrder = 2; // over district tint (1), under nothing opaque
  hedgeMesh.renderOrder = 2;
  pondMesh.renderOrder = 3;
  farmGroup.add(fieldMesh, hedgeMesh, pondMesh);
  // Round 20 distance LOD (fields/ponds had none): hedgerow lines
  // go first, then the patches themselves fade 95 -> 165 u so
  // Default keeps only a tonal hint and Region is pure satellite.
  detailFadeMats.push({ mat: hedgeMat, near: 70, far: 130, meshes: [hedgeMesh] });
  detailFadeMats.push({ mat: fieldMat, near: 95, far: 165, meshes: [fieldMesh] });
  detailFadeMats.push({ mat: pondMat, near: 95, far: 165, meshes: [pondMesh] });
  sceneryCounts.farms = systems;
  sceneryCounts.farmsByType = { systems, strips, ponds: pondCount };
}

// ---------- groves (merged irregular canopy masses) ----------
// One instance = a grove, not a tree: 5-7 noise-displaced flattened
// icosahedron blobs merged into one geometry (unit diameter/height),
// vertex-coloured, speckle-textured, flat-shaded. Core groves use
// detail-1 blobs, regional detail-0. A merged trunk cluster is a
// separate instanced mesh that fades out beyond ~80 u (trunks are
// sub-pixel past that; the canopy mass carries the read).
const GROVE_CORE_MAX = 1500; // round 22: denser core canopy on the hills
const GROVE_REG_MAX = 2100;
const TREE_KINDS = ['broadleaf', 'conifer', 'palm', 'willow', 'umbrella', 'bamboo'];
const groveGroup = new THREE.Group();
groveGroup.name = 'asset-groves';
sceneryGroup.add(groveGroup);
let groveCoreMesh = null, groveRegMesh = null, trunkMesh = null;
const treeData = []; // {x,z,y,w,h,core,kind,kindIndex,alive,growT,rot}
let treeCount = 0;
let groveCoreCount = 0, groveRegCount = 0;
const trunkMat = new THREE.MeshStandardMaterial({
  color: 0x5a4636, roughness: 0.95 // opaque until fading (round 23)
});

function hashNoise(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

function makeCanopyGeometry(detail, seed, nBlobs = 6) {
  const blobs = [];
  const greens = [0x47683c, 0x3c5e34, 0x526f42, 0x436236, 0x5a7446, 0x37542e]; // round 20: desaturated
  for (let i = 0; i < nBlobs; i++) {
    const a = (i / nBlobs) * Math.PI * 2 + seed;
    const ringR = i === 0 ? 0 : rand(0.18, 0.3);
    const bx = Math.cos(a) * ringR;
    const bz = Math.sin(a) * ringR;
    const by = i === 0 ? 0.62 : rand(0.38, 0.58);
    const br = i === 0 ? 0.34 : rand(0.22, 0.3);
    const geom = new THREE.IcosahedronGeometry(br, detail);
    const pos = geom.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    const base = new THREE.Color(greens[i % greens.length]);
    for (let v = 0; v < pos.count; v++) {
      let x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      // Displacement keyed on rounded position so duplicated vertices
      // of the non-indexed polyhedron move together (no cracks).
      const n = 0.76 + hashNoise( // round 21: more irregular silhouette
        Math.round((x + bx) * 40) + seed * 10,
        Math.round((y + by) * 40),
        Math.round((z + bz) * 40)) * 0.48;
      x *= n; z *= n; y *= n * 0.72; // flattened canopy mass
      pos.setXYZ(v, x + bx, y + by, z + bz);
      const shade = 0.70 + hashNoise(v, i, seed) * 0.55; // round 21: stronger facet variation
      colors[v * 3] = Math.min(1, base.r * shade * 1.10);
      colors[v * 3 + 1] = Math.min(1, base.g * shade * 1.10);
      colors[v * 3 + 2] = Math.min(1, base.b * shade * 1.10);
    }
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeVertexNormals();
    blobs.push(geom);
  }
  const merged = mergeGeometries(blobs);
  // Normalise to unit footprint/height (y 0..1) for instance scaling.
  merged.computeBoundingBox();
  const bb = merged.boundingBox;
  const sx = 1 / Math.max(0.001, bb.max.x - bb.min.x);
  const sy = 1 / Math.max(0.001, bb.max.y - bb.min.y);
  const sz = 1 / Math.max(0.001, bb.max.z - bb.min.z);
  merged.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  merged.scale(sx, sy, sz);
  return merged;
}

function makeTrunkGeometry() {
  const parts = [];
  for (const [ox, oz, tilt] of [[0, 0, 0.04], [0.16, 0.08, -0.09], [-0.14, 0.1, 0.11], [0.05, -0.15, -0.05]]) {
    const t = new THREE.CylinderGeometry(0.016, 0.03, 0.5, 5);
    t.rotateZ(tilt);
    t.translate(ox, 0.25, oz);
    parts.push(t);
  }
  return mergeGeometries(parts);
}

function makeGroveInstances() {
  const canopyMat = new THREE.MeshStandardMaterial({
    vertexColors: true, map: canopyTex, roughness: 0.95, flatShading: true // opaque until fading (round 23)
  });
  // Round 23: detail-1 blobs were 80 tris each (~400/instance,
  // ~480k tris over the core groves, drawn again into the shadow
  // map). Detail-0 with one extra blob is ~120/instance; the
  // flat-shaded speckle read is unchanged at harbour range, and
  // canopy shadows inside a 44 u shadow camera were sub-texel
  // mush, so groves no longer cast.
  groveCoreMesh = new THREE.InstancedMesh(makeCanopyGeometry(0, 1.7, 6), canopyMat, GROVE_CORE_MAX);
  groveCoreMesh.name = 'asset-groves-core';
  hideInstances(groveCoreMesh, GROVE_CORE_MAX);
  groveCoreMesh.castShadow = false;
  setInstancedBounds(groveCoreMesh, 0, 0.5, 0, 20);
  groveRegMesh = new THREE.InstancedMesh(makeCanopyGeometry(0, 4.3), canopyMat, GROVE_REG_MAX);
  groveRegMesh.name = 'asset-groves-regional';
  hideInstances(groveRegMesh, GROVE_REG_MAX);
  trunkMesh = new THREE.InstancedMesh(makeTrunkGeometry(), trunkMat, GROVE_CORE_MAX);
  trunkMesh.name = 'asset-groves-trunks';
  hideInstances(trunkMesh, GROVE_CORE_MAX);
  setInstancedBounds(trunkMesh, 0, 0.5, 0, 20);
  groveGroup.add(groveCoreMesh, groveRegMesh, trunkMesh);
  detailFadeMats.push({ mat: trunkMat, near: 30, far: 55, meshes: [trunkMesh], fade: true });
  // Round 20: canopy masses fade 175 -> 255 u (full at Default,
  // gone at Region where they are dark speckle on the satellite).
  detailFadeMats.push({ mat: canopyMat, near: 175, far: 255, meshes: [groveCoreMesh, groveRegMesh], fade: true });
}

function setTreeMatrix(i, scale) {
  const t = treeData[i];
  if (!t) return;
  _q.setFromAxisAngle(_up, t.rot);
  const mesh = t.core ? groveCoreMesh : groveRegMesh;
  if (scale <= 0.01) {
    _s.setScalar(0); _v.set(0, -10, 0); _m.compose(_v, _q, _s);
    mesh.setMatrixAt(t.kindIndex, _m);
    if (t.core) trunkMesh.setMatrixAt(t.kindIndex, _m);
  } else {
    _s.set(t.w * scale, t.h * scale, t.w * t.depth * scale);
    _v.set(t.x, t.y, t.z);
    _m.compose(_v, _q, _s);
    mesh.setMatrixAt(t.kindIndex, _m);
    if (t.core) {
      _s.set(t.w * scale, t.h * scale, t.w * t.depth * scale);
      _m.compose(_v, _q, _s);
      trunkMesh.setMatrixAt(t.kindIndex, _m);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (t.core) trunkMesh.instanceMatrix.needsUpdate = true;
}

function pickTreeKind(h) {
  if (h > 0.38) return Math.random() < 0.8 ? 'conifer' : 'umbrella';
  if (h < 0.16) return Math.random() < 0.55 ? 'palm' : 'willow';
  const r = Math.random();
  return r < 0.62 ? 'broadleaf' : r < 0.82 ? 'bamboo' : 'umbrella';
}

function isValidTreeSpot(wx, wz, maxH = 1.2) {
  const y = groundY(wx, wz);
  if (y <= LAND_Y || y > maxH) return false;
  if (Math.abs(wx) < 6.8 && wz > 1.6 && wz < 4.9) return false; // HK Island urban strip
  if (Math.abs(wx) < 5.2 && wz > -6.5 && wz < 0.1) return false; // Kowloon urban strip
  for (const vc of villageClusters) {
    const dx = vc.x - wx, dz = vc.z - wz;
    if (dx * dx + dz * dz < 0.1 * 0.1) return false;
  }
  return true;
}

export function spawnTree(wx, wz, withGrowth, kindHint) {
  const core = Math.abs(wx) < 16 && Math.abs(wz) < 16;
  if (core && groveCoreCount >= GROVE_CORE_MAX) return;
  if (!core && groveRegCount >= GROVE_REG_MAX) return;
  const kind = (kindHint && TREE_KINDS.includes(kindHint))
    ? kindHint : pickTreeKind(groundY(wx, wz));
  const kindIndex = core ? groveCoreCount++ : groveRegCount++;
  const i = treeCount++;
  const w = core ? rand(0.10, 0.26) : rand(0.08, 0.20);
  const h = core ? rand(0.018, 0.040) : rand(0.006, 0.015); // round 21: core canopy mass taller
  treeData[i] = {
    x: wx, z: wz, y: groundY(wx, wz) - 0.004, w, h,
    depth: rand(0.75, 1.0), core, kind, kindIndex,
    alive: true, growT: withGrowth ? 0 : 1, rot: Math.random() * Math.PI * 2
  };
  const mesh = core ? groveCoreMesh : groveRegMesh;
  // Near-white tint variation over the baked vertex greens.
  const tint = rand(0.80, 1.0); // round 20: never brighter than the hill
  _c.setRGB(tint * rand(0.92, 1), tint, tint * rand(0.88, 0.98));
  mesh.setColorAt(kindIndex, _c);
  mesh.instanceColor.needsUpdate = true;
  setTreeMatrix(i, withGrowth ? 0.01 : 1);
  scenery.push({ type: 'tree', parts: [], worldX: wx, worldZ: wz, alive: true, treeIndex: i });
  sceneryCounts.trees[kind]++;
  sceneryCounts.trees.total++;
  if (core) sceneryCounts.groves.core++; else sceneryCounts.groves.regional++;
  if (withGrowth) growingTrees.push({ treeIndex: i, age: 0, maxAge: 0.7 });
}

// Scatter groves in a box; thresholds fitted to the box's own height
// distribution. A spatial hash keeps canopy masses from stacking on
// one spot while still allowing forest overlap at the edges.
function scatterTreesInBox(x0, x1, z0, z1, target, attempts, onlyLowland, regionName) {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const hs = sampleLandHeights(cx, cz, (x1 - x0) / 2, (z1 - z0) / 2);
  const capH = percentile(hs, onlyLowland ? 0.2 : 0.94);
  const palmH = percentile(hs, 0.12);
  const coniferH = percentile(hs, 0.68);
  const spacing = (Math.abs(cx) < 16 && Math.abs(cz) < 16) ? 0.17 : 0.13;
  const hash = new Map();
  const cell = spacing;
  let placed = 0;
  for (let attempt = 0; attempt < attempts && placed < target; attempt++) {
    const wx = rand(x0, x1);
    const wz = rand(z0, z1);
    if (!isValidTreeSpot(wx, wz, capH)) continue;
    const hx = Math.floor(wx / cell), hz = Math.floor(wz / cell);
    let ok = true;
    for (let a = -1; a <= 1 && ok; a++) {
      for (let b = -1; b <= 1 && ok; b++) {
        const pts = hash.get(`${hx + a},${hz + b}`);
        if (!pts) continue;
        for (const p of pts) {
          const dx = p[0] - wx, dz = p[1] - wz;
          if (dx * dx + dz * dz < spacing * spacing) { ok = false; break; }
        }
      }
    }
    if (!ok) continue;
    const key = `${hx},${hz}`;
    if (!hash.has(key)) hash.set(key, []);
    hash.get(key).push([wx, wz]);
    const h = groundY(wx, wz);
    let kindHint;
    if (onlyLowland) kindHint = 'palm';
    else if (h <= palmH) kindHint = Math.random() < 0.55 ? 'palm' : 'willow';
    else if (h >= coniferH) kindHint = Math.random() < 0.85 ? 'conifer' : 'umbrella';
    else {
      const roll = Math.random();
      kindHint = roll < 0.62 ? 'broadleaf' : roll < 0.82 ? 'bamboo' : 'umbrella';
    }
    const before = treeCount;
    spawnTree(wx, wz, false, kindHint);
    if (treeCount > before) placed++;
  }
  sceneryCounts.treesByRegion[regionName] = (sceneryCounts.treesByRegion[regionName] || 0) + placed;
  return placed;
}

// ---------- night points (beacons + city-light texture) ----------
// Emissive is windows/lights only. These Points are the far-LOD
// night read (urban texture from Default/Region); opacity follows
// night factor + storm mood in updateScenery. No per-frame work.
let beaconMat = null, cityLightMat = null;
let beaconPoints = null, cityLightPoints = null; // round 24: skip draws at opacity 0
function makePoints(positions, color, size, name) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color, size, sizeAttenuation: false, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending
  });
  const points = new THREE.Points(geom, mat);
  points.name = name;
  points.frustumCulled = false;
  sceneryGroup.add(points);
  sceneryCounts.drawCallsApprox += 1;
  return { mat, points };
}

let _seasonHud = null; // lazy: static import would cycle scenery->seasons->sky->enemies->scenery
export function setupScenery() {
  import('./seasons.js')
    .then((m) => { _seasonHud = m.getSeasonHudState(); })
    .catch(() => { _seasonHud = null; });
  makeGroveInstances();
  makeVillageInstances();
  placeSkyline(); // HK blocks + ICC/IFC
  placeDistantSkylines(); // regional cities + Taipei 101
  placeDistrictTints(); // urban ground patches (Default/Region read)
  placeHillRelief(); // round 21: slope/curvature hill texture, HK core
  placeVillages();
  placeFarmland();
  // Groves last so they avoid village clusters. Denser than the old
  // 610 lollipop trees because each instance is now a canopy mass
  // that textures the land instead of standing as a toy.
  scatterTreesInBox(-14, 14, -14, 14, 1120, 42000, false, 'Hong Kong / NT'); // round 22: 880 -> 1120, hills textured at HK range
  scatterTreesInBox(-150, -15, -95, 50, 1150, 40000, false, 'Guangdong forests');
  scatterTreesInBox(243, 263, -95, -40, 420, 14000, false, 'Taiwan slopes');
  scatterTreesInBox(-14, 14, -14, 14, 90, 6000, true, 'HK coast palms');
  scatterTreesInBox(-150, -10, -90, 55, 160, 11000, true, 'Guangdong coast palms');
  scatterTreesInBox(243, 263, -95, -40, 60, 5000, true, 'Taiwan coast palms');
  finishInstanced(groveCoreMesh, groveCoreCount);
  finishInstanced(groveRegMesh, groveRegCount);
  finishInstanced(trunkMesh, groveCoreCount);
  // Round 18: points, not balls (1.7 / 1.35 px, was 2 / 1.6).
  ({ mat: beaconMat, points: beaconPoints } =
    makePoints(beaconPositions, 0xff5566, 1.7, 'asset-hk-beacons'));
  ({ mat: cityLightMat, points: cityLightPoints } =
    makePoints(cityLightPositions, 0xffd9a0, 1.35, 'asset-city-lights'));
}

// LOD fade + night emissive. Camera distance is the only input;
// detail layers fade before they become confetti, massing stays.
let _lodTimer = 1; // force first update
let _lodDist = -1; // last distance the LOD pass ran at (round 23)
let _closePerf = false; // close-range pixel cap state (hysteresis)
export function updateScenery(dt) {
  for (let i = growingTrees.length - 1; i >= 0; i--) {
    const gt = growingTrees[i];
    gt.age += dt;
    const t = Math.min(1, gt.age / gt.maxAge);
    const scale = (1 - Math.pow(1 - t, 3)) + Math.sin(t * Math.PI * 2) * (1 - t) * 0.15;
    if (treeData[gt.treeIndex]) setTreeMatrix(gt.treeIndex, Math.max(0.01, scale));
    if (t >= 1) {
      if (treeData[gt.treeIndex]) setTreeMatrix(gt.treeIndex, 1);
      growingTrees.splice(i, 1);
    }
  }
  _lodTimer += dt;
  const dist = camera.position.distanceTo(controls.target);
  // Round 23: also re-run when the camera distance moved — frozen
  // ?shot= mode passes dt 0 forever, so a timer-only gate kept
  // whatever fades the pre-snap Default view had (the hk shot
  // rendered roofs/houses/hills semi-transparent, extra overdraw).
  if (_lodTimer < 0.2 && Math.abs(dist - _lodDist) < 2) return;
  _lodTimer = 0;
  _lodDist = dist;
  // Close grazing views are fill-bound (round 23 hang): cap the
  // pixel ratio there, restore it for Default/Region. Hysteresis
  // so the intro pull-back resizes once, not per frame.
  if (!_closePerf && dist < 12) { _closePerf = true; applyCloseRangePixelCap(true); }
  else if (_closePerf && dist > 16) { _closePerf = false; applyCloseRangePixelCap(false); }
  const closeSafe = _closePerf && HK_PERF_MODE === 'full';
  for (const d of detailFadeMats) {
    const f = clamp((d.far - dist) / Math.max(1, d.far - d.near), 0, 1);
    d.mat.opacity = f;
    // Fade-only materials are opaque at full strength (early-z,
    // no transparent-pass blending/sorting); vertex-alpha drapes
    // (hill/fields/ponds) stay transparent at every distance.
    if (d.fade) d.mat.transparent = f < 0.995;
    const vis = f > 0.02;
    for (const mesh of d.meshes) mesh.visible = vis;
  }
  // Round 24 close safe mode: hide off-screen / sub-pixel systems
  // (see header). Applied AFTER the detailFade loop so it wins
  // over fade visibility; restored automatically when far.
  if (groveRegMesh) groveRegMesh.visible = !closeSafe;
  if (trunkMesh) trunkMesh.visible = !closeSafe && dist < 55;
  farmGroup.visible = !closeSafe;
  villageGroup.visible = !closeSafe;
  if (districtMesh) districtMesh.visible = !closeSafe;
  if (hkTowerMesh) {
    hkTowerMesh.castShadow = !closeSafe;
    hkTowerMesh.receiveShadow = !closeSafe;
  }
  if (hkPodiumMesh) hkPodiumMesh.receiveShadow = !closeSafe;
  const nightF = (_seasonHud && _seasonHud.nightF) || 0;
  const glow = clamp(0.05 + nightF * 0.85 + state.stormMood * 0.2, 0.05, 1.0);
  for (const m of glowMats) m.emissiveIntensity = glow;
  if (districtMat) districtMat.emissiveIntensity = 0.015 + nightF * 0.06; // round 19: no glowing quilt
  if (beaconMat) beaconMat.opacity = clamp(0.2 + nightF * 0.6, 0, 0.8);
  if (cityLightMat) cityLightMat.opacity = clamp(nightF * 0.75 + state.stormMood * 0.12, 0, 0.85);
  if (beaconPoints) beaconPoints.visible = beaconMat.opacity > 0.01;
  if (cityLightPoints) cityLightPoints.visible = cityLightMat.opacity > 0.01;
}

export function updateTreeRegrowth(dt) {
  for (const ds of destroyedSpots) ds.age += dt;
  for (let i = destroyedSpots.length - 1; i >= 0; i--) {
    const ds = destroyedSpots[i];
    if (ds.age > REGROW_COOLDOWN + 10) { destroyedSpots.splice(i, 1); continue; }
    if (ds.age > REGROW_COOLDOWN && Math.random() < REGROW_CHANCE_PER_SEC * dt) {
      const jx = ds.x + (Math.random() - 0.5) * 0.5;
      const jz = ds.z + (Math.random() - 0.5) * 0.5;
      if (isValidTreeSpot(jx, jz)) {
        spawnTree(jx, jz, true);
        destroyedSpots.splice(i, 1);
      }
    }
  }
}

export function clearTreeRegrowth() {
  destroyedSpots.length = 0;
  growingTrees.length = 0;
}

/** Restore the city + forest after a game restart. */
export function resetScenery() {
  scenery.length = 0;
  destroyedSpots.length = 0;
  growingTrees.length = 0;
  for (let i = 0; i < hkData.length; i++) {
    const b = hkData[i];
    if (!b) continue;
    b.alive = true;
    setHKMatrix(i, 1);
    scenery.push({ type: 'building', parts: [], worldX: b.x, worldZ: b.z, alive: true, hkIndex: i, height: b.h });
  }
  for (const g of landmarkGroups) {
    g.visible = true;
    scenery.push({
      type: 'building', parts: [g], worldX: g.position.x, worldZ: g.position.z,
      alive: true, landmarkGroup: g, height: g.name === 'asset-hk-icc' ? 0.60 : 0.52
    });
  }
  for (let ci = 0; ci < villageClusters.length; ci++) {
    const vc = villageClusters[ci];
    if (!vc.core) continue;
    vc.alive = true;
    for (const hi of vc.houseIndices) {
      houseData[hi].alive = true;
      setHouseMatrix(hi, 1);
    }
    scenery.push({
      type: 'building', parts: [], worldX: vc.x, worldZ: vc.z, alive: true,
      villageIndex: ci, height: 0.015
    });
  }
  for (let i = 0; i < treeCount; i++) {
    const t = treeData[i];
    if (!t) continue;
    t.alive = true;
    setTreeMatrix(i, 1);
    scenery.push({ type: 'tree', parts: [], worldX: t.x, worldZ: t.z, alive: true, treeIndex: i });
  }
}

function spawnLeafBurst(x, y, z) {
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
    const sp = 0.4 + Math.random() * 0.8;
    const g = new THREE.SphereGeometry(0.016, 3, 3);
    const m = new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x5d7a48 : 0x4a6b3c, transparent: true, opacity: 1 });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    effects.push({ mesh, mat: m, life: 0.7, maxLife: 0.7, geom: g, _vx: Math.cos(a) * sp, _vz: Math.sin(a) * sp, _vy: 0.6 + Math.random() * 0.8, _burst: true });
  }
}

function hideSceneryEntry(s) {
  if (s.type === 'tree') {
    const rec = treeData[s.treeIndex];
    if (rec) { rec.alive = false; setTreeMatrix(s.treeIndex, 0.01); }
  } else if (s.hkIndex !== undefined) {
    const rec = hkData[s.hkIndex];
    if (rec) { rec.alive = false; setHKMatrix(s.hkIndex, 0.01); }
  } else if (s.villageIndex !== undefined) {
    const vc = villageClusters[s.villageIndex];
    if (vc) {
      vc.alive = false;
      for (const hi of vc.houseIndices) {
        houseData[hi].alive = false;
        setHouseMatrix(hi, 0.01);
      }
    }
  } else if (s.landmarkGroup) {
    s.landmarkGroup.visible = false;
  } else {
    for (const part of s.parts) part.visible = false;
  }
}

/** Destroy scenery within radius of a typhoon — buildings explode, groves fly.
 *  Effect spawns are capped per call: a storm crossing dense blocks
 *  destroys every instance in radius but only animates a sample. */
export function destroySceneryNear(wx, wz, radius) {
  const radiusSq = radius * radius;
  let treeHit = 0, buildingHit = 0, treeFx = 0, buildingFx = 0;
  for (let i = scenery.length - 1; i >= 0; i--) {
    const s = scenery[i];
    if (!s.alive) continue;
    const dx = s.worldX - wx;
    const dz = s.worldZ - wz;
    if (dx * dx + dz * dz >= radiusSq) continue;
    s.alive = false;
    if (s.type === 'tree') {
      treeHit++;
      destroyedSpots.push({ x: s.worldX, z: s.worldZ, age: 0 });
      const rec = treeData[s.treeIndex];
      const topY = rec ? rec.y + rec.h : 0.2;
      hideSceneryEntry(s);
      if (treeFx < 8) {
        treeFx++;
        spawnLeafBurst(s.worldX, topY, s.worldZ);
        for (let k = 0; k < 2; k++) {
          const g = k === 0
            ? new THREE.CylinderGeometry(0.008, 0.012, 0.07, 5)
            : new THREE.SphereGeometry(0.03, 4, 3);
          const m = new THREE.MeshBasicMaterial({ color: k === 0 ? 0x5d4037 : 0x2e5230, transparent: true, opacity: 1 });
          const mesh = new THREE.Mesh(g, m);
          mesh.position.set(s.worldX, topY, s.worldZ);
          scene.add(mesh);
          const a = Math.random() * Math.PI * 2;
          effects.push({ mesh, mat: m, life: 1.2, maxLife: 1.2, geom: g, _tornado: true, _spin: (Math.random() - 0.5) * 8, _upSpeed: 1 + Math.random() * 1.2, _vx: Math.cos(a) * 0.7, _vz: Math.sin(a) * 0.7 });
        }
      }
    } else {
      buildingHit++;
      hideSceneryEntry(s);
      if (buildingFx < 8) {
        buildingFx++;
        const baseY = Math.max(groundY(s.worldX, s.worldZ), 0.05);
        const flashR = clamp((s.height || 0.2) * 0.35, 0.05, 0.3);
        const flashG = new THREE.SphereGeometry(flashR, 8, 8);
        const flashM = new THREE.MeshBasicMaterial({ color: 0xff8a65, transparent: true, opacity: 0.85 });
        const flash = new THREE.Mesh(flashG, flashM);
        flash.position.set(s.worldX, baseY + (s.height || 0.2) * 0.5, s.worldZ);
        scene.add(flash);
        effects.push({ mesh: flash, mat: flashM, life: 0.4, maxLife: 0.4, geom: flashG, _explosionFlash: true });
        for (let k = 0; k < 6; k++) {
          const angle = (k / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
          const speed = 0.5 + Math.random() * 1.1;
          const dGeom = new THREE.BoxGeometry(0.018, 0.018, 0.018);
          const dMat = new THREE.MeshBasicMaterial({ color: k % 2 === 0 ? 0x90a4ae : 0x607d8b, transparent: true, opacity: 1 });
          const dMesh = new THREE.Mesh(dGeom, dMat);
          dMesh.position.set(s.worldX, baseY + 0.05 + Math.random() * 0.12, s.worldZ);
          scene.add(dMesh);
          effects.push({ mesh: dMesh, mat: dMat, life: 0.9, maxLife: 0.9, geom: dGeom, _vx: Math.cos(angle) * speed, _vz: Math.sin(angle) * speed, _vy: 0.7 + Math.random() * 1, _burst: true, _tumbleX: (Math.random() - 0.5) * 10, _tumbleY: (Math.random() - 0.5) * 10 });
        }
      }
    }
    scenery.splice(i, 1);
  }
  if (treeHit > 0) playTreeDestroySound();
  if (buildingHit > 0) playBuildingDestroySound();
}

/** Silently remove scenery at a position (placement clears the spot). */
export function removeSceneryAt(wx, wz) {
  for (let i = scenery.length - 1; i >= 0; i--) {
    const s = scenery[i];
    if (!s.alive || Math.hypot(s.worldX - wx, s.worldZ - wz) >= 0.6) continue;
    s.alive = false;
    hideSceneryEntry(s);
    scenery.splice(i, 1);
  }
}
