# WorldSim: a HOI4 / WorldBox-style game for worlds made in The World Crucible

## Context

You want a game that loads a world made in The World Crucible (TWC) and lets you play it two ways:
- **God mode**, like WorldBox: watch every nation and interfere with wars, peace, disasters and more.
- **Game mode**, like Hearts of Iron IV: lead one nation, with tech and focus trees generated for your start date.

The WorldSim folder holds only `World.twc`, so everything gets built from scratch.

**What you decided**
- Personal use: the game reads `.twc` files directly and gets a close TWC-style look, written from scratch.
- Start dates run from about 1850 to 2050.
- God mode becomes playable first.
- God powers are realistic first. Monsters and magic come later as a pack you can switch off.
- You finish the world in TWC, so the nations come from there.

**What I found in `World.twc`:** I decrypted a scratch copy and measured it. It has terrain and 17 tectonic plates, but no countries, names, cities, climate or resources.

## Your step: finish the world in TWC

1. In TWC, press **Load** and open `World.twc`.
2. In **Simple** mode, run these in order: Rocks & Minerals → Erosion → Full Climate → Rivers → Vegetation & Soils → Borders → Names, Wealth & Cities.
3. In the Borders window, tick **"Countries cut into subregions"**, which is off by default. Keep the total near 100 countries.
4. **Save** under a new name, such as `World-full.twc`, into the WorldSim folder.

Don't use **One Click World**, because it replaces your world. If TWC struggles to load the file, tell me: 481 MB of it is a leftover preview image, and I can make you a cleaned copy.

I can build M0 (below) while you do this. M1 needs the finished file.

## Approach

**One simulation, two modes.** Your orders, the AI's orders and god powers all go through the same command queue. That lets you take over any nation from god mode, makes bugs repeatable, and leaves room for multiplayer later.

**Runs in Chrome, like TWC.** This makes TWC's look easiest to match.
- TypeScript, Vite, React, and Three.js for the globe and flat map
- The simulation runs in a Web Worker on typed arrays, so the map stays smooth
- Node.js goes inside the project (`WorldSim/.tools/node`), not system-wide

**One combat engine from the start.** M2 uses real divisions on real provinces with preset templates. Later milestones add control and depth to it, not a second engine.

**TWC's layout, reused for the game**

| TWC area | God mode | Game mode |
|---|---|---|
| Left tools | Powers for the open tab | Orders for the selected army, fleet or state |
| Top numbered tabs | Power groups, world laws, ages | Resources, focus, research, production, diplomacy |
| Right layers | Map modes, nation list | Map modes, outliner |
| Bottom sliders | Date, speed, season, projection | Same |
| "Legend" and "World Data" tabs | Legend and inspector | Same |

## From TWC world to game map

This runs once per world and is saved, so later starts take seconds.
- **States** are TWC's regions. Any country without regions gets split by the game.
- **Provinces** are cut from states at about 11,000 km² each, following rivers and ridges. Your world gets roughly 9,500, plus sea zones.
- **Terrain** comes from height, slope, vegetation, wetlands and climate. Monthly climate drives the weather.
- **Resources:** iron→steel, bauxite→aluminium, tin/tungsten→tungsten, nickel→chromium, oil and gas→oil, coal→coal, rainforest→rubber. Copper, gold and the rest feed trade and later-era goods.
- **Population, factories and victory points** come from city size, wealth and fertile land.
- **Starting politics** come from each country's TWC government form. Leader and place names are modelled on that country's own names.

## Start dates and generated trees

- Pick any year from 1850 to 2050, with bookmarks at 1850, 1885, 1914, 1936, 1950, 1985, 2010 and 2035.
- **Tech tree:** each technology family (rifles, tanks, radar, drones and so on) has a first year, a pace and a growth curve. The generator builds the nodes, costs and links around your start year, and hides systems that don't exist yet.
- **Focus tree:** built per nation from a library of branches chosen by its real situation: neighbours, missing resources, coast, culture and government. Target 60–120 focuses, including either/or paths. A checker rejects unreachable focuses and broken effects.

## Milestones

I stop after each one so you can play it before I go on.

| | You can | Main work | Done when |
|---|---|---|---|
| **M0** | Open your world on a globe or flat map | Project setup, `.twc` loader, TWC-style shell | Loaded values match the measurements under Verification |
| **M1** | Explore nations, states and cities | Map build, names, borders, map modes, inspector | Every land pixel is in one province and every province in one state; names and capitals match TWC |
| **M2** | Watch the world run itself | Clock, economy, politics, diplomacy, factions, wars, supply, peace deals, rebellions, AI, history log | A 50-year hands-off run finishes cleanly, and wars start, end and move borders |
| **M3** | **Play god mode** | All realistic powers, world laws, ages, timeline, save/load | Every power works, shows in the history log and survives save/load |
| **M4** | Lead a nation | Nation and date picker, laws, advisors, construction, production, trade, research, focus trees, decisions, events | You can play 5 years using only the game's screens, from every bookmark |
| **M5** | Fight land wars in detail | Division and tank designers, commanders, front lines, battle plans, rail supply, occupation, peace conferences | A player-led war works from justification to peace |
| **M6** | Fight at sea and in the air | Ship and plane designers, fleets, air wings, missions, convoys, invasions, paratroops | The AI uses all of it too |
| **M7** | Use the deep systems | Espionage, military industrial organisations, special projects, nukes, raids, arms market, autonomy, civil wars | Every row of the coverage table is in |
| **M8** | Play a polished game | Balance per era, tooltips, tutorial, sound, speed | Long AI runs stay balanced at every bookmark |
| **M9** | Add monsters and magic | Fantasy pack, switchable | Turning it off leaves no trace in the world |

**Time:** very roughly 1.5 hours of my working time for M0–M3 and 4–5 hours for everything, plus your play-testing.

## HOI4 coverage

| Area | Systems | Milestone |
|---|---|---|
| Politics | Political power, stability, war support, parties, elections, laws, advisors, leader traits, national spirits, decisions, missions, events, focus trees, balance of power | M2 basics, M4, M7 |
| Diplomacy | Opinion, factions (goals, rules, influence), guarantees, pacts, access, war justification, claims, world tension, embargoes, lend-lease, volunteers, licences, puppets, governments in exile, coups, peace conferences | M2 basics, M4–M7 |
| Economy | Factories, dockyards, construction, infrastructure, trade, consumer goods, coal energy, fuel, production efficiency, stockpiles, conversion | M4 |
| Research | Slots, bonuses, ahead-of-time penalty, doctrines, tank/ship/plane designers, special projects | M4–M7 |
| Land war | Templates, training, manpower, organisation, armour, combat width, tactics, weather, planning, entrenchment, commanders, army groups, special forces, officer corps, medals, supply, encirclement, occupation, resistance, capitulation | M2 basics, M5 |
| Air | Bases, wings, all missions, range, radar, aces, anti-air | M6 |
| Navy | Task forces, admirals, all missions, screening, carriers, submarines, mines, convoys, repair | M6 |
| Intelligence and weapons of mass destruction | Agency, operatives, code-breaking, nukes, missiles, raids | M7 |
| Interface | Map modes, alerts, outliner, logistics, statistics, game rules, difficulty, ironman | M3–M8 |

**Not included:** multiplayer, mod support, and HOI4's real-world history. The first two can be added later.

## God mode powers (M3)

- **Nations:** start or stop wars, force peace, spite, friendship, make or break alliances, rebellions, merge or split nations, paint borders, change leader or government, give or take resources and tech, take over a nation.
- **People:** booms, migration, plague, famine, golden age, unrest, great leaders, assassination.
- **Nature:** earthquakes and volcanoes on your world's real plate boundaries, tsunamis, hurricanes, tornadoes, floods, droughts, wildfires, blizzards, meteors, sea level, ice ages.
- **Shaping:** raise or lower land, change land cover, add or remove cities and resources. Only the touched area is rebuilt.
- **Destruction:** bombs, nukes, meteor storms, orbital strikes.
- **World laws:** switches for war, diplomacy, rebellion, expansion, disasters, population growth, tech progress and nukes, plus disaster frequency.
- **Watching:** ages that shift climate and mood, history timeline, statistics, favourites, war lines, full inspector.

## The .twc format

Terrain and plate fields are confirmed on your file. The rest comes from reading TWC's code, and M1 starts by checking it against your finished file.

- **Wrapper:** `TWCENC02`, then chunks of u32 length (including the tag), 12-byte IV, and AES-256-GCM data with a 16-byte tag. The chunk index (u32) is the authenticated extra data. Key = SHA-256 of `TWC_CRUCIBLE_SECRET_V1_KEY_PROTECTION`. Older files use `TWCENC01`: one IV, one block. All integers are little-endian.
- **Inside:** a ZIP with `project.json` (settings, calendar, `layers[]`), `layers/<id>.png`, and `data/<layer id>/` holding `manifest.json`, `data.json` and raw `.bin` arrays.
- **Grid:** 4096×2048, row 0 is the **south** pole. Unit vector = (−cosφ·sinθ, −cosθ, sinφ·sinθ), with φ = 2π(x+½)/4096 and θ = π(y+½)/2048.
- **Loader rules:** never `JSON.parse` a whole `data.json`; skip `previewImgData`, `previewCanvas` and `previewCtx`. Read by slices, because I expect the finished file to be 1.5–2 GB.

| Layer | Fields |
|---|---|
| `erosion`, else `landscape` | `heightMap` f32 in km, land > 0 |
| `smartTectonics` | `plateIdBuffer` i32, `plates[]` with `eulerPole`, `angularVelocity` |
| `climate` | `climateMap` 0–32 (Af Am Aw As BWh BWk BSh BSk Cfa Cfb Cfc Csa Csb Csc Cwa Cwb Cwc Dfa Dfb Dfc Dfd Dwa Dwb Dwc Dwd Dsa Dsb Dsc Dsd ET EF Ocean SeaIce); annual °C and mm; `monthlyTemp` ÷100, `monthlyPrecip` ÷10, size in `monthlyDims` |
| `rivers` | `vectorData` f32, 6 per segment: x, y, flow for each end, x and y in 0–1 |
| `rocks`, `vegetation`, `soils` | `rockMap` 0–9; `formationMap` 0–14; `soilMap` 0–14, `fertility`, `wetness`, `wetlandType` |
| `resources` | `pot_<key>` u8 0–100, 255 = none: iron, copper, gold, tin_tungsten, nickel_pge, diamonds, bauxite, hydrocarbons, coal, evaporites, phosphates, geothermal |
| `political_borders` | `countryMap` i32 (0 = none), `subregionMap` i32 (world-unique ids, may be null), `countryColorIdx` |
| `labels` | `entities[]`: `type`, `ref`, `parent`, name = `custom ?? gen`, `rank`, `govForm`, `culture`, `anchor` |
| `wealth` | `countryWealth`, `countryPillars` (6 each), the same for regions, `regionOwner` |
| `cities` | `cityPos` xyz, `cityNames`, `cityCountry`, `cityTier`: 0 village, 1 town, 2 metropolis, 3 major, 4 capital, 5 megalopolis, 6 both, 7 outpost |

## Files to create

- `src/import/`: `twcReader.ts` (decrypt, ZIP, manifests), `layers.ts`
- `src/mapbuild/`: `states.ts`, `provinces.ts`, `seas.ts`, `terrain.ts`, `economy.ts`
- `src/sim/`: `world.ts`, `clock.ts`, `commands.ts`, `rng.ts`, `systems/*.ts`; `src/ai/*.ts`
- `src/content/`: `eras.ts`, `techFamilies.ts`, `equipment.ts`, `focusModules.ts`, `events.ts`
- `src/gen/`: `techTree.ts`, `focusTree.ts`, `names.ts`
- `src/god/`: `powers.ts`, `disasters.ts`, `laws.ts`, `ages.ts`
- `src/render/` (globe, flat map, borders, labels, units), `src/ui/` (`shell`, `god`, `game`), `src/save/`
- `tools/` (`inspect.ts`, `headless.ts`, `bench.ts`, `makeTestWorld.ts`), `tests/`, `docs/twc-format.md`, `start.command` (double-click to play)

**To reuse:** my working scripts in `/private/tmp/claude-502/s/076492291828/scratchpad/scripts/` (`dec.swift`, `ls.py`, `man.py`, `stats.swift`). I'll port them into `src/import/` and `tools/` first, because that folder is temporary.

## Ground rules

- `World.twc` is never modified.
- No TWC code, shaders or logo, and no HOI4 or WorldBox art, text or names. The mechanics are rebuilt with original content.
- Ask TWC's author before sharing the game with anyone, because it uses their built-in key.
- I'll set up git here and commit after each milestone, leaving out the world files and tools.

## Verification

- **Loader:** read the real `World.twc` and match what I measured: 20.8% land, largest landmass 51.46 million km², 3,366 landmasses, heights −13.55 to 8.63 km, 17 plates.
- **Unit tests:** run in parallel groups, on a tiny generated world with every layer.
- **Simulation:** run several seeds at once without graphics. Check daily that nothing goes negative or gets lost, and that the same seed gives the same result.
- **Speed on your M4 with ~100 nations:** smooth 60 fps map, at least 10 game days per second in peace and 3 in a world war.
- **Real play:** drive the game in Chrome, load your world, use every new screen, and check screenshots and the error log.
- After each milestone I report what passed and what didn't, then you play it.

## Main risks

- **Size:** matching HOI4 is a lot of systems. Each one arrives working but simple, and balance improves with your play-testing.
- **Generated focus trees** won't read as well as hand-written ones. Using real neighbours, places and shortages helps.
- **TWC updates** could change the file format. The loader is kept separate and will say clearly what it can't read.

## Sources

- TWC: [terms](https://the-world-crucible.fagothey.net/legal/), [FAQ](https://the-world-crucible.fagothey.net/faq/), [features](https://the-world-crucible.fagothey.net/features/)
- WorldBox: [Powers](https://the-official-worldbox-wiki.fandom.com/wiki/Powers), [World Laws](https://the-official-worldbox-wiki.fandom.com/wiki/World_Laws), [Disasters](https://the-official-worldbox-wiki.fandom.com/wiki/Disasters), [Ages](https://the-official-worldbox-wiki.fandom.com/wiki/Ages)
- HOI4: [coal and energy](https://admin-forum.paradoxplaza.com/forum/developer-diary/dev-corner-thermodynamics.1803015), [faction rework](https://admin-forum.paradoxplaza.com/forum/developer-diary/developer-corner-reinventing-faction-dynamics-part-1.1760453). HOI4's wiki blocks automated reading, so the rest of the coverage table is from my own knowledge of the game.
