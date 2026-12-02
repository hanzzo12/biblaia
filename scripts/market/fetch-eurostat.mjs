#!/usr/bin/env node
// Eurostat → ნორმალიზებული დაკვირვებები (docs/market-data/contract.md, §2).
//
// ცხრილები:
//   prc_colc_rents  ქირა (estate-agency rent survey, EARS), 1/2/3-საძინებლიანი ბინა → rent_1br|rent_2br|rent_3br
//   prc_colc_tot    კორექციის კოეფიციენტი EU-ში (Brussels=100, ნახევარწლიური) → cc_total, cc_ex_rent
//   prc_colc_ext    კორექციის კოეფიციენტი EU-ს გარეთ (Brussels=100, წლიური) → cc_ex_rent
//                   (API-ში coicop=TOTAL, მაგრამ ESMS 3.2/3.4(c): "Housing costs are excluded")
//   nrg_pc_204      შინამეურნეობის ელექტროენერგია, band DC, ყველა გადასახადით, EUR/kWh → electricity_kwh (geoMatch "country")
//   nrg_pc_202      შინამეურნეობის ბუნებრივი აირი, band D2, ყველა გადასახადით, EUR/kWh → gas_kwh (geoMatch "country")
//   prc_colc_surf   (დამხმარე) ბინის ტიპური ფართი m² — მხოლოდ rent-ის notes-ში
//
// გამოყენება:
//   node scripts/market/fetch-eurostat.mjs                         # ჩამოტვირთვა global fetch-ით
//   node scripts/market/fetch-eurostat.mjs --print-urls            # curl ბრძანებები (--from-dir-ისთვის)
//   node scripts/market/fetch-eurostat.mjs --from-dir /tmp/es      # <dir>/<table>.json წინასწარ ჩამოტვირთულიდან
//   node scripts/market/fetch-eurostat.mjs --save-raw /tmp/es      # ჩამოტვირთულის შენახვაც
//   node scripts/market/fetch-eurostat.mjs --retrieved-at 2026-12-02 --tables prc_colc_rents,nrg_pc_204
//   node scripts/market/fetch-eurostat.mjs --compare-numbeo        # შედარება src/data/market-live-snapshot.json-თან (stdout, markdown)
//
// შენიშვნა: ზოგ გარემოში (მაგ. კორპორაციული/sandbox HTTPS proxy) Node-ის global fetch proxy-ს არ იყენებს.
// მაშინ: `--print-urls`-ით მიიღეთ curl ბრძანებები, ჩამოტვირთეთ <dir>-ში და გაუშვით `--from-dir <dir>`.
// --from-dir რეჟიმში retrievedAt = --retrieved-at ან ფაილის mtime (UTC თარიღი).
//
// Node 22, npm-ის დამატებითი დამოკიდებულებების გარეშე.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = 'scripts/market/fetch-eurostat.mjs';
const API = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data';
const ESMS = (code) => `https://ec.europa.eu/eurostat/cache/metadata/en/${code}.htm`;

const LICENCE = {
  licence: 'CC BY 4.0 (Eurostat copyright notice; Commission Decision 2011/833/EU)',
  licenceUrl: 'https://ec.europa.eu/eurostat/web/main/help/copyright-notice',
  redistributionAllowed: true,
  attribution: 'Source: Eurostat',
  conditions:
    'Reuse authorised provided the source is acknowledged; modifications must be indicated. ' +
    'Data for countries other than EU, EFTA and EU candidate countries (e.g. US, JP, CN) may not be reused commercially ' +
    '(non-commercial reuse unrestricted) — relevant for prc_colc_ext.',
};

// ---- Eurostat geo კოდი → ჩვენი locationId (მხოლოდ ზუსტად იგივე ქალაქი) ----
const CITY_MAP = {
  // intra-EU duty stations (prc_colc_rents, prc_colc_tot) + ზოგი extra-EU (rents/ext)
  BE_CAP: 'BE-BRUSSELS', BG_CAP: 'BG-SOFIA', CZ_CAP: 'CZ-PRAGUE', DK_CAP: 'DK-COPENHAGEN',
  DE_CAP: 'DE-BERLIN', EE_CAP: 'EE-TALLINN', IE_CAP: 'IE-DUBLIN', EL_CAP: 'GR-ATHENS',
  ES_CAP: 'ES-MADRID', FR_CAP: 'FR-PARIS', HR_CAP: 'HR-ZAGREB', IT_CAP: 'IT-ROME',
  CY_CAP: 'CY-NICOSIA', LV_CAP: 'LV-RIGA', LT_CAP: 'LT-VILNIUS', HU_CAP: 'HU-BUDAPEST',
  NL_DEL: 'NL-THE-HAGUE', AT_CAP: 'AT-VIENNA', PL_CAP: 'PL-WARSAW', PT_CAP: 'PT-LISBON',
  RO_CAP: 'RO-BUCHAREST', SI_CAP: 'SI-LJUBLJANA', SK_CAP: 'SK-BRATISLAVA', FI_CAP: 'FI-HELSINKI',
  SE_CAP: 'SE-STOCKHOLM', NO_CAP: 'NO-OSLO', CH_CAP: 'CH-BERN', CH_DEL: 'CH-GENEVA',
  UK_CAP: 'GB-LONDON', TR_CAP: 'TR-ANKARA',
  // extra-EU (prc_colc_ext)
  MD_CAP: 'MD-CHISINAU', UA_CAP: 'UA-KYIV', AM_CAP: 'AM-YEREVAN', AZ_CAP: 'AZ-BAKU',
  BY_CAP: 'BY-MINSK', RU_CAP: 'RU-MOSCOW', ET_CAP: 'ET-ADDIS-ABABA', EG_CAP: 'EG-CAIRO',
  ZA_CAP: 'ZA-PRETORIA', CA_CAP: 'CA-OTTAWA', US_CAP: 'US-WASHINGTON', US_DEL1: 'US-NEW-YORK',
  US_DEL2: 'US-SAN-FRANCISCO', CU_CAP: 'CU-HAVANA', MX_CAP: 'MX-MEXICO-CITY',
  AR_CAP: 'AR-BUENOS-AIRES', BR_CAP: 'BR-BRASILIA', KZ_CAP: 'KZ-ASTANA', TM_CAP: 'TM-ASHGABAT',
  UZ_CAP: 'UZ-TASHKENT', CN_CAP: 'CN-BEIJING', JP_CAP: 'JP-TOKYO', KR_CAP: 'KR-SEOUL',
  IN_CAP: 'IN-NEW-DELHI', IR_CAP: 'IR-TEHRAN', ID_CAP: 'ID-JAKARTA', MY_CAP: 'MY-KUALA-LUMPUR',
  VN_CAP: 'VN-HANOI', IL_DEL: 'IL-TEL-AVIV', JO_CAP: 'JO-AMMAN', KW_CAP: 'KW-KUWAIT-CITY',
  QA_CAP: 'QA-DOHA', SA_CAP: 'SA-RIYADH', AE_CAP: 'AE-ABU-DHABI', AU_CAP: 'AU-CANBERRA',
};
// Eurostat-ის ქვეყნის კოდი → ISO 3166-1 alpha-2 (countryId normative-data.json-ში)
const COUNTRY_TO_ISO = { EL: 'GR', UK: 'GB' };

// ---- ცხრილების განსაზღვრა ----
const TABLES = {
  prc_colc_rents: {
    url: `${API}/prc_colc_rents?format=JSON&lang=EN`,
    esms: ESMS('prc_colc_rents_esms'),
  },
  prc_colc_surf: {
    url: `${API}/prc_colc_surf?format=JSON&lang=EN`,
    esms: ESMS('prc_colc_rents_esms'),
    auxiliary: true,
  },
  prc_colc_tot: {
    url: `${API}/prc_colc_tot?format=JSON&lang=EN&sinceTimePeriod=2015-S1`,
    esms: ESMS('prc_colc_tot_esms'),
  },
  prc_colc_ext: {
    url: `${API}/prc_colc_ext?format=JSON&lang=EN&sinceTimePeriod=2015`,
    esms: ESMS('prc_colc_ext_esms'),
  },
  nrg_pc_204: {
    url: `${API}/nrg_pc_204?format=JSON&lang=EN&nrg_cons=KWH2500-4999&tax=I_TAX&currency=EUR&unit=KWH&lastTimePeriod=6`,
    esms: ESMS('nrg_prc_e_sims'),
  },
  nrg_pc_202: {
    url: `${API}/nrg_pc_202?format=JSON&lang=EN&nrg_cons=GJ20-199&tax=I_TAX&currency=EUR&unit=KWH&lastTimePeriod=6`,
    esms: ESMS('nrg_prc_g_sims'),
  },
};

// ---- CLI ----
function parseArgs(argv) {
  const a = { tables: null, fromDir: null, saveRaw: null, retrievedAt: null, out: path.join(ROOT, 'src/data/market/sources'), printUrls: false, compare: false, dryRun: false };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = () => argv[++i];
    if (k === '--from-dir') a.fromDir = v();
    else if (k === '--save-raw') a.saveRaw = v();
    else if (k === '--retrieved-at') a.retrievedAt = v();
    else if (k === '--tables') a.tables = v().split(',').map((s) => s.trim()).filter(Boolean);
    else if (k === '--out') a.out = path.resolve(v());
    else if (k === '--print-urls') a.printUrls = true;
    else if (k === '--compare-numbeo') a.compare = true;
    else if (k === '--dry-run') a.dryRun = true;
    else if (k === '-h' || k === '--help') { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).join('\n')); process.exit(0); }
    else throw new Error(`unknown argument: ${k}`);
  }
  if (a.retrievedAt && !/^\d{4}-\d{2}-\d{2}$/.test(a.retrievedAt)) throw new Error('--retrieved-at must be YYYY-MM-DD');
  return a;
}

// ---- JSON-stat 2.0 ----
function* cells(j) {
  const ids = j.id;
  const size = j.size;
  const cats = ids.map((d) => {
    const arr = [];
    for (const [k, v] of Object.entries(j.dimension[d].category.index)) arr[v] = k;
    return arr;
  });
  const decode = (kStr) => {
    let k = Number(kStr);
    const c = {};
    for (let i = ids.length - 1; i >= 0; i--) { c[ids[i]] = cats[i][k % size[i]]; k = Math.floor(k / size[i]); }
    return c;
  };
  const value = j.value || {};
  const status = j.status || {};
  const keys = new Set([...Object.keys(value), ...Object.keys(status)]);
  for (const k of keys) yield { ...decode(k), value: k in value ? value[k] : null, status: status[k] ?? null };
}
const label = (j, dim, code) => j.dimension?.[dim]?.category?.label?.[code] ?? code;
const statusLabel = (j, s) => j.extension?.status?.label?.[s] ?? null;
const annotation = (j, type) => (j.extension?.annotation || []).find((a) => a.type === type);

// რიცხვი → ათწილადი სტრიქონი (გამყოფის გარეშე). 0/არარიცხვი → null.
function dec(v) {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return null;
  return String(n);
}
function flagNote(j, c) {
  const parts = [];
  if (c.status) {
    const lab = statusLabel(j, c.status);
    parts.push(`Eurostat flag '${c.status}'${lab ? ` (${lab.replace(/^\|/, '')})` : ''}`);
  }
  if (c.value === 0) parts.push('source value 0 treated as not available');
  else if (c.value === null) parts.push('no value in source');
  return parts;
}

// ---- ჩატვირთვა ----
async function loadTable(code, args) {
  const t = TABLES[code];
  if (args.fromDir) {
    const p = path.join(args.fromDir, `${code}.json`);
    if (!fs.existsSync(p)) throw new Error(`missing ${p} (download: curl -sS -o '${p}' '${t.url}')`);
    const json = JSON.parse(fs.readFileSync(p, 'utf8'));
    const mtime = fs.statSync(p).mtime.toISOString().slice(0, 10);
    return { json, retrievedAt: args.retrievedAt || mtime };
  }
  const res = await fetch(t.url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${code}: HTTP ${res.status}`);
  const text = await res.text();
  if (args.saveRaw) { fs.mkdirSync(args.saveRaw, { recursive: true }); fs.writeFileSync(path.join(args.saveRaw, `${code}.json`), text); }
  return { json: JSON.parse(text), retrievedAt: args.retrievedAt || new Date().toISOString().slice(0, 10) };
}

function sourceMeta(code, j) {
  const doi = `https://doi.org/10.2908/${code.toUpperCase()}`;
  return {
    dataset: code,
    title: j.label,
    datasetUpdated: annotation(j, 'UPDATE_DATA')?.date ?? j.updated ?? null,
    latestPeriodInDataset: annotation(j, 'OBS_PERIOD_OVERALL_LATEST')?.title ?? null,
    doi,
    esms: TABLES[code].esms,
    ...LICENCE,
    citation: `Source: ${doi}`,
  };
}

function baseObs(code, extra) {
  return {
    locationId: null, sourceGeo: null, geoMatch: 'exact', metric: null, value: null, currency: null, unit: null,
    stat: null, referencePeriod: null, n: null, range: { low: null, high: null, type: null },
    url: TABLES[code].url, table: code, page: null, notes: '', ...extra,
  };
}
const sortObs = (a, b) => a.locationId.localeCompare(b.locationId) || a.metric.localeCompare(b.metric) || String(a.referencePeriod).localeCompare(String(b.referencePeriod)) || String(a.currency).localeCompare(String(b.currency));

// ---- ნორმალიზაცია ----
function normRents(j, surf) {
  const BLD = { FLAT1: 'rent_1br', FLAT2: 'rent_2br', FLAT3: 'rent_3br' };
  const size = new Map();
  if (surf) for (const c of cells(surf)) if (BLD[c.building] && c.value) size.set(`${c.geo}|${c.building}|${c.time}`, c.value);
  const out = [];
  for (const c of cells(j)) {
    const metric = BLD[c.building];
    const loc = CITY_MAP[c.geo];
    if (!metric || !loc || c.currency !== 'EUR') continue;
    const m2 = size.get(`${c.geo}|${c.building}|${c.time}`);
    const notes = [
      `Estate agency rent survey (EARS), Eurostat/ISRP/NSI; ${label(j, 'building', c.building)}; average of estate agents' reports, collected around mid-year (reference June/1 July ${c.time})`,
      'unfurnished, excluding charges and utilities; good to very good quality, not luxurious; pre-selected neighbourhoods comparable to those of international officials in Brussels (not city-wide, not centre/outside split)',
      m2 ? `typical surveyed size ${m2} m² (prc_colc_surf, ${c.time}; 20 m² band midpoint)` : 'typical size: n/a in prc_colc_surf',
      'EUR converted from national currency at July (InforEuro) rate of survey year where applicable',
      ...flagNote(j, c),
    ];
    out.push(baseObs('prc_colc_rents', {
      locationId: loc, sourceGeo: `${c.geo} (${label(j, 'geo', c.geo)})`, metric, value: dec(c.value),
      currency: 'EUR', unit: 'month', stat: 'average', referencePeriod: c.time, notes: notes.join('; '),
    }));
  }
  return out.sort(sortObs);
}

function normTot(j) {
  const MET = { TOTAL: 'cc_total', TOT_X_CP041_042: 'cc_ex_rent' };
  const out = [];
  for (const c of cells(j)) {
    const metric = MET[c.coicop];
    const loc = CITY_MAP[c.geo];
    if (!metric || !loc) continue;
    const notes = [
      `Correction coefficient (duty stations, intra-EU), coicop ${c.coicop} = ${label(j, 'coicop', c.coicop)}`,
      'CC = economic parity / exchange rate to EUR, i.e. price level of the international-official basket vs Brussels in a common currency (moves with FX)',
      c.time.endsWith('-S2') ? 'S2 = annual update, reference June (effective 1 July)' : 'S1 = intermediate update, reference December (effective 1 January)',
      ...flagNote(j, c),
    ];
    out.push(baseObs('prc_colc_tot', {
      locationId: loc, sourceGeo: `${c.geo} (${label(j, 'geo', c.geo)})`, metric, value: dec(c.value),
      currency: null, unit: 'index', base: 'Brussels=100', stat: 'index', referencePeriod: c.time, notes: notes.join('; '),
    }));
  }
  return out.sort(sortObs);
}

// არა-დედაქალაქის სადგური (<CC>_DEL*), რომლის მნიშვნელობა იმავე წელს ზუსტად ემთხვევა დედაქალაქისას
// (მაგ. Genève = Bern 2015-დან, San Francisco = Washington 2022-დან) — ეს დედაქალაქის კოეფიციენტის
// გამოყენებაა და არა ქალაქის საკუთარი გაზომვა → geoMatch "capital".
function capitalTwin(j) {
  const v = new Map();
  for (const c of cells(j)) if (c.coicop === 'TOTAL' && c.value) v.set(`${c.geo}|${c.time}`, c.value);
  return (geo, time) => {
    if (!/_DEL\d*$/.test(geo)) return null;
    const cap = `${geo.split('_')[0]}_CAP`;
    const a = v.get(`${geo}|${time}`); const b = v.get(`${cap}|${time}`);
    return a && b && a === b ? `${cap} (${label(j, 'geo', cap)})` : null;
  };
}

function normExt(j) {
  const out = [];
  const twin = capitalTwin(j);
  for (const c of cells(j)) {
    const loc = CITY_MAP[c.geo];
    if (!loc || c.coicop !== 'TOTAL') continue;
    const tw = twin(c.geo, c.time);
    const notes = [
      ...(tw ? [`value identical to capital-city duty station ${tw} for ${c.time}: capital coefficient applied, not a city-specific measurement`] : []),
      'Correction coefficient (duty stations outside the EU); Eurostat coicop code TOTAL, but per ESMS 3.2/3.4(c) "total consumption excluding rent" / "Housing costs are excluded" -> mapped to cc_ex_rent',
      'CC = economic parity / exchange rate to EUR (moves with FX); annual value with reference June (1 July); intermediate monthly changes (5% rule) not in this series',
      'price data from Joint Eurostat-OECD programme or UN ICSC',
      ...flagNote(j, c),
    ];
    out.push(baseObs('prc_colc_ext', {
      locationId: loc, sourceGeo: `${c.geo} (${label(j, 'geo', c.geo)})`, geoMatch: tw ? 'capital' : 'exact', metric: 'cc_ex_rent', value: dec(c.value),
      currency: null, unit: 'index', base: 'Brussels=100', stat: 'index', referencePeriod: c.time, notes: notes.join('; '),
    }));
  }
  return out.sort(sortObs);
}

function locationsByCountry() {
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/normative-data.json'), 'utf8'));
  const used = new Set(d.missions.map((m) => m.locationId).filter(Boolean));
  const m = new Map();
  for (const l of d.locations) if (used.has(l.id)) { if (!m.has(l.countryId)) m.set(l.countryId, []); m.get(l.countryId).push(l.id); }
  return m;
}

function normEnergy(code, j, metric, band, bandText) {
  const byCountry = locationsByCountry();
  const out = [];
  for (const c of cells(j)) {
    if (c.nrg_cons !== band || c.tax !== 'I_TAX' || c.currency !== 'EUR' || c.unit !== 'KWH') continue;
    const iso = COUNTRY_TO_ISO[c.geo] ?? c.geo;
    const locs = byCountry.get(iso);
    if (!locs) continue;
    const notes = [
      `national household price, ${bandText}, all taxes and levies included, half-yearly average (Regulation (EU) 2016/1952)`,
      'country-level value, not city-specific; includes subsidies/allowances reported since 2021-S2',
      ...flagNote(j, c),
    ];
    for (const loc of locs) {
      out.push(baseObs(code, {
        locationId: loc, sourceGeo: `${c.geo} (${label(j, 'geo', c.geo)})`, geoMatch: 'country', metric, value: dec(c.value),
        currency: 'EUR', unit: 'kWh', stat: 'price', referencePeriod: c.time, notes: notes.join('; '),
      }));
    }
  }
  return out.sort(sortObs);
}

// ---- ჩაწერა ----
function writeSource(args, code, retrievedAt, meta, observations) {
  const sourceId = `eurostat-${code}`;
  const doc = { sourceId, retrievedAt, script: SCRIPT, source: meta, observations };
  const dir = path.join(args.out, sourceId);
  const file = path.join(dir, `${retrievedAt}.json`);
  if (args.dryRun) { console.log(`[dry-run] ${path.relative(ROOT, file)}: ${observations.length} observations`); return; }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
  const locs = new Set(observations.filter((o) => o.value !== null).map((o) => o.locationId));
  const periods = [...new Set(observations.map((o) => o.referencePeriod))].sort();
  console.log(`${path.relative(ROOT, file)}: ${observations.length} obs, ${locs.size} locations, periods ${periods[0]}..${periods.at(-1)}`);
}

// ---- Numbeo-სთან შედარება (stdout) ----
function latestSourceFile(args, sourceId) {
  const dir = path.join(args.out, sourceId);
  if (!fs.existsSync(dir)) return null;
  const f = fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().at(-1);
  return f ? JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) : null;
}
function latestBy(obs, metric) {
  const m = new Map();
  for (const o of obs) if (o.metric === metric && o.value !== null) {
    const cur = m.get(o.locationId);
    if (!cur || o.referencePeriod > cur.referencePeriod) m.set(o.locationId, o);
  }
  return m;
}
function ranks(xs) {
  const idx = xs.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(xs.length);
  for (let i = 0; i < idx.length;) {
    let k = i; while (k + 1 < idx.length && idx[k + 1][0] === idx[i][0]) k++;
    for (let t = i; t <= k; t++) r[idx[t][1]] = (i + k) / 2 + 1;
    i = k + 1;
  }
  return r;
}
function spearman(a, b) {
  const ra = ranks(a); const rb = ranks(b); const n = a.length;
  const ma = ra.reduce((s, x) => s + x, 0) / n; const mb = rb.reduce((s, x) => s + x, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (ra[i] - ma) * (rb[i] - mb); da += (ra[i] - ma) ** 2; db += (rb[i] - mb) ** 2; }
  return num / Math.sqrt(da * db);
}
const pct = (a, b) => (((a - b) / b) * 100);
const f0 = (x) => (x === null || x === undefined ? '—' : Number(x).toFixed(0));
const f1 = (x) => (x === null || x === undefined ? '—' : (x > 0 ? '+' : '') + Number(x).toFixed(1));

function compareNumbeo(args) {
  const snap = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/market-live-snapshot.json'), 'utf8'));
  const entry = (loc) => Object.entries(snap.entries).find(([k]) => k.startsWith(`${loc}|`));
  const rents = latestSourceFile(args, 'eurostat-prc_colc_rents');
  const tot = latestSourceFile(args, 'eurostat-prc_colc_tot');
  const ext = latestSourceFile(args, 'eurostat-prc_colc_ext');
  if (!rents || !tot || !ext) throw new Error('run the fetch first (source files missing)');
  console.log(`Numbeo snapshot: ${snap.exportedAt} (newestFetchedAt ${snap.newestFetchedAt})\n`);
  console.log('| locationId | Eurostat rent_1br EUR (year, m²) | Numbeo centre 1br | Δ% vs centre | Numbeo outside 1br | Δ% vs outside |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
  const r1 = latestBy(rents.observations, 'rent_1br');
  const dC = []; const dO = [];
  for (const [loc, o] of [...r1].sort()) {
    const e = entry(loc);
    const cur = e?.[1]?.currency;
    const c = cur === 'EUR' ? Number(e[1].rent?.items?.centre_1br?.average) || null : null;
    const ou = cur === 'EUR' ? Number(e[1].rent?.items?.outside_1br?.average) || null : null;
    const v = Number(o.value);
    const m2 = /size (\d+) m²/.exec(o.notes)?.[1] ?? '?';
    const pc = c ? pct(v, c) : null; const po = ou ? pct(v, ou) : null;
    if (pc !== null) dC.push(pc); if (po !== null) dO.push(po);
    console.log(`| ${loc} | ${f0(v)} (${o.referencePeriod}, ${m2}) | ${f0(c)} | ${f1(pc)} | ${f0(ou)} | ${f1(po)} |`);
  }
  const med = (xs) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
  console.log(`\nmedian Δ% vs centre: ${f1(med(dC))} (n=${dC.length}); median Δ% vs outside: ${f1(med(dO))} (n=${dO.length})\n`);

  // cc_ex_rent (tot ბოლო S2 + ext ბოლო წელი) vs Numbeo costOfLiving
  const cc = new Map();
  const totL = latestBy(tot.observations.filter((o) => o.referencePeriod.endsWith('-S2')), 'cc_ex_rent');
  const extL = latestBy(ext.observations, 'cc_ex_rent');
  for (const [k, o] of extL) cc.set(k, o);
  for (const [k, o] of totL) if (o.referencePeriod >= '2021') cc.set(k, o); // EU წევრებისთვის tot უპირატესია
  const rows = [];
  for (const [loc, o] of cc) {
    const e = entry(loc);
    const col = Number(e?.[1]?.indices?.costOfLiving);
    if (!col) continue;
    rows.push({ loc, cc: Number(o.value), period: o.referencePeriod, table: o.table, col });
  }
  const rho = spearman(rows.map((r) => r.cc), rows.map((r) => r.col));
  const ratios = rows.map((r) => r.col / r.cc);
  const mr = med(ratios);
  console.log(`cc_ex_rent vs Numbeo costOfLiving: n=${rows.length}, Spearman rho=${rho.toFixed(3)}; median ratio COL/CC=${mr.toFixed(3)}`);
  for (const t of ['prc_colc_tot', 'prc_colc_ext']) {
    const sub = rows.filter((r) => r.table === t);
    const rs = sub.map((r) => r.col / r.cc).sort((a, b) => a - b);
    const q = (p) => rs[Math.min(rs.length - 1, Math.max(0, Math.round(p * (rs.length - 1))))];
    console.log(`  ${t}: n=${sub.length}, Spearman rho=${spearman(sub.map((r) => r.cc), sub.map((r) => r.col)).toFixed(3)}, ratio COL/CC min/p25/median/p75/max = ${[0, 0.25, 0.5, 0.75, 1].map((p) => q(p).toFixed(2)).join('/')}`);
  }
  console.log('');
  console.log('| locationId | CC ex-rent (Brussels=100) | period | table | Numbeo COL (NYC=100) | ratio / median ratio |');
  console.log('| --- | ---: | --- | --- | ---: | ---: |');
  rows.sort((a, b) => (a.col / a.cc) - (b.col / b.cc));
  for (const r of rows) console.log(`| ${r.loc} | ${r.cc} | ${r.period} | ${r.table} | ${r.col} | ${(r.col / r.cc / mr).toFixed(2)} |`);
}

// ---- main ----
async function main() {
  const args = parseArgs(process.argv);
  const wanted = (args.tables || Object.keys(TABLES)).filter((t) => {
    if (!TABLES[t]) throw new Error(`unknown table ${t}`);
    return true;
  });
  if (args.printUrls) {
    for (const t of Object.keys(TABLES)) console.log(`curl -sS -o "$DIR/${t}.json" '${TABLES[t].url}'`);
    return;
  }
  if (args.compare) { compareNumbeo(args); return; }

  const load = async (t) => loadTable(t, args);
  for (const t of wanted) {
    if (TABLES[t].auxiliary) continue;
    const { json, retrievedAt } = await load(t);
    let obs;
    if (t === 'prc_colc_rents') {
      let surf = null;
      try { surf = (await load('prc_colc_surf')).json; } catch (e) { console.warn(`warning: prc_colc_surf not loaded (${e.message}); sizes omitted`); }
      obs = normRents(json, surf);
    } else if (t === 'prc_colc_tot') obs = normTot(json);
    else if (t === 'prc_colc_ext') obs = normExt(json);
    else if (t === 'nrg_pc_204') obs = normEnergy(t, json, 'electricity_kwh', 'KWH2500-4999', 'band DC, 2 500–4 999 kWh/year, the standard medium household band');
    else if (t === 'nrg_pc_202') obs = normEnergy(t, json, 'gas_kwh', 'GJ20-199', 'band D2, 20–199 GJ/year, the standard medium household band');
    writeSource(args, t, retrievedAt, sourceMeta(t, json), obs);
  }
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
