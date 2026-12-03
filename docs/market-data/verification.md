# Independent verification of the consolidated market database (2026-12-03)

Verifier: independent QC (did not build the database). Branch `feature/market-data-quality` at `392e388`, data date 2026-12-03
(`latest.json` `_meta.date`). Node 22.23, Python 3.13. No product code was changed; only tests and these reports were added.

**Licence boundary of this report.** It contains official values (Eurostat, ECB, World Bank) and percentage differences / rank
correlations only. No Numbeo, ICSC or OECD absolute value is reproduced. The full old-vs-new table with Numbeo, ICSC and OECD values
is kept privately outside the repository (verifier scratch `verify/old-vs-new-full.csv|.md`).

## Summary

| area | result |
| --- | --- |
| Independent recomputation (Python, exact fractions, raw source files only) | **426 / 426 checks equal**, to the cent: 90 rent values (30 cities × 1/2/3 bedrooms), 63 cities × 5 household budgets = 315, 5 baseline numbers, 16 household-scale checks |
| Schema / traceability / identification / currency / units / null-not-0 / licence (data files) | 33 862 checks, 0 failures (`market_checks.py`) |
| Update guards (anomaly injection, coverage drop, incomplete data, determinism) | 15 checks, 0 failures; 1 known gap (D5) |
| Online / offline parity (Worker with KV seeded from the live layer vs offline HTML, 10 real cities) | identical (values, confidences, sources, full object except `cache`) |
| Normative formulas | `compute_golden.py` 113 cases / 644 checks, 0 failures; `npm test` 305 tests: 303 pass, 0 fail, 2 todo (known defect D1); build + `test:e2e` 44 / 44 pass |
| Does NEW agree better with independent references than OLD? | **Within the EU: yes for living cost** (ICP ρ 0.86 → 0.93, OECD 0.84 → 0.92). **Outside the EU: no, worse** (ICP 0.89 → 0.56, ICSC PAI 0.77 → 0.48). **Rent: no evidence of improvement** (national housing PLIs agree worse, city-level ICSC housing proxy slightly better, none significant except OECD 3br worse). |
| Defects | 2 high (D1 incompatibility guard bypassed for 6 cities; D2 Numbeo values in new public docs), 2 medium (D3 circular "high" confidence, D4 outside-EU level), 6 low |

## 1. Independent recomputation (`tests/independent/market_recompute.py`)

Re-implemented from `methodology.md` §2–§4 and `methodology.json` without importing project code. Inputs: `sources/eurostat-prc_colc_rents`,
`eurostat-hicp`, `ecb-exr`, `eurostat-prc_colc_tot`, `eurostat-prc_colc_ext`, `eurostat-hbs`, `eurostat-ppp`, `normative-data.json` (funding currency, ISO-2).
Arithmetic in `fractions.Fraction`, ROUND_HALF_UP to the cent (cross-checked with `decimal`).

- **Rent** `rent_nbr` = newest exact EARS survey Y (≤ 2 years old) × HICP CP041(latest month ≤ date) / CP041(Y-06). Non-euro countries:
  EUR → national currency at ECB monthly average Y-07 → CP041 ratio → EUR at the ECB monthly average of the HICP month. Not indexed
  when the country's CP041 has no month after the survey (GB: series ends 2020-11). USD-funded locations × latest ECB daily USD rate.
- **Living cost** `budget_ex_rent_hh` = 21 942 PPS × (1000 − 110 − 184 − 1 − 59)/1000 × 1.16175 / 12 × HICP_BE(CC month)/mean(HICP_BE 2020)
  × CC_ex_rent/100 [× ECB USD monthly average of the CC month] × household factor; computed only when the newest CC is an exact match.
- Documented baseline numbers reproduced: 14 175 PPS, 1 372 EUR/month (2020), mean HICP_BE 2020 = 108.23, Brussels 1 adult = 1 763.48 EUR.

| city | path | rent 1/2/3br (latest.json = recomputed) | living 1a / 2a / 1a1c / 2a1c / 2a2c |
| --- | --- | --- | --- |
| AT-VIENNA | euro, CC EU | 1326.15 / 1697.47 / 2334.02 EUR | 1756.43 / 2933.23 / 2476.56 / 3653.37 / 4373.50 EUR |
| BE-BRUSSELS | euro, CC = 100 | 1204.17 / 1518.31 / 1832.44 EUR | 1763.48 / 2945.01 / 2486.51 / 3668.04 / 4391.07 EUR |
| PL-WARSAW | **non-euro**: 840 EUR × 4.25414782609 (PLN, 2025-07) × 181.94/173.11 ÷ 4.38126818182 (2026-10) | 857.23 / 1326.67 / 1887.95 EUR | 1338.48 / 2235.26 / 1887.26 / 2784.04 / 3332.82 EUR |
| SE-STOCKHOLM | non-euro (SEK) | 2181.13 / 2752.38 / 3323.63 EUR | 1885.16 / 3148.22 / 2658.08 / 3921.13 / 4694.05 EUR |
| TR-ANKARA | non-euro (TRY; CP041 × 1.6570) ; CC ext | 856.93 / 1081.70 / 1376.71 EUR | 1139.21 / 1902.48 / 1606.28 / 2369.55 / 2836.63 EUR |
| GR-ATHENS | euro | 1253.70 / 1635.25 / 2507.39 EUR | 1495.43 / 2497.37 / 2108.56 / 3110.50 / 3723.62 EUR |
| US-WASHINGTON | USD, CC ext × ECB USD 2026-07 (1.14174782609) | — (no official rent) | 2253.05 / 3762.59 / 3176.80 / 4686.34 / 5610.09 USD |
| JP-TOKYO | USD, CC ext | — | 1487.94 / 2484.86 / 2097.99 / 3094.91 / 3704.97 USD |
| AZ-BAKU | USD, CC ext | — | 2067.81 / 3453.25 / 2915.62 / 4301.05 / 5148.85 USD (rejected at runtime as incompatible) |
| + all other cities | | 90 / 90 equal | 63 / 63 cities equal |

Georgia-free check: no `GE-*` location exists in `latest.json`/`runtime.json` (the home country is not a duty station).

**Household scale** (`eurostat-hbs/2020.json`): with the 24 EU countries in the file, mean expenditure ex CP041+CP042 relative to one adult
gives medians **1.666** (2 adults), **2.405** (2 adults + children), **1.551** (1 adult + children); ranges 1.443–2.024 and 2.014–3.067;
EU27 household sizes 3.8 / 2.5 → weights 0.67 and 0.41; all compositions (1.00 … 2.90) reproduced. All match the documentation.
Sensitivity (not defects in arithmetic, see D7): using the same exclusions as the budget (also CP10 education and CP125 insurance) gives
weights 0.653 / 0.36 and a 2+2 factor of **2.37** instead of 2.49; dropping CZ and MT (no imputed rent) and CY/FR/MT (2015 data rolled
forward) gives 2.44.

## 2. Deep comparison: OLD (live site 2026-12-01) vs NEW (runtime merge) vs independent references

OLD = `src/data/market-live-snapshot.json` (what the calculator showed: Numbeo centre rents, Numbeo budget, 37/80 budgets estimated from
an index). NEW = `buildMarketData` through `createOfflineMarket` exactly as `src/ui/main.js` wires it (clock 2026-12-03); living cost =
`householdBudget` (1 adult; 2 adults + 2 children). References not used by the consolidation: World Bank ICP 2021 category PLIs
(`worldbank-icp`, national, 2021), ICSC RPI ex-housing (2026-08, city, UN staff basket, New York = 100) and PAI (2026-11), OECD comparative
price levels (2026-10 monthly HFCE; 2024 housing PLI; fetched to scratch only), Kazakhstan BNS rent per m² (Astana).

### 2.1 Focus cities (official values and % change only; "Numbeo" = runtime value, not shown)

Δ = NEW / OLD − 1. H/M/L/I = confidence. EARS = Eurostat rent survey (indexed); CC-EU / CC-ext = Eurostat correction coefficient path.
ICP/RPI/PAI = independent reference available.

| city | cur | rent 1br new (conf) | Δ1br vs old | rent 3br new (conf) | Δ3br | living 1 adult new (conf) | Δ1a | 2+2 new | Δ2+2 | ICP | RPI | PAI |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| GB-LONDON | EUR | 2350.00 EARS (H) | -11% | 4100.00 EARS (H) | -11% | 1759.95 CC-ext (M) | +36% | 4382.28 | -4% | ✓ | ✓ | ✓ |
| FR-PARIS | EUR | 1579.39 EARS (H) | +9% | 3311.62 EARS (H) | +2% | 1705.29 CC-EU (H) | +62% | 4246.17 | +12% | ✓ | ✓ | ✓ |
| DE-BERLIN | EUR | 1388.08 EARS (H) | +6% | 2313.47 EARS (H) | -6% | 1657.67 CC-EU (H) | +58% | 4127.60 | +14% | ✓ | — | ✓ |
| AT-VIENNA | EUR | 1326.15 EARS (H) | +12% | 2334.02 EARS (H) | +0% | 1756.43 CC-EU (H) | +71% | 4373.51 | +21% | ✓ | ✓ | ✓ |
| BE-BRUSSELS | EUR | 1204.17 EARS (H) | -3% | 1832.44 EARS (H) | -23% | 1763.48 CC-EU (H) | +68% | 4391.07 | +18% | ✓ | ✓ | ✓ |
| IT-ROME | EUR | 1358.99 EARS (H) | +12% | 2299.82 EARS (H) | -4% | 1507.78 CC-EU (H) | +79% | 3754.37 | +25% | ✓ | ✓ | ✓ |
| ES-MADRID | EUR | 1342.45 EARS (H) | -5% | 2478.37 EARS (H) | -8% | 1477.80 CC-EU (H) | +81% | 3679.72 | +25% | ✓ | ✓ | ✓ |
| PL-WARSAW | EUR | 857.23 EARS (H) | -16% | 1887.95 EARS (H) | -1% | 1338.48 CC-EU (H) | +70% | 3332.82 | +26% | ✓ | ✓ | ✓ |
| US-WASHINGTON | USD | Numbeo (M) | +0% | Numbeo (M) | +0% | 2253.05 CC-ext (M) | +46% | 5610.09 | +2% | ✓ | ✓ | ✓ |
| US-NEW-YORK | USD | Numbeo (M) | +0% | Numbeo (M) | +0% | 2361.78 CC-ext (M) | +41% | 5880.83 | -1% | ✓ | — | ✓ |
| TR-ISTANBUL | EUR | Numbeo (M) | +0% | Numbeo (M) | +0% | N×1.71 (L) | +71% | N×1.71×2.49 | +15% | ✓ | — | ✓ |
| TR-ANKARA | EUR | 856.93 EARS (H) | +28% | 1376.71 EARS (H) | +30% | 1139.21 CC-ext (M) | +85% | 2836.63 | +26% | ✓ | ✓ | ✓ |
| AZ-BAKU | USD | Numbeo (M) | +0% | Numbeo (M) | +0% | — official 2067.81 rejected (I) | — | — | — | ✓ | ✓ | ✓ |
| AM-YEREVAN | USD | Numbeo (L) | +0% | Numbeo (M) | +0% | 2442.31 CC-ext (M) | +235% | 6081.35 | +135% | ✓ | ✓ | ✓ |
| AE-ABU-DHABI | USD | Numbeo (M) | +0% | Numbeo (M) | +0% | 2307.41 CC-ext (M) | +150% | 5745.45 | +75% | ✓ | ✓ | ✓ |
| JP-TOKYO | USD | Numbeo (M) | +0% | Numbeo (M) | +0% | 1487.94 CC-ext (M) | +64% | 3704.97 | +15% | ✓ | ✓ | ✓ |
| CN-BEIJING | USD | Numbeo (M) | +0% | Numbeo (M) | +0% | 1987.27 CC-ext (M) | +213% | 4948.30 | +120% | ✓ | ✓ | ✓ |
| KR-SEOUL | USD | Numbeo (L) | +0% | Numbeo (L) | +0% | 1445.66 CC-ext (M) | +34% | 3599.69 | -6% | ✓ | ✓ | ✓ |
| IN-NEW-DELHI | USD | Numbeo (L) | +0% | Numbeo (L) | +0% | 1447.67 CC-ext (M) | +292% | 3604.70 | +174% | ✓ | ✓ | ✓ |
| KZ-ASTANA | USD | Numbeo (M) | +0% | Numbeo (M) | +0% | 2051.71 CC-ext (M) | +274% | 5108.76 | +162% | ✓ | ✓ | ✓ |
| AZ-GANJA | USD | Numbeo (L) | +0% | Numbeo (L) | +0% | N×1.71 (I) | — | — | — | ✓ | — | ✓ |
| TR-TRABZON | EUR | — | — | Numbeo (L) | -1% | N×1.71 (I) | — | — | — | ✓ | — | — |
| TM-ASHGABAT | USD | Numbeo (M) | +0% | Numbeo (M) | +0% | 3134.94 CC-ext (M) | — | 7806.00 | — | — | ✓ | ✓ |
| CU-HAVANA | USD | Numbeo (M) | +0% | Numbeo (M) | +0% | 3553.74 CC-ext (M) | +462% | 8848.81 | +294% | — | ✓ | ✓ |
| IR-TEHRAN | USD | Numbeo (M) | +0% | Numbeo (L) | +0% | 2493.05 CC-ext (M) | +548% | 6207.69 | +354% | — | ✓ | ✓ |
| MD-CHISINAU | EUR | Numbeo (M) | +0% | Numbeo (M) | +0% | 1839.31 CC-ext (L) | +195% | 4579.88 | +115% | ✓ | ✓ | ✓ |

### 2.2 Coverage, confidence, staleness

| | OLD | NEW |
| --- | --- | --- |
| rent 1br / 3br with a value | 79 / 80 (all Numbeo, no confidence) | 79 / 80 (30 Eurostat EARS, rest Numbeo) |
| living cost 1 adult with a value | 79 (42 Numbeo, 37 index-estimated) | 75 shown: 25 CC-EU, 37 CC-ext, 13 Numbeo × 1.71 (low); 5 insufficient (4 capital data, Baku incompatible) |
| confidence rent 1br | — | high 24, medium 42, low 11, insufficient 2, none 1 |
| confidence rent 3br | — | high 24, medium 38, low 16, insufficient 2 |
| confidence living 1a | — | high 25, medium 36, low 14, insufficient 5 |
| stale flags | none (no mechanism) | cc_total 1, gas_kwh 2 (rent/living 0) |
| inter-source agreement (quality-report) | — | Eurostat 1br vs Numbeo centre: n = 30, median +9.5 %, 24 within 35 %; living official vs Numbeo × 1.71: n = 32, median +0.6 %, 30 within 35 % (circular, see D3) |

Changes OLD → NEW where NEW is official: rent 1br median **+8.2 %** (IQR −0.8 … +28.3; Warsaw −16 % … Athens +92 %), rent 3br +8.4 %
(Brussels −23 % … Zagreb +125 %); living 1 adult median **+81 %** (IQR +66 … +144; Seoul +34 % … Tehran +548 %), 2 adults + 2 children
median **+26 %** (IQR +17 … +71; Seoul −6 % … Tehran +354 %). The family/single ratio fell from ≈ 3.6 (Numbeo, almost linear) to 2.49 (HBS scale).

### 2.3 Rank agreement with independent references (Spearman ρ, same cities for OLD and NEW; values converted to EUR at one ECB rate)

Living cost, 1 adult:

| reference (level, year) | subset | n | ρ OLD | ρ NEW | 95 % bootstrap CI of ρNEW − ρOLD |
| --- | --- | ---: | ---: | ---: | --- |
| ICP household consumption ex housing PLI (national, 2021) | all | 71 | 0.930 | **0.606** | −0.53 … −0.16 |
| | EU cities (CC-EU) | 25 | 0.862 | **0.930** | |
| | outside EU (CC-ext) | 33 | 0.891 | **0.560** | |
| OECD HFCE comparative price level (national, 2026-10) | all | 45 | 0.913 | 0.904 | −0.07 … +0.05 |
| | EU / outside EU | 21 / 12 | 0.839 / 0.870 | 0.924 / 0.912 | |
| ICSC RPI ex-housing (city, 2026-08) | all | 55 | 0.331 | 0.438 | −0.20 … +0.38 |
| | without ICSC-flagged rows | 51 | 0.439 | 0.443 | −0.26 … +0.27 |
| | EU / outside EU | 23 / 31 | 0.097 / 0.527 | 0.058 / 0.470 | |
| ICSC PAI relative to New York (2026-11) | all | 71 | 0.614 | 0.546 | −0.32 … +0.16 |
| | EU / outside EU | 25 / 36 | 0.595 / 0.771 | 0.505 / 0.481 | |

Dispersion (p90/p10 across 71 cities): OLD 2.55, NEW **1.68**, ICP 2.98 — the NEW living cost compresses international differences
(cheap countries become much dearer: New Delhi +292 %, Astana +274 %, Beijing +213 %).

Rent (only the 30 Eurostat cities change; elsewhere OLD = NEW):

| reference | bedrooms | n | ρ OLD | ρ NEW | 95 % CI of difference |
| --- | --- | ---: | ---: | ---: | --- |
| ICP housing + utilities PLI (national, 2021) | 1br / 3br | 30 | 0.857 / 0.868 | 0.760 / 0.712 | −0.27…+0.04 / −0.40…+0.01 |
| OECD housing PLI (national, 2024) | 1br / 3br | 30 | 0.839 / 0.861 | 0.712 / 0.654 | −0.30…+0.02 / **−0.49…−0.006** |
| ICSC RPI total (city) | 1br / 3br | 27 | 0.512 / 0.500 | 0.455 / 0.443 | n.s. |
| ICSC implied housing relativity, (RPI − 0.75·RPI_ex)/0.25 (city) | 1br / 3br | 27 | 0.444 / 0.460 | 0.509 / 0.533 | −0.14…+0.27 / −0.12…+0.30 |

Astana (local evidence, BNS 2026-10, 6 352 KZT/m²): the runtime Numbeo centre rents (unchanged OLD → NEW) correspond, at the BNS city
average and the WDI 2025 KZT/USD rate, to dwelling sizes inside plausible bands (1br 40–60 m², 3br 80–100 m²), i.e. consistent with BNS;
BNS shows rents +14.4 % since 2025-12, so a mid-2026 Numbeo copy is probably somewhat low. NEW only adds `rent_per_m2` as information.

### 2.4 Interpretation (what is and is not shown)

- **Living cost, EU (25 cities): improved.** The CC-EU ranking agrees better with both national references (ICP, OECD 2026), and the level
  is now tied to an official expenditure survey rather than Numbeo's minimal basket. Caveat: ICP/OECD for EU countries come from the same
  Eurostat-OECD PPP infrastructure as the CC (partly non-independent), and both are national, not city-level.
- **Living cost, outside the EU (37 cities): not improved; on the most independent reference it is clearly worse.** The prc_colc_ext CC
  is an expatriate EU-official basket at the official exchange rate (housing excluded). It compresses international differences and imports
  multiple-exchange-rate distortions (Havana, Tehran, Ashgabat). The only reference that improves slightly (ICSC RPI) is itself an expatriate
  UN basket **and partly the input of prc_colc_ext** (Eurostat uses ICSC price surveys for many non-EU stations), so it cannot confirm
  the improvement; on ICSC rows without footnotes the change is nil (0.439 → 0.443). ICP is 2021 and national (weak for 2026 FX moves:
  TRY, EGP, ARS), but OECD 2026 (n = 12 non-EU OECD) shows no gain either. Whether an expatriate basket is the *intended* target
  ("what a diplomat spends") is a policy choice; it is not demonstrated by the data to be "more accurate".
- **Rent: no demonstrated improvement.** Against national housing PLIs the EARS values agree worse (OECD 3br significantly), against a
  city-level expatriate housing proxy slightly better (not significant). National PLIs include owners' imputed rent and utilities and
  cannot see capital-city premiums, so they are weak references for an expat-standard dwelling. EARS is a better-defined target dwelling
  (unfurnished, good-to-very-good, agency survey), which is a methodological advantage, not a measured accuracy gain.
- Independent references are weak: ICP is national and 2021; ICSC is compressed toward New York (p90/p10 = 1.17) and licence-restricted;
  OECD covers only 45 of 80 locations; local rent evidence exists only for Astana.

## 3. Tests added (all runnable; results 2026-12-03)

| file | what | result |
| --- | --- | --- |
| `tests/independent/market_recompute.py` (`python3 -I`) | recomputation of rent and living cost for every city + household-scale derivation | 426 checks, 0 failures |
| `tests/independent/market_checks.py` | `validate.mjs --sources`; traceability to raw files (sourceId, value, period, url) and `redistributionAllowed = true`; exact matches belong to this location, exact observations unique, `sourceGeo` names the city; capital data flagged `fallback`/`fallbackFrom`; ECB values identical to the ECB file, fx = latest daily; one unit per metric; money in funding currency unless `not_converted`; no 0, null ⇔ insufficient; no Numbeo/ICSC/OECD in latest/runtime, no ICSC/OECD files in the repo, numbeo-audit values stripped, quality report % only; runtime ⊂ latest | 33 862 checks, 0 failures |
| `tests/independent/market_guards.py` | black-box `consolidate.mjs --sources-dir --out-dir` on temp copies: determinism; Vienna 1br ×100 → excluded + listed implausible; ×1.8 → kept, confidence low + history + year-over-year warnings; USD series ×100 → refused (exit 2), latest.json untouched; prc_colc_ext removed → refused (coverage/location drop); all-null and "0" → no value; Brussels CC ×3 → budget flagged low | 15 checks, 0 failures; known gap: the CC itself stays medium (D5) |
| `tests/data/market-independent-parity.test.js` | Worker `/api/market` with KV seeded from the live Numbeo layer vs offline HTML, 10 real cities | 2 / 2 pass |
| `tests/data/market-independent-methodology.test.js` | Numbeo-only living cost ≤ low, capital → insufficient; Eurostat rent always recommended; **todo**: methodology §3 incompatibility for every Numbeo basis; Tehran/Havana insufficient | 2 pass, 2 todo (fail as expected → D1) |
| existing | `compute_golden.py`; `npm test`; `npm run build` + `npm run test:e2e` | 113 cases / 644 checks OK; 303 pass + 2 todo of 305; 44 / 44 pass |

## 4. Defects

| id | severity | where | finding | suggested fix |
| --- | --- | --- | --- | --- |
| D1 | **high** | `src/providers/market-db.js:198`, `:213` | The "> 100 % apart → insufficient" rule (methodology.md:43) runs only when the Numbeo budget is Numbeo's own (`bKind === 'own'`). For index-estimated or missing Numbeo budgets the official CC-ext value is kept at **medium** with only a `numbeo_not_compared` warning. 31 of 38 outside-EU budgets have no cross-check at all. Result: official / (Numbeo × 1.71) = 3.79 Tehran (2493.05 USD), 3.29 Havana (3553.74 USD), 2.29 New Delhi, 2.19 Astana, 2.04 Brasília shown as medium; Ashgabat (no Numbeo budget, dual exchange rate) 3134.94 USD medium. Tehran and Havana are the methodology's own examples of incompatible sources. For a family of four the deduction differs from the old one by up to +6 600 USD/month. | Compare with index-estimated Numbeo too (it is the only cross-check) or cap uncompared CC-ext budgets at low; mark known multiple-rate regimes (CU, IR, TM, …) insufficient. |
| D2 | **high** (licence) | `docs/market-data/eurostat.md:160-193` (Numbeo centre/outside 1br for 30 cities), `:196`, `:209`, `:217-282` (Numbeo cost-of-living index per city); `docs/market-data/numbeo-and-local.md:260-261` (Astana KZT rents, Addis Ababa 3-bed centre and range) | New files on this branch publish Numbeo absolute values, contrary to contract §0.5 / methodology §1.5 ("no new public Numbeo file"). | Replace with % differences (as quality-report.json does) before pushing/merging; keep values in private notes. |
| D3 | medium | `methodology.json` `livingExRent.calibrationFactor`; `market-db.js:199-208` | Circular cross-check: 1.71 is the median official/Numbeo ratio of the same 32 cities that are then tested for agreement → 30/32 "agree" (median +0.6 %) by construction, and 25 EU budgets become **high** on one official source plus a rescaled crowd value. Only the relative (rank) information is independent. | Out-of-sample factor (leave-one-out) or a rank/ratio-dispersion test; otherwise cap at medium. |
| D4 | medium (method) | `methodology.md` §3 step 4; `consolidate.mjs:277-312` | Outside-EU living cost from prc_colc_ext (expat basket, official FX, housing excluded) disagrees with national price levels (ICP ρ 0.89 → 0.56) and compresses dispersion (p90/p10 1.68 vs 2.98); presented as medium without cross-check. | State it as an "expatriate-basket" level; confidence ≤ low unless cross-checked; consider ICP/WDI as an additional official cross-check (it is already redistributable in the repo). |
| D5 | low | `scripts/market/consolidate.mjs:362` | No plausibility/history rule for `cc_total`, `cc_ex_rent` (and other pass-through metrics): Brussels CC × 3 stays medium without warning (the derived budget is flagged). | Add a history rule for indices. |
| D6 | low | `consolidate.mjs:299` vs `market-db.js:233`, `:335` | `budget_ex_rent_2a2c` in latest.json = round(v × 2.49); runtime/UI = round(round(v) × 2.49) → 40 of 62 cities differ by 0.01. | Use one rounding path (e.g. runtime reads the stored composition). |
| D7 | low | `methodology.json` householdScale.derivation vs `consolidate.mjs:181` | Scale derived ex CP041+CP042 but applied to a budget also ex CP10+CP125 (2+2: 2.37 vs 2.49, −4.7 %); derivation includes CZ/MT (CP042 = 0) and CY/FR/MT (2015 data) (2.44 without). | Derive with the same exclusions; document sensitivity. |
| D8 | low (docs) | `methodology.md:20`, `methodology.json:64`; `methodology.md:43`; `docs/providers.md:107`; test title `tests/providers/market-consolidate.test.js:61` | "+1.3 %" is the raw 2025 survey vs Numbeo; the indexed recommended value is +9.5 % (quality-report). "Chisinau 2.95×" is listed as incompatible, but the implemented calibrated rule gives 73 % → low. providers.md and the test title say non-euro rents are not indexed; the code indexes them in national currency (PL, SE, CZ, HU, RO, TR, NO, CH …). | Update texts. |
| D9 | low | `consolidate.mjs:281-291` | Living cost is aged only to the CC reference month (HICP_BE 2026-07; BE HICP +3.1 % to 2026-10) and USD budgets use the July 2026 USD average, while rents are aged to 2026-10 and converted at the 2026-12-02 rate. | Label living cost "as of 2026-07" or age it with HICP_BE to the latest month. |
| D10 | low | `.github/workflows/market-data.yml` ("Open a pull request", `if: always()`) | A PR is opened even when the test step failed; the PR body does not say so. The new independent checks are not run in CI. | Put the test outcome in the PR title/body; add `market_recompute.py`, `market_checks.py`, `market_guards.py`. |

Info (not defects): London rent is not indexed (GB HICP ends 2020-11) but still high (Numbeo within 11 %); Eurostat rents for Athens
(+92 % vs Numbeo), Zagreb, Riga, Stockholm differ strongly from Numbeo centre and are correctly downgraded to low/medium;
`numbeo-audit/2026-12-02.json` has no absolute values but keeps Numbeo metadata (contributors, update dates).

## 5. Remaining limitations

- Independent references are national (ICP 2021, OECD), compressed (ICSC) or single-city (BNS Astana); no independent city-level
  rent survey exists for 49 of 80 locations, where NEW = OLD (Numbeo). No reference can validate the *level* of the living cost —
  only ranks; the level is a methodological choice (HBS average spending vs Numbeo's minimal basket).
- ICSC and OECD were used only in the verifier's scratch space; ICSC and prc_colc_ext are not independent outside the EU.
- Spearman CIs are bootstrap over cities (2 000 resamples); with n ≈ 25–35 per subset, differences below ≈ 0.2 are not detectable.
- Parity was tested with the frozen live layer and synthetic KV timing; the real Cloudflare runtime (workerd) was not exercised here.
- Recomputation trusts the normalized source files; it did not re-download Eurostat/ECB (the source files' URLs and values were spot-checked only through traceability).
