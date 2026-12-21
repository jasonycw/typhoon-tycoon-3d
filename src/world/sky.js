import * as THREE from 'three';
import { scene, sunLight, hemiLight, ambientLight, renderer, camera } from '../core/three-setup.js';
import { terrainHeight, WORLD_MIN_X, WORLD_MIN_Z, MAP_OFFSET_X, MAP_OFFSET_Z } from './map.js';
// Read-only live typhoon list (each enemy exposes .x/.z). This import is
// circular (enemies.js imports lightningFlash from here) but safe: sky.js
// never touches `enemies` at module top level, only inside updateSky, by
// which time both modules have finished evaluating (ESM live binding).
import { enemies, setTyphoonNightF } from '../systems/enemies.js';

// ==================== SKY, REGION OCEAN, CLOUDS, STORM MOOD ====================

let skyMat = null;
let waterMat = null;
let waterMesh = null;
let skirtMat = null; // sea skirt to the horizon (no high-frequency terms)
let cloudMat = null;
// ?ocean= debug mode (round 7): 0 default, 1 flat, 2 nospec, 3 nocaps,
// 4 nodetail, 5 nofoam, 6 noswell. Set by main.js via setOceanDebug()
// before the first frame; stored here so createSky() applies it even if
// the material is created after the call, and pushed live to the
// uOceanDebug uniform if the material already exists.
let oceanDebugMode = 0;
// Moon glitter anchor (round 7) — see applyLighting().
const MOON_GLITTER_ANCHOR = new THREE.Vector3(46.4, 0, 120); // open South China Sea
const _anchorV = new THREE.Vector3();
const _anchorL = new THREE.Vector3();
const clouds = [];
const cloudGroup = new THREE.Group();
let flashLight = null;
let starMat = null; // night stars (opacity driven by applyLighting)

// Colour stops: [day, storm] — lerped by storm mood 0..1
const SKY_TOP = [new THREE.Color(0x3f7fd0), new THREE.Color(0x1a2233)];
const SKY_HORIZON = [new THREE.Color(0xbfe0f2), new THREE.Color(0x4a5568)];
const FOG_COL = [new THREE.Color(0x9db8cc), new THREE.Color(0x2c3542)];
const SUN_COL = [new THREE.Color(0xffd9a8), new THREE.Color(0x8a93a8)]; // golden-hour day sun
// Night water colours (lerped in from the day set by nightF, then stormed).
// Round 20: lifted hard. The ocean/skirt are raw ShaderMaterials —
// no tone mapping or sRGB encode chunk — so the linear uniform
// values are displayed as-is: round 18's deep 0x0a1c2e reached the
// screen as roughly RGB (1, 3, 7), i.e. black, however bright the
// (properly encoded) terrain beside it was. These hexes are chosen
// for their LINEAR values: deep ~(0.02, 0.07, 0.17), shallow
// ~(0.03, 0.17, 0.28), sky reflection ~(0.12, 0.22, 0.43), foam
// ~(0.52, 0.62, 0.72) — a readable blue sea and coast line under
// the round-19 moon column (peak add ~(0.26, 0.29, 0.34), column
// retained, not a sun). Day colours untouched (clean sea passed).
// Round 21: lifted again — round 20's sea still read black outside
// the moon column. Linear deep (0.023,0.072,0.162) -> (0.040,0.122,
// 0.262), i.e. displayed ~RGB(10,31,67): dark blue, clearly readable
// against the land, moon column unchanged on top of it.
const WATER_NIGHT = {
  deep: new THREE.Color(0x38628c), shallow: new THREE.Color(0x41809f),
  sky: new THREE.Color(0x6f90bc), foam: new THREE.Color(0xc6d8e6)
};
// Storm target at full night (round 20): the plain WATER_STORM set
// is near-black in linear terms, so storm + night used to crush
// the lifted night sea back to black. applyLighting lerps the
// storm target toward this greyer, darker-than-clear-night set by
// nightF; at nightF = 0 the storm sea is exactly as before.
const WATER_STORM_NIGHT = {
  // Round 21: same lift, kept darker/greyer than clear night.
  deep: new THREE.Color(0x2e5173), shallow: new THREE.Color(0x386f8c),
  sky: new THREE.Color(0x5d7d9e), foam: new THREE.Color(0xb4c8d6)
};
const WATER_STORM = {
  deep: new THREE.Color(0x0a1c28), shallow: new THREE.Color(0x1d5f6e),
  sky: new THREE.Color(0x5a6a7a), foam: new THREE.Color(0x9aa8b4)
};
const WATER_DAY = {
  deep: new THREE.Color(0x0d3b52), shallow: new THREE.Color(0x2e9db0),
  sky: new THREE.Color(0x9dc8e0), foam: new THREE.Color(0xeaf6f8)
};
const CLOUD_STORM = new THREE.Color(0x5d6a7d);
const CLOUD_STORM_EMISSIVE = new THREE.Color(0x4a5568);
const CLOUD_NIGHT = new THREE.Color(0x1a2233);

function lerpColor(a, b, t, out) {
  out.copy(a).lerp(b, t);
  return out;
}

// ---------- coastline texture (ground truth: terrainHeight, not the mask) ----------
// The 480x300 land/sea mask alone cannot describe the harbour: the original
// map's yellow Hong Kong patch reads as land in the mask, while the analytic
// height field carves the harbour out of it. So this texture is sampled from
// terrainHeight() itself (144k samples, ~100 ms once at load), which agrees
// with the rendered terrain everywhere, harbour included.
//   R = distance to nearest land, 0..24 world units (foam + shallows)
//   G = sea mask (255 = sea) — the vertex floor clamp applies only on sea
//   B = max seabed height over sea cells in the 3x3 neighbourhood,
//       -0.6..+0.6 (conservative floor for the wave trough clamp)
// DataTexture rows: v=0 is data row 0, and the ocean geometry has v=1 at the
// north edge (mask row 0), so data rows run south->north: dataRow = H-1-r.
const COAST_W = 480;
const COAST_H = 300;
const COAST_CELL = 0.9; // world units per cell (432/480, 270/300)
const COAST_RANGE = 24; // world units covered by the R channel

function buildCoastTexture() {
  const sea = new Uint8Array(COAST_W * COAST_H);
  const bed = new Float32Array(COAST_W * COAST_H);
  for (let r = 0; r < COAST_H; r++) {
    for (let c = 0; c < COAST_W; c++) {
      const i = r * COAST_W + c;
      const h = terrainHeight(
        WORLD_MIN_X + (c + 0.5) * COAST_CELL,
        WORLD_MIN_Z + (r + 0.5) * COAST_CELL
      );
      sea[i] = h < 0.06 ? 1 : 0;
      bed[i] = h;
    }
  }
  // Chamfer distance to the nearest land cell (0 on land, grows offshore).
  const d = new Float32Array(COAST_W * COAST_H);
  for (let i = 0; i < COAST_W * COAST_H; i++) d[i] = sea[i] ? Infinity : 0;
  const SQRT2 = Math.SQRT2;
  for (let pass = 0; pass < 2; pass++) {
    for (let r = 0; r < COAST_H; r++) {
      const rr = pass === 0 ? r : COAST_H - 1 - r;
      for (let c = 0; c < COAST_W; c++) {
        const cc = pass === 0 ? c : COAST_W - 1 - c;
        const i = rr * COAST_W + cc;
        const dc = pass === 0 ? -1 : 1;
        const dr = pass === 0 ? -1 : 1;
        let best = d[i];
        if (cc + dc >= 0 && cc + dc < COAST_W) best = Math.min(best, d[i + dc] + 1);
        if (rr + dr >= 0 && rr + dr < COAST_H) {
          best = Math.min(best, d[i + dr * COAST_W] + 1);
          if (cc + dc >= 0 && cc + dc < COAST_W) best = Math.min(best, d[i + dr * COAST_W + dc] + SQRT2);
          if (cc - dc >= 0 && cc - dc < COAST_W) best = Math.min(best, d[i + dr * COAST_W - dc] + SQRT2);
        }
        d[i] = best;
      }
    }
  }
  const data = new Uint8Array(COAST_W * COAST_H * 4);
  for (let r = 0; r < COAST_H; r++) {
    for (let c = 0; c < COAST_W; c++) {
      const i = r * COAST_W + c;
      const o = ((COAST_H - 1 - r) * COAST_W + c) * 4;
      data[o] = Math.min(255, Math.round((d[i] * COAST_CELL / COAST_RANGE) * 255));
      data[o + 1] = sea[i] ? 255 : 0;
      // B = seabed floor for the vertex trough clamp: the MAXIMUM seabed
      // height over sea cells in the 3x3 neighbourhood, not the centre cell
      // alone. The harbour floor spikes to -0.015 at (0,0) while cells 1
      // unit away sit at -0.25, and the clamp must respect the shallowest
      // seabed near each vertex or a trough would expose it. Land cells are
      // excluded from the max, so a nearby beach (0.22-0.25) can never lift
      // the ocean over the shoreline.
      let bedMax = bed[i];
      if (sea[i]) {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const rr = r + dr;
            const cc = c + dc;
            if (rr < 0 || rr >= COAST_H || cc < 0 || cc >= COAST_W) continue;
            const j = rr * COAST_W + cc;
            if (sea[j] && bed[j] > bedMax) bedMax = bed[j];
          }
        }
      }
      data[o + 2] = Math.max(0, Math.min(255, Math.round(((bedMax + 0.6) / 1.2) * 255)));
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, COAST_W, COAST_H);
  tex.magFilter = THREE.LinearFilter;
  // Mipmaps + anisotropy (round-4 ocean fix): WITHOUT them the distance
  // field minifies badly. A texel is 0.9 world units; at the Region camera
  // a pixel already spans ~0.6 u at the frame centre and several texels
  // toward the horizon, so a 4-tap linear sample of the wrong mip level
  // returns near-random dLand values and the foam / shallow bands flicker
  // as light-blue checkerboard patches near every shore. Mipmaps make each
  // sample an area average of the field; anisotropy 8 covers the grazing
  // -angle stretch along the view direction. (WebGL2: NPOT mipmaps are
  // legal; three 0.165 targets WebGL2.)
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * ?ocean= debug bisection (round 7): disable one ocean term live so the
 * diagonal-band culprit can be identified from ?shot=region at night.
 *   0 default, 1 flat (flat deep-blue, no fragment effects at all, no
 *   vertex swell), 2 nospec, 3 nocaps, 4 nodetail, 5 nofoam, 6 noswell
 *   (no vertex displacement), 7 nogerstner (round 13: the round-12
 *   vertical-only sine profile instead of the Gerstner sum — the A/B
 *   comparison for the new ocean). Mirrored to window.__OCEAN_DEBUG so a live
 * check can confirm which mode is active. Safe to call before createSky()
 * (the mode is stored and applied at creation) or after (pushed live to
 * the uniform — the next frame already shows it). Mode 7 is also
 * reachable from the console as window.__setOceanDebug(7): main.js is
 * outside this round's ownership, so its OCEAN_DEBUG_MODES map does not
 * list nogerstner yet — one line there (nogerstner: 7) enables the URL
 * form ?ocean=nogerstner.
 */
export function setOceanDebug(mode) {
  oceanDebugMode = mode;
  window.__OCEAN_DEBUG = mode;
  window.__setOceanDebug = setOceanDebug; // console access (mode 7 until main.js maps it)
  if (waterMat) waterMat.uniforms.uOceanDebug.value = mode;
}

export function createSky(sceneRef) {
  // --- Gradient sky dome with a sun disc ---
  // Radius 1000: the region-overview camera pulls back ~480 units from the
  // centre, so a 140-unit dome would leave the camera outside the sky.
  const skyGeom = new THREE.SphereGeometry(1000, 32, 16);
  skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: SKY_TOP[0].clone() },
      horizonColor: { value: SKY_HORIZON[0].clone() },
      sunDir: { value: new THREE.Vector3(26, 14, 12).normalize() }, // golden-hour sun (matches three-setup.js)
      sunColor: { value: new THREE.Color(0xffe9c4) },
      moonF: { value: 0 } // round 13: 0 by day, 1 at night (driven in applyLighting)
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform float moonF;
      varying vec3 vDir;
      // Small hash/value noise for the moon's maria (same hash as the
      // ocean shader — a lattice-free blotch field, not a texture asset).
      float hash21(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
                   mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      void main() {
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(h, 0.55));
        vec3 sd = normalize(sunDir);
        float s = max(dot(normalize(vDir), sd), 0.0);
        col += sunColor * (pow(s, 220.0) * 0.9 + pow(s, 8.0) * 0.18);
        // Round 13 — VISIBLE MOON: at night the disc uniform points at
        // the moon (seasons.js discDir) and sunColor is the pale moon
        // colour, but the old shader only drew a soft glow blob — no
        // edge, no surface — so the sky read as moonless. The moon now
        // gets a crisp ~2.6 deg disc (round 14: was ~1.8 deg) with
        // procedural maria: the disc
        // plane coords come from projecting vDir onto the plane
        // perpendicular to the moon direction, and two octaves of value
        // noise darken blotches across it, so it reads as a textured
        // moon, not a lamp. The glow above stays as the halo. By day
        // moonF = 0 and the sun keeps its soft disc exactly as before.
        if (moonF > 0.01) {
          vec3 vd = normalize(vDir);
          vec3 up = abs(sd.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
          vec3 tx = normalize(cross(up, sd));
          vec3 ty = cross(sd, tx);
          vec2 mc = vec2(dot(vd, tx), dot(vd, ty)) / 0.045; // round 14: disc radius ~2.6 deg (was 0.0314 / ~1.8 deg)
          float r = length(mc);
          float disc = 1.0 - smoothstep(0.94, 1.0, r);
          float maria = 0.80 + 0.20 * vnoise(mc * 1.6 + 7.3);
          maria *= 0.88 + 0.12 * vnoise(mc * 3.1 + 2.7);
          col = mix(col, sunColor * maria * 1.25, disc * moonF);
        }
        gl_FragColor = vec4(col, 1.0);
      }`
  });
  const sky = new THREE.Mesh(skyGeom, skyMat);
  sky.name = 'skyDome';
  sceneRef.add(sky);

  // --- Night stars: ~500 points on the upper dome, opacity = nightF ---
  // (one draw call, no per-frame allocation; applyLighting drives opacity).
  const starCount = 500;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const e = Math.asin(Math.random() * 0.98 + 0.02); // elevation 1..80 deg
    const r = 950;
    starPos[i * 3] = Math.cos(a) * Math.cos(e) * r;
    starPos[i * 3 + 1] = Math.sin(e) * r;
    starPos[i * 3 + 2] = Math.sin(a) * Math.cos(e) * r;
  }
  const starGeom = new THREE.BufferGeometry();
  starGeom.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starMat = new THREE.PointsMaterial({
    color: 0xffffff, size: 2.0, sizeAttenuation: false,
    transparent: true, opacity: 0, depthWrite: false, fog: false
  });
  const stars = new THREE.Points(starGeom, starMat);
  stars.name = 'stars';
  stars.frustumCulled = false;
  sceneRef.add(stars);

  // --- ONE region-wide ocean (replaces the old 80x80 harbour plane) ---
  // A single 432x270 surface centred on the region (x -169.6..+262.4,
  // z -105.3..+164.7), exactly matching the terrain bounds, so there is no
  // rectangle, no seam and no checkerboard anywhere: the harbour water is
  // this same surface, and the terrain's sea floor (y -0.6..-0.15, and
  // -0.015 in the middle of the harbour) stays below it. The old plane's
  // opaque edge cut across the harbour, and outside it the sea was the
  // terrain mesh's flat map texture — that edge + texture is what read as
  // the light-blue checkerboard inset.
  //
  // Readability from both cameras: the swell wavelength is 55 units, so
  // from the 200+ unit Region camera (45 deg FOV covers ~165 units of sea
  // vertically) a swell spans ~1/3 of the screen height, and its slope
  // (crest 0.13 over a 55-unit wavelength) plus the whitecaps, wind streaks
  // and glitter are fragment-shader effects that do not depend on vertex
  // density. From the ~60-unit play camera the 16-unit medium waves and
  // vertex displacement carry the motion. ROUND 16: vertex displacement
  // is scaled to a max crest of ~+0.06 even in a storm (was +0.47), so
  // true-scale decks/islands/quays (0.025-0.16) are not drowned; the
  // Gerstner NORMALS keep their round-15 steepness (see gerstnerWave),
  // so fresnel/specular/moon-patch/detail/foam shading is unchanged.
  // Round 13: the vertex displacement is now a true 6-train Gerstner sum
  // (see the vertex shader) instead of the old 3-train vertical-only
  // sine profile — sharp trochoid crests, a second cross swell, and
  // chop in several directions, so the sea reads as a sea at Region
  // distance and up close. ?ocean=7 (nogerstner) restores the round-12
  // profile for A/B comparison.
  const coastTex = buildCoastTexture();
  const waterGeom = new THREE.PlaneGeometry(432, 270, 216, 135);
  waterGeom.rotateX(-Math.PI / 2);
  waterMat = new THREE.ShaderMaterial({
    transparent: false,
    fog: true,
    // fwidth() in the fragment shader needs standard derivatives: core in
    // WebGL2, and this flag enables the extension on a WebGL1 fallback.
    extensions: { derivatives: true },
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uStorm: { value: 0 }, // global storm mood 0..1 (from setStormMood)
        // Up to 4 live typhoons: (x, z, radius, strength). Synced in updateSky.
        uStorms: { value: [new THREE.Vector4(0, 0, 1, 0), new THREE.Vector4(0, 0, 1, 0), new THREE.Vector4(0, 0, 1, 0), new THREE.Vector4(0, 0, 1, 0)] },
        uCoast: { value: coastTex },
        uDeep: { value: new THREE.Color(0x0d3b52) },
        uShallow: { value: new THREE.Color(0x2e9db0) },
        uSky: { value: new THREE.Color(0x9dc8e0) },
        uFoam: { value: new THREE.Color(0xeaf6f8) },
        uSunDir: { value: new THREE.Vector3(26, 14, 12).normalize() }, // golden-hour sun
        uNightF: { value: 0 }, // round 19: moon-lobe shape/strength (applyLighting)
        uOceanDebug: { value: oceanDebugMode } // ?ocean= bisection mode (round 7)
      }
    ]),
    vertexShader: /* glsl */`
      #include <fog_pars_vertex>
      uniform float uTime;
      uniform float uStorm;
      uniform vec4 uStorms[4];
      uniform sampler2D uCoast;
      uniform float uOceanDebug; // ?ocean= bisection mode (round 7)
      varying vec3 vPos;
      varying vec3 vNormalW;
      // Round 9 — swell-only vertex normal. The full vNormalW is the
      // analytic gradient of THREE wave trains sampled on the 2 u vertex
      // grid and linearly interpolated across triangles. The 55 u swell
      // (27 samples/cycle, 0.23 rad phase step per vertex) interpolates
      // essentially exactly (gradient error ~0.0002 rad), but the 7 u
      // chop is sampled at only 3.5 samples/cycle and the 16 u medium
      // at 8/cycle: linear interpolation of those sines is a zigzag,
      // with creases along every triangle diagonal and vertex normals
      // swinging up to ~0.05-0.08 rad across a single triangle. The
      // fragment shader fades to this swell-only normal at Region
      // distance, where the zigzag is what the bands are.
      varying vec3 vNormalSwell;
      varying vec2 vUv;
      varying float vCrest;
      varying float vStorm;
      float stormAt(vec2 p) {
        float s = 0.0;
        for (int i = 0; i < 4; i++) {
          vec4 st = uStorms[i];
          float d = distance(p, st.xy);
          s += st.w * (1.0 - smoothstep(st.z * 0.45, st.z, d));
        }
        return clamp(s, 0.0, 1.0);
      }
      // Sharp crests, broad shallow troughs (real-wave profile, and it keeps
      // troughs off the seabed: profile range is -0.30..+0.70 of amplitude).
      float wprof(float ph) {
        float u = 0.5 + 0.5 * sin(ph);
        return pow(u, 1.5);
      }
      // Round 13 — one TRUE Gerstner train (three.js webgl_shaders_ocean,
      // jsfiddle gz76849v): the wave displaces the surface horizontally
      // AND vertically, so crests pinch sharp and troughs flatten — the
      // trochoid profile real waves have, which a vertical-only sine
      // (wprof above) can never produce. wave = (dir.x, dir.y,
      // steepness Q, wavelength L); k = 2*PI/L; c = sqrt(g/k) deep-water
      // phase speed; f = k*(dot(D,p) - c*t); a = Q/k; the vertex moves
      // D*a*cos(f) sideways and a*sin(f) up. Q is small because a = Q/k
      // and L is in game units: Q = A*k for the wanted amplitude A (see
      // the wave table in main()). The normal comes from the
      // tangent/binormal accumulation in the jsfiddle (the exact
      // Gerstner normal, no finite differences). qScale folds the
      // coast/storm amplitude scale (and the ?ocean=flat|noswell kill
      // switch) into the normal at full round-15 steepness.
      // ROUND 16 DECOUPLING: displacement (dxz/dy) is scaled by
      // DISP_SCALE = 0.13 while tangent/binormal (the normal) are NOT.
      // Sum A = 0.32, storm qScale capped 1.3, mean lift 0.005, so the
      // worst crest is 0.32*1.3*0.13 + 0.005 = 0.059 and the worst
      // trough -0.049 (calm offshore +0.047/-0.037, near coast ~0.02).
      // The normal therefore overstates the drawn slope ~7.7x — that
      // is deliberate: it preserves the accepted round-15 sea read
      // (swell shading, fresnel bands control, moon patch, caps via
      // the remapped vCrest) while the geometry no longer clips the
      // lowered bridge deck (0.16), islands (0.035), airfield (0.03)
      // or quay (0.025). Fragment detail chop is untouched.
      void gerstnerWave(vec4 wave, vec2 p, float qScale, inout vec2 dxz, inout float dy, inout vec3 tanV, inout vec3 binV) {
        float Q = wave.z * qScale;
        float k = 6.2831853 / wave.w;
        float c = sqrt(9.8 / k);
        vec2 D = normalize(wave.xy); // unit direction (table values are unit to ~0.4%)
        float f = k * (dot(D, p) - c * uTime);
        float a = Q / k;
        float sf = sin(f);
        float cf = cos(f);
        dxz += D * (a * cf) * 0.13; // DISP_SCALE (round 16, see above)
        dy += a * sf * 0.13;
        tanV += vec3(-D.x * D.x * Q * sf, D.x * Q * cf, -D.x * D.y * Q * sf);
        binV += vec3(-D.x * D.y * Q * sf, D.y * Q * cf, -D.y * D.y * Q * sf);
      }
      void main() {
        vUv = uv;
        vec4 coast = texture2D(uCoast, uv);
        float dLand = coast.r * 24.0;    // world units to the nearest land
        float bed = coast.b * 1.2 - 0.6; // seabed / terrain height here
        // Undisplaced world position (mesh is centred on the region).
        vec4 wp0 = modelMatrix * vec4(position, 1.0);
        float storm = stormAt(wp0.xz);
        vStorm = storm;
        // Three directional wave trains. Local coords == world coords minus
        // the mesh offset, so phases are unaffected by the offset.
        vec2 p = position.xz;
        float ampScale = (0.35 + 0.65 * smoothstep(0.0, 6.0, dLand))
                       * (1.0 + 1.1 * storm + 0.35 * uStorm);
        // ?ocean= bisection (round 7): modes 1 (flat) and 6 (noswell)
        // kill the vertex swell — displacement AND its analytic gradient
        // both go to zero, so the sea is a perfect plane (vNormalW = up,
        // vCrest = 0.30 so no caps either) and any band left in those
        // modes cannot come from the vertex waves — including the
        // triangle-grid candidate: with no displacement there is no
        // per-triangle slope change for fwidth() to step across.
        float swellOn = (uOceanDebug == 1.0 || uOceanDebug == 6.0) ? 0.0 : 1.0;
        float disp;
        vec3 nFull;
        vec3 nSwellOnly;
        if (uOceanDebug == 7.0) {
          // --- LEGACY (round 12) vertical-only sine profile: the
          // ?ocean=nogerstner A/B comparison (mode 7). Round 16: its
          // displacement is scaled by 0.07 (worst storm crest
          // 0.315*2.45*0.07 = 0.054, within the same <=0.06 budget)
          // while its analytic normal gradient is unscaled, matching
          // the Gerstner decoupling. Swell 55u / medium 16u / chop 7u.
          float ph0 = dot(p, vec2(0.83, 0.55)) * 0.1142 + uTime * 0.50;
          float ph1 = dot(p, vec2(-0.45, 0.89)) * 0.3927 - uTime * 0.85;
          float ph2 = dot(p, vec2(0.94, -0.34)) * 0.8976 + uTime * 1.40;
          float s0 = sin(ph0); float c0 = cos(ph0);
          float s1 = sin(ph1); float c1 = cos(ph1);
          float s2 = sin(ph2); float c2 = cos(ph2);
          float w0 = pow(0.5 + 0.5 * s0, 1.5);
          float w1 = pow(0.5 + 0.5 * s1, 1.5);
          float w2 = pow(0.5 + 0.5 * s2, 1.5);
          disp = (0.30 * (w0 - 0.30) + 0.10 * (w1 - 0.30) + 0.05 * (w2 - 0.30)) * ampScale * swellOn * 0.07;
          // Analytic normals. d(wprof)/d(ph) = 0.75 * sqrt(u) * cos(ph).
          float d0 = 0.30 * 0.75 * sqrt(0.5 + 0.5 * s0) * c0 * 0.1142;
          float d1 = 0.10 * 0.75 * sqrt(0.5 + 0.5 * s1) * c1 * 0.3927;
          float d2 = 0.05 * 0.75 * sqrt(0.5 + 0.5 * s2) * c2 * 0.8976;
          vec2 grad = (d0 * vec2(0.83, 0.55) + d1 * vec2(-0.45, 0.89) + d2 * vec2(0.94, -0.34)) * ampScale * swellOn;
          // Swell-only gradient (55 u train, d0 term alone): same ampScale
          // and swellOn, so under ?ocean=flat / noswell it is up exactly
          // like vNormalW, and the two varyings always agree at close range.
          vec2 gradSwell = (d0 * vec2(0.83, 0.55)) * ampScale * swellOn;
          nFull = normalize(vec3(-grad.x, 1.0, -grad.y));
          nSwellOnly = normalize(vec3(-gradSwell.x, 1.0, -gradSwell.y));
        } else {
          // --- GERSTNER (round 13, default) ---
          //   #   L      dir            A      Q=A*k   c=sqrt(g/k)  role
          //   1  55 u   (0.83, 0.55)  0.13   0.0149  9.26 u/s  primary swell (kept from round 12)
          //   2  34 u   (0.31, 0.95)  0.06   0.0111  7.28 u/s  cross swell — the second swell direction that breaks the single-direction monotony at Region distance
          //   3  16 u   (-0.45, 0.89) 0.06   0.0236  5.00 u/s  medium wind waves
          //   4  11 u   (-0.91,-0.41) 0.03   0.0171  4.14 u/s  short wind waves
          //   5   7 u   (0.94,-0.34)  0.03   0.0269  3.30 u/s  chop (kept from round 12)
          //   6  4.5 u  (0.55,-0.83)  0.012  0.0168  2.65 u/s  fine chop
          // Sum A = 0.32 (the round-12 crest height), sum Q = 0.11
          // (<= 1: no looping crests). Directions fan across ~150 deg
          // (prevailing SE wind + cross swell + chop), so the sea has
          // interference structure at every scale instead of one
          // diagonal train repeated. Wavelengths and the 55 u primary
          // are unchanged from round 12, so the AA fade windows (keyed
          // to 55/16/7 u) and the round-12 moon-patch de-tilt analysis
          // still apply — the swell tilt is now SMALLER (Q1 = 0.0149
          // rad max, vs 0.0257 for the old sine profile), so the
          // de-tilt has more margin, not less. The storm scale is
          // capped at x1.3 (normal steepness cap, as round 15); with
          // DISP_SCALE the worst trough is -0.049, clear of the sea
          // skirt (raised to -0.08, round 16). Mean lift is +0.005
          // (was +0.05): sea level now sits at the true waterline so
          // 0.025-0.035 island/quay tops keep freeboard, and the
          // floor clamp below still guards the shallows.
          vec2 dxz = vec2(0.0);
          float dy = 0.0;
          vec3 tanV = vec3(1.0, 0.0, 0.0);
          vec3 binV = vec3(0.0, 0.0, 1.0);
          float qScale = min(ampScale, 1.3) * swellOn;
          gerstnerWave(vec4(0.83, 0.55, 0.0149, 55.0), p, qScale, dxz, dy, tanV, binV);
          gerstnerWave(vec4(0.31, 0.95, 0.0111, 34.0), p, qScale, dxz, dy, tanV, binV);
          gerstnerWave(vec4(-0.45, 0.89, 0.0236, 16.0), p, qScale, dxz, dy, tanV, binV);
          gerstnerWave(vec4(-0.91, -0.41, 0.0171, 11.0), p, qScale, dxz, dy, tanV, binV);
          gerstnerWave(vec4(0.94, -0.34, 0.0269, 7.0), p, qScale, dxz, dy, tanV, binV);
          gerstnerWave(vec4(0.55, -0.83, 0.0168, 4.5), p, qScale, dxz, dy, tanV, binV);
          // Swell-only normal (wave 1 alone): the round-9 fade target —
          // the fragment shader fades vNormalW to this at Region distance.
          vec3 tanS = vec3(1.0, 0.0, 0.0);
          vec3 binS = vec3(0.0, 0.0, 1.0);
          vec2 dxzS = vec2(0.0);
          float dyS = 0.0;
          gerstnerWave(vec4(0.83, 0.55, 0.0149, 55.0), p, qScale, dxzS, dyS, tanS, binS);
          nFull = normalize(cross(binV, tanV));
          nSwellOnly = normalize(cross(binS, tanS));
          disp = dy + 0.005;
          // Horizontal displacement: the vertex's world xz moves with
          // the water (up to 0.054 u storm offshore, round 16).
          // vUv stays on the undisplaced grid so the coast/foam bands
          // stay glued to the shoreline; the fragment terms that read
          // vPos move with the water, as they should.
          p = p + dxz;
        }
        // Floor clamp: never let a trough pierce the seabed. The harbour
        // floor sits as high as -0.015, so without this the harbour water
        // would break up (the old plane's troughs reached -0.11 and exposed
        // the seabed). Sea only (G channel); on land the terrain hides the
        // plane and the clamp must not lift the ocean over low shorelines.
        // Round 16 margin is +0.02 (was +0.06): troughs are now only
        // -0.049, and +0.06 would pin harbour/quay water at bed+0.06
        // (above the 0.025 quay top). +0.02 still covers the
        // sub-vertex flats found up to 0.018 above the sampled floor.
        float y = disp;
        if (coast.g > 0.5) y = max(y, bed + 0.02);
        vec3 p2 = vec3(p.x, y, p.y);
        // vCrest remapped to the reduced displacement range so the
        // whitecap threshold fires on the same relative crests as
        // round 15 (mean ~0.47, calm crest ~0.96, trough ~0).
        vCrest = clamp((disp + 0.035) / 0.085, 0.0, 1.0);
        vec4 wp = modelMatrix * vec4(p2, 1.0);
        vPos = wp.xyz;
        vNormalW = nFull;
        vNormalSwell = nSwellOnly;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <fog_pars_fragment>
      uniform float uTime;
      uniform float uStorm;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      uniform vec3 uSky;
      uniform vec3 uFoam;
      uniform vec3 uSunDir;
      uniform float uNightF;
      uniform sampler2D uCoast;
      uniform float uOceanDebug; // ?ocean= bisection mode (round 7)
      varying vec3 vPos;
      varying vec3 vNormalW;
      varying vec3 vNormalSwell; // round 9: swell-only vertex normal (see vertex shader)
      varying vec2 vUv;
      varying float vCrest;
      varying float vStorm;
      // Detail-wave height gradient, ~5.5 / 3.1 / 1.9 unit wavelengths.
      // Per fragment, so the chop reads at any camera distance.
      vec2 detailGrad(vec2 q, float t, float amp) {
        vec2 d0 = vec2(0.80, 0.60);
        vec2 d1 = vec2(-0.55, 0.83);
        vec2 d2 = vec2(0.95, -0.31);
        float p0 = dot(q, d0) * 1.15 + t * 1.6;
        float p1 = dot(q, d1) * 2.00 - t * 2.1;
        float p2 = dot(q, d2) * 3.30 + t * 2.9;
        float g0 = 0.55 * cos(p0) * 1.15;
        float g1 = 0.35 * cos(p1) * 2.00;
        float g2 = 0.22 * cos(p2) * 3.30;
        return (g0 * d0 + g1 * d1 + g2 * d2) * amp;
      }
      // Hash noise (round-5 ocean fix): a product of perpendicular sines
      // is a literal checkerboard lattice — sin(3.1x)*sin(2.7z)*sin(1.3(x+z))
      // peaks on a regular ~2-unit grid and its highest Fourier component
      // is only 1.06 units. At the Region camera that is ~3 px/cycle at the
      // frame centre and ~2.4 at the far edge, i.e. at/below Nyquist, so it
      // aliased into diagonal halftone bands; at the default camera it
      // resolves into a regular grid of white dots on the dark sea. A hash
      // has no lattice and no preferred direction, so it can never moire:
      // even under-sampled it degrades to structureless grain. hash21 is a
      // per-cell random value (for the glitter sparkle); vnoise is the
      // smooth-interpolated version (for the whitecap threshold).
      float hash21(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
                   mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      void main() {
        vec4 coast = texture2D(uCoast, vUv);
        float dLand = coast.r * 24.0;
        float storm = vStorm;
        // ?ocean=flat (round 7): flat deep-blue, no fragment effects at
        // all (and no vertex swell — see the vertex shader). If the
        // diagonal bands survive this mode they are NOT the ocean shader:
        // the suspects left are the sea skirt, the terrain satellite
        // texture, or the clouds. Fog still applies, so the flat sea
        // keeps the correct distance haze.
        if (uOceanDebug == 1.0) {
          gl_FragColor = vec4(uDeep, 1.0);
          #include <fog_fragment>
          return;
        }
        // --- Anti-aliasing by measured pixel footprint (round-5 ocean fix) ---
        // Why round 4 did not work: its ONE shared window, aa =
        // smoothstep(0.5, 2.0, fw), sits almost entirely beyond the
        // footprints the ocean ever presents. Ray-cast against the real
        // cameras (45 deg FOV, 1920x1080; fw = max(fwidth(vPos.x),
        // fwidth(vPos.z)), i.e. the GLSL value itself):
        //
        //   camera    frame pos      fw (u/px)  aa_old
        //   default   centre         0.151      0.000
        //   default   mid-high       0.279      0.000
        //   default   far (N edge)   0.380      0.000
        //   Region    centre         0.518      0.000
        //   Region    mid-low        0.394      0.000
        //   Region    far (N edge)   0.667      0.034
        //
        // (Beyond the ocean's far edge the frame shows the sea skirt, which
        // carries no high-frequency terms, so fw never grows past ~0.7 on
        // the ocean itself at either camera; the "past 2 u/px" figure only
        // applies to the infinite plane past the region.) So the round-4
        // fades were 97-100% OFF across the whole visible ocean while the
        // lattice terms were already at/below Nyquist:
        //
        //   term              finest lam   px/cycle: default ctr / Region ctr / Region far edge
        //   glitter spark     1.06 u       10.4 (resolvable dots) / 3.0 / 2.4 (aliasing)
        //   detail waves      1.91 u       21.5 / 4.8 / 4.2
        //   capNoise          2.11 u       18.1 / 5.3 / 4.1
        //   wind streaks      14.0 u       168 / 40 / 35
        //   foam wobble       5.71 u       63 / 17 / 14
        //   vertex swell      55 u         663 / 157 / 139
        //
        // Root cause: three periodic lattice terms (spark, detail, caps)
        // at 3-5 px/cycle at the Region camera, plus the spec term
        // pow(rv, 120) which inherits the detail lattice through the
        // normal and had NO fade at all. Each term now gets its OWN fade
        // window matched to its own wavelength: fade from ~6 px/cycle
        // (still crisp) to Nyquist (2 px/cycle), i.e. [lam/6, lam/2] in
        // footprint units. Near the camera (fw < ~0.2) nothing changes:
        // the chop, sparkle and caps still read as waves. The smooth
        // terms — vertex swell, fresnel, depth colour, coast foam band,
        // storm darkening — are never faded.
        //
        // Round 6 — the spec term needed its OWN fade after all, keyed
        // to the SHARPENED signal, not the lattice. The pow-120 lobe is
        // only ~6 deg wide, so the ~0.35 rad detail tilt chops the sheen
        // into bright spots ~0.2 units wide (measured on transects
        // through the midnight-moon glitter point: FWHM 0.14-0.35 u,
        // peak 0.8-0.9, 3-7% coverage, spaced 0.8-3.5 u along the
        // diagonal wave directions). At the Region camera that is
        // 0.4 px/spot in a ~2-7 px lattice: diagonal rows of white dots.
        // At the default centre it is 1.3 px/spot: the dense night
        // sparkle. Fading the DETAIL NORMAL does not fix this — it makes
        // it slightly worse: a smaller tilt spends more time near
        // alignment, so at the Region effective amplitude the spots are
        // WIDER (0.35 u) and MORE numerous (7.4% coverage) than at full
        // amplitude. So the detail spec now fades to a BROAD sheen
        // computed from the smooth vertex normal only (aaSpec, below):
        // the sheen is ~30 units wide around the glitter point and never
        // fades; only the dot field goes. The glitter term had the same
        // error one order down: its window was matched to the 1.11 u
        // spark CELLS, but its pow-600 glints are ~0.08 u (0.15 px at
        // Region), so the old [0.18, 0.53] window left ~34% of it
        // active on the nearest Region water (fw 0.39) as random white
        // speckles; it now completes at 0.35.
        float fw = max(fwidth(vPos.x), fwidth(vPos.z));
        float aaSpark = smoothstep(0.18, 0.35, fw);  // 1.11 u spark cells, ~0.08 u glints
        float aaSpec = smoothstep(0.10, 0.30, fw);   // ~0.2 u spec bright spots: 2 px -> sub-pixel
        // Round 7 — the round-5/6 windows still left the two noisiest
        // terms live at the Region camera: aaCap completed at fw 1.05,
        // so at the Region centre (fw 0.518) the cap value-noise was
        // only ~14% faded and the 2.4 u cells chopped the swell-crest
        // foam into diagonal rows of white dots (day) / a grey-white
        // checkerboard (night); aaDetail completed at 0.95, so the
        // 1.9 u detail tilt was still ~76% active at the Region centre
        // and chopped fresnel/depth into diagonal bands. Measured
        // footprints (round-5 table, same cameras):
        //   default centre 0.151, mid-high 0.279, far (N edge) 0.380;
        //   Region mid-low 0.394, centre 0.518, far (N edge) 0.667.
        // Both windows now start above the default-centre footprint (the
        // close-up is untouched: fade 0 at fw <= 0.20) and complete at
        // 0.40, just above the smallest footprint the Region frame ever
        // presents (0.394): at Region both terms are >= 99% faded across
        // the whole frame, and caps depend only on the smooth vertex
        // crest (vCrest). Cost: at the default camera's mid-high water
        // (fw 0.279) caps lose ~43% of their noise and detail ~35% of
        // its tilt — the far water goes smoother, which is the correct
        // anti-aliasing trade (those wavelengths are 7-9 px/cycle there,
        // already marginal). NOTE: with the noise fully faded the caps
        // were SMOOTH swell-crest bands (~14 u wide, 55 u apart, ~33%
        // foam mix at a typical calm night crest) — the dotted /
        // checkerboard character was gone, but the bands themselves
        // remained, and live ?ocean=nocaps killed them while the default
        // still showed them. Round 8: the cap AMPLITUDE now fades with
        // the same window (cap *= 1.0 - aaCap, below), so at Region the
        // sea keeps only swell / fresnel / depth colour and the moon
        // patch — no whitecaps at all — while the close-up keeps full caps.
        // Round 14: the "both windows" claim above is stale for aaCap —
        // its window is now (0.04, 0.09) (see the note at the aaCap
        // definition and the whitecaps comment below); only aaDetail
        // still uses (0.20, 0.40).
        // Round 15: aaDetail moved too — see the note at its definition.
        // Round 14: the aaCap window moved to (0.04, 0.09) — see the
        // whitecaps comment below. aaDetail keeps the (0.20, 0.40)
        // window: the detail chop is NOT a stripe contributor at the
        // default SE sea (nodetail changes nothing there), so it stays.
        // Round 15 — that round-14 claim is WRONG, and the 10 u-smoothed
        // sd it rested on was blind to the live stripes (a 10 u box
        // smooth of a ~9 u-period sine averages to ~zero: the live band
        // period is ~30 px on screen, ~9 u along the ground track, so
        // the metric only ever saw the 55 u caps crests). The stripes
        // ARE the detail chop, read through fresnel: the detailGrad
        // tilt is up to ~0.8 rad (amp 0.38 x summed gradients ~2.0),
        // and at the default camera's grazing view fresnel (pow 3,
        // 0.55 mix to sky) turns that tilt into alternating light/dark
        // bands — the 5.5 u train (dir (0.80,0.60)) dominates (removing
        // it alone: band energy 0.328 -> 0.207), the 3.1 u train is
        // second (0.291), the 1.9 u train negligible. Node harness
        // (/tmp/r15/harness.mjs — GPU-faithful: per-vertex Gerstner
        // attributes on the 2 u grid, barycentric interpolation across
        // the real triangles, full fragment shader, default camera,
        // Spring Day 08:00, uTime 5.4): full band fraction 0.328, sd
        // 0.088, peak period ~33 px (live JPEG: 0.15-0.25, sd 0.06-0.12,
        // peak ~30 px); noDetail collapses it to 0.045 / 0.053 — the
        // noDetail floor — while flatNormal, swellOnly, every single
        // Gerstner train, caps, spec, glitter, streaks A/B and mottling
        // change nothing (rmsDiff <= 0.007). The sun is NOT involved:
        // noon gives byte-identical band numbers (fresnel reads N and
        // V only; spec is ~0 across this sea at 08:00). The old window
        // (0.20, 0.40) was keyed to the 1.91 u train's Nyquist, but the
        // 5.5 u train is still well resolved at fw 0.3 (18 px/cycle) —
        // the problem is not aliasing, it is the grazing fresnel gain,
        // and fw is the grazing proxy, so the window moves to
        // (0.04, 0.10): ?shot=hk (fw 0.01-0.03) keeps full chop, the
        // default sea (fw 0.06-0.41) loses it, Region (fw >= 0.39) is
        // unchanged (detail was already 0 there). The chop survives
        // only where the view is steep enough that fresnel is ~0, so
        // the tilt prints through spec sparkle, not as bands. Same
        // "close-up only" trade as round 14's caps; the sea keeps its
        // streaks, mottling and swell shading (rendered before/after
        // in /tmp/r15/full.png vs w1.png). Measured with the new
        // window: band fraction 0.045 / sd 0.053 at 08:00, 12:00 and
        // 16:00 (identical — sun-independent) and at uTime 100/137.
        float aaDetail = smoothstep(0.04, 0.10, fw); // 1.91 u detail waves
        // Round 14 — caps are CLOSE-UP ONLY now (see the whitecaps
        // comment below for the diagnosis + numbers): the window moved
        // from (0.18, 0.40) to (0.04, 0.09). ?shot=hk (fw 0.01-0.03)
        // keeps full caps; the default view's SE sea (fw 0.072-0.126)
        // and centre (fw 0.151) lose them; Region (fw >= 0.39) is
        // unchanged (caps were already 0 there).
        float aaCap = smoothstep(0.04, 0.09, fw);    // 2.11 u cap noise
        // Round 9 — fade the vertex swell's LIGHTING at Region distance.
        // Diagnosis (the zigzag is the per-vertex NORMAL, not the crest):
        // vCrest drives only the caps, and the caps are already exactly
        // 0 at Region (cap *= 1.0 - aaCap, aaCap = 1 for fw >= 0.40;
        // round 8 live: default ?shot=region looks IDENTICAL to
        // ?ocean=nocaps, yet both still band) — so per-vertex crest
        // interpolation is ruled out as the cause. What is left that the
        // vertex swell feeds is the normal: vNormalW is the analytic
        // gradient of the 55/16/7 u trains sampled on the 2 u grid and
        // linearly interpolated across triangles. The 7 u chop sits at
        // 3.5 samples/cycle and the 16 u medium at 8/cycle, so their
        // interpolated normal is a zigzag with creases along every
        // triangle diagonal (vertex normals swing ~0.05-0.08 rad across
        // one triangle); the 55 u swell at 27 samples/cycle is
        // essentially exact. The only brightness terms reading that
        // normal at Region are fresnel (pow 3) and the broad spec
        // (pow 120) — both nonlinear in N, so the creases print as
        // diagonal white dot rows / zigzag bands (fresnel alone is a
        // ~10-20% modulation on the dark night sea, ~3% by day, and the
        // spec spots ride on top near the glitter patch). That matches
        // the bisection exactly: noswell zeroes grad so N = up and the
        // bands die; nospec removes only the spec while the fresnel
        // zigzag survives, so the bands survive; nodetail / nofoam /
        // nocaps never touch the vertex normal, so they change nothing;
        // flat returns before any of it. The displacement itself cannot
        // band — x/z are undisplaced (fwidth, streaks, caps, foam all
        // read x/z only) and the +/-0.30 u height is ~0.6 px at Region
        // and tilts V by ~0.0007 rad — so the displacement amplitude is
        // left alone; only its lighting contribution is faded. The fade
        // uses the same window as the cap/detail fades, keyed to the
        // triangle screen size (2 u / fw px: 13 px at the default
        // centre, ~3.9 px at the Region centre, ~3.0 px at the Region
        // far edge — the zigzag only aliases once triangles drop to a
        // few px):
        //   default centre  fw 0.151 -> aaSwell 0.00 (full waves)
        //   default mid-high fw 0.279 -> 0.43
        //   default far     fw 0.380 -> 0.98
        //   Region mid-low  fw 0.394 -> 1.00 (0.998)
        //   Region centre   fw 0.518 -> 1.00
        //   Region far      fw 0.667 -> 1.00
        //   ?shot=hk        fw 0.01-0.03 -> 0.00 (full waves)
        // At Region the sea therefore keeps only the smooth swell-only
        // normal: broad swell shading, fresnel and the single smooth
        // moon patch — no medium/chop zigzag in either term that reads
        // the normal. The default camera's far water goes smoother, the
        // same anti-aliasing trade round 7 already accepted for caps
        // and detail (aaDetail is already 0.97 faded at fw 0.38).
        float aaSwell = smoothstep(0.18, 0.40, fw); // vertex-normal zigzag: 7 u chop / 16 u medium on the 2 u grid
        float aaFoam = smoothstep(0.95, 3.0, fw);    // 5.7-6.3 u foam wobble/pulse
        float aaFar = smoothstep(2.3, 7.0, fw);      // 14 u wind streaks
        // Round 13 — the detail chop is three sine trains, i.e. a
        // lattice like the round-5 glitter was; at close range it reads
        // as regular corduroy. Its amplitude is now modulated by slow
        // value noise (~16 u cells), so the chop comes in patches
        // instead of endless parallel bands. The modulation is smooth
        // and low-frequency, so it cannot alias; the aaDetail fade
        // still removes the whole term at Region distance.
        float chopMod = 0.65 + 0.7 * vnoise(vPos.xz * 0.06 + vec2(uTime * 0.05, -uTime * 0.04));
        vec2 dg = detailGrad(vPos.xz, uTime, 0.38 * (1.0 + 1.4 * storm + 0.3 * uStorm) * (1.0 - aaDetail) * chopMod);
        // ?ocean=nodetail (round 7): kill the fragment detail-wave tilt outright.
        if (uOceanDebug == 4.0) dg = vec2(0.0);
        // Round 9: fade the vertex normal to the swell-only normal with
        // the footprint (aaSwell, above). nVert is what BOTH normal
        // consumers use — the main normal N (fresnel / spec / glitter)
        // and the broad sheen R0 below — so the moon patch is smoothed
        // by the same fade that smooths the fresnel; fading only N
        // would leave the patch striped.
        vec3 nVert = normalize(mix(vNormalW, vNormalSwell, aaSwell));
        vec3 N = normalize(nVert + vec3(-dg.x, 0.0, -dg.y));
        // Depth colour: turquoise shallows within ~9 units of a coast,
        // deep blue offshore. Storm darkening: local (near a typhoon) plus
        // the global mood.
        float shallowF = 1.0 - smoothstep(1.0, 9.0, dLand);
        vec3 col = mix(uDeep, uShallow, shallowF * 0.85);
        col *= 1.0 - 0.42 * storm;
        col *= 1.0 - 0.15 * uStorm;
        vec3 V = normalize(cameraPosition - vPos);
        float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        col = mix(col, uSky, fres * 0.55);
        // Sun glitter: broad sheen + high-frequency sparkle, brighter along
        // the wind streaks.
        vec3 R = reflect(-normalize(uSunDir), N);
        float rv = max(dot(R, V), 0.0);
        // Broad sheen from the SMOOTH vertex normal only (round 6): the
        // moon/sun glitter path itself, ~30 units wide around the point
        // where the reflected disc aligns with the camera, and it never
        // fades — it is what Region must keep. The detail-modulated spec
        // is a field of ~0.2-unit bright spots (see aaSpec above) that
        // are sub-pixel at the Region camera and ~1 px at the default
        // centre, so it fades to the broad sheen over fw 0.10..0.30:
        // the close-up chop keeps its sparkle, Region keeps only the
        // smooth sheen. (Fading the detail normal instead cannot work:
        // a smaller tilt aligns MORE often, so the spots get wider and
        // more numerous — measured 0.35 u / 7.4% at Region amplitude
        // vs 0.26 u / 5.3% at full amplitude.)
        // Round 12 — the broad sheen must not read the swell TILT at
        // Region distance. Round 9's fade leaves nVert as the swell-only
        // normal, and "swell-only" is not flat: the 55 u train tilts it
        // up to +-0.0197 rad along (0.83, 0.55), and the pow-120 lobe is
        // only ~0.11 rad wide, so where the lobe is already misaligned
        // (the patch flanks) the tilt modulates the sheen to FIRST order
        // — the round-11 diagonal bands. Measured on the real Region
        // camera (ray-cast, /tmp/moon12.mjs): d(s) = spec(tilted) minus
        // spec(flat) along the swell direction oscillates +-0.23
        // (p2p 0.40-0.46, rms 0.12, peaks every ~48 u = the 55 u swell),
        // while every other term is dead at the patch — caps p2p <=0.004
        // along-swell (aaCap >= 0.98), fresnel <= 0.003, glitter exactly
        // 0, streakSpec = 1 (aaSpec = 1). Across the swell direction
        // d(s) is only 0.02-0.04, which is why the bands read as
        // diagonal stripes, not a grid. At the patch CENTRE the tilt is
        // second-order only (<= 9% dip, locally flat near a tilt
        // extremum) — that is why round 10's magnified centre check read
        // smooth while the whole-band view still striped. The prime
        // suspect (patch on near water, fw < 0.40) is REFUTED by the
        // same numbers: at full night anchorF = 1, so the patch is
        // pinned at the (46.4, 120) anchor at EVERY night hour and
        // season — Spring 22:00 and Summer 23:00 give byte-identical
        // patch geometry (fw 0.382..0.571, all aa = 1.00 at the centre)
        // and identical d(s) profiles at the same uTime; only the swell
        // phase moves. So the sheen's normal blends to flat-up over fw
        // 0.28..0.38: the window completes just above the patch core's
        // lowest footprint (0.373 on a 0.5 u transect, 0.382 on the 2 u
        // grid), starts above the default camera's mid-high water
        // (0.279) and far above ?shot=hk (0.01-0.03), so the close-up
        // keeps its full swell-tilted glitter and the default centre
        // and mid-high water are untouched; only the default far water
        // (0.380, already 0.98 faded for caps/detail/swell) goes fully
        // smooth, the same anti-aliasing trade rounds 7/9 accepted.
        // The fresnel / base-colour path still reads N (with the swell
        // tilt), so the sea keeps its broad swell shading — only the
        // narrow spec lobe is de-tilted, and the patch stays present
        // (spec still 1.0 at the anchor) and smooth at every sampled
        // time/season. ?ocean= modes are unaffected: flat returns
        // before this, nospec skips the add, noswell already makes
        // nVert flat, and nocaps/nodetail/nofoam never touch R0.
        // Round 18: de-tilt window (0.28, 0.38) -> (0.16, 0.30). The
        // Default camera (~121 u) presents fw ~0.15-0.35 across the
        // south sea, so the old window left the moon patch partially
        // swell-tilted there (not smooth); HK close-up (fw 0.01-0.03)
        // is still untouched.
        // Round 19 — round 18's night lobe was a gross overshoot at
        // Region distance and is replaced. Measured on the Region
        // camera (46.4, 448, 349) with the patch anchored at
        // (46.4, 120), 503 u away: pow-42 has a 10.4 deg half-max
        // angle (pow-120: 6.2 deg), so at 1.5x amplitude plus the
        // pow-6 halo at 0.10 (27 deg half-max — effectively the
        // whole sea) the add peaked at RGB (1.59, 1.52, 1.30) on a
        // ~0.05 night sea: a clipped white disc, >0.5 add out to
        // +-126 u in x and +126/-163 u in z, >0.1 out to +-218 u
        // in x and +201/-315 u in z (the whole visible sea).
        // The night lobe is now an ANISOTROPIC Gaussian in the
        // view/reflection deviation, elongated along the reflection
        // azimuth (the moon-glitter path): sigma 0.10 rad along,
        // 0.040 rad across, at 0.36x amplitude in pale silver-blue
        // (add below), halo pow-32 at 0.02. Peak add is then
        // ~(0.28, 0.31, 0.36) — clearly moonlit against the night
        // sea, nowhere near clipping — with half-max half-widths
        // ~26 u across / +67/-76 u along at Region, >0.1 only
        // within ~35 u across / +89/-106 u along: one smooth
        // elongated reflection column, no disc, no sea-wide wash.
        // Day (uNightF = 0) keeps pow-120 at 1.0x warm exactly.
        vec3 nSpec = normalize(mix(nVert, vec3(0.0, 1.0, 0.0), smoothstep(0.16, 0.30, fw)));
        vec3 R0 = reflect(-normalize(uSunDir), nSpec);
        float rv0 = max(dot(R0, V), 0.0);
        // Tangent basis at R0: ePerp across the reflection azimuth,
        // eAlong along it. The epsilon keeps ePerp defined when R0
        // is (near-)vertical, e.g. a top-down orbit over the anchor.
        vec3 ePerp = normalize(cross(vec3(0.0, 1.0, 0.0), R0) + vec3(0.00001, 0.0, 0.0));
        vec3 eAlong = cross(R0, ePerp);
        vec3 dev = V - R0;
        float devAlong = dot(dev, eAlong) / 0.10;
        float devAcross = dot(dev, ePerp) / 0.040;
        float moonLobe = exp(-0.5 * (devAlong * devAlong + devAcross * devAcross));
        float specBroad = mix(pow(rv0, 120.0), moonLobe, uNightF);
        float spec = mix(pow(rv, 120.0), specBroad, aaSpec);
        // Glitter is the sharpest term in the shader (pow 600 of a normal
        // that already carries the detail waves). Its old spark was a
        // product of three perpendicular sines — a regular lattice whose
        // finest component is 1.06 units, ~3 px/cycle at the Region centre
        // and a resolvable dot grid at the default camera. It is replaced
        // by a per-cell hash sparkle: ~1.1-unit cells, a random ~45% of
        // them glinting, each twinkling smoothly on its own hash phase, so
        // there is no lattice to alias and no regular dot grid up close.
        // The glitter fades out with its own window (aaSpark): the broad
        // spec sheen above survives at distance, the sparkle does not.
        // Round 6: the window's completion moved from 0.53 to 0.35 —
        // the pow-600 glints inside the cells are only ~0.08 units
        // (0.15 px at Region), so the old window left ~34% of the
        // glitter active on the nearest Region water (fw 0.39) as
        // random white speckles. The start (0.18, cells at 6 px) is
        // unchanged, so the default close-up keeps its full sparkle.
        float hSpark = hash21(floor(vPos.xz * 0.9));
        float twinkle = 0.5 + 0.5 * sin(uTime * 2.2 + hSpark * 39.0);
        float spark = step(0.55, hSpark) * twinkle;
        float glitter = pow(rv, 600.0) * spark * 2.0 * (1.0 - aaSpark);
        // Wind streaks: long bands along the prevailing wind (SE -> NW),
        // ~14 units apart, slowly drifting. They survive much farther than
        // the chop (~40 px/cycle at the Region centre) and only fade once
        // the footprint approaches their own wavelength (aaFar).
        // Round 13 — two crossing sets + hash wobble: the old single set
        // was one family of parallel 14 u bands, i.e. another lattice —
        // at Region distance it read as corduroy, not sea. The second
        // set runs ~70 deg across the first (the cross-swell direction)
        // and a low-frequency hash wobble bends both, so the streaks
        // read as wind-blown patches, not parallel rules.
        vec2 windDir = vec2(-0.55, -0.83);
        vec2 windPerp = vec2(0.83, -0.55);
        float wob = vnoise(vPos.xz * 0.03 + vec2(uTime * 0.02, -uTime * 0.015)) * 2.4;
        float streakCoord = dot(vPos.xz, windPerp) * 0.45
          + sin(dot(vPos.xz, windDir) * 0.06 + uTime * 0.10) * 1.6
          + sin(dot(vPos.xz, windDir) * 0.11 - uTime * 0.18) * 1.2
          + wob;
        float streakA = 0.5 + 0.5 * sin(streakCoord);
        vec2 crossDir = vec2(0.31, 0.95);
        vec2 crossPerp = vec2(0.95, -0.31);
        float streakCoordB = dot(vPos.xz, crossPerp) * 0.33
          + sin(dot(vPos.xz, crossDir) * 0.05 - uTime * 0.07) * 1.8
          + wob * 0.7;
        float streakB = 0.5 + 0.5 * sin(streakCoordB);
        float streak = streakA * 0.65 + streakB * 0.35;
        streak = mix(streak, 0.5, aaFar);
        // ?ocean=nospec (round 7): no sun/moon glitter at all. And the
        // broad sheen at distance is ONE soft patch, not a striped one:
        // the wind streaks would chop it into ~3 diagonal bands
        // (0.55..1.3x across a ~44 u patch), so the streak's grip on the
        // spec fades out with aaSpec — the close-up keeps its streaky
        // glitter, Region keeps a smooth patch.
        // Round 10 — the +-5% streak modulation of the base colour MUST
        // run BEFORE the spec/glitter add, not after it (it used to be
        // the line below the if-block). The streak pattern itself is
        // not the problem: it is a well-resolved 14 u texture (~33 px
        // per band at Region, far from Nyquist) and aaFar rightly
        // leaves it alone. The problem is what it multiplies. After
        // the add, col holds the bright moon patch (spec peak ~1.0
        // on a ~0.1 night sea), so the modulation prints its diagonal
        // bands — bent into chevrons by the two drift sines in
        // streakCoord — straight across the patch at +-5% of ~1.0,
        // i.e. a 0.10 peak-to-peak swing against a 0.1 background:
        // plainly visible stripes, strongest at the patch centre.
        // Every other suspect was already ruled out by the measured
        // footprint AT the patch (ray-cast, Region camera, 45 deg
        // FOV, 1920x1080): the patch (specBroad > 0.1) spans fw
        // 0.381..0.555, anchor fw 0.424, so at the patch aaSpec = 1
        // (detail spec fully replaced by specBroad), aaSpark = 1
        // (glitter exactly 0), aaDetail >= 0.97 and aaSwell >= 0.98
        // (detail tilt and vertex zigzag both faded out), and R0
        // already uses the smooth nVert. That is why the bisection
        // reads the way it does: nospec removes the bright patch the
        // streak multiplies (the +-5% on the bare dark sea is
        // ~0.005, invisible), while noswell / nocaps / nodetail
        // never touch the streak x spec product, so the stripes
        // survive all three. Moving this one line before the add
        // keeps the streak as the water's own texture (base sea only,
        // unchanged at close range where fw is 0.01-0.15 and the
        // close-up keeps its streaky glitter via streakSpec) while
        // the patch is added after it, unmodulated — so default at
        // Region is as smooth as nospec, with the patch kept.
        // Round 13 — large-scale sea mottling: smooth value noise at
        // ~50 u cells, +-4% on the base colour. It is far above Nyquist
        // at every camera (50 u = 100+ px/cycle at Region), so it never
        // aliases and never fades — it is the sea's own large-scale
        // texture at Region distance, where the chop and caps are (by
        // design) fully faded out. Applied to the base colour only,
        // before the spec add (round-10 rule: nothing that multiplies
        // after the add may carry structure across the moon patch).
        float mott = vnoise(vPos.xz * 0.02 + vec2(uTime * 0.010, -uTime * 0.008));
        col *= 0.96 + 0.08 * mott;
        col *= 1.0 + (streak - 0.5) * 0.10;
        if (uOceanDebug != 2.0) {
          float streakSpec = mix(0.55 + 0.75 * streak, 1.0, aaSpec);
          // Round 19 night patch (see lobe above): amplitude
          // 1.0x by day -> 0.36x at night, colour warm sun ->
          // pale silver-blue moonlight, halo pow-6/0.10 ->
          // pow-32/0.02. Terrain moonlight floors and the point
          // city lights are untouched, so night readability does
          // not depend on this term. Nothing structured multiplies
          // after this add (round-10 rule).
          vec3 specCol = mix(vec3(1.0, 0.95, 0.8), vec3(0.72, 0.80, 0.95), uNightF);
          col += specCol * spec * streakSpec * mix(1.0, 0.36, uNightF);
          col += vec3(0.85, 0.90, 1.0) * pow(rv0, 32.0) * 0.02 * uNightF;
          col += vec3(1.0, 0.95, 0.85) * glitter * 1.4;
        }
        // Whitecaps on crests — the threshold drops near typhoons and as the
        // storm mood rises, so rough seas spread with the storm. capNoise
        // was another perpendicular-sine product (~2.1 u lattice, 5.3
        // px/cycle at the Region centre, old fade 0.000 there), so it
        // chopped the crest bands into a checkerboard of foam dots; it is
        // now smooth value noise at the same ~2.4 u cell size, slowly
        // advected, and its deviation from its own mean fades out with
        // the footprint (aaCap). Round 8 — the cap AMPLITUDE fades with
        // that same window (cap *= 1.0 - aaCap, below): the cap TERM
        // itself (smoothstep on vCrest) still fired wherever the swell
        // crest was high, and the crest field runs diagonally, so the
        // threshold cut across the 2 u triangle grid as zigzag /
        // checkerboard bands at Region. Fading the noise alone could
        // never fix that — only removing the caps at distance does.
        // At Region footprints (fw >= 0.40) caps are exactly 0; at
        // ?shot=hk (fw 0.01-0.03) the factor is exactly 1, so the
        // close-up is untouched. (Round 14: the default centre
        // (fw ~0.15) now also has caps exactly 0 — see below.) Storm caps
        // fade with the same factor (the storm darkening and rough-sea
        // swell stay — only the white foam goes).
        // Round 14 — the DEFAULT view's SE sea still striped, and the
        // ablation says why (node harness, /tmp/r14/harness2.mjs — the
        // fw there is the real ray/plane Jacobian, validated against
        // the round-5 table: frame-centre fw 0.151 exactly): the
        // visible SE sea is fw 0.072-0.126, i.e. BELOW the old window's
        // start, so every AA fade was 0 there and caps fired at full
        // strength — while streaks / detail / mottling / swell-normal
        // ablations changed nothing (10 u-smoothed sd 0.091-0.101 in
        // every direction either way), noCaps collapsed the 10 u-
        // smoothed luminance sd to 0.003-0.024 (4-30x down). The caps
        // ARE the stripes: vCrest gates foam on the swell-crest lines,
        // so at default distance the sea shows 1-3 long diagonal foam
        // bands (cap profile along one transect: 0.00 0.12 0.56 0.00
        // 0.00 0.00 0.13 0.81 ...) on a sea whose broad swell shading
        // is invisible (across-swell sm sd 0.003 with caps off) — foam
        // lines floating on a flat sea, not foam on waves. Large-scale
        // noise gates were tried and REJECTED: a 30 u gate did nothing
        // (identical cap profile), a 50 u gate carved its own 50 u
        // bands (one transect's sm sd 0.101 -> 0.132). The fix is the
        // window itself: caps fade over fw 0.04-0.09, so they survive
        // only where they read as foam texture (?shot=hk, fw 0.01-0.03,
        // and the nearest default water) and are gone where they read
        // as stripes. Measured: SE-sea 10 u-smoothed sd 0.101 -> 0.017
        // (across-streak), 0.091 -> 0.008 (across-swell), 0.088 ->
        // 0.015 (across-cross) at uTime=100 — at the noCaps floor — and
        // 0.091 -> 0.020 on the worst uTime=137 transect. TRADE-OFF,
        // stated: the default view (centre fw 0.151) loses whitecaps
        // entirely, including the storm-boosted caps near typhoons
        // (the storm darkening, bigger swell and 2.4x detail chop stay
        // — only the white foam goes, same trade rounds 7/9 accepted
        // for the far water). ?ocean=nocaps / flat / noswell /
        // nodetail / nofoam are unaffected; the round-12 moon-patch
        // de-tilt (nSpec/R0) is untouched and re-verified (harness3:
        // max rendered-vs-flat residual 0.000003).
        float capNoise = vnoise(vPos.xz * 0.42 + vec2(uTime * 0.11, -uTime * 0.08));
        capNoise = mix(capNoise, 0.5, aaCap);
        float cap = smoothstep(0.60, 0.88, vCrest * (0.72 + 0.45 * capNoise) + storm * 0.30 + uStorm * 0.12);
        cap *= 1.0 - aaCap;
        // ?ocean=nocaps (round 7): no whitecaps.
        if (uOceanDebug != 3.0) col = mix(col, uFoam, cap * 0.85);
        // Coast foam: ~1.8-unit band hugging every shoreline (harbour and
        // Pearl River estuary included, via the coastline texture), animated
        // edge, stronger in storms. The band itself comes from the mipmapped
        // distance field, so it stays smooth at any distance; only the
        // wobble and the along-shore pulse (7-10 u) fade with the footprint
        // (aaFoam, matched to their ~6 u wavelength).
        float foamWob = (sin(dot(vPos.xz, vec2(0.8, 0.6)) * 1.1 + uTime * 1.1) * 0.5
                      + sin(vPos.x * 0.5 - uTime * 0.7) * 0.35) * (1.0 - aaFoam);
        // Round 18: band 1.8 u -> 1.15 u and mix 0.7 -> 0.42. The
        // old absolute-width band was wider than the small south
        // islands themselves (Lamma ~3 u across) and rendered as a
        // bright white rim around a dark disc; the shoreline cue
        // now comes from the pale sand vertex colour on the land
        // side (map.js) plus this narrower, softer foam line.
        // Storm boost unchanged, so storm coasts still foam up.
        // Round 22: at night only, the band widens slightly
        // (1.15 -> 1.30 u) and mixes stronger (0.42 -> 0.52), so
        // the water side of the coast rim defines the south
        // islands against the dark-blue sea alongside map.js's
        // land-side rim. uNightF = 0 by day, so the day foam is
        // bit-identical; the moon column (spec, above) is
        // untouched and stays smooth.
        // Round 23: islands still read as black discs live, so the
        // night foam edge strengthens a step more (band 1.38 u,
        // mix 0.60) alongside map.js's doubled island floor/rim.
        // Foam colour/sea/moon column unchanged — coast definition
        // only, still a soft pulse-averaged edge, not a white ring.
        // Round 25: band narrows back to 1.22 u at mix 0.62 — a
        // crisper shoreline line instead of a wide pale halo ring
        // around a dark island; map.js now carries the interior.
        // Round 26: islands still black live, so the water-side
        // rim firms up a step (1.28 u, mix 0.70) with map.js's
        // stronger land-side rim; moon column/spec untouched.
        float foamBand = 1.0 - smoothstep(0.15, mix(1.15, 1.28, uNightF), dLand + foamWob * 0.35); // round 26 night band
        float foamPulse = 0.5 + 0.5 * sin(uTime * 0.9 + vPos.x * 0.8 + vPos.z * 0.6);
        foamPulse = mix(foamPulse, 0.75, aaFoam);
        float foamAmt = foamBand * (0.55 + 0.35 * foamPulse);
        foamAmt *= 1.0 + 0.8 * storm;
        // ?ocean=nofoam (round 7): no coast foam band.
        if (uOceanDebug != 5.0) col = mix(col, uFoam, clamp(foamAmt, 0.0, 1.0) * mix(0.42, 0.70, uNightF)); // round 26 night mix
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
      }`
  });
  waterMesh = new THREE.Mesh(waterGeom, waterMat);
  waterMesh.position.set(46.4, 0.0, 29.7); // region centre: x -169.6..+262.4, z -105.3..+164.7
  waterMesh.name = 'ocean';
  sceneRef.add(waterMesh);

  // --- Sea skirt to the horizon (round 4: floating slab fix) ---
  // The region ocean ends exactly at the region bounds, so from any
  // pulled-back camera the 432x270 slab floated in a grey-blue void (the
  // sky dome's flat below-horizon colour) and clouds drifted over nothing.
  // A 1200-unit disc at y = -0.08 extends the sea to the horizon: it sits
  // below the deepest wave trough (-0.049 storm, round 16; was -0.45
  // when troughs reached -0.37, which would now leave a 0.45 step at
  // the region edge), is hidden under the
  // region ocean inside the bounds, and carries no high-frequency terms at
  // all — a flat disc cannot alias — just the same deep/sky water colours,
  // fogged exactly like the ocean, then blended to the dome's horizon
  // colour by camera distance so the sea meets the sky with no line.
  // Uniforms are driven in applyLighting() beside the ocean's.
  const skirtGeom = new THREE.CircleGeometry(1200, 64);
  skirtGeom.rotateX(-Math.PI / 2);
  skirtMat = new THREE.ShaderMaterial({
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uDeep: { value: new THREE.Color(0x0d3b52) },
        uSky: { value: new THREE.Color(0x9dc8e0) },
        uHorizon: { value: new THREE.Color(0xbfe0f2) }
      }
    ]),
    vertexShader: /* glsl */`
      #include <fog_pars_vertex>
      varying vec3 vPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vPos = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <fog_pars_fragment>
      uniform vec3 uDeep;
      uniform vec3 uSky;
      uniform vec3 uHorizon;
      varying vec3 vPos;
      void main() {
        // Grazing view = sky reflection, looking down = deep water.
        vec3 V = normalize(cameraPosition - vPos);
        float fres = pow(1.0 - max(V.y, 0.0), 3.0);
        vec3 col = mix(uDeep, uSky, fres * 0.5);
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
        // Sea meets sky: past ~600 units the disc dissolves into the
        // dome's horizon colour, so there is no line where the skirt ends
        // and no step against the fogged ocean at the region edge (the fog
        // chunk above already matches the ocean's fog at the same range).
        float dist = distance(cameraPosition, vPos);
        float hf = smoothstep(600.0, 1400.0, dist);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uHorizon, hf);
      }`
  });
  const skirt = new THREE.Mesh(skirtGeom, skirtMat);
  skirt.position.set(MAP_OFFSET_X, -0.08, MAP_OFFSET_Z);
  skirt.name = 'seaSkirt';
  sceneRef.add(skirt);

  // --- Drifting clouds ---
  // Round 3 had 24 clouds of 4-7 puffs at scale 2.5-10, y 26-48, opacity
  // 0.85, orbiting the ORIGIN — i.e. orbiting Hong Kong itself at radius
  // 25-250 — so huge opaque white ellipsoids regularly sat between the
  // default camera and HK and blocked the island for long stretches.
  // Round 4: 14 clouds, smaller (puff scale 1.5-4.5, 3-5 puffs, ~10 units
  // across instead of ~25), higher (y 85-130, above the default camera's
  // sightline to HK), half-transparent (opacity 0.5 — you can see the
  // game through them), and orbiting the REGION centre at radius 130-280.
  // The region centre is ~55 units from HK, so the closest any cloud ever
  // comes to HK is 130 - 55 = ~75 units: no cloud ever crosses the harbour
  // view. With the sea skirt they drift over water wherever they go.
  cloudMat = new THREE.MeshLambertMaterial({
    color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.25,
    transparent: true, opacity: 0.5
  });
  const puffGeom = new THREE.SphereGeometry(1, 20, 14);
  for (let i = 0; i < 14; i++) {
    const cloud = new THREE.Group();
    const puffs = 3 + Math.floor(Math.random() * 3);
    for (let j = 0; j < puffs; j++) {
      const puff = new THREE.Mesh(puffGeom, cloudMat);
      puff.position.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 1.8, (Math.random() - 0.5) * 6);
      const s = 1.5 + Math.random() * 3.0;
      puff.scale.set(s, s * (0.28 + Math.random() * 0.12), s * (0.7 + Math.random() * 0.25));
      cloud.add(puff);
    }
    const angle = Math.random() * Math.PI * 2;
    const radius = 130 + Math.random() * 150;
    cloud.position.set(MAP_OFFSET_X + Math.cos(angle) * radius, 85 + Math.random() * 45, MAP_OFFSET_Z + Math.sin(angle) * radius);
    cloud.userData.speed = 0.25 + Math.random() * 0.45;
    cloud.userData.radius = radius;
    cloud.userData.angle = angle;
    cloud.userData.cx = MAP_OFFSET_X;
    cloud.userData.cz = MAP_OFFSET_Z;
    cloud.userData.baseY = cloud.position.y;
    cloud.userData.bobPhase = Math.random() * Math.PI * 2;
    cloudGroup.add(cloud);
    clouds.push(cloud);
  }
  sceneRef.add(cloudGroup);

  // Lightning flash light (intensity driven by the storm system)
  flashLight = new THREE.DirectionalLight(0xcfe4ff, 0);
  flashLight.position.set(-10, 30, -6);
  sceneRef.add(flashLight);
}

/** Advance water, clouds and sky every frame. */
export function updateSky(dt, time) {
  if (waterMat) {
    waterMat.uniforms.uTime.value = time;
    // Sync the storm zones with the live typhoons (radius 30 units — the
    // typhoon's rough-sea footprint, ~2x its ~14-unit max visual radius).
    // Only the first 4 live typhoons get a zone; unused slots get strength 0.
    const storms = waterMat.uniforms.uStorms.value;
    for (let i = 0; i < 4; i++) {
      const e = enemies[i];
      if (e) storms[i].set(e.x, e.z, 30, 1);
      else storms[i].set(0, 0, 1, 0);
    }
  }
  for (const c of clouds) {
    c.userData.angle += (c.userData.speed * dt) / c.userData.radius;
    c.position.x = c.userData.cx + Math.cos(c.userData.angle) * c.userData.radius;
    c.position.z = c.userData.cz + Math.sin(c.userData.angle) * c.userData.radius;
    c.position.y = c.userData.baseY + Math.sin(time * 0.12 + c.userData.bobPhase) * 1.2;
  }
}

/**
 * SEASONS + DAY/NIGHT ENVIRONMENT (src/systems/seasons.js drives this).
 *
 * sky.js owns every light / sky / fog / water uniform, and seasons.js owns
 * the cycle that computes them. Two inputs combine in applyLighting():
 *   - _env: the season + day/night base state (setEnvironment, every frame)
 *   - _storm: the typhoon storm mood 0..1 (setStormMood, on change)
 * Final = base, darkened by the storm, with hard readability floors so
 * night + storm can never go pitch black: sun >= 0.45, hemi >= 0.50,
 * ambient >= 0.38 (round 17: raised again from 0.18 / 0.30 / 0.25 —
 * moonlit terrain must stay readable even under storm darkening,
 * see seasons.js). The fill light in three-setup.js (0.35, warm) is
 * untouched — it is a fixed readability floor on top of all of this.
 * No per-frame allocation: _env is preallocated and copied into.
 */
const _tmpColor = new THREE.Color();
const _tmpColor2 = new THREE.Color();
const _storm = { f: 0 };
const _env = {
  sunDir: new THREE.Vector3(26, 14, 12).normalize(),
  sunColor: new THREE.Color(0xffd9a8), sunIntensity: 2.4,
  hemiSky: new THREE.Color(0xbfd8ff), hemiGround: new THREE.Color(0x3d5a3a),
  hemiIntensity: 0.85, ambientColor: new THREE.Color(0x8899bb),
  ambientIntensity: 0.35, skyTop: new THREE.Color(0x3f7fd0),
  skyHor: new THREE.Color(0xbfe0f2), sunDiscColor: new THREE.Color(0xffe9c4),
  discDir: new THREE.Vector3(26, 14, 12).normalize(),
  fogColor: new THREE.Color(0x9db8cc), fogNear: 80, fogFar: 2000,
  nightF: 0, waterSunDir: new THREE.Vector3(26, 14, 12).normalize()
};

/** Seasons system pushes the day/night + season base state every frame. */
export function setEnvironment(env) {
  _env.sunDir.copy(env.sunDir);
  _env.sunColor.copy(env.sunColor);
  _env.sunIntensity = env.sunIntensity;
  _env.hemiSky.copy(env.hemiSky);
  _env.hemiGround.copy(env.hemiGround);
  _env.hemiIntensity = env.hemiIntensity;
  _env.ambientColor.copy(env.ambientColor);
  _env.ambientIntensity = env.ambientIntensity;
  _env.skyTop.copy(env.skyTop);
  _env.skyHor.copy(env.skyHor);
  _env.sunDiscColor.copy(env.sunDiscColor);
  _env.discDir.copy(env.discDir);
  _env.fogColor.copy(env.fogColor);
  _env.fogNear = env.fogNear;
  _env.fogFar = env.fogFar;
  _env.nightF = env.nightF;
  _env.waterSunDir.copy(env.waterSunDir);
  applyLighting();
}

function applyLighting() {
  const t = _storm.f; // storm mood 0..1
  const nightF = _env.nightF;

  // --- sun / moon directional light (positioned along the disc dir) ---
  // Round 20: readability floors are night-aware. The old flat
  // floors (sun 0.50, hemi 0.55, ambient 0.42) would have overridden
  // seasons.js's lowered night values (ambient env 0.34 < floor
  // 0.42) and kept the terrain at daytime brightness; but lowering
  // them outright would change the day (ambient env is 0.35 by day
  // and relies on the 0.42 floor). So each floor lerps from its
  // exact old day value at nightF = 0 to a night value that only
  // binds under storm darkening: sun 0.34, hemi 0.38, ambient 0.24
  // at full night — storm + night stays moonlit-playable without
  // flooding the clear night.
  sunLight.position.copy(_env.sunDir).multiplyScalar(40);
  sunLight.intensity = Math.max(_env.sunIntensity * (1 - 0.7 * t), 0.50 - 0.08 * nightF); // round 21 night floor 0.34 -> 0.42
  sunLight.color.copy(lerpColor(_env.sunColor, SUN_COL[1], t, _tmpColor));

  // --- hemisphere + ambient (floors keep night readable) ---
  // Round 18: floors 0.50/0.38 -> 0.55/0.42 and storm colour
  // darkening softened (t*0.6 -> t*0.45): with the lifted night
  // palette colours in seasons.js, storm+night stays moonlit.
  hemiLight.intensity = Math.max(_env.hemiIntensity * (1 - 0.45 * t), 0.55 - 0.09 * nightF); // round 21 night floor 0.38 -> 0.46
  hemiLight.color.copy(lerpColor(_env.hemiSky, _tmpColor2.setHex(0x39465c), t * 0.45, _tmpColor));
  hemiLight.groundColor.copy(lerpColor(_env.hemiGround, _tmpColor2.setHex(0x1c2820), t * 0.45, _tmpColor));
  ambientLight.intensity = Math.max(_env.ambientIntensity * (1 - 0.35 * t), 0.42 - 0.12 * nightF); // round 21 night floor 0.24 -> 0.30
  ambientLight.color.copy(_env.ambientColor);

  // --- sky dome: season/day base, storm-darkened; disc = sun by day, moon at night ---
  if (skyMat) {
    skyMat.uniforms.topColor.value.copy(lerpColor(_env.skyTop, SKY_TOP[1], t, _tmpColor));
    skyMat.uniforms.horizonColor.value.copy(lerpColor(_env.skyHor, SKY_HORIZON[1], t, _tmpColor));
    skyMat.uniforms.sunDir.value.copy(_env.discDir);
    skyMat.uniforms.sunColor.value.copy(lerpColor(_env.sunDiscColor, _tmpColor2.setHex(0x9aa8c0), t * 0.5, _tmpColor));
    skyMat.uniforms.moonF.value = nightF; // round 13: crisp textured moon disc at night
  }

  // Round 13 — typhoon night dimming: the storms' unlit parts must
  // follow the night (see enemies.js setTyphoonNightF). sky.js is the
  // fan-out point because it already imports enemies and receives
  // nightF every frame via setEnvironment.
  setTyphoonNightF(nightF);

  // --- fog: season/day base, storm-darkened and closed in ---
  if (scene.fog) {
    scene.fog.color.copy(lerpColor(_env.fogColor, FOG_COL[1], t, _tmpColor));
    scene.fog.near = _env.fogNear + (50 - _env.fogNear) * t;
    scene.fog.far = _env.fogFar + (900 - _env.fogFar) * t;
  }

  // --- ocean: day -> night by nightF, then storm-darkened; glitter follows the disc ---
  if (waterMat) {
    const u = waterMat.uniforms;
    u.uStorm.value = t;
    u.uSunDir.value.copy(_env.waterSunDir);
    // Moon glitter anchor (round 7) — the missing moon-glow patch.
    // The shader itself is correct: specBroad = pow(dot(R0, V), 120)
    // from the smooth vertex normal is a real ~5 deg lobe, and at
    // midnight it lands exactly at the round-6 promised (46, 140):
    // the Region camera sits 448 up at (46.4, 349) and the midnight
    // moon is at 65 deg elevation due north, so the reflection point
    // is 448/tan(65) = 209 units north of the camera nadir (46.4, 349)
    // = (46, 140) — verified numerically. The problem is the moon PATH
    // (seasons.js): the glitter point is on the region sea only for
    // t in ~[0.69, 0.81] of the 48 s cycle (~6 s per night) and sweeps
    // ~80 u/s while it crosses — at t=0.625 it is at (644, 53), at
    // t=0.875 at (-551, 53), i.e. off the region (on the spec-less
    // skirt) for ~75% of the night. So no patch is ever seen in a
    // random night screenshot, and the one that exists at midnight
    // races across the sea. Fix (this file only — seasons.js is not
    // ours): at night, blend the ocean's effective light direction
    // toward the direction that reflects off the open-sea anchor
    // (46.4, 120) into the current camera, so the broad sheen sits as
    // ONE soft patch on the south sea all night, from any camera. Only
    // the ocean glitter direction is touched — the sky-dome moon disc
    // and the moonlight keep the true moon path. The blend starts when
    // the true glitter point has already left the region (sun/moon
    // elevation below ~11 deg, glitter distance > 5x camera height),
    // so it never fights a visible true patch.
    // Round 18: anchor blend starts at nightF 0.3 (was 0.5) so the
    // patch is established through dusk into night, not just deep
    // night; uNightF drives the broader night lobe in the shader.
    u.uNightF.value = nightF;
    const anchorF = Math.min(1, Math.max(0, (nightF - 0.3) / 0.7));
    if (anchorF > 0) {
      _anchorV.copy(camera.position).sub(MOON_GLITTER_ANCHOR).normalize();
      _anchorL.set(-_anchorV.x, _anchorV.y, -_anchorV.z).normalize();
      u.uSunDir.value.lerp(_anchorL, anchorF).normalize();
    }
    // Storm target lerps to WATER_STORM_NIGHT by nightF (round 20,
    // see above) so a stormy night sea stays blue-readable; clear
    // day and clear night are unaffected by that term.
    u.uDeep.value.copy(_tmpColor.copy(WATER_DAY.deep).lerp(WATER_NIGHT.deep, nightF))
      .lerp(_tmpColor2.copy(WATER_STORM.deep).lerp(WATER_STORM_NIGHT.deep, nightF), t);
    u.uShallow.value.copy(_tmpColor.copy(WATER_DAY.shallow).lerp(WATER_NIGHT.shallow, nightF))
      .lerp(_tmpColor2.copy(WATER_STORM.shallow).lerp(WATER_STORM_NIGHT.shallow, nightF), t);
    u.uSky.value.copy(_tmpColor.copy(WATER_DAY.sky).lerp(WATER_NIGHT.sky, nightF))
      .lerp(_tmpColor2.copy(WATER_STORM.sky).lerp(WATER_STORM_NIGHT.sky, nightF), t);
    u.uFoam.value.copy(_tmpColor.copy(WATER_DAY.foam).lerp(WATER_NIGHT.foam, nightF))
      .lerp(_tmpColor2.copy(WATER_STORM.foam).lerp(WATER_STORM_NIGHT.foam, nightF), t);
  }

  // --- sea skirt: same water colours as the ocean, same horizon as the dome ---
  if (skirtMat && waterMat && skyMat) {
    const u = skirtMat.uniforms;
    u.uDeep.value.copy(waterMat.uniforms.uDeep.value);
    u.uSky.value.copy(waterMat.uniforms.uSky.value);
    u.uHorizon.value.copy(skyMat.uniforms.horizonColor.value);
  }

  // --- clouds: darken + lower emissive in storms and at night ---
  if (cloudMat) {
    cloudMat.color.copy(_tmpColor.setHex(0xffffff).lerp(CLOUD_STORM, t * 0.85))
      .lerp(CLOUD_NIGHT, nightF * 0.75);
    cloudMat.emissive.copy(_tmpColor.setHex(0xffffff).lerp(CLOUD_STORM_EMISSIVE, t))
      .lerp(CLOUD_NIGHT, nightF * 0.8);
    cloudMat.emissiveIntensity = (0.25 - t * 0.15) * (1 - nightF * 0.7);
    cloudMat.opacity = 0.5 - t * 0.1 - nightF * 0.1;
  }

  // --- stars: night only, hidden by storms ---
  if (starMat) starMat.opacity = nightF * 0.9 * (1 - t * 0.8);
}

/**
 * Day-to-dusk mood: 0 = clear day, 1 = storm dark.
 * Darkens the sun, sky, fog and hemisphere light as typhoons close in.
 * (Now just stores the storm factor; applyLighting() combines it with the
 * season + day/night environment from seasons.js.)
 */
export function setStormMood(f) {
  _storm.f = Math.min(1, Math.max(0, f));
  applyLighting();
}

/** Brief white-blue flash for lightning; call with intensity 0..3, decays in update. */
let flashIntensity = 0;
export function lightningFlash(power) {
  flashIntensity = Math.max(flashIntensity, power);
}

export function updateLightning(dt) {
  if (!flashLight) return;
  flashIntensity = Math.max(0, flashIntensity - dt * 6);
  flashLight.intensity = flashIntensity * 2.2;
}
