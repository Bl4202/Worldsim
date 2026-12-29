# The .twc file format

How WorldSim reads projects saved by The World Crucible (TWC). Everything here is checked against a
real finished world (`Forma2.twc`: 146 countries, 891 regions, 2,217 cities).

`npm run inspect -- Forma2.twc` prints what a file holds. `npm run check-world -- Forma2.twc` builds the
game map from it and checks that it is complete and agrees with TWC.

## Wrapper

| Magic | Layout |
|---|---|
| `TWCENC02` | Chunks: u32 length (tag included), 12-byte IV, AES-256-GCM ciphertext, 16-byte tag. The chunk index as u32 is the additional authenticated data. At most 64 MiB of plaintext per chunk. |
| `TWCENC01` | One 12-byte IV, one ciphertext with its tag, no additional data. |
| anything else | A plain ZIP. |

The key is SHA-256 of `TWC_CRUCIBLE_SECRET_V1_KEY_PROTECTION`. All integers are little-endian.

## Archive

- `project.json`: settings, `calendar`, `canvasResolution`, `layers[]`
- `layers/<id>.png`, `clouds/<id>.png`: pictures, not used by the game
- `data/<id>/manifest.json`: `buffers: { name: { file, type } }`, plus `seasons` and `snapshots`
- `data/<id>/data.json`: every value that is not a typed array
- `data/<id>/*.bin`: raw typed arrays

Most entries are stored without compression. Never parse a whole `data.json`: `previewImgData`,
`previewCanvas` and `previewCtx` can hold hundreds of megabytes. `JsonPicker` takes single keys out.

## Grid and directions

- 4096 x 2048, equirectangular, row 0 at the **south** pole, column 0 at longitude -180
- Heights are in kilometres; land is above 0
- `phi = 2 pi (x + 0.5) / width`, `theta = pi (y + 0.5) / height`
- Unit vector: `(-cos(phi) sin(theta), -cos(theta), sin(phi) sin(theta))`, so +y is north

## Calendar

`{ yearLength, months: [{ name, days }], weekEnabled, weekDays, epoch: { year, dayOfYear, hour }, equinoxDay }`

`equinoxDay` is the northern spring equinox. TWC's season value is
`(dayOfYear - equinoxDay) / yearLength + 0.25`, so 0 is the northern winter solstice.

## Plates use another space

`plates[]` and `plateSeeds[]` are in a mirrored space with z up, where
`(X, Y, Z) = (sin(theta) cos(phi), sin(theta) sin(phi), cos(theta))` and theta counts from row 0.

- A point in the space above is `(-X, -Z, Y)`
- A rotation axis in the space above is `(x, z, -y)`; the extra sign comes from the mirroring
- The number on the map is the **position** in both lists. The `id` of a plate starts at 1, so it is not
  the number on the map
- TWC calls a boundary colliding when `dot(v_a - v_b, normalize(seed_b - seed_a)) > 0.01` and spreading
  below -0.01. The terrain agrees: 39% of colliding boundaries have a trench nearby, 1% of spreading ones

## Layers

| Layer | Fields |
|---|---|
| `landscape`, `erosion` | `heightMap` f32; prefer `erosion` |
| `smartTectonics` | `plateIdBuffer` i32, `landBuffer` u8, `plates[]` with `eulerPole {x,y,z}` and `angularVelocity`, `plateSeeds[]` |
| `climate` | `climateMap` 0-32, `annualTemperatureMap` °C, `annualPrecipitationMap` mm, `monthlyTemp` i16 (°C x 100), `monthlyPrecip` u16 (mm x 10), `monthlyDims {w,h}` = 720 x 360; month `m` starts at `m * w * h` |
| `average_winds` | `windU`, `windV`, `pressure` per month on a 360 x 180 grid, divided by `windScale` and `pressureScale` |
| `rivers` | `vectorData` f32, 6 per segment: x, y, flow at each end, x and y from 0 to 1; `mask` u8 at 8192 x 4096. The pieces run from source to mouth in steps of about 20 km, so the game rounds the corners off |
| `rocks` | `rockMap` 0-9 |
| `vegetation` | `formationMap` 0-14; `treeCover`, `shrubCover`, `herbCover`, `bareCover` in percent; `canopyHeight` m; `leafType` 0-4; 255 at sea |
| `soils` | `soilMap` 0-14; `fertility`, `drainage`, `soilDepth`, `wetness`; `wetlandType` 0-4; 255 at sea |
| `resources` | `pot_<key>` u8 0-100, 255 = none; `dominantMap`. Keys: iron, copper, gold, tin_tungsten, nickel_pge, diamonds, bauxite, hydrocarbons, coal, evaporites, phosphates, geothermal |
| `political_borders` | `countryMap` i32 (0 = none), `subregionMap` i32 (ids unique in the world), `countryColorIdx` i8 0-6. Country numbers can have gaps |
| `labels` | `entities[]`: `id`, `type`, `ref`, `parent`, `gen`, `custom`, `rank`, `area`, `govForm`, `culture`, `kind`, `anchor`, `orient`, `ext`, `path [start, count]` into `pathData`; `waterLabelMap`, `mountainLabelMap`, `desertLabelMap`, `continentLabelMap`. See "Names" below |
| `wealth` | `countryWealth`, `countryNatural`, `countryRank`, `countryTier`, `countryPillars` (6 each), `countryAreaKm2`, `countryCoastKm`, `countryArableShare`; the same for regions; `regionOwner`. Indexed by country or region number; -1 = none. Maps u8 0-100: `potentialMap`, `countryWealthMap`, `regionWealthMap` and one per pillar, such as `pillar_agriculture` and `pillar_habitability` |
| `cities` | `cityPos` xyz, `cityTier`, `cityCountry`, `cityScore`, `cityPixel` (grid cell), `cityNames` |

There is **no population** in a TWC project, so the game works it out.

After the player renames things in TWC, `entities` (labels) and `cityNames` (cities) are also stored on
the layer inside `project.json`. That copy wins over the one in `data.json`.

### Names

- The name to show is `custom` when the player changed it, else `gen`. TWC can put the government into the
  name of a country (when `govCountryPct` is above 0), so a name may already say "Kingdom of"
- `ref` is the country or region number for those types, and `parent` of a region is its country
- `anchor` is the unit vector of the middle, `orient` the direction of the long side in radians from east
  towards north, and `ext` the full length and width in radians
- `area` is in km². Only for countries and regions it counts cells of the size they have at the equator,
  95.5 km² each
- `waterLabelMap`, `mountainLabelMap` and `desertLabelMap` (1024 x 512) hold the **position** in `entities`
  plus 1, and 0 for none. `continentLabelMap` holds the `ref` instead

### Codes

- **Climate 0-32:** Af Am Aw As BWh BWk BSh BSk Cfa Cfb Cfc Csa Csb Csc Cwa Cwb Cwc Dfa Dfb Dfc Dfd Dwa
  Dwb Dwc Dwd Dsa Dsb Dsc Dsd ET EF Ocean SeaIce
- **Vegetation 0-14:** tropical rainforest, tropical seasonal forest, wooded savanna, grass savanna,
  temperate broadleaf, temperate mixed, Mediterranean, taiga, steppe, shrubland, semi-arid desert,
  desert, tundra, alpine, ice
- **Soils 0-14:** ferralsols, brown forest, chernozems, steppe, Mediterranean, desert, podzols, tundra,
  alpine, volcanic, vertisols, alluvial, wetland, dune sands, ice
- **Rocks 0-9:** crystalline basement, granitoids, oceanic basalt, arc volcanics, flood basalts,
  platform sediments, basin sediments, flysch, recent sediments, pelagic sediments
- **Cities:** 0 village, 1 town, 2 metropolis, 3 major, 4 capital, 5 megalopolis, 6 capital and
  megalopolis, 7 outpost
- **Wealth pillars, in order:** minerals, agriculture, access, energy, relief, habitability
- **Country government:** empire, kingdom, republic, duchy, principality, federation, sultanate,
  khanate, confederation. **Regions:** province, county, state, district, march
- **Label types:** country, region, ocean, sea, lake, continent, mountain, desert, river, forest,
  savanna, tundra, geology, wetland, resource
