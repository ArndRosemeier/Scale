# City improvements and the pocket — plan

Status: **the pocket, police stations, hospitals, fire stations, shop trades and the shopping mall built** (v0.313, v0.316, v0.318, v0.321, v0.323, v0.325, v0.330, see "Built" at the end). Brief (Arnd, 2026-11-28, thread "Find what
the city still lacks"): "What is missing from a real city. I think there are still lots of things." He then asked
to look at it from the gameplay angle, and settled the points in §1. Lines marked *(default)* are Claude's picks
he has not ruled on yet.

The survey behind it (about 35 gaps in eight themes, read from the code at v0.309) is the project document "What
the city still lacks". This plan is what we build from it, and in which order.

Builds on: street crime and its loot (game/crime), small deeds (game/deeds), rescues (game/aftermath/Rescues), the
sidekick's shard (game/sidekick), people and their favours (game/people), the interior filler (interior/fill,
INTERIORS_PLAN), landmark sites (plan/landmarks), the tracker (game/story), supervillains (SUPERVILLAINS_PLAN).

## 1. Decisions

1. **Gameplay decides, not realism.** A piece of city is worth building when it gives the hero something to do,
   something to defend, a stage for the villains that exist, or a place the hero uses. Scenery alone comes last.
2. **No fire fighting.** Putting out fires would need powers made for it ("you can't punch that out"). Fires are
   off the list. A burning building as a place to pull people out of, with the fire crew doing the extinguishing,
   stays a possible later idea and is not planned.
3. **Shopping malls.** A real city has commercial centres with huge malls. The mall is the flagship of the
   commercial arc (§4).
4. **A light inventory instead of carrying things on the body.** The old way showed stolen goods in the hero's
   arms, too big for the figure, and there was no way to let go of them: the hero had to bring them back. Small
   things now go into the **pocket** (§2). The pocket is meant to serve other things too (§3).
5. **Living things stay in the arms.** A cat or an injured person cannot go in a pocket, and carrying them is the
   visible heroic part. They can always be put down with one key.

## 2. The pocket (step 1, built)

- **What it is.** A short row of icons above the energy bar, one per thing the hero has on them. Nothing is drawn
  on the hero's body. It is empty most of the time and then takes no room.
- **Looking at it.** A click or tap on an icon, or the **Pocket** key (I), shows a small card: what it is, what to
  do with it, and a **Drop** button where dropping makes sense. The Pocket key steps through the things and
  closes after the last one.
- **Dropping.** The **Drop / put down** key (X) drops the thing whose card is open. With no card open it puts down
  whoever or whatever is in the hero's arms (a rescued cat, an injured person). E no longer puts things down as a
  side effect, which used to fail next to a bench, a person or a manhole.
- **What goes in today.** Stolen goods taken off criminals (handbag, wallet, cash bag, envelope), a wallet someone
  lost, and the second shard (its old badge at the top left is gone).
- **Things left in the pocket look after themselves.** Stolen goods not brought back within ten minutes find
  their own way back: no reward, no penalty. A lost wallet's deed ends as before.
- **Not saved yet.** Everything in it today belongs to something that is not saved either (a running crime, a
  small deed) or saves itself (the shard). Saving comes with the first things the pocket owns (§3).
- **Code.** `game/pocket/Pocket.ts` is the list (pure, in the selftest). A system that hands the hero something
  calls `pocket.put({ id, icon, name, note, drop? })` and `pocket.take(id)` when it is gone; the note may be a
  function, so "where it goes" stays current. `ui/PocketHud.ts` draws it. **A new thing the hero picks up goes
  through the pocket, not into the arms**, unless it is alive.

## 3. What the pocket is for next

Each of these is a later step, in this order *(default)*, and each needs the pocket to own its items and save
them (a small table of item kinds, one save field):

1. **Evidence.** Things a crew leaves behind (a marked tool, a note, a villain's token) are picked up and handed
   in at the police station or to an officer. They add lines to the tracker and move a group's or a
   supervillain's story on.
2. **Errands.** People who like the hero already ask favours; some become "take this to …" with something to
   carry.
3. **Keys and passes.** Taken off a boss or found, they open a lair or a vault door.
4. **Food.** A roll from the bakery or a coffee restores energy. This gives shops a use and karma a small sink.
5. **Bigger hauls.** A bank's or jeweller's takings come back as several things at once.

## 4. City arcs

Three arcs, in this order. Each step is one change that merges on its own.

### Arc A: the services get homes

Ambulances, fire engines and police cars come from nowhere today; the hospital is a sealed room off the map.

1. **Police stations** *(built, v0.316)*: not one landmark but one station per neighbourhood, a handful in an
   ordinary city, each in a fitting block that is there anyway (the pattern the hospital choice already used).
   A board over the door, patrol cars at the kerb, a mark on the map. Stolen goods can be handed in at the door,
   and patrol cars answering a call leave from the nearest station. Still to come: a front desk and cells inside
   (the ground floor is plain offices today), stopped criminals driven there, evidence handed in, a jailbreak as
   a villain operation.
2. **Hospitals** *(built, v0.318)*: a few per city, each the biggest flat-roofed block of its neighbourhood, with
   a board over the door, an ambulance at the kerb and a red H on the map. The rescue drones fly the defeated
   hero to the nearest one, and the injured can be carried to its door (the triage tent's reward). Still to come:
   an emergency entrance and a real ward inside, ambulances that leave from it, visiting a bonded sidekick in
   the ward.
3. **Fire stations** *(built, v0.321)*: a few per city, in low blocks and warehouse halls, with a red board over
   the door, an engine at the kerb and an F on the map. Engines called to a burning facade or to the floating
   man leave from the nearest one, and the triage tent's ambulances from the nearest hospital. Still to come:
   real engine bays and a hose tower (needs new facade parts), crews inside.
4. The wardens' station interior follows the same pattern (known open item).

### Arc B: the mall and the shops

1. **More shop kinds inside** *(built, v0.323)*: nearly half of the general stores are now a bank (teller
   counters, vault door, advisers' desks, cash machine, safes in the back room), a jeweller (glass cases, a safe),
   a pharmacy, a bookshop or a bakery. Banks and jewellers are rare, and robbers and the heist go for them first.
   Still to come: signs outside that say which trade it is, a map mark for banks, the takings as pocket items.
2. **The shopping mall** *(built, v0.325; life in it v0.330)*: one or two per city in the commercial districts, by city
   size (none in the smallest). A landmark site with a car park in front; inside a tall concourse under a glass
   roof, a cross arcade and four smaller arcades, about thirty shop units behind shop windows on the filler.
   v0.330: a second floor of shops round galleries and a bridge over the concourse, two escalators, shoppers by
   the hour and shop staff, a bank unit, a map mark. Still to come: the mall as a stage for fights, hostage
   scenes and a monster indoors, an atrium roof that breaks, moving escalator steps.
3. **A vault job**: the boss operation that goes for the bank in the mall or on the high street, with the
   takings going through the pocket.

### Arc C: the water

1. **A working port**: container stacks, gantry cranes, quays, moored ships. A stage for smugglers (ALIENS_PLAN
   phase 3 can use it).
2. **Boats that move**: ferries and barges on the river and sea, tour boats. A ferry in trouble is the first
   "stop something huge" rescue.

### Later, not ordered

Railway and main station, construction sites with standing cranes, two-wheelers, parks with paths and ponds,
schools, night venues, petrol stations, industry beyond warehouses, the countryside's edge. See the survey.

## 5. Checks

The pocket changes the HUD, so it gets a look on the PC when a lane is free; its rules are covered by the
selftest and a headless run. Buildings and interiors of arcs A and B are checked with headless renders and plan
dumps first; new big visuals and anything touching performance get a GPU check.

## Built

- **v0.330, arc B step 2b: life in the mall.** Upstairs in `plan/mallParts.ts` (a second `fillStorey` with the
  galleries and the bridge as fixed spaces round two wells, glass rails, deck slabs, the escalators as step boxes
  with side panels and struts for handrails); people's ways and spots per floor from the design in
  `plan/mallWays.ts`; `LandmarkCrowds` mall hours (`HALL_HOURS.mall`: shoppers by the hour, clerks, the night
  porter); the bank unit in `interior/fill/mall.ts` (props `tellers`, `vaultDoor`, `cashMachine`); a shopping-bag
  badge with opening hours on the map (`GameMap`).
- **v0.325, arc B step 2: the shopping mall.** Landmark kind `mall` (`plan/landmarks`: `mallCount`, `mallDesign`,
  placed after all other landmarks so none of them moves; the site's ground is sampled on a finer grid), the
  building in `plan/mallParts.ts`, its rooms in `interior/fill/mall.ts` (the concourse and the cross arcade are
  fixed spaces, the filler divides the four blocks), `DWall.windows` in the design emitter (shop fronts), the
  car park in `siteZones` and `plan/cell.ts`.
- **v0.323, arc B step 1: shop trades.** `InteriorGen.tradeOf`, the trades' items in `interior/fill/work.ts`, four new
  pieces in `InteriorBuilder` (displayCase, safe, vaultDoor, cashMachine), `CrimeSystem.shops` marks banks and
  jewellers `rich` (Robbery), `banks()` lists real banks first (heist).
- **v0.321, arc A step 3: fire stations.** `plan/services.ts` (`pickFireStation`, `CellPlan.fire`), board, parked
  engine, `Stations.fire` and `Stations.depart` (engines and ambulances start at their stations).
- **v0.318, arc A step 2: hospitals.** `plan/services.ts` (`pickHospitalBuilding`, `CellPlan.hospital`), the board
  in `future/Signs`, the ambulance in `Game.addParked`, `Stations.hospitals`, `Defeat.findHospital`, `Rescues.admit`.
- **v0.316, arc A step 1: police stations.** `plan/services.ts` picks the building (pure, in `CellPlan.police`,
  `BuildingDesc.service`), `future/Signs` hangs the board, `Game.addParked` makes the two nearest parked cars
  patrol cars, `game/services/Stations` knows the loaded ones (map, hand-in, dispatch).
- **v0.313, step 1: the pocket.** §2 as written. Stolen goods, a lost wallet and the second shard go into the
  pocket; I looks, X drops or puts down; stolen goods left for ten minutes go back by themselves.
