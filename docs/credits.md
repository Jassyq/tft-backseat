# Credits and data permissions

## MetaTFT
- Jason (repo owner) reports he has permission from MetaTFT to use their public comp data for
  this project, and told Claude Code on 2026-12-04: "you may use metatft data".
- **The written terms of that permission have not been recorded.** Until they are added here,
  this project assumes the safest reading: credit MetaTFT wherever their data is shown (the app
  and the project page, with a link to https://www.metatft.com), collect at low volume by reading
  public comp pages, and keep the source patch, rank filter and collection date in the data.
- MetaTFT's terms (section 6.1) say site data is MetaTFT's property. If the permission does not
  cover committing the JSON to a public repo, remove `data/metatft/` from git and ship only
  what the permission allows. TODO(Jason): paste the permission text here.

- Augment tiers (`data/metatft/augment_tiers.json`) were read once on 2026-12-05 from the Table view of
  https://www.metatft.com/augments, a tier list maintained by the MetaTFT Esports Team. It is an expert opinion
  with no sample sizes, and the app says so wherever a tier is shown. 15 names on it are not in the static
  Set 19 data and 3 repeated "Blind Box" rows cannot be told apart, so those get no tier
  (`data/processed/augment_tiers.json` lists them).

## Riot Games
TFT Backseat isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot
Games or anyone officially involved in producing or managing Riot Games properties. Riot Games,
and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

Match data comes from the Riot Games API (development key, ranked TFT, Set 19). Static set data
comes from Riot's Data Dragon; recipes from Community Dragon.

## Set 19 static data (data/static/set19.json)
Ids, names, costs and augment descriptions: Riot Data Dragon. Trait membership, breakpoints,
item recipes and augment tiers: [TFT Flow](https://tftflow.com) public Set 19 pages (read once,
54 pages, cached, 1.5 s apart). Augment tiers also spot-checked against
[tftactics.gg](https://tftactics.gg/db/augments). Breakpoints are validated against Riot match
data. If TFT Flow asks for removal or attribution changes, regenerate from another source.

## Set 19 constants (data/constants.json)
Shop odds, pool sizes and XP costs were cross-checked on 2026-12-04 against TFT Flow, TFT
Academy, TFT Analytics and the League of Legends Wiki; patch 19.1 changes via Rift Daily.
Re-verified later the same day with more guides (TFTips, Esports Tales, LUM.GG, TFT Ninja, TFT School, TFT Sense,
Noxu, Tapin) and Riot's patch 14.1 notes. Each value lists its sources, a `verified` flag and the basis for it.

## Rules sources (`data/rules.yaml`)

Levelling and rolling guidance paraphrased from published guides, each rule citing its source:
LUM.GG (https://lum.gg/tft/guides/leveling-and-rolling) and TFTSense
(https://tftsense.gg/study-hall/tft-leveling-guide/, https://tftsense.gg/study-hall/tft-fast-8-guide/).
Both were written for Set 18; rules are marked `verified: false` until confirmed on Set 19.
