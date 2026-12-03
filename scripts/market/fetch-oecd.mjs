#!/usr/bin/env node
// OECD comparative price levels for the market-data base (contract: docs/market-data/contract.md).
//
//  1. DSD_PPP_M@DF_PP_CPL_M  "Monthly comparative price levels" (OECD.SDD.TPS): ratio of PPPs for
//     household (private) final consumption to exchange rates, OECD members, latest month,
//     counterpart = United States (United States = 100).            metric oecd_cpl_hfce
//  2. DSD_PPP@DF_PPP_CPL     "PPP detailed results, 2022 onwards: Price level indices"
//     (joint Eurostat-OECD PPP programme, 48 countries), latest year, base USA (= 100),
//     selected analytical categories.                                metric oecd_pli_<category>
//
// Country-level national averages (geoMatch "country").
// Licence: OECD content/data are stated to be CC BY 4.0 (since 2024), but the OECD terms page
// could not be read from the build environment (Cloudflare challenge), so redistribution is
// recorded as "unclear" (contract rule 5): the normalised file is written next to the raw files
// unless --include-unclear is passed, in which case it goes to src/data/market/sources/oecd-ppp/.
//
// Usage: node scripts/market/fetch-oecd.mjs [--date YYYY-MM-DD] [--raw-dir DIR] [--include-unclear]
//        node scripts/market/fetch-oecd.mjs --from-dir DIR [--include-unclear]

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (n, d = null) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const today = opt('--date', new Date().toISOString().slice(0, 10));
const fromDir = opt('--from-dir');
const rawDir = fromDir || opt('--raw-dir') || mkdtempSync(join(tmpdir(), 'oecd-raw-'));
const outBase = args.includes('--include-unclear') ? opt('--out-dir', join(ROOT, 'src', 'data', 'market', 'sources')) : rawDir;
const SCRIPT = 'scripts/market/fetch-oecd.mjs';
const API = 'https://sdmx.oecd.org/public/rest/data';

const ISO3 = {
  AT: 'AUT', BE: 'BEL', BG: 'BGR', DE: 'DEU', DK: 'DNK', GB: 'GBR', FR: 'FRA', ES: 'ESP', EE: 'EST', TR: 'TUR',
  IE: 'IRL', IT: 'ITA', CY: 'CYP', LV: 'LVA', LT: 'LTU', NL: 'NLD', NO: 'NOR', PL: 'POL', PT: 'PRT', RO: 'ROU',
  GR: 'GRC', SK: 'SVK', SI: 'SVN', HU: 'HUN', SE: 'SWE', CH: 'CHE', CZ: 'CZE', FI: 'FIN', HR: 'HRV', AU: 'AUS',
  US: 'USA', JP: 'JPN', IL: 'ISR', CA: 'CAN', KR: 'KOR', MX: 'MEX',
};
const CATS = {
  E011: 'hfce', A01: 'aic', A0101: 'food', A0103: 'clothing', A0104: 'housing_utilities', A0105: 'furnishings',
  A0107: 'transport', A0108: 'communication', A0111: 'restaurants', A0: 'gdp',
};

const curl = (url, file) => execFileSync('curl', ['-sS', '-L', '--fail', '--max-time', '180', '-o', join(rawDir, file), url], { stdio: ['ignore', 'ignore', 'inherit'] });

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...rest] = rows;
  return rest.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h.replace(/^﻿/, ''), r[i]])));
}

const obs = (o) => ({
  locationId: null, sourceGeo: null, geoMatch: 'country', metric: null, value: null, currency: null, unit: 'index',
  stat: 'index', base: 'United States=100', referencePeriod: null, n: null, range: { low: null, high: null, type: null },
  url: null, table: null, page: null, notes: '', ...o,
});

function main() {
  const d = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'normative-data.json'), 'utf8'));
  const ids = [...new Set(d.missions.map((m) => m.locationId).filter(Boolean))].sort();
  const areas = [...new Set(ids.map((i) => ISO3[i.slice(0, 2)]).filter(Boolean))].sort().join('+');
  const urlM = `${API}/OECD.SDD.TPS,DSD_PPP_M@DF_PP_CPL_M,/${areas}.M.CPL.IX.USD.USA?lastNObservations=1&dimensionAtObservation=AllDimensions&format=csvfilewithlabels`;
  const urlA = `${API}/OECD.SDD.TPS,DSD_PPP@DF_PPP_CPL,/${areas}.A.PL.${Object.keys(CATS).join('+')}.IX.USA?lastNObservations=1&dimensionAtObservation=AllDimensions&format=csvfilewithlabels`;
  if (!fromDir) { mkdirSync(rawDir, { recursive: true }); curl(urlM, 'oecd-cpl-monthly.csv'); curl(urlA, 'oecd-pli-annual.csv'); }

  const out = [];
  const byIso = (rows) => { const m = {}; for (const r of rows) (m[r.REF_AREA] ||= []).push(r); return m; };
  const monthly = byIso(parseCsv(readFileSync(join(rawDir, 'oecd-cpl-monthly.csv'), 'utf8')));
  const annual = byIso(parseCsv(readFileSync(join(rawDir, 'oecd-pli-annual.csv'), 'utf8')));
  for (const id of ids) {
    const iso = ISO3[id.slice(0, 2)];
    if (!iso) continue;
    for (const r of monthly[iso] || []) {
      if (r.OBS_VALUE === '' || r.COUNTERPART_AREA !== 'USA') continue;
      out.push(obs({ locationId: id, sourceGeo: `${iso} (${r['Reference area']})`, metric: 'oecd_cpl_hfce', value: r.OBS_VALUE,
        referencePeriod: r.TIME_PERIOD, url: urlM.replace(areas, iso), table: 'OECD DSD_PPP_M@DF_PP_CPL_M',
        notes: 'OECD monthly comparative price level: PPP for household final consumption / exchange rate, United States = 100. Monthly PPPs are OECD extrapolations of 2022 benchmark PPPs with CPI inflation; national average, not city-specific.' }));
    }
    for (const r of annual[iso] || []) {
      if (r.OBS_VALUE === '') continue;
      out.push(obs({ locationId: id, sourceGeo: `${iso} (${r['Reference area']})`, metric: `oecd_pli_${CATS[r.ANALYTICAL_CATEGORIES]}`, value: r.OBS_VALUE,
        referencePeriod: r.TIME_PERIOD, url: urlA.replace(areas, iso).replace(Object.keys(CATS).join('+'), r.ANALYTICAL_CATEGORIES), table: 'OECD DSD_PPP@DF_PPP_CPL',
        notes: `Eurostat-OECD PPP programme price level index — ${r['Analytical categories']}, United States = 100. ${r.TIME_PERIOD >= '2023' ? 'Preliminary (per OECD dataflow description). ' : ''}National average, not city-specific.` }));
    }
  }
  const dir = join(outBase, 'oecd-ppp');
  mkdirSync(dir, { recursive: true });
  const f = join(dir, `${today}.json`);
  writeFileSync(f, JSON.stringify({ sourceId: 'oecd-ppp', retrievedAt: today, script: SCRIPT, licence: 'OECD terms (stated CC BY 4.0; not verified — redistributionAllowed "unclear")', observations: out }, null, 2) + '\n');
  console.log(`wrote ${f} (${out.length} observations; ${new Set(out.map((o) => o.locationId)).size} locations)`);
}

main();
