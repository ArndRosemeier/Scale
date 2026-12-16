# MetaHumans in Scale — plan

Status: **plan** (v0.336, 2026-12-15). Brief (Arnd, thread "Adopt the new Actors characters"): "Actors had MAJOR
updates ... The new actors look a lot better than our old ones." He chose: first move Scale to Actors 0.55.2 (done,
v0.335), then MetaHumans.

## 1. What Actors offers (0.42 – 0.55)

MetaHumans are Epic's MetaHuman Creator characters, loaded and animated by `@actors/three`:

- **Live characters** (`MetaHumanSet`, `MetaHuman.create(set, spec)`): 201 face sliders (22 "simple" ones a player
  understands), 29 body controls, 153 skin textures × tone × undertone, the whole groom library (79 hair, brow, beard
  and moustache styles), irises, facial expressions (blink, smile, angry, shout, ...), the ten peoples, skin patterns,
  horns and tails, Actors garments fitted to the body (gloves, helmets, robes), weapons in the hand. Every human-pack
  clip plays on them through Actors' `Retargeter` (UE joint names, like Actors' own skeleton).
- **Game bases** (`exportMetaHumanForGame`, `scripts/mh-peoples.mjs`): one glb per base on 84 joints, skin and eyes
  baked into plain glTF textures, the 22 simple face sliders and the expressions as sparse morph targets, each
  garment and groom as a glb of its own on the same joints (with a recolour rule and the body vertices it hides).
  This is what Arnd's Rust game (Solvane) uses: its player is 21 MB.

The data is Epic content: built from PrivateAssets, published as the `metahuman-data-<n>` release of Actors (334 MB
archive). Epic allows MetaHumans in any engine since June 2025, free under $1M revenue a year. Actors' rule: ship
the files only inside a built game, never in Actors' releases.

## 2. What stands in the way

1. **WebGPU.** The live `MetaHuman` draws with WebGL-only materials (`onBeforeCompile`, `ShaderMaterial`). Scale runs
   WebGPU by default. The game bases use plain glTF materials, so they would draw on WebGPU, but not through Actors'
   shared skin, hair and cloth node materials (shader count).
2. **Size.** A live character costs 8 – 14 MB plus about 20 MB of controls; the whole set is 334 MB. A game base is
   about 21 MB plus its garments. Scale has hundreds of people at once (a park crowd is 150+).
3. **Variety.** A game base has a fixed body and a baked skin tone; only the face (22 sliders) and expressions move.
   A city needs many builds and skin tones.
4. **Scale's rig.** Most of Scale's motion still poses a proxy skeleton that `RigBridge` copies onto Actors' generated
   skeleton (ACTORS_PLAN phases 2 – 4 are open). MetaHumans have a different skeleton (5 spine joints, twist joints,
   metacarpals), so the bridge needs a second mapping, or those phases come first.
5. **Hero costumes** (cape, mask, belt, emblem) are built on the generated body; on MetaHumans they would need
   Actors work too.

## 3. Proposal

MetaHumans where people are seen up close, generated humans where they are not:

- **The hero is a live MetaHuman** (one character, so size is fine): the creator gets MetaHuman's simple face and
  body sliders, skin, grooms and the Actors wardrobe.
- **People near the camera** (about 0 – 15 m: the person you talk to, the café table, the victim you help up) are
  **game bases**: a few bases per sex and build, faces from the 22 sliders, garments recoloured per person.
- **Everyone farther away** stays a generated human and the crowd baker, as now. A person crossing the near ring is
  handed over between the two in the same pose (both play the same Actors clips).

## 4. Phases

Each phase is an Actors PR (released, then vendored) plus a Scale PR, checked headless in the cloud and on Arnd's PC
(after asking him).

1. **MetaHumans on WebGPU (Actors).** Node-material versions of the MetaHuman skin (tone, undertone, tint, patterns,
   roughness floor), hair cards, eyes and teeth, in `@actors/three/webgpu`, sharing the existing skin, hair and cloth
   shaders where they can. Check: `metahuman.html?gpu=webgpu` against WebGL, pipeline count.
2. **The hero as a MetaHuman (Scale). DONE in 0.337** (Arnd, 2026-12-15: "No need for a switch. Go all in on
   metahumans"): no switch, every hero is a MetaHuman. Actors 0.56.1 added the hooks (`mh.skeleton`, `restMatrix`,
   `fittedSkeleton` + `METAHUMAN_RETARGET`, `posed()`, `setGarmentColor`). Scale: `tools/metahuman-data.mjs` fetches
   the `metahuman-data-<n>` archive at install and keeps what `MetaHuman.create` needs (Neutral, controls, face
   sliders, skins, irises, grooms, wardrobe map: 214 MB on disk, about 50 MB downloaded for one hero);
   `humanoid/metahuman/hero.ts` (`MetaActor` puts a MetaHuman behind the part of a generator character `Character`
   uses); `RigBridge` and the proxy know MetaHuman's five spine and two neck bones (other joints ride along); the
   creator (Body, Face, Skin, Hair, Eyes, Outfit). Heroes saved by the generator are converted when first built:
   build, skin tone, hair and eye colour, beard and outfit carry over; the face is a new, good-looking one.
   Learned: MetaHuman's body controls add up (Masculine −1.3 alone adds 17 cm), so `fitHeight` corrects the Height
   control until the head's top is at the wanted height; Actors' `attractiveFace` overshoots past Masculine ±0.8
   (twenty sliders at ±4: a long skull), so the face helpers get it clamped (`faceMasculine`).
   Open: no facial expressions yet (the data archive has no expressions.json: moods and blinks wait for it); hero
   costumes (capes, masks) are not on MetaHumans yet.
3. **Game bases for near people (Actors + Scale).** Actors: a `MetaHumanBase` loader for many characters from few
   bases (shared geometry and textures, face slider weights, garment and groom recolour, hidden body triangles), on
   the shared node materials; and skin tone that is not baked in (a tone and undertone per person). Bases are built in
   the cloud with `mh-peoples.mjs` (humans only, Scale's own outfits) and shipped next to the packs. Scale: near
   people swap to bases with a same-pose hand-over at the ring. Check: a busy street and the park crowd, fps against
   main, memory.
4. **Costumes and expressions.** Hero costumes on MetaHumans (Actors), facial expressions in talks, fear and fights.
5. **Clean-up.** Decide whether the generated humans stay for far people for good, or whether MetaHuman bases are baked
   into the crowd too.

## 5. Costs to watch

- **Download:** today about 310 MB of packs. The hero adds about 30 MB; each near-people base about 20 MB plus
  garments (budget: 4 – 8 bases).
- **Shaders:** no shader of its own per MetaHuman; Arnd's 0.1 s compile rule holds.
- **Frame time:** the 0.55.2 check showed per-frame garment fitting costs about 1.5 ms per person
  (`garmentShells`, off in Scale). MetaHumans wear Actors garments with the same machinery: keep it off unless a
  check shows it is needed.

## 6. Questions for Arnd

- Start with the hero (phase 2) before the near people? *(Arnd: WebGPU first, then the hero; no switch)*
- ACTORS_PLAN phases 2 – 4 (feet and hands, everything else that moves, ragdolls and first person on Actors' own
  skeleton) first, so MetaHumans don't need a second proxy mapping? *(default: no, map the proxy onto MetaHumans in
  phase 2 and keep going)*
- Fantasy peoples for MetaHumans in Scale's creator, or humans only as now? *(default: humans only)*
