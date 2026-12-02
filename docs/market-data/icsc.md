# ICSC (UN International Civil Service Commission): cost-of-living data

Researcher notes for the market-data base (see `contract.md`). Retrieved 2026-12-02 with `curl` from icsc.un.org.

**Georgian summary (მოკლედ):** ICSC-ის Post Adjustment Index (PAI, ყოველთვიური XML) და Retail Price Index (RPI, ორ თვეში ერთხელ, xlsx/PDF) საჯაროდ და ავტომატურად იტვირთება. RPID და ცხოვრების ღირებულების კვლევების მონაცემები login-ის მიღმაა (დახურულია). საიტის გამოყენების პირობები კრძალავს გავრცელებას და წარმოებული ნაშრომის შექმნას, ამიტომ **`redistributionAllowed: false`**. ICSC-ის რიცხვები რეპოში არ ემატება (სკრიპტი მათ მხოლოდ რეპოს გარეთ წერს). PAI **არ არის** Numbeo-ს „ქირის გარეშე ცხოვრების ღირებულების“ ინდექსის შემცვლელი. მისი გამოყენება შეიძლება მხოლოდ ქალაქების რანჟირების შიდა შესამოწმებლად.

---

## 1. What exists and what is public

| Dataset | Where | Format / frequency | Access | Auto-download |
| --- | --- | --- | --- | --- |
| **Post Adjustment Classification, all duty stations** (PAI, multiplier, UN operational exchange rate, rental-subsidy thresholds, group, PTA) | `https://icsc.un.org/Resources/COLD/PostAdjustmentReports/Classifications/pac_DSID_xml.xml` (linked from `/Home/DataPostAdjustment` as "eXtensible Markup (XML) As of 1 November 2026"); field definitions in `/Home/GetDataFile/5491` (PAXMLSTRUCT.pdf) | XML, monthly. **Current month only.** The `?edate=` query parameter does not select a month: `edate=1102026` returned a byte-identical file to `edate=1112026` | public, no login | **yes** (curl, plain GET) |
| Same, as PDF (CIRC/PAC/nnn "Schedule of Classifications", consolidated circular) | `/Home/GetDataFile/<id>` (e.g. 9335 = CIRC/PAC/623, November 2026; history back to October 2017) | PDF, monthly | public | yes (PDF parsing would be needed for history; not implemented) |
| PA Memo (only the duty stations whose **multiplier changed** that month) and ICSC/CIRC/GEN circulars | `/Home/GetDataFile/<id>` (9333 = Nov 2026 memo; 9223 = ICSC/CIRC/GEN/05/2026) | PDF, monthly | public | yes, but not useful as a price series (partial, multipliers only) |
| **Retail Price Indices (RPI)** relating to living expenditures of UN officials: Total and Excluding housing, New York = 100 | `/Home/DataRPI` → "Compressed Zip (ZIP)" (`/Home/GetDataFile/9299` = rpi26Aug.zip → `August 2026.xlsx` + PDF) or PDF (`/Home/GetDataFile/9300`) | xlsx (2 decimals) / PDF (integers); "calculated and published six times a year (February, April, June, August, October and December)". Latest at retrieval: **index date August 2026** | public (the links work without login) | **yes** |
| RPI with Details (RPID): group indices, custom weights | `/Home/DataRPI` → "Log-in to Access", "Register for Access" (`/Home/Register/RPID`) | web application | **registration/login required**. Not attempted (contract rule 4) | no |
| Cost-of-living survey results / housing survey data / expenditure weights per duty station | `/Home/DataCOLSurveys` is under the site menu heading "Restricted Access" ("Restricted Access - Kindly Log-in"). Only the survey **schedules** are public | — | **restricted** | no |
| Survey schedules (2027 place-to-place and housing surveys) | `/Resources/COLD/SurveySchedules/pp_survey.pdf`, `hsg_survey.pdf`; publication calendar `PAC_Schedule.pdf` | PDF | public | yes (metadata only: tells when a duty station's PAI will be re-based) |
| Methodology booklet | `/Resources/COLD/Booklets/PABooklet.pdf` ("Version 3.1", November 2026, 92 pages, "Copyright © United Nations") | PDF | public | yes |

The site menu lists the open and restricted areas explicitly. **Open Access:** "Danger Pay, Mobility & Hardship, Non-Family Duty Stations, Post Adjustment, Pensionable Remuneration, Rest & Recuperation, Salary Scales". **Restricted Access:** "Cost-of-Living Surveys, Daily Subsistence Allowance, Retail Price Indices". The RPI *table* downloads on `/Home/DataRPI` nevertheless work without a session. Only the RPID part asks for login. `robots.txt` does not exist (HTTP 404). The UN-wide terms page `https://www.un.org/en/about-us/terms-of-use` answered **HTTP 403** to curl. That is recorded as a restriction and was not retried another way.

Secondary channel: the RPI table is republished as table 8, "Retail price indices relating to living expenditures of United Nations officials", in the UNSD *Monthly Bulletin of Statistics Online* (`https://unstats.un.org/unsd/mbs/app/DataSearchTable.aspx`). That site shows no licence text of its own; its copyright link `unstats.un.org/unsd/copyright.htm` returned an empty page. The permissive UNdata terms (`data.un.org/Host.aspx?Content=UNdataUse`) quoted below apply to **data.un.org**. Whether they extend to MBS table 8 is **unclear**.

## 2. Methodology facts (quotes)

**Base city and base date (PAI).** Booklet §C-8, pp. 28–30:
> "a cost-of-living index (COLI) for the duty station relative to New York at the start of the new survey round (currently, June 2016), is calculated … Secondly, the calculated COLI is converted into a PAI by rebasing it to the base date of the post adjustment system which is currently November 1997."
> "PAI = COLI × REBASING FACTOR … the Rebasing Factor is defined as the PAI of New York at the time of price data collection in New York."

So **PAI is not "New York = 100 today"**. New York's own PAI in the November 2026 XML is not 100. ICSC/CIRC/GEN/05/2026 gives 175.6 after scaling back in August 2026. To get a relativity, compute `PAI_city / PAI_NewYork(same month) × 100`.

**What PAI covers.** Booklet §C-1:
> "There are five major components of the PAI …: In-area (excluding Housing); Housing; Pension Contribution; Medical Insurance; and Out-of-area."

Housing includes rent. For group I, rents come from external ISRP market-rent surveys. For group II, rents are staff-reported (Booklet Table 2). The out-of-area component covers "private travel outside the country…, fees for education…, costs for the maintenance of a dwelling in the home country…, mortgages, … savings, … income tax" (§C-7). For group II, "dollar-driven" spending is "treated a priori as out-of-area expenditures", with a fixed part "currently set at 15 per cent of net remuneration for a P-4 step VI New York staff".

**Basket and weights.** In-area (excl. housing) has 296 items, 73 basic headings, 26 sub-groups and 11 major groups, aggregated geometrically (§C-2). It uses "common expenditure weights" ("the same set of common expenditure weights is used for all duty stations around the world"). The housing and out-of-area weights are duty-station-specific and come from staff surveys. Item prices are "converted into US dollars using the prevailing United Nations operational exchange rate" (§C-2). The aggregation formula is "a modified Walsh formula" (§C-8).

**Pay-policy effects inside the PAI series.** ICSC/CIRC/GEN/05/2026 (`/Home/GetDataFile/9223`):
> "post adjustment indices for all other duty stations have been proportionately scaled back to the same extent as that in New York, that is, 5.01 per cent."

This was margin management vis-à-vis the US federal civil service. A uniform scaling does not change relativities. It does change PAI levels over time.

**The multiplier is not a price index.** The PA multiplier (also in the XML) results from operational rules: the 0.5% rule, four-month reviews, caps, gap-closure measures, and PTA. The Nov 2026 memo, for example, lists "Capped-FMR" cases. **Never use the multiplier as a price level.**

**Survey cadence.** Booklet Table 2: group I surveys every 4–5 years, group II every 2–3 years. Between surveys the PAI is moved by CPI, exchange rates and component updates (§C).

**Explicit limitation.** Booklet §A-3:
> "since it is essentially based on retail prices for a UN-specific market basket of goods and services purchased both inside and outside of the countries of the duty stations of assignment, and expenditure patterns reported by staff …, it does not purport to reflect the cost of living experienced by other categories of expatriates … Secondly, it does not purport to fully reflect the cost of living as may be measured by other national or international agencies".

**RPI definition.** `/Home/DataRPI`:
> "The retail price indices measure the cost-of-living of United Nations international staff stationed at specific duty stations relative to New York, the base of the United Nations post adjustment system, at the same indice date."
> "since the indices relate To United Nations staff whose consumption pattern differ from that Of the indigenous population, these indices may Not reflect the general price levels In the cities indicated. Note that the base For all indice calculations Is New York. (New York = 100)"

RPI file footnotes (rpi26Aug.xlsx/pdf):
> "1. Rates are those relevant to calculation of cost-of living indexes for international officials."
> "2. Housing consists of rent, utilities and domestic service."

So the "Excluding housing" column excludes **utilities and domestic service as well as rent**. Currency basis: local prices are converted to USD at the rate printed per row, and the index compares the result with New York (USD).

What is *not* documented publicly: whether the RPI includes the out-of-area, pension and medical components, and how the RPID group indices are defined. The RPI page refers to "Part II of our Post Adjustment System Booklet", but the November 2026 booklet only mentions RPIs on p. 64. RPID is login-only. **Treat RPI composition beyond footnote 2 as unknown.**

**Use by governments.** Booklet p. 64 (relevant to this project):
> "RPIs are widely used by organizations of the UN common system, and other stakeholders, including representatives of member states who use the data for the purpose of establishing the compensation of their diplomatic staff around the world."

**Local vs international staff.** Both PAI and RPI are built on the expenditure pattern of *internationally recruited Professional staff*, not of local households. The RPI notes say: "Consumption patterns may vary from those of the local population and therefore the indices cannot be considered as reflecting the general cost-of-living in the cities."

## 3. Licence: `redistributionAllowed: false`

Terms of Use (footer modal, identical on every icsc.un.org page, e.g. `https://icsc.un.org/Home/DataRPI`):
> "The International Civil Service Commission grants permission to Users to visit the Site and to download and copy the information, documents and materials (collectively, "Materials") from the Site for the User's personal, non-commercial use, without any right to resell or redistribute them or to compile or create derivative works there from, subject to the terms and conditions outlined below, and also subject to more specific restrictions that may apply to specific Material within this Site."

There is no open-data statement on the PA or RPI data pages. The booklet says "Copyright © United Nations". The RPID page says the "RPI Details programme and associated database are publicly available", but it still asks for registration. That is not a redistribution licence.

Verdict for `sources.json`:

```json
{ "sourceId": "icsc-pai", "redistributionAllowed": false, "licenceUrl": "https://icsc.un.org/Home/DataPostAdjustment (Terms of Use)", "attribution": "International Civil Service Commission (ICSC), New York" }
{ "sourceId": "icsc-rpi", "redistributionAllowed": false, "licenceUrl": "https://icsc.un.org/Home/DataRPI (Terms of Use)", "attribution": "International Civil Service Commission (ICSC), New York, ICSC Database" }
```

Attribution alone does not cure this: the terms forbid redistribution *and* derivative compilations. A public repo, and a public calculator showing the numbers, would both be redistribution. Possible routes, both decisions for the lead:
1. Ask ICSC for written permission (`https://icsc.un.org/Home/Contact`). The terms say waivers must be "set forth in writing and signed by its duly authorized representative".
2. Check whether UNSD MBS table 8 is covered by the UNdata terms ("may be copied freely, duplicated and further distributed provided that UNdata is cited as the reference"). Currently **unclear**.

## 4. Script: `scripts/market/fetch-icsc.mjs`

Node 22, no dependencies (it has its own small zip/xlsx reader). Downloads go through `curl`.

```
node scripts/market/fetch-icsc.mjs --out-dir <dir outside src/data/market/sources>   # download + normalise
node scripts/market/fetch-icsc.mjs --from-dir <raw dir> --out-dir <dir>                # re-normalise curl downloads
node scripts/market/fetch-icsc.mjs --from-dir <raw dir> --compare src/data/market-live-snapshot.json   # rank check, stdout only
```

- `icsc-pai/<YYYY-MM>.json`: metric `icsc_pai`, `unit: "index"`, `base` explains the Nov-1997 base. The notes carry the New York PAI of the same month, the multiplier, the exchange rate and the group.
- `icsc-rpi/<YYYY-MM>.json`: metrics `icsc_rpi` (total) and **`icsc_rpi_ex_housing`** (new name under the contract's `icsc_rpi_<group>` pattern; please add it to the vocabulary), `base: "New York = 100 (same index date)"`. ICSC footnotes 3/4/5/6 are copied into `notes`. Suspended values (Tallinn) are `null`.
- Licence guard: because `redistributionAllowed` is `false`, the script **refuses** an output directory inside `src/data/market/sources/` and requires `--out-dir`.
- The run of 2026-12-02 wrote its output to `/tmp/claude-0/-home-user-biblaia/f12ba655-ccc8-57e4-b9cb-4237ccc62c6e/scratchpad/icsc/out/` (`icsc-pai/2026-11.json`: 75 obs; `icsc-rpi/2026-08.json`: 116 obs). **Nothing was written to the repo's `sources/`.**
- History: the XML is current-month only. Earlier PAI values exist only in the monthly CIRC/PAC PDFs (not parsed). Older RPI zips (back to 1997) can be fed through `--from-dir` if they contain an `.xlsx`.

## 5. Coverage (80 calculator locations)

- **PAI:** 75/80 matched. 15 `exact` (the ICSC label names the city), 51 `capital` (country-wide classification, our location is the capital), 9 `country` (country-wide or "…and Elsewhere" classification, our city is not the capital). No entry for 5: Stuttgart, Milan, Bari, Trabzon, Vatican City.
- **RPI:** 58/80 matched, all `exact` (same duty-station city). 57 have values; Tallinn is suspended. A further 3 carry ICSC's "below minimum quality" footnote 6 (Dublin, Vilnius, Ljubljana), and 1 carries footnote 3 (Havana: subsidised housing). No other city is used in place of ours: Bonn ≠ Berlin, Sydney ≠ Canberra, Montreal ≠ Ottawa, Geneva ≠ Bern, Jerusalem ≠ Tel Aviv.
- Either dataset: 75/80.

| locationId | ICSC PAI label (dsid) | PAI geoMatch | RPI duty station | notes |
| --- | --- | --- | --- | --- |
| AT-VIENNA | Austria (AUS001) | capital | Vienna (exact) |  |
| BE-BRUSSELS | Belgium (BEL001) | capital | Brussels (exact) |  |
| BG-SOFIA | Bulgaria (BUL001) | capital | Sofia (exact) |  |
| DE-BERLIN | Germany, Berlin (GER001) | exact | — | RPI Germany row = Bonn (not mapped) |
| DK-COPENHAGEN | Denmark (DEN001) | capital | Copenhagen (exact) |  |
| GB-LONDON | United Kingdom (U.K001) | capital | London (exact) |  |
| FR-STRASBOURG | France, Lyon and Elsewhere (FRA002) | country | — | "Lyon and Elsewhere" = all France except Paris |
| ES-MADRID | Spain (SPA001) | capital | Madrid (exact) |  |
| ES-BARCELONA | Spain (SPA001) | country | — | country-wide classification |
| EE-TALLINN | Estonia (EST001) | capital | Tallinn (exact), n/a | RPI suspended since Dec 2022 (footnote 4) |
| TR-ANKARA | Türkiye, Ankara (TUR001) | exact | Ankara (exact) |  |
| TR-ISTANBUL | Türkiye, Istanbul (TUR011) | exact | — | RPI Türkiye row = Ankara |
| TR-TRABZON | — | — | — | no ICSC duty station |
| IE-DUBLIN | Ireland (IRE001) | capital | Dublin (exact) | RPI footnote 6 (below quality criteria; discontinued after Oct 2026) |
| IT-ROME | Italy, Rome (ITA001) | exact | Rome (exact) |  |
| CY-NICOSIA | Cyprus (CYP005) | capital | Nicosia (exact) |  |
| LV-RIGA | Latvia (LAT001) | capital | Riga (exact) |  |
| LT-VILNIUS | Lithuania (LIT001) | capital | Vilnius (exact) | RPI footnote 6 (below quality criteria; discontinued after Oct 2026) |
| MD-CHISINAU | Moldova (MOL001) | capital | Kishinev (exact) | RPI spelling "Kishinev" |
| NL-THE-HAGUE | Netherlands (NET003) | country | The Hague (exact) | country-wide "Netherlands"; RPI row is The Hague |
| NO-OSLO | Norway (NOR001) | capital | Oslo (exact) |  |
| PL-WARSAW | Poland (POL005) | capital | Warsaw (exact) |  |
| PT-LISBON | Portugal, Lisbon (POR001) | exact | Lisbon (exact) |  |
| RO-BUCHAREST | Romania (ROU001) | capital | Bucharest (exact) |  |
| GR-ATHENS | Greece (GRE001) | capital | Athens (exact) |  |
| FR-PARIS | France, Paris (FRA001) | exact | Paris (exact) |  |
| SK-BRATISLAVA | Slovak Republic (SLO002) | capital | Bratislava (exact) |  |
| SI-LJUBLJANA | Slovenia, Republic of 2 (SVN005) | capital | Ljubljana (exact) | RPI footnote 6 (below quality criteria; discontinued after Oct 2026) |
| HU-BUDAPEST | Hungary (HUN003) | capital | Budapest (exact) |  |
| GR-THESSALONIKI | Greece (GRE001) | country | — | country-wide classification |
| DE-FRANKFURT | Germany, Frankfurt (GER004) | exact | — | RPI Germany row = Bonn (not mapped) |
| SE-STOCKHOLM | Sweden (SWE001) | capital | Stockholm (exact) |  |
| CH-BERN | Switzerland (SWI001) | capital | — | PAI is country-wide; RPI Switzerland row = Geneva (not mapped) |
| CH-GENEVA | Switzerland (SWI001) | country | Geneva (exact) | PAI label is country-wide "Switzerland" |
| CZ-PRAGUE | Czech Republic (CEH011) | capital | Prague (exact) |  |
| VA-VATICAN-CITY | — | — | — | no ICSC duty station (Rome not substituted) |
| FI-HELSINKI | Finland (FIN001) | capital | Helsinki (exact) |  |
| IT-BARI | — | — | — | ICSC has Brindisi, not Bari (not substituted) |
| DE-STUTTGART | — | — | — | no ICSC duty station |
| HR-ZAGREB | Croatia, Republic of (CRO001) | capital | Zagreb (exact) |  |
| IT-MILAN | — | — | — | no ICSC duty station |
| FR-LYON | France, Lyon and Elsewhere (FRA002) | exact | — | label names Lyon |
| PL-KRAKOW | Poland (POL005) | country | — | country-wide classification |
| AU-CANBERRA | Australia (AUL003) | capital | — | RPI Australia row = Sydney (not mapped) |
| AR-BUENOS-AIRES | Argentina (ARG001) | capital | Buenos Aires (exact) |  |
| AZ-BAKU | Azerbaijan (AZE001) | capital | Baku (exact) |  |
| US-WASHINGTON | USA, Washington D.C. (USA001) | exact | Washington, DC (exact) |  |
| US-NEW-YORK | USA, New York (USA008) | exact | — | base city of both PAI and RPI (RPI New York = 100 by definition, no table row) |
| BY-MINSK | Belarus (BYE001) | capital | Minsk (exact) |  |
| BR-BRASILIA | Brazil (BRA001) | capital | Brasilia (exact) |  |
| EG-CAIRO | Egypt (EGY001) | capital | Cairo (exact) |  |
| TM-ASHGABAT | Turkmenistan (TUK001) | capital | Ashgabat (exact) |  |
| JP-TOKYO | Japan, Tokyo (JPN001) | exact | Tokyo (exact) |  |
| JO-AMMAN | Jordan (JOR001) | capital | Amman (exact) |  |
| IL-TEL-AVIV | Israel, Tel Aviv 2 (ISR001) | exact | — | RPI row is Jerusalem (not mapped) |
| IN-NEW-DELHI | India (IND001) | capital | New Delhi (exact) |  |
| ID-JAKARTA | Indonesia (INS001) | capital | Jakarta (exact) |  |
| IR-TEHRAN | Iran (IRA001) | capital | Teheran (exact) | RPI spelling "Teheran" |
| QA-DOHA | Qatar (QAT001) | capital | Doha (exact) |  |
| CA-OTTAWA | Canada, Ottawa (CAN001) | exact | — | RPI Canada row = Montreal (not mapped) |
| KR-SEOUL | Korea, Republic of (ROK001) | capital | Seoul (exact) |  |
| MY-KUALA-LUMPUR | Malaysia (MAL001) | capital | Kuala Lumpur (exact) |  |
| MX-MEXICO-CITY | Mexico (MEX001) | capital | Mexico City (exact) |  |
| RU-MOSCOW | Russian Federation (RUS001) | capital | Moscow (exact) |  |
| ZA-PRETORIA | South Africa (SAF001) | capital | Pretoria (exact) |  |
| AM-YEREVAN | Armenia (ARM001) | capital | Yerevan (exact) |  |
| SA-RIYADH | Saudi Arabia (SAU001) | capital | Riyadh (exact) |  |
| UZ-TASHKENT | Uzbekistan (UZB001) | capital | Tashkent (exact) |  |
| UA-KYIV | Ukraine (UKR001) | capital | Kiev (exact) | RPI spelling "Kiev" |
| KW-KUWAIT-CITY | Kuwait (KUW001) | capital | Kuwait (exact) | RPI row "Kuwait" |
| UA-ODESA | Ukraine (UKR001) | country | — | country-wide classification |
| UA-DONETSK | Ukraine (UKR001) | country | — | country-wide classification |
| AZ-GANJA | Azerbaijan (AZE001) | country | — | country-wide classification |
| KZ-ASTANA | Kazakhstan (KAZ004) | capital | Astana (exact) |  |
| CN-BEIJING | China, Beijing (CPR001) | exact | Beijing (exact) |  |
| CU-HAVANA | Cuba (CUB001) | capital | Havana (exact) | RPI footnote 3 (government/subsidised housing) |
| ET-ADDIS-ABABA | Ethiopia (ETH001) | capital | Addis Ababa (exact) |  |
| AE-ABU-DHABI | United Arab Emirates (UAE001) | capital | Abu Dhabi (exact) |  |
| VN-HANOI | Vietnam (VIE001) | capital | Hanoi (exact) |  |
| US-SAN-FRANCISCO | USA, San Francisco (USA012) | exact | — |  |

## 6. How to use (and not use) ICSC numbers

**PAI must NOT be used as a substitute for Numbeo's cost-of-living-excluding-rent index (or for `idx_col_ex_rent`):**
1. **It includes housing.** Rent and utilities are one of the five components. Numbeo "Cost of Living Index" excludes rent.
2. **It includes non-local components:** out-of-area spending (home-country costs, travel, education abroad, savings, taxes; for group II a fixed dollar-driven block of 15% of a P-4 New York net remuneration), pension contribution and medical insurance. None of these are local consumer prices. They compress the index toward New York.
3. **Different base.** The base is New York, November 1997 = 100, not New York today = 100. Levels also carry margin-management scaling (−5.01% in August 2026).
4. **Different basket and population.** It is a UN-Professional basket (import-heavy, expatriate outlets, common weights), not a local or mid-market basket.
5. **Different FX.** It uses the UN operational rate of exchange. In countries with multiple exchange rates, this can be far from the rate a market-price source uses.
6. **Timeliness.** Survey levels are 4–5 years old for group I and moved by CPI in between. Group II is reviewed every four months.
7. **Licence.** The numbers cannot be shipped in this public repo or app anyway.

The same applies, more weakly, to **RPI "excluding housing"**. It is New York = 100 at the same date, so it is the closest ICSC concept to Numbeo's index. But it also excludes **utilities and domestic service**, which Numbeo's index includes. It still uses the UN staff basket and UN rates, and its remaining composition (out-of-area etc.) is not publicly documented.

**What an ICSC figure CAN be used for (internally, without publishing the values):**
- **A ranking cross-check.** Is city A more expensive than city B for an expatriate professional, consumer goods only (RPI ex-housing) or all-in (PAI relativity)? Large rank disagreements with Numbeo flag cities for manual review.
- **A plausibility flag in `quality-report.json`,** stated as an aggregate, e.g. "Numbeo rank differs from ICSC RPI rank by > N places". Store only the flag, not the ICSC value.
- **Context for the methodology note.** ICSC itself says member states use RPIs to set diplomatic compensation. This is a defensible reference concept for our allowance logic, should permission ever be obtained.
- **Never** fill a missing Numbeo value with an ICSC number. Never convert PAI or RPI into money amounts. Never use the PA multiplier.

## 7. Consistency check vs our Numbeo snapshot

Data: ICSC PAI Nov 2026 and RPI Aug 2026 (scratch output) versus `src/data/market-live-snapshot.json` → `entries["<LOC>|<CUR>"].indices.costOfLiving` (Numbeo, New York = 100, exported 2026-12-01). Only Numbeo entries with `matchStatus: "exact"` and a value are used: 77 exact, of which Ashgabat has `costOfLiving: null` (`not_found`). The comparison drops Donetsk and Vatican City because they are capital fallbacks. Spearman rank correlation:

| ICSC measure | Numbeo measure | n | Spearman ρ | Pearson r |
| --- | --- | --- | --- | --- |
| RPI excl. housing (exact cities) | costOfLiving (ex-rent) | 56 | **0.32** | 0.46 |
| same, without Havana and Tehran | costOfLiving | 54 | 0.34 | 0.48 |
| same, also without ICSC-flagged rows (footnotes 3/5/6) | costOfLiving | 51 | 0.41 | 0.53 |
| same, European cities only (EU/EEA/CH/UK, no flagged rows) | costOfLiving | 23 | 0.50 | 0.77 |
| same, non-European cities | costOfLiving | 30 | 0.50 | 0.42 |
| RPI total | costOfLivingPlusRent | 55 | 0.54 | 0.66 |
| PAI (exact + capital) | costOfLiving (ex-rent) | 65 | **0.58** | 0.72 |
| PAI (exact + capital) | costOfLivingPlusRent | 64 | 0.65 | 0.79 |

Largest rank gaps for RPI ex-housing vs Numbeo (ICSC rank minus Numbeo rank, 1 = cheapest). Cheaper in ICSC than in Numbeo: Dublin (−41, ICSC footnote 6), Madrid (−38), Rome (−37), Tokyo (−31). More expensive in ICSC: Havana (+40, footnote 3), Minsk (+33), Kuwait City (+33), Kuala Lumpur (+32).

Ranges for the same cities: RPI ex-housing runs 76.8–107.9. Numbeo costOfLiving runs 22.1–111.3. PAI relativity to New York (`PAI/PAI_NY×100`) runs 67.6–102.3.

**Interpretation (honest):**
- Agreement is **weak to moderate**: ρ ≈ 0.3–0.4 for the conceptually closest pair, about 0.6 for PAI. It is somewhat better within Europe, by Pearson.
- The ICSC indices are strongly **compressed toward New York**. The cheapest Numbeo cities (New Delhi, Hanoi, Jakarta, Cairo, Kyiv: Numbeo 22–33) all fall at the bottom of the narrow RPI band, only a few points apart. This is expected from a UN-staff basket with imported goods, expatriate outlets and USD-linked items. It means **ICSC numbers cannot calibrate the level** of a local-market budget.
- Among comparable cities, the ordering disagreements are large. Southern-European capitals and Tokyo are relatively cheap in ICSC terms. Several Gulf and post-Soviet capitals, plus Kuala Lumpur, are relatively expensive. These are plausible consequences of basket, FX and date differences. They are **not evidence that Numbeo is wrong**. They mark cities worth a second source (Eurostat, national statistics) before trusting either.
- PAI correlates better with Numbeo than RPI does. That is probably coincidental: housing and out-of-area weights add country-income structure. It does not make PAI a valid ex-rent substitute.
- Conclusion: use ICSC **only as an internal ranking sanity check**, never as a value source. With `redistributionAllowed: false`, do not commit ICSC values. The aggregate statistics above contain no per-city ICSC values.

Reproduce the comparison with `node scripts/market/fetch-icsc.mjs --from-dir <raw> --compare src/data/market-live-snapshot.json`. The European/non-European and footnote splits come from a scratch analysis using the same files.

## 8. Raw files (scratch, not in repo)

`/tmp/claude-0/-home-user-biblaia/f12ba655-ccc8-57e4-b9cb-4237ccc62c6e/scratchpad/icsc/` contains:
- pages: `DataPostAdjustment.html`, `DataRPI.html`, `DataCOLSurveys.html`, `PostAdjustment.html`
- `pac_xml.xml` (= `raw/pac_DSID_xml.xml`)
- `gdf_9299.bin` (= `raw/rpi26Aug.zip`), `gdf_9300.bin` (RPI PDF)
- `gdf_9333.bin` (PA memo Nov 2026), `gdf_9335.bin` (CIRC/PAC/623), `gdf_9223.bin` (CIRC/GEN/05/2026), `gdf_5489.bin`, `gdf_5490.bin`, `gdf_5491.bin`
- `PABooklet.pdf`, `pp_survey.pdf`, `hsg_survey.pdf`, `PAC_Schedule.pdf`
- `*.txt` (pdftotext output)
- `out/` (normalised JSON)
- `analysis.txt`
