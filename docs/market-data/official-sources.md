# Official statistics, exchange rates and tariffs (research notes)

Researcher: official-statistics / tariffs. Retrieved 2026-12-02. Contract: `docs/market-data/contract.md`.
All numbers below come from the cited URLs; missing data = `null` with the reason in `notes`.
No access restriction was circumvented: requests used an honest user agent (`biblaia-market-data/1.0`), and pages answering 403/429/bot-checks were skipped and recorded.

## 1. Exchange rates

### ECB euro reference rates — `src/data/market/sources/ecb-exr/2026-12-02.json`
- Script: `scripts/market/fetch-fx.mjs` (`--raw-dir DIR` keeps raw files; `--from-dir DIR` re-normalises saved raw files; `--date`).
- API: `https://data-api.ecb.europa.eu/service/data/EXR/D.<CUR>.EUR.SP00.A?lastNObservations=1&format=jsondata` (daily, `stat: "price"`, referencePeriod = day) and `M.<CUR>.EUR.SP00.A?lastNObservations=13` (monthly averages, `stat: "average"`, referencePeriod `YYYY-MM`, 2025-11 … 2026-11).
- Coverage: 23 currencies × (1 daily + 13 monthly) = 322 observations: USD, AUD, BRL, CAD, CHF, CNY, CZK, DKK, GBP, HUF, IDR, ILS, INR, JPY, KRW, MXN, MYR, NOK, PLN, RON, SEK, TRY, ZAR. Daily = 2026-12-02.
- Metric `fx_<CUR>_per_EUR` (units of CUR per 1 EUR). `locationId` is null (currency-level); `notes` lists the locations using that currency.
- ECB no longer publishes: BGN (last 2025-12-31; Bulgaria uses EUR from 2026-01-01), RUB (suspended 2022-03-01), ARS (2020-10-30), HRK.
- Monthly averages are stored rounded to 12 significant digits (removes binary floating-point noise from the API).
- Licence: ESCB reuse policy — free reuse incl. commercial, source must be cited, modifications must be stated (https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html, https://www.ecb.europa.eu/services/disclaimer/html/index.en.html). `redistributionAllowed: true`.

### Central-bank rates for currencies the ECB does not publish (NOT in repo — licence unclear)
Fetched by the same script into `<raw-dir>/central-bank-fx/<date>.json`; written to `src/data/market/sources/central-bank-fx/` only with `--include-unclear` (contract rule 5 — reuse terms not verified per bank). Obtained 2026-12-02/03 (11 of 21):

| CUR | bank | URL | value per EUR |
| --- | --- | --- | --- |
| GEL | National Bank of Georgia | https://nbg.gov.ge/gw/api/ct/monetarypolicy/currencies/en/json/ | 2.813 (valid 2026-12-03) |
| RUB | Bank of Russia | https://www.cbr.ru/scripts/XML_daily_eng.asp | 90.5746 (2026-12-03) |
| UAH | National Bank of Ukraine | https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json | 49.1148 (2026-12-03) |
| UZS | Central Bank of Uzbekistan | https://cbu.uz/en/arkhiv-kursov-valyut/json/ | 13127.83 |
| BYN | National Bank of Belarus | https://api.nbrb.by/exrates/rates?periodicity=0 | 3.2985 |
| MDL | National Bank of Moldova | https://www.bnm.md/en/official_exchange_rates?get_xml=1&date=DD.MM.YYYY | 20.1500 |
| AZN | Central Bank of Azerbaijan | https://www.cbar.az/currencies/DD.MM.YYYY.xml | 1.8465 |
| KZT | National Bank of Kazakhstan | https://nationalbank.kz/rss/get_rates.cfm?fdate=DD.MM.YYYY | 497.45 |
| AMD | Central Bank of Armenia | https://api.cba.am/exchangerates.asmx (SOAP `ExchangeRatesLatest`) | 390.71 |
| ARS | BCRA | https://api.bcra.gob.ar/estadisticascambiarias/v1.0/Cotizaciones | 1756.062 (2026-12-01) |
| TMT | Central Bank of Turkmenistan | https://www.cbt.tm/kurs/kurs_today_en.html | 3.8010 (2026-12-03) |

Not obtained (official source recorded): EGP (cbe.org.eg firewall "Request Rejected"), IRR (cbi.ir unreachable), QAR (qcb.gov.qa unreachable; USD peg), SAR (sama.gov.sa JS widget; USD peg), AED (centralbank.ae Cloudflare 403; USD peg), KWD (cbk.gov.kw rates page 404), JOD (cbj.gov.jo page 404; USD peg), CUP (bc.gob.cu unreachable), ETB (nbe.gov.et table rendered by JS), VND (sbv.gov.vn WAF 403). For the four USD-pegged currencies a consolidator could cross via ECB USD only if it cites the peg from an official page.

## 2. World Bank ICP / WDI

### ICP 2021 — `src/data/market/sources/worldbank-icp/2021.json` (script `scripts/market/fetch-worldbank.mjs`)
- API source 90 "ICP 2021" (`https://api.worldbank.org/v2/sources/90/...`), reference year 2021 (database also has 2017; 2018–2023 cells are empty for PLIs). Latest ICP round in the API; ICP 2024 is not in the API yet.
- Category-level price levels ARE openly available: classification `PX.WL` = price level index (World = 100) → metric `icp_pli_<cat>`; `PPPGlob` = PPP (LCU per US$) → `icp_ppp_<cat>`. Categories: hfce (9100000), hh_ex_housing (9260000, household consumption without housing — useful for "ex-rent"), aic, food (1101000), housing_utilities (9060000), transport, transport_services, restaurants_hotels, clothing, furnishings, communication, gdp.
- Coverage: 1808 observations, 77 locations; PLIs for 75 locations. Missing: RU-MOSCOW, CU-HAVANA (not in ICP 2021 results), VA-VATICAN-CITY (not an economy), IR-TEHRAN and TM-ASHGABAT (PPPs published, PLIs not).
- `PA.NUS.PPPC.RF` (price level ratio) no longer exists in the API ("indicator not found / archived").

### WDI — `src/data/market/sources/worldbank-wdi/2026-12-02.json`
- `PA.NUS.PRVT.PP` (PPP, household final consumption, LCU per intl $) → `wdi_ppp_hfce`; `PA.NUS.PPP` → `wdi_ppp_gdp`; `PA.NUS.FCRF` (official exchange rate, LCU per US$, period average) → `wdi_fx_lcu_per_usd`. Most recent non-empty value (`mrnev=1`), mostly 2025 (WDI updated 2026-11-11); values older than 2020 dropped (CUB, TKM). 233 observations, 78 locations. Post-2021 PPPs are World Bank extrapolations.
- Licence: World Bank Data Catalog default CC BY 4.0 (https://datacatalog.worldbank.org/public-licenses). `redistributionAllowed: true` (attribution).
- Limitations: national averages (geoMatch `country`), resident household baskets — not expatriate/diplomatic baskets, not city-specific (capital-city premiums for e.g. London, Paris, New York are invisible); ICP reference year 2021 is 5 years old and pre-dates the 2022–23 inflation wave and large FX moves (e.g. TRY, ARS, EGP); PLIs are World = 100 (rebase for comparisons).

## 3. OECD
- Useful and fetched (script `scripts/market/fetch-oecd.mjs`), but output kept OUT of the repo by default: `OECD.SDD.TPS,DSD_PPP_M@DF_PP_CPL_M` "Monthly comparative price levels" (HFCE PPP / exchange rate; US = 100; latest 2026-10; 38 OECD members, 46 of our locations) → `oecd_cpl_hfce`; `OECD.SDD.TPS,DSD_PPP@DF_PPP_CPL` "PPP detailed results, 2022 onwards: Price level indices" (Eurostat-OECD programme, 2024 preliminary, base USA/OECD/EU27; food, housing+utilities, transport, restaurants, …) → `oecd_pli_<cat>` (50 locations). 546 observations.
- Licence: OECD states CC BY 4.0, but its terms page (oecd.org) served a Cloudflare challenge, so `redistributionAllowed: "unclear"` pending the lead's check; run with `--include-unclear` to write `src/data/market/sources/oecd-ppp/<date>.json`.
- Also exist (not fetched, index-only, no levels): `DSD_RHPI@DF_RHPI_ALL` (house/rent price indices), `DSD_AN_HOUSE_PRICES@DF_HOUSE_PRICES`, `DSD_PRICES@DF_PRICES_ALL` (CPIs — could age ICP 2021 PLIs forward).

## 4. Official public-transport fares — `src/data/market/sources/official-transport/2026-12-02.json`
Manual extraction (no script); metrics `transport_single`, `transport_monthly`, `stat: "tariff"`, field `product` = fare product. 40 observations, 16 values.
- Single fare obtained (12): London (TfL Unified API, PAYG Zone 1 peak 3.10 GBP), Berlin (VBB, AB 4.00 EUR), Vienna (Wiener Linien, 3.30 EUR **valid from 2027-01-01**; 2026 price not in HTML), Madrid (CRTM, EMT bus 1.50 EUR; metro zone A 1.50–2.00 range), Washington (WMATA bus 2.25 USD; rail 2.25–6.75 range), New York (MTA 3.00 USD), Istanbul (İETT 46.20 TRY, from tariff image), Ankara (EGO 40.00 TRY), Baku (ministry, metro 0.60 AZN), Yerevan (municipality, 150 AMD — 2025, 2026 not confirmed), Tokyo (Tokyo Metro minimum 180 JPY; 180–330 range), Seoul (1,550 KRW).
- Monthly obtained (4 + 1 range): Berlin 113.00 EUR, Madrid 32.70 EUR, Istanbul 3,628.00 TRY, Seoul 68,200 KRW (60 rides/30 days); Washington 72–216 USD range only. NYC has no monthly product (MetroCard retired; OMNY 7-day cap $35); Ankara only student pass; Tokyo commuter passes are route-specific.
- Blocked / not found (8): Paris (IDFM 403, RATP Cloudflare), Brussels (STIB 429), Rome (ATAC ShieldSquare), Warsaw (ZTM/WTP 403), Abu Dhabi (admobility.gov.ae Access Denied), Beijing (bjsubway.com unreachable), New Delhi (DMRC client-side + Cloudflare), Astana (no official page found).
- Reuse: fares are public factual information; TfL data under TfL open-data terms (attribution "Powered by TfL Open Data").

## 5. Household energy (non-EU) — `src/data/market/sources/official-energy/2026-12-02.json`
Manual extraction; tiered tariffs given per band (extra field `band`). No monthly bills were computed. 27 observations, 16 values.
- Washington / New York: EIA (public domain) average residential electricity price, Sep 2026 (DC 25.82, NY state 28.42 US cents/kWh → stored in USD, `stat: "average"`, NY is state-level `geoMatch: "region"`), and residential gas annual 2025 (DC 16.68, NY 17.60 USD per Mcf, new metric `gas_mcf`). These are average prices paid, not tariffs.
- Tokyo: TEPCO EP 従量電灯B energy charge 29.85 / 36.45 / 40.54 JPY/kWh (0–120 / 120–300 / >300 kWh), excl. basic charge, fuel-cost adjustment and renewable surcharge.
- Seoul: KEPCO residential low-voltage, non-summer 120.0 / 214.6 / 307.3 KRW/kWh (applied 2023-11-09); the KEPCO page itself says a 1 October revision is not yet reflected — possibly outdated.
- Baku: Tariff Council household electricity 0.084 / 0.100 / 0.150 AZN/kWh (0–200 / 200–300 / >300 kWh/month, VAT incl.) and gas 0.125 / 0.220 / 0.300 AZN/m³ (annual 0–1200 / 1200–2500 / >2500 m³; new metric `gas_m3`).
- Not obtained: Istanbul/Ankara (EPDK tables rendered client-side), Yerevan (psrc.am 404), Abu Dhabi (ADDC 403), Astana, Beijing, New Delhi (not located/parsed in time), city gas for Tokyo/Seoul/Turkey.

## New metrics / fields proposed (lead to add to contract §3)
`icp_pli_<cat>`, `icp_ppp_<cat>`, `wdi_ppp_hfce`, `wdi_ppp_gdp`, `wdi_fx_lcu_per_usd`, `oecd_cpl_hfce`, `oecd_pli_<cat>`, `gas_mcf`, `gas_m3`; fields `base` (indices), `product` (transport), `band` (tiered tariffs); `geoMatch: "region"` (state/utility-area level).
