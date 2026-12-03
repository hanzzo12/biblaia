# Eurostat (correction coefficients, EARS rents, household energy prices)

Researcher note for `feature/market-data-quality`. Retrieved **2026-12-02**. Script: `scripts/market/fetch-eurostat.mjs`.
Output: `src/data/market/sources/eurostat-<table>/2026-12-02.json` (contract §2 format, plus a top-level `source` block with DOI, ESMS URL, licence and dataset update time).

## 1. Datasets and identifiers (verified via the dissemination API, 2026-12-02)

| table | title (API `label`) | DOI | frequency / latest period | last data update | metric(s) emitted |
| --- | --- | --- | --- | --- | --- |
| `prc_colc_rents` | Average rent per month in cities by type of dwelling | 10.2908/PRC_COLC_RENTS | annual, 2013–**2025** | 2026-01-06 | `rent_1br`, `rent_2br`, `rent_3br` (EUR, all years 2013–2025 as separate observations) |
| `prc_colc_surf` | Typical dwelling sizes by type of dwelling in each surveyed city | 10.2908/PRC_COLC_SURF | annual | — | not emitted. Only used for the `typical surveyed size … m²` note on rent observations |
| `prc_colc_tot` | Correction coefficients in the European Union (Duty stations) - index (Brussels = 100) | 10.2908/PRC_COLC_TOT | half-yearly, latest **2026-S2** | 2026-12-01 | `cc_total` (coicop `TOTAL`), `cc_ex_rent` (coicop `TOT_X_CP041_042` "Total except actual rents"), 2015-S1 onward |
| `prc_colc_ext` | Correction coefficients outside the European Union (Duty stations) - index (Brussels = 100) | 10.2908/PRC_COLC_EXT | annual, latest **2026** (Tehran: 2025) | 2026-12-01 | **`cc_ex_rent`** (see the caveat below), 2015 onward |
| `nrg_pc_204` | Electricity prices for household consumers - bi-annual data | 10.2908/NRG_PC_204 | half-yearly, latest **2026-S1** | 2026-10-19 | `electricity_kwh`: band DC (2 500–4 999 kWh/yr), `I_TAX` (all taxes and levies), EUR, `geoMatch: "country"`, last 6 semesters |
| `nrg_pc_202` | Gas prices for household consumers - bi-annual data | 10.2908/NRG_PC_202 | half-yearly, latest **2026-S1** | 2026-10-19 | `gas_kwh`: band D2 (20–199 GJ/yr), `I_TAX`, EUR, unit KWH, `geoMatch: "country"`, last 6 semesters |

API URLs are in every observation's `url` (e.g. `…/data/nrg_pc_204?format=JSON&lang=EN&nrg_cons=KWH2500-4999&tax=I_TAX&currency=EUR&unit=KWH&lastTimePeriod=6`).
Metadata: [prc_colc_rents ESMS](https://ec.europa.eu/eurostat/cache/metadata/en/prc_colc_rents_esms.htm), [prc_colc_tot ESMS](https://ec.europa.eu/eurostat/cache/metadata/en/prc_colc_tot_esms.htm), [prc_colc_ext ESMS](https://ec.europa.eu/eurostat/cache/metadata/en/prc_colc_ext_esms.htm), [electricity SIMS (nrg_prc_e)](https://ec.europa.eu/eurostat/cache/metadata/en/nrg_prc_e_sims.htm), [gas SIMS (nrg_prc_g)](https://ec.europa.eu/eurostat/cache/metadata/en/nrg_prc_g_sims.htm). (`nrg_pc_204_esms.htm` returns 404. The SDMX dataflow points to `nrg_prc_e_sims` and `nrg_prc_g_sims`.)

**`prc_colc_ext` is ex-rent, not total.** The API labels its only coicop `TOTAL` = "Total", but the ESMS says: *"The tables presented here show correction coefficients for duty stations at the level of the overall aggregate (ie. total consumption) excluding rent"* (3.2) and *"c) Housing — Housing costs are excluded. This is because specific accommodation arrangements are put in place for expatriate international officials outside the European Union."* (3.4). The data agree. London has both series: `prc_colc_ext` 2020 = 97.6, while `prc_colc_tot` 2019-S2 has TOTAL = 132.9 and ex-rent = 99.8. The script therefore emits `prc_colc_ext` as `cc_ex_rent`, with a note in each observation. It emits no `cc_total` for non-EU cities. *"Prior to 2015 the classification comprised 57 basic headings, deliberately excluding accommodation rent, healthcare and education."* From 2015 there are 80 basic headings, so the series starts in 2015.

## 2. Methodology facts (quotes)

**Rents (EARS), [prc_colc_rents ESMS](https://ec.europa.eu/eurostat/cache/metadata/en/prc_colc_rents_esms.htm), metadata last updated 2023-02-02**
- Who runs it: *"The estate agency rent surveys (EARS) are organised jointly by Eurostat, the International Service for Remunerations and Pensions (ISRP) of the Co-ordinated Organisations and national statistical institutes (NSI) … with the collaboration of estate agents"* (3.1).
- Dwelling: *"monthly rent figures … excluding charges and utilities, for an unfurnished property. The quality of the accommodation should be good to very good, but not luxurious (i.e. residential area of good quality, constructed or renovated within the last 10 years, middle floor, in good well-lit position, finish of good quality). The total living area should exclude garage and terraces."* (3.6)
- Size: *"Within each of the types of accommodation, a number of different size ranges for total living space are specified … only the relevant one is surveyed in each city."* (3.2). Sizes are in 20 m² bands. `prc_colc_surf` publishes the band midpoint. A 2025 1-bedroom flat is 50 m² in some cities (e.g. London, Paris, Madrid, Warsaw) and 70 m² in others (e.g. Vienna, Rome, The Hague).
- Location: *"the neighbourhoods surveyed in a particular city may not necessarily be in those areas where expatriates actually live, but will be those which are comparable with those actually occupied by officials in Brussels."* (3.3). There is no centre/outside split. The neighbourhood list is in the annual "rents booklet".
- How and when: *"usually collected around mid-year, and represent an average of recent market transactions. A simple arithmetic mean of the data provided by participating estate agents is computed."* (3.5). Collection is *"usually done by face-to-face interviews with the pre-selected real estate agencies - and alternatively by … video interviews …, telephone interviews …, manual web-scraping and passive email, postal or online questionnaire"* (18.3). Timeliness: *"Average rent prices for June (1st July) are published in autumn of the same year"* (14.1). In practice, the 2025 data were updated on 2026-01-06.
- Currency: *"For currency conversions from NAC to EUROs, the exchange rate at July of the year of the rents survey is used, as extracted from the InforEuro."* (4). National currency values are also available in the table but are not emitted.
- Robustness: *"calculation of the average rent in the six-year model is more robust than the figure for a single year"* (13.1). The parity itself uses a six-year moving average. The published single-year averages are noisier (see §5).
- Coverage: EU27 capitals, Karlsruhe, Munich, Varese, Bonn (until 2020), Reykjavik, Oslo, Bern, Geneva, London, Ankara, Tirana, Sarajevo, Podgorica, Skopje, Belgrade, Pristina, and Culham (until 2021). That is 44 geo codes.

**Correction coefficients, [prc_colc_tot ESMS](https://ec.europa.eu/eurostat/cache/metadata/en/prc_colc_tot_esms.htm) and [prc_colc_ext ESMS](https://ec.europa.eu/eurostat/cache/metadata/en/prc_colc_ext_esms.htm)**
- Definition: *"calculated as the ratio between the "economic parity" and the exchange rate to the Euro (where applicable). They operate as a percentage adjustment to remuneration expressed in local currency."* The basket is that of *"the average international official in Brussels"*. There are about 3 000 items in 80 basic headings, weighted by family budget surveys of officials and including education (school and university fees) and healthcare.
- **Exchange-rate effects:** the ESMS says *"the exchange rate effect cancels out"*. This refers to remuneration: salary × exchange rate × CC = salary × parity. The CC itself is parity ÷ exchange rate, so it is a price level relative to Brussels in a common currency, and it **does move with exchange rates**. For example, Ankara went from 35.9 (2023) to 64.6 (2026).
- "Total except actual rents" (`TOT_X_CP041_042`): the whole official basket except COICOP 04.1 (actual rentals) and 04.2 (imputed rentals). The ESMS calls it *"the total excluding rents"* (3.2).
- Reference dates: *"updated yearly with reference to June (1st July). A second calculation with reference to December (1st January) is done to identify any duty stations where the movement since the preceding June exceeds a threshold"* (tot, 5). In the data, `S2` is the annual 1 July value. `S1` is sparse: 2024-S1 has all stations, 2025-S1 has none, 2026-S1 has only Zagreb and Bucharest. The ext series is annual, 1 July. Intermediate monthly "5% rule" changes are published separately and are not in this series (ext, 5 and 14.1).
- Geography: *"capital cities of the EU member states … except Netherlands where The Hague is used instead of Amsterdam"*. *"For any other duty stations within the Member State, the capital city value applies."* (tot, 3.7). Outside the EU, prices come from the Eurostat-OECD programme or the UN ICSC, which re-surveys each place on a 5-year cycle (ext, 18.2).
- **Duplicates detected:** Genève (`CH_DEL`) equals Bern for every year 2015–2026, and San Francisco (`US_DEL2`, which exists from 2022) equals Washington for every year. These are the capital coefficient applied to another station, so the script sets `geoMatch: "capital"` with a note. For rents, Geneva is a separate survey (2 550 vs 1 750 EUR for a 1-bedroom flat in 2025) and stays `exact`.
- The ext series contains `0` values for some places in 2000 (London, Bern, Tehran, Havana). The script turns any `0` into `null` with a note. All of these fall before the 2015 window anyway.

**Energy ([nrg_prc_e_sims](https://ec.europa.eu/eurostat/cache/metadata/en/nrg_prc_e_sims.htm), [nrg_prc_g_sims](https://ec.europa.eu/eurostat/cache/metadata/en/nrg_prc_g_sims.htm))**
- Legal basis: Regulation (EU) 2016/1952. Household bands for electricity are DA <1 000, DB 1 000–2 499, *DC 2 500–4 999*, DD 5 000–14 999 and DE ≥15 000 kWh. For gas they are D1 <20, *D2 20–199* and D3 ≥200 GJ. DC and D2 are Eurostat's usual "medium household" bands. Tax levels are "Level 3 prices: prices including all taxes and levies" (`I_TAX`). The figures are semester averages at national level, not per city. *"Since reference period 2021 semester 2, countries report subsidies and allowances"*.
- Flags are kept in `notes`: `p` provisional (e.g. Poland and Malta electricity 2026-S1), `e` estimated (Austria 2024–2025, Albania), `d` definition differs, `b` break in series (Sweden gas 2024-S1), and `|C` confidential (Poland gas 2024-S1 to 2026-S1 → `value: null`).

## 3. Licence

[Eurostat copyright notice](https://ec.europa.eu/eurostat/web/main/help/copyright-notice). (The `/about-us/policies/copyright` URL now returns 404.)
- *"licensed under the Creative Commons Attribution 4.0 International licence"*. *"Reuse of statistical data, metadata … for commercial or non-commercial purposes is authorised provided the source is acknowledged."* The basis is Commission Decision of 12 December 2011 (2011/833/EU).
- *"When reuse involves … modifications to the data or text, this must be stated clearly to the end user"* and *"a disclaimer regarding the non-responsibility of Eurostat shall be included"*. We reshape and select the data, so the UI should say "Source: Eurostat (DOI …), accessed 2026-12-02; reformatted by the calculator, Eurostat is not responsible".
- Exception: data for countries other than EU, EFTA and EU acceding or candidate countries (*"Examples are data for the United States of America, Japan or China"*) *"may not be reused for commercial purposes, but non-commercial reuse is possible without restriction"*. This applies to most `prc_colc_ext` places. Our calculator is free and public, so this is fine. It needs re-checking if the project ever becomes commercial.
- Citation format: `Source: [DOI], [access date]`, and `Source: [Eurostat datacode link], [access date]` for customised extracts.
- → `licence: "CC BY 4.0"`, `redistributionAllowed: true` (non-commercial condition for non-EU/EFTA/candidate data), `attribution: "Source: Eurostat"`. These are recorded in each file's `source` block.

## 4. Coverage of our 80 locations

Each Eurostat series is matched to one of our cities (`locationId`):

| table | covered | geoMatch |
| --- | --- | --- |
| prc_colc_rents | **30**: all EU capitals we use, plus The Hague, Oslo, Bern, Geneva, London and Ankara | exact |
| prc_colc_tot | **25** current (2026-S2), plus London historic (last 2019-S2) | exact |
| prc_colc_ext | **41**: 40 non-EU places plus Brussels (=100) | exact, except Geneva and San Francisco (`capital`, see §2) |
| union of CC (tot current ∪ ext) | **65** | |
| nrg_pc_204 electricity | **39** (all cities in the EU, NO, TR, MD) | country |
| nrg_pc_202 gas | **34** with 2026-S1 values. PL-WARSAW and PL-KRAKOW: confidential since 2024-S1, latest 2023-S2. No data for Cyprus, Finland or Norway | country |

No correction coefficient for 15 locations: Strasbourg, Barcelona, Istanbul, Trabzon, Thessaloniki, Frankfurt, Vatican City, Bari, Stuttgart, Milan, Lyon, Kraków, Odesa, Donetsk, Ganja. Under EU rules the capital value applies to these. For our data that would be `geoMatch: "capital"`, which is for the consolidator to decide; no observations are emitted for them. Vatican City, Odesa, Donetsk and Ganja have no Eurostat data at all. Electricity and gas are missing for the UK (no data after Brexit), CH, VA, UA (nothing in the last 6 semesters) and all non-European places.

Latest values (rents 2025 EUR/month, 1/2/3-bedroom; CC Brussels=100; energy EUR/kWh):

| locationId | city | rent 1/2/3br EUR (2025) | cc_total / cc_ex_rent (tot) | cc_ex_rent (ext) | electricity €/kWh | gas €/kWh |
| --- | --- | --- | --- | --- | --- | --- |
| AT-VIENNA | Vienna | 1250 / 1600 / 2200 | 105.9 / 99.6 (2026-S2) | — | 0.326 (2026-S1) | 0.124 (2026-S1) |
| BE-BRUSSELS | Brussels | 1150 / 1450 / 1750 | 100 / 100 (2026-S2) | 100 (2026) | 0.3575 (2026-S1) | 0.0846 (2026-S1) |
| BG-SOFIA | Sofia | 650 / 900 / 1300 | 67.8 / 70.3 (2026-S2) | — | 0.1341 (2026-S1) | 0.0654 (2026-S1) |
| DE-BERLIN | Berlin | 1350 / 1750 / 2250 | 100.9 / 94 (2026-S2) | — | 0.3618 (2026-S1) | 0.1156 (2026-S1) |
| DK-COPENHAGEN | Copenhagen | 1800 / 2350 / 3100 | 127.8 / 116.5 (2026-S2) | — | 0.2375 (2026-S1) | 0.1211 (2026-S1) |
| GB-LONDON | London | 2350 / 3050 / 4100 | 132.9 / 99.8 (2019-S2, historic) | 99.8 (2026) | — | — |
| FR-STRASBOURG | Strasbourg | — | — | — | 0.2485 (2026-S1) | 0.1347 (2026-S1) |
| ES-MADRID | Madrid | 1300 / 1700 / 2400 | 92.5 / 83.8 (2026-S2) | — | 0.2509 (2026-S1) | 0.0787 (2026-S1) |
| ES-BARCELONA | Barcelona | — | — | — | 0.2509 (2026-S1) | 0.0787 (2026-S1) |
| EE-TALLINN | Tallinn | 720 / 1150 / 1600 | 91.3 / 90.7 (2026-S2) | — | 0.2118 (2026-S1) | 0.0796 (2026-S1) |
| TR-ANKARA | Ankara | 610 / 770 / 980 | — | 64.6 (2026) | 0.0657 (2026-S1) | 0.0243 (2026-S1) |
| TR-ISTANBUL | Istanbul | — | — | — | 0.0657 (2026-S1) | 0.0243 (2026-S1) |
| TR-TRABZON | Trabzon | — | — | — | 0.0657 (2026-S1) | 0.0243 (2026-S1) |
| IE-DUBLIN | Dublin | 2000 / 2650 / 3500 | 129.1 / 102.2 (2026-S2) | — | 0.3871 (2026-S1) | 0.1183 (2026-S1) |
| IT-ROME | Rome | 1300 / 1650 / 2200 | 87 / 85.5 (2026-S2) | — | 0.3142 (2026-S1) | 0.1137 (2026-S1) |
| CY-NICOSIA | Nicosia | 750 / 910 / 1200 | 78.5 / 83 (2026-S2) | — | 0.2688 (2026-S1) | — |
| LV-RIGA | Riga | 870 / 1150 / 1550 | 83 / 83.6 (2026-S2) | — | 0.2415 (2026-S1) | 0.0812 (2026-S1) |
| LT-VILNIUS | Vilnius | 830 / 1200 / 1600 | 88 / 84.4 (2026-S2) | — | 0.2162 (2026-S1) | 0.0629 (2026-S1) |
| MD-CHISINAU | Chișinău | — | — | 104.3 (2026) | 0.1872 (2026-S1) | 0.0846 (2026-S1) |
| NL-THE-HAGUE | The Hague | 1800 / 2150 / 2750 | 111.6 / 103.3 (2026-S2) | — | 0.244 (2026-S1) | 0.1622 (2026-S1) |
| NO-OSLO | Oslo | 2000 / 2550 / 3200 | — | 117.2 (2026) | 0.1993 (2026-S1) | — |
| PL-WARSAW | Warsaw | 840 / 1300 / 1850 | 80.2 / 75.9 (2026-S2) | — | 0.2999 (2026-S1) | 0.073 (2023-S2) |
| PT-LISBON | Lisbon | 1400 / 1750 / 2450 | 92.3 / 82 (2026-S2) | — | 0.2367 (2026-S1) | 0.1256 (2026-S1) |
| RO-BUCHAREST | Bucharest | 670 / 930 / 1300 | 75.1 / 73.2 (2026-S2) | — | 0.2836 (2026-S1) | 0.0594 (2026-S1) |
| GR-ATHENS | Athens | 1150 / 1500 / 2300 | 88 / 84.8 (2026-S2) | — | 0.2401 (2026-S1) | 0.0771 (2026-S1) |
| FR-PARIS | Paris | 1550 / 2500 / 3250 | 112 / 96.7 (2026-S2) | — | 0.2485 (2026-S1) | 0.1347 (2026-S1) |
| SK-BRATISLAVA | Bratislava | 910 / 1400 / 1950 | 83.3 / 78.3 (2026-S2) | — | 0.1985 (2026-S1) | 0.0626 (2026-S1) |
| SI-LJUBLJANA | Ljubljana | 950 / 1350 / 1950 | 86.1 / 83.5 (2026-S2) | — | 0.2118 (2026-S1) | 0.0859 (2026-S1) |
| HU-BUDAPEST | Budapest | 910 / 1300 / 1750 | 84.8 / 77 (2026-S2) | — | 0.1139 (2026-S1) | 0.033 (2026-S1) |
| GR-THESSALONIKI | Thessaloniki | — | — | — | 0.2401 (2026-S1) | 0.0771 (2026-S1) |
| DE-FRANKFURT | Frankfurt am Main | — | — | — | 0.3618 (2026-S1) | 0.1156 (2026-S1) |
| SE-STOCKHOLM | Stockholm | 2100 / 2650 / 3200 | 117.5 / 106.9 (2026-S2) | — | 0.3062 (2026-S1) | 0.2201 (2026-S1) |
| CH-BERN | Bern | 1750 / 2150 / 2650 | — | 133.2 (2026) | — | — |
| CH-GENEVA | Geneva | 2550 / 3350 / 4400 | — | 133.2 (2026, =capital) | — | — |
| CZ-PRAGUE | Prague | 1250 / 1650 / 2250 | 90 / 81.2 (2026-S2) | — | 0.2884 (2026-S1) | 0.0901 (2026-S1) |
| VA-VATICAN-CITY | Vatican City | — | — | — | — | — |
| FI-HELSINKI | Helsinki | 1150 / 1550 / 2400 | 107.9 / 102.9 (2026-S2) | — | 0.2694 (2026-S1) | — |
| IT-BARI | Bari | — | — | — | 0.3142 (2026-S1) | 0.1137 (2026-S1) |
| DE-STUTTGART | Stuttgart | — | — | — | 0.3618 (2026-S1) | 0.1156 (2026-S1) |
| HR-ZAGREB | Zagreb | 1050 / 1550 / 2200 | 84.8 / 79.8 (2026-S2) | — | 0.1816 (2026-S1) | 0.0502 (2026-S1) |
| IT-MILAN | Milan | — | — | — | 0.3142 (2026-S1) | 0.1137 (2026-S1) |
| FR-LYON | Lyon | — | — | — | 0.2485 (2026-S1) | 0.1347 (2026-S1) |
| PL-KRAKOW | Kraków | — | — | — | 0.2999 (2026-S1) | 0.073 (2023-S2) |
| AU-CANBERRA | Canberra | — | — | 95.4 (2026) | — | — |
| AR-BUENOS-AIRES | Buenos Aires | — | — | 97.9 (2026) | — | — |
| AZ-BAKU | Baku | — | — | 102.7 (2026) | — | — |
| US-WASHINGTON | Washington | — | — | 111.9 (2026) | — | — |
| US-NEW-YORK | New York | — | — | 117.3 (2026) | — | — |
| BY-MINSK | Minsk | — | — | 85 (2026) | — | — |
| BR-BRASILIA | Brasília | — | — | 102.8 (2026) | — | — |
| EG-CAIRO | Cairo | — | — | 54 (2026) | — | — |
| TM-ASHGABAT | Ashgabat | — | — | 155.7 (2026) | — | — |
| JP-TOKYO | Tokyo | — | — | 73.9 (2026) | — | — |
| JO-AMMAN | Amman | — | — | 84.2 (2026) | — | — |
| IL-TEL-AVIV | Tel Aviv | — | — | 118.5 (2026) | — | — |
| IN-NEW-DELHI | New Delhi | — | — | 71.9 (2026) | — | — |
| ID-JAKARTA | Jakarta | — | — | 54.7 (2026) | — | — |
| IR-TEHRAN | Tehran | — | — | 125.5 (2025) | — | — |
| QA-DOHA | Doha | — | — | 101.3 (2026) | — | — |
| CA-OTTAWA | Ottawa | — | — | 92.4 (2026) | — | — |
| KR-SEOUL | Seoul | — | — | 71.8 (2026) | — | — |
| MY-KUALA-LUMPUR | Kuala Lumpur | — | — | 78.8 (2026) | — | — |
| MX-MEXICO-CITY | Mexico City | — | — | 80.1 (2026) | — | — |
| RU-MOSCOW | Moscow | — | — | 135.1 (2026) | — | — |
| ZA-PRETORIA | Pretoria | — | — | 64 (2026) | — | — |
| AM-YEREVAN | Yerevan | — | — | 121.3 (2026) | — | — |
| SA-RIYADH | Riyadh | — | — | 87 (2026) | — | — |
| UZ-TASHKENT | Tashkent | — | — | 66.6 (2026) | — | — |
| UA-KYIV | Kyiv | — | — | 73.8 (2026) | — | — |
| KW-KUWAIT-CITY | Kuwait City | — | — | 83 (2026) | — | — |
| UA-ODESA | Odesa | — | — | — | — | — |
| UA-DONETSK | Donetsk | — | — | — | — | — |
| AZ-GANJA | Ganja | — | — | — | — | — |
| KZ-ASTANA | Astana | — | — | 101.9 (2026) | — | — |
| CN-BEIJING | Beijing | — | — | 98.7 (2026) | — | — |
| CU-HAVANA | Havana | — | — | 176.5 (2026) | — | — |
| ET-ADDIS-ABABA | Addis Ababa | — | — | 66.6 (2026) | — | — |
| AE-ABU-DHABI | Abu Dhabi | — | — | 114.6 (2026) | — | — |
| VN-HANOI | Hanoi | — | — | 57.3 (2026) | — | — |
| US-SAN-FRANCISCO | San Francisco | — | — | 111.9 (2026, =capital) | — | — |

## 5. Comparison with our current Numbeo values (`src/data/market-live-snapshot.json`, exported 2026-12-01)

Reproduce with `node scripts/market/fetch-eurostat.mjs --compare-numbeo`. For all 30 rent-covered cities, Numbeo values are in EUR (mission currency). Eurostat's rent is from the mid-2025 survey; Numbeo's is late 2026, so there is roughly a 17-month lag.

| locationId | Eurostat rent_1br EUR (year, m²) | Numbeo centre 1br | Δ% vs centre | Numbeo outside 1br | Δ% vs outside |
| --- | ---: | ---: | ---: | ---: | ---: |
| AT-VIENNA | 1250 (2025, 70) | 1183 | +5.7 | 835 | +49.7 |
| BE-BRUSSELS | 1150 (2025, 70) | 1236 | -6.9 | 1038 | +10.8 |
| BG-SOFIA | 650 (2025, 70) | 690 | -5.8 | 520 | +24.9 |
| CH-BERN | 1750 (2025, 70) | 1915 | -8.6 | 1438 | +21.7 |
| CH-GENEVA | 2550 (2025, 70) | 2642 | -3.5 | 2000 | +27.5 |
| CY-NICOSIA | 750 (2025, 70) | 724 | +3.6 | 619 | +21.2 |
| CZ-PRAGUE | 1250 (2025, 70) | 1080 | +15.7 | 903 | +38.4 |
| DE-BERLIN | 1350 (2025, 70) | 1313 | +2.8 | 982 | +37.4 |
| DK-COPENHAGEN | 1800 (2025, 50) | 1865 | -3.5 | 1417 | +27.1 |
| EE-TALLINN | 720 (2025, 50) | 724 | -0.5 | 514 | +40.1 |
| ES-MADRID | 1300 (2025, 50) | 1415 | -8.1 | 1106 | +17.6 |
| FI-HELSINKI | 1150 (2025, 50) | 1152 | -0.2 | 811 | +41.7 |
| FR-PARIS | 1550 (2025, 50) | 1447 | +7.1 | 1123 | +38.1 |
| GB-LONDON | 2350 (2025, 50) | 2631 | -10.7 | 2015 | +16.6 |
| GR-ATHENS | 1150 (2025, 70) | 654 | +75.8 | 557 | +106.6 |
| HR-ZAGREB | 1050 (2025, 70) | 803 | +30.7 | 610 | +72.2 |
| HU-BUDAPEST | 910 (2025, 50) | 730 | +24.7 | 574 | +58.4 |
| IE-DUBLIN | 2000 (2025, 50) | 2194 | -8.8 | 1949 | +2.6 |
| IT-ROME | 1300 (2025, 70) | 1213 | +7.1 | 804 | +61.8 |
| LT-VILNIUS | 830 (2025, 50) | 764 | +8.7 | 569 | +45.8 |
| LV-RIGA | 870 (2025, 70) | 566 | +53.7 | 361 | +141.3 |
| NL-THE-HAGUE | 1800 (2025, 70) | 1484 | +21.3 | 1153 | +56.1 |
| NO-OSLO | 2000 (2025, 70) | 1836 | +9.0 | 1424 | +40.5 |
| PL-WARSAW | 840 (2025, 50) | 1024 | -18.0 | 822 | +2.2 |
| PT-LISBON | 1400 (2025, 70) | 1441 | -2.8 | 1079 | +29.8 |
| RO-BUCHAREST | 670 (2025, 50) | 628 | +6.7 | 423 | +58.6 |
| SE-STOCKHOLM | 2100 (2025, 70) | 1402 | +49.8 | 941 | +123.1 |
| SI-LJUBLJANA | 950 (2025, 50) | 1024 | -7.2 | 818 | +16.1 |
| SK-BRATISLAVA | 910 (2025, 70) | 912 | -0.3 | 704 | +29.3 |
| TR-ANKARA | 610 (2025, 70) | 671 | -9.1 | 506 | +20.6 |

median Δ% vs centre: +1.3 (n=30); median Δ% vs outside: +37.8 (n=30)

How to read it:
- Eurostat's 1-bedroom rent sits at Numbeo's **city-centre** level (median +1.3 %) and well above Numbeo's outside-centre level (median +38 %). This fits the survey design: good to very good quality, recent build or renovation, neighbourhoods comparable to those of officials in Brussels. So `rent_1br` should be treated as a centre or "expat-standard" benchmark, not a city-wide average.
- Large gaps: **Athens +76 %** vs centre (Eurostat 1 150 vs Numbeo 654), **Riga +54 %**, **Stockholm +50 %** (the Swedish rent-regulated first-hand market likely depresses Numbeo; Eurostat surveys agency lets), **Zagreb +31 %**, **Budapest +25 %**, **The Hague +21 %** (Eurostat jumped from 1 400 in 2024 to 1 800 in 2025), Prague +16 %. Numbeo is higher than Eurostat in **Warsaw (−18 %)** and **London (−11 %)**.
- Single-year Eurostat values are noisy. Year-on-year changes from 2024 to 2025 for a 1-bedroom flat include The Hague +29 %, Rome +24 %, Stockholm +17 %, Oslo +18 % and Berlin −7 %. The ESMS itself recommends the multi-year model (see §2). The history observations (2013–2025) are there so the consolidator can apply a trend or smoothing check.

**Correction coefficient ex-rent vs Numbeo cost-of-living index.** Numbeo's index is New York = 100 and excludes rent. The comparison uses the latest `cc_ex_rent`: `prc_colc_tot` 2026-S2 for EU cities and `prc_colc_ext` 2026 elsewhere (Tehran 2025).

```
cc_ex_rent vs Numbeo costOfLiving: n=64, Spearman rho=0.461; median ratio COL/CC=0.674
  prc_colc_tot: n=25, Spearman rho=0.906, ratio COL/CC min/p25/median/p75/max = 0.62/0.69/0.71/0.73/0.81
  prc_colc_ext: n=39, Spearman rho=0.472, ratio COL/CC min/p25/median/p75/max = 0.18/0.41/0.53/0.79/0.90
```

- **Within the EU the two agree well** (`prc_colc_tot`): Spearman ρ = 0.91 and the ratio Numbeo index / CC is tight at 0.62–0.81. The two sources can cross-validate each other there.
- **Outside the EU they agree only weakly** (ρ = 0.47; ratio 0.18–0.90). Eurostat's CC is much higher than Numbeo implies in Tehran (125.5 vs 23), Havana (176.5 vs 37.8), New Delhi, Astana, Baku, Brasília, Yerevan, Moscow and Chișinău. Plausible but unverified reasons:
  - exchange-rate regime: the CC uses an official rate at 1 July, while Numbeo users report street prices;
  - the international-official basket (imported goods, international schools, private healthcare) diverges from local consumption;
  - the ICSC 5-year survey cycle plus index updating;
  - the half-year gap between the two reference dates.
  Tokyo, Seoul, London, Tel Aviv and the US cities sit at the other end, where Numbeo is relatively higher.
- Conclusion: the two measures are not interchangeable outside the EU. Treat a large disagreement as a flag for low confidence, not as evidence that either source is wrong. Full per-city table:

| locationId | CC ex-rent (Brussels=100) | period | table | Numbeo COL (NYC=100) | ratio / median ratio |
| --- | ---: | --- | --- | ---: | ---: |
| IR-TEHRAN | 125.5 | 2025 | prc_colc_ext | 23 | 0.27 |
| CU-HAVANA | 176.5 | 2026 | prc_colc_ext | 37.78 | 0.32 |
| IN-NEW-DELHI | 71.9 | 2026 | prc_colc_ext | 22.1 | 0.46 |
| KZ-ASTANA | 101.9 | 2026 | prc_colc_ext | 32.8 | 0.48 |
| AZ-BAKU | 102.7 | 2026 | prc_colc_ext | 33.5 | 0.48 |
| BR-BRASILIA | 102.8 | 2026 | prc_colc_ext | 35.5 | 0.51 |
| AM-YEREVAN | 121.3 | 2026 | prc_colc_ext | 43.6 | 0.53 |
| MD-CHISINAU | 104.3 | 2026 | prc_colc_ext | 38 | 0.54 |
| RU-MOSCOW | 135.1 | 2026 | prc_colc_ext | 51.7 | 0.57 |
| CN-BEIJING | 98.7 | 2026 | prc_colc_ext | 37.9 | 0.57 |
| BY-MINSK | 85 | 2026 | prc_colc_ext | 34.5 | 0.60 |
| UA-KYIV | 73.8 | 2026 | prc_colc_ext | 32.7 | 0.66 |
| EG-CAIRO | 54 | 2026 | prc_colc_ext | 24.4 | 0.67 |
| UZ-TASHKENT | 66.6 | 2026 | prc_colc_ext | 30.7 | 0.68 |
| AE-ABU-DHABI | 114.6 | 2026 | prc_colc_ext | 55.1 | 0.71 |
| MY-KUALA-LUMPUR | 78.8 | 2026 | prc_colc_ext | 38.8 | 0.73 |
| VN-HANOI | 57.3 | 2026 | prc_colc_ext | 28.3 | 0.73 |
| QA-DOHA | 101.3 | 2026 | prc_colc_ext | 52 | 0.76 |
| ID-JAKARTA | 54.7 | 2026 | prc_colc_ext | 28.7 | 0.78 |
| JO-AMMAN | 84.2 | 2026 | prc_colc_ext | 44.8 | 0.79 |
| AR-BUENOS-AIRES | 97.9 | 2026 | prc_colc_ext | 52.4 | 0.79 |
| KW-KUWAIT-CITY | 83 | 2026 | prc_colc_ext | 46 | 0.82 |
| SA-RIYADH | 87 | 2026 | prc_colc_ext | 50 | 0.85 |
| MX-MEXICO-CITY | 80.1 | 2026 | prc_colc_ext | 48.9 | 0.91 |
| RO-BUCHAREST | 73.2 | 2026-S2 | prc_colc_tot | 45.3 | 0.92 |
| LT-VILNIUS | 84.4 | 2026-S2 | prc_colc_tot | 52.7 | 0.93 |
| ET-ADDIS-ABABA | 66.6 | 2026 | prc_colc_ext | 42.7 | 0.95 |
| TR-ANKARA | 64.6 | 2026 | prc_colc_ext | 41.7 | 0.96 |
| ZA-PRETORIA | 64 | 2026 | prc_colc_ext | 42.3 | 0.98 |
| LV-RIGA | 83.6 | 2026-S2 | prc_colc_tot | 55.6 | 0.99 |
| GR-ATHENS | 84.8 | 2026-S2 | prc_colc_tot | 56.9 | 1.00 |
| PT-LISBON | 82 | 2026-S2 | prc_colc_tot | 55.2 | 1.00 |
| CA-OTTAWA | 92.4 | 2026 | prc_colc_ext | 62.4 | 1.00 |
| HR-ZAGREB | 79.8 | 2026-S2 | prc_colc_tot | 54.2 | 1.01 |
| SI-LJUBLJANA | 83.5 | 2026-S2 | prc_colc_tot | 57.9 | 1.03 |
| PL-WARSAW | 75.9 | 2026-S2 | prc_colc_tot | 52.7 | 1.03 |
| CY-NICOSIA | 83 | 2026-S2 | prc_colc_tot | 57.7 | 1.03 |
| EE-TALLINN | 90.7 | 2026-S2 | prc_colc_tot | 63.5 | 1.04 |
| IT-ROME | 85.5 | 2026-S2 | prc_colc_tot | 60 | 1.04 |
| ES-MADRID | 83.8 | 2026-S2 | prc_colc_tot | 59.1 | 1.05 |
| CZ-PRAGUE | 81.2 | 2026-S2 | prc_colc_tot | 57.3 | 1.05 |
| BG-SOFIA | 70.3 | 2026-S2 | prc_colc_tot | 50.3 | 1.06 |
| FI-HELSINKI | 102.9 | 2026-S2 | prc_colc_tot | 73.9 | 1.07 |
| BE-BRUSSELS | 100 | 2026-S2 | prc_colc_tot | 71.9 | 1.07 |
| HU-BUDAPEST | 77 | 2026-S2 | prc_colc_tot | 55.5 | 1.07 |
| NL-THE-HAGUE | 103.3 | 2026-S2 | prc_colc_tot | 74.7 | 1.07 |
| SK-BRATISLAVA | 78.3 | 2026-S2 | prc_colc_tot | 56.9 | 1.08 |
| JP-TOKYO | 73.9 | 2026 | prc_colc_ext | 54.3 | 1.09 |
| SE-STOCKHOLM | 106.9 | 2026-S2 | prc_colc_tot | 79.1 | 1.10 |
| DK-COPENHAGEN | 116.5 | 2026-S2 | prc_colc_tot | 86.8 | 1.11 |
| IE-DUBLIN | 102.2 | 2026-S2 | prc_colc_tot | 76.3 | 1.11 |
| AT-VIENNA | 99.6 | 2026-S2 | prc_colc_tot | 74.5 | 1.11 |
| DE-BERLIN | 94 | 2026-S2 | prc_colc_tot | 72.5 | 1.14 |
| NO-OSLO | 117.2 | 2026 | prc_colc_ext | 92.1 | 1.17 |
| FR-PARIS | 96.7 | 2026-S2 | prc_colc_tot | 78.4 | 1.20 |
| AU-CANBERRA | 95.4 | 2026 | prc_colc_ext | 77.7 | 1.21 |
| CH-BERN | 133.2 | 2026 | prc_colc_ext | 108.7 | 1.21 |
| US-WASHINGTON | 111.9 | 2026 | prc_colc_ext | 92.1 | 1.22 |
| CH-GENEVA | 133.2 | 2026 | prc_colc_ext | 111.3 | 1.24 |
| US-SAN-FRANCISCO | 111.9 | 2026 | prc_colc_ext | 94.9 | 1.26 |
| US-NEW-YORK | 117.3 | 2026 | prc_colc_ext | 100 | 1.26 |
| IL-TEL-AVIV | 118.5 | 2026 | prc_colc_ext | 103.9 | 1.30 |
| GB-LONDON | 99.8 | 2026 | prc_colc_ext | 88 | 1.31 |
| KR-SEOUL | 71.8 | 2026 | prc_colc_ext | 64.5 | 1.33 |

## 6. Caveats

- Rents describe the expat-comparable segment (unfurnished, good to very good quality, selected neighbourhoods, a size band that differs by city), surveyed once a year around June. They come from a small number of estate agents, and the publication lag is about 6 months after the survey and 12–18 months relative to today. The location within the city is not stated in the data; it is only in the annual booklet.
- CCs are spatial price-level indices for an international-official basket that includes education and healthcare. They are not CPIs: the ESMS warns that *"a degree of care is therefore required when interpreting the temporal development"*. They move with exchange rates. Brussels = 100, while Numbeo uses New York = 100.
- Energy values are national averages (`geoMatch: "country"`). They are prices per kWh, not monthly bills, and depend on the band chosen (DC or D2).
- Coverage is limited to Eurostat duty stations. There is nothing city-specific for non-capital cities, except the duty stations listed in §2.

## 7. Running the script

```
node scripts/market/fetch-eurostat.mjs                      # fetch (Node 22 global fetch) → src/data/market/sources/eurostat-*/<today>.json
node scripts/market/fetch-eurostat.mjs --print-urls         # curl commands for an offline/proxy setup
DIR=/tmp/es; mkdir -p $DIR; node scripts/market/fetch-eurostat.mjs --print-urls | DIR=$DIR bash
node scripts/market/fetch-eurostat.mjs --from-dir $DIR --retrieved-at 2026-12-02
node scripts/market/fetch-eurostat.mjs --compare-numbeo     # §5 tables (stdout)
```
Options: `--tables a,b`, `--save-raw <dir>`, `--out <dir>`, `--dry-run`. In some sandboxes Node's `fetch` ignores `HTTPS_PROXY` while `curl` honours it. In that case use `--print-urls` and then `--from-dir`. In `--from-dir` mode, `retrievedAt` = `--retrieved-at`, or else the file's modification date. The files in this commit were produced with `--from-dir` from curl downloads made on 2026-12-02.

## 8. Additional country-level series (added 2026-12-03)

Script: `scripts/market/fetch-eurostat-extra.mjs` (run it the same way as the main script, e.g. `--print-urls | DIR=… bash` and then `--from-dir`). Raw downloads were made with curl on 2026-12-03. All three files hold **country-level** observations with `locationId: null`. Instead, each observation has `countryId` (ISO-2, or `EU27_2020`) and `locationIds` (those of our 80 locations that are in that country). `geoMatch` is `"country"` or `"aggregate"`; expanding to locations is left to the consolidator. Each observation's `url` is the table DOI. The exact API query is in `source.url`.

| file | dataset(s) | metrics | coverage / latest |
| --- | --- | --- | --- |
| `eurostat-hicp/2026-12-03.json` (~4 MB, 9 962 obs) | `prc_hicp_minr` (ECOICOP v2, dim `coicop18`; updated 2026-12-01); archived `prc_hicp_midx` (ends 2025-12) | `hicp_total` (coicop18 `TOTAL`, old `CP00`), `hicp_rent` (coicop18 `CP041` "Actual rental payments made for housing", old `CP041` "Actual rentals for housing"); unit index, `base: "2015=100"` (unit `I15`) | 2013-01 → **2026-10**; 30 countries with our cities plus EU27_2020. GB ends 2020-11; US (all-items only) ends 2024-12. Moldova and non-European countries are not covered |
| `eurostat-hbs/2020.json` | `hbs_exp_t134` (unit `PPS_HH`), `hbs_str_t224` (unit `PM`), `lfst_hhantych` | `hbs_pps_hh_{a1,a2,a1_dch,a2_dch}` (PPS per household per year); `hbs_share_<cp01,cp041,cp042,cp043,cp044,cp045,cp07,cp08,cp10,cp11,cp125>_<hhcomp>` (per mille); `hh_size_{cpl_ch,a1_ch}` (persons) | HBS: 30 countries plus EU27_2020 (EU minus SE, plus NO, ME, RS, TR). EU27_2020 has no CP041–CP045 or CP125 shares. Household size: 31 countries plus EU27_2020 |
| `eurostat-ppp/2026-12-03.json` | `prc_ppp_ind` (`PPP_EU27_2020`, `ppp_cat` A01 actual individual consumption; updated 2025-07-10) | `ppp_eur_per_pps_aic` (euro countries); **`ppp_nac_per_pps_aic`** (new metric: other currencies, with the ISO currency code in `currency`, e.g. PLN, CHF, GBP, TRY, USD, JPY) | 2020 and latest (**2024**); 39 countries plus EU27_2020 |

**HICP continuity check.** The [HICP ESMS](https://ec.europa.eu/eurostat/cache/metadata/en/prc_hicp_esms.htm) (3.2, 3.9) says: *"starting with the publication of the January 2026 data, a revised classification (ECOICOP version 2) … is applied for the full series"* and *"Indices are available in the ECOICOP version 2 datasets in the common index reference periods 2025=100 and 2015=100"*. The old series is *"now archived"*. `prc_hicp_minr` therefore already contains the full 2013-01 → 2026-10 history in I15, so no splice is needed. The script takes every month from the new dataset and uses the archived one only for two things:
- **Continuity check:** stored in `source.continuityCheck`, comparing 60 country/metric series over 95–156 overlapping months each.
  - 36 series are identical in every month, and 54 differ by at most 0.05 index points. That is rounding: the old dataset publishes one decimal for some countries, the new one two.
  - Larger differences, all in rent: EE CP041 up to 1.05 points (1.4 %, 2013-03), DE CP041 0.23 (2014-09), PL CP041 0.19, CZ CP041 0.12, BG and SE CP041 0.07. These are small back-revisions or effects of the reclassification.
  - There is no level break at 2025-12 → 2026-01 (e.g. DE all-items 132.80 → 132.65; DE rent 119.23 → 119.48).
- **Gap fill:** months that exist only in the archived series. This applies to GB rent 2013-01 to 2020-11, 95 months, `table: "prc_hicp_midx"`, flagged `u` (low reliability).

Flags are kept in `notes`: `e` estimated, `d` definition differs (US).

**Caveats**
- HICP is a national, all-households index. CP041 measures rents paid by tenants, including regulated and social rents, so it changes far more slowly than market asking rents. Use it only to age an older rent figure (e.g. bring the Eurostat survey from June 2025 forward to the latest month). It is not a city-level market rent indicator.
- HBS 2020 ([HBS ESMS](https://ec.europa.eu/eurostat/cache/metadata/en/hbs_esms.htm)):
  - *"The Cyprus, France and Malta Household Budget Survey Data for the year 2020, have been produced by converting the … data for the year 2015 to 2020 Reference Year prices using the 2020 HICP coefficient"* — so these three are not a 2020 survey.
  - Sweden did not take part. The next round is 2026.
  - CP042 (imputed rent) is included in total spending; *"In 2020 … Czechia and Malta"* imputed no rent, so their CP042 share is about 0 and the other shares are not comparable.
  - The year 2020 itself had distorted (COVID) consumption.
  - PPS values are per household per year, at 2020 prices and parities.
  - Flags `e` (estimated: EU27_2020, FR, CY, MT) and `u` (low reliability) are in `notes`.
- `lfst_hhantych` is EU-LFS data, not HBS. It gives average persons per household for a "couple with resident children" and a "single adult with resident children" (all child ages). DE 2020 is flagged `b` (break in series).
- PPP ([prc_ppp_ind ESMS](https://ec.europa.eu/eurostat/cache/metadata/en/prc_ppp_ind_esms.htm)):
  - The value is national currency per PPS, where EU27_2020 = 1.
  - Eurostat restates current euro-area members in EUR for all years (HR 2020 = 0.66 EUR). BG is still in BGN even though it adopted the euro in 2026, because the data were published in 2025-07.
  - The 2024 value is preliminary: per ESMS 14.1, results are final only at t+36 months.
  - The dataset is labelled "based on COICOP 1999".
  - Non-EU/EFTA/candidate data (US, JP) are for non-commercial reuse only (see §3).
