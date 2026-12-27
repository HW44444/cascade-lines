# Cascade Lines — working notes

A 3D skiing/snowboarding game in the browser, built on the real trail networks of
Oregon's Cascade ski areas. Vanilla JS, three.js r128, no bundler, no build step.

Owner: Henry. Prefers direct answers and tables over prose.

---

## Running it

There is no build. Serve the repo root over HTTP and open it:

```sh
cd test && node serve.js        # serves the repo at http://localhost:8765
```

Then open `http://localhost:8765`.

`file://` will not work — the game fetches its own scripts and Rapier as modules.

## Deploying

| Target | How |
|---|---|
| Cloudflare Pages | `git push origin main`. Pages builds from the repo root; there is no build command. |
| Claude artifact | Publish the changed files to the existing artifact. Do not create a new one. |
| Party server | `cd worker && npx wrangler deploy`. **Not deployed yet** — needs Henry's Cloudflare login and the $5/mo Workers plan (Durable Objects). Multiplayer is written and tested but dark until this runs. |

---

## Architecture

Classic scripts, no modules, everything hangs off one global `G` (`window.G`, ~77
exports). Each file is an IIFE that adds to `G`. **Load order in `index.html`
matters** — a file may only use what loaded before it:

```
util → geo-meadows → geo-timberline → geo-hoodoo → data → shop → wind
     → ragdoll → net → power → scan-rider → scan-rock → scan → skin → water
     → world → sim → rider → fx → post → ui → game → main
```

| File | Lines | What it owns |
|---|---|---|
| `js/world.js` | 1175 | Scene, terrain meshes, sky/time/weather, trees, lifts, hazards |
| `js/rider.js` | 789 | The rider: pose rig, IK, cloth, and the bridge to the physical body |
| `js/sim.js` | 752 | **All physics.** Ground, air, landings, tricks, scoring, `G.parTime` |
| `js/game.js` | 671 | Game loop, camera, run loading, mode logic |
| `js/ui.js` | 599 | Menus, HUD, trail map, pause, end screen |
| `js/ragdoll.js` | 467 | Articulated Rapier body: 13 segments, joints, PD muscles |
| `js/data.js` | 459 | Resorts, runs, goals, unlocks |
| `js/scan.js` | 400 | Scanned textures, trees, rocks, flake paint, cascaded shadows |
| `js/skin.js` | 220 | The skier's body: human mesh skinned to the rig's joint points, and its kit |
| `js/water.js` | 190 | Meltwater puddles and the ripple simulation |
| `js/post.js` | 330 | Fire, volumetric smoke, sunbeams, heat haze, motion blur |
| `js/scan-rider.js`, `js/scan-rock.js`, `assets/` | — | **Generated** by `tools/`. Sources and licences in `assets/CREDITS.md` |
| `js/geo-*.js` | — | Surveyed trail geometry (Meadows, Timberline real centrelines) |
| `vendor/rapier.js` | 2 MB | Rapier physics, vendored. WASM inlined as base64 — no CDN fetch. |

### Coordinate systems

- **Run space**: `s` along the run centreline, `x` across it, `y` vertical.
  `run.toWorld(s, x, y)` converts; `run.hwAt(s)` is the half-width at `s`.
- **Rider rig space**: the rider's limb IK and meshes live in `rider.body` local
  space, which already has heading, tilt and trick-spin applied above it.
- **Physics space**: a frame that *travels with the rider but does not rotate*.
  See "The physical rider" below — this choice is load-bearing.

---

## The physics (`js/sim.js`)

Reworked to follow real ski mechanics rather than tuned numbers. The structure is
real; a couple of coefficients are picked for a game.

### Turning — carved arc, not a yaw rate

A ski on edge at angle φ cuts an arc of radius `R₀·cos(φ)`, and yaw rate is `v/R`.
So at a fixed edge angle a faster skier sweeps the **same arc more quickly**. The
old model did the opposite (turn rate decayed with speed).

What limits a fast turn is grip, not steering: the edge holds `EDGE_MU · N`
laterally, and `v²/R` grows with speed until it exceeds that. Past the limit the
ski skids, and **scrub follows the skid, not the input** — which is why carving is
fast and washing out is a brake.

| Constant | Value | Note |
|---|---|---|
| `SIDECUT` | ski 17 m, board 11 m | sidecut radius |
| `EDGE_MAX` | 1.15 rad | edge angle at full input |
| `EDGE_MU` | 2.05 | g of lateral grip on firm snow. **Tuned, not literal** — real is 1–2. These runs are narrower than the trails they're based on, and realistic grip meant turn radii wider than the trail. |
| `DECAMBER` | 0.17 | loaded ski bends, tightening its own arc |
| `FLAT_HOLD` | 0.08 | share of full grip a flat ski holds — why a hands-off rider slips back toward the fall line |
| `EDGE_BITE` | 0.35 rad | edge angle by which the steel has fully bitten |
| `VANE` | 0.5 /m | how hard a sliding ski swings back in line with its travel, per m/s |
| `PIVOT` | 1.9 rad/s | flat-ski pivot, fades out above ~9 m/s (board ×1.25) |
| `BRAKE_HOLD` / `BRAKE_ANG` | 0.5 / 1.45 rad | hockey stop: skis thrown ~83° across, edge scrubs. Matches the old 0.55–0.75 g |
| `HEEL_GRIP` | 0.88 | board heel edge vs toe edge (regular stance; switch swaps) |
| `CDA_SIDE` | 0.9 m² | crosswind area: pushes the line in the air, the edge must hold it on snow |
| `BODY_MU` | 0.5 | a crashed rider sliding — keeps going on anything past ~25° |

### Skis point one way, the rider goes another

`sim.th` is where the skis point; `sim.tv` is where the rider is travelling. They
are the same while the edge holds, and the angle between them **is** the skid.
Each ground step:

1. The skis yaw at `v/R` (their carved arc) plus a low-speed pivot, minus a
   weathervane pull back toward `tv` that grows with speed.
2. The snow's normal force pushes the velocity down the full gradient, across
   the hill as well as down it.
3. The edge removes velocity that is not along the ski, up to `aGrip·dt`. If it
   manages, the velocity is *turned* and keeps its speed. If not, the rest
   slides, and removing it at full grip is the skid's braking. There is no
   separate skid penalty.

Movement, wind, launches and landings use `tv`. Rendering and the camera use `th`.
`skid` is the slip angle scaled so 1 ≈ 25°. A landing short of square keeps its
leftover yaw as slip angle (`th += yawRes`), so a sloppy landing costs speed in
proportion and the rider no longer snaps straight.

Braking has no direct deceleration term: it throws the skis across (`brakeSide`
is chosen once per stop and kept — flipping mid-stop swings the skis through
straight and lets go) and the edge does the stopping.

Snow temperature varies with height (`LAPSE`, 6.5 °C/km), so `mu0` is worked out
per step from `snow.T`. Fresh snowfall adds plough drag on groomers. Pop pushes
along the surface normal. Landings use the full 3D normal, so sidehill landings
bend the line; tucked or grabbed landings have a shorter leg stroke.

`v` is **horizontal** speed. Drag uses the along-slope airspeed `v·secM` and
only its horizontal share slows `v`; friction likewise.

### Balance on the snow (`Sim.balance`, `HELP`)

`com` is how far the rider is ahead of (+) or behind (-) their balance point,
`tip` the same to the right (+) or left. Both are inverted pendulums measured
from *balanced*, i.e. square to the snow and leaned against the turn, so slopes
and carves do not tip you: changes faster than you can follow do.

| Piece | How it works |
|---|---|
| What throws you | Slope changing faster than `HELP.slope`, turn force changing faster than `HELP.edge`, the skis suddenly slowing or surging, the attitude you land in |
| Legs | PD, capped at `reach` × normal load. So nothing to recover with when light over a crest, and less while still folded from a landing |
| Saving it | Up when sat back, down when pitched forward, steer toward the side you are falling to (`COM_STICK`) |
| Sat back | Arc opens up to 1.8×, less pivot, less grip |
| Too far forward | Tails wash out; in deep snow the tips dive and pull you further |
| Down | Past `COM_FALL`: "Too far back", "Over the front", "Tips dived", "Caught an edge", "Fell to the inside" |

`Save.data.balance` (pause menu, "Balance help") picks `HELP.on` or `HELP.off`.
**Ghosts skip it entirely**, so par and stars do not move. The HUD balance
meter shows on snow only past 0.2 rad.

### Normal load drives everything

`this.nAcc` is the acceleration pressing into the snow, and friction, grip and
chatter all scale off it:

```
nAcc = clamp((g + v²·h'') / sqrt(1 + |∇h|²), 0, 4.4g)
```

`h''` is the second difference of height sampled 0.6 m along the direction of
travel, and `v` is horizontal speed — that form is exact for a body held to a
surface. This gives crest unweighting and gully compression for free —
skis go light (nAcc → 0) about 4% of the time on Heather Canyon and reach the 4.4 g
cap in the hollows. The cap exists because past ~4 g real snow and legs give way,
and because a 0.6 m sample can report a sharper hollow than exists.

### Snow and air

- **Friction vs speed**: grabby from rest, lowest once the ski warms a meltwater
  film under itself, rising again as that film thickens.
- **Snow temperature** from time of day and weather. Cold snow is slow (no film);
  snow near freezing is slow (slush). Dusk is the fastest surface, night the
  slowest. `snowFor()` returns `{mu0, grip, fresh}`.
- **Air density** from the real elevations in `data.js` (`elev: [top, bottom]`, in
  feet). ~12% thinner at the top of Bachelor than the bottom of Summit.
- **Drag area** blends continuously from the rider's shape (`CDA_TUCK` 0.42 →
  `CDA_UP` 0.68 → `CDA_BRAKE` 1.1), plus wind along the direction of travel.
  Terminal velocity falls out of `ρ·Cd·A`; there is no artificial speed cap.

### Air and landings

- **Angular momentum is conserved.** `this.inertia` shrinks on a grab or tuck and
  `spinV`/`flipV` scale by `Iprev/I`. Same jump, same input: 2.19 rotations open,
  3.05 grabbed.
- **Landing load is `vn²/(2·stroke)`** — the speed killed *into* the snow over the
  distance available to kill it in. Quadratic, so half again the speed is more than
  twice the landing. Deep snow forgives by lengthening the stroke.
- **Speed across the snow survives; speed into it does not.** A landing matching
  the flight path gives speed back; casing onto the flat takes it away.

### Par times calibrate themselves — do not hand-tune them

`G.parTime(run)` **simulates** the run with the autopilot (`G.autoInput(sim, 'par')`).
Star goals derive from it. So changing physics automatically recalibrates every
goal, and there are no magic numbers to chase.

Two things keep par honest, and both must stay:

- Ghosts ride **rental gear** (`this.eff` is zeroed when `opts.ghost`).
- Ghosts ride **reference conditions** — midday/clear, still air (`snowFor()` and
  `windAlong()` both check `this.ghost`).

Choosing dusk should change how a run *feels*, not move the goalposts.

---

## The physical rider

Two systems that must agree:

1. **The pose rig** (`rider.js`) — authored poses, IK limbs, springs for lean,
   counter-rotation, flex/extend, cloth. Produces a skeleton of joint points.
2. **The physical body** (`ragdoll.js`) — 13 Rapier capsules on spherical joints,
   driven *toward* that skeleton by hand-written PD muscles.

The body outputs **the same joint points the IK already produced**, so meshes,
cloth and cuffs never learn which one they got. `G.rag.blend` lerps between them
(1 = physics, 0 = pure pose) — use it to A/B.

`G.rag.dyn` lists which segments are physical: the legs and arms. Feet, pelvis,
**chest and head** are pinned to the pose. The chest and head physics positions
were never drawn (those meshes come from the rig), so a free chest only hung the
arms off a trunk 10–20 cm from the visible one. `G.ragBlendK` takes part of the
physics answer for hands (0.5) and elbows (0.6): a PD spring cannot do the
feedforward a real arm does through an edge change.

The body is told it feels `rider.acc`, capped at `ACC_MAX` (3.5 g) and reset after
any jump over 3 m in a frame (respawn/restart). Arms run at `ARM_W` 26 rad/s,
critically damped — pole-holding tone, not a relaxed limb.

### Gains are derived, not tuned

Each joint's stiffness and damping come from the inertia it actually swings, from
one "how snappy" frequency per joint in `MOTOR`. A joint can only torque its own
segment, so **both** gains are sized by that segment's own central inertia, with
`LEVER` capping how much more it may claim. Gravity compensation carries the static
load so the springs stay soft.

---

### Skiing technique the rig copies

Poses follow how experts are coached and how they look on film: hands ~0.3 m below
and ~0.4 m ahead of the shoulders with elbows bent (the old targets hung the arms
dead straight), shin and trunk at the same angle, chest turned a little toward the
fall line from the travel (`counterT`: 30% fall line, 70% travel, at most ±20°; in
a hockey stop up to ±72°, toward the fall line) with the hips taking 35%
(`hipShare`). Full slalom-racer counter-rotation was tried and read from the chase
camera as arms pointing off the side of the run, angulation share `comp` falling with speed, long
outside leg / folded inside leg and a small inside-ski lead (foot offsets in the
ski branch), total ski edge capped near 60°, inside hand up and forward, eyes
level, and the pole plant as a 0.5 s wrist flick (`PLANT_T`, `poleSwing`). Hand
targets are carried from the chest as authored into the chest as it is (an
exact matrix, `_mA`/`_mB`) before the IK, and followed on a critically damped
spring (`springTo`). An approximate roll about a level axis is NOT good enough:
the trunk leans forward, so through a 40° lean it pushed the inside hand 30 cm
out sideways — the "arm sticking out" bug. Check the chase-camera view, not just
close-ups: at 80 px tall the silhouette is what reads.

To judge arms, measure the hands **in the chest frame** — body-space distance to
the shoulders counts chest rotation as hand motion. The probe that found all of
this compared physics against pose per joint while gliding straight (should be
~2 cm) and in linked turns.

## Jibbing (`stepGrind`, `railCheck`, `endGrind`)

| Piece | How it works |
|---|---|
| Lock-on | Entry angle is `tv` (rails run down the run). > 0.85 rad hooks the rail; > `RAIL_SMASH` m/s into it crashes. Only the along-rail speed survives, minus an impact knock |
| Balance | Inverted pendulum `bal` across the rail (`BAL_L`), legs as a PD controller. Instability by rail (box 0.45, rail 1, rainbow 1.15), stance (sideways suits a board) and pitch. Turning halves the legs' stiffness and shoves the balance. Off past `BAL_FALL` — a slip-off, not a crash |
| Press | The same pendulum fore/aft (`pitch`). Full stick is a holdable deep press; overshoot past `PRESS_FALL` drops the nose/tail. Rainbow apex shoves it |
| Rotation | `yawV` spun up by the stick against rail friction, settles on quarter turns, and **carries off the rail** (`heldX = true` so the air release rule turns you out of a slide or finishes a 270 out) |
| Off | Pop off a press is stronger (flex) and pitches you. Kinks (`r.kink`, `KT`) throw you if v²·Δm/`KINK_LEN` > g. Stalls below 1.6 m/s |

On the snow, a grab key + up/down is a nose/tail **press** (`bPress`): half the
edge grip, a little plough, and left/right pivots the skis (`BUTTER_RATE`,
friction-limited — easier slow and light). Jump off a press is a nollie/ollie.
Take-offs carry the carve's yaw (`thSpin`) and the transition's pitch rate.

The HUD balance meter reads `G.BAL_FALL` / `G.PRESS_FALL`. Park star tiers in
`data.js` are fixed numbers: new trick points were kept near existing grind
values so the stars do not get trivial — check them if scoring changes.

## Rendering notes

- Snow material is patched in `patchSnow` (world.js): corduroy fades out 9–40 m
  (it aliased into moiré), sparkle from random per-cell facets at the sun
  half-angle (direct light only), and cloud shadows from the same noise deck the
  sky draws. Tree wells are baked into terrain vertex colour.
- The sky shader has forward-scatter haze and a cloud deck whose cover follows
  the weather. Tone mapping was tried and rejected: the unlit ridgelines go grey.
- Spray, track smear and camera follow `sim.tv` / slip angle, not the stick.
  Particles fade inside ~4 m of the lens.
- Rails get a PMREM environment built from the sky colours (chrome), box decks a
  chevron texture. The camera drops low and to the side while grinding
  (`camJib`). Landings leave fading crater rings (`G.Marks` in fx.js).

### Quality tiers

| Tier | What runs |
|---|---|
| `ultra` | Everything, including the screen passes in `post.js` |
| `high` | Scanned models, cascades, parallax, flake paint, puddles; draws straight to the canvas |
| `low` | Cone trees, plain snow, no shadows. Keeps the new skier |
| `auto` | Starts at ultra, steps down when the title loop is slow (24 ms, then 34 ms). Phones start at low |

If `assets/` fails to load, `G.scanOK` stays false and the old models are used.
Test that path too.

### How the effects hang together

- **None of it touches the sim.** Puddles, braziers and smoke are scenery, and
  the scatter lists (`run.trees`, `run.rocks`) are only read. Par cannot move.
- **Cascaded shadows** patch three's shared shader chunks: the scene holds the
  sun plus two *black* lights that exist only to own a shadow map. Any material
  gets it for free. The two wide maps refresh every 2nd and 6th frame.
- **Trees**: branches inside 66 m, a picture of the same tree beyond. The far
  card collapses in its vertex shader where a near tree has taken over.
- **Parallax snow** is in `patchSnow`; `snow-nh.webp` is normal.xy + height.
- **Ripples** are a wave equation on a 256 grid, 20 m across, following the
  rider. It only runs near a puddle. No puddles at dawn, at night or in heavy snow.
- **Sunbeams and smoke** march at half size and read the cascade maps directly.
- **Motion blur**: still things blur by camera motion, chairs and other riders by
  their own, and the player never. Off, with heat haze, under
  `prefers-reduced-motion`.
- Shared geometry (tree, rock, body) must not be disposed with a world: delete
  the shell's attributes first, as `ScanScatter.dispose` does. Getting this
  wrong leaked ~60 geometries per run load.
- three r128 keys its shader cache on the *source text* of `onBeforeCompile`. If
  one function makes two different shaders, set `customProgramCacheKey`.

## Testing

The harness is in `test/`. It drives real Chrome headless (SwiftShader) against the
local server.

```sh
cd test
npm i playwright && npx playwright install chromium   # once
node shot.js ./bench.js     # every run, autopilot: times, speeds, skid, g-load
node shot.js ./goals.js     # par times, star goals, frame cost
node shot.js ./balance.js   # falls per km by rider type, balance help on and off
node real.js                # the sim against published skiing figures (no browser)
```

If cdnjs is blocked (cloud sandboxes), `npm i three@0.128.0` somewhere and set
`THREE=/path/to/three.min.js`; `shot.js` serves it in place of the CDN copy.

`PLAYWRIGHT` and `CHROME` env vars override the module and browser paths if your
environment already has them elsewhere.

Write a probe as a module exporting `async (page, logs) => {...}`. `shot.js` starts
the server if needed, reports console errors and page errors.

`bench.js` writes `bench.json` — save a copy before a physics change and diff
against it afterwards. That is how the 25-change physics pass was kept honest.

To watch the body specifically, read `G.game.rider.dev` (how far the physical body
ended up from what the pose asked for, in metres, measured before blending) and
`G.rag.blend` to A/B against the pose rig.

### Things that will waste your time if you don't know them

| Trap | What actually happens |
|---|---|
| The real RAF loop | SwiftShader runs it at a few fps. **Step the sim manually** (`sim.step` + `rider.update` in a loop); don't wait on the game loop. |
| Stubbing the loop | `g.frame` is bound to `this.raf` at construction, so reassigning `g.frame` does nothing. Stub **`g.raf`** — it's read at schedule time. |
| Screenshots | Render, then `waitForTimeout(~190)`, *then* `page.screenshot`. Without the wait the compositor serves a stale frame. |
| Framing | Rider is ~1.5 m tall. Camera ~6 m back at fov 24–30 frames the whole body. At the real chase-camera distance the rider is ~60 px — fine stance detail does not register there. |
| Caching | `serve.js` sends `no-store`. If you see stale behaviour, you're probably looking at a dead server from an earlier run. |

### Always check before claiming a change is safe

1. `bench.js` — all 37 runs still finish, and look at the median time delta.
2. `goals.js` — par times and star goals still sane.
3. `rig.js`-style live load — no page errors, `G.ragErr` null, body non-null.

---

## Failure modes already paid for

These cost hours each. Every one looked like a different bug than it was.

- **Torso drove itself through the hips.** The spine attaches at its *bottom*
  (`anchorOnChild` is negative) while limbs attach at their tops. "Local +Y runs up
  the bone" is true for arms and legs and backwards for chest and head.
- **Forearms ringing at 3 Hz.** Spring sized for the whole limb, damper only able to
  reach one segment. Size both the same way.
- **Arms shoved upward in the air.** Gravity compensation against *world* gravity.
  In free fall the whole rider falls together and no joint holds anything up, so
  compensating lifts the arms by a full g. Compensate against **apparent** gravity
  (`gvec = g − a_body`).
- **Shoulders pulling apart 17 cm, worse the faster you ski.** The body ran in world
  space, where the kinematic trunk teleports ~20 cm per step and no joint solver
  holds a dynamic arm onto that. Fixed by running physics in a frame that travels
  with the rider but does not rotate. **Do not move the body back to world space.**
- **Rider span while the arms stayed put.** `aim` read twist off the limb's own
  orientation — but an arm hanging down points down however far the body has spun,
  so the spring saw no error. Twist is inherited from the parent.
- **Suspension made the head jolt *harder* than the feet.** Setting hip-to-foot gap
  straight from the bump's acceleration means the faster the shake the bigger the
  correction. A suspension must be second-order or it's an amplifier.
- **Random spins during a front flip.** Not gimbal lock (chased that first). Roll
  was measured against world up, so it read 180° whenever inverted. Measure roll as
  `asin(rightAxis.y)` in the already-tilted frame — slope-relative, no singularity.
- **End screen never appeared.** Two causes stacked: a duplicate `case 'finish':`
  (JS runs only the first), and `doneT` accumulating clamped frame deltas so it ran
  slow below 20 fps. Wall clock now, with a hard fallback.
- **Rotation never settled.** Recomputing the release target every frame meant a few
  degrees of overshoot counted as "still turning", so it picked the next half-turn
  forever. Latch the target once, at release.
- **Matched landings created speed.** `v` is horizontal, but landing set it to the
  *along-slope* speed, so a landing that matched the flight path gained 1/cos —
  16% on a 30° landing, every jump. Horizontal speed after landing is
  `(v + vy·m)/(1+m²)`.
- **Arms flailed: four causes stacked.** A 41 g acceleration spike on respawn
  fed to the body as gravity; arm springs tuned like a relaxed limb; a free
  physical chest the arms hung from but nobody could see; and hand targets that
  ignored the chest's counter-roll, so every turn dropped one hand and lifted the
  other ~18 cm. The hand targets also hung the arms fully straight. Peak hand
  speed in the chest frame went from 6.2 to 2.3 m/s (p95).
- **Rapier joint motors don't exist** in the compat build. `configureMotorModel` is
  absent — hence the hand-written PD controller.
- **Dynamic `import()` in a classic script** resolves relative to the *script*, not
  the document. From `js/rider.js` the path is `'../vendor/rapier.js'`.

---

## Conventions

- Comments explain **why**, in prose, not what. Several are load-bearing — they
  record a failure mode. Don't strip them.
- Commit messages are prose explaining the reasoning, not bullet lists of files.
- No dependencies beyond three.js (CDN) and the vendored Rapier. Keep it that way.
- Run times and star goals are the thing not to break. They self-calibrate, but
  check them.

## Open items

- Party server undeployed (`worker/`) — needs Henry's Cloudflare login.
- Multiplayer countdown doesn't hold the start gate.
- No profanity filter on typed party names.
- Gear-effect strength (`G.gearEff`) never properly balanced against the new
  physics — `eff.grip` now multiplies edge grip directly, so it's stronger than it
  was.
- Light steering bites too early: 11% stick already carves a 17.6 m turn at
  41 km/h (`real.js`), because yaw is full `v/R` as soon as the ski is off flat.
- `BODY_MU` 0.5 is just above the 0.19-0.48 measured for ski clothing on snow.
- Night lighting only makes sense on mountains that really light runs.
