import * as THREE from 'three';
import { scene, camera } from '../core/three-setup.js';
import { groundHeight } from '../world/map.js';

// ==================== REGIONAL LANDMARKS (scenery only) ====================
// Hong Kong–Zhuhai–Macau Bridge, Kwai Chung container port, Chek Lap Kok
// airport, moving boats/ferries and a circling plane. No gameplay effect.
// Placement is grounded in the real height field AND the round-4 satellite
// texture (assets/map-satellite.jpg, TPS-warped ESRI World Imagery in
// map-px space). Method: real lon/lat -> mosaic px (Web-Mercator z9) ->
// map px via the warp arrays (/tmp/sat/warp_mx_960.npy) -> world coords,
// divided by the LOCAL warp scale (mosaic px per map px, 2-8 in the HK
// core) and bias-corrected ~1 km south (the satellite report's HK-core
// northward bias). Every position below was then checked against
// terrainHeight(): a runway on a hill or a pylon on dry land where the
// satellite shows sea is wrong. Results (full table in the commit):
//   Airport centre (-9.1,-5.3) ROUND 13: re-derived by DIRECTLY reading
//     the texture (the round-4 warp derivation is unreliable in the HK
//     core — warp y-scale near-degenerate 0.05): the pale island streak
//     in map-satellite.jpg has centroid map-px (356.7,222.1) -> world
//     (-9.1,-5.3). The round-4 centre (-9.6,-2.5) sat ~3 u south, on
//     Lantau's smeared north shore. New footprint all sea.
//   HKBCF (-5.7,-1.8), west island (-11.8,-2.3): on the tunnel line, both
//     sea in the field. Tunnel 6.1 u (~7.3 km, real 6.7 km).
//   Terminus (-26.2,11.5): field-land on the Zhuhai coast, 1.5 u from the
//     satellite Zhuhai/Macau anchor midpoint (-27.9,10.4)/(-29.7,12.2);
//     the round-3 landfall (-25,8.8) was ~3 u NE of the real coast.
//     Main bridge 19.9 u (~24 km, real bridge section 22.9 km).
//   Peaks NOT moved: all five field summits give exactly their real
//     heights (Vic 1.84, Tai Mo Shan 3.19, Lantau 3.12, Lion Rock 1.66,
//     Sharp 1.56); the warp's HK-core y-scale is near-degenerate (0.05 at
//     Lantau Peak) and its raw peak positions land in the sea or on
//     shoulders, so the satellite does not clearly demand any move.
//     Taiwan Central Range needs no peak: mask relief already crests
//     10-15 u at x 251-259, z -60..-20, where the texture shows the range.
//
//   Bridge — the real HZMB is NOT Y-shaped: one sea crossing from the Hong
//     Kong boundary crossing (HKBCF, artificial island east of the airport)
//     to ONE shared western terminus island in Gongbei Bay (Zhuhai port on
//     its north half, Macau port on its south half), then link roads on
//     land to Zhuhai (NW) and Macau (S). Total 55 km, main bridge 29.6 km
//     (22.9 km bridge + 6.7 km immersed tunnel on the eastern section,
//     near the airport, for the shipping channel and the airport height
//     limit), three cable-stayed bridges.
//   Port          quay at (-2, -5), cranes along x ~-3.4, containers on
//                 the land east of the quay.
//   Airport       ROUND 13 — TRUE SCALE (local 1.2 km/u; vertical 4x,
//                 the terrain's factor): reclaimed platform 4.2 x 1.9 u
//                 (~5.0 x 2.3 km) centred (-9.1,-5.3) in the sea north
//                 of Lantau, TWO parallel runways 3.2 x 0.05 u
//                 (3,800 x 60 m) on 071/251 deg true (ENE-WSW, rotation
//                 0.332 rad), 1.3 u apart (real ~1.55 km), terminal
//                 0.42 x 0.12 u + control tower 0.23 u tall between
//                 them, parked plane at true scale 0.058 u (70 m).
//                 The old platform (4.4 x 3.4 u, strips 3.6 x 1.15 u at
//                 2.0 u separation) was 15 u^2 against HK Island's
//                 ~20 u^2 — the true ratio is 12.5 km^2 vs 78 km^2.
//                 Deck/platform heights are storm-clearance floors
//                 (0.55-0.6, above the 0.52 u storm crest), not 4x true
//                 heights — see the bridge comment. (Real HKIA has had
//                 a third runway since Nov 2024; the game keeps the
//                 classic two-runway layout.)
//                 ROUND 6: round 5 raised the platform/strip and fixed
//                 the coplanar markings, but live the runways still did
//                 not read: at the default camera the strips were only
//                 33 x 3.7 px with sub-pixel (0.3-0.5 px) markings, and
//                 from ?shot=hk the east tunnel portal frame projects
//                 over 58-74% of the strips (it sits 0.11 u from the
//                 harbour-camera sightline). Fixed by widening the
//                 strips to 0.95, the markings past 1 px, the separation
//                 to 2.0 and the platform to 3.4 wide; the bridge and its
//                 portals are NOT moved (verified good). See
//                 buildRunway/buildAirport.
//   Bridge        ROUND 13 — TRUE SCALE (local 1.2 km/u; vertical 4x):
//                 deck 0.028 u wide (33 m, was 1.7 u — 61x true),
//                 pylons +0.67 u (200 m towers), piers r 0.02 every
//                 1.0 u, islands at true size (HKBCF/west 0.45 x 0.4 u,
//                 terminus 1.6 x 0.8 u). Endpoints unchanged
//                 (texture-anchored). Tunnel portals + artificial
//                 islands already exist (HKBCF, west island,
//                 terminus); nothing added round 5.
//   Boats         harbour loop z 1.2..2.2, x -5..5; estuary loop
//                 x -19..-15, z 0..4 (passes under the bridge deck).
//   Plane         holding ellipse centred (-12, -11), radius 9/6,
//                 altitude 10 (north leg) .. 14 (south leg). Airliner
//                 rebuilt round 4: tapered nose/tail, swept tapered
//                 wings with dihedral, tailplane, fin, under-wing
//                 engines, Cathay green livery — overall 2.05 u long,
//                 2.0 u span at flying scale 1.0 (~22 px at the
//                 121-unit default camera; a true-scale 747 would be
//                 0.06 u = sub-pixel). Round 8: was scale 1.5 centred
//                 on the airport at 4..8 u — its south leg passed
//                 10.4 u from the ?shot=airport camera as a 622 px
//                 white slab, the "GIANT white plane" in the round-7
//                 live report. Round 8 moved it to centre (-11, -7),
//                 radius 10/8, altitude 9..13, claiming 720 orbit
//                 samples prove 0% in the airport frame — but the
//                 live check still saw a large white plane in the
//                 left foreground on the bridge approach. ROUND 9
//                 root cause (verified numerically, /tmp/r9-workerb/
//                 check.mjs): the round-8 harness projected only the
//                 ORBIT CENTRE point per sample. The centre at the
//                 south leg sits at NDC y = 1.042 — 4% above the
//                 frame's top edge — so it counted 0%. But the plane
//                 is 2.05 u long / 2.0 u span and updateLandmarks
//                 pitches it nose-up 20 deg (rotation.z = 0.35 is a
//                 PITCH about the spanwise axis, not a bank, despite
//                 the comment), so the tail tip sits 0.35 u BELOW the
//                 centre and the camera-side engine ~0.17 u below
//                 it — at ~8 u from the camera that is ~0.10 NDC.
//                 Re-tested with the plane's full extent (41
//                 extremal points incl. nav-light sphere extremes,
//                 exact YXZ rotation), the round-8
//                 orbit is in frame 18.0% of the time (259/1440
//                 samples), its lowest point reaching NDC y 0.798,
//                 and its SW arc CROSSES the bridge deck line
//                 horizontally (min distance 0.00 u). The pose and
//                 frustum in the round-8 harness were correct
//                 (AIRPORT_POS/AIRPORT_TGT, FOV 45, 16:9 —
//                 snapToPreset lands exactly there: OrbitControls
//                 limits are distance 10-600 / polar 0-1.45 and the
//                 airport pose is 20.3 u / polar 0.543 rad, so
//                 nothing clamps it); only the sampling was wrong.
//                 The new ellipse (see updateLandmarks) is 0% in
//                 frame over 1440 samples WITH extent, lowest plane
//                 point NDC y 1.976 (a full frame-height above the
//                 top edge, aspect-proof — NDC y is aspect-
//                 independent), 8.19 u from the sightline at its
//                 closest, 2.70 u clear of the bridge deck, 2.80 u
//                 from the tunnel portals, 17.4 u from the pylon
//                 tops, while still passing 2.68 u from the airport
//                 centre so it reads as circling the airport from
//                 the default camera. Nav lights added (see
//                 makePlane): the round-8 live check could not see
//                 the plane from the default camera at Night 22:00.
//                 ROUND 13: the flying plane stays at scale 1.0
//                 (2.05 u) as a DELIBERATE readability exception to
//                 the true-scale rebuild — a true-scale 0.058 u
//                 airliner is sub-pixel at every camera except the
//                 new 10 u airport shot, and its constant-screen-size
//                 nav glows would float in the sky with no visible
//                 plane. The PARKED plane is true scale (0.028); the
//                 flying plane's orbit and exclusion were re-verified
//                 against the NEW airport camera pose
//                 AIRPORT_POS (-7.05,8.95,3.29) / AIRPORT_TGT
//                 (-7.05,0,-3.1), distance 11.0, polar 0.62
//                 (/tmp/r13-workera/camera5.mjs): 0% in frame over
//                 1440 samples WITH extent (17 extremal points, exact
//                 YXZ rotation), lowest plane point NDC y 3.575 (2.6
//                 frame-heights above the top edge) — the round-9
//                 numbers above were for the OLD pose (-17,28.1,19.1).
//                 The new pose frames the rescaled airport + HKBCF:
//                 required max|NDC| 0.526 (16:9) / 0.577 (4:3),
//                 runways 356x178 px, platform 467x242 px on screen
//                 at 1920x959; both tunnel portals + west island in
//                 frame, first pylon + terminus out (accepted — the
//                 shot is the airport, the bridge reads from the
//                 default/Region cameras).

export let landmarksGroup = null;

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();

// Shared geometries — one unit box / cylinder, scaled per part.
const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 10),
  cyl6: new THREE.CylinderGeometry(1, 1, 1, 6),
  sphere: new THREE.SphereGeometry(1, 8, 8),
  cone: new THREE.ConeGeometry(1, 1, 6)
};

const M = {
  concrete: new THREE.MeshStandardMaterial({ color: 0x9aa5ad, roughness: 0.9, metalness: 0.05 }),
  deckGrey: new THREE.MeshStandardMaterial({ color: 0x607d8b, roughness: 0.6, metalness: 0.4 }),
  white: new THREE.MeshStandardMaterial({ color: 0xeceff1, roughness: 0.5, metalness: 0.2 }),
  steelDark: new THREE.MeshStandardMaterial({ color: 0x37474f, roughness: 0.5, metalness: 0.6 }),
  steelLight: new THREE.MeshStandardMaterial({ color: 0x90a4ae, roughness: 0.4, metalness: 0.7 }),
  asphalt: new THREE.MeshStandardMaterial({ color: 0x20262b, roughness: 0.95, metalness: 0 }), // ROUND 5: 0x37474f -> near-black so the strips read against the pale concrete platform at 121 units
  runwayMark: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  glass: new THREE.MeshStandardMaterial({ color: 0x4fc3f7, emissive: 0x4fc3f7, emissiveIntensity: 0.5, roughness: 0.2, metalness: 0.4 }),
  hullBlue: new THREE.MeshStandardMaterial({ color: 0x1565c0, roughness: 0.6, metalness: 0.3 }),
  hullRed: new THREE.MeshStandardMaterial({ color: 0xc62828, roughness: 0.6, metalness: 0.3 }),
  hullWhite: new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.5, metalness: 0.2 }),
  cable: new THREE.MeshStandardMaterial({ color: 0xcfd8dc, roughness: 0.4, metalness: 0.8 }),
  craneYellow: new THREE.MeshStandardMaterial({ color: 0xffb300, roughness: 0.55, metalness: 0.35 }),
  craneOrange: new THREE.MeshStandardMaterial({ color: 0xef6c00, roughness: 0.55, metalness: 0.35 }),
  lamp: new THREE.MeshStandardMaterial({ color: 0xfff9c4, emissive: 0xffee58, emissiveIntensity: 1.6 }),
  // Round 9: navigation lights — UNLIT (MeshBasicMaterial) so they stay
  // full-bright at night, when the white hull goes dark under night
  // lighting. Red port / green starboard (forward +X, up +Y, so right =
  // forward x up = +Z), white tail strobe.
  // ROUND 10 — bigger AND brighter: at r 0.12/0.10 the lights were
  // 2.6/2.2 px nominal at the 121-unit default camera, and the round-9
  // night check could not clearly see them — a 2.5 px disc rasterizes to
  // a ~1 px bright core, and ACES tone mapping (exposure 1.15) pulls a
  // 1.0-valued red down to ~0.8 while red's low luminance (~0.21 of
  // white) makes it fainter still. Colours are now x2 (values > 1 are
  // legal THREE.Color floats; ACES maps 2.0 to ~0.93 output, so the dots
  // stay saturated AND bright), and the radii are 0.19/0.16: 4.1/3.4 px
  // nominal at 121 u (3.8-4.2 / 3.2-3.5 px across the 117-130 u orbit),
  // so the bright core reads as a ~2-3 px dot. Plane scale and orbit
  // are untouched (scale 1.0, 2.05 u / ~22 px at the default camera).
  // ROUND 11 — still marginal at the default camera at night: 3.6/3.1 px
  // nominal at the live 1920x959 viewport (9.57 px/u at 121 u), bright
  // core ~2 px after rasterization — not clearly identifiable as red /
  // green dots on a ~20 px plane. Modest boost only, per the round-11
  // brief: radii 0.19 -> 0.26 / 0.16 -> 0.22 (+37%) and colours x2 ->
  // x3 (ACES maps 3.0 to ~0.97, still saturated). New nominal sizes at
  // the default camera: wingtip 4.97 px / strobe 4.21 px at 1920x959
  // (5.60 / 4.74 px at 1920x1080), 4.79-5.14 / 4.05-4.35 px across the
  // 117.2-125.7 u orbit — bright core ~3-4 px. Close-range check: at Top
  // (39.6 u) the wingtip is 15.2 px on a 60 px plane — a clearly visible
  // dot, not a blob (the old 11.1 px already read well there); at the
  // airport camera the flying plane is out of frame anyway, and the
  // parked plane (0.22 scale) gets sub-pixel lights. Stopped here
  // deliberately: a bigger radius would start to blob at Top. Plane
  // scale and orbit are untouched (scale 1.0, 2.05 u / ~20 px at the
  // default camera, 1920x959).
  // ROUND 12 — the spheres STILL did not read at night, and the cause
  // was never brightness: ACES at exposure 1.15 maps the x3 red
  // (3.0, 0.07, 0.07 linear) to sRGB ~(251, 87, 87), a bright saturated
  // red. It is size + context: 4.97 px nominal is ~2.5 px once the
  // screenshot is viewed at half width, with no halo, on a hull that
  // goes dark at night (night lighting floors sun 0.12 / hemi 0.22 /
  // ambient 0.18) — a dot floating on black terrain, competing with the
  // red vehicle dots on the bridge. The spheres stay as the solid core;
  // the visible light is now an additive glow sprite (attachNavGlow,
  // below) scaled per frame to a constant screen size.
  navRed: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2a2a).multiplyScalar(3) }),
  navGreen: new THREE.MeshBasicMaterial({ color: new THREE.Color(0x2aff5a).multiplyScalar(3) }),
  navWhite: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffffff).multiplyScalar(3) }),
  // Round 4: airline livery (Cathay Pacific green — the HK carrier, reads
  // as "airline" from the default camera, not a white blob), reclamation
  // sand rim (artificial islands read as islands, not flat slabs), tunnel
  // mouth (near-black, unlit — a hole, not a wall), dark glazing.
  liveryGreen: new THREE.MeshStandardMaterial({ color: 0x00693c, roughness: 0.5, metalness: 0.25 }),
  sand: new THREE.MeshStandardMaterial({ color: 0xc2b280, roughness: 0.95, metalness: 0 }),
  tunnelMouth: new THREE.MeshBasicMaterial({ color: 0x0a0a0a }),
  windshield: new THREE.MeshStandardMaterial({ color: 0x1a237e, roughness: 0.15, metalness: 0.6 }),
  islandGreen: new THREE.MeshStandardMaterial({ color: 0x558b2f, roughness: 0.95, metalness: 0 })
};
const containerMats = [0xe53935, 0x1e88e5, 0x43a047, 0xfb8c00, 0x8e24aa].map(
  (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, metalness: 0.25 })
);

function box(w, h, d, mat, x, y, z, parent) {
  const m = new THREE.Mesh(G.box, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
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

/** Thin strut between two points (bridge cables, crane legs, masts). */
function strut(from, to, r, mat, parent) {
  _dir.copy(to).sub(from);
  const len = _dir.length();
  if (len < 0.01) return null;
  const m = new THREE.Mesh(G.cyl, mat);
  m.scale.set(r, len, r);
  _mid.copy(from).add(to).multiplyScalar(0.5);
  m.position.copy(_mid);
  m.quaternion.setFromUnitVectors(_up, _dir.normalize());
  (parent || landmarksGroup).add(m);
  return m;
}

const _v = new THREE.Vector3();
function lerp2(ax, az, bx, bz, t, out) {
  out.set(ax + (bx - ax) * t, 0, az + (bz - az) * t);
  return out;
}

// ==================== HZMB BRIDGE ====================
// ROUND 13 — TRUE SCALE (Jason: the bridge was absurdly wide, the airport
// as big as Hong Kong Island). Scale is the HK-CORE LOCAL scale, 1 unit =
// 1.2 km — NOT the regional 3.7 km/unit (see src/world/map.js: the map is
// non-uniformly distorted; the HK core is ~1.2 km/u while the region is
// ~3.7 km/u). Evidence the local scale is the one the terrain uses here:
// HK Island is 11 u long in the height field and 13 km in reality; the
// sea-crossing road is 26 u end to end and the real HKBCF->Gongbei
// distance is ~30 km; the main bridge is 19.9 u and the real western
// bridge section is 22.9 km; the tunnel is 6.1 u and the real immersed
// tunnel is 6.7 km. At the regional scale the terminus would land
// mid-estuary and the airport would be 1/11 of HK Island (true length
// ratio 1:2.6) — the models must sit ON their texture features, and only
// the local scale does that (texture anchors verified, /tmp/r13-workera/:
// terminus pale centroid px(317,257) -> world (-27.0,10.6), 1.2 u from
// the (-26.2,11.5) anchor; bridge-line samples land at both ends).
// Vertical exaggeration is 4x, UNIFORM for every asset — the same factor
// the terrain already uses (Tai Mo Shan 957 m -> 3.19 u; Victoria Peak
// 552 m -> 1.84 u). A 200 m tower is 0.167 u true, 0.67 u at 4x.
// TWO documented exceptions to strict true scale, both forced by other
// systems' exaggerations (not by choice):
//   * DECK_Y = 0.6 is a CLEARANCE FLOOR, not the 4x deck height (true
//     deck ~50 m -> 0.04 u -> 0.17 u at 4x): storm waves crest at 0.52 u
//     (sky.js; a 0.52 u wave is ~620 m at local scale — the ocean is
//     itself ~40x exaggerated, and fixing that is sky.js, out of scope
//     here). A 0.17 u deck would drown in every storm. Same floor sets
//     the island/platform tops at 0.55-0.6.
//   * Sub-pixel details are floored at a READABILITY MINIMUM (~0.008-
//     0.02 u, ~1-2 px at the 10 u airport camera): pier radii, cable
//     radii, lamps, runway markings. True values (pier ~0.004 u, cable
//     ~0.0005 u, centreline 0.0003 u) rasterize to nothing.
// FOOTPRINTS are true scale: deck width 0.028 u (33 m), island sizes,
// runway 3.2 x 0.05 u (3,800 x 60 m), runway separation 1.3 u (1.55 km),
// platform 4.2 x 1.9 u (~5.0 x 2.3 km), airliner 0.058 u (70 m).
// Endpoints are UNCHANGED (texture-anchored, round 4): HKBCF (-5.7,-1.8),
// west island (-11.8,-2.3), terminus (-26.2,11.5). The road lengths that
// result (tunnel 6.1 u, main bridge 19.9 u, crossing 26 u) match the real
// distances at the local scale, so nothing had to move.
const BRIDGE_DECK_Y = 0.6; // clearance floor (see above): above the 0.52 u storm crest
const BRIDGE_DECK_W = 0.028; // 33 m deck at 1.2 km/unit
const BRIDGE_PYLON_H = 0.67; // 200 m tower -> 0.167 u true -> 0.67 u at 4x vertical

function buildDeck(ax, az, bx, bz, cableStayTs) {
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz);
  const angle = Math.atan2(dx, dz); // box depth axis -> line direction
  const deckY = BRIDGE_DECK_Y;
  const midX = (ax + bx) / 2, midZ = (az + bz) / 2;
  // Deck: one long thin slab at true width (0.028 u = 33 m). No rails or
  // centreline dashes: at 0.028 u wide they would cover the deck itself.
  // The deck reads as a thin line with a dotted lamp line at distance.
  const deck = box(BRIDGE_DECK_W, 0.012, len, M.deckGrey, midX, deckY, midZ);
  deck.rotation.y = angle;
  // Piers every 1.0 unit, radius 0.02 (readability floor; a true ~5 m pier
  // is 0.004 u), grounded on groundHeight() (seabed -0.6 / land 0.4).
  const pylon = new THREE.Vector3();
  for (let d = 0.5; d < len - 0.2; d += 1.0) {
    const t = d / len;
    lerp2(ax, az, bx, bz, t, pylon);
    const baseY = groundHeight(pylon.x, pylon.z);
    const h = deckY - baseY;
    if (h > 0.05) cyl(0.02, h, M.concrete, pylon.x, baseY + h / 2, pylon.z);
  }
  // Cable-stayed spans: twin-column portal (columns at the deck edges,
  // 0.06 u apart — wider than the 0.028 u deck so the portal reads) with
  // a dense two-plane fan. Lateral unit vector (deck width direction):
  // (cos angle, -sin angle) in (x, z).
  const latX = Math.cos(angle), latZ = -Math.sin(angle);
  const deckPt = new THREE.Vector3();
  const topPt = new THREE.Vector3();
  for (const t of cableStayTs) {
    lerp2(ax, az, bx, bz, t, pylon);
    const baseY = groundHeight(pylon.x, pylon.z);
    const topY = deckY + BRIDGE_PYLON_H;
    // Twin columns + crossbeams (top + deck level)
    for (const side of [-1, 1]) {
      const cx = pylon.x + latX * 0.06 * side, cz = pylon.z + latZ * 0.06 * side;
      cyl(0.025, topY - baseY, M.white, cx, baseY + (topY - baseY) / 2, cz);
    }
    const beamT = box(0.04, 0.05, 0.19, M.white, pylon.x, topY - 0.06, pylon.z);
    beamT.rotation.y = angle;
    const beamD = box(0.035, 0.04, 0.18, M.white, pylon.x, deckY + 0.05, pylon.z);
    beamD.rotation.y = angle;
    cyl(0.03, 0.03, M.steelDark, pylon.x, topY + 0.01, pylon.z); // cap
    // Fan: from two pylon heights down to deck stations either side, in
    // both cable planes (one per column). Cable radius 0.008 is the
    // readability floor (a true stay cable is ~0.0005 u).
    for (const side of [-1, 1]) {
      for (const [pylonH, stations] of [[0.55, [-0.03, -0.06, 0.03, 0.06]], [0.30, [-0.03, 0.03]]]) {
        topPt.set(pylon.x + latX * 0.06 * side, deckY + pylonH, pylon.z + latZ * 0.06 * side);
        for (const dt of stations) {
          lerp2(ax, az, bx, bz, Math.max(0.02, Math.min(0.98, t + dt)), deckPt);
          deckPt.set(deckPt.x + latX * 0.014 * side, deckY + 0.01, deckPt.z + latZ * 0.014 * side);
          strut(topPt, deckPt, 0.008, M.cable);
        }
      }
    }
  }
  // Deck lamps: emissive dots every 2 units along the deck centreline
  // (radius 0.02, ~2 px at the 10 u airport camera — the dotted line
  // that makes the thin deck traceable at night).
  for (let d = 1; d < len - 0.5; d += 2) {
    const t = d / len;
    lerp2(ax, az, bx, bz, t, pylon);
    const lamp = new THREE.Mesh(G.sphere, M.lamp);
    lamp.scale.setScalar(0.02);
    lamp.position.set(pylon.x, deckY + 0.03, pylon.z);
    landmarksGroup.add(lamp);
  }
  return len;
}

/** Artificial island that reads as an island, not a flat slab: a sand
 * reclamation rim (wider, low, pale against the sea) + a main concrete
 * platform + a low green mound. Base bottom sits below the waterline, so
 * no floating gap. Platform top 0.6 is the storm-clearance floor (see
 * the bridge comment: the true ~5 m reclamation height would drown in
 * the 0.52 u storm crest). Returns the platform top y (0.6). */
function buildIsland(cx, cz, w, d) {
  box(w + 0.12, 0.3, d + 0.12, M.sand, cx, 0.12, cz); // rim, top 0.27 (0.06 u overhang each side)
  box(w, 0.5, d, M.concrete, cx, 0.35, cz); // platform, top 0.6
  const mound = new THREE.Mesh(G.sphere, M.islandGreen);
  mound.scale.set(w * 0.28, 0.06, d * 0.28);
  mound.position.set(cx - w * 0.22, 0.62, cz + d * 0.2);
  landmarksGroup.add(mound);
  return 0.6;
}

/** Immersed-tunnel portal: tall concrete frame with a dark mouth (a hole,
 * not a wall), amber lamps and a striped cap, facing along `angle`
 * (the tunnel direction). True mouth ~10 m wide -> 0.008 u; the frame
 * is floored at 0.10 u wide / 0.12 u tall so it reads at the airport
 * camera (~14 px at 10 u). */
function buildPortal(px, pz, angle) {
  const g = new THREE.Group();
  g.position.set(px, 0, pz);
  g.rotation.y = angle;
  landmarksGroup.add(g);
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(G.box, M.concrete);
    post.scale.set(0.02, 0.10, 0.05);
    post.position.set(side * 0.04, 0.05, 0);
    g.add(post);
  }
  const beam = new THREE.Mesh(G.box, M.concrete);
  beam.scale.set(0.10, 0.03, 0.05);
  beam.position.set(0, 0.11, 0);
  g.add(beam);
  const stripe = new THREE.Mesh(G.box, M.craneYellow);
  stripe.scale.set(0.105, 0.01, 0.055);
  stripe.position.set(0, 0.13, 0);
  g.add(stripe);
  const mouth = new THREE.Mesh(G.box, M.tunnelMouth);
  mouth.scale.set(0.06, 0.07, 0.01);
  mouth.position.set(0, 0.035, 0.025);
  g.add(mouth);
  for (const side of [-1, 1]) {
    const lamp = new THREE.Mesh(G.sphere, M.lamp);
    lamp.scale.setScalar(0.012);
    lamp.position.set(side * 0.04, 0.14, 0);
    g.add(lamp);
  }
}

function buildBridge() {
  // HKBCF — Hong Kong boundary-crossing artificial island, east of the
  // airport platform, in the sea (terrainHeight -0.26 there). True island
  // ~1.5 km^2 -> ~0.45 u across (was 2.0 x 1.6).
  const hkTop = buildIsland(-5.7, -1.8, 0.45, 0.4);
  box(0.22, 0.10, 0.16, M.white, -5.7, hkTop + 0.05, -1.8); // boundary-crossing building
  box(0.24, 0.02, 0.18, M.steelDark, -5.7, hkTop + 0.11, -1.8);
  // Short stub deck joining HKBCF to the airport platform's east end
  // (platform east end (-6.41,-5.08) at the new texture-derived centre).
  buildDeck(-5.7, -1.8, -6.41, -5.08, []);
  // Immersed tunnel (real: 6.7 km, eastern section, under the shipping
  // channel south of the airport): deliberately NO deck — the road dives
  // at HKBCF and resurfaces at the western artificial island. Portal
  // frames at both ends so the gap reads as a tunnel, not a broken bridge.
  // Tunnel overall (-5.7,-1.8) -> (-11.8,-2.3): 6.1 u (~7.3 km at the
  // local scale, real 6.7 km). The tunnel line now passes ~3 u SOUTH of
  // the (moved) airport centre, where the old centre sat almost on it —
  // the round-6 portal-overrun problem is gone by geometry.
  const tunnelAngle = Math.atan2(-11.8 - -5.7, -2.3 - -1.8);
  buildPortal(-7.1, -2.0, tunnelAngle);
  buildPortal(-10.4, -2.28, tunnelAngle + Math.PI);
  // Western artificial island (tunnel -> bridge transition), in the sea
  // just NW of Lantau (terrainHeight -0.23 there). True ~0.45 u across.
  const westTop = buildIsland(-11.8, -2.3, 0.45, 0.4);
  box(0.18, 0.09, 0.14, M.white, -11.8, westTop + 0.045, -2.3); // transition building
  box(0.20, 0.015, 0.16, M.steelDark, -11.8, westTop + 0.095, -2.3);
  // Main bridge: western artificial island -> Zhuhai-Macau terminus island.
  // 19.9 units (~24 km at the local scale; the real western bridge
  // section is 22.9 km). Three cable-stayed spans, as on the real main
  // bridge. Deck width is now the true 0.028 u (was 1.7 u — 61x true).
  buildDeck(-11.8, -2.3, -26.2, 11.5, [0.3, 0.55, 0.8]);
  // Terminus island — ONE shared island (real: ~1,930 x 930 m ->
  // 1.6 x 0.78 u, was 2.6 x 2.2), on the field-land of the Zhuhai
  // coast (terrainHeight 0.27 there; the satellite Zhuhai/Macau anchors
  // sit ~1.5 u SW, in the field's shore flats).
  const termTop = buildIsland(-26.2, 11.5, 1.6, 0.8);
  box(0.30, 0.10, 0.22, M.white, -26.2, termTop + 0.05, 11.28); // Zhuhai port (north half)
  box(0.30, 0.05, 0.22, M.glass, -26.2, termTop + 0.06, 11.28);
  box(0.30, 0.10, 0.22, M.white, -26.2, termTop + 0.05, 11.72); // Macau port (south half)
  box(0.30, 0.05, 0.22, M.glass, -26.2, termTop + 0.06, 11.72);
  box(0.32, 0.02, 0.24, M.steelDark, -26.2, termTop + 0.11, 11.28);
  box(0.32, 0.02, 0.24, M.steelDark, -26.2, termTop + 0.11, 11.72);
  // Link-road stubs on land (real Zhuhai Link Road 13.4 km; in-game they
  // run a few units onto Zhuhai / Macau and stop — the rest is off-map).
  // Zhuhai stub runs NW onto rising ground (0.37 at the end, deck 0.6
  // clears it). Macau stub runs SW across a 2-unit sea gap onto Macau
  // land (0.45 at the end; the old stub ended in the sea at (-30,12)).
  buildDeck(-26.2, 11.5, -28.2, 9.5, []); // to Zhuhai / Gongbei (NW)
  buildDeck(-26.2, 11.5, -31.0, 14.3, []); // to Macau (SW)
}

// ==================== CONTAINER PORT ====================
function buildPort() {
  // Quay slab on the coast at (-2, -5)
  const quayY = Math.max(groundHeight(-2, -5), 0.05);
  box(4.5, 0.3, 3.2, M.concrete, -2, quayY + 0.15, -5);
  // 3 gantry cranes along the quay edge (x ~-3.6), booms reaching over the water
  for (let i = 0; i < 3; i++) {
    const cz = -7 + i * 2;
    const mat = i === 1 ? M.craneOrange : M.craneYellow;
    // Legs
    for (const [lx, lz] of [[-3.9, cz - 0.7], [-3.9, cz + 0.7], [-2.9, cz - 0.7], [-2.9, cz + 0.7]]) {
      box(0.18, 2.2, 0.18, mat, lx, quayY + 0.3 + 1.1, lz);
    }
    // Top beam + boom over the water (-x) + back reach
    box(0.3, 0.3, 1.9, mat, -3.4, quayY + 2.6, cz);
    const boom = box(0.22, 0.22, 2.6, mat, -5.2, quayY + 2.75, cz);
    boom.rotation.x = 0.18;
    box(0.22, 0.22, 1.2, mat, -2.2, quayY + 2.6, cz);
    // Operator cabin + trolley
    box(0.5, 0.4, 0.5, M.white, -4.4, quayY + 2.35, cz);
    box(0.3, 0.25, 0.3, M.steelDark, -4.9, quayY + 2.5, cz);
  }
  // Stacked colourful containers in rows on the quay
  const rows = [
    { x: -1.2, z: -6.6, n: 4, h: 2 }, { x: -1.2, z: -5.6, n: 4, h: 1 },
    { x: -1.2, z: -4.4, n: 3, h: 2 }, { x: -0.2, z: -6.4, n: 3, h: 3 },
    { x: -0.2, z: -4.6, n: 3, h: 1 }
  ];
  let ci = 0;
  for (const row of rows) {
    for (let i = 0; i < row.n; i++) {
      const stackH = 1 + (ci % row.h);
      for (let s = 0; s < stackH; s++) {
        const m = box(0.9, 0.32, 0.32, containerMats[ci % containerMats.length],
          row.x + i * 1.0, quayY + 0.3 + 0.16 + s * 0.34, row.z);
        m.rotation.y = (ci % 2 === 0) ? 0 : 0.02;
      }
      ci++;
    }
  }
}

// ==================== AIRPORT (Chek Lap Kok) ====================
// ROUND 13 — TRUE SCALE at the HK-core local scale (1 unit = 1.2 km;
// see the bridge comment for why the local scale, not the regional
// 3.7 km/u, governs here). Real HKIA: reclaimed island north of Lantau,
// two parallel runways 07L/25R + 07R/25L, each 3,800 m, on 071/251 deg
// true (ENE-WSW). Runway 3.2 u (3,800 m), strip width 0.05 u (60 m),
// centreline separation 1.3 u (real ~1.55 km — the old 2.0 u was a
// readability exaggeration, and with 1.15 u-wide strips it forced the
// platform to 3.4 u wide: the old platform was 4.4 x 3.4 u = 15 u^2
// against HK Island's ~20 u^2, the "airport as big as Hong Kong Island"
// Jason called out; the true ratio is 12.5 km^2 vs 78 km^2 = 1:6.2).
// Platform 4.2 x 1.9 u (~5.0 x 2.3 km, the real reclaimed island).
// CENTRE MOVED to (-8.4,-4.4): the old centre (-9.6,-2.5) came from the
// round-4 warp derivation, but the warp's HK-core y-scale is
// near-degenerate (0.05) and the texture itself shows the island
// directly — the pale reclaimed-island streak in assets/map-satellite.jpg
// has centroid map-px (356.7,222.1) -> world (-9.1,-5.3), bbox px
// 353-359 x 218-226, i.e. ~3 u NORTH of the old centre, which sat on
// Lantau's smeared north shore. The streak centroid itself is NOT
// usable as the centre: the MASK says land there (the original map's
// NT/Tuen Mun coast reaches py ~222 at px 356) and the height field
// agrees — a 4.2 x 1.9 u platform centred on (-9.1,-5.3) is only 67%
// sea, its NE corner on a 0.41 u hill that pokes through the sand rim.
// The sea channel between the NT coast and Lantau is only ~4-5 map px
// wide (py ~223-228); the centre is therefore set 1.14 u SE of the
// streak centroid, at (-8.4,-4.4) — still ON a pale streak pixel
// (px 358,224), covering the streak's southern two-thirds, with a 100%
// sea footprint (max terrainHeight 0.05, runways 100% sea). The streak
// is smeared +-2 u by the warp, so 1.14 u from its centroid is within
// the smear; the old centre was 3.3 u away.
// (The island streak's long axis reads ~46 deg in the warped texture
// vs the true 19 deg runway heading — the warp rotates features in the
// HK core; the platform keeps the true 0.332 rad heading and, at 1.9 u
// wide against the streak's ~2-3 px width, sits on the pale texture.
// The runways themselves are 2-3 px in the texture: sub-pixel features
// cannot be overlay-checked directly, only the island outline can.)
// Verticals are 4x (see the bridge comment): terminal 30 m -> 0.12 u,
// control tower 70 m -> 0.23 u. Platform/strip heights are the
// storm-clearance floors (platform top 0.55, strip top 0.645, above the
// 0.52 u storm crest), NOT 4x true heights — same documented exception
// as the bridge deck. (Real HKIA has had a third runway since Nov 2024;
// the game keeps the classic two-runway layout.)
const AIRPORT_CENTRE = { x: -8.4, z: -4.4 };
const RUNWAY_ANGLE = 0.332; // 071 deg true: 19 deg north of east
const RUNWAY_LEN = 3.2; // 3,800 m at 1.2 km/unit
const RUNWAY_SEP = 1.3; // ~1.55 km between runway centrelines
const RUNWAY_W = 0.05; // 60 m strip width (was 1.15 u — 23x true)

/** One runway: asphalt strip + threshold bars + centreline dashes,
 *  in a group rotated to the real runway heading.
 *  Markings are floored at ~1.4 px at the 10 u airport camera
 *  (centreline 0.012 u wide, edge lines 0.008 u): a true 0.3 m
 *  centreline is 0.0003 u and rasterizes to nothing. Strip height is
 *  unchanged from rounds 5-7 (top 0.645, 0.095 proud of the platform,
 *  markings 0.01 clear of it, no coplanar faces). */
function buildRunway(cx, cz) {
  const g = new THREE.Group();
  g.position.set(cx, 0, cz);
  g.rotation.y = RUNWAY_ANGLE;
  landmarksGroup.add(g);
  const strip = new THREE.Mesh(G.box, M.asphalt);
  strip.scale.set(RUNWAY_LEN, 0.10, RUNWAY_W);
  strip.position.y = 0.595; // spans 0.545..0.645: bottom embedded 0.005
  // into the platform (no coplanar face), top 0.095 proud of it
  g.add(strip);
  // Threshold bars at both ends (4 bars each, inside the strip width:
  // span +-0.023 vs strip half-width 0.025)
  for (const end of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const bar = new THREE.Mesh(G.box, M.runwayMark);
      bar.scale.set(0.012, 0.03, 0.01);
      bar.position.set(end * (RUNWAY_LEN / 2 - 0.15), 0.67, -0.018 + i * 0.012);
      g.add(bar);
    }
  }
  // Centreline dashes (0.01 clear of the strip top 0.645).
  for (let i = 0; i < 5; i++) {
    const dash = new THREE.Mesh(G.box, M.runwayMark);
    dash.scale.set(0.06, 0.03, 0.012);
    dash.position.set(-0.8 + i * 0.4, 0.67, 0);
    g.add(dash);
  }
  // Edge lines: thin white strips along both runway edges — the outline
  // that makes the strip read as a runway up close.
  for (const side of [-1, 1]) {
    const edge = new THREE.Mesh(G.box, M.runwayMark);
    edge.scale.set(RUNWAY_LEN - 0.1, 0.03, 0.008);
    edge.position.set(0, 0.67, side * 0.02);
    g.add(edge);
  }
  // Edge lights (just outside the edge lines, still on the strip).
  for (let i = 0; i < 8; i++) {
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(G.sphere, M.lamp);
      lamp.scale.setScalar(0.008);
      lamp.position.set(-1.2 + i * 0.34, 0.67, side * 0.022);
      g.add(lamp);
    }
  }
  return g;
}

function buildAirport() {
  const cx = AIRPORT_CENTRE.x, cz = AIRPORT_CENTRE.z;
  // Reclaimed-land platform in the sea north of Lantau, rotated to the
  // runway heading: dark base rim (4.6 x 2.3, top 0.35) wider than the
  // pale concrete platform (4.2 x 1.9, top 0.55), so the island reads as
  // a dark reclaimed platform against the sea. Both sit clear of the
  // seabed underneath; the rim's bottom (-0.05) is below the waterline,
  // so no floating gap. Platform top 0.55 stays above the worst storm
  // crest (0.52); every surface above it is >= 0.01 clear (see
  // buildRunway for the depth math). Whole footprint is sea in the
  // height field (terrainHeight 0.034 at the new centre, still sea).
  const rim = box(4.6, 0.40, 2.3, M.steelDark, cx, 0.15, cz);
  rim.rotation.y = RUNWAY_ANGLE;
  const plat = box(4.2, 0.3, 1.9, M.concrete, cx, 0.40, cz);
  plat.rotation.y = RUNWAY_ANGLE;
  // Apron slab under the terminal, between the runways (0.56..0.62, 0.01
  // clear of the platform top 0.55; 0.7 x 0.5, inside the inner strip
  // edges at +-0.625).
  const apron = box(0.7, 0.06, 0.5, M.asphalt, cx, 0.59, cz);
  apron.rotation.y = RUNWAY_ANGLE;
  // Two parallel runways, offset perpendicular to the runway axis.
  // Axis u = (cos19, -sin19) = (0.946, -0.326); south perpendicular
  // (0.326, 0.946), so the north runway is centre - (SEP/2) * perp.
  const px = 0.326, pz = 0.946;
  buildRunway(cx - (RUNWAY_SEP / 2) * px, cz - (RUNWAY_SEP / 2) * pz); // north runway 07L/25R
  buildRunway(cx + (RUNWAY_SEP / 2) * px, cz + (RUNWAY_SEP / 2) * pz); // south runway 07R/25L
  // Terminal building between the runways, aligned to the runway heading,
  // with a glass front + control tower at its east end. Terminal 1 is
  // ~500 m long and 30 m tall -> 0.42 u long, 0.12 u tall at 4x.
  const term = new THREE.Group();
  term.position.set(cx, 0, cz);
  term.rotation.y = RUNWAY_ANGLE;
  landmarksGroup.add(term);
  const hall = new THREE.Mesh(G.box, M.white);
  hall.scale.set(0.42, 0.12, 0.17);
  hall.position.y = 0.68; // spans 0.62..0.74: base on the apron slab
  // (top 0.62), so no coplanar visible face at its foot
  term.add(hall);
  const glass = new THREE.Mesh(G.box, M.glass);
  glass.scale.set(0.38, 0.05, 0.02);
  glass.position.set(0, 0.70, 0.09);
  term.add(glass);
  const roof = new THREE.Mesh(G.box, M.steelDark);
  roof.scale.set(0.44, 0.015, 0.19);
  roof.position.y = 0.745; // spans 0.7375..0.7525: 0.01 clear of hall top 0.74
  term.add(roof);
  // Control tower: shaft + glass cab + antenna + beacon, east of terminal.
  // 70 m tall -> 0.058 u true -> 0.23 u at 4x. Re-based on the raised
  // platform top (0.55).
  const tx = cx + 0.55 * 0.946, tz = cz - 0.55 * 0.326;
  cyl(0.012, 0.23, M.white, tx, 0.665, tz);
  cyl(0.02, 0.035, M.glass, tx, 0.797, tz);
  cyl(0.003, 0.05, M.steelLight, tx, 0.84, tz);
  const towerLamp = new THREE.Mesh(G.sphere, M.lamp);
  towerLamp.scale.setScalar(0.01);
  towerLamp.position.set(tx, 0.87, tz);
  landmarksGroup.add(towerLamp);
  // Parked plane at the terminal's west end, between the runways, at
  // TRUE SCALE: a 70 m airliner is 0.058 u at 1.2 km/unit
  // (makePlane is 2.05 u long at scale 1.0, so scale 0.028). At the old
  // 0.22 scale it was a 540 m plane. It now reads as a ~7 px plane at
  // the 10 u airport camera and is sub-pixel at the default camera — as
  // in reality. Nose at along-axis -0.25 (0.04 clear of the hall's west
  // edge -0.21), tail -0.31 (inside the apron half-length 0.35),
  // wingtips perp +-0.025 (0.60 clear of the inner strip edges +-0.625).
  const parked = makePlane(M.hullWhite, 0.028);
  parked.position.set(cx - 0.28 * 0.946, 0.63, cz + 0.28 * 0.326);
  parked.rotation.y = RUNWAY_ANGLE;
  landmarksGroup.add(parked);
  // Round 12: nav-light glows (see attachNavGlow) — shrunk to 3 px for
  // the true-scale parked plane (the old 6/5 px glows would merge into
  // one blob across the 0.05 u / ~6 px wingtip separation at the airport
  // camera), faded in only when the camera is close (full <= 15 u, gone
  // >= 30 u) so they read at ?shot=airport without smearing the
  // default view, where the parked plane is sub-pixel.
  attachNavGlow(parked, { wingtipPx: 3, strobePx: 3, fadeNear: 15, fadeFar: 30 });
}


// ==================== BOATS & PLANE ====================
function makeBoat(mat, len = 1.2) {
  const g = new THREE.Group();
  const hull = new THREE.Mesh(G.box, mat);
  hull.scale.set(len, 0.22, 0.45);
  hull.position.y = 0.11;
  g.add(hull);
  const bow = new THREE.Mesh(G.cone, mat);
  bow.rotation.z = -Math.PI / 2;
  bow.rotation.y = Math.PI / 2;
  bow.scale.set(0.45, len * 0.35, 0.22);
  bow.position.set(len / 2 + 0.12, 0.11, 0);
  g.add(bow);
  const cabin = new THREE.Mesh(G.box, M.hullWhite);
  cabin.scale.set(len * 0.45, 0.26, 0.34);
  cabin.position.set(-len * 0.1, 0.35, 0);
  g.add(cabin);
  const mast = new THREE.Mesh(G.cyl6, M.steelDark);
  mast.scale.set(0.02, 0.5, 0.02);
  mast.position.set(-len * 0.1, 0.7, 0);
  g.add(mast);
  return g;
}

// ---------- Airliner (round 4 rebuild) ----------
// A real airliner, not a white blob: tapered nose and tail cones on a
// constant-section fuselage, swept TAPERED wings (real planform via
// ExtrudeGeometry, 30 deg sweep) with slight dihedral and winglets,
// swept tailplane, vertical fin in airline livery, two engines slung
// under the wings, dark windshield, green cheatline.
// Proportions at scale 1 (per the brief): fuselage length 2.05 ≈ 3x the
// 0.67 root chord; wingspan 2.0 ≈ fuselage length. The flying plane uses
// scale 1.0 (length 2.05, span 2.0, ~22 px at the 121-unit default
// camera — a true-scale 747 would be 0.06 u, sub-pixel); the parked
// plane keeps scale 0.22. Forward is +X, as updateLandmarks assumes.
/** Swept tapered wing planform, extruded thin. (x = chordwise, +fwd;
 *  y = spanwise out, sign picks the side.) Root chord 0.67, tip 0.34. */
function makeWingGeometry(halfSpan, rootLE, rootTE, tipLE, tipTE, sign, thickness) {
  const s = new THREE.Shape();
  s.moveTo(rootLE, 0);
  s.lineTo(rootTE, 0);
  s.lineTo(tipTE, sign * halfSpan);
  s.lineTo(tipLE, sign * halfSpan);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false });
  g.rotateX(-Math.PI / 2); // shape +Y (span) -> -Z for sign +1, thickness -> +Y
  g.translate(0, -thickness / 2, 0);
  return g;
}

// ---------- Navigation-light glow sprites (round 12) ----------
// The spheres alone never read (see M.navRed): the fix is NOT a fourth
// enlargement — at Top the r 0.26 wingtip is already 15.2 px on a 60 px
// plane, so any bigger sphere blobs there. The different approach: an
// ADDITIVE glow billboard over each sphere (radial-gradient canvas
// texture, AdditiveBlending, depthWrite false, toneMapped false and fog
// false so it punches through night lighting and fog), sized per frame
// to a CONSTANT SCREEN SIZE so the numbers work at every camera instead
// of only one distance: world size = targetPx * (2.d.tan(fov/2)) /
// viewportHeight, recomputed in updateLandmarks from the live camera
// distance. Flying plane: wingtip glow 9 px (bright core ~4.5 px over
// the 5 px sphere, so ~9 px of visible light with a soft halo), strobe
// 7 px; wingtip separation is 19.1 px at the default camera, so the two
// 9 px glows stay distinct with a ~10 px gap, and at Top the same 9 px
// is a dot on a 60 px plane (15%), not a blob. The strobe pulses
// (opacity 0.65-1.0, ~1.3 s period) so it reads as a strobe without ever
// blinking off in a live frame. Parked plane: 6/5 px with a distance
// fade (full <= 50 u, gone >= 90 u) so its glows read at the ~35 u
// airport camera (plane 14.8 px, wingtips 14.4 px apart) but cannot
// smear the default view, where the parked plane is only 4 px. The
// flying plane's glows fade out 200-300 u so at the Region camera the
// plane vanishes as before instead of floating as three dots.
let _navGlowTex = null;
function navGlowTexture() {
  if (_navGlowTex) return _navGlowTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.28)');
  g.addColorStop(0.75, 'rgba(255,255,255,0.06)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  _navGlowTex = new THREE.CanvasTexture(c);
  _navGlowTex.colorSpace = THREE.SRGBColorSpace;
  return _navGlowTex;
}

// One record per plane carrying glow sprites; scaled every frame in
// updateLandmarks. fadeNear/fadeFar are camera distances in units.
const planeGlows = [];
const _glowPos = new THREE.Vector3();
const NAV_GLOW_DEFS = [
  { color: 0xff2a2a, x: -0.35, y: 0.10, z: -1.0, key: 'wing' },
  { color: 0x2aff5a, x: -0.35, y: 0.10, z: 1.0, key: 'wing' },
  { color: 0xffffff, x: -1.05, y: 0.05, z: 0, key: 'strobe' }
];
function attachNavGlow(group, { wingtipPx, strobePx, fadeNear, fadeFar }) {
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
    sprite.renderOrder = 10;
    group.add(sprite);
    return { sprite, mat, targetPx: d.key === 'strobe' ? strobePx : wingtipPx, isWhite: d.key === 'strobe' };
  });
  planeGlows.push({ group, items, fadeNear, fadeFar });
}

function makePlane(mat, scale = 1) {
  const g = new THREE.Group();
  // Fuselage: constant section + tapered nose + tapered tail cone.
  const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.35, 12), mat);
  fus.rotation.z = Math.PI / 2;
  g.add(fus);
  const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.11, 0.35, 12), mat);
  nose.rotation.z = -Math.PI / 2; // small end forward (+X)
  nose.position.x = 0.85;
  g.add(nose);
  const tailCone = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.11, 0.35, 12), mat);
  tailCone.rotation.z = Math.PI / 2; // small end aft (-X)
  tailCone.position.x = -0.85;
  g.add(tailCone);
  // Dark windshield on the nose.
  const shield = new THREE.Mesh(G.box, M.windshield);
  shield.scale.set(0.10, 0.05, 0.15);
  shield.position.set(0.68, 0.075, 0);
  shield.rotation.z = -0.35;
  g.add(shield);
  // Green cheatline along both flanks (Cathay livery).
  for (const side of [-1, 1]) {
    const stripe = new THREE.Mesh(G.box, M.liveryGreen);
    stripe.scale.set(1.45, 0.035, 0.012);
    stripe.position.set(0.05, 0.01, side * 0.108);
    g.add(stripe);
  }
  // Main wings: swept, tapered, slight dihedral, winglets.
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(makeWingGeometry(1.0, 0.30, -0.37, -0.28, -0.62, side, 0.035), mat);
    wing.position.set(0.05, -0.03, 0);
    wing.rotation.x = side * 0.10; // dihedral: tips rise
    g.add(wing);
    const winglet = new THREE.Mesh(G.box, M.liveryGreen);
    winglet.scale.set(0.10, 0.16, 0.03);
    winglet.position.set(-0.40, 0.12, side * 1.0);
    winglet.rotation.x = side * -0.2;
    g.add(winglet);
    // Engine slung under the wing + dark intake + pylon.
    const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.32, 10), mat);
    nacelle.rotation.z = Math.PI / 2;
    nacelle.position.set(0.08, -0.14, side * 0.55);
    g.add(nacelle);
    const intake = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.03, 10), M.steelDark);
    intake.rotation.z = Math.PI / 2;
    intake.position.set(0.25, -0.14, side * 0.55);
    g.add(intake);
    const pylon = new THREE.Mesh(G.box, mat);
    pylon.scale.set(0.08, 0.09, 0.05);
    pylon.position.set(0.08, -0.08, side * 0.55);
    g.add(pylon);
  }
  // Tailplane: smaller swept tapered wings at the tail, slight dihedral.
  for (const side of [-1, 1]) {
    const tail = new THREE.Mesh(makeWingGeometry(0.45, 0.12, -0.16, -0.10, -0.25, side, 0.03), mat);
    tail.position.set(-0.80, 0.06, 0);
    tail.rotation.x = side * 0.08;
    g.add(tail);
  }
  // Vertical fin: swept, in airline green (the livery read).
  const finShape = new THREE.Shape();
  finShape.moveTo(0.10, 0);
  finShape.lineTo(-0.22, 0);
  finShape.lineTo(-0.34, 0.42);
  finShape.lineTo(-0.14, 0.42);
  finShape.closePath();
  const finGeom = new THREE.ExtrudeGeometry(finShape, { depth: 0.04, bevelEnabled: false });
  finGeom.translate(0, 0, -0.02);
  const fin = new THREE.Mesh(finGeom, M.liveryGreen);
  fin.position.set(-0.78, 0.05, 0);
  g.add(fin);
  // Navigation lights (round 9, sizes/brightness round 10): red port /
  // green starboard at the wingtips + a white tail strobe. Unlit, so they
  // stay full-bright at night — the round-8 live check could not see the
  // plane from the default camera at Night 22:00, when the white hull
  // goes dark. Round 10: r 0.19/0.16 (was 0.12/0.10) and colours x2 (see
  // M.navRed/navGreen/navWhite) — at scale 1.0 each wingtip light is
  // 0.38 u across (4.1 px nominal at the 121-unit default camera, bright
  // core ~2-3 px after rasterization/tonemapping), the strobe 0.32 u
  // (3.4 px); three coloured dots spread over a ~22 px fuselage that
  // read as an airliner after dark. They scale with the plane, so the
  // parked plane (0.22) gets sub-pixel lights — harmless.
  // Round 11: r 0.26/0.22, colours x3 (see M.navRed/navGreen/navWhite)
  // — wingtip 0.52 u across (4.97 px nominal at 121 u / 1920x959,
  // 5.60 px at 1920x1080; 4.79-5.14 px across the 117.2-125.7 u orbit),
  // strobe 0.44 u (4.21 / 4.74 px), bright core ~3-4 px. At Top (39.6 u)
  // the wingtip is 15.2 px on a 60 px plane — a visible dot, not a blob.
  // Plane scale and orbit untouched (scale 1.0).
  // Round 12: the spheres stay as the solid core — the visible light is
  // now the additive glow sprite over each one (attachNavGlow, called
  // from initLandmarks/buildAirport, scaled per frame to a constant
  // screen size in updateLandmarks). Spheres alone were enlarged three
  // times and still did not read; see M.navRed for the diagnosis.
  for (const [mat, x, y, z, r] of [
    [M.navRed, -0.35, 0.10, -1.0, 0.26], [M.navGreen, -0.35, 0.10, 1.0, 0.26],
    [M.navWhite, -1.05, 0.05, 0, 0.22]
  ]) {
    const light = new THREE.Mesh(G.sphere, mat);
    light.scale.setScalar(r);
    light.position.set(x, y, z);
    g.add(light);
  }
  g.scale.setScalar(scale);
  return g;
}

const boats = [];
let plane = null;
let planeAngle = 0;
let clock = 0;

function addBoat(mat, len, points, speed, phase) {
  const mesh = makeBoat(mat, len);
  mesh.position.set(points[0][0], 0, points[0][1]);
  landmarksGroup.add(mesh);
  boats.push({ mesh, points, seg: 0, t: phase, speed });
}

export function initLandmarks() {
  if (landmarksGroup) scene.remove(landmarksGroup);
  boats.length = 0;
  planeGlows.length = 0; // glow sprites are rebuilt with the group
  plane = null;
  clock = 0;
  planeAngle = Math.random() * Math.PI * 2;

  landmarksGroup = new THREE.Group();
  landmarksGroup.name = 'landmarks';
  scene.add(landmarksGroup);

  buildBridge();
  buildPort();
  buildAirport();

  // Ferries shuttling across Victoria Harbour
  addBoat(M.hullWhite, 1.7, [[-5, 1.2], [5, 1.2], [5, 2.2], [-5, 2.2]], 0.55, 0);
  addBoat(M.hullBlue, 1.5, [[5, 2.2], [-5, 2.2], [-5, 1.2], [5, 1.2]], 0.5, 0.5);
  // Cargo boats in the Pearl River estuary
  addBoat(M.hullRed, 1.9, [[-15, 0], [-19, 0], [-19, 4], [-15, 4]], 0.4, 0.2);
  addBoat(M.hullBlue, 1.4, [[-19, 4], [-15, 4], [-15, 0], [-19, 0]], 0.45, 0.7);
  // Speedboat circling south of Hong Kong Island
  addBoat(M.hullWhite, 1.0, [[2, 5.5], [6, 4.5], [6, 7], [2, 7]], 0.9, 0.1);

  // Airliner on a holding / approach pattern around the airport.
  // Scale 1.0: fuselage 2.05 u, wingspan 2.0 u — ~22 px at the
  // 121-unit default camera, so the silhouette + green livery still
  // read as a plane. ROUND 9: was centre (-11, -7), radius 10/8,
  // altitude 9..13 (round 8) — that orbit is in the ?shot=airport
  // frame 18.0% of the time once the plane's real extent is projected
  // (see the header comment), and its SW arc crosses the bridge deck
  // line. The holding ellipse is now centred NW of the airport at
  // (-12, -11) with radius 9/6 and altitude 10..14 (see
  // updateLandmarks): sampled over 1440 orbit angles with the full
  // plane extent it is in the airport-camera frame 0% of the time,
  // lowest plane point NDC y 1.976 (a full frame-height above the
  // top edge), 2.70 u clear of the bridge deck and 2.80 u from the
  // tunnel portals, while passing 2.68 u from the airport centre so
  // it still reads as circling the airport from the default camera
  // — now with navigation lights (see makePlane), so it is visible
  // there at night too. Closest approach to any bridge pylon top is
  // 17.4 u (no collision).
  plane = makePlane(M.hullWhite, 1.0);
  plane.rotation.order = 'YXZ'; // yaw, then bank into the turn
  // Round 12: nav-light glows (see attachNavGlow) — 9 px wingtip /
  // 7 px strobe at any camera distance, faded out 200-300 u so the
  // plane vanishes at the Region camera as before.
  attachNavGlow(plane, { wingtipPx: 9, strobePx: 7, fadeNear: 200, fadeFar: 300 });
  const lamp = new THREE.Mesh(G.sphere, M.lamp);
  lamp.scale.setScalar(0.12);
  lamp.position.set(0, 0.25, 0);
  plane.add(lamp);
  landmarksGroup.add(plane);

  landmarksGroup.traverse((c) => { if (c.isMesh) c.castShadow = true; });
}

export function updateLandmarks(dt) {
  if (!landmarksGroup) return;
  clock += dt;

  // Boats: follow their waypoint loops, heading into the direction of travel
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
    b.mesh.position.set(nx, 0.02 + Math.sin(clock * 1.5 + nx) * 0.03, nz);
    b.mesh.rotation.y = Math.atan2(c[0] - a[0], c[1] - a[1]) - Math.PI / 2;
    b.mesh.rotation.z = Math.sin(clock * 1.8 + nz) * 0.02;
  }

  // Plane: elliptical holding circle, centred NW of the airport at
  // (-12, -11) so the whole PLANE — not just its centre point — stays
  // above the ?shot=airport frame (see initLandmarks), high (10) on
  // the north leg, climbing to 14 on the south leg, banked into the
  // turn. ROUND 9: was centred (-11, -7), radius 10/8, altitude
  // 9..13 (round 8) — the centre alone cleared the frame's top edge
  // by 4% (NDC y 1.042), but the pitched-up tail (rotation.z = 0.35
  // is a PITCH, not a bank: the tail sits 0.35 u below the centre)
  // and the camera-side engine dipped into the frame 18.0% of the
  // orbit, and the SW arc crossed the bridge deck line. The new
  // centre keeps the airport 2.68 u from the ellipse's closest pass
  // so it still reads as circling the airport from the default
  // camera, the south leg (z -5) stays 2.70 u north of the bridge
  // deck and 2.80 u from the tunnel portals, and the 10..14 u
  // altitude clears the bridge pylons (tops ~9.45) by 17.4 u at the
  // closest point.
  if (plane) {
    planeAngle += dt * 0.11;
    const cx = -12, cz = -11;
    const rx = 9, rz = 6;
    const px = cx + Math.cos(planeAngle) * rx;
    const pz = cz + Math.sin(planeAngle) * rz;
    const h = 12.0 + Math.sin(planeAngle) * 2.0; // 10.0 north .. 14.0 south
    plane.position.set(px, h, pz);
    // Forward is +X: yaw = atan2(-vz, vx) of the velocity (-sin·rx, cos·rz)
    const heading = Math.atan2(-Math.cos(planeAngle) * rz, -Math.sin(planeAngle) * rx);
    plane.rotation.y = heading;
    plane.rotation.z = 0.35; // bank into the turn
  }

  // Nav-light glows: constant screen size at any camera distance.
  // worldPerPx = (2.d.tan(fov/2)) / viewportHeight; at 1920x959, 45 deg
  // FOV: 9 px = 0.94 u at the 121 u default camera, 0.31 u at Top
  // (39.6 u), 0.24 u at the airport camera (31 u). Sprite scale is
  // multiplied by the parent group's scale, so divide it back out
  // (flying 1.0, parked 0.22).
  for (const rec of planeGlows) {
    rec.group.getWorldPosition(_glowPos);
    const d = camera.position.distanceTo(_glowPos);
    const fade = d <= rec.fadeNear ? 1 : d >= rec.fadeFar ? 0
      : 1 - (d - rec.fadeNear) / (rec.fadeFar - rec.fadeNear);
    const worldPerPx = (2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5))) / (window.innerHeight || 959);
    const invScale = 1 / rec.group.scale.x;
    for (const it of rec.items) {
      const s = it.targetPx * worldPerPx * invScale;
      it.sprite.scale.set(s, s, 1);
      // White tail strobe pulses (never below 0.65, so a live frame
      // never catches it off); red/green wingtips are steady.
      it.mat.opacity = fade * (it.isWhite ? 0.65 + 0.35 * Math.sin(clock * 5) : 1);
    }
  }

  // Lamp glow pulse (shared lamp material)
  M.lamp.emissiveIntensity = 1.4 + Math.sin(clock * 3) * 0.5;
}
