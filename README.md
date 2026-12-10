# Typhoon Tycoon 3D

A **true-3D** tower-defence remake of [Typhoon Tycoon](https://github.com/jasonycw/TyphoonTycoon) (2015), rebuilt on the 2.5D Three.js version at [`games/typhoon-tycoon`](https://github.com/jasonycw/jasonycw.github.io/tree/master/games/typhoon-tycoon).

**Play online:** https://jasonycw.github.io/typhoon-tycoon-3d/ (GitHub Pages — no server, no build step, just open the link)

**Round 12 (current):** the night moon patch is now smooth at every night hour and season (the 55 u swell tilt inside the broad sheen was striping its flanks — the sheen's normal now blends to flat at Region distance); the plane's nav lights are additive glow sprites held at a constant 9/7 px on screen so they finally read at night from the default camera; storm spawning now carries its backlog across year boundaries and the year timer keeps its overshoot, so the intended per-year storm count is delivered at any frame rate; and the satellite-texture status line polls until it resolves instead of going stale on a slow load.

## Screenshots

Real live screenshots from the Round 12 build, captured 2026-12-11 during live verification of `Round 12 · 49d3e95` — no mock-ups, no renders:

![Region view in daylight](assets/screenshots/region-day.jpg)
*The whole region in daylight — real satellite terrain, the Pearl River estuary, the cable-stayed Hong Kong–Zhuhai–Macau Bridge, and the full glass HUD with the two-row build bar and radar minimap.*

![Night sea with the moon patch](assets/screenshots/region-night-moon.jpg)
*Autumn night, Year 4 — the moon patch on the south sea is a smooth radial glow with no banding; the sea is dark and smooth.*

![Laser tower firing](assets/screenshots/laser-action.jpg)
*Summer, Year 10 — a laser tower fires a thick amber beam at a typhoon ("TYPHOON DISSIPATED +80 HSI"); 14 storms are active and the danger vignette is up.*

![Start screen](assets/screenshots/start-screen.jpg)
*The start screen — goal, controls and the Round 12 build marker with the satellite texture status.*

## What is new in 3D

- **Real 3D Hong Kong — and the whole region around it** — the entire original 2D map as a 432 × 270-unit terrain: Hong Kong at the centre (Hong Kong Island, Kowloon, New Territories, Lantau and the outlying islands, with the real coastline, Victoria Harbour as a proper channel, and real peaks — Victoria Peak, Tai Mo Shan, Lantau Peak, Lion Rock — at ×4 vertical exaggeration), mainland China to the north and west with real ridged relief (mainland crests to ~7.7, Taiwan's Central Range to ~16.2, clearly the tallest in the region), the Pearl River estuary to the west, and Taiwan ~250 units east. The ground texture is **real satellite imagery** (Esri World Imagery, 345 zoom-9 tiles stitched and thin-plate-spline warped onto the map so the satellite coastline matches the gameplay coastline — the original map distorts reality, so a naive lon/lat mapping does not work); the land/sea mask is the original map, and near-white height-based vertex colours let the satellite colours show through true while the relief brightness cue and baked hillshade still read. Round 5 fixed the satellite reading near-black live: season tints are now pale near-whites (the old autumn tint multiplied the texture's blue channel to 0.10 in linear space), the vertex-colour floor is 0.82, the texture is gamma-lifted, and the terrain halves its own fog factor. Chek Lap Kok airport sits on its real reclaimed island north of Lantau with two parallel 3,800 m runways (near-black asphalt with white markings, raised above storm wave crests; round 6 widened the strips to 0.95 u with 2.0 u separation and markings past 1 px at the default camera — the round-5 strips were only 33×3.7 px with sub-pixel markings, and the tunnel portal frame projected over most of them from the harbour view; `?shot=airport` looks due north at the island for the definitive view; round 7: the strips still read white/grey live because the white markings covered 56% of the strip and the rasterizer averaged it to mid-grey — white is now ~23% (thinner dashes/edge lines/bars), the strips are 1.15 u wide, and the parked airliner was shrunk so it no longer crosses the airport sightline as a white slab; round 8: the blocker was actually the FLYING plane, not the parked one — it crossed the sightline 10.4 u from the airport camera as a ~622 px white slab, so it is now scale 1.0 (2.05 u long) on a holding ellipse centred (−11,−7) at 9–13 u altitude and never enters the airport frame, while the parked plane shrank to 0.22 and moved clear of both strips); round 9: the round-8 orbit still put the flying plane in the airport frame 18% of the time, because the harness projected only the orbit centre point — the tail tip dips 0.35 u below it, and the SW arc crossed the bridge deck line with 0.00 u clearance — so the ellipse moved to centre (−12,−11), radius 9/6, altitude 10–14 u (0% of 1440 orbit samples in frame against the real airport camera, lowest plane point a full frame-height above the top edge, 2.70 u clear of the bridge deck), and the plane gained red/green wingtip nav lights plus a white tail strobe so it stays visible circling the airport at night, and the Hong Kong–Zhuhai–Macau Bridge runs its real route (tunnel + three cable-stayed spans) to the shared Zhuhai/Macau terminus. Round 11: the tower still cropped at `?shot=airport` was never pylon-1 (in frame at all aspects) — it was pylon-2, whose top sits a full frame-width off the left edge at every aspect while the deck dives out the lower-left corner at t≈0.60, and no pose within 8 u of the round-10 camera fits all three pylons with margin (best max|NDC| 0.928) — so the airport camera is now a wide establishing shot due south, (−17, 28.1, 19.1) → (−17, 0, 6), distance 31, polar 25°, putting all three pylons, both runways, both portals, both islands and the whole deck in frame with margin at 2.0, 16:9 and 4:3 (max |NDC| 0.78); the trade-off is runways read ~118×35 px at 1920×959 instead of ~196×58, and the flying plane still never enters the frame (min NDC y 1.58 over 1440 orbit samples). A skyline of ~85 towers with lit windows glows brighter as storms darken the sky.
- **One continuous region-wide ocean** — a single shader ocean covers the whole 432 × 270 map (no harbour-plane seam): long swell readable from the region camera, medium waves, whitecaps, foam on every shoreline, wind streaks, sun glitter, shallow turquoise near coasts and deep blue offshore; the sea darkens and roughens around live typhoons. Round 5 fixed the checkerboard moiré that still covered the sea at distance — the round-4 fades never engaged on the visible ocean, so every high-frequency term (glitter sparkle, whitecaps, detail waves) now has its own pixel-footprint fade window matched to its wavelength, and the sparkle is hash-based instead of a sine lattice; round 6 finished it — the `pow(rv,120)` specular term had NO fade and was the actual dot lattice (its ~0.2-unit bright spots are sub-pixel at the Region camera and ~1 px at the default centre, worst at night under the moon), so it now fades to a broad sheen from the smooth vertex normal only, and the glitter window completes earlier (0.35); round 7: the spec fade was live and the bands still showed, so the ocean now has a `?ocean=` bisection harness (flat/nospec/nocaps/nodetail/nofoam/noswell) to identify the term live, whitecaps and the detail-wave normal now fade fully at Region footprints (they were only ~15%/23% faded), and the moon-glow patch is anchored to the south sea all night (the true moon path only puts the glitter point on the region sea ~6 s per night); the floating-slab void is fixed by a 1200-unit sea skirt fading to the horizon; clouds now orbit high above the region instead of sitting over Hong Kong. Round 8: the live `?ocean=` bisection proved the bands are caps + swell together (`nocaps` and `noswell` each kill them; `nospec`/`nodetail`/`nofoam` do not), so the cap AMPLITUDE itself now fades to 0 at Region footprints (`cap *= 1.0 − aaCap`, same 0.18–0.40 window) — the round-7 noise fade alone could not fix it, because the cap term still fired wherever the swell crest was high; the default Region sea now matches `nocaps` (smooth sea + single moon patch, no bands) while close-up whitecaps are untouched. Round 9: the bands still showed in the default sea even though it matched `nocaps`, and `noswell` killed them, so the culprit was the swell's per-vertex NORMAL, not the crest — the 7 u chop is sampled at only 3.5 samples/cycle on the 2 u grid, so its linearly-interpolated gradient zigzags along triangle diagonals and the nonlinear fresnel/spec terms print the creases as diagonal bands; the fragment shader now mixes the vertex normal toward a swell-only (55 u train) normal with the same 0.18–0.40 footprint window (1.00 at Region, 0.00 close-up), for both the main normal and the moon-patch sheen, so the default Region sea should now match `noswell` — and `?ocean=nospec` at Region should now be band-free too, where it previously still banded. Round 10: the day sea was smooth but the night moon patch still showed diagonal chevron stripes, and the discriminator was clean — `nospec` was smooth (patch gone), `noswell`/`nocaps` still striped — so the stripes lived in the spec path itself; the culprit was the base-colour wind-streak modulation (`col *= 1.0 + (streak − 0.5) × 0.10`) running AFTER the spec add, printing its diagonal bands across the bright patch at ±5% of ~1.0 against a ~0.1 night sea (the patch's footprint is 0.38–0.63, so every fade — aaSpec, aaSpark, aaDetail, aaSwell — was already complete there and none of them could be the cause); the line now runs before the spec/glitter add, so the streak textures only the base sea and the moon patch is added unmodulated — the default night Region sea should now match `nospec`'s smoothness while keeping the patch. Round 12: the patch still banded at Summer 23:00 even though the round-10 centre check was smooth, so the diagnosis was re-done across time instead of at one hour — at full night the anchor blend pins the patch at (46.4, 120) at every night hour and season (Spring 22:00 and Summer 23:00 give identical patch geometry, fw 0.382–0.571, all fades complete at the centre), which refutes the near-water suspect (fw < 0.40) and means the round-10 centre check simply looked where the effect is second-order; the actual striper is the 55 u swell tilt itself inside the broad sheen — the swell-only normal still tilts ±0.0197 rad along (0.83, 0.55), and the narrow pow-120 lobe turns that into ±0.23 diagonal bands on the patch flanks (d(s) p2p 0.40–0.46, peaks every ~48 u, measured by ray-casting the real Region camera over 10 season/hour samples × 5 swell phases), while caps (≤0.004 along-swell), fresnel (≤0.003), glitter (0) and the streak (streakSpec = 1) are all dead at the patch — so the sheen's normal now blends to flat-up over fw 0.28–0.38, which zeroes the bands across the whole sampled patch core (worst residual 0.0000, RMS 0.0000) while `?shot=hk` (fw 0.01–0.03) and the default centre/mid-high water stay untouched and the patch stays present (spec still 1.0 at the anchor); the fresnel/base path still reads the tilted normal, so the sea keeps its broad swell shading, and all six `?ocean=` modes are unaffected.
- **Typhoons at real satellite scale** — storms dwarf Hong Kong: visual diameter up to ~28 units (Hong Kong Island is ~11 long), the main face is the original game's real satellite storm image (`typhoon.png`) over a spiral underlay, with 26 smooth-shaded soft white cloud spheres along the spiral arms (emissive lift so they stay pale at night and in storms, no hard facets), a tall eyewall around a real eye well, a dark storm shadow on the sea, a full-height rain curtain, lightning flashes and distance-delayed thunder. Storms home on Hong Kong (their heading is recomputed every frame — the old wobble gave each storm a random heading bias that made 89% miss) and visibly shrink as they lose HP, never below 60% of spawn size; they drain HSI from the moment their leading edge reaches the Hong Kong zone. After passing Hong Kong a storm turns translucent and dissolves instead of lingering over the island and blocking the view. Round 6 fixed the tower-defence loop itself: the live "Typhoons dissipated: 0" was two bugs — lasers re-aimed at the nearest storm every frame so fire spread over ~7–11 storms and nothing ever died, and flat 50 DPS could not keep up with HP growing +4/s — so lasers now target the weakest storm in range, damage is 25 → 40 (80 DPS), HP growth is +2/s, and repel can never push a storm faster than it approaches (repel 40 → 22 u/s, clamped to speed − 5, so a storm always keeps ≥5 u/s toward Hong Kong instead of hovering on the drain-zone shell forever); a 25-game-second drain backstop dissolves any storm that stalls, and the dissipated counter counts every storm that leaves the board (kill, land decay, dissolve, map exit). Simulated with the real code paths (seeds 1–3, years 1–10): 1 laser kills ~15%, 2 lasers ~40%, 4 lasers ~64% of storms; undefended games still end at year 9 and even 4 lasers alone lose by year 14–15, so the threat is preserved. Economy numbers (costs, power, HSI, kill reward) are unchanged. Round 7: the round-6 laser fix was live and correct at full rate, but in a throttled tab (~2 s/frame) the laser fired once per frame — a quarter of its full-rate shots per year — which reproduces the live Year 6–7 collapses exactly; catch-up fire (one shot per attack interval elapsed, capped at 10) plus a 5.0 s recovery cap restores full DPS, and a segment-based through-HK guard keeps storms from stalling on the drain-zone shell; spawn cadence is eased (base 0.8 → 1.0, floor 0.3 → 0.5, 20-year game ~497 → ~574 s); the HUD now has a persistent "Laser kills" counter separate from "Typhoons dissipated" (which counts natural dissipation too). Simulated (seeds 1–3): throttled 1 laser goes from game over Year 6 to Year 16; a full-tree build wins all 3 seeds. Round 10: the round-9 live win showed the beam hitting storms yet "Laser kills" stayed 0 — the counter and increment were intact, but the range test sampled only the storm's frame-end position, and at ~2 s/frame a storm moves ~108 u per frame past a 135 u-wide range circle, so storms tunnelled clean over it and the laser never acquired them (same class of defect the round-7 through-HK segment guard fixed for Hong Kong passage); laser acquisition now tests the storm's whole movement segment against the range circle, and a 1-laser build should tick ~3–8 kills by the end of Year 3 at any frame rate. Round 10 also fixed the victory screen never appearing: `waves.js` set `phase = 'win'` before calling `winGame()`, whose guard returned early on exactly that phase, so the overlay, win stat and win sound never ran and the HUD froze on "Victory in 1.0s" — `winGame()` now sets the phase itself and only skips a repeat call when the overlay is already showing. Round 11: the round-10 segment-acquisition fix was re-checked and is intact (prevX/prevZ stored at spawn and before every move, `segDistToPoint` used by `acquireLaserTarget`, catch-up fire calls `damageEnemy` per shot, the kill branch increments `state.laserKills`) and the sim still predicts kills at every rate (1-laser SE lane, 5 seeds: full-rate 58 kills, 2 s/frame throttled 212, 3 s/frame 97; Y1–3 per run 4–9), so no mechanic change was made — the round-10 live 0 was the verification harness never building a laser early, not the game. Round 11's real fix is difficulty: the round-10 zero-tower win (HSI 5,664 → 12,537) came from two throttling artefacts — `updateYears` spawned at most 1 storm per frame while the year timer runs on wall clock, so a throttled tab spawned ~148 storms in 20 years instead of the intended 404, and the HSI drains were position-sampled per frame, so a storm jumping ~108 u/frame tunnelled past the 45-unit proximity circle (sim: only 34% of throttled storms ever sampled inside it, vs 100% at full rate). Spawn catch-up now spends the whole timer step (up to 12 spawns/frame, one fresh interval per spawn, backlog drains over following frames, auto-pause bounds long gaps), and both drains charge the fraction of the movement segment actually inside the circle (`segCircleTimeIn`, same pattern as the round-10 laser fix; a no-op at full rate), with `enemyHpGrowthPerSec` 2 → 1.5 and the per-year storm cap 30 → 24 (404 → 359 intended storms over 20 years; costs/power/HSI/kill reward untouched). Sim (5 seeds, full rate and 2 s/frame throttled): 0 towers lose Year 8–10 at both rates; 1 laser loses Year 12–13 full / Year 13–18 throttled; 2 lasers win narrowly throttled (final HSI 5–15k) but still lose Year 15–16 at full rate — that target is not yet met; 4 lasers win narrow at full rate (3.6–8.5k) and comfortably throttled; a full tree wins comfortably at both rates. Round 12: the round-11 catch-up still lost storms at year boundaries — but the diagnosis, sim-verified, is subtler than the brief: a frame can only skip a whole year's quota if its gstep exceeds a year duration (22–31 game-s), which no live-reachable frame does (5 s/frame at 2x is 10 game-s; longer gaps auto-pause), so the old code already delivered ~100% of the 359 intended storms at every rate up to 12 s/frame — the real live-rate loss was the year-timer reset discarding the overshoot (mean ~gstep/2 per year), stretching years +7% at 2 s/frame and +17% at 5 s/frame, so storms-per-wall-minute fell by the same fraction. The rollover is now a loop that banks each ended year's unspawned quota into a backlog and carries the timer overshoot into the next year, and spawns draw the backlog first with the per-frame cap raised 12 → 24 while a backlog is owed (one full late-year quota, so a skipped year drains in one frame instead of queuing forever; the first version with a flat 12 cap regressed 12 s/frame to 70%, caught by the sim). Sim (10 seeds): Y5/Y10/Y14 counts identical at full, 2 s and 5 s/frame, full-rate per-year counts byte-identical OLD vs NEW, max live storms 16–20 full rate / 12–13 at 2 s/frame / 14–19 at 5 s/frame (no spike past what full rate sustains); 0 towers lose Year 10 at full rate and Years 10–11 throttled, 4 lasers win narrow at full rate (5.0–15.2k HSI) and comfortably throttled; at 12 s/frame years 1–19 deliver 335/335 and only the final year's quota is cut short by the victory itself (the win fires one frame after year 20 starts).
- **Seasons and day/night** — the 20-year game cycles through spring, summer, autumn and winter (one season per year, distinct palettes and light), and a 48 s day/night cycle runs through dawn, day, dusk and night with a moon, stars and 540 city lights (round soft glows, not squares); lighting floors keep towers, typhoons and range rings readable at night. Both clocks run on wall time: the 48 s day/night cycle is a true 48 s and the year timer (~13–22 s per year) ticks in real seconds at any game speed or frame rate, so neither stalls under a throttled tab. Round 6 measured rather than assumed: the day clock was already correct (the live "~20–28 s day" was the daylight half of the 48 s cycle), but the year countdown displayed game-seconds and fell 2/s at 2× speed — it now shows real seconds. The whole game loop is wall-clock too (storms, towers and combat advance in real time at any frame rate, capped at 1.0 s per frame), and hiding the tab auto-pauses the game instead of fast-forwarding it. The red danger vignette flashes on a typhoon's arrival over Hong Kong, then steps down to a subdued warning within ~2 s instead of sitting at full strength. Round 8: the vignette had never actually rendered — the one-shot CSS animation could only restart on a hide → show cycle, and Hong Kong is covered ~97% of a session (spawns ~1.1 s apart vs ~6.4 s zone transit), so the strong edge existed for 2 s once per game and the settled level was 0.06–0.09 effective red; the envelope is now driven by the game loop on wall-clock time, re-firing on every fresh arrival and at most every 8 s during a siege with a 2.5 s hold, so at least one sampled frame always lands inside the flash. Round 7: HSI income/drain and earthquake countdowns now run on the shared wall-clock heartbeat (they were half pace in a throttled tab); auto-pause has backstops (an in-loop hidden check, blur/pagehide listeners, and a pause on any single frame gap over 5 s); laser beams and kill toasts survive throttled frames (effects are never aged on their spawn frame, the toast holds 3.5 s).
- **Day-to-storm mood** — sun, sky, fog and clouds darken as typhoons approach or multiply.
- **Procedural 3D structures** — all 8 structures are real models: laser towers on floating pontoons with aiming, recoiling twin barrels; spinning ice-crystal freeze towers; dish-tracking repel towers; smoking power plants; lathed nuclear cooling towers; a university with clock tower; a research centre with a scanning radio dish; and a stepped, lit-window CheungKong HQ.
- **Combat VFX** — thick amber laser beams from the barrel muzzle (normal-blended, fog-free, drawn above the storm decks so they read against white cloud and blue sea), freeze beams with fading afterimages, expanding repel rings, kill explosions with smoke and screen shake, building/tree destruction debris, HK-hit red warning pulse, earthquake shockwaves.
- **Orbit camera** — drag to orbit, scroll / pinch to zoom, right-drag to pan across the region, with damping, zoom limits, a cinematic intro — one continuous wall-clock spline that starts low over the harbour looking down the channel, then pulls back to reveal the whole region before settling into the pulled-back default view (~121 units out, showing ~28% of the region); round 6 made it unmissable — a 1.5 s hold on the harbour close-up first (the old ease-out flight had already left the harbour within a second, so no live screenshot ever caught it), the region reveal at ~3.2 s, settled at 6.0 s; a click or keypress skips it cleanly, and map clicks no longer strand the camera mid-flight — and preset buttons (Cinematic / Top / Low / Region). Top is true top-down (polar 0°) and Reset returns exactly to the default view; Region frames the whole 432-wide map from ~550 out. The start screen shows the satellite-texture load status next to the build version (round 12: the line used to refresh only at boot, +2 s and +5 s, so on a `?v=round11` hard reload it stayed on “loading…” for over a minute even though the texture had loaded — the 350 KB fetch measures ~0.9 s live, but a slow live-check browser can finish the load after the 5 s cutoff — so it now polls every second until the load resolves or fails), and `?shot=region|top|hk|default|airport` (see Running locally) autostarts the game at an exact camera for screenshots.
- **Audio** — all SFX synthesised with WebAudio (laser, freeze, repel, explosions, build, power, earthquake, thunder, siren); the original BGM track is reused, with separate BGM / SFX mute toggles.
- **Modern glass HUD** — year countdown, HSI, typhoon count, power battery, 8-button toolbar with costs / power / tooltips and locked states, pause, 1×/2× speed, HD/SD quality toggle, help panel, and a radar minimap (bottom right) showing the whole region with live typhoon, tower and building dots. Touch friendly: tap to place, drag to orbit, pinch to zoom. Placement raycasts the whole 432×270 region (round 6 fixed far-field clicks falling through to the y=0 plane — the raycast only tested the ±20-unit patch around Hong Kong, so inland clicks landed up to 63 units from the cursor or were rejected); close-up scenery is muted to the satellite palette (round 6: conifers are lumpy foliage blobs, not stacked shrinking spheres, and farm/house colours are olive and grey-brown, not saturated game colours). Round 8: the placement ghost is now readable at Region distance (48 px minimum, 0.65 footprint opacity, 0.9 outline ring, floated clear of the terrain so it no longer z-fights it). Round 9: the ghost still rendered as a crescent over sloped far-field terrain, because the round-8 min-size scaling blows the footprint to ~10 u radius at Region while the disc sat at a single centre height — terrain under it rises up to ~2.9 u above that — so the ghost now samples the highest terrain under its scaled footprint (17 points) and sits 0.35 u above it, with depth testing off, rendering as a complete solid disc. Round 10: the ghost's square centre is the building's own footprint preview, not an artifact — land structures preview as a square `BoxGeometry` (a Power Plant is square) with the circular outline ring around it, so it is correct as-is; the `?shot=airport` camera was nudged to (−10.5, 19, 8.5) → (−11.25, 0.6, −2.5) so the bridge approach (first pylon top was at NDC −0.85 and the deck dived out the lower-left corner) is fully in frame with both runways, and the plane's nav lights are bigger (wingtip r 0.19, strobe r 0.16) and ×2 brighter so they read as ~2–3 px dots at night from the default camera. Round 11: the lights are boosted again (wingtip r 0.26, strobe 0.22, colours ×3) so they read as ~5 px dots (~3–4 px bright core) at the 121 u default camera, 15.2 px on a 60 px plane at Top — a visible dot, not a blob; plane scale stays 1.0. Round 12: the spheres still did not read at night — not brightness (ACES maps the ×3 red to sRGB ~(251, 87, 87)), but size and context: 5 px with no halo on a hull that goes dark at night — so each light now also carries an additive glow billboard (radial-gradient sprite, tone mapping and fog off) scaled every frame to a constant screen size: 9 px wingtip / 7 px strobe on the flying plane (a ~4.5 px bright core over the 5 px sphere; the 19.1 px wingtip separation at the default camera keeps the two glows distinct, and at Top the same 9 px is a dot on a 60 px plane), 6/5 px on the parked plane faded in only within 50–90 u so it reads at `?shot=airport` without smearing the default view; the white strobe pulses 0.65–1.0 so it never blinks off in a live frame, and the flying plane's glows fade out at 200–300 u so it still vanishes at Region distance.

## Scale: the whole region

Round 2 plays on the **entire original map**, not just the harbour: the
432 × 270-unit region from the 2D original's 960×600 canvas, Hong Kong at
the centre, mainland China to the north and west, the Pearl River estuary
to the west, Taiwan ~250 units east. Structures build on **any** land or
sea cell in the region; typhoons spawn at the east, south and south-west
sea edges and take ~6–10 s to reach Hong Kong.

Scale factor 0.45 units per 2D pixel (432/960). Every distance, speed and
radius is the 2D number times 0.45; the economy (HSI 5000 start, costs,
power, 20 years, kill reward) is unchanged:

| Quantity | 2D original | 3D (×0.45) |
|---|---|---|
| Map | 960×600 px | 432×270 units |
| Laser range | 150 px | 67.5 |
| Freeze range | 70 px | 31.5 |
| Repel range | 100 px | 45 (+10 with CheungKong HQ — the same 23% as the old +1.5 on 6.5) |
| HK danger radius | 165 px | 74.25 |
| HSI effect radius | 100 px | 45 |
| Typhoon base speed | 60 px/s | 27 u/s (`enemyBaseSpeed` 38.6 × 0.7 in the speed formula) |
| Earthquake blast radius | 50 px | 22.5 (20–25) |
| Earthquake target area | HK ±300 px | any land cell in the region |

Balance, verified by simulation (travel times, laser DPS vs HP, HSI drain,
year lengths, repel displacement) — round-4 numbers, from a lifecycle sim
that imports the real spawn/update/despawn/fire code (not just the config
constants). The round-4 homing fix changed everything about the threat:
storms now home on Hong Kong every frame instead of drifting off on a
random heading bias (median 0.29 rad — the old wobble integrated into a
constant bias, so only 11% ever reached the centre and 97% exited the far
map edge; that is why HSI used to rise monotonically).

- Travel edge→HK: east 9.8 s, south 6.3 s, west 7.3 s at base speed; the
  storm's leading edge enters the HK drain zone at 6.5 / 3.1 / 4.0 s.
  Post-fix, 100% of storms reach the centre (median closest approach 0.8
  units); time to the drain zone is ~5.0 s mean (2.9–8.4).
- One laser (50 DPS) needs 6.5 s to kill a 300 HP typhoon at t=0 — about
  1.7 lasers for a one-pass kill; 4.3 lasers at t=100, 16.8 at t=500
  (sea regen out-heals a lone laser after ~t=350, so late kills need
  overlapping towers, Freeze slow and university upgrades). But a laser
  is single-target, so its DPS splits across the ~2–5 storms concurrently
  in range: in years 1–5 one laser kills 0/36 storms, two lasers 11%,
  four lasers 32% — early defence needs overlapping towers.
- A leaked typhoon drains ~330 HSI early / ~400–470 late (year 5; HP
  drain 0.04 per HP per second while it covers HK, plus the 45-unit
  effect drain) against +150/s passive income. Undefended, years 1–5
  drain ~13,300 per trial; years 1–10 drain ~51,300 and wipe HSI to 0.
  The round-3 campaign simulation (306 killed / 98 leaked, final HSI
  ~58,274) predates the homing fix and is no longer representative —
  storms now arrive, so the real campaign is harder; a fresh campaign
  sim is pending.

Terrain relief (real numbers, verified in node): the beach bench sits at
+0.25; mainland hills run to ~7.7 units (mean ~3.9); Taiwan's Central
Mountain Range peaks at ~16.2 (mean ~6.7). The old smooth hill blobs
rendered as grey pyramids, so relief is ridged multi-octave noise instead
— sharp crests and varied valleys, never a smooth cone. The dark circular
depressions seen in round 2 were the old vertex-colour ramp's brown stop
sitting exactly on valley floors; the ramp now bottoms out on a broad
forest band instead. Round 4: the ramp is neutral near-white so the real
satellite imagery shows through true (its luminance still follows the
relief shape, floor lifted to 0.55), and the baked hillshade is unchanged
— live, the relief reads mainly from the satellite imagery's own mountain
shading, with the geometry's ridges behind it.

Minimap: the HUD radar (bottom right) draws the whole region from the
land/sea mask with Hong Kong marked, live typhoon blips (red), towers
(cyan) and buildings (green), plus a rotating sweep.

## How to play

**Goal:** survive 20 years of typhoons. Each typhoon that reaches Hong Kong drains HSI (Hang Seng Index). If HSI drops to 0, you lose. Survive all 20 years and you save Hong Kong!

### Controls

| Key | Action |
|-----|--------|
| `1` | Select Power Plant |
| `2` | Select Laser Tower |
| `3` | Select Freeze Tower |
| `4` | Select Repel Tower |
| `Q` | Select Nuclear Power Plant |
| `W` | Select University |
| `E` | Select Research Center |
| `R` | Select CheungKong HQ |
| `Esc` | Cancel selection |
| `Space` | Pause / resume |
| Click / tap map | Place selected structure (or tap a tower to inspect its range) |
| Drag | Orbit camera |
| Mouse wheel / pinch | Zoom camera |

### Structures

| Structure | Cost | Power | Effect |
|-----------|------|-------|--------|
| **Power Plant** | 1000 HSI | +10 | Generates power (land) |
| **Laser Tower** | 500 HSI | -3 | 25 damage / 0.5s (sea) |
| **Freeze Tower** | 700 HSI | -6 | Slows typhoons 50% for 2s (sea, requires University) |
| **Repel Tower** | 2500 HSI | -10 | Pushes typhoons away (sea, requires Research Center) |
| **Nuclear Plant** | 5000 HSI | +40 | High-output power (land, requires Research Center) |
| **University** | 2500 HSI | -20 | Unlocks Freeze Tower; +5 laser damage each |
| **Research Center** | 4000 HSI | -30 | Unlocks Repel Tower & Nuclear Plant; +3 laser damage each (requires University) |
| **CheungKong HQ** | 7000 HSI | -50 | Doubles HSI passive income; Repel Tower +range/force (requires Research Center) |

### Rules worth knowing

- Towers build on the **sea**, buildings on **land** — anywhere in the region, not just around Hong Kong. A free Power Plant is placed for you at the start, on the land closest to Hong Kong.
- If power consumption exceeds generation, towers go **offline** until you build more power.
- Typhoons **recharge over sea** and **decay over land** — kill them before they reach Hong Kong.
- From **Year 5**, earthquakes strike land anywhere in the region with a red warning zone (3–8s warning) and destroy buildings inside a 20–25-unit blast radius.
- Typhoon count per year ramps from 3 (Year 1) to 24 (Year 12+), and spawn intervals quicken from ~1 s to ~0.3–0.6 s by Year 20. A year lasts its spawn duration + 10 s travel, so the 20-year game runs ~8.3 minutes.
- HSI passively grows +150/s (doubled with CheungKong HQ), +80 per typhoon dissipated.

## Tech

- **Three.js r165** via CDN import map (jsDelivr) — no build step, no backend, no server code.
- Pure ES modules, vanilla JS. All asset paths are relative, so the game works at any subpath (e.g. `https://<user>.github.io/typhoon-tycoon-3d/`).
- Performance: shared geometries/materials, instanced trees, capped particles, capped pixel ratio (2 on High, 1.25 on Low), no per-frame allocations in hot loops.

## Project structure

```
index.html            — page shell + glass HUD + import map
style.css             — HUD / overlay styling
src/
  core/               — config.js (gameplay numbers), state.js, three-setup.js,
                        version.js (build hash shown on the start screen)
  world/              — map.js (terrain + land/sea, satellite texture), sky.js (sky, ocean, clouds, storm mood)
  systems/            — audio, camera-controls, earthquake, effects, enemies,
                        game, landmarks, placement, scenery, seasons, towers, ui, waves
  main.js             — entry point
assets/
  bgm.mp3             — reused BGM (see Credits)
  typhoon.png         — reused satellite storm texture overlay
  map.png             — original 2D map, reused as the land/sea mask source (see Credits)
  map-satellite.jpg   — real Esri World Imagery warped onto the map (the terrain texture)
  map-texture.png     — superseded painted texture (rounds 1–3), kept for reference
  map-mask.js         — land/sea bitmask derived from map.png
  screenshots/        — live screenshots from the Round 12 verification (see Screenshots above)
```

## Running locally

Just serve the folder with any static server (there is no server code to run):

```bash
python3 -m http.server 8080
# open http://localhost:8080/
```

Debug views: `?shot=region|top|hk|default|airport` autostarts the game (skips the
intro and the start panel) and places the camera at the named preset —
`region` is the whole-region overview, `top` is true top-down over Hong
Kong, `hk` is the low cinematic harbour view, `default` is the normal
play view, `airport` looks due north at Chek Lap Kok — so a screenshot captures that exact view deterministically.
Any other value is ignored and the game boots normally.

Ocean bisection: `?ocean=flat|nospec|nocaps|nodetail|nofoam|noswell` (composes with `?shot=`, e.g. `?shot=region&ocean=nocaps`) disables one ocean-shader term at a time — `flat` renders a flat deep-blue sea with no fragment effects — so a screenshot at night from the Region view shows which term produces any banding. No parameter means the default ocean.

## Credits

- **Original game:** [Typhoon Tycoon](https://github.com/jasonycw/TyphoonTycoon) by @ericksli, @jasonycw, @shinypichu88, and @vicksonzero (Alexander Cheung, Dickson Chui, Eric Li, Jason Yu).
- **2.5D remake:** [`games/typhoon-tycoon`](https://github.com/jasonycw/jasonycw.github.io/tree/master/games/typhoon-tycoon) — gameplay numbers, wave scaling, earthquake and power-outage systems preserved exactly.
- **Background music:** *Typhoon Tycoon (Final)* by [Michael Clark](https://michaelclarkmusic.wordpress.com/) — reused from the original game.
- **Storm texture:** original `typhoon.png` from the classic 2D version, used as the satellite overlay on 3D storms.
- **Map:** original `img/map.png` from the classic 2D version (`assets/map.png`) — the land/sea mask (`assets/map-mask.js`) and the terrain's coordinate frame are derived from it.
- **Satellite imagery:** Esri World Imagery — Esri, Maxar, Earthstar Geographics, and the GIS User Community. 345 zoom-9 tiles stitched and thin-plate-spline warped onto the game map so the satellite coastline matches the gameplay coastline (`assets/map-satellite.jpg`); the same attribution is shown on the start screen.
- **Three.js:** https://threejs.org/
- 3D remake built with Muse Spark 1.3.

## Deploying to GitHub Pages

The repo is a static site: publish from the `master` branch root (Settings → Pages → Deploy from branch → `master` / `/ (root)`). The included `.nojekyll` file makes sure Pages serves every file as-is. No build step is needed.
