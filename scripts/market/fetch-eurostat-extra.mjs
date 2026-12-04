#!/usr/bin/env node
// Eurostat — დამატებითი (ქვეყნის დონის) სერიები → ნორმალიზებული დაკვირვებები (docs/market-data/contract.md §2).
//
//   eurostat-hicp/<retrievedAt>.json   HICP თვიური ინდექსი, I15 (2015=100): hicp_total, hicp_rent
//       წყარო: prc_hicp_minr (ECOICOP v2, coicop18 TOTAL / CP041) მთელი პერიოდისთვის 2013-01 → ბოლო თვე;
//       prc_hicp_midx (ძველი ECOICOP, CP00 / CP041, ≤2025-12) — მხოლოდ გადაფარვის შემოწმება და ხარვეზის შევსება.
//   eurostat-hbs/2020.json             HBS 2020: hbs_exp_t134 (PPS/შინამეურნეობა) → hbs_pps_hh_<hhcomp>;
//       hbs_str_t224 (‰) → hbs_share_<coicop>_<hhcomp>; lfst_hhantych 2020 → hh_size_<phhcomp>
//   eurostat-ppp/<retrievedAt>.json    prc_ppp_ind PPP_EU27_2020, A01 (AIC), 2020 + ბოლო წელი:
//       ppp_eur_per_pps_aic (ევროს ქვეყნები) / ppp_nac_per_pps_aic (სხვა ვალუტა; currency = ვალუტის კოდი)
//
// ყველა დაკვირვება ქვეყნის დონისაა: locationId = null, countryId = ISO-2 (ან "EU27_2020"),
// locationIds = ამ ქვეყანაში არსებული ჩვენი 80 ლოკაციიდან, geoMatch = "country" | "aggregate".
// (თითო ლოკაციაზე გამრავლება consolidator-ის საქმეა — ასე ფაილი ~1.5-ჯერ პატარაა და EU27/LU/MT-იც ეტევა.)
//
// გამოყენება (როგორც fetch-eurostat.mjs):
//   node scripts/market/fetch-eurostat-extra.mjs --print-urls          # curl ბრძანებები
//   node scripts/market/fetch-eurostat-extra.mjs --from-dir <dir> [--retrieved-at YYYY-MM-DD] [--parts hicp,hbs,ppp] [--hicp-since 2013-01]
//   node scripts/market/fetch-eurostat-extra.mjs                       # global fetch (თუ Node-ს proxy არ სჭირდება)
// ფაილის სახელი <dir>/<key>.json, key ∈ hicp_minr, hicp_midx, hbs_t134, hbs_t224, hh_size, ppp.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = 'scripts/market/fetch-eurostat-extra.mjs';
const API = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data';
const ESMS = (code) => `https://ec.europa.eu/eurostat/cache/metadata/en/${code}.htm`;
const HBS_COICOP = ['CP01', 'CP041', 'CP042', 'CP043', 'CP044', 'CP045', 'CP07', 'CP08', 'CP10', 'CP11', 'CP125'];
const HBS_HH = ['A1', 'A2', 'A1_DCH', 'A2_DCH'];
const HH_SIZE = ['CPL_CH', 'A1_CH'];

const DOWNLOADS = {
  hicp_minr: { table: 'prc_hicp_minr', url: `${API}/prc_hicp_minr?format=JSON&lang=EN&unit=I15&coicop18=TOTAL&coicop18=CP041&sinceTimePeriod=2013-01`, esms: ESMS('prc_hicp_esms') },
  hicp_midx: { table: 'prc_hicp_midx', url: `${API}/prc_hicp_midx?format=JSON&lang=EN&unit=I15&coicop=CP00&coicop=CP041&sinceTimePeriod=2013-01`, esms: ESMS('prc_hicp_esms') },
  hbs_t134: { table: 'hbs_exp_t134', url: `${API}/hbs_exp_t134?format=JSON&lang=EN&time=2020&unit=PPS_HH${HBS_HH.map((h) => `&hhcomp=${h}`).join('')}`, esms: ESMS('hbs_esms') },
  hbs_t224: { table: 'hbs_str_t224', url: `${API}/hbs_str_t224?format=JSON&lang=EN&time=2020${HBS_HH.map((h) => `&hhcomp=${h}`).join('')}${HBS_COICOP.map((c) => `&coicop=${c}`).join('')}`, esms: ESMS('hbs_esms') },
  hh_size: { table: 'lfst_hhantych', url: `${API}/lfst_hhantych?format=JSON&lang=EN&time=2020&agechild=TOTAL&n_child=TOTAL${HH_SIZE.map((p) => `&phhcomp=${p}`).join('')}`, esms: ESMS('lfst_hh_esms') },
  ppp: { table: 'prc_ppp_ind', url: `${API}/prc_ppp_ind?format=JSON&lang=EN&na_item=PPP_EU27_2020&ppp_cat=A01&sinceTimePeriod=2020`, esms: ESMS('prc_ppp_ind_esms') },
};
const PARTS = { hicp: ['hicp_minr', 'hicp_midx'], hbs: ['hbs_t134', 'hbs_t224', 'hh_size'], ppp: ['ppp'] };

const LICENCE = {
  licence: 'CC BY 4.0 (Eurostat copyright notice; Commission Decision 2011/833/EU)',
  licenceUrl: 'https://ec.europa.eu/eurostat/web/main/help/copyright-notice',
  redistributionAllowed: true,
  attribution: 'Source: Eurostat',
  conditions: 'Reuse authorised provided the source is acknowledged; modifications must be indicated. Data for countries other than EU, EFTA and EU candidate countries (e.g. US, JP) may not be reused commercially (non-commercial reuse unrestricted).',
};

const AGGREGATES_KEEP = new Set(['EU27_2020']);
const COUNTRY_TO_ISO = { EL: 'GR', UK: 'GB' };
// prc_ppp_ind: ეროვნული ვალუტა, რომელშიც PPP არის გამოხატული (მონაცემთა გამოქვეყნების დროს; ევროზონის
// ქვეყნების სერიები Eurostat-ს მთლიანად ევროში აქვს გადაყვანილი, მაგ. HR 2020 = 0.66).
const PPP_CURRENCY = {
  EU27_2020: 'EUR', BE: 'EUR', DE: 'EUR', EE: 'EUR', IE: 'EUR', EL: 'EUR', ES: 'EUR', FR: 'EUR', HR: 'EUR', IT: 'EUR', CY: 'EUR',
  LV: 'EUR', LT: 'EUR', LU: 'EUR', MT: 'EUR', NL: 'EUR', AT: 'EUR', PT: 'EUR', SI: 'EUR', SK: 'EUR', FI: 'EUR', ME: 'EUR', XK: 'EUR',
  BG: 'BGN', CZ: 'CZK', DK: 'DKK', HU: 'HUF', PL: 'PLN', RO: 'RON', SE: 'SEK', IS: 'ISK', NO: 'NOK', CH: 'CHF', UK: 'GBP',
  TR: 'TRY', US: 'USD', JP: 'JPY', AL: 'ALL', RS: 'RSD', MK: 'MKD', BA: 'BAM',
};

function parseArgs(argv) {
  const a = { hicpSince: '2013-01', fromDir: null, retrievedAt: null, parts: Object.keys(PARTS), out: path.join(ROOT, 'src/data/market/sources'), printUrls: false, saveRaw: null };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i]; const v = () => argv[++i];
    if (k === '--from-dir') a.fromDir = v();
    else if (k === '--retrieved-at') a.retrievedAt = v();
    else if (k === '--parts') a.parts = v().split(',').map((s) => s.trim()).filter(Boolean);
    else if (k === '--out') a.out = path.resolve(v());
    else if (k === '--save-raw') a.saveRaw = v();
    else if (k === '--hicp-since') a.hicpSince = v();
    else if (k === '--print-urls') a.printUrls = true;
    else throw new Error(`unknown argument: ${k}`);
  }
  for (const p of a.parts) if (!PARTS[p]) throw new Error(`unknown part ${p}`);
  if (a.retrievedAt && !/^\d{4}-\d{2}-\d{2}$/.test(a.retrievedAt)) throw new Error('--retrieved-at must be YYYY-MM-DD');
  return a;
}

// ---- JSON-stat 2.0 ----
function* cells(j) {
  const ids = j.id; const size = j.size;
  const cats = ids.map((d) => { const arr = []; for (const [k, v] of Object.entries(j.dimension[d].category.index)) arr[v] = k; return arr; });
  const decode = (kStr) => { let k = Number(kStr); const c = {}; for (let i = ids.length - 1; i >= 0; i--) { c[ids[i]] = cats[i][k % size[i]]; k = Math.floor(k / size[i]); } return c; };
  const value = j.value || {}; const status = j.status || {};
  for (const k of new Set([...Object.keys(value), ...Object.keys(status)])) yield { ...decode(k), value: k in value ? value[k] : null, status: status[k] ?? null };
}
const label = (j, dim, code) => j.dimension?.[dim]?.category?.label?.[code] ?? code;
const annotation = (j, type) => (j.extension?.annotation || []).find((a) => a.type === type);
const dec = (v) => { if (v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) && n !== 0 ? String(n) : null; };
function flagNotes(j, c) {
  const out = [];
  if (c.status) { const l = j.extension?.status?.label?.[c.status]; out.push(`Eurostat flag '${c.status}'${l ? ` (${l.replace(/^\|/, '')})` : ''}`); }
  if (c.value === 0) out.push('source value 0 treated as not available');
  else if (c.value === null) out.push('no value in source');
  return out;
}

async function loadRaw(key, args) {
  const d = DOWNLOADS[key];
  if (args.fromDir) {
    const p = path.join(args.fromDir, `${key}.json`);
    if (!fs.existsSync(p)) throw new Error(`missing ${p} (download: curl -sS -o '${p}' '${d.url}')`);
    return { json: JSON.parse(fs.readFileSync(p, 'utf8')), retrievedAt: args.retrievedAt || fs.statSync(p).mtime.toISOString().slice(0, 10) };
  }
  const res = await fetch(d.url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${key}: HTTP ${res.status}`);
  const text = await res.text();
  if (args.saveRaw) { fs.mkdirSync(args.saveRaw, { recursive: true }); fs.writeFileSync(path.join(args.saveRaw, `${key}.json`), text); }
  return { json: JSON.parse(text), retrievedAt: args.retrievedAt || new Date().toISOString().slice(0, 10) };
}

function ourLocationsByCountry() {
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/normative-data.json'), 'utf8'));
  const used = new Set(d.missions.map((m) => m.locationId).filter(Boolean));
  const m = new Map();
  for (const l of d.locations) if (used.has(l.id)) { if (!m.has(l.countryId)) m.set(l.countryId, []); m.get(l.countryId).push(l.id); }
  return m;
}
const LOCS = ourLocationsByCountry();
const isAggregate = (geo) => /^(EU|EA|EEA|CPC)/.test(geo);
const keepGeo = (geo) => (isAggregate(geo) ? AGGREGATES_KEEP.has(geo) : true);
function geoFields(j, geo) {
  const agg = isAggregate(geo);
  const iso = agg ? geo : (COUNTRY_TO_ISO[geo] ?? geo);
  return { locationId: null, countryId: iso, locationIds: agg ? [] : (LOCS.get(iso) || []), sourceGeo: `${geo} (${label(j, 'geo', geo)})`, geoMatch: agg ? 'aggregate' : 'country' };
}
function obs(fields) {
  return {
    locationId: null, countryId: null, locationIds: [], sourceGeo: null, geoMatch: 'country', metric: null, value: null, currency: null, unit: null,
    stat: null, referencePeriod: null, n: null, range: { low: null, high: null, type: null }, url: null, table: null, page: null, notes: '', ...fields,
  };
}
function sourceMeta(key, j, extra = {}) {
  const d = DOWNLOADS[key];
  return {
    dataset: d.table, title: j.label, datasetUpdated: annotation(j, 'UPDATE_DATA')?.date ?? j.updated ?? null,
    latestPeriodInDataset: annotation(j, 'OBS_PERIOD_OVERALL_LATEST')?.title ?? null,
    doi: `https://doi.org/10.2908/${d.table.toUpperCase()}`, esms: d.esms, url: d.url, ...extra,
  };
}
// დაკვირვების url = ცხრილის DOI (ზომის გამო); ზუსტი API მოთხოვნა — source.url-ში.
const doiUrl = (key) => `https://doi.org/10.2908/${DOWNLOADS[key].table.toUpperCase()}`;
const sortObs = (a, b) => String(a.countryId).localeCompare(String(b.countryId)) || a.metric.localeCompare(b.metric) || String(a.referencePeriod).localeCompare(String(b.referencePeriod));

// ფაილი: სათავე „ლამაზად“, დაკვირვებები — თითო ხაზზე (ზომის შესამცირებლად).
function writeDoc(args, sourceId, fileBase, doc) {
  const dir = path.join(args.out, sourceId);
  fs.mkdirSync(dir, { recursive: true });
  const { observations, ...head } = doc;
  const headJson = JSON.stringify(head, null, 2).replace(/\n}$/, '');
  const body = observations.map((o) => `    ${JSON.stringify(o)}`).join(',\n');
  const file = path.join(dir, `${fileBase}.json`);
  fs.writeFileSync(file, `${headJson},\n  "observations": [\n${body}\n  ]\n}\n`);
  JSON.parse(fs.readFileSync(file, 'utf8'));
  const ctry = new Set(observations.filter((o) => o.value !== null).map((o) => o.countryId));
  const periods = [...new Set(observations.map((o) => o.referencePeriod))].sort();
  console.log(`${path.relative(ROOT, file)}: ${observations.length} obs, ${ctry.size} geos, periods ${periods[0]}..${periods.at(-1)}, ${(fs.statSync(file).size / 1024).toFixed(0)} KiB`);
}

// ---- HICP ----
function buildHicp(newJ, oldJ) {
  const METRIC = { TOTAL: 'hicp_total', CP041: 'hicp_rent' };
  const OLD_CODE = { CP00: 'TOTAL', CP041: 'CP041' };
  const newMap = new Map(); const oldMap = new Map();
  // მხოლოდ ჩვენი ქალაქების ქვეყნები + EU27_2020
  const want = (geo) => AGGREGATES_KEEP.has(geo) || (!isAggregate(geo) && (LOCS.get(COUNTRY_TO_ISO[geo] ?? geo) || []).length > 0);
  for (const c of cells(newJ)) if (c.unit === 'I15' && METRIC[c.coicop18] && want(c.geo)) newMap.set(`${c.geo}|${c.coicop18}|${c.time}`, c);
  if (oldJ) for (const c of cells(oldJ)) if (c.unit === 'I15' && OLD_CODE[c.coicop] && want(c.geo)) oldMap.set(`${c.geo}|${OLD_CODE[c.coicop]}|${c.time}`, c);

  // გადაფარვის შემოწმება (ყველა თვე, სადაც ორივე სერიას აქვს მნიშვნელობა)
  const cont = {};
  for (const [k, o] of oldMap) {
    const n = newMap.get(k); if (!n || n.value == null || o.value == null) continue;
    const [geo, cc, t] = k.split('|'); const key = `${geo}|${METRIC[cc]}`;
    const s = (cont[key] ??= { geo, metric: METRIC[cc], months: 0, identical: 0, maxAbsDiff: 0, maxRelDiffPct: 0, worstMonth: null, firstMonth: t, lastMonth: t });
    s.months++; const d = Math.abs(n.value - o.value); if (d < 1e-9) s.identical++;
    if (d > s.maxAbsDiff) { s.maxAbsDiff = +d.toFixed(4); s.maxRelDiffPct = +((d / o.value) * 100).toFixed(3); s.worstMonth = `${t}: old ${o.value} / new ${n.value}`; }
    if (t < s.firstMonth) s.firstMonth = t; if (t > s.lastMonth) s.lastMonth = t;
  }
  const out = [];
  const seen = new Set();
  for (const [k, c] of newMap) {
    seen.add(k);
    const [geo, cc] = k.split('|');
    // საერთო აღწერა და გადაფარვის შედეგი — source.method / source.continuityCheck-ში (ფაილის ზომის გამო)
    const notes = [`coicop18 ${cc}`, ...flagNotes(newJ, c)];
    if (c.value === null && oldMap.get(k)?.value != null) continue; // ქვემოთ შეივსება ძველიდან
    if (c.value === null && !c.status) continue;
    out.push(obs({ ...geoFields(newJ, geo), metric: METRIC[cc], value: dec(c.value), unit: 'index', base: '2015=100', stat: 'index', referencePeriod: c.time, url: doiUrl('hicp_minr'), table: 'prc_hicp_minr', notes: notes.join('; ') }));
  }
  // ხარვეზის შევსება: თვე/ქვეყანა მხოლოდ ძველ სერიაშია (მაგ. UK CP041 ≤2020)
  let filled = 0;
  for (const [k, c] of oldMap) {
    if (c.value == null) continue;
    const n = newMap.get(k); if (n && n.value != null) continue;
    const [geo, cc] = k.split('|');
    filled++;
    out.push(obs({ ...geoFields(oldJ, geo), metric: METRIC[cc], value: dec(c.value), unit: 'index', base: '2015=100', stat: 'index', referencePeriod: c.time, url: doiUrl('hicp_midx'), table: 'prc_hicp_midx', notes: [`archived prc_hicp_midx coicop ${cc === 'TOTAL' ? 'CP00' : cc} (gap in prc_hicp_minr)`, ...flagNotes(oldJ, c)].join('; ') }));
  }
  return { observations: out.sort(sortObs), continuity: Object.values(cont).sort((a, b) => a.geo.localeCompare(b.geo) || a.metric.localeCompare(b.metric)), filled };
}

// ---- HBS ----
function buildHbs(t134, t224, hh) {
  const out = [];
  for (const c of cells(t134)) {
    if (c.unit !== 'PPS_HH' || !HBS_HH.includes(c.hhcomp) || !keepGeo(c.geo) || c.time !== '2020') continue;
    out.push(obs({ ...geoFields(t134, c.geo), metric: `hbs_pps_hh_${c.hhcomp.toLowerCase()}`, value: dec(c.value), currency: 'PPS', unit: 'year', stat: 'average', referencePeriod: '2020', url: doiUrl('hbs_t134'), table: 'hbs_exp_t134',
      notes: [`mean consumption expenditure, PPS per household per year, ${label(t134, 'hhcomp', c.hhcomp)}`, ...flagNotes(t134, c)].join('; ') }));
  }
  for (const c of cells(t224)) {
    if (!HBS_HH.includes(c.hhcomp) || !HBS_COICOP.includes(c.coicop) || !keepGeo(c.geo) || c.time !== '2020') continue;
    out.push(obs({ ...geoFields(t224, c.geo), metric: `hbs_share_${c.coicop.toLowerCase()}_${c.hhcomp.toLowerCase()}`, value: c.value === 0 ? '0' : dec(c.value), unit: 'per_mille', stat: 'average', referencePeriod: '2020', url: doiUrl('hbs_t224'), table: 'hbs_str_t224',
      notes: [`${label(t224, 'coicop', c.coicop)}; ${label(t224, 'hhcomp', c.hhcomp)}`, ...(c.status ? flagNotes(t224, c) : []), ...(c.value === null ? ['no value in source'] : [])].join('; ') }));
  }
  for (const c of cells(hh)) {
    if (c.agechild !== 'TOTAL' || c.n_child !== 'TOTAL' || !HH_SIZE.includes(c.phhcomp) || !keepGeo(c.geo) || c.time !== '2020') continue;
    out.push(obs({ ...geoFields(hh, c.geo), metric: `hh_size_${c.phhcomp.toLowerCase()}`, value: dec(c.value), unit: 'persons', stat: 'average', referencePeriod: '2020', url: doiUrl('hh_size'), table: 'lfst_hhantych',
      notes: [`EU-LFS 2020 average persons per private household, ${label(hh, 'phhcomp', c.phhcomp)} (all ages of children)`, ...flagNotes(hh, c)].join('; ') }));
  }
  return out.sort(sortObs);
}

// ---- PPP ----
function buildPpp(j) {
  const byGeo = new Map();
  for (const c of cells(j)) if (c.na_item === 'PPP_EU27_2020' && c.ppp_cat === 'A01' && keepGeo(c.geo)) { if (!byGeo.has(c.geo)) byGeo.set(c.geo, []); byGeo.get(c.geo).push(c); }
  const out = [];
  for (const [geo, list] of byGeo) {
    const withVal = list.filter((c) => c.value != null && c.value !== 0).map((c) => c.time).sort();
    const latest = withVal.at(-1);
    const cur = PPP_CURRENCY[geo] ?? null;
    for (const c of list) {
      if (c.time !== '2020' && c.time !== latest) continue;
      out.push(obs({ ...geoFields(j, geo), metric: cur === 'EUR' ? 'ppp_eur_per_pps_aic' : 'ppp_nac_per_pps_aic', value: dec(c.value), currency: cur, unit: 'per_PPS', stat: 'index', base: 'EU27_2020=1', referencePeriod: c.time, url: doiUrl('ppp'), table: 'prc_ppp_ind',
        notes: [`PPP (EU27_2020=1), actual individual consumption (A01): ${cur ?? 'national currency'} units per PPS`, ...(cur && cur !== 'EUR' ? ['non-euro currency: divide by the EUR exchange rate of the same year to get a price level vs EU27'] : []), ...(c.time === latest ? ['latest available year (preliminary until t+36 months per ESMS 14.1)'] : []), ...flagNotes(j, c)].join('; ') }));
    }
  }
  return out.sort(sortObs);
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.printUrls) { for (const [k, d] of Object.entries(DOWNLOADS)) console.log(`curl -sS -o "$DIR/${k}.json" '${d.url}'`); return; }
  for (const part of args.parts) {
    if (part === 'hicp') {
      const n = await loadRaw('hicp_minr', args); const o = await loadRaw('hicp_midx', args);
      const r = buildHicp(n.json, o.json);
      r.observations = r.observations.filter((x) => x.referencePeriod >= args.hicpSince);
      writeDoc(args, 'eurostat-hicp', n.retrievedAt, { sourceId: 'eurostat-hicp', retrievedAt: n.retrievedAt, script: SCRIPT,
        source: { ...sourceMeta('hicp_minr', n.json), archivedDataset: sourceMeta('hicp_midx', o.json), ...LICENCE,
          observationNotes: 'Index 2015=100 (unit I15). coicop18 TOTAL = all-items HICP (old CP00); CP041 = actual rental payments made for housing (old CP041 actual rentals for housing).',
          method: 'All months 2013-01..latest are taken from prc_hicp_minr (ECOICOP v2, which re-publishes the full back series in I15); the archived prc_hicp_midx (≤2025-12) is used only to check continuity on the overlapping months and to fill geo/months absent from prc_hicp_minr (table field says which).',
          filledFromArchived: r.filled, continuityCheck: r.continuity }, observations: r.observations });
    } else if (part === 'hbs') {
      const a = await loadRaw('hbs_t134', args); const b = await loadRaw('hbs_t224', args); const h = await loadRaw('hh_size', args);
      writeDoc(args, 'eurostat-hbs', '2020', { sourceId: 'eurostat-hbs', retrievedAt: a.retrievedAt, script: SCRIPT,
        source: { datasets: [sourceMeta('hbs_t134', a.json), sourceMeta('hbs_t224', b.json), sourceMeta('hh_size', h.json)], ...LICENCE,
          observationNotes: 'hbs_pps_hh_*: HBS 2020 mean consumption expenditure per household, PPS per year (includes imputed rent of owner-occupiers, except CZ and MT which impute none). hbs_share_<coicop>_<hhcomp>: per mille of total consumption expenditure. CY, FR, MT 2020 = 2015 survey re-priced with HICP (ESMS 3.1); SE not in HBS 2020. hh_size_*: EU-LFS 2020 persons per private household (all child ages, all numbers of children).' }, observations: buildHbs(a.json, b.json, h.json) });
    } else if (part === 'ppp') {
      const p = await loadRaw('ppp', args);
      writeDoc(args, 'eurostat-ppp', p.retrievedAt, { sourceId: 'eurostat-ppp', retrievedAt: p.retrievedAt, script: SCRIPT,
        source: { ...sourceMeta('ppp', p.json), ...LICENCE }, observations: buildPpp(p.json) });
    }
  }
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
