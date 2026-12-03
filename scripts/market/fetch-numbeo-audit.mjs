#!/usr/bin/env node
// Numbeo-ს მონაცემების ხარისხის აუდიტი — მხოლოდ რეპოში უკვე არსებული ფაილებიდან (ქსელი არ გამოიყენება, Apify არ ეშვება).
//   node scripts/market/fetch-numbeo-audit.mjs [--date=2026-12-02] [--out=src/data/market/sources/numbeo-audit/<date>.json]
// შესავალი:
//   src/data/market-live-snapshot.json      — ცოცხალი საიტის პასუხები (MarketData v2, "<LOC>|<CUR>"), 2026-12-01
//   src/data/market-apify-snapshot.json     — Apify actor-ის გაშვება 2026-11-04 (+ 24 ქალაქი 2026-12-01, per-city fetchedAt)
//   src/data/market-snapshot.json           — მომხმარებლის ასლი 2026-10-31 (USD; retrieval direct|archive)
//   sources/original/numbeo-cities-snapshot-2026-10-31.txt — იგივე ასლის სრული ტექსტი (55 პოზიცია, მონაწილეები, განახლების თარიღი)
//   src/providers/numbeo-city-names.json, src/data/normative-data.json
// გამოსავალი: თითო ქალაქზე თითო მეტრიკაზე present/value/range/rangeRatio/fetchedAt/geoMatch/estimated/excluded + ხარისხის სიგნალები.
// ახალი რიცხვი არ იქმნება: მნიშვნელობები = რეპოში არსებული; გამოთვლილია მხოლოდ თანაფარდობები/სხვაობები/დღეები.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const AUDIT_DATE = args.date || '2026-12-02';
const OUT = path.resolve(root, args.out || `src/data/market/sources/numbeo-audit/${AUDIT_DATE}.json`);

const rel = (p) => path.relative(root, p);
const readRaw = (p) => readFileSync(path.join(root, p));
const readJson = (p) => JSON.parse(readRaw(p).toString('utf8'));
const sha256 = (p) => createHash('sha256').update(readRaw(p)).digest('hex');

const F = {
  live: 'src/data/market-live-snapshot.json',
  apify: 'src/data/market-apify-snapshot.json',
  user: 'src/data/market-snapshot.json',
  userTxt: 'sources/original/numbeo-cities-snapshot-2026-10-31.txt',
  names: 'src/providers/numbeo-city-names.json',
  normative: 'src/data/normative-data.json',
};
const live = readJson(F.live).entries;
const apifyDoc = readJson(F.apify);
const apify = apifyDoc.cities;
const userDoc = readJson(F.user);
const names = readJson(F.names).locations;
const normative = readJson(F.normative);
const USD_PER_EUR = Number(userDoc.usdPerEur.value); // რეპოს საკუთარი საორიენტაციო კურსი (Numbeo € პარალელები, 31.10.2026)

/* ------------------------------------------------------------ decimals */
const num = (s) => (s === null || s === undefined || s === '' ? null : Number(String(s).replace(/[≈,\s]/g, '')));
const dec = (x, d = 2) => (x === null || !Number.isFinite(x) ? null : x.toFixed(d));
const ratio = (low, high) => { const l = num(low); const h = num(high); return l && h && l > 0 ? dec(h / l, 2) : null; };
const daysBetween = (a, b) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 86400000) : null);
const toIsoDate = (ddmmyyyy) => {
  if (!ddmmyyyy) return null;
  let m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(ddmmyyyy); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = /^(\d{2})\.(\d{4})$/.exec(ddmmyyyy); if (m) return `${m[2]}-${m[1]}`;
  return null;
};

/* ------------------------------------------------------------ original txt (quality signals + items not in adapter) */
const TXT_ITEMS = {
  mobile: 'მობილური პაკეტი — ზარები და მინიმუმ 10 GB ინტერნეტი',
  transport_single: 'ადგილობრივი ტრანსპორტი — 1 მგზავრობა',
  transport_monthly: 'საზოგადოებრივი ტრანსპორტის თვიური აბონემენტი',
  fuel_litre: 'ბენზინი — 1 ლ',
};
function parseTxt() {
  const lines = readRaw(F.userTxt).toString('utf8').split(/\r?\n/);
  /** @type {Record<number, any>} */
  const blocks = {};
  let cur = null;
  for (const line of lines) {
    const h = /^\[(\d{3})\]\s+(.*)$/.exec(line);
    if (h) { cur = { entryNo: Number(h[1]), title: h[2], items: {} }; blocks[cur.entryNo] = cur; continue; }
    if (!cur) continue;
    let m;
    if ((m = /^Numbeo-ს დასახელება: (.*)$/.exec(line))) cur.numbeoName = m[1].trim();
    else if ((m = /^მიღების სტატუსი: (.*)$/.exec(line))) cur.retrieval = /უშუალოდ/.test(m[1]) ? 'direct' : /საძიებო/.test(m[1]) ? 'archive' : m[1];
    else if ((m = /^ფასების ბოლო განახლება წყაროში: (.*)$/.exec(line))) cur.sourceUpdatedAt = toIsoDate(m[1].trim()); // „წყაროში არ არის მითითებული“ → null
    else if ((m = /^ბოლო 12 თვის განმავლობაში: (.*)$/.exec(line))) {
      const e = /(\d[\d,]*) ჩანაწერი/.exec(m[1]); const c = /(\d[\d,]*) სხვადასხვა მონაწილე/.exec(m[1]);
      cur.entries12m = e ? Number(e[1].replace(/,/g, '')) : null; cur.contributors12m = c ? Number(c[1].replace(/,/g, '')) : null;
    } else if (/^Numbeo-ს შენიშვნა: .*შეფასებით/.test(line)) cur.numbeoEstimatedNote = true;
    else if ((m = /^ფასობრივი დაფარვა: (\d+)\/(\d+)/.exec(line))) cur.coverage = `${m[1]}/${m[2]}`;
    else if (/ქალაქი მიმდინარე საერთო ინდექსების ცხრილში ვერ მოიძებნა/.test(line)) cur.notInRankings = true;
    else if ((m = /^ფასების საწყისი ვალუტა: ([A-Z]{3})/.exec(line))) cur.originalCurrency = m[1];
    else {
      for (const [metric, label] of Object.entries(TXT_ITEMS)) {
        if (!line.startsWith(label + ':') || cur.items[metric]) continue;
        const rest = line.slice(label.length + 1).trim();
        const [valPart, rangePart = ''] = rest.split('|').map((s) => s.trim());
        const value = /მონაცემი არ არის/.test(valPart) ? null : dec(num(valPart.replace(/\s.*$/, '')), 2);
        const rm = /^([\d,.]+)\s*[–-]\s*([\d,.]+)/.exec(rangePart);
        cur.items[metric] = { value, converted: valPart.startsWith('≈'), low: rm ? dec(num(rm[1])) : null, high: rm ? dec(num(rm[2])) : null };
      }
    }
  }
  return blocks;
}
const txt = parseTxt();
/** locationId → txt entryNo (market-snapshot.json-ის entryNo; ვატიკანი = [039], რომის ორიენტირი) */
const entryOf = Object.fromEntries(Object.entries(userDoc.cities).map(([k, v]) => [k, v.entryNo]));
/** მთლიანად დედაქალაქით ნაჩვენები ლოკაციები: ხარისხის სიგნალები და დამატებითი პოზიციები — დედაქალაქის ბლოკიდან (geoMatch capital). */
const CAPITAL_TXT = { 'VA-VATICAN-CITY': 'IT-ROME', 'UA-DONETSK': 'UA-KYIV' };

/* ------------------------------------------------------------ locations */
const fundingCur = {};
for (const m of normative.missions) if (m.locationId) (fundingCur[m.locationId] ??= new Set()).add(m.fundingCurrency);
const locations = Object.keys(fundingCur).sort();

/* ------------------------------------------------------------ metric extraction from MarketData v2 */
const LIVE_METRICS = {
  rent_centre_1br: (e) => e.rent?.items?.centre_1br, rent_outside_1br: (e) => e.rent?.items?.outside_1br,
  rent_centre_3br: (e) => e.rent?.items?.centre_3br, rent_outside_3br: (e) => e.rent?.items?.outside_3br,
  utilities_85m2: (e) => e.utilities?.basic85m2, internet: (e) => e.utilities?.internet,
  meal_inexpensive: (e) => e.restaurants?.inexpensiveMeal, meal_midrange_2: (e) => e.restaurants?.midRangeForTwo,
  groceries_items_sum: (e) => (e.groceries?.basketItemsSum ? { average: e.groceries.basketItemsSum, low: null, high: null } : null),
  budget_ex_rent_numbeo_single: (e) => e.budget?.single, budget_ex_rent_numbeo_family4: (e) => e.budget?.family4,
  idx_col_ex_rent: (e) => (e.indices?.costOfLiving ? { average: e.indices.costOfLiving } : null),
  idx_rent: (e) => (e.indices?.rent ? { average: e.indices.rent } : null),
  idx_col_incl_rent: (e) => (e.indices?.costOfLivingPlusRent ? { average: e.indices.costOfLivingPlusRent } : null),
  idx_groceries: (e) => (e.indices?.groceries ? { average: e.indices.groceries } : null),
  idx_restaurants: (e) => (e.indices?.restaurants ? { average: e.indices.restaurants } : null),
};
const BLOCK_OF = (metric) => (metric.startsWith('rent_') ? 'rent' : ['utilities_85m2', 'internet'].includes(metric) ? 'utilities'
  : metric.startsWith('meal_') ? 'restaurants' : metric === 'groceries_items_sum' ? 'groceries' : metric.startsWith('budget_') ? 'budget' : 'indices');
const APIFY_PATH = {
  rent_centre_1br: (c) => c.rent?.items?.centre_1br, rent_outside_1br: (c) => c.rent?.items?.outside_1br,
  rent_centre_3br: (c) => c.rent?.items?.centre_3br, rent_outside_3br: (c) => c.rent?.items?.outside_3br,
  utilities_85m2: (c) => c.utilities?.basic85m2, internet: (c) => c.utilities?.internet,
  meal_inexpensive: (c) => c.restaurants?.inexpensiveMeal, meal_midrange_2: (c) => c.restaurants?.midRangeForTwo,
  groceries_items_sum: (c) => (c.groceries?.basketItemsSum ? { average: c.groceries.basketItemsSum } : null),
};
const USER_PATH = {
  rent_centre_1br: (c) => c.rent?.centre_1br, rent_outside_1br: (c) => c.rent?.outside_1br,
  rent_centre_3br: (c) => c.rent?.centre_3br, rent_outside_3br: (c) => c.rent?.outside_3br,
  utilities_85m2: (c) => c.utilities?.basic85m2, internet: (c) => c.utilities?.internet,
  meal_inexpensive: (c) => c.restaurants?.inexpensiveMeal, meal_midrange_2: (c) => c.restaurants?.midRangeForTwo,
  groceries_items_sum: (c) => (c.groceries?.basketItemsSum ? { average: c.groceries.basketItemsSum } : null),
  budget_ex_rent_numbeo_single: (c) => c.budget?.single, budget_ex_rent_numbeo_family4: (c) => c.budget?.family4,
};
/** მომხმარებლის ასლის USD მნიშვნელობა მისიის ვალუტაში (EUR — რეპოს კურსით). */
const userInCur = (v, cur) => (v === null ? null : cur === 'EUR' ? v / USD_PER_EUR : v);
const near = (a, b, tol = 0.006) => a !== null && b !== null && Math.abs(a - b) <= Math.max(0.011, Math.abs(b) * tol);

const METRICS = [...Object.keys(LIVE_METRICS), ...Object.keys(TXT_ITEMS)];
const out = {};
const summary = { perMetric: {}, flags: {} };
for (const m of METRICS) summary.perMetric[m] = { present: 0, exact: 0, capital: 0, estimated: 0, missing: 0, rangeMissing: 0, rangeRatioGe3: 0 };

for (const loc of locations) {
  for (const cur of fundingCur[loc]) {
    const key = `${loc}|${cur}`;
    const e = live[key];
    const a = apify[loc] && apify[loc].currency === cur ? apify[loc] : null;
    const u = userDoc.cities[loc] || null;
    const txtLoc = CAPITAL_TXT[loc] || loc;
    const t = txt[entryOf[txtLoc]] || null;
    const nm = names[loc] || {};
    const rl = e?.resolvedLocation || {};
    const cityCapital = rl.matchStatus === 'capital-fallback' || rl.matchStatus === 'nearby-explained';
    const apifyFetched = a ? (a.fetchedAt || apifyDoc.source.fetchedAt) : null;
    const rec = {
      currency: cur,
      numbeoCity: nm.numbeoCity ?? null,
      liveMatchStatus: rl.matchStatus ?? null,
      fallbackFrom: rl.fallbackFrom?.locationId ?? null,
      excluded: Boolean(nm.apifyExclude), excludedReason: nm.apifyExclude ?? null,
      nameVerifiedInRankings: nm.verified ?? null,
      quality: {
        userSnapshotRetrieval: u?.retrieval ?? (t?.retrieval ?? null),
        signalsFromCapital: Boolean(CAPITAL_TXT[loc]),
        numbeoSourceUpdatedAt: t?.sourceUpdatedAt ?? u?.sourceUpdatedAt ?? null,
        contributors12m: t?.contributors12m ?? null,
        entries12m: t?.entries12m ?? null,
        itemCoverage: t?.coverage ?? null,
        numbeoEstimatedNote: Boolean(t?.numbeoEstimatedNote),
        notInNumbeoRankings: Boolean(t?.notInRankings) || nm.verified === false,
        originalCurrency: t?.originalCurrency ?? null,
        qualitySignalSource: t ? `${F.userTxt} [${String(t.entryNo).padStart(3, '0')}] (Numbeo page text as copied by the user, 2026-10-31)${CAPITAL_TXT[loc] ? ` — capital ${CAPITAL_TXT[loc]}` : ''}` : null,
      },
      fetchedAt: { live: e?.fetchedAt ?? null, apify: apifyFetched, userSnapshot: u ? userDoc.source.retrievedAt : null },
      liveWarnings: (e?.warnings || []).map((w) => w.code),
      metrics: {},
    };
    for (const metric of Object.keys(LIVE_METRICS)) {
      const v = e ? LIVE_METRICS[metric](e) : null;
      const block = e?.[BLOCK_OF(metric)] || {};
      const blockFallback = Boolean(block.fallback);
      const isBudget = metric.startsWith('budget_');
      const estimated = isBudget ? Boolean(e?.budget?.estimated) : false;
      const value = v?.average ?? null;
      const low = v?.low ?? null; const high = v?.high ?? null;
      // წარმომავლობა: რომელ ასლს ემთხვევა ცოცხალი მნიშვნელობა
      let origin = null; let referenceDate = null;
      const av = a && APIFY_PATH[metric] ? num(APIFY_PATH[metric](a)?.average) : null;
      const uvRaw = u && USER_PATH[metric] ? num(USER_PATH[metric](u)?.average) : null;
      const uv = userInCur(uvRaw, cur);
      if (value !== null) {
        if (metric.startsWith('idx_')) { origin = blockFallback || cityCapital ? 'apify-rankings (capital)' : 'apify-rankings'; referenceDate = apifyDocDate(a); }
        else if (isBudget) { origin = estimated ? 'estimated-from-index' : 'user-snapshot'; referenceDate = estimated ? null : (u?.sourceUpdatedAt ?? null); }
        else if (av !== null && num(value) === av) { origin = `apify-snapshot-${apifyFetched}`; referenceDate = apifyFetched; }
        else if (nm.apifyExclude && !cityCapital && u && uv !== null && near(num(value), uv, 0.01)) { origin = `user-snapshot-${u.retrieval}`; referenceDate = u.sourceUpdatedAt; }
        else { origin = `live-worker-refresh-${e?.fetchedAt?.slice(0, 10)}${cityCapital ? ` (via ${rl.fallbackFrom?.locationId})` : ''}`; referenceDate = e?.fetchedAt?.slice(0, 10) ?? null; }
      }
      const geoMatch = value === null ? null : (cityCapital || blockFallback) ? 'capital' : 'exact';
      const rr = ratio(low, high);
      const diffApifyVsUser = av !== null && uv !== null && uv !== 0 ? dec(((av - uv) / uv) * 100, 1) : null;
      rec.metrics[metric] = {
        present: value !== null, value, currency: metric.startsWith('idx_') ? null : cur,
        unit: metric.startsWith('idx_') ? 'index (New York=100)' : null,
        low, high, rangeRatio: rr, rangeType: low !== null && high !== null ? 'published-min-max' : null,
        origin, referenceDate, ageDaysAtAudit: referenceDate && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate) ? daysBetween(referenceDate, AUDIT_DATE) : null,
        geoMatch, estimated, fallback: blockFallback || cityCapital,
        apifySnapshotValue: av === null ? null : dec(av), userSnapshotValueInCur: uv === null ? null : dec(uv),
        matchesUserSnapshotWithin1Pct: value !== null && uv !== null ? near(num(value), uv, 0.01) : null,
        diffApifyVsUserSnapshotPct: diffApifyVsUser,
        diffLiveVsApifySnapshotPct: av !== null && value !== null && av !== 0 && !metric.startsWith('idx_') ? dec(((num(value) - av) / av) * 100, 1) : null,
      };
    }
    for (const metric of Object.keys(TXT_ITEMS)) {
      const it = t?.items?.[metric] || null;
      const value = it?.value ?? null;
      const capital = Boolean(CAPITAL_TXT[loc]);
      rec.metrics[metric] = {
        present: value !== null, value, currency: value !== null ? 'USD' : null, unit: null,
        low: it?.low ?? null, high: it?.high ?? null, rangeRatio: ratio(it?.low, it?.high),
        rangeType: it?.low && it?.high ? 'published-min-max' : null,
        origin: value !== null ? `user-snapshot-${t.retrieval}${it.converted ? ' (converted to USD, ExchangeRate-API 2026-10-31)' : ''}` : null,
        referenceDate: value !== null ? t.sourceUpdatedAt : null,
        ageDaysAtAudit: value !== null && /^\d{4}-\d{2}-\d{2}$/.test(t.sourceUpdatedAt || '') ? daysBetween(t.sourceUpdatedAt, AUDIT_DATE) : null,
        geoMatch: value === null ? null : capital ? 'capital' : 'exact', estimated: false, fallback: capital,
        notMappedByAdapter: true,
      };
    }
    for (const [metric, r] of Object.entries(rec.metrics)) {
      const s = summary.perMetric[metric];
      if (!r.present) { s.missing++; continue; }
      s.present++; if (r.geoMatch === 'capital') s.capital++; else s.exact++;
      if (r.estimated) s.estimated++;
      if (!metric.startsWith('idx_') && !metric.startsWith('budget_') && metric !== 'groceries_items_sum') {
        if (r.rangeRatio === null) s.rangeMissing++; else if (Number(r.rangeRatio) >= 3) s.rangeRatioGe3++;
      }
    }
    out[key] = rec;
  }
}
function apifyDocDate(a) { return a ? (a.fetchedAt ? apifyDoc.source.fetchedAt : apifyDoc.source.fetchedAt) : null; } // ინდექსები: rankings 2026-11-04 (indicesKept)

const doc = {
  sourceId: 'numbeo-audit',
  kind: 'derived-quality-audit',
  retrievedAt: AUDIT_DATE,
  script: 'scripts/market/fetch-numbeo-audit.mjs',
  licence: {
    provider: 'Numbeo.com (via Apify automation-lab/numbeo-scraper and a user-compiled copy)',
    redistributionAllowed: false,
    termsUrl: 'https://www.numbeo.com/common/terms_of_use.jsp',
    termsCheckedAt: AUDIT_DATE,
    note: 'Values below are copies of Numbeo-derived values ALREADY present in the repo files listed in inputs; no new Numbeo value was collected. Numbeo terms prohibit automated collection without prior written permission and public re-dissemination without consent — see docs/market-data/numbeo-and-local.md. Lead decision required before committing this file to a public repo; a values-free variant can be produced with --strip-values.',
  },
  inputs: Object.values(F).map((p) => ({ file: p, sha256: sha256(p) })),
  definitions: {
    rangeRatio: 'high / low of the published Numbeo min–max range (NOT a confidence interval). null = no range published/kept.',
    geoMatch: 'exact = city\'s own Numbeo page; capital = value shown for this location comes from the capital/embassy city (capital-fallback block or nearby-explained).',
    origin: 'which repo copy the live value (market-live-snapshot.json) matches: apify-snapshot-<date> (identical to market-apify-snapshot.json) | user-snapshot-direct|archive (market-snapshot.json, ≤1% after EUR conversion) | live-worker-refresh-<date> (Worker cron fetch, only in the live export) | apify-rankings | estimated-from-index.',
    referenceDate: 'Apify fetch date for actor values (Numbeo page update date unknown); Numbeo "last update" date for user-snapshot values.',
    estimated: 'budget_estimated: live budget = New York budget × index / 100 (app computation, not a Numbeo figure).',
    excluded: 'city in numbeo-city-names.json apifyExclude (not fetched by the cron batches).',
    diffLiveVsApifySnapshotPct: '(live value − Apify snapshot value) / Apify snapshot × 100 — change between two actor fetches ~4 weeks apart (volatility / thin-data proxy; includes FX effects for non-USD/EUR-priced cities).',
    diffApifyVsUserSnapshotPct: '(Apify value − user-snapshot value converted to mission currency at repo rate 1 EUR = 1.119954 USD) / user-snapshot × 100.',
  },
  summary,
  cities: out,
};
if ('strip-values' in args) {
  for (const c of Object.values(doc.cities)) for (const m of Object.values(c.metrics)) { m.value = null; m.low = null; m.high = null; m.apifySnapshotValue = null; m.userSnapshotValueInCur = null; }
  doc.licence.note += ' (values stripped)';
}
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(doc, null, 1) + '\n');
console.log(`wrote ${rel(OUT)}: ${Object.keys(out).length} location×currency entries`);
