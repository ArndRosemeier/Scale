# Scale — Architecture

Browser city: TypeScript, three.js (WebGL2), Rapier (debris physics), Vite. Units are
meters, Y is up, and the city is centred on the world origin.

## Guiding principles

1. **Everything derives from `(seed, settings)`** via path-keyed hashing (`core/rng.ts`
   `deriveSeed(seed, 'cell', id, 'lot', k)`). Any part can be regenerated in isolation, in
   any worker, and comes out identical.
2. **Plan → mesh → simulate** are separate layers with compact typed-array data between them.
   The plan is pure data (no three.js) and runs in workers and in headless tests.
3. **Hierarchy everywhere:** macro plan (whole city, fast) → cells (streaming units) →
   buildings → elements (destruction units).
4. **Cost scales with what you look at**, not with city size: LOD for geometry, agents,
   physics and audio.
5. **World-ready:** terrain and water are global functions of world coordinates. A city is
   a `Settlement` placed into a `World`, so more cities and countryside can be added later
   without rewriting the city code.
6. **One helper per question.** Underground tests, same side of the street, screen projection, sight
   and the harm ledger each have one shared helper: see `docs/CONVENTIONS.md` before writing
   gameplay code.

## Layers

```
World (seed)                     src/world/      terrain height, water (river, sea), biome
 └─ CityPlan (macro)             src/plan/macro  centres, districts, arterial graph, river crossings,
 │                                               metro lines, sewer trunks
 └─ Cell (face of arterial graph)src/plan/cell   local streets (recursive block subdivision by
     │                                           district pattern), blocks, lots, buildings,
     │                                           props, parks
     └─ Building descriptor      src/plan/building  footprint polygon, style, floors, facade grammar
         └─ Elements             src/build/      wall bays, slabs, columns, glass, roof pieces
```

### World & terrain (`src/world`)
* `height(x,z)`: regional slope plus hills (seed decides flat vs hilly), river valley carving,
  coastline falloff to the sea floor, and road and lot grading applied by the plan.
* River: a meandering polyline crossing the map, with width growing downstream. Banks are
  quays in the core and natural elsewhere.
* Sea: optional (≈45% of seeds), as one side of the map.

### Macro plan (`src/plan/macro.ts`)
* Centres: the main centre plus sub-centres (boroughs) for larger cities.
* District field: downtown, commercial, old town, residential (dense/row/suburban),
  industrial, port, parks. Sampled from centre distance, noise and water.
* Arterial graph: Poisson nodes (denser near centres) → Delaunay → Gabriel/RNG filter →
  terrain-aware curved edges. River crossings are limited to bridge sites; ring and radial
  bias around centres.
* Cells: the faces of the arterial graph. Each one is the streaming and generation unit.
* Metro (larger cities): lines through centres, with stations every 0.8–1.2 km.
* Sewers: trunks under the arterials, with outfalls into the river or sea.

### Cell plan (`src/plan/cell.ts`)
* The district pattern picks the subdivision grammar:
  * grid: aligned or rotated parallel cuts in both directions
  * organic old town: jittered recursive splits with varying angles
  * suburban: curved cuts and loops
  * industrial: large blocks
  * park: paths only
* Cuts become streets. The final polygons, inset by street half-width plus sidewalk, become blocks.
* Lots: recursive OBB splits, keeping only lots with street frontage.
* Buildings: footprint is the lot inset by a district setback. The style is chosen per
  district and era.
* Output is a compact `CellData` (typed arrays plus small JSON), transferable.

### Building generation (`src/build`)
Buildings are made of **elements**:
* per floor × facade bay: a wall panel (with window or door opening), glass, frame/sill/ornament
* per floor: slab pieces and corner columns
* roof pieces

Every vertex carries `aElem` (the element index within its cell mesh). A per-cell
`DataTexture` holds element state (alive or broken). The shader collapses dead elements in
the vertex stage, so destroying something never re-uploads geometry.

Styles (facade grammar plus roof plus massing):
* rowhouse/brownstone
* tenement brick with fire escapes
* Haussmann stone with mansard
* old-town timber-frame
* art deco tower
* glass curtain-wall office
* brutalist concrete
* modern residential with balconies
* suburban detached house (gable or hip)
* warehouse/factory (saw-tooth roof)
* church
* small shop/pavilion
* parking garage
* gas station

### Rendering
* `CellMesh` LOD0 (full elements), LOD1 (extruded shells with the facade texture, no
  ornament) and LOD2 (merged massing with a procedural window shader) for the far skyline.
* Materials use `DataArrayTexture` atlases of procedural PBR textures (brick types, stone,
  stucco, concrete, glass, asphalt, paving, roof tiles, metal, wood). One shader per surface
  family, layer per vertex.
* Interior mapping on windows of non-entered buildings; lit windows at night.
* Lighting:
  * sun and sky (physical sky), cascaded shadows near the player
  * hemisphere, environment probe
  * fog and aerial perspective, day/night cycle
  * street lamps as emissive plus a few real lights near the player
* Post-processing: AgX tone mapping, bloom, SSAO (GTAO), SMAA.
* Depth: reversed-Z (fallback: logarithmic depth), so a 10 cm player and a 30 km horizon coexist.

### Streaming (`src/stream`)
* Worker pool: plan jobs for every cell run in the background (nearest first). Mesh jobs
  run per cell and LOD by priority, which is distance and frustum.
* Damage state per cell (element bitset, rubble list) survives eviction.

### Destruction (`src/destruction`)
* Hit query: spatial hash of elements per cell, with no linear scans.
* Element break:
  1. mark the element dead
  2. spawn debris from pre-fractured convex templates (Voronoi cells of a unit box) scaled to
     the element; up to N rigid bodies in a Rapier ring pool (≤ 350 at once, ≤ 24 new a frame and
     on average ≤ 40 a second — a token bucket of 60 — so a monster breaking panel after panel
     does not keep the pool full of tumbling hulls)
  3. the excess becomes GPU-only particles; dust uses sprites
  * instanced fragments and chips upload only the instance range that changed this frame
* Physics ground: heightfield patches (96 m, 49² samples of terrain, kerbs, bridges and roofs;
  20–50 ms each near the river) are made on demand; `Physics.prefetchGround` (a monster
  walking: 40 m ahead, 90 m round) samples them in the background, a column at a time within
  0.6 ms a frame, so debris and wrecks find their ground ready (one needed early is finished on
  the spot). `WorldIndex.surfaceOffset` (kerbs) rejects carriageway shapes and holes by bounds
  before point-in-polygon.
* Structure: element grid with support rules.
  * Floor *f* fails if its supporting elements below drop under a threshold or one side is
    gone.
  * The part above becomes a rigid **chunk**: geometry sliced from the cell mesh plus a box
    collider. It topples or pancakes depending on asymmetry, shatters on impact into debris,
    and leaves rubble.
* Settled debris freezes into static instanced rubble, so the physics cost stays bounded.
* Other destructibles:
  * cars: vertex dents, crush, wheels off
  * trees: break and fall
  * lamps and signs: bend or topple
  * roads: crack decals and craters
  * people and the player: physical ragdolls (see Ragdolls)

### People (`src/humanoid`, Actors)
Every person — the hero, the city's people up close, the far crowd's templates, the hero's statue, the
creator — is an [Actors](https://github.com/ArndRosemeier/Actors) character (`@actors/generator`, release
tarballs in package.json; MakeHuman CC0 body, wardrobe and hair). The pack is a static folder,
`public/packs/human` (git-ignored; `npm run packs`, also after `npm install`, fetches the one matching the
installed version and keeps only the two CMU takes the idles use).
* `actors/service.ts`: loads the pack once and shapes bodies in a pool of Web Workers (`budgets.bodyWorkers`
  leads, characters share a lead's loaded pack); at most two characters load at once, highest priority first.
  City people use only CC0 assets (no credit needed wherever they are seen) and a procedural skin; the hero
  the photographic one.
* `actors/config.ts`: a city person's look is a `PersonLook` (seed, sex, age, optional `patch` such as a
  living statue's paint or the ghost's pallor); `personConfig` lets the Actors generator make it
  (`randomConfig` seeded by the citizen, CC0 catalog, procedural skin), the same person on every run. The far
  crowd takes its skin and hair colours from the same configuration. There is no Scale-side people generator
  any more. Adults only: Actors never builds a body under 18, children in the citizen tables show as young
  adults.
* `actors/outfit.ts`: the wardrobe's outfits (`EquipmentVisuals`: city clothes, faction and costume pieces)
  become Actors garments recoloured to the outfit's colours (a suit or a jacket over jeans is one garment, a coat
  stands in for the top). Rigid pieces (caps, helmets, masks, costume heads, the raised dead's bones) and held
  items stay Scale's own on the rig's sockets (`equipment.ts`).
* `actors/rig.ts`: the proxy skeleton. Scale's animation code (animator, IK, ragdolls, get-up, manhole climb,
  first person, imported avatars) works on MakeHuman's "default" bone names with rotation-free rest frames
  facing −Z; each character has such a skeleton with its joints on the Actors joints, and `RigBridge.sync`
  turns its pose into the Actors game-engine rig every frame (Δ of the driving bone conjugated by the half
  turn between the facings, then swung onto the proxy joints), from the model's matrix update, so whatever
  moved the proxy shows. `actors/body.ts` measures the body for sockets and `BodyFit`.
* Detail levels are Actors' (full, medium, crowd: `HumanoidRig.update` by camera distance with hysteresis);
  bone matrices are model-relative (precision kilometres from the origin). Faces: moods and talking are
  Actors expressions (`scale:<mood>[:talk]`, the expression channel's weight flaps the mouth), blinking the
  blink channel.

### Humanoid animation (`src/humanoid/client/anim`)
* `Animator`: locomotion families (ground, swim, climb, air, glide/fly, sit, sleep, dead, stunned) cross-faded by
  weight, carry poses, actions, the superpower layer, additive breathing / look-at / hit springs, foot IK, face and
  fingers. Poses are Euler angles over a neutral (arms hanging, palms to the thighs; `pose.ts`).
* Clips (`clips.ts`, from the Actors pack by `actors/clips.ts`): model-space rotation changes of a 22-bone body,
  retargeted per character at runtime. Quaternius clips (CC0) for walk / jog / sprint, crouch, swim, sit, jump,
  actions; motion capture for standing (`CMU_*`, below).
* **Standing idle = CMU motion capture** (the CMU takes Actors retargeted onto its rig): cut, turned to face −Z,
  the head's motion centred and damped, hips sway kept (weight shifts) around the mean, and looped by
  cross-fading the end into the frames before the cut.
  Clips: `CMU_Idle_1` (113_21 "Standing Still", 1–10.8 s), `CMU_Idle_2` (the same, mirrored), `CMU_Idle_3`
  (77_02 "standing", 1–7.5 s). Each character picks one by seed (`MOCAP_IDLES`) and starts at a seeded point in
  it. Over a mocap idle the clip drives arms and torso fully (no collarbone protraction or procedural calm arms,
  which the Quaternius `Idle_Loop` still gets as a fallback); the arms get a little room by body weight so hands
  clear hips and skirts. Talking blends to `Idle_Talking_Loop`; walking, carry poses, look-at, moods and sitting
  work as before. Relaxed hands curl more toward the little finger, fingers drawn together; fists wrap the thumb.
  `CrowdBaker` bakes one whole idle cycle (`Animator.idleCycle`, sub-stepped, eyes fixed ahead) so baked crowds
  loop without a seam.
* **Flight** (`Animator.flight`, move `fly`): the player pitches and banks the body (`Player.updateRig`) and passes
  `PowerAnim.fly` (tilt 0–1, bank, boost); the animator poses the limbs for it — hover (upright, arms a little out,
  legs together with one knee bent, toes pointed, slow drift), slow flight (arms along the body, head up), cruise
  (right fist ahead, left arm along the body), boost (both fists ahead), banking (head and torso into the turn),
  blended by tilt; fists close on stretched arms.

### Ragdolls (`src/physics/ragdoll`)
People and the player knocked flying, tumbling, lying, getting up — or staying down.
* `skeleton.ts`: 14 parts (pelvis, abdomen, chest, head, upper/fore arms, thighs, shins,
  feet) mapped onto the proxy skeleton's MakeHuman bones, shapes sized from the rig's rest bone heads (or a
  default 1.76 m plan for crowd people without a rig), mass shares, joint limits (ball joints
  with per-axis limits for spine, neck, shoulders, hips, ankles; limited hinges for elbows and
  knees) and a relaxed pose. Body frames are the rig's model axes at rest (rest bones carry no
  rotation), so a body's rotation is its driver bone's world rotation.
* `Ragdoll.ts`: the Rapier bodies and joints (`GROUPS.ragdoll` / `ragdollArm`: exact local
  ground and building prisms from `future/ground.ts`, debris, robots, each other; arms skip
  other ragdoll parts); joint motors give friction and a faint muscle tone; sizes 0.1–100 m
  (mass ∝ k³, damping rates ∝ 1/√k).
* `drive.ts`: seeds bodies from the animated pose; writes bodies back as bone rotations and
  the root position, blended over the animation (no pops; copes with throttled animators).
* `getup.ts`: procedural get-up key poses (from the back: elbows → sit → squat → stand; face
  down: push-up → all fours → kneel → stand) through `Animator.override`.
* `RagdollSystem.ts` (`game.ragdolls`): `knockout(target, { impulse, point, velocity,
  stayDown, lie, source })`, `isActive`, `getUp`, `release`, `onSettled`, `onGotUp`. Every
  knock-down of a person within 45 m of the camera (Down with a fresh fling velocity, i.e.
  `Reactions.knockDown` and all powers, strikes, cars built on it) becomes a ragdoll; crowd
  instances are promoted to rigs (`CrowdRenderer.forceRig`). The player: `Player.downT`
  (combat), hard landings, or the API; `Player.ragdoll` blocks control. ≤ 8 simulated at
  once (the oldest tumbling person falls back to the simple knock-down); settled bodies drop
  their physics and keep the pose (accident/collapse victims, crime actors and hard KOs stay
  down until helped or stood up by their owner). `PedAgent.ragdoll` tells Pedestrians to
  leave the body alone. Bodies land on entrance steps (`LocalGround` adds each building's stoop
  boxes next to its prism) and hit cars: up to 10 cars near tumbling bodies get kinematic boxes
  (`RagdollDeps.cars`; wrecks are physical already).

### Player & scale (`src/player`)
* Height *H* ∈ [0.1, 100] m and *k* = *H*/1.8.
* Mass ∝ *k*³; strength ∝ *k*²; walking speed ∝ √*k* (Froude similarity); cadence ∝ 1/√*k*;
  jump take-off speed ∝ *k*^0.25.
* Drag gives a terminal velocity ∝ √*k*, so tiny players float down.
* Footstep energy ∝ mass × speed², which drives:
  * camera shake
  * crushing cars
  * cracking paving
  * breaking walls when the momentum exceeds element strength
* **GiantBody** (`src/game/GiantBody.ts`, THREATS_PLAN §4.1): the scaling laws (`bodyMass`, `stepEnergy`, `walkSpeed`,
  `gaitRate`) and `GiantSteps` (`interactions.steps`), the footfall and landing effects every body shares — the
  player's own (a short thud on the camera) and a monster's (shake by distance from the camera): dust, a `stomp`
  stimulus with the body's `size` and `cause` (Game, Reactions and the near-future layer crush people, cars, props and
  robots by *its* size and book it to whoever stepped), the sound and a destruction impact under a heavy foot.
* Perception radius (for NPCs) grows with *H*. Tiny players go unnoticed and can be bumped.
* Camera: orbit distance in body heights (mouse wheel), collision-aware, and near/far scale with *H*.
* Flight (F): hover, slow, cruise and boost poses (see Humanoid animation), banking, speed FOV,
  wind streaks, a sonic boom over Mach 1, and the downwash kicks up dust near the ground.

### Life simulation (`src/sim`, in a worker)
Citizens are deterministic: `(home building, slot)` gives age, job, workplace, schedule
and car ownership.
* **Abstract tier** (everyone): the schedule is a pure function of the clock, so it costs
  nothing per tick (Vuntra-style: "where is X at time t" is computed, not simulated).
* **Regional tier** (≈2 km around the player): trips are materialised on the street graph,
  as walking, car or metro legs, and positions are updated at low frequency.
* **Local tier** (≈250 m): steering, collision avoidance, traffic rules (IDM car following,
  signals), and perception and reactions to stimuli. Stimuli are explosions, collapses,
  giants, flight, crashes and gunfire-like bangs. Reactions are flee, gawk/film, take
  cover, help, abandon the car, honk, swerve and reverse. People walk on bridge decks when
  walking along a bridge (or already on it), like cars; paths passing under a bridge stay below.
* Rendering tiers:
  * < 35 m: full Actors characters (their own detail levels); at most 2 new rigs a frame (a ragdoll is never
    held back; the rest stay crowd instances a few frames longer), rig shadows only within
    24 m, foot-IK ground queries cached for 0.25 s on a 0.2 m grid, no per-frame garbage;
    instanced crowd and vehicle attributes upload only the instances in use
  * walking people cache the terrain height under them while they stay within 0.4 m (it was
    the largest cost of stepping 2600 people and most of their garbage); people fleeing more
    than 160 m from the focus step at half rate (the rest of the far ones at a quarter)
  * < 300 m: GPU-instanced crowd with baked vertex-animation textures (`CrowdBaker`: the Actors
    crowd level's merged body + garments mesh, a colour slot per garment by the body layer it takes,
    the scalp coloured as hair)
  * farther: none
  * cars: instanced procedural models with wheel animation and lights

### Landmarks (`src/plan/landmarks`, `src/plan/landmarkParts`, `src/build/landmarks`, `src/world/airfield`)
Special buildings, planned with the macro plan (`MacroPlan.landmarks`, ~10 ms) and different in every city.
* **Which**: a town hall (at the old core: classical with portico and dome, gothic with belfry and spire,
  baroque with clock tower and cupola, or modern slab with campanile and council drum; wings, a square
  with a fountain in front), a stadium (around the edge of the centre: oval or rectangular bowl, 1–3 tiers by
  city size, open / canopied sides / ring canopy / closed roof, running track, floodlights, car parks), 1–4
  attractions by size from a weighted pool that depends on the place (TV / lattice / glass observation tower,
  gothic or domed cathedral, big wheel, obelisk / column / triumphal arch / statue, classical or modern museum,
  lighthouse only on a coast, castle or castle ruin only where there is a hill, botanical glasshouse), and for
  cities from 3.5 km radius an airport.
* **Marvels** (`src/plan/marvelParts`): by chance (≈30 % of towns, up to three in a megacity) rare near-future
  showpieces, each a recipe the seed varies: a 340–1000 m starship spire (lathe hull in bands, swept fins, engine
  pods, boosters, observation rings; big cities only), a helix tower wound by one or two glazed walkways one can
  walk from the street to the roof, a slab pierced by giant round holes (one can fly through them), a twisted tower,
  a skyship (leaning towers carrying a long sky park), a halo tower (inhabited rings on spokes), orbs (pearls on a
  stalk, or a cube of spheres on its corner), a stack of cantilevered blocks. The tallest go towards the centre,
  the helix and orbs to parks and water. The only breakable landmarks (see **Breaking** below).
  `npx tsx tools/marvels.ts <size>` lists which seeds have which; `preview-marvels.html?seed=&radius=` shows one of
  each family (`&still=1&blast=<s>`: cut through a third of the way up, <s> seconds later; key B in the live page).
* **Sites**: every in-city landmark reserves an oriented rectangle inside one cell (`SiteFitter`: inside the cell
  inset by its arterials' half width and sidewalk, so off the sewer manholes too; dry, flat enough, apart from the
  other sites; near its target — the core, a hilltop, the shore, a park; the front (-v) towards the cell edge for
  squares). `planCell` keeps it free: local street cuts that would cross it move along its edge (or the piece
  stays whole), blocks lose the site (holes are split away so lots never land in it, thin leftovers are paved),
  the site gets its ground (`siteZones`: square, lawn or car park, with holes under the structure) and its own
  props (lamps, benches, trees, a fountain, parked cars) — after the cafés, so no terrace spills onto it.
* **Structure** (`landmarkParts`): a list of primitive parts — boxes, cylinders / cones, (elliptic) domes, gable
  and pyramid roofs, stands (quad prisms with stepped seat rows), beams, tubes, barrel vaults, flats, quads,
  lathes (surfaces of revolution, elliptic, open or closed into rings), prisms (outlines in a vertical plane),
  pierced slabs (round holes through), helix walkways, struts (round, any slope) —
  each with a facade-atlas material (layer, tint, window grammar). One description serves the mesh, collision
  (`partObstacles`: the solid parts; open structures like the wheel use hidden collision volumes), the map
  (`partFootprints`) and the planner (`solidFootprints`). Walls that follow the terrain (fortress) sample it.
* **Mesh** (`build/landmarks`, worker job `landmarks`): one `THREE.LOD` per landmark in the facade material
  (shared), near mesh with all details, far mesh without `detail` parts and with fewer segments; 0.1–11 k
  triangles each. Marvels are diced (`build/landmarkDice`): every polygon is clipped along a grid in the
  landmark's frame (3.5–8 m across, 3.5–9 m up), each grid cell with geometry is a piece = one element (`aElem`);
  the near meshes (opaque and glass) name the pieces (a table: key, area, centroid, bounds, layer), the far
  meshes reuse them. 0.6–8.5 k pieces, 5–81 k triangles near; they get their own element texture and materials,
  and their near geometry stays on the CPU (falling parts are cut out of it).
* **Collision** (`world/LandmarkSolids`): a 32 m grid of the solid parts; an obstacle provider for the walker
  (walls stop, tops can be stood on), `WorldIndex.groundHeight` (physics ground) and `WorldIndex.raycast`
  (camera, aiming, sight). Lathes collide as stacks of cylinders (rings as boxes round them), prisms as boxes
  per height band, pierced slabs as boxes round the holes; helix walkways analytically (floor heights per turn
  at a point; floor and outer-wall pieces generated only around a query). On a marvel, an obstacle around a
  broken piece is cut into one per grid level, which stops blocking once fewer than half its pieces stand; helix
  floors check the piece at the point.
* **Breaking** (`destruction/LandmarkWreck`, reached through `Destruction.impact` / `update`): an impact breaks
  the pieces it reaches whose strength (wall material × area, at most 6 m², so a test blast breaks concrete) it beats, spreading at
  60 m/s with debris, chips, dust. When the breaks settle the structure is checked: pieces connected
  (26-neighbourhood) to grounded ones stand, except above a level that kept < 35 % of its pieces. Loose parts
  under 10 pieces shatter; larger ones are cut out (`destruction/extract`) and fall: slender ones (taller than
  their width) topple toward the broken side about a hinge, high up they drop as they turn, and smash along the
  line they land on (impacts on the buildings there, debris, rubble mounds); squat ones come straight down,
  crushing standing pieces under them level by level, and end in a mound. Saves keep the broken pieces
  (`SaveDamage.landmarks`); restoring drops what they held up quietly.
* **Clear glass**: parts flagged `clear` (helix walkways, glass orbs, domes, balustrades) are meshed apart and
  drawn with a transparent physical glass material (`render/materials/clearGlass`), no shadow.
* **Airport**: `world/airfield` picks a flat, dry rectangle just beyond the protected zone around the city (the
  city's terrain stays unchanged), the terrain levels it (`Terrain.height`, a 90 m embankment band) and the land
  use keeps forest, fields and hedges off it. Runway(s) with markings, taxiway, apron, a terminal (flat, waved or
  saw-tooth roof) with jet bridges, a control tower, hangars, parked airliners and a road to the nearest arterial
  node.
* **Map**: footprints on the map tiles (buildings, paving, pitch, track), a star badge per landmark (named on the
  full map, tooltip, compass within ~1.3 km); the map square reaches out to the airport.
* Debug: `npx tsx tools/celldump.ts <seed> <size> out.png 600 landmark:<kind>`.

### Countryside (`src/world/landuse`, `src/world/rural`, `src/build/forest`, `src/build/rural`, `src/stream/Countryside`, `src/stream/Rural`)
The land beyond the city is a global, seed-driven layer, built to sit between several cities later.
* **Rivers** (`Terrain.extendRivers`): the city's rivers continue as meandering countryside rivers to
  the edge of the streamed world (same gradient and width at the junction), plus a few streams joining
  them out in the country. They never come near the city: inside the protected zone (city outline +
  500 m) the terrain is computed from the city rivers alone, bit for bit as without them; beyond it a
  coarse whole-world valley raster (jump flooding) takes over through a 900 m blend band.
* **Land use** (`LandUse.sample`): from the city outline (`world/boundary`), the terrain slope, rivers and
  coast: forest (large warped patches, on slopes, fewer near the city), farmland (flat, dry, away from the
  edge, in farming regions) and meadow, plus a green bank strip; a soft ring of meadow and scattered trees
  around the city. Fields are a patchwork of parcels (`parcelAt`, a warped, rotated, brick-offset grid
  split into strips) with crops (wheat, barley, green cereal, maize, ploughed, pasture, rapeseed, stubble).
  The parcel layout exists in TS and GLSL with the same integer hash.
* **Ground**: terrain tiles carry `aLand` (forest, field, meadow, bank; zero in the city); the terrain shader
  draws forest floor (canopy colour from afar), parcels with crop rows, tramlines and grass margins (each
  fading out before it aliases), meadows and banks.
* **Trees** (`ForestGen.tile` in the city workers, `Countryside` on the main thread): tiles follow the
  terrain quadtree rule. 256 m tiles hold the real trees (forest, bank rows, solitary meadow trees,
  hedgerows along some parcel borders, undergrowth shrubs); near the camera they are drawn with the street
  tree models (full ≤ 75 m, shadows ≤ 45 m, far hulls ≤ ~330 m), every other tile is one or two instanced
  meshes of low-poly canopy clumps (a constant count per tile; in big tiles each clump is a patch of forest)
  out to 11 km. Trunks near the player are obstacles. Budget: ~10–25 MB, ≤ 0.1 ms/frame on average.
* **Lakes** (`Terrain.pickLakes`, `lakeAt`, `lakePolygon`): on a jittered 3.4 km grid, where the land is open and
  fairly level, beyond the protected zone and its blend band (the city's terrain stays bit for bit the same), away
  from rivers, coast, airfield and each other; a lobed, stretched blob whose level sits just under the lowest point
  of its rim. `height` carves a shelving bowl inside and eases the land down to the water in a shore band;
  `waterLevel` / `isWater` know them (swimming), the water tiles draw them, the land use treats the shore as a bank
  (bank trees in groups round them).
* **Settlements and roads** (`world/rural` `RuralPlan`, built in every worker at init from the terrain, the land use
  and the macro plan, ~0.1 s; then attached as `LandUse.settle`): hamlets, villages and small towns on a jittered
  2.3 km grid (open, fairly level, dry, ≥ 900 m beyond the city edge); country roads from the city's outer ring
  (gate nodes: nothing of the city just beyond them; the road leaves radially, then wanders to its village) and
  between villages (nearest neighbours, shortest first, planar — no crossing without a junction —, distinct
  angles at each end, never through the water, the city, the airfield or another village); village lanes as
  spokes from the square plus side lanes in a fishbone; farmsteads on an 820 m grid in the fields (a gravel yard
  aligned with the parcels, its gate facing a dirt track to the nearest road; an orchard beside some).
  `layout(id)` lays out a settlement lazily as ordinary `BuildingDesc`s: houses along every street (denser and
  taller in the core; style from the city's architectural flavour: timber / oldstone / mediterranean / house,
  shop fronts in town cores, barns at the edge), a church with a spired tower on the square, farmhouse, barn and
  sheds round the yard; all boxes dry, fairly level, off the roads and apart. The land use reads it back: fields
  and forest give way to the built-up strip along the streets, yards and orchards, forest to road corridors.
* **Rural tiles** (`build/rural`, worker job `rural`, `stream/Rural`): fixed 1 km tiles out to 7 km; road ribbons
  draped on the terrain (asphalt with a dashed centre line outside villages, lighter lanes, dirt tracks; three
  vertices across), squares and yards, and the buildings of the settlements centred in the tile drawn by the
  city's building shells (near: the shell within ~420 m, else LOD1; ~160 / 80 triangles a house) in one shared
  facade material without destruction state; their boxes block the player. Roads show within 5 km.
  `ForestGen` keeps trees off roads, squares, yards and buildings, adds garden trees in villages and orchard rows.
* Debug: `npx tsx tools/ruraldump.ts <seed> <size> out.png [width] [cx] [cz]`; in game `dev.rural.list(kind)`,
  `dev.rural.look(id)`, `dev.rural.lakes()`, `dev.rural.stats()`.

### Near future (`src/future`)
The city is a believable near future (PLAYGROUND_PLAN §0, decision 16). `NearFuture` owns it; the game
constructs it, updates it, forwards strikes, and it listens to stimuli (stomp, collapse, crash, blast).
* **Delivery robots** (`Robots`): six-wheeled sidewalk robots that leave shops in loaded cells (density
  follows shop density), drive `Pedestrians.buildRoute` sidewalk routes to a door and back, slow down
  and swerve for people (who step aside: the robot sets `PedAgent.sideX/Z/T`), notice a player of any
  size, wait at the kerb until `Traffic.safeToCross` and stop short of a moving car's path. Robots on
  the carriageway (crossing or lying there) go into `Traffic.obstacles` every frame; cars brake for
  them (IDM gap, junction connectors too) and a car waiting at a fallen one has it dragged to the kerb.
  A shove or punch makes them Rapier boxes; a hard hit or a giant's foot breaks them; a fallen robot
  draws a few gawkers / filmers (`attention`).
* **Street-cleaning robots** (`Robots`, kind Cleaner): slow sweepers with spinning side brushes and an
  amber beacon, at night and early in the morning, sweeping block to block (own rng stream).
* **Humanoid service robots** (`ServiceBots`): articulated (body, head, arms as instanced parts) slim
  humanoids at posts that are a pure function of (seed, junction / building): traffic directors on the
  corner of busy signalled junctions (arm gestures follow the signal phase) and greeters at big shop /
  office entrances (head follows passers-by, waves). Knockable / breakable, player obstacles.
* **Exact local ground** (`ground.ts`, `LocalGround`): knocked robots and falling drones are in
  `GROUPS.smallBody` and skip the coarse city heightfield (which ramps up to roofs at building edges);
  they collide with 1 m street-level patches and building prisms (trimesh walls + roof caps) built
  around them on demand; debris (`GROUPS.debris`) ignores those. `resolve` pushes anything still
  inside a footprint out through the nearest wall.
* **Drones** (`Drones`): parcel quadcopters cruising in 25–55 m lanes by heading, routed round towers
  by A* on a coarse grid (`skyPath`: clearance round footprints that reach into the lane, extra cost
  over buildings just below it, string-pulled), the next lane up (+12/+24 m) when there is no way round,
  over the top only as a last resort; climb / sink rates capped. They winch parcels to doors or flat
  roofs (people below glance up); news drones gather over collapses, police drones circle crashes. Attitude follows acceleration; nav lights and strobes as glow dots (`NavGlows`); a swat or
  a giant's body knocks them down (Rapier, break on impact). One positional rotor-buzz loop.
* **Signage** (`Signs`, art in `signArt`): LED fascias, blade signs and billboard screens placed per
  building from (seed, cell, building), attached to the wall elements behind them (they flicker when
  hit and die when their wall breaks), plus holographic kiosks. One instanced quad mesh, own shader; in an incident it
  draws the red alert, the last resort's countdown, the live news feed (a sampler bound to a 1×1 texture until the feed
  renders) and the news pictograms (src/game/aftermath) — no text, one program.
* Robots and drones exist only near the player (≤ 150 delivery + 24 cleaning robots, ≤ 16 service
  robots, ≤ 60 drones), in the furniture material (instanced).
* **Malfunctions** (`malfunction.ts`): a machine with `mal` set (glitching, hostile, shut down) is stepped by the
  threat layer's controller (see "Threats and city response"); `spawnAt` places a robot / drone / service robot for it.
  EV charging posts are street furniture (`evCharger`, beside some parking bays); driverless
  `shuttle`s are a vehicle kind in traffic with turquoise automated-driving marker lamps.
* Vehicles sit on the road surface: `Traffic.settle` samples the surface (terrain, or a bridge deck the
  car drives along, `WorldIndex.bridgeDeck` with a heading) under the axles and wheel tracks for
  height, pitch and roll (smoothed); parked cars are settled once, wrecks keep their resting attitude.

### Powers (`src/game/abilities`, `src/game/powers`, `src/game/Targeting.ts`)
Roster and rules: PLAYGROUND_PLAN §0 decisions 17 and 18. Every power is a ranked ability (`defs.ts`: icon,
text from the real numbers; `tuning.ts`: every number; `Progress`: karma, ranks, hotbar of 10 slots, old saves
migrated — dash was folded into super speed, now only its flight burst).
* **Super speed** is a toggle (`AbilitySystem.speedOn`; a press in flight dashes). On foot `player/speedNav.ts`
  steers the runner: it probes ahead with `Collision.collide` (a cone of widening probes), turns to the nearest clear
  heading on the side it last turned to, and caps the speed so it can stop before what is ahead; holes in the street
  (manholes, stairwells) are avoided and, at speed, skimmed over (`Collision.skimHoles`).
* **Super jump** takes off on the Space press and climbs while Space is held (eased into the rank's height; release
  cuts the climb to a short coast; energy paid per height gained); the leap is steerable in the air.
* **Targeting**: Tab / Shift+Tab cycle people, cars, robots, drones and props in view, nearest the crosshair first;
  Esc clears. `probe()` is the "first thing ahead" ray (targets, standing facade panels — holes let it through —,
  roofs, ground); `inSphere()` lists everything an area effect hits. `TargetHud` draws the corner brackets and the
  target frame (slots for the later con colour and health).
* **AbilitySystem**: energy, input (powers are balanced by energy cost; only a 0.25 s debounce against double presses); tap powers fire through `Elements.fire`, held powers (laser, ice
  path, hydrokinesis) run as a `channel` while the key / right mouse is held. **Punch** is a hotbar power
  like the others (always rank 1 and free, slot 1 by default; super strength sets its force): left click only targets.
  Flight boost multiplies the cruise speed by a factor that grows with the rank (`FLIGHT_BOOST_MUL`).
  Energy (`updateEnergy`): no regeneration while flying; a body above 1.8 m pays `sizeUpkeep(h)` (tuning `GIANT`:
  equal to base regen at 10 m, 14/s at 100 m ≈ 20 s on a full pool). An empty pool sets `exhausted`: the body
  shrinks smoothly to 10 m, pays half its upkeep (so it refills there) and `maxHeight` stays capped until the pool is back to 25 %. Sandbox and the
  admin size override are exempt.
* **Elements**: the elemental powers in the world. With a target they go for it, without one along the crosshair.
  They reuse destruction impacts (laser heat accumulates per 60 cm spot, ≤ 10 impacts/s), debris, dust, props.hit,
  traffic wrecks, reactions.knockDown and the near-future knock. Ice-path sheets are walkable through
  `Collision.extraGround`. Everything done to someone is recorded in `Consequences` (collateral ledger stub).
  **Fireball** (tap): an `Orb` flies from the hands at `FIREBALL.speed` to what the aim probe met (or full reach) and
  bursts there: the old test blast's destruction impact (`'blast'`, `FIREBALL_BLAST`), `Targeting.inSphere` knock /
  burn / wreck (cars from rank 3), the shared look `powers/blastFx.fireBurst`. The old blast itself is still the
  **Shockwave** power (`Interactions.blastAtView`); a person in it takes at most `SHOCK_PERSON` (half at the rim, `Game.strike`).
* **States** (`src/shared/status.ts`): frozen, shrunk, burning, stunned, wet — a WeakMap registry the sim and
  renderers read with one lookup (`statusOf`, free while nothing is affected): peds hold still / walk slower,
  cars stall, crowd instances ice-tint and stop animating, cars / robots / drones / props draw scaled.
* **ElementFx**: pooled beams (camera-facing ribbons), CPU particles (additive and alpha), procedural decals
  (scorch, ice, puddle, fissure), ice crystals and sheets; hidden when empty. `PowerSynth` makes the sounds.

### Street crime (`src/game/crime`, `src/game/deeds`, `src/sim/actors`, `src/game/Combat.ts`)
Phase 1 of PLAYGROUND_PLAN §5 ("Street Hero"), decisions 3–6 and 11–15. `CrimeSystem` (built by the game, updated
every frame) owns the parts and draws what belongs to them.
* **Crime index** (`CrimeIndex`): a deterministic 0..1 per macro cell from (seed, plan): district base (port .70,
  industrial .64, apartments .58 … downtown .30, suburbs .14), density, the poorer inner ring, a seeded smooth noise.
  `hourFactor` shifts it (nightlife and docks worse after dark, business districts calmer). This is the *seeded* index:
  the villain groups' turf is planned on it; the director and the map use the live one (below).
* **The city's pulse** (`src/game/news`): `pulse.ts` (pure, self-tested) groups the macro cells into named
  neighbourhoods (Poisson-disc seeds ~720 m apart), keeps a **live index** per cell (crimes that come off +, stopped −,
  a group's turf +0.08 target, relaxing back with a 25-min half-life of play; saved as differences), turns it into
  **police presence** (patrol cars' spawn weight in `Traffic.policeWeight`, pairs of officers on the beat in
  `crime/Beat`, the response delay of a call), picks a **fresh game's start** (the calmest block near the centre that no
  gang holds, its neighbourhood capped at 0.06) and rolls **off-screen crime** every 20 s by neighbourhood index (not
  within 450 m of the player: the director's ground), stopped by presence. `headlines.ts` words the news for the
  billboards and for passers-by. `CityNews` (game glue) feeds the map (crime layer green → red, neighbourhood names,
  hover line), the billboards (`future/newsArt` cards in the slide shows' slots 2 and 6), Barks small talk (via
  `People.chatLine`), the talk menu's news topic (`heard`, `hood`, `safety` facts) and a toast on entering a
  neighbourhood. Officers on the beat step in at crimes near them through `Police.footCrime` / `footPlayer` (a unit's
  scene work without a car: the arrested wait with them for the car).
* **Director** (`CrimeDirector`): every 4 s a slot roll `deriveSeed(seed, 'crime', day, hour, slot, cell)` against
  `crimesPerMinute` (index × hour × setting: average district ≈ one street crime per 2 min, bad ≈ 1/min, safe ≈ 1/10 min;
  off / calm ×0.4 / normal / chaos ×3.5) picks whether and which crime starts (same seed + day + hour + district →
  same rolls); site and outcome are live. At most 1 / 2 / 3 crimes at once (calm / normal / chaos), cooldowns between.
* **Villain groups** (`src/game/factions`, VILLAINS_PLAN Phase 1 part 1): `planFactions` seeds a street gang and a
  Syndicate per city (archetypes fixed in `archetypes.ts`; name, palette and emblem from the seed), each with a home cell
  (affinity × crime index × density × noise) and an influence per macro cell (affinity × falloff over the archetype's
  reach × a seeded field); the strongest group ≥ `HOLD` holds a cell. In a held cell the director weights the kinds by
  the group's operations (`groupWeights`: the gang mugs, the Syndicate robs); a crime whose site lies in a group's turf
  is its operation (`Crime.faction`): members wear its uniform (`factionOutfit`), the target frame names the group, the
  map marks it in the group's colour, the karma line says who was stopped. Turf is a map layer ("Turf": tint per cell,
  dashed borders from shared arterial edges) with the groups in the legend. `dev.factions()`, `dev.crime(kind, dist, factionId)`.
  Part 2: group-only kinds (`GROUP_KINDS`: `Racket`, a Mugging with the shopkeeper as the victim; `Tagging`, paint at a
  wall beside a door for `TAGGING.paintFor` s, emits `tagged`) roll only in held cells, falling back to the player
  cell's group or aborting. Results move turf (`shift`: −0.14 when the player stops one, +0.05 when one gets away,
  +0.04 per tag, half as much next door via `FactionMap.near`); holder changes redraw the map and toast. Finished tags
  (`Graffiti`, one canvas texture per group, newest `TAGS.max`) and turf as deltas from the seeded influence
  (`saveFactions`, hundredths) go in saves (`SaveData.factions`, save v4). Crime kinds are one table (`crime/kinds.ts`).
  Phase 2: archetypes name their `rivals` (`relation`: hostile / wary). `TurfBrawl` (kind `brawl`, rolled only where
  `rivalsAt` finds a hostile group on the cell or next door): two sides of 2–3 (`memo.side`, each in its own group's
  colours, `Actor.faction`) meet on a pavement and pick the nearest standing rival; one side beaten → `won` (winner
  +0.08, loser −0.1); the player close → broken up (both lose). Hideouts (`factions/Hideouts`): one per group, a door
  of an ordinary building in its home (or strongest) cell, picked from the loaded cell's doors by seed and move count;
  found when passed in view or told by a cuffed member (map diamond); `HideoutGuard` posts 2–3 guards while the player
  is within `HIDEOUTS.guardR`; E at the door with them beaten busts the stash (−0.32 there, lie low 36 game hours, then
  a new door). Off-screen `drift` once per game hour (catch-up ≤ 24 h): influence moves towards the seeded hold ×
  strength (a beaten group regrows to less; its home never below `DRIFT.home`), raised next to its own turf, lowered
  where a rival presses, seeded noise; hysteresis on changes of hand (saves store each group's held cells, so a cell kept below HOLD stays held). Crimes emit `subdued` once when everyone is down
  or giving up: the stop is rewarded then (`Crime.paid`), not at the arrest. Hideouts go in `SaveData.factions.hideouts`.
  Phase 3 part 1, powers: `powers/Caster` is the actor-agnostic caster core (pure): `VILLAIN_POWERS` (bolt, fireball,
  frost, gust, quake, dash, shield, stun grenade, smoke; each a wind-up tell, cooldown, range, damage under the
  player's knock-down threshold), `Caster.choose` (range, clear line, cooldowns; shield when hurt, smoke only on the
  run) and the stages begin → tell → release (→ hold for shield / dash) → end. `Crime.promote` makes a criminal a
  lieutenant (×1.8 hp, ×1.35 strength, brave, `memo.lt`); `Crime.usePowers` runs it from `fight` / `flee` with the aim
  fixed at `begin`, so a step aside in the tell dodges. The world side is `crime/VillainCasts` (through
  `CrimeWorld.cast`): ≤ `CASTERS.maxCasting` casts at once city-wide, effects from the powers' pools (ElementFx,
  blastFx), the player hurt through PlayerHealth (kind `power`), frost sets `Player.chillT` (slow), stun and quake
  `Player.downT`; people are knocked down, nothing is booked to the player. Combat lets `CASTERS.shieldTakes` through a
  shield (`memo.shieldT`) and never floors a shielded actor. Archetypes name their `lieutenant` (gang Brute: dash,
  quake; Syndicate Enforcer: stun, frost, shield, smoke) and its chance per operation kind, rolled in `enlist`
  (`lieutenantOutfit`: glowing accents); a lieutenant KO pays double. The player's own powers (`Elements`) do not run
  on the core yet.
  Phase 3 part 2: `CITY_GROUPS` seeds four groups (gang, Syndicate, techno-cult, elemental cult; saves match groups by
  archetype, so older saves keep their turf). Channelled operations share `crime/Channeling` (members walk to posts,
  workers channel with `memo.work`, guards watch; the hero within `noticeR` or a blow breaks it off for good; the work
  finishing emits `done` once): `Hijack` (techno-cult, at a free delivery robot from `CrimeWorld.machines`, else a shop
  door) calls `CrimeWorld.hijack`, which makes a `crime/HijackedFleet` — a `RogueOwner` turning nearby robots, a
  service robot and drones hostile under `threats/RogueMachines` (they spare the hackers via `RogueOwner.spares`); it
  ends after `HIJACKED.duration`, when the hackers are subdued (link cut) or when all are disabled, then the machines
  reboot. `Ritual` (elemental cult, a circle before a landmark from `CrimeWorld.landmarks`, else a pavement) calls
  `CrimeWorld.ritual` (`VillainCasts.ritualBurst`: fire, frost or storm by the cult's palette). `VillainCasts.opFx`
  draws the work (sparks to the port, rune ring and rising column). `done` gains `SHIFT.ritual` turf; escaped channelled
  crimes gain nothing more. New power `emp` (Technomancer): cars stall, drones drop, the hero is jolted and slowed.
  Dev: `dev.crime(kind, dist, 'techno' | 'cult', 'lt')`, `dev.rushOps()`, `dev.fleets()`.
  Phase 4 part 1, bosses: `factions/Bosses` (pure) seeds a named boss per group (`BOSS_KINDS`: title and an own power
  on top of the lieutenant set) and keeps notoriety per group (0..100; up on KOs, stops, busts, a boss beaten or
  escaped; fades `NOTORIETY.fade` per game hour). Heat `wary` raises lieutenant chances (`ltChance`), posts an extra
  hideout guard (`HideoutGuard.extra`) and lets the boss lead an operation now and then (`bossChance`); `hunted` sets
  `memo.grudge` on members (`Crime.decide`: they fight while fit) and puts the boss at the hideout door. The boss is a
  `Crime.promote(c, powers, BOSS)` (memo.boss, fights to 20 %; `bossOutfit`); CrimeSystem tracks `bossOf` per crime:
  cuffed means `jail` (72 game hours, +24 each time, then a breakout that leaves the group wary), gone after the hero
  was on to them means an escape (+notoriety). Boss jailed and stash busted at once: the group has collapsed (no
  operations, its cells count as nobody's in `playerCell` / `begin`) until one of the two is over. Saved in
  `SaveData.factions.bosses` (by archetype). Dev: `dev.bosses(group?, notoriety?)`, `dev.jailBoss(group, hours)`,
  `dev.crime(kind, dist, group, 'boss')`.
  Phase 4 part 2, boss operations: `crime/BossOperation` (one class, `BOSS_OP_SPECS` per kind: heist, takeover,
  uprising, awakening, treewake, deadrise) — the boss out front, workers at the site (door, street or circle), guards
  and lieutenants; the work runs while workers stand, the boss beaten breaks the crew (`broken`), done calls
  `CrimeWorld.bossOpDone`. On `commit` CrimeSystem wraps it in a `threats/BossEvent` (archetype `boss`) so the city
  response treats it as a threat event. `bossOpChance` schedules them per group (gap and chance by notoriety). Eco-radicals
  and necromancers: `crime/Sabotage` (robot, else parked car, else shop; done: `CrimeWorld.sabotage` wrecks and rewilds),
  `crime/Raising` and `crime/Procession` (thralls adopted as victims with `memo.thrall`, led along a route; E or the
  leader beaten wakes them, `woken`). Skeletons are criminals made by `Crime.raiseDead` (`memo.skel`, always fight);
  CrimeSystem dresses them on `risen` (`skeletonOutfit`, the `bones` garment pattern, a skull), lets KO'd ones reform
  while a non-skeleton member stands (`undead`) and crumbles them otherwise or when the crime ends. `crime/DogPack` (pure)
  is a Beast-master's pack; `crime/Packs` draws them (`deeds/critters` dog), routes hits (Game.strike, the powers'
  `swarm` hook) and the `whistle` cast. The Elder's `treewake` starts `threats/AwakenedTree` (archetype `tree`, a major
  threat: the street tree's own model on three IK root legs, sweeps and slams at cars, robots and lamps, aggro on
  whoever hurts it, `ThreatActor.onElement` makes fire hurt it 2.5×; beaten it roots as a gnarled tree kept for the
  session). Dev: `dev.bossOp(group, dist)`, `dev.packs()`, `dev.threat.spawn('tree', { dist })`.
* **Crimes** (`Crime` base, `Snatch`, `Mugging`, `Robbery`): small FSMs (approach → commit → escape / fight /
  surrender → subdued → resolved, or failed / aborted) over real people: victims are passers-by, criminals spawn out of
  view or are converted walkers. Staging only (decision 15): screams and "help!", pointing, cowering with hands up, a
  thief who sprints, looks back and slows to blend in, witnesses who turn and film, a shopkeeper shouting from the door,
  an alarm bell, a getaway car with hazards on. Criminals weigh up the player (con): fight, flee, surrender. Loot drops
  where they go down; E picks it up and gives it back (the victim waits for it). All world access goes through
  `CrimeWorld`, so a crime runs headless in `selftest.ts`.
* **Mad bomber** (`Bomber`, any turf, the gang more often): walks to the busiest pavement in the ring and lobs bombs
  (`CrimeWorld.bomb` → `crime/Bombs`: an arc, a hissing lit fuse on the ground, then `fireBurst`, knock-downs with cause
  `'other'`, cars wrecked / set burning, a destruction impact booked as `'fire'`, the player hurt as `'bomb'`, a
  `gunfire` scare). Targets: the hero within `BOMBER.atPlayer` m (led by their velocity), officers, cars, the crowd.
* **Actors** (`sim/actors/Actor.ts`): `PedAgent.actor` (role, state, health, goal/speed, facing, held item, outfit,
  one-shot animation). `Pedestrians.step` steers actors to their goal and keeps the physics; they are not despawned
  while pinned, Reactions leaves them alone, `CrowdRenderer` gives up to 8 of them full rigs out to 60 m and plays
  their actions (hands_up / cower poses), moods, look-at and held items (knife, bat, bag). Budget 40 actors.
* **Combat** (`Combat.hitActor`): impulse → damage → stagger / knock-down / KO by health (an ordinary punch: 12 of a
  thief's 30). Punches (`Game.strike`, one body per punch, soft-locked target first), tackles at a run and police
  take-downs go through it; knock-downs from powers arrive via `Reactions.onKnockDown`. `onKnockdown` listeners get the
  impulse (ragdolls detect fresh knock-downs themselves).
* **Player health** (`PlayerHealth`): criminals' punches / knives / bats, cars, falls, collapses; regeneration out of
  combat; a heavy hit knocks the player down (`Player.downT`), zero health knocks them out (fade, wake where they
  fell, small karma / reputation cost). Sandbox: invulnerable by default (pause menu toggle).
* **Police** (`Police`): a call sends the nearest patrol car (or one from out of view) with siren (`Vehicle.task`,
  `.siren`: runs red lights, cars ahead pull over), two uniformed officers get out, cuff the knocked-out and the
  surrendered, run down and tackle the rest, walk the arrested to the car.
* **Justice** (`Justice`): reads the collateral ledger (`Consequences`, now with the hit object): hurting bystanders,
  police or property in front of witnesses costs karma and reputation and builds heat → wanted 1–3 (officers chase and
  arrest: a fine in karma); out of reach long enough drops a level; E next to an officer or police car turns the player
  in (smaller fine); good deeds cool the heat.
  Buildings: `Destruction` remembers who broke each building last (`as(cause, fn)` around the monster's, the army's
  and fires' impacts; the player otherwise) and reports `onDamage` / `onCollapse` (blamed within 120 s); Game books the
  player's into the ledger (`building:facade`, `building:collapse` with the storeys as `size`). Facade damage before
  witnesses costs a little (`JUSTICE.facade`, every 2 s at most); a collapse the player caused is always known and
  costs heat, karma and reputation by storeys (`JUSTICE.collapse`), once per building.
* **Reputation** (`Reputation`, −100 and up (no ceiling) per city and mode): crowds cheer / wave or step away, police suspicion; HUD
  chip and P screen. **Con** (`Consider.ts`): target vs player strength → grey … purple on the target frame and brackets.
* **Small deeds** (`deeds/SmallDeeds`): seeded every few minutes — a cat up a tree (owner pointing up, meowing; climb with
  E, jump or fly), a runaway dog trailing its leash (catch it, it follows you back), a dropped wallet (the owner pats
  their pockets later). E while carrying puts the cat / wallet down (next to its owner it counts as returned; when E
  has nothing else to do). Sounds: `tools/synthCrime.mjs` (siren, alarm bell, cuffs, meow, bark, cheer, shouts).
* **HUD** (`ui/CrimeHud`): over every active criminal within 80 m a pulsing red chevron with a health bar (from the
  moment the crime is committed until surrender / KO / arrest), health bar, reputation chip, wanted stars.
* **Helping people up** (`game/Deeds`): fallen people within 160 m are marked; ones nobody can get to (indoors, in the
  water, at a height that does not match the ground) get no marker and leave after a few seconds.

### Threats and city response (`src/game/threats`, `src/game/response`)
THREATS_PLAN Phase A ("Robot malfunction"), Phase B stage 1 (the Strider), stage 2 (the army) and stage 3 (consequences and the
last resort), PLAYGROUND_PLAN §0 decisions 2, 15 and 19.
`ThreatDirector` (`game.threats`) and `ResponseDirector` (`game.response`) are built after the crime layer and updated
every frame (`prof.threats`).
* **Threat clock** (`ThreatClock`, pure, tested in `selftest.ts`): pressure = played time + karma earned × 6 s + the
  player's own ledger entries (chaos) × 1.5 s. Event n has a seeded gap (`deriveSeed(seed, 'threat', n)`: the first minor
  event no earlier than 45 min of play, then 20–30 min apart, × the "City events" setting: off / rare ×2 / normal /
  frequent ×½) and fires when played ≥ last + gap and pressure ≥ last + 1.4 × gap. A seeded 4–8 min before, the clock
  arms and schedules 2–3 omens of the coming archetype over that lead; the event never comes before them, and waits
  while the player is underground, indoors or a giant. Saved per city and mode (`scale.threat.v1.…`); the setting is a
  pause-menu preference. Archetypes plug into the clock's table and the director's `ARCHETYPE_IMPL` (omens, start,
  fallback omen kinds); every event implements `ThreatEvent` (centre, strength, people hurt, targets for the police,
  shutdown; `tier`, `engageOnFoot`, `actors`). **Major events** (the Strider): none before 3 h of play (× the setting's
  scale) and only once the karma earned in the city reaches a milestone (150, +250 per major; `ClockState.karma`,
  `majors`, `lastMajorAt`), then 1.5–3 h apart; when one is due the next planned event is major, with a 10–16 min lead
  and 3–4 omens of its own.
* **Rogue machines** (`RogueMachines`, the near-future layer's `MalfunctionCtl`, `src/future/malfunction.ts`): a robot,
  service robot or drone with `mal` set is stepped by the controller (one early return in each class's step; knocks are
  reported to it; status LEDs in shader modes 3 hostile red / 4 glitch flicker / 2 dark, the livery parts red; kept
  loaded to 720 m). Glitch (omen): stops dead and spins, a drone sags out of its lane and lurches, a service robot
  twitches, then they carry on. Hostile: delivery and cleaning robots hunt people and the player (knock-downs with
  cause `threat`, at most 3 machines on the player, one blow per 1.2 s), rammers dent and stall cars, blockers line
  up across the street (Traffic.obstacles); knocked over they right themselves after 2.6 s until they have taken
  their impulse hit points (delivery 600 N·s: three ordinary punches; service robot 950), then break. Service robots
  leave their posts and swing at people; drones hover over a target, dive to head height, hit and climb. They keep to
  their district (85 m leash round the event's centre). The last knock's cause (player / police / threat) is kept.
* **Robot malfunction** (`RobotMalfunction`): near the site 9–12 delivery robots (those about, the rest rolling out
  of shop doors), 2–3 service robots and 4–6 drones (overhead ones drop their parcels, more fly in) glitch for a
  moment and turn. A `threat` stimulus at the swarm's centre keeps people away; it ends when every machine is out of
  action (stopped) or after 5 min (the fleet is shut down remotely: what is left powers off; drones fly home).
  Omens (`robotOmen`): glitching robots, a drone dropping out of its lane, screens tearing (`Signs.glitch`).
  Rewards: a machine the player disabled 5 karma (service robot 8) +0.5 rep, +3 when it was going for someone,
  20 karma +4 rep and cheers when it is stopped with the player's help (≥ 2 machines).
* **The brood** (`Brood.ts`, archetype `brood`, minor; Phase C): a swarm of small creatures out of the sewers.
  `brood/BroodSim.ts` is the pure simulation (no three.js, no Game; deterministic, tested in `selftest.ts`), stepped at
  a fixed 15 Hz and interpolated for drawing: the creatures (≤ 150; skitters 1.1 m, 1 hp, and one brute 2.4 m, 6 hp
  per 25) wait in the sewer and leap out of up to three manholes near the site (`findHoles`; a drain at the kerb when
  there is none) in a stream; boids on a 2.5 m grid (separation by body size, a little alignment and cohesion, a
  burst-and-pause gait); each goes for the nearest prey within 18 m that is not covered yet (≤ 5 on a person, 8 on the
  player, 10 on a car, 4 on a robot; brutes prefer cars), else for the swarm's goal (the busiest spot round about,
  or the player once they have killed a few) at its own offset in the carpet, never beyond a 120 m leash. A skitter
  running into a facade may climb it (`BroodWorld.wall`: a building taller than it is): up to a seeded height, cling,
  drop off — or over the edge onto a roof ≤ 14 m up; the others slide along. Bites (`Brood.bite`): people knocked
  down (cause `threat`), the player 4 hp (brute 10, one per 0.6 s), cars gnawed to a standstill and rolled over after
  9 gnaws (a brute's bite counts 4), robots chewed apart. Hits (`BroodSim.hit` / `damage`, effect and hit points):
  `Game.strike` (punches and blasts, J / 150 hp, flung), and through `PowerWorld.swarm` → `ThreatDirector.broodHit`
  every power: fire wave (slabs as the front passes), laser heat, frost nova (frozen; the next blow shatters),
  chain lightning (side arcs at every bolt point, then the chain jumps on from creature to creature), seismic stomp,
  whirlwind, hydrokinesis, a giant's footsteps; police rounds (dmg / 20) and batons through `targetsNear` / `strike`
  / `shoot` (`engageOnFoot`). Killed ones are flung, lie curled on their backs and fade after 5 s (no gore). It ends
  when all are dead or ≤ 12 % are left (stopped), after 5 min (retreated) or with the player 700 m away for 30 s;
  leaving, the rest run for the nearest hole (or slip into a drain after 20 s). One instanced mesh for every swarm
  (`brood/broodMesh.ts`, `threats.broodMesh`: a three-part body, spines, mandibles, glowing eyes, six legs in a
  tripod gait in the vertex shader; up a wall it faces up; frozen ones turn icy; warmed at start). Sounds
  (`tools/synthBrood.mjs`): `brood_chitter` (a loop at the creature nearest the camera, louder with more out),
  `brood_screech`, `brood_bite`. Omens (`broodOmen`): `chitter` — a manhole near the player rattles, dust and a
  chittering from below, a small `tremor`; `glimpse` — three creatures (`BroodGlimpse`, a tiny BroodSim) dart out of
  one manhole and down another across the street. Rewards: 1 karma a small one, 5 + 0.5 rep a brute, +2 for one that
  was on someone (every 4 s at most), 20 karma +4 rep and cheers when it is stopped with ≥ 8 kills by the player.
  Dev: `dev.threat.spawn('brood', { count: 150, brutes, dist })`, `dev.threat.brood.status() / .hit(effect, r, dmg) /
  .leave() / .player(dist)`, `dev.threat.omen('chitter' | 'glimpse')`; admin console "City events".
* **The Burrower** (`burrower/Burrower.ts`, archetype `burrower`, major; Phase C part 2): a 95 m worm tunnelling under
  the city. Body: `burrower/wormRig.ts` (pure, tested) — a chain of 26 joints laid at fixed arc lengths along one
  polyline: the trail the head has travelled (under the streets, up out of a hole, over in an arc and down into the
  next: the tail slides out of one hole and into the other), or, standing in a hole (`anchorAt`), a Hermite curve from
  the head down into the hole's mouth and the trail below it (`release` bakes the curve into the trail when it dives);
  frames are parallel-transported from the head (no flips standing straight up), a slow peristaltic swell, three maw
  petals swung about hinges on the lip (`petal`); never through the street outside its holes (`keepAboveGround`).
  Skin: `burrower/wormSkin.ts` builds a closed skinned mesh with the creature skin's `Builder` (`rig/skin.ts`: ringed
  segments with dorsal plates, a flattened belly, bristles, glowing flank pits, a throat with tooth rings, three
  toothed petal shells); `WormMesh` draws it in `CreatureMesh`'s one material (bone 0: pits on the ridge channel, the
  gullet on the eyes channel), so it compiles no program of its own. Way: `burrower/burrowerRoute.ts` (pure, tested) —
  an arterial junction 650–1050 m out on the hero's side (inside 82 % of the city's radius), Dijkstra over the
  arterials (trunks cheaper, bridges allowed) to the junction nearest the main centre, resampled every 8 m, breach arc
  lengths (first after 90–150 m, then every 130–210 m). Event: travels 18 m down at ~9 m/s steering for its goal (the
  route ahead; whoever it hates most within 200 m; a tower downtown; the way out), with cracks (`DecalKind.Crack`),
  dust and a positional `burrower_rumble` loop above it, `tremor` stimuli, drivers stopping; breaks out at a planned
  breach, beside the hero (within 45 m, every 25 s at most), under whoever it hunts, beside a tower downtown, or at a
  heavy landing over it (a `stomp` / `blast` stimulus of the player's of intensity ≥ 3.6 within 30 m: stunned 4 s).
  A breach: the street bulges 2.4 s, a sinkhole opens (`Sinkholes.open`), the head bursts up and rears 26 m over the
  street; 14–22 s up (roar with the maw open — `maw` exposed, ×4; slam = `GiantSteps.land` at its size plus knock-downs,
  crushed cars and the player hurt; snatch = a car wrecked and flung; bite = a destruction impact on a facade, low
  buildings crushed; swat = drones and the army's helicopters near its head), then a 2.6 s quadratic arc into a
  second, smaller hole 18–26 m on (or back down its own). Downtown (`rampage`) it breaks out beside towers for 240 s,
  then leaves (`retreat`: tunnels towards its entry, gone after 70 s); 30 % hp: it dives and leaves (60 karma + 6 rep
  if the hero hurt it most); 0 hp while up: the column topples onto the street (crushing what is under it), 120 karma
  + 12 rep, the body lies in `ThreatDirector.wormRemains` for `BURROWER.bodyHours` game hours, then goes when the
  camera is > 320 m away (no crane: the cleanup is the Strider's). A ThreatActor (2600 hp; zones maw 0.55 (weak while
  open), head 0.65, body 0.88, belly 0.72) whose `actors` are empty under the street (nothing targets or hits it
  there), and an ArmyFoe (`armyFoe`): the Guard and the army come along its route, `hidden` holds their fire while it
  is under; police on foot fire while it is up; `ceiling` 4 (no last resort). `Underground.metroHold` eases every
  train to a stop while it is active (the timetable runs `metroLag` s late after). Not saved (it ends with the
  session). Omens (`ThreatDirector.burrowerOmen`): `rumble` — a shudder, `burrower_rumble_far`, cracks running across
  the street from the hero, car alarms; `pothole` — a small sinkhole 18–45 m away with a crack round it. The clock's
  first major event is always the Strider (`FIRST_MAJOR`). Sounds (`tools/synthBurrower.mjs`): `burrower_rumble`,
  `burrower_rumble_far`, `burrower_breach`, `burrower_roar`, `burrower_slam`, `burrower_dive`. Dev:
  `dev.threat.spawn('burrower', { near })`, `dev.threat.burrower.status() / .breach(atHero) / .slam() / .dive() /
  .skip(m) / .damage(zone, n) / .die() / .retreat() / .route() / .omen(kind) / .hole(dist, r) / .holes()`; admin
  console "Giant worm".
* **Sinkholes** (`burrower/Sinkholes.ts`, `threats.sinkholes`): a crater mesh per hole (`buildCrater`, pure: a jagged
  broken-asphalt rim just proud of the street, a sheer wall of asphalt and sub-base, a soil bowl to 4.5–6.5 m
  (`craterDepth`), tilted road slabs on the slope, rubble, a pipe stub) in one vertex-coloured material warmed at
  start; the street and terrain shaders discard over it (`holes` → `Game.updateHoles`, before the metro entrances);
  the ground dips (`WorldIndex.dip` in `surfaceOffset`: walking, physics heightfields — invalidated as it opens —
  cars, decals and debris follow it); cars stop short of it and none spawn by it (`Traffic.holds`), people keep off
  (`Pedestrians.pits`). `site(x, z, r)` only allows a carriageway (snapped to its middle) in a loaded cell, clear of
  water, bridges, buildings, landmarks, metro entrances and other holes, keeping 1 m of ground over a sewer or the
  metro (less than 2.2 m deep: refused). Opening (1.6 s, a sag then the drop): cars wrecked into it, people knocked
  down, props crushed, building fronts within 5 m undermined (`stomp` impacts at their foot), dust, `collapse`. Kept
  12 game hours, then filled in when the camera is > 260 m away; at most 12; saved (`SaveThreats.sinkholes`).
* **The Leviathan** (`leviathan/Leviathan.ts`, archetype `leviathan`, major; Phase E part 1): a river creature that
  never leaves the water. Way: `leviathan/leviRoute.ts` (pure, tested) — of the city's own rivers the one with the most
  bridges, entered `LEVI_ROUTE.lead` m downstream of its first bridge (inside the city), up to three bridges within
  1500 m, a quay stop (a bank node within 130 m) between two bridges more than 260 m apart, each bridge stop 13 m off
  the deck in the channel. Body: a `WormRig` (from the Burrower) at 0.55 size whose head rears 12 m out of the water
  and six tentacle rigs at 0.27 size anchored on a 5.5 m ring under the surface (anchored mode: a curve from the tip
  down to the root), all drawn by one tinted `WormMesh` (7 slots, the creature material: no new program). Phases:
  `travel` 5 m down at 7 m/s (foam wake, a `leviathan_surface` surge, drivers stopping), `rise` 3 s, `attack`
  (bridges 45–70 s, quays 25–35 s: tentacle acts reach / grab (a car follows the tip, then is flung into the river) /
  smash and sweep (impacts on the deck or bank: knock-downs, crushed cars, cracks; five blows on a span and
  `BridgeBreaks.collapse`, at most `spansPerVisit` 2 per stop, decals in the gap cleared) / swat (air targets); the head
  roars and snaps), `sink` 3 s and on. Ends after its last stop, at 30 % hp (60 karma + 6 rep if the hero hurt it
  most), after `visitMax` 720 s, or brought down (slumps, sinks, gone after 26 s; 120 karma + 12 rep). Frost freezes it
  (1.2 s per s of frost, up to 8 s, ice decals), fire ×0.5, shock ×1.4. A ThreatActor (2200 hp; zones maw 0.5 (weak
  ×4), head 0.7, tentacles 0.6, neck 0.85), `actors` empty while under; an ArmyFoe (`hidden` under the surface, no
  last resort). Not saved. Omens (`ThreatDirector.leviathanOmen`): `wake` — a V of foam moving up the river from its
  entry, `surge` — the water boils beside one of its stops, a deep surge, drivers on the bridge stopping. Sounds (`tools/synthLeviathan.mjs`): `leviathan_surface`,
  `leviathan_roar`, `leviathan_slap`. Dev: `dev.threat.spawn('leviathan', { near })`, `dev.threat.leviathan.status() /
  .surface() / .near() / .sink() / .breakSpan() / .damage(zone, n) / .freeze(s) / .die() / .retreat() / .route() /
  .omen(kind) / .bridges()`; admin console "Leviathan".
* **Fallen bridge spans** (`leviathan/BridgeBreaks.ts`, `threats.bridgeBreaks`): a gap per fallen span (`breakSpan`,
  pure: between neighbouring piers (`bridgePiers`) or a 16–24 m piece, 4 m inside the deck ends, clear of other gaps).
  The gaps go on the bridge profiles (`BridgeProfile.gaps`: `WorldIndex.bridgeDeck` finds no deck there, so `wet()`
  sees the river) and to the worker (`buildBridges(macro, terrain, gaps)`: broken ends, slabs in the water;
  `CityStreamer.rebuildBridges` swaps the geometry). Collapse: cars and people on the piece drop into the river, dust
  and foam, the `bridge` HarmTarget booked. Mended after `BRIDGE_BREAK.keepH` 24 game hours with the camera > 300 m
  away; saved (`SaveThreats.bridges`, rows edge, s0, s1, until, seed).
* **The Roc** (`roc/Roc.ts`, archetype `roc`, major; Phase E part 2): a giant bird of prey. Body: `roc/rocRig.ts` (pure,
  24 bones: body, tail fan, neck, head and jaw, three-bone wings with a primaries bone, three-bone legs; controls for
  spread / beat / mantle / fold, perch, grip, look, gape, tail; 15 hit capsules), `roc/rocSkin.ts` (one closed skin of
  47 parts: body loft with eye spots, scalloped wing blades, seven primaries a side, nine tail feathers, feathered
  thighs, scaly shanks, four toes with talons) and `roc/RocMesh.ts` (a 3-slot SkinnedMesh pool in the creature
  material: no new program; bone 0 carries the eye glow). Where it goes: `roc/rocPlan.ts` (pure, tested) —
  `pickPerch` (one of the three tallest standing buildings ≥ 20 m within 340 m, feet 3.2 m in from the edge facing
  the looker), `entryPoint` (900 m out beyond the hero, 120 m up), `pickPrey` (buses count thrice). Acts: `arrive`,
  `circle` (60–90 m round the hero, screeches), `perch` (approach, final glide, stand 18–28 s: gusts every 5–8 s
  within 30 m knock people down and hit props and the player, pecks), `snatch` / `carry` (the car follows the
  talons, dropped from 55 m: `makeWreck`), `dive` (air targets), `swoop` (talons at the top aggro), `grounded`
  (tumble, stand `groundT` 9 s, takeoff), `leave`, `fall`. Flight steers round roofs (`clear` 22 m over the floor
  ahead). Grounded by wind (`onElement('wind')`, summed `windDown` 2.5; the gust power passes it through
  `Elements` for every threat) or 240 recent wing damage. A ThreatActor (1800 hp; zones head 0.45 (weak ×3 while
  screeching or grounded), body 0.7, wings 0.5, talons 0.65); frost ×0.8. Ends flown off at 30 % hp (60 karma + 6
  rep), after `visitMax` 600 s, or brought down (falls, lies `bodyHours` 6 game hours in `rocRemains`; 120 karma +
  12 rep). An ArmyFoe (`chased`, route via `playerPath`). Not saved. Omens (`ThreatDirector.rocOmen`): `cry` — a
  far-off screech from high up, `flyover` — the bird passes high over the hero (drawn in `rocFly`). Sounds
  (`tools/synthRoc.mjs`): `roc_screech`, `roc_cry_far`, `roc_flap`. Dev: `dev.threat.spawn('roc', { near })`,
  `dev.threat.roc.status() / .near() / .perch() / .snatch() / .swoop() / .dive() / .ground() / .leave() /
  .damage(zone, n) / .die() / .omen(kind)`; admin console "Roc".
* **The giant mech** (`mech/Mech.ts`, archetype `mech`, major; Phase E part 3): a walking war machine. Frame:
  `mech/mechRig.ts` (pure, 18 rigid bones: pelvis, hull (twists to `aim`), cockpit, two shoulder pods, a cannon arm
  and a hammer arm, reverse-jointed legs solved by two-bone IK to world foot targets (soles flat), two heat vents
  that slide out; 18 hit capsules), `mech/mechSkin.ts` (84 closed hard-surface parts: slanted blocks and cylinders,
  each on one bone, flat normals; the visor on the `eyes` glow channel, the vents on `ridge`; uv stretched so the
  creature material's scale texture only weathers the paint) and `mech/MechMesh.ts` (a 2-slot SkinnedMesh pool in
  the creature material: no new program). Way: `planBurrowerRoute` (from the hero's side over the arterials to
  downtown), walked at 3.6 m/s (`walk`); downtown (`mode` 'rampage') it paces the last `patrol` 160 m. Gait: a foot
  steps when it lags a stride behind its spot under the hip, one at a time (swing 1.2 s, lifted 3.5 m); a footfall
  is `steps.land` without impact plus cars within 4.9 m wrecked flat, knock-downs, `onBlow('step')`. Acts: `salvo`
  (hull on the target — top aggro within 280 m, else a facade 40–280 m ahead — pods up, 12 missiles 0.14 s apart on
  arcs at 85 m/s; a blast: fire and smoke on the shared particles, a destruction impact from a token bucket (4,
  +1.5/s), cars within 4.5 m wrecked, knock-downs in 7 m, the player hurt, `onBlow('slam')`), `cannon` (fliers within
  220 m from `airTargets` or drones, or the flying hero at the top of its aggro: tracers, hits), `smash` (the hammer
  on whoever is within 15 m in front on the ground), `vent` (heat ≥ 1 after two salvos: 7 s, steam, the `vents` zone
  exposed ×3.5), `shutdown` (frost on open vents: 6 s sagging, visor dark), `kneel` (320 recent damage on a knee:
  5 s low), `topple`. Elements: frost cools it (or shuts it down when venting), fire ×0.6, shock ×1.6, wind ×0.3. A
  ThreatActor (2600 hp; zones cockpit 0.55 (weak ×2, always), vents 0.3 (weak while open), knees 0.5, hull 0.85, arms
  0.75, legs 0.8, pods 0.6). Ends walking back out at 25 % hp (70 karma + 6 rep), after `visitMax` 720 s, or destroyed
  (sparks, topples forward, the wreck in `mechRemains` for `wreckHours` 8, smoking; 140 karma + 12 rep). An ArmyFoe on
  its route. Not saved. Omens (`ThreatDirector.mechOmen`): `bulletin` — a news toast about a lost prototype, a klaxon
  far off; `stomps` — four heavy footfalls 600 m away, a `tremor`. Sounds (`tools/synthMech.mjs`): `mech_step`,
  `mech_launch`, `mech_cannon`, `mech_vent`, `mech_alarm`. Dev: `dev.threat.spawn('mech', { near })`,
  `dev.threat.mech.status() / .near() / .downtown() / .salvo() / .cannon() / .smash() / .vent() / .freeze() / .kneel() /
  .damage(zone, n) / .die() / .leave() / .omen(kind)`; admin console "Giant mech".
* **City response** (`ResponseDirector`, levels 0–2 of the ladder, per incident): 0 — three patrol cars with sirens
  (`Police.respond(IncidentJob)`: the job says where, how many get out, what they do there, when to go), a police
  drone; officers hold a line facing it and wave people back. 1 (after 30 s with > 45 % of it still in action, or 8
  people hurt) — police cars swing across the streets where they cross a 115 m cordon (`Traffic.blocks`), a civil-defence
  siren loops over the district and every 2 s a `siren` stimulus with `evac` (210 m) sends people to the nearest metro
  entrance not in the thick of it (`Reactions.onEvacuate` → a sidewalk route, `PedAgent.evac` = 2.3 × pace, vanishing
  down the stairs; budget 0.45 ms/frame of routing), cars inside the cordon turn round or are left, screens within
  330 m show a flashing red warning pictogram (`Signs.alert`). 2 (40 s later with > 25 % still in action) — a SWAT van
  (vehicle kind `swat`: the delivery van with a light bar, push bumper, running boards) with four officers and two more
  patrol cars; officers go in on foot and strike the machines (baton 430 / stun baton 720 N·s, credited to the police;
  never guns, never at people), SWAT bring drones down with a hand-held jammer. Units stuck in a jam within 90 m get
  out and walk. When it is over: down a level after 8 s and 16 s, everyone packs up at 30 s.
* **Cause-aware ledger**: `Consequences.record(…, cause)` (player / threat / police / military) with totals per cause; Justice only
  books the player's own entries and never a rogue machine (fair game); `Reactions.knockDown` causes `threat` and
  `police`; people knocked down by a threat are helped up for karma like accident victims; a robot knocking the player
  out costs nothing. `Stimuli` carry `seq` (Reactions takes everything emitted since it last ran, also what was
  emitted later in the frame), `cause` and `evac`.
* **Threat actors** (`ThreatActor` in `ThreatEvent.ts`): a big threat's body — hit points, zones (`ThreatZone`: armour,
  weak spot, exposed, where it is now), `ray` / `zoneAt` against its body capsules, `damage(zone, amount, source)` (points
  before armour: × (1 − armour), × 4 on an exposed weak spot; booked to the aggro table by `source.key`), `blow(point, r,
  impulse)` (impulse × `DAMAGE_PER_IMPULSE`), `conStrength()`. The director lists the targetable ones (`actors()`), routes
  blows (`blow`: Game.strike — punches —, a giant player's own stomps), lets their bodies be obstacles for the player
  (Collision provider: leg and torso cylinders) and draws every creature in one batch.
* **Creature rig** (`rig/chain.ts` pure math, tested in `selftest.ts`; `rig/CreatureRig.ts`; `rig/skin.ts`; `rig/CreatureMesh.ts`): a
  `RigDef` in metres (spine from neck base to pelvis with joint heights, neck, head, jaw, tail, legs with hip offsets,
  bone lengths, gait phase, knee / elbow direction and sprawl, dorsal plates), scalable. The spine follows its leader
  along the path walked (follow-the-leader), feet stay planted on the terrain / street (`ground`) and are stepped by a
  gait phase driven by the distance walked (a lateral-sequence walk, a settle step when standing; `onStep` at every
  touch-down), two-bone IK with a pole for the knees, FABRIK aims the neck at `look`, the tail is drawn towards a bent
  curve (sweep angle, idle sway, droop) and kept above the ground. Pose controls: lift (sunk / risen), rear, slump
  (dying), jaw, sweep, glows (ridge with a wave from the tail to the head, throat, eyes), pinned feet (a forefoot on a
  facade), wet (glossy after wading). **Skin** (`skin.ts`, pure, tested in `selftest.ts`): one continuous body per
  creature kind, built once around the rig's bind pose (the rig standing `still` on flat ground) and skinned to its bones
  (bone layout: 0 = per-creature parameters, spine, neck and tail segments, head, jaw, upper / lower leg and foot per
  leg; linear blend, ≤ 4 influences): the body is ONE tube lofted (Catmull-Rom through the joints) from the snout over
  the skull, neck and trunk to the tail tip — cross-sections change along it (skull with brow ridges, cheeks and a flat
  palate, neck, deep belly, shoulder and hip bulges, a crest), weights blended half-and-half across every joint; the
  lower jaw hinges under the skull (its back tucked into the throat), teeth on both; legs are lofted from inside the
  trunk through knee to ankle onto columnar feet with four toes and curved claws; eyes under the brow, swept horns;
  jagged dorsal plates (thick in the middle, thin at the edge) in a staggered double row on trunk and tail. Every part
  is a closed, consistently wound, outward-facing surface and parts overlap where they meet, so no pose opens a gap
  or a see-through spot (selftest: watertight per part, positive volume, the bind pose reproduces the mesh, poses
  walking / rearing with the jaw open / tail swept both ways looking up / collapsed keep every part closed, out-facing
  and its volume; weights sum to 1). Vertex attributes: colour (dark hide, paler banded belly, dark red mouth, teeth,
  claws, bone-coloured plates), `glow` (plate mask, plate order tail → head, throat / mouth mask, eye mask), uv (square
  scales: a fixed number of tiles round a tube, along it by girth). The Strider: ~14 k vertices, ~26 k triangles, 105
  closed parts, 30 bones, built in ~40 ms at start. `CreatureRig.boneFrames` writes every bone's frame each frame
  (segments: Y along, Z up the back — necks up-and-back so a raised neck keeps its twist; head; the jaw opened about
  its hinge, `JAW_OPEN` 0.62 rad, a breath of movement at rest; legs; feet flat on the ground, rolling heel-up / toes-
  down while they swing; the chest swells with the breath). `CreatureMesh` (the director's `mesh`): per kind a pool
  of `THREE.SkinnedMesh`es sharing the geometry and ONE material (`creature-skin-v1`: MeshStandardMaterial, vertex
  colours, a generated 256² tileable scale texture as normal map and as roughness / crevice-occlusion map; emissive
  only from the glow mask: plates blue-white in a wave from the tail before the breath, throat and mouth blue-white
  while charging, eyes amber); bone matrices are written straight into the skeleton's bone texture (cur × bind⁻¹),
  the glow levels and wetness ride in bone 0, so creatures share the material and program; culled against a sphere
  round the rig's capsules, never ray-cast. One draw call (+ its shadow) per creature; the pool holds two Striders
  (a live one and a body in the city). A speck of a body is drawn during the start-up warm-up, so the skinned
  program and its skinned shadow-depth variant compile behind the loading screen.
* **The Strider** (`Strider.ts`, archetype `strider`, major, T3 40 m): rises from the river where `StriderRoute` says
  (pure, tested for 20 seeds: the city river about 750 m from the main centre, near a bridge or quay, off the bridge
  towards downtown; a landing up the bank that leaves the water once, then the cheapest way over the arterial graph —
  boulevards preferred, bridges never — to the node nearest the main centre). Emerging (10 s): sunk under the bed it
  comes up with water cascading off its back and plates and foam boiling round it, then roars. It walks its route at
  a 40 m body's Froude pace (≈ 5 m/s, slower when hurt), turning towards the route ahead; in downtown it goes for
  towers one by one (rampage, ~4 min) and then back to the river. Behaviours (cooldowns, one at a time): **roar**
  (two-tone, a `roar` stimulus 700 m: people run, drivers abandon their cars, birds lift; half the time it rears up,
  the belly exposed, and its forefeet slam down as a landing), **breath** (the ridge lights up plate by plate and the
  throat glows for 2 s — the throat is an exposed weak spot — then a blue-white beam sweeps a facade for 3.4 s: heat
  impacts, windows burst, `FacadeFires`, people and cars there burn and are thrown; at whoever hurt it most when in
  reach, else at the tallest building ahead), **tail swipe** (the tail's capsules sweep a side: facades, cars flung as
  wrecks, people knocked flying, props, the player), **lean** (a forefoot pinned on a facade, pushes; low buildings
  come down), **swat** (drones near its head; the army's helicopters through `airTargets`). Its feet come down through
  `GiantSteps` (cause `threat`, size 40, stomp stimulus capped at 420 m, a `tremor` every second step to 1.1 km); its
  torso and knees shoulder into facades. All its destruction impacts draw on a budget (3 tokens/s, a burst of 6;
  softened after many panels broke lately). Hurt: a hard hit staggers it, a heavy hit on the glowing throat chokes the
  breath off, a battered leg (frost) buckles; at 30 % it turns back and sinks into the river (`retreated`); at 0 it
  collapses — legs fold and splay, the body comes down and rolls, crushing what is under it — no gore; the event ends
  `defeated`, `onDefeated` fires, and after the incident winds down the body moves to `ThreatDirector.remains` (drawn,
  an obstacle, a grey map dot) until stage 3's aftermath removes it (`removeRemains`). Rewards: hits on an exposed
  weak spot 2 karma, driving it off 60 karma +6 rep, bringing it down 120 karma +12 rep and cheers. Omens: `tremor`
  (a shudder and rumble where the player is, birds lift, people look round, car alarms) and `wake` (foam drifting on
  the river where it will rise). It pins news drones, a `threat` stimulus (160 m) and drivers' fear round it.
* **Facade fires** (`FacadeFires`, `threats.fires`): ≤ 32 fires on walls (flames and smoke in the powers' particle pool,
  no lights; now and then the heat bursts a window), 90–150 s; `douse` (hydrokinesis now, fire trucks later).
* **Map / compass**: layer `threat` — the incident as a red alert marker with `always` (compass at any distance), its
  machines within 250 m as red dots, a fallen creature as a grey dot; police units as blue dots (crime layer); the
  army's squads as green-grey dots (layer `army`, the tooltip says what it is and whether it holds, moves up or is
  breaking).
* **Targeting**: big threats are a target kind `threat` (Tab first, three times the range); the frame shows the con
  ('deadly' unless the hero is a giant too), its health and its weak spots (rings on the body, pulsing while exposed;
  the soft lock aims at an exposed weak spot). Every power lands on it as damage in the zone it hits (`Elements.hurtThreat`:
  laser dose, fire heat, bolts, shoves; frost bites a leg), never as collateral.
* **Response to a major threat**: up the ladder sooner (level 1 after 10 s, 2 after 25 s more), wider (cordon 260 m,
  evacuation siren 520 m, alert screens 800 m), units stop well beyond its reach and never go in on foot
  (`engageOnFoot: false`). Under an alert people shelter in place (`Pedestrians.shelter`: no trip starts or ends
  within the siren's reach). Levels above 2 plug in with `registerLevel(n, { when, up, step, down })` (3 and 4: the
  army, below; 5, the last resort, is stage 3). `setLevel` (dev, saves) climbs one level at a time.
* **The army** (`response/forces`, `game.forces`, prof `army`; Phase B stage 2) — levels 3 and 4 for a major threat
  with a body (the Strider). **3 National Guard** (`ARMY.up3`: 30 s at level 2 with it above half strength, or 25 people
  hurt): four infantry squads riding in army trucks and two APCs, from ~720 m beyond the monster (ahead of it, towards
  downtown) along the streets. **4 Army & air** (`ARMY.up4`: 55 s at level 3, or the guard's lines breaking with it above
  40 %): three tank platoons (2 each), three attack helicopters, two strike jets, an artillery battery 3.2 km beyond the
  route's end (beyond the city edge). Stand down with the incident (level 4 then 3 go 4 s after it is over: units drive /
  walk / fly off, then go).
  * **Battle model** (`BattleModel.ts`, pure, shared with the headless battle): `ForceUnit {kind, squad, pos, hp, morale
    (per squad), ammo, task}`, squads as the monster's aggro keys. `stepForces`: units hold **slots** ahead of the
    monster's projected position along its route (`slotFor`: tanks ~360 m on the avenue itself, APCs ~280, rifle squads
    ~230 on its flanks, as far as the route runs straight — a line of sight down the avenue; a ring round the route's end
    in downtown), a rifle squad rides in its truck, gets out at its slot and digs in, falls back on foot away from the
    monster when it comes within `danger`, and once it has gone by its truck takes it to the next line; vehicles fall back
    to the next slot. **Fire**: a volley = rounds × hit chance (falling off with range, lower when shaken) × damage before
    armour on a body zone picked by exposed surface; an exposed weak spot (the throat while charging / breathing, the
    belly while rearing) only when the volley is aimed at it **and** has line of sight — army fire mostly chips armour
    and staggers; `ARMY.firepower` (0.16) is the balance knob. **Morale**: −0.17 per soldier / vehicle lost, breath close
    by, roars within 300 m; recovers after 20 s quiet; below 0.38 the squad falls back ("the line is breaking"), below
    0.1 it routs. Helicopters circle at 230 m and make rocket runs that pass 40–115 m from its head (inside 54 m it can swat
    them); jets and the artillery strike on timers (50 s, 30 s).
  * **The monster answers** through the Strider's hooks: `unitAt(key)` (its breath goes for the squad that hurt it most
    within reach — `angriestInReach`, the player included), `onBlow(kind, x, y, z, r)` (breath ticks, tail sweeps,
    footfalls, slams, its fall hurt the units there: `hurtUnit`; vehicles are wrecked / crushed, soldiers knocked flat;
    a roar shakes morale), `airTargets` (helicopters near its head, reach × 1.7). Its own swipes, breath and feet wreck
    and crush materialised vehicles in traffic too.
  * **Tiered simulation**: units within 600 m of the player (`ARMY.matR`, out at 700) are **materialised** — vehicles
    as traffic vehicles (kinds `army_truck`, `apc`, `tank` with a turret: `Vehicle.gun` yaw / pitch / recoil, drawn by
    VehicleRenderer as two more instanced meshes; tasks, `sendTo`, stuck → hold), soldiers as crowd actors (role
    `soldier`: olive uniform, helmet, rifle, `aim_rifle` pose, crouched behind sandbag walls between bursts; their own
    budget, not the crime layer's; knocked down = out of the fight, they get up and walk off — stage 3: medics) — and
    fire with rays: one world probe per volley (≤ 2 Hz a squad; blocked → the high back over the roofs; three blocked
    volleys → a new spot), tracers, flashes, the tank turning its turret and recoiling, shells / rockets / bombs
    resolved where they land (a hit on the body, else a facade or the street: explosion, scorch, a destruction impact).
    Farther units are **abstract** (straight-line moves, chance-based volleys on the real Strider) and only map pings;
    helicopters and jets are always drawn (instanced flyers). Helicopters fly after their unit drone-style (arrival
    steering, tilt into the acceleration, yaw into the flight / at the monster); swatted they become a Rapier body that
    spins down, crashes (explosion, a destruction impact, a 'collapse' stimulus) and burns. Jets fly straight dive-and-climb
    runs, bombs released ahead of the target, a flyby roar with a crack. The artillery: a flash on the horizon (drawn
    1.3 km out in its direction), the boom later (343 m/s, ≤ 12 s), a whistle, three shells.
  * **Look and sound, cheaply** (`ArmyFx`): tracers are the powers' beam ribbons (≤ 256), flashes / smoke / fire their
    particles, debris chips and dust the existing pools; destruction impacts from army fire draw on a token bucket
    (≤ 6 / s); searchlights at night are emissive beam ribbons from trucks / APCs sweeping over the monster (≤ 4, faded
    near the camera; no real lights); sandbag walls are one instanced mesh. Every new model (`props/military.ts`: truck,
    APC, tank + turret + gun, helicopter body / rotor / tail rotor, jet, sandbags) uses the shared vehicle material (new
    parts `VPart.Matte` / `Canvas`), so nothing compiles a new program; the models are built at start. `gunfire`
    stimulus (people near it run, farther ones start and look), barks ("Open fire!", "Fall back!"). Stray splash can hurt
    the player a little (`HurtKind` 'military', no karma cost when it knocks them out); soldiers never aim at people.
    Collateral is booked with cause `military` (never the player's karma).
  * **Budgets** (THREATS_PLAN §4): ≤ 24 materialised military vehicles, ≤ 48 soldiers (24 sent), ≤ 4 helicopters (3
    sent), ≤ 2 jets, ≤ 256 tracers, ≤ 6 impacts / s; checked by the headless battle (peaks per run) and `levelSquads`.
    Measured (seed 42, size 0.6, Strider at level 4 vs. the same with the army off, fixed camera, fair weather, 120 s):
    the `army` section ~0.09 ms; whole-frame CPU about +1.2 ms (sum of `window.prof`, noisy ±0.8 ms).
  * **Headless "no player" battle** (`simulateBattle`, `SimMonster`: the Strider's rules along its route — emerge, pace,
    slower when hurt, roar / rear, breath at the angriest in reach, swipes, steps, swats, stagger, back to the river at
    30 %, a 260 s rampage downtown): deterministic per seed; `selftest.ts` runs this city's route for 50 seeds — the army
    drives it off / brings it down in 25–55 % (now ~46 %), units within the budgets.
  * **Saves**: the army is not kept; a resumed Strider brings the response back to its saved level (`SaveStrider.level`)
    and the units come in anew.
  * Hooks: `Forces.onOutcome` (the battle's end: outcome, whether the army did it, losses), `withdraw()` (level 5: every unit
    pulls out — convoys leaving, no more fire), `rally(x, z, r)` and `airstrike(x, z)` (wired to the player: the aftermath's
    `Command`, below; a player's airstrike is its own squad `air-strike`, one run per call, attached to a monster the army
    has not engaged yet), `struck` (a punch of the player's knocks a helicopter in reach out of the sky while the army is
    after them). The army fights an `ArmyFoe`: the Strider, or a rampaging giant player (below).
* **The army against the player** (`threats/PlayerRampage.ts`, `game.hostile`, rules in `threats/rampageRules.ts`, pure,
  tested; PLAYGROUND_PLAN §0 decision 19: no cap, after a clear warning sequence). `HostilePlayer` reads the player's own
  entries in the collateral ledger as a decaying **fury** (a building brought down 3 + 0.35 per storey, a facade 0.25 at
  most every 1.5 s, a bystander 0.6, an officer or soldier 1.2, a car wrecked 0.4; criminals nothing; halves every 75 s).
  The **watch** (`RampageWatch`): a player of any size with a feared reputation (≤ −40) whose fury reaches 6 (× `furyScale`:
  1 at −40 down to 0.4 at −100 — the lower the reputation, the less it takes) is warned (a toast,
  a siren whoop, the nearest officer shouts, a police drone comes over, the screens round about show the red alert);
  20 s later, still at it, the final warning; 20 s after that, fury ≥ 9: **hostile** — a `PlayerRampage` event (archetype
  `rampage`, major, never on foot) that the response escalates against like a monster's: patrol cars and a cordon,
  evacuation sirens, SWAT and patrol officers firing from a distance (GIANT), the National Guard and the army and air
  (levels 3 and 4), and, rarely, level 5 — for a giant; a human-sized player's incident has `ceiling` 3
  (`ladderTop`: police, SWAT and the National Guard; ResponseDirector never escalates an incident past its event's
  `ceiling`, and steps one down that is above it, a giant who shrank). Below fury 3 while warned (or a giant no longer one), the warnings lapse. Standing down — no destruction
  for 45 s, or (a rampage begun as a giant) human-sized for 20 s, but never within 240 s of the army being called (once mobilised the Guard and
  the tanks get there) — ends it (`abandoned`; the fury is spent); a relapse within 5 min brings the army
  back without new warnings. Brought down (knocked out by the response): `stopped`, taken into custody (Justice.arrested) — a clean slate (`served`): the next rampage is warned first.
  * **The player's body** (`PlayerBody`, a ThreatActor with `self`: the police's and the army's target, never in
    `ThreatDirector.actors()`, so never the player's own Tab target or blow): zones head / torso / legs round the player
    (armour 0.2–0.35, no weak spots); army damage points after armour become health — 500 points a full bar (small hits
    add up), past the health's size scaling; `HurtKind` 'military' (no karma for the knock-out itself).
  * **As the army's foe**: its route runs from the city centre's side (≥ 1 km) to where the player stands, rewritten as
    they move, mode `rampage` — the battle model rings them (rifles ~230 m, APCs ~270, tanks ~330); units come in 420 m
    from the player on the city's side (`spawnPoint`), the artillery beyond them (`batteryAt`); a unit's slot is a street point with a line of sight to the player's body or head (tried round its side of
    the ring and nearer in, `sightSlot`: at street level the ring is mostly behind buildings); units holding beyond
    their reach of a player who has moved on (`RAMPAGE.reach`: rifles 230 m, APCs 340, tanks 480 — in a city a gun
    outranges its line of sight), or still on the way to a slot the player has long left, go again after 5 s (`regroup`:
    a rifle squad waits for its truck); a unit blocked three volleys running re-slots away from where it stood and from
    other units' spots (no convoy nose to tail down one street), and fires at whichever zone it sees (each zone's middle, sides and top tried, `SEE`), keeping the last; a tank with
    a building in the way shoots into the facade (`breachShot`: the hole may give it its line next time)); rifles and APCs without a line fire over the roofs at the head
    (`volley` with no line of sight, at 60 %: the battle model's rule for unseen units); a rifle squad waits 30 s for its
    truck, then walks. A giant player (over 6 m) never becomes a ragdoll (RagdollSystem: one many times life size
    tunnelled through the ground and broke the physics).
    While hostile the player's health regenerates at 20 % (`PlayerHealth.regenK`).
    The player's blows on the units are their own: vehicles crushed or wrecked, soldiers knocked down (the usual losses
    and morale), helicopters punched out of the sky (`Forces.struck`). Headless check (`simulatePlayerBattle`,
    selftest): a 20 m giant standing still goes down ~40 s after level 4 arrives, the ground forces doing about half (level 3 alone takes far longer); one walking
    off is followed.
  * **The last resort against the player**: the same rule (level 4 a while, the army failing, the seeded roll), the player
    counting as "deep in the city"; the strike zone follows the player through the countdown; standing down or being
    brought down calls it off; at zero the blast knocks the player out (not underground) and ends the rampage
    (`destroyed`). The news feed films the rampaging giant; medics keep clear of them. Not kept in saves.
* **Consequences and the last resort** (`src/game/aftermath`, `game.aftermath`, prof `aftermath`; Phase B stage 3, THREATS_PLAN
  §2 "Casualties without gore", "Show, don't tell", "How the player helps", level 5; §3 aftermath). Built after the army.
  * **Casualty ledger** (`Casualties.ts`, pure, tested): evacuated (the response's count) / injured / trapped / rescued (and
    how many by the player) — never dead: `injure`, `trap`, `dig`, `treat`, `settle` (the crews look after everyone still
    waiting); counts never go negative, the waiting only fall by a rescue. A small chip under the compass shows the four as
    pictograms with numbers (hover: what they are) while a major incident and its aftermath last.
  * **Rules** (`rules.ts`, pure, tested): `lastResortDue` (below), `ShockWave` (the strike's buildings by distance, ≤ 6 a
    frame, never before the front), the carcass schedule (`carcassStage`, `removalOrder`, `boneScales`), how long smoke,
    cordons, the memorial, the news and the EMS stay (`AFTERMATH`, in game hours).
  * **Level 5 — the last resort** (`LastResort.ts`, `registerLevel(5)`): only for a major threat with the army failing deep
    in the city — level 4 for ≥ 45 s, the monster at ≥ 45 % in downtown (its rampage) or ≥ 85 % along its route, the army's
    lines broken (≥ 2 squads) or ≥ 6 units lost or level 4 for 150 s without a result — and a seeded roll per incident
    (`lastResortRoll`: 45 % × the City events setting; off: never); `LAST_RESORT` holds every number. Countdown (180 s):
    the district's evacuation siren falls silent and the attack warning (`nuke_siren`) wails over ground zero, the
    evacuation widens to 1.6 × the strike radius (`Incident.tone`, `evacR`), cars in the zone are sent out of it (a few a
    second), the army pulls out (`Forces.withdraw`), the monster stays in downtown (`Strider.stay`), every screen in the
    city shows a hazard symbol and MM:SS (`Signs.countdown`), the map and minimap draw the strike zone's ring and the
    compass points at its nearest edge with the distance (marker kind `zone`). Driven off or brought down in time: called
    off — the attack siren winds down, an all-clear pictogram on the billboards, 150 karma and 15 reputation when the
    player did most of it. At zero: a white flash (an overlay; `Weather.glare` on the sky and the light), the boom after
    distance / 343 m/s (`blast_rumble`), a fireball (glow particles), a mushroom cloud (the smoke columns' mushroom mode,
    growing over ~25 s), the monster gone (`Strider.obliterate`, outcome `destroyed`; a carcass in the zone goes too), the
    shock wave levelling every building within 380 m by its distance (`Aftermath.level`: all its elements dead, the
    building gone, a rubble mound for the bigger ones, street furniture flattened without falling bodies — ≤ 0.9 ms in any
    frame), cars crushed as it passes, dust rolling out, a `tremor` stimulus far off. People still in the district are
    counted trapped (40 %) or injured — never dead (`strikeCasualties`, plus a few per hectare who sheltered indoors); the
    player inside 1.1 × the radius (not underground) is thrown down (a ragdoll), the view fades and they come round at the
    ring's edge with a third of their health, at no karma cost. The city lost: −40 karma, −20 reputation, the news
    pictogram for hours. The district stays levelled: `Aftermath.zones` (in saves), levelled again without effects as its
    cells stream in (`streamer.onCellReady`), hidden in the far skyline (`Skyline.ruins`, a uniform), and the city damage
    keeps its buildings and mounds. A running countdown is not kept in saves (the resumed monster brings the response back
    to level 4 at most; level 5 comes again if due).
  * **Rescues and triage** (`Rescues.ts`): new rubble mounds in a rescue area (a major incident's 650 m, a recent scene, a
    struck district — whose trapped are planned by the strike instead) may hold one or two people (65 %): drawn within
    220 m of the player (≤ 10; dust-covered, crouched at the foot of the mound with slabs over their legs, waving, a
    a call for help every few seconds as a bubble, `voice('trapped')`: out of sight low on the screen with its direction), abstract farther off. Hold E beside them
    (3.5 s, faster with super strength): the dig action, dust, stones, `dig_rubble` — out they climb, thank the player and
    walk off (12 karma, 1.5 reputation). Crews reach the rest 0.3–1.5 game hours after it is over. People the monster or a
    collapse knocks down in a rescue area are injured: once they lie still they stay down (`RagdollSystem.keepDown`, an
    actor that does not get up); E carries one across the shoulders (as the cat in SmallDeeds), E (or just arriving) at
    the triage tent lays them on a cot (10 karma, 1 reputation), E elsewhere puts them down. The **triage tent** goes up at
    level 2 of a major incident (and after a strike) in an open spot outside the cordon (no building within 7 m, dry,
    flat, near a street, parks preferred): a white tent with the first-aid sign (a white cross on green), eight cots, two
    ambulances with sirens (`ambulance_siren`) that park at the kerb with their light bars going, three paramedics in
    high-vis who kneel by the cots and, one at a time, fetch someone lying out there (never near the monster or in a strike
    zone counting down): they kneel beside them for 7 s, then walk them to a cot. The treated get a triage tag (their
    clothes' trim red / yellow / green) and walk off after 40–90 s; the tent packs up 1.2 game hours after it is over.
    Markers (layer `rescue`): the nearest six trapped (amber "!"), the injured (orange dots), the tent (a green diamond, on
    the compass at any distance while carrying someone), tooltips saying what to do. ≤ 14 injured looked after near the
    player (the rest are counted and cared for out of sight). Actors of the aftermath (owner `AFTERMATH_OWNER`, roles
    `medic`, `worker`) have their own budget (not the crime layer's).
  * **Fire engines** (`FireCrew.ts`): a facade burning within 420 m of the player and not by the monster: an engine comes
    with its siren, parks in the street, two firefighters get out and hose it down (a water jet, `FacadeFires.douse`); with
    nothing left burning they stand by 90 s and leave. ≤ 2.
  * **Show, don't tell**: long-range **smoke columns** (`SmokeColumns.ts`): every collapse smokes for 3–8 game hours
    (merged within 35 m), every burning facade sends up a dark column lit from below, a struck district smokes for a day;
    ONE instanced billboard mesh (≤ 24 columns × 14 puffs + a 72-puff mushroom cloud), its own small shader (rise, drift
    with the wind, growth and fade in the vertex shader; fog; puffs at the camera fade out), compiled in the warm-up — the
    CPU only rewrites instances when a column changes. The **live news feed** (`NewsFeed.ts`, the Cloverfield trick): one
    256 × 144 render target in the scene pass's HDR format (no new programs), ≤ 5 Hz, only while there is something to
    film and a billboard within 420 m of the player: a news drone circling the monster above the roofs (after the strike
    the cloud from 2.6 km; a carcass for its first hour); the picture leaves out people, cars, street furniture, signs,
    birds, interiors, the underground and cells far from its subject, draws facades at the simple LOD, brings new cells
    and terrain tiles in a few a picture, reuses the frame's shadow map and does not recompute matrices (~1.2 ms a
    render). The billboards (slide-show screens) show it with scan lines, a blinking red dot and viewfinder corners;
    afterwards most of them show the **news** as a pictogram — a mushroom cloud over a broken skyline (the city lost), a
    check over the skyline (all clear), the monster lying before the skyline (brought down). During an incident people
    near the player stop to point and film it (a few a second); at night their phones glow (a tiny glow at the hand).
  * **The aftermath** (`Aftermath.ts`): per major incident a scene (where it raged, its worst damage = clusters of
    collapses). When it is over: cordon tape on posts round the two worst clusters (barriers with blinking lamps where
    streets cross the ring; a struck district: barriers on its streets only) for 10 game hours, a memorial on the
    pavement nearby (at a struck district's edge) — flowers, candles lit at night, a few mourners now and then who pray or
    bow — for two game days; the EMS packs up after 1.2 game hours, smoke lingers, the news shows for 8 game hours, people
    come back (the alert lifts). Then reconstruction (below).
  * **Reconstruction** (`Reconstruction.ts`, `game.aftermath.rebuild`; THREATS_PLAN Phase E): every building that loses
    panels, slab tiles or upper floors is logged (Destruction `onDamage` / `onCollapse`: where, footprint, height as built
    from `streamer.buildingInfo`). Once nothing round it has been hit for `REBUILD.quietH` game hours and no major incident
    runs within 700 m, the crews move in: damaged buildings within 70 m make one site — scaffold bays with netting along
    every footprint edge (to the old height; round a collapsed one they climb as the work goes on), site fences round
    collapsed plots, a site board, a tower crane (mast sections + a top whose jib slowly slews, `drawCranes`) beside the
    worst-hit building. Under `smallElems` broken panels it is mended quietly, no props. A site's hours grow with its
    buildings (`siteH`, at most 60). A levelled district becomes one big site once its cordon lifts (fence ring at its
    streets, cranes), rebuilt after 72 game hours (`Aftermath.removeZone`: ruins and skyline back). When a site is due
    each building is made whole (`Destruction.repairBuilding`: elements, slabs, height, `CityDamage.forget`, its rubble
    mounds) only out of sight — beyond 450 m, or off screen beyond 60 m; a district with the camera 200 m outside it.
    Buildings in unloaded cells are rebuilt as their cells stream in (`cellReady`, after CityDamage re-applies damage),
    before they are drawn. The props are instanced statics of the aftermath (`props/construction.ts`, shared vehicle
    material: no new programs), drawn for sites within 700 m, nearest first. Saved (`SaveAftermath.rebuild`: log, sites,
    what is due on load). Console: `dev.aftermath.rebuild()` (status), `rebuildHalfway()`, `rebuildNow()`.
  * **The carcass** (`Cleanup.ts`; THREATS_PLAN §5.4): a monster brought down lies where it fell (`ThreatDirector.remains`,
    `Strider.downAt`) — a landmark for 5 game hours: barriers round it (42 m), people at the tape staring and filming, on
    the news feed for its first hour. Then the city removes it over 6 game hours: a mobile crane (vehicle kind `crane`: its
    cab and boom turn and lift as the model's turret and gun) parks in a street beside it clear of the body, a crew of
    three in orange high-vis and white helmets cuts it up (saw / hammer actions) tail tip first, then the head and jaw, the
    neck, the legs foot first, the trunk last (`removalOrder`); the piece being worked on shrinks out of the skin round its
    joint (`CreatureRig.cut`, a per-bone scale applied in `CreatureMesh`), the crane lifts a chunk on its hook and swings it
    over a flatbed (kind `flatbed`), which drives off with it while the next one arrives; parts cut away are no longer
    obstacles. Gone: `ThreatDirector.removeRemains`. Far from the player only the schedule runs; the share carted away is
    saved (`SaveBody.cleared`).
  * **The player leading the army** (`Command.ts`): **G** with reputation ≥ 40 — the squads within 350 m gather on the
    player and follow for 60 s (`Forces.rally` every 4 s; a soldier calls "On you!"); **T** with reputation ≥ 70 and a
    giant creature as the Tab target — two jets roar in and bomb it (`Forces.airstrike`; held up to 20 s while the army's
    jets are on a run), 150 s between calls. A refusal says why in one short line; the P screen and the help list the keys.
  * Service vehicles: kinds `ambulance` (the delivery van with light bars and a livery band), `firetruck` (the truck's cab
    with an equipment body, lockers, a roof ladder and light bars), `crane`, `flatbed` (props/vehicles.ts; light bars flash
    on the scene); the aftermath's props (`props/aftermath.ts`: tent, sign, cot, barrier, tape and posts, bouquet, candle,
    carcass chunk, hook and cable) are instanced in the shared vehicle material (`Props.ts`): no new programs, warmed at
    start. Service vehicles park close to their spot when the street network does not run right past it (`park.ts`).
  * Costs (desktop, seed 42, size 0.6; sum of `window.prof`, noisy ±1 ms): the aftermath section ~0.04 ms idle, ~0.15 ms
    with the triage scene and the feed running (a feed render ~1.2 ms at 5 Hz), ~0.07 ms with a carcass being cut up
    (crane, flatbeds, crew, 9 smoke columns, cordon, memorial); the triage scene ran at ~15.5 ms CPU / 59.5 fps, the
    cleanup scene at ~15 ms / 59 fps; the 10 s after a strike averaged 16.8 ms a frame (p95 21 ms) against 60 fps before,
    levelling ≤ 0.9 ms in any frame. Known: the feed's first picture of a place the main camera has not drawn yet costs one
    frame of 50–90 ms (its meshes are uploaded in one go), once per incident.
* Dev console: `dev.threat.spawn('robots', { dist, at, robots, bots, drones, duration })`, `dev.threat.spawn('strider',
  { from: 'river' })`, `dev.threat.strider.status() | roar(rear) | breathe() | swipe(side) | damage(zone, amount) |
  expose(zone) | die() | retreat() | skip(m) | route() | player(dist)`, `dev.threat.clock(seconds | { setting, played,
  pressure })`, `dev.threat.omen(kind)`, `dev.threat.events()`, `dev.threat.stop()`, `dev.response.level(n)`,
  `dev.response.status()`, `dev.army.status() | spawn('tank' | 'heli' | 'rifles' | 'apc' | 'truck', dist) | airstrike(x, z) |
  sim(seed) | enabled(on) | level(n) | log()` (admin console: "Army" — battle status, spawn tank / helicopter / squad /
  APC, airstrike, the no-player battle). Sounds: `tools/synthThreats.mjs` (civil siren, glitch, hostile),
  `tools/synthStrider.mjs` (footsteps, two-tone roar, breath charge, breath, tremor rumble, car alarm),
  `tools/synthArmy.mjs` (rifle bursts, autocannon, tank gun, rotor loop, jet flyby, rockets, explosions, bomb, a hit on
  the hide, distant artillery, incoming whistle), `tools/synthAftermath.mjs` (the attack warning siren, a distant blast,
  a trapped person's muffled call, digging, the ambulance's two-tone, a crane at work). The aftermath:
  `dev.aftermath.status() | rescues() | fire() | trap() | injure(n) | triage() | smoke(strength, hours) | zone(r, x, z) |
  carcass(hours) | cleanup() | news(kind) | settle() | log()`, `dev.lastResort.status() | force() | left(s) | enabled(on)`
  (`dev.response.level(5)` climbs to the countdown too).

### Cafés, restaurants and terraces (`src/plan/eatery.ts`, `src/plan/terrace.ts`, `src/sim/Terraces.ts`)
Part of the cell plan (pure, in the workers, checked in `selftest.ts`), lived in near the player.
* **Eateries** (`eatery.ts`): a share of the shop fronts (old town 36 %, commercial 30 %, residential 24 %,
  downtown 22 %; +32 % where the shop faces a plaza or park) are cafés, restaurants, bistros, bakery-cafés,
  pizzerias, gelaterias or wine bars (`BuildingDesc.eatery`, kind weights per district), named in the city's
  style ("Café Linden", "Trattoria Mercer", "Gelato Bramble"). Opening hours (later in nightlife districts)
  and busy hours per kind (`eateryDemand`: coffee in the morning, lunch and dinner peaks, bars at night) drive
  `tableVisit(seed, table, kind, district, hours)`: a deterministic timeline of visits per table (who sits
  there when, group size 1–4).
* **Terraces** (`terrace.ts`, `placeEateries` after the street furniture): a sidewalk row of small tables
  against the facade where the sidewalk is wide; a parklet (timber deck modules, planter ends, a rail on
  the traffic side) in the parking strip of local streets where it is narrow (the parked cars there go);
  tables with parasols out on a plaza or park any facade of the building faces (old-town squares, the
  plaza round a downtown tower). Hard rules, shared with the self test (`clearOfWalk`, `frontDoor`,
  `junctionPoints`): nothing in the ±`WALK_CLEAR` (1 m) corridor round the sidewalk's walking line, on a
  carriageway (except the parklet strip) or a park path, within 1.2 m of any door, 12 m of a junction
  (crossings) or near a metro entrance or other furniture. Plus striped awnings over the windows (when no
  lamp, tree or signal is in the way) and an A-board / lit menu lectern by the door. Everything is a street
  prop (`PropType.CafeTable … Parklet`, variant = colour scheme × 2 + model; models in `props/furniture.ts`,
  instanced in the furniture material with the café's colours as `iColor`): light pieces topple at 150 N·s
  and are drawn within 156 m, the rail is a box obstacle, awnings and decks are walk-through. Cost: ≈ 2 ms
  per cell of planning; ~550 instances / 120k triangles in view on a busy old-town square.
* **Fronts** (`future/Signs.ts`, `future/eateryArt.ts`): the name board over the door (above the awnings)
  in the sign shader on a separate 1024² name atlas (same program): the 24 nearest eateries get their own
  names, the rest a generic board per kind; attached to the wall elements like every sign. The facade
  shader lights café shop windows warm while open (`FF.Eatery`, `G.uEatLit`) with a homely room behind the
  glass and no generic sign band. Interiors of eateries always get the café layout (tables, chairs, bar).
* **People** (`sim/Terraces.ts`, `game.terraces`): within 150 m the visits become people (synthetic
  citizens): a group walks in from a door 15–50 m away and sits down (`PState.Sit` on the street:
  `Pedestrians` leaves them be; `onArrive` hands over the end of the route), chats (`Sitting_Talking_Loop`
  via `CrowdRenderer.talking`), holds a cup at cafés (`CrowdRenderer.heldFor`), stays at least 25 s, then
  walks off to another door. A table that comes into range mid-visit is filled at once; after dark most
  sit inside (not at bars and restaurants). A waiter now and then walks between the door and the busy
  tables. Seated crowd instances use a baked sitting pose (`CrowdBaker` clip `sit`). Guests are ordinary
  pedestrians for `Reactions`: they run (knocking a chair over now and then), stand up to stare and sit
  down again, get knocked down; a scared table is taken by new guests once it is calm (20 s). Budget:
  ≤ 170 people, within the street population (`PEDS_ROOM`: a full street gives up its farthest walkers).
  Awnings fall when the wall behind them breaks. Ambience: one positional loop `terrace_clatter` (cups and
  cutlery, no voices) at the nearest busy terrace (`tools/synthTerrace.mjs`). ≈ 0.02 ms/frame.

### People inside the landmarks (`src/sim/LandmarkCrowds.ts`, `game.halls`)
The town hall and the cathedral (the landmarks one walks into) are lived in near the player (150 m in,
190 m out). Their plans (`plan/landmarkParts` `townhallInterior`/`grandWays`, `plan/cathedralParts`
`walkways`) lay down where people go as part of `LmInterior`: a nav graph (`nav` points x, y, z and
`links`), the way out (`exits`: the point inside the door, the step top, the foot of the steps) and
`spots` to sit or stand at (facing, who uses it: visitor, faithful, priest, server, clerk, client, mayor,
aide, councillor, registrar, couple, guest; a `via` path off the graph, e.g. along a pew row; a point
to look at: a window, the dome, a portrait). `tools/landmarkWays.ts` checks every leg against the solids
and the floor (self-test; `npx tsx tools/landmarkWays.ts <size> <seedA-seedB>` sweeps cities).
Who is there follows the hour (`HALL_HOURS`): the priest 7–20, services at 9 and 18 (pews 45 % full,
servers in the choir stalls, the priest behind the altar), visitors through the day; the town hall 8–18
with clerks, clients at the counter and on the benches, visitors, the mayor and an aide 9–17, council
sessions 10–12 and 14–16, weddings at 11, 13 and 15; a porter at the desk at night. People are synthetic
citizens (staff the same every day, by spot), `PedAgent.inside` + `hall`: the street layer leaves them be,
this layer walks them along the graph (straight legs, height from the landmark's floor), they arrive as
street walkers from a door 35–110 m away (`onArrive` at the foot of the steps) and leave the same way.
In range all at once on approach. Walking, they keep 0.65 m to the one in front going the same way
(a queue), let the lower id go first where ways cross or meet (no circles of waiting), step aside to
the right for someone coming the other way (`HallDeps.clear`, `roomFor`), and wait for the hero (4 s
for someone standing in the way, then they squeeze past); bodies closer than 0.34 m ease apart (`apart`). Nothing in hand inside (`heldFor`). A scare (fear > 0.5) sends them running out; knocked down they get
up after 9 s and run; a breakable landmark below 85 % standing is emptied. Unlike other indoor people the
hero bumps into them and can hit them (`Game.bodyContacts`, `Combat`, `Targeting` allow `hall`). Work
clothes by role through `CrowdRenderer.outfit` (the priest in black, suits, the bride in white).
`dev.halls.go('cathedral' | 'townhall')`, `dev.halls.list()`, `dev.halls.stats()`.

### Street characters (`src/game/street`)
Eccentric people who make the streets feel lived in, near the player only. Twelve kinds: a doomsayer in a
sandwich board ("THE END IS NIGH", finger to the sky, hints at the falling star, giants from the river and
things glowing under the drains), a busker (guitar slung across the chest, open guitar case collecting
coins, a positional guitar loop), a living statue (silver or gold: body paint on skin, hair and clothes; frozen
in a pose until someone comes close — BOO!), a mime in an invisible box (white face, stripes), a juggler
(three balls in a cascade over the rig's hands, now and then one gets away and is fetched), street dancers
(headphones; on plazas and in parks sometimes a crew of three round a boombox with a beat loop), a chicken
mascot handing out flyers for a real café nearby, a conspiracy theorist (tinfoil hat, "BIRDS AREN'T REAL"
board, pacing), the pigeon lady (feeds pigeons that fly in: `Birds.feed`), a sleepwalker in pyjamas at
night, a lost tourist with a huge map asking the way to a real station or café, a neon jogger doing laps.
* **Cast** (`cast.ts`, pure, checked in `selftest.ts`): `streetSites(plan)` finds spots per cell — on plazas,
  on small park lawns / beside park paths, next to metro entrances, on wide sidewalks between the walking
  corridor and the facades — clear of the walking lines, carriageways, doors, footprints and furniture (the
  rules of `plan/terrace.ts`). `streetCast(seed, site, district, hoursAbs)` rolls per site and 1.5 h slot
  whether someone is there and who (by site kind, district liveliness, the kind's hours: busker 10–23,
  sleepwalker 0:30–4:30, jogger morning and evening …). Same seed + site + slot → same character.
* **Life** (`StreetLife.ts`, `game.street`): within 120 m the nearest cast site comes alive (one a second,
  at most 8 characters, no two of a kind within 100 m, none underground): a synthetic citizen fitting the
  part (`costume.ts`: wardrobe garments plus `humanoid/client/streetwear.ts` pieces — tinfoil hat, chicken
  head, headphones, nightcap, sweatband, sandwich board with a canvas text, guitar, city map, flyer) walks in
  from a door down the street when the spot is in view, else is simply there; sets up (`gear.ts`: guitar
  case, hat with coins, boombox, balls), performs with looping actions (`anim/actions.ts`: play_guitar,
  preach, mime_box, juggle, statue_salute / statue_thinker, feed_birds, sleepwalk, read_map, offer; dance),
  and packs up and walks off at the end of the slot (after at least 75 s) or in the rain (not the rainproof).
  Body paint goes through `CrowdRenderer.appearance`; the target frame shows their title (`Actor.title`).
* **Crowd and talk**: performers draw a few curious passers-by (they stop and watch: `PState.Gawk`) who drop a
  coin as they leave now and then (`street_coin`); the juggler bows to applause. Lines (`lines.ts`) go through
  `Barks.say` with a per-character pause: their own patter, and for the player — flying past, a giant, tiny,
  wanted, a hero or a menace by reputation, a first hello up close; `{place}` is a real name nearby.
* **Danger**: performers are actors (`STREET_OWNER`, own budget; the crime layer and Reactions leave them be).
  A blast, collapse, roar, threat, gunfire, a close power or crash, a giant's stomp, a giant player, or any
  hit ends the act at once: they say a line and become ordinary pedestrians fleeing (Reactions takes over,
  knock-downs included); their things stay on the pavement for 45 s; nobody new sets up for 60 s. A
  civil-defence siren sends them off with everyone else.
* Cost: sites planned once per loaded cell (one cell a second), a few characters stepped per frame, no lights.
  Sounds: `tools/synthStreet.mjs` (guitar loop, boombox beat, coin). Dev: `dev.street.spawn(kind, dist)`,
  `.list()`, `.sites()`, `.clear()`, `.stats()`; admin console section "Street life".

### The ghost tour guide (`src/game/ghost`)
Ambrose Penhallow, the city's crier until 1887: a friendly ghost, neither hero nor villain, who gives night
tours (19:00 to 03:30). One tour at a time, near the player only (`GhostGuide.ts`, `game.ghost`).
* **Where**: at the nearest cemetery's main tomb within 240 m (he rises out of it and sinks back in at the end),
  else in the old town from a fountain, statue or old lamp. Stops (`tour.ts`, pure, checked in
  `tools/ghostTest.ts`): graves round the paths (`cemeteryStops`), then a house or two outside (their doors,
  often one reached through another building), each told as a three-bubble story (`lines.ts`).
* **Through walls**: he glides straight from stop to stop. When the line crosses a building (`crossesBuilding`)
  he goes through it mid-sentence while his group walks round by the street (`peds.buildRoute`), and apologises
  on the other side. Otherwise he leads at the group's pace.
* **Him**: not a pedestrian. His own `HumanoidRig` (Actors bones and clips untouched, fixed LOD 0, no foot IK)
  floats ~0.22 m up, no shadow, a lantern with a cold flame (no light). `look.ts ghostify` turns every material
  of the rig see-through with a rim glow (GLSL patch at `opaque_fragment`; TSL twin `render/webgpu/ghost.ts`
  through `setupOutput`), one shared fade; the variants compile in the background (`shaderCap.slot` +
  `compileAsync`) before he is shown. Blows and powers pass through him; he says so.
* **The group**: 4–7 synthetic citizens as actors (`GHOST_OWNER`, own budget), an arc in front of him at each
  stop (`tourSlot`); they gasp, laugh, clap and take photos. Danger (blast, roar, gunfire, crash, a giant…) ends
  the tour: they run as ordinary pedestrians, he fades away; tours rest 70–140 s between.
* **The player**: an invitation, lines for flying, giant, tiny, wanted, hero and notorious; walking into him
  ("you're standing in my liver"); a thank-you for staying the whole tour. Dev: `dev.ghost.tour()` (any hour),
  `.state()`, `.end()`, `.on(false)`.

### Birds (`src/fauna`)
`Birds` (constructed, updated and sent strikes by the game; it listens to stimuli itself) keeps at most 300 birds,
only around the camera, in one instanced mesh (`birdMesh.ts`: 26 triangles, wing flap and fold in the vertex
shader from a per-instance phase / amplitude / fold / dihedral, colours per species, a minimum on-screen size
as distance LOD).
* Ground groups: pigeons and sparrows on sidewalks, plazas and lawns, pigeons (gulls near water) on flat roof
  edges. They peck, walk or hop; the player (by size, speed, flight), running people, cars, drones and loud
  stimuli flush them (flutter sound), they circle and land again nearby once it is calm. Walkers passing
  through make the nearest birds hop-flutter aside.
* Sky: a circling pigeon flock by day, starling murmurations in the last daylight hour (offsets in a
  deforming, rippling ellipsoid round a wandering centre that clears the roofs), gulls soaring over the
  river or sea, crows crossing. Birds bank with their lateral acceleration, climb over buildings and
  scatter around giants and flying players.
* Night: no flocks, gulls or crows; birds on the ground roost; street groups thin out unseen.
* Strikes, blasts and a giant's body knock birds out of their flight with a feather puff (dust + chips); they
  tumble, then flee.

### Weather (`src/world/weather.ts`, `src/render/Weather.ts`, `game.weather`)
* **Schedule** (`world/weather.ts`, pure, in `selftest.ts`): a Markov chain of states — clear, fair (sunny with
  clouds), cloudy, overcast, drizzle, rain, storm, fog — seeded per city (`deriveSeed(seed, 'weather', i)`), each
  lasting ~20 min to 8 h of game time. Transition weights depend on the hour (fog only starts 2:30–8:30 and burns
  off by ~11, thunderstorms mostly 12–19:30) and the climate (`climateOf(profile)`: coastal → more fog, drizzle and
  rain; warm → sunnier, more afternoon storms). Long run: clear + fair 52–60 %, rain of any kind 7–10 %, storms
  0.5–1 %, fog 1.5–2.5 %. `at(h)` gives continuous parameters (cover, density, dark, rain, fog, wind, sun,
  lightning): a state blends into the next over 9–27 game minutes (clouds first, the rain late; stopping, the
  rain first), plus showers / drifting cover / gusts from smooth noise over game time. The past never depends on
  how far ahead was queried.
* **Runtime** (`render/Weather.ts`): follows the schedule (or the state picked in the pause menu / admin console,
  remembered in `scale.weather`; blended over ~20 s, rain only once the sky has covered), smooths clock jumps,
  and integrates wet ground (`stepWet`: soaked within ~10 min of rain, dry an hour or so after). Applies:
  * sky / light / fog via `SkySystem.wx` (uniforms on the existing sky shader and the environment sky: cloud
    cover, opacity, darkness, an overcast grey without blue or sun disc, fog towards the horizon; less sun, a
    greyer sky light, adapted exposure; `FogExp2` density from 0.00012 to ~0.006 in thick fog; stars behind
    clouds; the environment map refreshed when the weather changed noticeably) — no extra lights, no new shader
    variants;
  * wet streets: `G.uWet` in the ground (darker, glossier hard surfaces; puddles in the paving hollows with a
    fog-coloured grazing sheen), terrain and facade materials (rain-darkened walls);
  * wind: `vegetationUniforms.uWind` (trees);
  * rain: one `LineSegments` of up to 12 000 streaks in a box round the camera, moved and wrapped in the vertex
    shader (no CPU work per drop; drawn count by intensity); box, streak length and fall speed scale with the
    player's size; hidden indoors and underground (`sky.indoor`, `camRig.underground`). Cost in heavy rain:
    ≈ 0.02 ms CPU, no measurable GPU change (p50 frame time 22.23 vs 22.27 ms);
  * lightning in storms: flash pulses on the clouds (towards the strike) and the hemisphere / environment light,
    thunder (`thunder_near` / `thunder_far`) after distance / 343 m/s, muffled indoors and underground; a close one
    emits the `thunder` stimulus (people glance up, a little startled; birds lift);
  * ambience layers `amb_rain_light`, `amb_rain_heavy`, `amb_wind_gust` (`Game.updateAudio`, muffled indoors and
    underground, the city layer quieter in rain); sounds from `tools/synthWeather.mjs`.
* **The city reacts**: `peds.outdoorShare` (fewer walks are made; walkers who would not be out go in where nobody
  sees it) and `peds.paceK` (the rest hurry); umbrellas for many walkers (`Weather.heldFor` after the terraces'
  cups: the `umbrella` item, held up with the raised torch grip); when it starts some walkers without one detour
  under the nearest awning or bus stop (≤ 3 each) for 15–60 s; terraces empty (`terraces.rain`: guests hurry in
  at the café's door; under a square's parasols some sit out a drizzle) and fill again when it is dry; cars drive
  slower (`traffic.weatherK`) with their lights on (`vehicles.weatherLights`); no flocks, gulls or crows aloft in
  rain and fewer street birds (`birds.rain`).
* **Controls**: pause menu "Weather" (auto / clear / fair / cloudy / rain / storm / fog), a glyph after the time in
  the HUD, the admin console's Weather section, `dev.weather.set(kind) / next() / auto() / status() / forecast(n) /
  strike(m)`.

### Interior designer (`src/interior/design`)
* One designer for any body shape, not only four-sided boxes (proposal: project files
  `interiors/interior-designer-proposal.md`). A design is plain geometry in a landmark Kit's local (u, v) frame.
  It is made in steps that know nothing about the building:
  * **Volume** (`types.ts`): the inside outline at every height, as a star round a centre (`ellipseStar`), so round,
    oval and tapering bodies work.
  * **Section / layout** (`hall.ts`, `designHall`): a void up the middle, ringed on every level by a gallery with a
    glass rail and wedge rooms out to the outer wall. Two stair columns alternate wedge by wedge. Bridges cross the
    void every few levels, and the hall ends where the rooms get too shallow.
  * **Theme** (`theme.ts`, `props.ts`): room function → prop recipes, and materials. A theme is a prop set, so
    the same layout can be furnished differently (`scifiTheme` first).
  * **Emit** (`emit.ts`): floors, walls with doors, rails (glass plus a hidden solid), step boxes, props, walkable
    room polygons and lights as landmark parts.
* First user: the starship (`marvelParts.starship`). Lobby doors between the fins lead into a ground-floor lobby and
  the great hall with a glowing core. Parts added inside `Kit.inner(...)` go into a separate inner mesh
  (`LandmarkMeshes.inner`, diced with the rest) that `CityStreamer` draws only close by. The far and near meshes
  stay in their budgets. Self test: walk in through every door, every flight, every room door, round every gallery.

### Interiors (`src/interior`)
* Generated on demand when the player approaches an entrance or a breach: floor plan by
  building use (apartments, offices, shops, restaurants, lobby, stair or elevator core),
  then rooms, doors and furniture by room type.
* Only the current floor ±1 is built.
* Uses the same element mechanism, so interiors are destructible too.
* Stairs (`InteriorGen.planStair`, once per building like the lift): a switchback core at the end of the long axis
  away from the lift, along a side wall — two half flights per storey (lane A up to a landing at the far end, lane B
  back to the next floor's near landing), a wall between the lanes and along the stair hall; a compact core
  (narrower, steeper) for narrow houses. Every storey the core fits gets a stair hall across that end (rooms are laid
  out short of it); flights and landings are collision ramps (`Interiors.ground`), their well is cut out of the slab
  above (`FloorPlan.stairHole`, `ActiveFloor.stairPoly`) and the ceiling below. Self test: flights inside the outline
  and reaching the next floor.
* Office ground floors: a lobby at the front (reception, waiting area), offices behind a wall; residential towers
  have flats on the ground floor too.
* Looks (`InteriorBuilder`): walls painted per room on each side (plaster texture), baseboards along every wall and
  the outline, frames round doorways, tiles to 1.35 m in baths; switchback steps with nosings and handrails;
  detailed furniture (cushioned sofas, made beds with pillows, kitchens with hob, sink, tap, wall cabinets and hood,
  bookshelves with books, plants with leaves, tables with vases and bowls, glowing lamp shades, screens), patterned
  rugs; ceiling fixtures per room (pendants in homes and cafés, round lamps in halls and baths, panels in offices).
  All deterministic per plan (seeded by position).
* Function: solid furniture blocks walking (`furnitureCollision`: footprint edges up to the piece's height;
  rugs, pictures, chairs, lamps excepted); the entrance is kept clear; **E** sits down on chairs, sofas and
  armchairs (`Interiors.seatNear`, one place per sofa cushion).

### Underground
* Metro: tunnels (extruded profiles), stations with platforms, stairs to street kiosks,
  and trains on analytic timetables that stop and open doors.
  * Departure boards over every platform (two, double-sided): line, destination, the next train
    and the one after, from `layout.nextTrainAt` (the same timetable as `trainsOn`; checked in
    `selftest.ts`). Redrawn on a canvas only when the text changes.
  * Cars have window openings with tinted see-through glass (sides and both ends, a second
    instanced mesh). Riding: a running sound that follows the speed, a knock at every rail joint,
    rattle, a lurch pulling away / braking, the light flickering now and then (`Game.rideFx`,
    `Underground.riding`); doors, arrival, departure and oncoming trains rushing past are heard
    near the listener (`Underground.onTrainSound`). Sounds: `tools/synthMetro.mjs`.
* Sewers: arched brick tunnels with channels and walkways under arterials, manholes with
  ladders, and outfalls. One trunk per arterial edge (`SewerTrunk.a / b`: its junction nodes, where trunks meet
  level); under a bridge the trunk is a culvert (`culvert`, `sewerInvert(…, culvert)`: ≥ 4.6 m under the bed, a
  lower envelope with grade ≤ 0.3), so the whole city's sewers are one network (self test). No manhole lids over
  water; the player does not float in a tunnel under the river (`Collision.underground`).
* The Lumen's signs (`underground/sewerHints.ts`, pure): Dijkstra over the sewer junctions from every colony room
  off a sewer; at each junction the colony's sign (`CELL.mark + id % 4`) on both walls of the branch towards it
  (fading over `MARK_FADE` = 1600 m) and a large glowing arrow 3.2 m in; chevrons every 2.6 m along the walkway
  within `TRAIL_REACH` (900 m); within `SCOUT_REACH` (650 m) a Lumen scout may wait at a junction and flee down
  the right branch (`Slimes.setScout(…, always)`). One glow mesh for the city (`sewer-hints`).
* Sewer looks (`sewerStyle`, per trunk, deterministic): red, yellow or brown brick or concrete (culverts always
  concrete), a dark grime band at the foot of the walls (`GRIME`), worn walkways, a dark channel; 0–2 round pipes
  (`pipe()`) on brackets, one straight run per tube segment, stopping at junction openings and doorways with an
  elbow into the wall; stone ribs across the vault at 7–11 m (or none), a deeper stone portal at every junction
  mouth; outlet pipes dribbling into the channel; lamp spacing 10–16 m with some dead lamps; additive daylight
  through the manhole lids (`shaftMat`, scaled by `G.uDayLight`): the lid glowing and a pool of light on walkways
  and water — no beam geometry standing in the tunnel.
* Tunnel dressing (in the tube chunks): cable trays and a pipe along metro walls, a green
  running-figure exit sign every 60 m with a maintenance ladder at every third.
* Side rooms (`underground/rooms.ts`, pure data, deterministic per seed): every ~240–520 m of sewer
  and ~160–320 m of metro tunnel a room opens off the tube through a doorway cut into its wall —
  sewers: alcove, overflow chamber (street grate, falling water, basin), cistern (lowered floor with
  steps, piers, standing water), pump room, collapsed passage, bricked-up arch with a gap; metro:
  refuge niche, cross-passage (shut steel door), staff room, ghost platform (old platform behind
  arches, steps up from the track bed), ventilation room (turning fan, shaft with daylight),
  electrical room, storage. Each room is a door box (reaching 0.75 m into its host so the walker
  passes) plus a main box (`Box` kind `room`; steps are `Platform`s limited along u); clear of every
  tube, hall, room and (via the hall distance) the entrance passages, ≥ 0.9 m under the ground,
  sewer rooms under their street. Planned with a spatial grid in ~60 ms (seed 42, size 0.6).
  Meshes (`RoomMeshes.ts`) are built within 200 m like the tube chunks, lit by emissive fixtures
  only, with the facade atlas (`aLayer`/`aTint`), one unlit glow and one decal material on a canvas
  atlas (`roomArt.ts`: signs, graffiti, markings, cracks, puddles) and an additive veil. Solid
  props are obstacles (`carObstacles`). Drips, hum, fan and falling water: `tools/synthUnder.mjs`.
* Bigger sewer rooms (`rooms.ts` `planBig`, a second pass after the colonies on its own random stream, so the
  earlier rooms, colonies and the deep realm are unchanged): every ~380–760 m of sewer, where the street is wide
  enough — machine hall (`hall`: a gallery `HALL_GALLERY` inside the door over a floor 2.2 m lower, stairs along
  the v1 wall; pump sets with turning flywheels, risers, valves, a travelling crane, a control desk), winding room
  (`gears`: a sluice gate with water seeping under it, a big gear and its pinion, chain drums, a wall gear train,
  a governor; door kept near the middle), hideout (`hideout`: mattresses, sofa, TV, cable-drum table, fire barrel,
  string lights, stash; `denLayout` gives the furniture and the crew's spots). Turning parts are separate meshes
  (`spinner`) turned in the room's tick. A hideout under a villain group's turf takes its accent colour and two of
  its tags (`Underground.hideoutLook`, set by the game from `CrimeSystem.factionAt` / `Graffiti.tagMaterial`).
  Sounds: `under_engine`, `under_gears`, `under_fire` (`tools/synthSewer.mjs`). `dev.room(kind, skip)`.
* Sewer dens (`game/crime/SewerDen.ts`, crime kind `den`, never rolled): CrimeSystem posts a crew of 3–5 in a
  hideout within `DENS.postR` (45 m) of the player (not while cleared: `DENS.clearedFor` game hours), stands them
  down beyond `leaveR` before a fight. They are `PedAgent.under`: Pedestrians moves them only onto underground
  floor within a step (`Pedestrians.underFloor` = `Underground.floorAt`, sliding along walls) and lands knocked-down
  ones there; no ragdolls underground; no police; never released to the street (dispose removes them); witnesses
  and cheers only on the same level. Beaten: E at the stash (`denBustable` / `bustDen`) — karma, `SHIFT.bust ×
  DENS.turf` off the group's cell above, notoriety.
* Sewer life (`underground/SewerLife.ts`, around the player only, not deterministic): up to 12 rats on the
  walkways (`tube`, arc, lateral) and in nearby sewer rooms (room-local u, v; more in hideouts and halls): sit,
  sniff, rear, scurry; bolt (a "Squeak!" bubble, `voice('rat')`) from a close or fast player or a stimulus and vanish. One
  instanced mesh (`ratGeometry`) plus their eyes. Every few minutes a lone slime oozing along a walkway (drawn with
  the colonies' blobs: `Slimes.blob`): freezes, flees and squeezes into the wall; a hit splatters it.
  `dev.sewerLife(calm)`.
* Hidden colonies (2–3 per city, nearest the centre first, ≥ 800 m apart; each leads into a deep realm of its own): a gap in the back wall of a quiet side room opens into a
  rough crawl passage (`Tube` kind `crawl`) sinking to a chamber at depth (under the lowest ground
  within 32 m, so hillside foundations never reach it). Slimes live there (`Slimes.ts`, one
  colony active at a time, two instanced meshes, one unlit material): moss gardens, domes and
  stacks of salvaged things, fungus lamps, a spiral and a row of collected things, wall markings.
  Calm they tend, carry, gather and sit pulsing in turn; they notice the player, freeze, dim and
  squeeze into cracks; someone standing still is approached by a brave one that stretches up to
  look and, once, leaves a glowing pebble. Hits (stimuli `impact`/`power`/`blast`/`stomp`) splatter
  them into drops that flow away; the colony then hides for ten minutes. A few rooms near colonies
  have a faint glowing trail, sometimes with a lone one that slips into a crack. No markers, no
  text. `dev.colony(i)` puts a tester in the room with the gap.
* The deep realms (`underground/deep`): the slime civilisation below the colonies, one realm below each
  (`planDeeps`, nearest the centre first; a realm keeps 14 m of rock from the ones before it). Underground keeps them in
  `deeps`; `deep` is the one whose Hall is nearest the camera (the live one: its agents, trench and war).
  * Plan (`plan.ts`, pure, deterministic per seed, ~0.1 s per realm): its colony hosts the Glow
    `GLOW_DEPTH` (64 m) under the lowest ground over the realm, the Deep `DEEP_DROP` (52 m) lower. Shapes in a frame
    (origin at the Great Hall, u along the realm's axis): the Hall (ellipsoid, flat-cut, terraced `bowl` floor, pool,
    the Spire rock column, hanging masses), Gardens, Lake (falls), Archive (mosaics), the Front gallery, the Throat (shaft cylinder + dome, a `helix` rock ramp, a rock bridge to a lookout niche), the Warrens
    (pillars; their mouth by the Throat's floor walled in by rock boxes to a passage `MOUTH` 9.6 m wide, the shaft
    re-opened after them: the trench war, `Trench`, framed from the shaft's axis towards the Warrens: 2–4 dug bays a
    metre deep behind rock parapets with sandbags and duckboards, gaps between them, a belt of thorn wire, craters
    in no-man's land, the Murk's berm where the Warrens open; each realm its own `BattleStyle`, shuffled per city:
    `line`, `double` (a second line behind), `chasm` (a rift across no-man's land, one rock bridge), `flooded`
    (deeper water-filled craters), `siege` (a high Murk wall, a crystal forest, hive towers); width, depth and
    the Murk's lane vary), the Heart chamber (mound, the shard). Roads: from a chamber wall (u+ / v± — `Road.hole`, cut by
    `buildChamber`) a neck (r 2.3 m, roomy for the camera; no gate since 0.056), descending steeply until the wide gallery fits under the ground, then
    a gallery (r 5.2 m, grade ≤ 0.16) to the Hall's rim, a spiral first where the way is too short for the drop.
    Each realm has the one road from its own colony. Tried over axes / distances until clear of every tube, box and
    the station surroundings and ≥ 14 m under the ground. Decor (dwellings, mushrooms, fungus, crystals, shelves,
    strands, stones, stalactites, hives, pens, salvaged things), ~500 baked light sources, water, falls, veins, the
    lift column, and a waypoint graph whose edges are walked on the field (detour nodes round obstacles).
  * Rock (`field.ts`): one signed distance field — smooth union of air shapes, smooth subtraction of rock shapes,
    two octaves of 3D noise by the nearest shape's roughness (gentle on floors). Grid of 16 m cells listing shapes.
    Queries: `floorAt` / `ceilingAt` (sphere traced), `contains` (air with margin, no
    climbing faces steeper than 60°), `lineClear`, `ray`. Underground merges it into `floorAt`, `ceilingAt`,
    `contains`, `cameraFree` and `isUnder`; `caveLine` / `caveRay` serve `Sight.clear` and `Targeting` (probe, LOS
    in `inView`) so shots and powers work in the caves.
  * Meshes (`mesher.ts` in `deep.worker.ts`, `DeepMeshes.ts`): naive surface nets over 24 m chunks at 1 m (a chunk
    owns the edges at its base points: seamless), normals from the field, rock colour by region (moss in the Glow,
    red seams in the Deep), occlusion from the field and the light of every source in reach baked per vertex
    (`aGlow`, added as emission × albedo by the cave material); decor in the same chunk (lit parts and an unlit glow
    mesh). Built nearest first within 230 m of the camera, dropped beyond 300 m (~5 ms a chunk in the worker, ~500
    chunks for the whole realm). Faces inside the chambers the roads open into are skipped. Water, falls, the Heart (the origin scene's shard shader), spores round the camera, the lift column,
    the mosaics (canvas). No lights: `SkySystem.deep` (camera in the caves' air) drops the fill light to almost
    nothing and tints the haze (teal in the Glow, red in the Deep).
  * Slimes (`Factions.ts`): Lumen (dwellers with a dome to hide in, tenders, carriers, the council, children,
    guards, trench sentries, caravans, captives, support) and Murk (drones, raiders, brutes, jailers, the Maw,
    breachers) as agents of the areas near the player, walking on the field (turning aside at rock, steps ≤ 0.7 m)
    along the waypoint graph (a waypoint they come no nearer to for 2.5 s counts as reached); fights between them,
    lunges and spit at the player. Murk go for the player first: on sight within 24 m, and they drop a Lumen for
    the player within 10 m. Sentries hold their spot, lob led, scattered glowing bolts (`SENTRY`) at Murk within
    22 m and fight hand to hand only on their own level; the thorn wire slows Murk to a third. Every Murk a
    `MurkActor` (ThreatActor: body, an exposed ember core on brutes and the Maw). Five instanced batches (Lumen blob
    shell / core, spiked dark red Murk shell with hot spines / ember core / glaring eyes).
  * The war (`War.ts`, pure, saved): Murk strength (grows from the Heart, not while the Maw is down), Lumen strength,
    the front line; raids every 2.5–5.5 game hours — fought out live by agents when the player is near the Front or the trench,
    else decided by strength. Between raids the Warrens' mouth is a trench war (`game/slimes/TrenchWar.ts`): pushes of 2–4
    Murk out of the Warrens every 6–13 s over no-man's land at the gaps (they leave the war's state alone unless the player kills
    them), relief for fallen sentries, flares (sprites) over no-man's land; `tools/trenchsim.ts` runs it headlessly.
    Breakouts at night when the Murk hold the Hall (`MurkBreach`, threat archetype
    `murk`: police, compass, music).
  * Trust (`Trust.ts`, per city, saved): tiers Shunned / Stranger / Noticed (they stop hiding) / Welcome (greetings, lift,
    pebbles) / Ally / Kin; grants the Slime call (`Progress.granted`, `AbilitySystem.special`).
  * The game side (`game/slimes/SlimeRealm.ts`): areas, raids, the trench war, pens (E), the lift, the Heart's resonance,
    pebbles, ambience, the Slime call, breakouts, toasts, saves (`SaveData.slimes`, version 3: `wars` by colony,
    `war` the first realm's for older saves), a safety net for bodies below the realm. Every realm has its own war
    (the others step unseen); going down another colony rebinds `Factions` (`rebind`) and a new `TrenchWar`. Sounds: `tools/synthDeep.mjs`. Admin console section "Slimes"; `dev.deep.go(place, realm?)`,
    `dev.deep.realms()`, `dev.deep.status()`, `dev.slimes.status() | trust(v) | raid() | breach() | war(patch)`.
* Volume queries (`floorAt`, `contains`, `cameraFree`, …) go through a 32 m grid of tubes and boxes.
* Terrain holes: shader discard plus a collision query.

### Audio (`src/audio`)
* Web Audio with spatial sources and an ambience mix by context: street, park, river,
  interior, sewer, metro, flight.
* Clips come from SoundStudio (`public/sounds`, see `docs/SOUNDS.md`), with procedural
  fallbacks.
* Weather layers (rain light / heavy, gusts) and thunder: see "Weather".

### People (`src/game/people`, `src/ui/TalkUi.ts`)

Everyone is an individual (docs/NPC_PERSONALITY_PLAN.md). `identity.ts` derives name, Big Five traits (neuroticism =
`Citizen.nerve`, openness = `Citizen.curiosity`), temperament, job (by the workplace's district), hobby and the day's
mood from the citizen's seed: nothing is stored for people never met. `lines.ts` holds the talk rules (criteria + ways
to say it, Valve dynamic-dialog style) and the temperament small talk Barks uses; `talk.ts` picks the most specific
matching line, avoids repeats, fills tokens, and defines `TalkBackend` (rules now, a language model later).
`memory.ts` keeps the people met (cap 24, lowest keep score forgotten; the whole `Citizen` is kept so
`Population.stateAt` finds them anywhere), opinion = own deeds + reputation × agreeableness, save sanitising.
`People.ts` ties it to the game: E talks (Game.manholeKey, after standing up from a seat; `TALK_OWNER` actor faces
the hero), Deeds.onHelped and Reactions.onKnockDown feed memory, known people greet you as you pass, the `people` map
layer draws `faint` dots (live agent, else their last place moving towards the day plan's at a walk, `onTheirWay`;
the plan runs at the day's speed, far faster). `Pedestrians.placeFor` lets their body appear only near that point;
within `PEOPLE.backR` of the hero `Pedestrians.bringBack` puts them back in the street there (the schedule offers each walk once a day). Kept per city in
localStorage (`scale.people.v1.*`) and in saves (`SaveData.people`). `dev.people.list()` / `.forget()`.

### Police stations (`src/plan/services.ts`, `src/game/services`, docs/CITY_PLAN.md arc A)
A station is an ordinary block with a job, not a landmark. `pickStation` (pure, called at the end of `planCell`)
picks, in about one built-up cell in five to twelve by district and always in the three cells round the main centre,
the fitting building nearest the middle of the cell (office or mixed use, two to nine floors, 220 m² or more, no café)
and `takeOver` makes it a civic block without a shop front, so nothing treats it as a shop (`CellPlan.police`,
`BuildingDesc.service`). Its floors are laid out as offices. `future/Signs.placeService` hangs the "POLICE" board over
the door (slot 0 of the name atlas), `Game.addParked` turns the two parked cars nearest the door into patrol cars, and
`game/services/Stations` (`g.stations`) lists the stations of the loaded cells every 1.5 s: map badges, `nearest` /
`at` for `CrimeSystem` (stolen goods whose owner is gone go to the nearest officer or station; at a station's door
they can always be handed in) and for `Police.dispatch` (a patrol car that has to be brought in starts at the
station of the neighbourhood when the hero is not looking at it). `dev.stations.list()` / `.go(i)`.

**Hospitals** work the same way: `pickHospitalBuilding` takes a chosen cell's biggest flat-roofed block of four floors
or more (rarer than stations; the two cells nearest the centre always try, a small town settles for a smaller block),
`CellPlan.hospital`, `service: 'hospital'`. The board is slot 8 of the name atlas, the parked car nearest the door is
an ambulance, `Stations.hospitals` / `.hospital(x, z, r)` put a red H on the map. `Defeat.findHospital` flies the hero
to the nearest planned hospital (`HospitalCandidate.hospital`; the old seed-flagged blocks only when none is loaded),
and `Rescues` lets a carried injured person be handed over at the door (`admit`: the tent's reward).
`dev.stations.hospitals()`.

**Fire stations**: `pickFireStation` takes the fitting building with the widest front, a low civic block or a
warehouse hall (which stays the hall it is: `takeOver` leaves warehouses alone), `CellPlan.fire`, `service: 'fire'`.
Board = slot 9 of the name atlas (never higher than 4.6 m over the ground), the nearest parked car is a fire engine,
`Stations.fire` marks them with an F. `Stations.depart(kind, x, z)` gives the door of the nearest fire station /
hospital out of the hero's view: `FireCrew.send`, the floating man's ladder engine and the triage tent's ambulances
start there instead of somewhere down the road. `dev.stations.fire()`.

### The pocket (`src/game/pocket`, `src/ui/PocketHud.ts`, docs/CITY_PLAN.md §2)
The small things the hero has on them: a list (`Pocket`, pure), drawn as a row of icons above the energy bar with a
card for the thing looked at. Nothing in it is drawn on the hero's body. A system that hands the hero something calls
`g.pocket.put({ id, icon, name, note, drop? })` and `take(id)` when it is gone; the systems sync every frame from their
own state, so the pocket never holds a stale thing: `CrimeSystem.pocketLoot` (stolen goods; back by themselves after
`POCKET_LOOT_S`), `SmallDeeds.syncPocket` (a lost wallet), `Sidekick.update` (the second shard, no drop). Keys
(`Game.pocketKeys`): I looks at the next thing, X drops it, or with none looked at puts down who is in the hero's arms
(`Rescues.putDown`, `SmallDeeds.putDown`: a cat). Not saved: its things belong to systems that are not saved (crimes,
small deeds) or save themselves (the shard).

### Fame (`src/game/fame`)

The reputation made visible (rules and thresholds in `fameRules.ts`, pure, tested). `Fame` (game.fame) sends people to the
hero when they are out on foot, human-sized and above ground (actors, owner `FAME_OWNER`, own budget): **photographers**
from rep 35 (1–3, `presscam` held, `take_photo` action, a pooled additive flash sprite at the camera, a faint `#fameflash`
screen flash up close, `camera_shutter`), sooner after a crime stopped (Reputation listener); a **TV crew** from 65
(`mic` + `interview`, `tvcam` + `shoulder_cam`); **fans** from 50 (phone, golden bubble, a flash, a cheer); passers-by
within 7 m hail the hero (≥ 30) or grumble (< 0) once each. Below 0 **protesters** (3 + |rep|/9, up to 12) with placards
(`placard_<i>` held items, texts in `humanoid/client/placards.ts`, the raised torch grip; `chant` action) gather on the
camera's side 8–15 m from the hero, chant in red bubbles (Barks `tone`) to the `protest_drum` loop, boo
(a red bubble) when the hero walks up, and follow. Danger (blast, gunfire, a giant) makes any of them run; hitting
one is hurting a bystander. Sounds: `tools/synthFame.mjs`.
`PressPhoto`: a photographer's first flash of a visit (at most every 75 s) renders the scene once from their camera into
a small HDR target, reads it back, composes a news page on a canvas (tone mapped, a vignette, a news bar with a headline
by reputation band) and hands it to the billboard screens as `NewsFeed.still` (half float, in the live feed's encoding;
the live feed wins while it runs) for 75 s with fades; the bare picture with the headline also goes to `game.city.postPhoto`, a
lasting card among the city's news cards.
`HeroStatue`: `StatueClock` votes a statue after the reputation held ≥ 80 for 45 s, builds it for 150 s (a fenced site,
scaffolding, a figure under a tarp on the town hall square, off the fountain), unveils it (fanfare, confetti, a cheering
crowd with fan signs when the hero is near) and pulls it down after 40 s below 0 (lying in front of the plinth, the
plaque sprayed over). The statue is a `HumanoidRig` of the hero's appearance and outfit at 1.6 × scale, posed once
(`hero_pose`), its materials patched to bronze in the shader (`lights_physical_fragment`). Kept per city in localStorage
(`scale.statue.v1.*`) and in saves (`SaveData.fame`). The low end is the justice layer's **manhunt** (rep ≤ −70: an
officer within 26 m makes the player wanted) and the rampage watch above. `dev.fame.status() / rep(v) / press() / tv() /
fan() / protest() / photo() / statue('build'|'unveil'|'topple'|'remove'|'go')`.

### The Wardens (`src/game/aliens`, ALIENS_PLAN phase 1)

The established aliens ("the Nannies"): they watch and never meddle. `Wardens` (game.wardens, updated right after the
sky) owns the rest. **Schedule** (`wardenRules.ts`, pure, seeded, tested in `tools/aliensTest.ts`; nothing saved): the
number of discs is rolled per 20 game minutes (`discPlan`: 15 % none, else 1–7), a swarm starts in ~1 % of slots
(90–150 discs for 2–9 slots, 6 % of them 8–20 game hours), followed by 3 slots of empty sky; a walker visit in ~22 % of
game hours (`walkerVisit`, 20–55 min), a long stare over a landmark on ~35 % of days (`stareVisit`, 2–6 h); the lines
people say (`nannyLine` by moment `swarm | walker | disc | sky`, temperament, children; the shy keep quiet).
**Station** (`Station.ts`): a lathe lens with a spindle and an outer ring on spokes, kept 20 km from the camera in a
seeded direction (no parallax, ~16° across with the ring), Lambert-lit by the scene's sun / moon light, no fog; opacity
0.62 by day (the sky shows through) to 0.97 at night, hidden by cloud cover, fog, rain and underground; 30 additive points
crawl round the rim (once in ten minutes), a red one at the spindle's tip. **Discs** (`Discs.ts`, at most 190, simulated within
2.4 km of the camera): kinematic arrival steering (7 m/s², speed by mode), altitude over the ground kept 45 m above the
highest top below, ahead and round it (the `top(x, z)` probe: roofs, the marvels' spires, terrain), coming down fast from high up and
leaving by climbing past 1.4 km. Modes: `cruise` (long legs, mostly passing within 700 m of the camera), `hover` (110–200 m
up for 25–80 s, a scan cone sweeping a 12–46 m circle), `watch` (a loose ring 95 m round an incident at response level
≥ 1, 270 m up: 1–3 discs by level, kept to the end, no cone), `stare` (140 m over a landmark, the cone coming and going),
`courier` (lowers and lifts a walker), `leave`. A hero high in the air (> 70 m) or giant (≥ 18 m) gets the nearest disc's
cone for 4 s every 40–80 s. New discs fly in from the edge or come down from above (a swarm fills in within a minute);
spare ones leave, farthest first. Drawn as instanced hull (metal), underside glow (ring + core; festive changing hues in
a swarm), additive scan cones (vertex-faded) and a point per disc for the far ones at night. **Walkers** (`Walker.ts`): a
4.35 m robot of primitives (pivots for hips, knees, shoulders, elbows, neck), set down by a courier disc's beam on a
square or park 60–340 m from the hero (`cores.interiorPoint` + `groundBlocked` 3 m round), standing with the head turning
(to the hero within 16 m), taking a few slow steps, lifted away at the end; a collision cylinder for the hero, a 2.4 m
ring people keep clear of (`Pedestrians.extraObstacles`). **People**: glances up at a cone sweeping their street, crowds
gawking at / filming a walker, a line about the Nannies now and then (Barks), talk lines in the news topic (`When.nannies`,
TalkFacts `nannies` from `momentAt`). **News**: `swarm`, `walker`, `stare` items (`headlines.ts`). **Sounds**
(`tools/synthWardens.mjs`): `ufo_hum` (one positional loop at the nearest disc within 520 m), `ufo_scan` (a cone coming on,
a walker lowered or lifted). `dev.wardens.status() / count(n|null) / swarm(on) / walker(mins) / hover() / look()`.

**Runaway teens** (ALIENS_PLAN phase 2; `RunawayTeens.ts` an archetype `teens` on the threat clock, minor,
omens `zip` / `glyph` through `Wardens.teenOmen`; `teenRules.ts` pure; `TeenSaucer.ts` the mesh; `Glyphs.ts`):
a stolen 4.2 m saucer (the discs' hull, dented; two small Warden heads in a glass dome; 14 chasing gaudy rim lights;
three glowing hover pods underneath) joyrides along the road net (A* routes, points every 10 m, legs round the hero),
at a height of half the **cover** round it (the highest roof within 34 m over the ground, `teenHeight`, 6–19 m), so the
roofs hide it. Pranks: a parked car made a Rapier wreck (`VehicleRenderer.makeWreck`, impulse 0) held on a spring
under the saucer and dropped on a roof 5–16 m high within 80 m; a pedestrian taken over (`airborne`, as the med drones
do), tumbled up and lowered into a fountain (`furn:fountain` props within 170 m; else a street spot); a canvas glyph
quad on a facade beside a door, drawn in over 3.5 s, glowing for 10 min (`Glyphs`, at most 14). It flees the hero
within 38 m (a route away), pops up 16 m when the hero is right under it, never into a wall (over a roof it clips).
**Seen** (`seeStep`): out in the open (higher than the cover + 3 m) fills a meter in 2.4 s, a Warden scan cone
(`Discs.inCone`) three times faster, it drains slower; the first 8 s don't count. The hero's lever: each **pod**
(1.5 points; a normal punch ~0.26, a power at once; the hull passes half a hit to the nearest pod) knocked out lifts it
8 m and makes it let go; all three out, it bobs up over the roofs (cover + 22 m); open ground has no cover; hovering
discs come more often round it (`Wardens.hovers`). Watching discs never come (the Nannies don't know). Seen: a stasis
bubble, a **parent disc** (`task 'parent'`, `low`, dropping from 260 m) hangs 16 m over it, beams, `ufo_stern` rolls
over the block, the saucer is drawn up into it. Credit (`teenReward`): a pod down by the hero 25 karma + 3 rep, the
hero within 90 m 15 + 2; then cheers, news `teens` (end `hero` / `stopped` / `none` when they get away), and the
**regard** (`Wardens.regard`, saved per city and in saves: `handed`, `regard`). Left alone 7 min they zoom off home.
Police: response ceiling 2, never on foot. The saucer is a `ThreatActor` (zones hull + 3 pods) for targeting, punches
and powers. Sounds `teen_whine` (loop), `teen_zap`, `teen_giggle`, `teen_pod`, `ufo_stern`. `dev.threat.spawn('teens', { dist })`,
`dev.wardens.teens.status() / pod(i) / prank(kind) / catch() / omen(kind)`.

### Map, minimap and compass (`src/ui/map`, `src/ui/Compass.ts`)
* Full map (M) and minimap (N). Clicking the map sets the player's marker (a red pin, also on the
  minimap's edge when out of view; cleared on arrival); travel by clicking is a sandbox feature.
* Compass strip at the top: heading ticks, nearby points of interest within ~320 m (metro
  entrances, people needing help, crimes, small deeds, power cores — the map's marker layers)
  and the player's marker with its distance, pinned to the edge when behind.
* A threat incident is a red alert marker shown on the compass at any distance (`always`).
* Marker kind `zone` (a radius `r`): a dashed ring of that size on the map and minimap (the last resort's strike zone, a
  levelled district); on the compass its nearest edge — from inside, the way out — with the distance.

### Saves (`src/game/save`, `src/ui/SaveUi.ts`)
A session can be saved and continued: `game.saves` (`SaveSystem`), stored by `SaveStore`.
* **Model** (`model.ts`, pure, tested in `selftest.ts`): one versioned JSON object (`SAVE_VERSION`; `MIGRATIONS[v]`
  upgrades v → v + 1, `parseSave` sanitises every field so a partial save loads with defaults, a newer version is
  refused): city (seed, size), mode, the character (AvatarStore id, plus a created look as a fallback), the player
  (position, yaw, size incl. the admin size override, flying, health, energy, hotbar slot; whether the spot was
  underground / indoors), camera (yaw, pitch, zoom), sky (day, hour, time speed), weather (setting, wet streets, the
  schedule skip; read from `render/Weather` — a `serialize` / `restore` pair there would take over), Progress (karma,
  ranks, hotbar, cores, bonuses), reputation, justice (heat, wanted), the threat clock and its setting, the bodies of
  defeated monsters (`ThreatDirector.remains`, laid back down settled, with when they came down and the share carted
  away) and a Strider on the move (resumed at its route position and hit points; the response at most at level 4), the map
  marker, the crime / city-event settings, the city damage, and the aftermath (`SaveAftermath`, version 2: the casualty
  ledger, levelled districts, smoke still rising, cordons, memorials, the news on the screens; migrated from version 1
  with none).
* **City damage** (`CityDamage.ts`, `codec.ts`): per damaged cell the dead elements (walls, roofs, slabs — not slabs
  only hidden by an open interior), shattered windows (not windows an interior opened) and broken slab tiles as
  index runs (gap + length varints, base64); collapsed buildings (gone, or the lower top of a partial collapse) and the
  rubble mounds. Restored into loaded cells at once and into the others as they stream in (`CityStreamer.restoreElements`,
  `Destruction.restoreBuilding` shows the storey slabs through the holes). The same bookkeeping keeps collapsed
  buildings collapsed across cell eviction. A heavily damaged district (34 collapsed buildings, 27 k dead elements) is
  ~6 KB of JSON; a save is ~1.4 KB without damage, gzip-compressed in IndexedDB, plus a ~6 KB JPEG thumbnail.
  Not kept: loose / settled debris, broken props and trees, wrecked cars, road craters.
* **Not restored on purpose**: people, traffic, robots and drones (seed + clock), running crimes, small deeds, robot
  malfunctions, omens and facade fires (they end with the session); a last-resort countdown; the trapped and injured
  still waiting (the ledger settles them: looked after meanwhile), the triage tent and the cleanup crews (they come back
  as needed). Indoors the player is put on the street outside
  (interiors open on approach); an underground spot is restored exactly when the tunnel / room is there; a street or
  roof spot when the ground under it matches, else `GameMap.placeSafely` (the map's safe-spot logic).
* **Storage** (`SaveStore.ts`): IndexedDB `scale-saves` (`meta`: the list entries with name, city, mode, game day /
  time, real date, play time, karma, thumbnail; `data`: the save), one transaction per save; localStorage as the
  fallback. Every call is wrapped — a failed save never breaks the game.
* **Autosave**: every 2 min of play, on `visibilitychange` → hidden, after notable moments (a city event or a crime
  ends, karma spent; at most every 25 s), rotating over three slots (`auto-0..2`: the oldest is overwritten, so the
  previous autosave always survives). On `pagehide` / `beforeunload` a synchronous copy goes to localStorage
  (`scale.save.emergency`, ~7 ms) and is folded into IndexedDB on the next start (`recover`).
* **Loading** always starts the city fresh: Continue / Load on the start screen start it in place; loading from the
  pause menu (same or another city) reloads with `?seed&size&mode&load=<id>`. `Game.startAt` streams the city in
  around the saved spot, `Game.pendingSave` is applied before the warm-up. Loading a save writes its progress /
  reputation back to the per-city stores (`scale.progress.v1.…`, `scale.rep.v1.…`, `scale.threat.v1.…`), which still
  carry a city's progress into a new game there.
* **UI**: start screen — Continue (newest save: thumbnail, city, mode, day / time, play time) and Load game (the list:
  thumbnail, name, city, mode, day / time, real date, play time, karma; load, delete with an inline confirm). Pause
  menu — Save game (a name; the same name asks to overwrite inline), Load game, "Autosaved 12 s ago". A small
  "Saving… / Saved" chip bottom left. Admin console section "Saves"; `dev.save.now(name) | auto() | list() |
  load(id | 'latest') | get(id) | remove(id) | capture() | sizes() | status()`.

## Threads

| Thread | Work |
|---|---|
| main | render, input, player, Rapier, mesh assembly, audio |
| plan workers (pool) | macro plan, cell plans |
| mesh workers (pool) | cell geometry (LOD0/1/2), interiors |
| Actors workers (pool) | human body shapes (`@actors/human/worker`) |
| sim worker | citizens, traffic, transit |

## Directory map

```
src/core       rng, noise, math, geometry (polygons, splitting, offsetting), spatial hash
src/world      terrain, water, settings, city outline, countryside land use, weather schedule
src/plan       macro, cell, building descriptors, landmarks and their parts (pure data)
src/build      geometry builders (buildings, roads, terrain, props, interiors, underground)
src/render     renderer, sky, weather (rain, wet streets, lightning), materials, textures, post
src/stream     cell streaming, worker pool
src/destruction elements, debris, structural collapse
src/player     controller, camera, scale, flight
src/sim        citizens, traffic, transit (worker) and the client-side crowd renderer
src/future     near-future layer: delivery robots, drones, animated signage, holo kiosks
src/fauna      birds: ground groups, flocks, gulls, crows (instanced, around the camera)
src/underground metro, sewers, trains, side rooms, hidden colonies, their slimes and the deep realm (deep/)
src/humanoid   people: Actors characters (actors/), the animator, equipment, the wardrobe's outfits
src/audio      audio engine
src/ui         HUD, menu, map
src/game/street street characters: sites and cast (pure), performers, costumes, their lines
src/game/ghost  the ghost tour guide: night tours, his see-through look, his lines
src/game/aliens the Wardens: the station in the sky, discs, walkers, their schedule and what people say
```
