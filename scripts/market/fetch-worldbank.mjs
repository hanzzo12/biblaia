#!/usr/bin/env node
// World Bank price-level data for the market-data base (contract: docs/market-data/contract.md).
//
//  1. ICP 2021 database (World Bank API source 90, "ICP 2021", reference year 2021):
//     price level indices (World = 100) and PPPs (LCU per US$) for household
//     consumption and selected expenditure categories (food, housing+utilities,
//     transport, restaurants & hotels, ...).
//     -> src/data/market/sources/worldbank-icp/2021.json
//  2. World Development Indicators (source 2), most recent non-empty value:
//     PA.NUS.PRVT.PP (PPP conversion factor, household final consumption, LCU per intl $),
//     PA.NUS.PPP (PPP conversion factor, GDP), PA.NUS.FCRF (official exchange rate, LCU per US$, period average).
//     -> src/data/market/sources/worldbank-wdi/<date>.json
//
// All values are COUNTRY-LEVEL national averages (geoMatch "country"), one observation
// per calculator location in that country. Licence: CC BY 4.0 (World Bank Data Catalog default).
//
// Usage: node scripts/market/fetch-worldbank.mjs [--date YYYY-MM-DD] [--raw-dir DIR] [--out-dir DIR]
//        node scripts/market/fetch-worldbank.mjs --from-dir DIR
// Downloads use `curl` (honours the environment's HTTPS proxy).

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (n, d = null) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const today = opt('--date', new Date().toISOString().slice(0, 10));
const fromDir = opt('--from-dir');
const rawDir = fromDir || opt('--raw-dir') || mkdtempSync(join(tmpdir(), 'wb-raw-'));
const outDir = opt('--out-dir', join(ROOT, 'src', 'data', 'market', 'sources'));
const SCRIPT = 'scripts/market/fetch-worldbank.mjs';
const API = 'https://api.worldbank.org/v2';
const MIN_WDI_YEAR = 2020;

const ISO3 = {
  AT: 'AUT', BE: 'BEL', BG: 'BGR', DE: 'DEU', DK: 'DNK', GB: 'GBR', FR: 'FRA', ES: 'ESP', EE: 'EST', TR: 'TUR',
  IE: 'IRL', IT: 'ITA', CY: 'CYP', LV: 'LVA', LT: 'LTU', MD: 'MDA', NL: 'NLD', NO: 'NOR', PL: 'POL', PT: 'PRT',
  RO: 'ROU', GR: 'GRC', SK: 'SVK', SI: 'SVN', HU: 'HUN', SE: 'SWE', CH: 'CHE', CZ: 'CZE', FI: 'FIN', HR: 'HRV',
  AU: 'AUS', AR: 'ARG', AZ: 'AZE', US: 'USA', BY: 'BLR', BR: 'BRA', EG: 'EGY', TM: 'TKM', JP: 'JPN', JO: 'JOR',
  IL: 'ISR', IN: 'IND', ID: 'IDN', IR: 'IRN', QA: 'QAT', CA: 'CAN', KR: 'KOR', MY: 'MYS', MX: 'MEX', RU: 'RUS',
  ZA: 'ZAF', AM: 'ARM', SA: 'SAU', UZ: 'UZB', UA: 'UKR', KW: 'KWT', KZ: 'KAZ', CN: 'CHN', CU: 'CUB', ET: 'ETH',
  AE: 'ARE', VN: 'VNM',
  // VA (Holy See) is not an ICP/WDI economy -> no observation (see docs).
};

// ICP 2021 expenditure series -> metric suffix
const ICP_SERIES = {
  9100000: ['hfce', 'Household and NPISH final consumption expenditure'],
  9260000: ['hh_ex_housing', 'Individual consumption expenditure by households, without housing'],
  9020000: ['aic', 'Actual individual consumption'],
  1101000: ['food', 'Food and non-alcoholic beverages'],
  9060000: ['housing_utilities', 'Actual housing, water, electricity, gas and other fuels'],
  1107000: ['transport', 'Transport'],
  1107300: ['transport_services', 'Transport services'],
  1111000: ['restaurants_hotels', 'Restaurants and hotels'],
  1103000: ['clothing', 'Clothing and footwear'],
  1105000: ['furnishings', 'Furnishings, household equipment and routine household maintenance'],
  1108000: ['communication', 'Communication'],
  1000000: ['gdp', 'Gross domestic product'],
};
const ICP_CLASS = {
  'PX.WL': { prefix: 'icp_pli_', unit: 'index', stat: 'index', base: 'World=100', label: 'Price level index (World = 100)' },
  PPPGlob: { prefix: 'icp_ppp_', unit: 'LCU per US$', stat: 'index', base: 'US$=1', label: 'Purchasing power parity (US$ = 1)' },
};
const WDI = {
  'PA.NUS.PRVT.PP': ['wdi_ppp_hfce', 'LCU per international $', 'PPP conversion factor, households and NPISHs final consumption expenditure (LCU per international $)'],
  'PA.NUS.PPP': ['wdi_ppp_gdp', 'LCU per international $', 'PPP conversion factor, GDP (LCU per international $)'],
  'PA.NUS.FCRF': ['wdi_fx_lcu_per_usd', 'LCU per US$', 'Official exchange rate (LCU per US$, period average)'],
};

function curl(url, file) {
  execFileSync('curl', ['-sS', '-L', '--fail', '--max-time', '120', '-o', join(rawDir, file), url], { stdio: ['ignore', 'ignore', 'inherit'] });
}
const readJson = (f) => JSON.parse(readFileSync(join(rawDir, f), 'utf8'));

function locations() {
  const d = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'normative-data.json'), 'utf8'));
  const ids = [...new Set(d.missions.map((m) => m.locationId).filter(Boolean))];
  const names = Object.fromEntries(d.locations.map((l) => [l.id, l]));
  return { ids, names };
}

const obs = (o) => ({
  locationId: null, sourceGeo: null, geoMatch: 'country', metric: null, value: null, currency: null, unit: null,
  stat: 'index', referencePeriod: null, n: null, range: { low: null, high: null, type: null },
  url: null, table: null, page: null, notes: '', ...o,
});

function main() {
  const { ids } = locations();
  const iso3s = [...new Set(ids.map((id) => ISO3[id.slice(0, 2)]).filter(Boolean))].sort();
  const icpUrl = `${API}/sources/90/country/${iso3s.join(';')}/series/${Object.keys(ICP_SERIES).join(';')}/classification/${Object.keys(ICP_CLASS).join(';')}/time/YR2021?format=json&per_page=20000`;
  const wdiUrl = (ind) => `${API}/country/${iso3s.join(';')}/indicator/${ind}?format=json&mrnev=1&per_page=1000`;
  if (!fromDir) {
    mkdirSync(rawDir, { recursive: true });
    curl(icpUrl, 'icp2021.json');
    for (const ind of Object.keys(WDI)) curl(wdiUrl(ind), `wdi-${ind}.json`);
  }

  // --- ICP 2021 ---
  const icp = readJson('icp2021.json');
  const byIso = {};
  for (const r of icp.source.data) {
    const v = Object.fromEntries(r.variable.map((x) => [x.concept, x]));
    if (r.value == null) continue;
    (byIso[v.Country.id] ||= []).push({ country: v.Country.value, series: v.Series.id, cls: v.Classification.id, year: v.Time.value, value: r.value });
  }
  const icpObs = [];
  for (const id of ids.sort()) {
    const iso = ISO3[id.slice(0, 2)];
    for (const r of byIso[iso] || []) {
      const [suffix, label] = ICP_SERIES[r.series];
      const c = ICP_CLASS[r.cls];
      icpObs.push(obs({
        locationId: id, sourceGeo: `${iso} (${r.country})`, metric: c.prefix + suffix, value: String(r.value),
        currency: r.cls === 'PPPGlob' ? 'LCU' : null, unit: c.unit, stat: c.stat, base: c.base, referencePeriod: r.year,
        url: `${API}/sources/90/country/${iso}/series/${r.series}/classification/${r.cls}/time/YR2021?format=json`,
        table: `World Bank ICP 2021 (source 90), series ${r.series}, classification ${r.cls}`,
        notes: `${c.label} — ${label}. National average for ${r.country}, ICP reference year 2021 (not the city, not an expatriate basket).`,
      }));
    }
  }

  // --- WDI ---
  const wdiObs = [];
  for (const [ind, [metric, unit, label]] of Object.entries(WDI)) {
    const j = readJson(`wdi-${ind}.json`);
    if (!Array.isArray(j) || !Array.isArray(j[1])) { console.warn(`! WDI ${ind}: unexpected response`); continue; }
    const byC = Object.fromEntries(j[1].filter((r) => r.value != null).map((r) => [r.countryiso3code, r]));
    for (const id of ids) {
      const iso = ISO3[id.slice(0, 2)];
      const r = byC[iso];
      if (!r) continue;
      // Stale "most recent" values (e.g. CUB official rate 1974) are not useful here.
      if (+r.date < MIN_WDI_YEAR) { console.warn(`! WDI ${ind} ${iso}: latest value is ${r.date} (< ${MIN_WDI_YEAR}), skipped`); continue; }
      wdiObs.push(obs({
        locationId: id, sourceGeo: `${iso} (${r.country.value})`, metric, value: String(r.value), currency: 'LCU', unit,
        stat: metric.startsWith('wdi_fx') ? 'average' : 'index', referencePeriod: r.date,
        url: `${API}/country/${iso}/indicator/${ind}?format=json&mrnev=1`, table: `WDI ${ind}`,
        notes: `${label}. National average; most recent non-empty year in WDI (last updated ${j[0].lastupdated}). For years after the latest ICP benchmark (2021) PPPs are World Bank extrapolations/estimates.`,
      }));
    }
  }

  const write = (sourceId, name, observations) => {
    const dir = join(outDir, sourceId);
    mkdirSync(dir, { recursive: true });
    const f = join(dir, `${name}.json`);
    writeFileSync(f, JSON.stringify({ sourceId, retrievedAt: today, script: SCRIPT, licence: 'CC BY 4.0 (World Bank)', observations }, null, 2) + '\n');
    console.log(`wrote ${f} (${observations.length} observations; ${new Set(observations.map((o) => o.locationId)).size} locations)`);
  };
  write('worldbank-icp', '2021', icpObs);
  write('worldbank-wdi', today, wdiObs);
  const covered = new Set(icpObs.filter((o) => o.metric === 'icp_pli_hfce').map((o) => o.locationId));
  console.log('ICP 2021 icp_pli_hfce missing for:', ids.filter((i) => !covered.has(i)).join(', ') || '-');
  console.log(`raw files in ${rawDir}`);
}

main();
