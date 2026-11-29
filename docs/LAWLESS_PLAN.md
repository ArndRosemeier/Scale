# Scale — The lawless district

Arnd, 2026-11-28: "a part of the city that is basically an anarchy, where the police won't go
anymore." His decisions from the discussion:

1. **There from the start**, harder toward its centre. A new hero is placed right next to it, "to
   have something to do right away".
2. **Cleanable for good.** After that, a small chance that another district goes the same way.
3. **A wanted hero may hide there**, but the criminals still won't like them.
4. **Mostly criminals** live there.

## What it builds on

Nothing here is a new simulation. The city already has neighbourhoods with a live crime index
(`game/news/pulse.ts`), police presence that falls with that index (`policePresence`), villain
groups that hold turf block by block and gain or lose it by what the hero does
(`game/factions/Factions.ts`), a tracker and the news. The lawless district is the far end of all
that, made into a clear state: a place with a name, an edge, its own rules and a way to end it.

## The district

- **Which one.** Per seed, the roughest neighbourhood (mean crime index, a little extra for docks,
  factories and dense old housing, a seeded nudge). The zone is five to eight blocks (macro cells)
  grown compactly round that neighbourhood's worst block; a small city gets fewer, never more
  than a quarter of its land; a city with fewer than nine land blocks has none.
- **Rings.** `0` the edge blocks, `1` the blocks behind them (about a third), `2` the heart, one
  block.
- **Who rules it.** The villain group already strongest there, the street gang where nobody is.
  It holds every lawless block in the turf map (hold 0.6 / 0.75 / 0.9 by ring).
- **The start.** A new game starts in the calmest free block that shares a street with the zone,
  at its corner toward the district. That block's neighbourhood is held calm as before.

## Rules inside

| | Lawless block |
|---|---|
| Police presence | 0: no patrol cars spawn, nobody walks the beat |
| Calls | None. Nobody calls, and the hero's police radio stays quiet about it |
| Crime index | Held at 0.62 / 0.78 / 0.92 by ring, so crime gets denser toward the heart |
| A wanted hero | Units do not follow in. The wanted level runs out as if out of sight |
| Misdeeds | Karma and reputation as everywhere (people saw it), but no heat |

## Taking it back

Each block has a **grip**, 1 (theirs) to 0 (free).

- A crime the hero stops in a block takes grip off it: 0.34 / 0.25 / 0.2 by ring (a boss
  operation counts double). That is three, four and five crimes.
- A crime that comes off gives 0.08 back; left alone a half-done block regains 0.015 per game hour.
- The edge is always open. The inner ring opens when half the edge is free. The heart opens when
  every other block is free.
- At 0 a block is **free for good**: its index drops, the ruling group loses it in the turf map,
  the police come back, the news and the people talk about it, +2 reputation. The last block ends
  the district: +8 reputation and the thread closes.

A zone of seven blocks is about 25 stopped crimes.

## How the player sees it

- Walking in: a warning toast, "lawless · the police do not come here".
- The tracker (Villains tab): a thread with the district's name, how many blocks are left, and
  a map pin.
- The map's crime layer: the lawless blocks dark red and hatched, darker toward the heart, with
  a "Lawless" label.
- The few passers-by there have their own lines.

## Steps

1. **Rules, rings, start, map** (v0.314). Everything above. No new art.
2. **The look.** In two parts.
   - **2a, the streets** (v0.319): no cars drive inside (`RoadNet.noCars`), three of four
     walks into or out of it are not made (`Pedestrians.thin`). Where a street runs in from the
     border a barricade stands across it, nine metres in: burnt-out cars and walls of pallets,
     sheet iron, drums and sandbags, with a gap to walk through on one pavement and a fire drum
     behind it. Along the streets inside: burnt-out cars at the kerb or slewed across a lane, fire
     drums, tyres, pallets. Three of four street lamps are dead; at night the nearest fire drums
     borrow lights from the pool. Everything bigger than a pallet is solid. On the free side of up
     to four ways in, a patrol car with its light bar on and two barriers. A freed block loses
     its dressing and gets its lamps and traffic back. Planned by `lawless/dressing.ts` (pure,
     self-tested) from the loaded road graph, drawn by `lawless/Look.ts` in the shared vehicle
     material (no new shader); models in `props/lawless.ts`.
   - **2b, the houses** (this change): most shops inside are boarded up (a plywood sheet over
     each display window, `props/lawless.ts` `boards`), and the ruling group's tags stand either
     side of the doors of the other houses (the tags' own shared material, three merged meshes).
     Four of five parked cars inside are gone (`Game.parkedHide`), and some of those stand at the
     kerb burnt out. A freed block gets its cars, windows and clean walls back.
   - **The people** moved to step 3: crews at the fires are the crews that fight, and the
     officers at the checkpoints come with them.
3. **The fight for it.** First part (v0.326): **crews at the fires.** Members of the ruling
   group stand at six of ten fire drums near the hero (`Lawless.crews`, at most two crews at once,
   posted out of sight; they are hideout guards, `CrimeSystem.postGuards`), two or three at the
   edge, one more per ring. They square up at 16 m and fight. A crew the hero beats counts as a
   crime stopped in that block, and its drum stays empty for ten game hours.
   Second part (v0.333): **lookouts, lieutenants, the boss.** A lone lookout stands in the walking
   gap of the barricade nearest the hero (`dressing` `gates`); when it sees the hero the crews are
   warned for 150 s (one more crew at once, one more member each). An inner block is not freed
   while its lieutenant stands: its grip stops at 0.05 until the lieutenant's crew, posted at a fire
   in that block once it gives, is beaten (counts two crimes). The heart is held the same way by
   the ruling group's named boss (`Bosses`), unless the boss is in jail. Beaten leaders are saved.
   Third part (v0.334): **arms, deeds, the people round it.** Crews carry more guns and take more
   beating toward the heart (`LAWLESS.gun`, `LAWLESS.hp`). A good deed in a held block (helping
   someone up, a small deed) counts twice and loosens the grip a little, never to free it
   (`Grip.helped`). Two officers stand at each checkpoint's patrol car near the hero, watching the
   district (`lawless/Extras`). A freed block gets a repair crew for a game day where its
   barricades and fires stood; its walkers and cars were already back.
4. **Elsewhere, later.** Once the district is free: a neighbourhood whose index stays very high
   for days has a small chance to tip over, one block at first, with rumours and signs before it.
   The news follows the district's size.
   Built (v0.334): neighbourhoods count game days with a mean index at `TIP.index` or more; after
   `TIP.days` one may tip (`TIP.chance` a day, `pickTip`): a day of rumours (a news item, a tracker
   line), then its worst block falls (`ringZone`, one block, the heart held by a lieutenant, not
   the boss). Left alone it takes a block every two game days, up to four (`growPick`). Saved.
5. **The police station** (when the other thread's station exists): the nearest one as the front
   line, or an abandoned one in the heart as the last block.
   Built (v0.334): a station inside the district was already shut while its block is held
   (services/Stations); it now opens again with a tracker line when the block is freed. The station
   nearest the district is its front line (`Lawless.frontLine`): its officers hold the checkpoints,
   take the beaten boss away (`CrimeSystem.jailBossOf`: behind bars, as after an arrest) and walk
   in when the district is free.

## Code

- `src/game/lawless/zone.ts` (pure, self-tested "lawless district"): `pickZone`, `startBeside`,
  `Grip`, `rulerOf` / `ruleZone`, the numbers in `LAWLESS`.
- `src/game/lawless/Lawless.ts`: the glue, `game.city.lawless`. `heldAt(x, z)` is the one
  question the other systems ask. Saved as `cityLife.lawless`. `dev.lawless.*`, admin console
  "Lawless district".
- Asked from: `CityNews.presenceAt` (cars, beat, response), `Police` `noGo`, `Justice` `lawless`,
  `CrimeSystem` `callPolice`, `Game` (start), `MapTiles` (hatching).

## Known gaps after step 1

- (Since 2a no car drives through at all; since 2b most parked cars are gone or burnt.)
- A boarded shop that is knocked down keeps its boards until the look is next rebuilt.
- Threat responses (monsters, the army) still go in. That is meant: a giant worm is not a mugging.
- Old saves get the district, all blocks held, wherever the hero is.
