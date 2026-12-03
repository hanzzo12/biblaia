#!/usr/bin/env node
// კონსოლიდაცია: src/data/market/sources/**/*.json (+ methodology.json) → latest.json, history/<date>.json, changes/<date>.json.
// docs/market-data/contract.md §2–§5. ჩონჩხი (PHASE 1): წესები — methodology.json-დან; მის არქონისას — DEFAULT_METHODOLOGY
// (ცხადად მონიშნული დროებითი წესები, `placeholder: true`). ბოლო ვალიდური latest.json **არ გადაიწერება**, თუ ახალი შედეგი
// არასრული/საეჭვოა (დაფარვის ვარდნა, ბევრი დაუჯერებელი მნიშვნელობა, სქემის შეცდომა) — მაშინ იწერება მხოლოდ changes/<date>.json
// (`refused: true`, მიზეზებით) და გასვლის კოდი 2.
//   node scripts/market/consolidate.mjs [--date=YYYY-MM-DD] [--out-dir=DIR] [--sources-dir=DIR] [--dry-run]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateLatest, listJson } from './validate.mjs';
import { PLAUSIBILITY_RULES, historyFactor } from '../../src/providers/plausibility.js';
import { isStale, makeProvenance, referencePeriodEnd } from '../../src/providers/quality.js';
import { frequencyFromPeriod } from '../../src/providers/latest.js';
import { capitalFor } from '../../src/providers/resolve.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * ⚠ დროებითი (PLACEHOLDER) წესები — სანამ ხელმძღვანელი დაწერს src/data/market/methodology.json-ს.
 * ყველა ველი შეიძლება გადაიფაროს methodology.json-ით (ზედაპირული შერწყმა თითო სექციაზე).
 */
export const DEFAULT_METHODOLOGY = Object.freeze({
  version: 'placeholder-0', placeholder: true,
  note: 'PLACEHOLDER rules (scripts/market/consolidate.mjs DEFAULT_METHODOLOGY) until src/data/market/methodology.json exists.',
  /** გეო-დამთხვევის რიგი: ჯერ exact; მხოლოდ მისი არქონისას capital, შემდეგ country (fallback: true). სხვა მნიშვნელობა = country. */
  geoPreference: ['exact', 'capital', 'country'],
  /** აგრეგაცია წყაროებს შორის (თითო წყაროდან უახლესი საანგარიშო პერიოდი). */
  aggregate: 'median',
  /** წყარო, რომლის პერიოდი უახლესზე ამდენ თვეზე ძველია, აგრეგაციაში არ შედის. */
  maxPeriodGapMonths: 24,
  /** სანდოობა: high — ≥ 2 წყარო, განსხვავება ≤ 15%; medium — 1 წყარო ან ≤ 35%; low — fallback/მოძველებული/> 35%. */
  confidence: { minSourcesHigh: 2, highMaxDisagreementPercent: 15, mediumMaxDisagreementPercent: 35 },
  /** მნიშვნელოვანი ცვლილება changes/<date>.json-ში. */
  significantChangePercent: 10,
  /** ჩაწერის დაცვა. */
  guards: { maxCoverageDropPercent: 10, maxLocationDrop: 5, maxImplausibleShare: 0.05, minValues: 1 },
  /** მეტრიკები, რომლებიც კონსოლიდაციაში არ შედის (გლობალური კურსები — მხოლოდ კონვერტაციისთვის). */
  excludeMetricPrefixes: ['fx_'],
});

/* ------------------------------------------------------------ exact decimals */

/** @param {string} d @returns {[bigint, bigint]} */
const rat = (d) => { const [i, f = ''] = String(d).split('.'); return [BigInt(i + f), 10n ** BigInt(f.length)]; };
/** @param {[bigint, bigint]} a @param {[bigint, bigint]} b */
const cmpR = (a, b) => { const x = a[0] * b[1]; const y = b[0] * a[1]; return x < y ? -1 : x > y ? 1 : 0; };
/** half-up, k ათწილადი, ბოლო ნულები მოიჭრება, თუ trim. @param {[bigint, bigint]} r @param {number} k */
function fmt(r, k, trim = false) {
  const s = 10n ** BigInt(k); const num = r[0] * s; let n = num / r[1];
  if ((num % r[1]) * 2n >= r[1]) n += 1n;
  if (n === 0n) return null;
  let out = k ? `${n / s}.${(n % s).toString().padStart(k, '0')}` : `${n}`;
  if (trim && k) out = out.replace(/\.?0+$/, '');
  return out;
}
/** @param {[bigint, bigint][]} xs */
function medianR(xs) {
  const s = xs.slice().sort(cmpR); const m = s.length;
  if (m % 2) return s[(m - 1) / 2];
  const a = s[m / 2 - 1]; const b = s[m / 2];
  return /** @type {[bigint, bigint]} */ ([a[0] * b[1] + b[0] * a[1], 2n * a[1] * b[1]]);
}
const isDec = (v) => typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v) && /[1-9]/.test(v);
const periodEnd = (rp) => (typeof rp === 'string' ? referencePeriodEnd(rp.length === 10 ? rp.slice(0, 7) : rp) : null);

/* ------------------------------------------------------------ inputs */

/** @param {string} dir */
export function loadObservationFiles(dir) {
  return listJson(dir).map((file) => {
    try { return { file: path.relative(ROOT, file), data: JSON.parse(readFileSync(file, 'utf8')) }; } catch (e) { return { file: path.relative(ROOT, file), error: `invalid JSON: ${e.message}` }; }
  });
}
/** მისიის ლოკაციები და დაფინანსების ვალუტა. @param {any} normative */
export function missionLocations(normative) {
  /** @type {Map<string, { currency: string, city: string|null }>} */
  const m = new Map();
  const names = Object.fromEntries((normative.locations || []).map((l) => [l.id, l.name_en || l.name_ka || null]));
  for (const x of normative.missions || []) if (x.locationId && x.fundingCurrency && !m.has(x.locationId)) m.set(x.locationId, { currency: x.fundingCurrency, city: names[x.locationId] ?? null });
  return m;
}
/** sources.json → { id → { redistributionAllowed, frequency } } (array ან object ფორმა). @param {any} s */
function sourcesIndex(s) {
  const list = Array.isArray(s) ? s : Array.isArray(s?.sources) ? s.sources : s && typeof s === 'object' ? Object.entries(s).map(([id, v]) => ({ id, ...(v || {}) })) : [];
  return Object.fromEntries(list.filter((x) => x && (x.id || x.sourceId)).map((x) => [x.id || x.sourceId, x]));
}

/* ------------------------------------------------------------ consolidate */

/**
 * @param {{ files: { file: string, data?: any, error?: string }[], methodology?: any, locations: Map<string, { currency: string, city: string|null }>,
 *           previous?: any, date: string, generatedAt?: string, sources?: any }} p
 * @returns {{ latest: any, changes: any, ok: boolean, reasons: string[] }}
 */
export function consolidate(p) {
  const M = { ...DEFAULT_METHODOLOGY, ...(p.methodology || {}),
    confidence: { ...DEFAULT_METHODOLOGY.confidence, ...(p.methodology?.confidence || {}) },
    guards: { ...DEFAULT_METHODOLOGY.guards, ...(p.methodology?.guards || {}) } };
  const now = Date.parse(`${p.date}T00:00:00Z`);
  const srcIdx = sourcesIndex(p.sources);
  const failedSources = []; const skippedSources = []; const warnings = [];
  /** @type {{ sourceId: string, retrievedAt: string, o: any }[]} */
  const obs = [];
  /** @type {Record<string, { rate: string, referencePeriod: string, sourceId: string, url: string }>} */
  const fx = {};
  for (const f of p.files) {
    if (f.error) { failedSources.push({ file: f.file, sourceId: null, error: f.error }); continue; }
    const d = f.data;
    if (!d || !Array.isArray(d.observations)) { skippedSources.push({ file: f.file, sourceId: d?.sourceId ?? null, reason: 'no observations' }); continue; }
    if (!d.sourceId || !/^\d{4}-\d{2}-\d{2}$/.test(String(d.retrievedAt))) { failedSources.push({ file: f.file, sourceId: d.sourceId ?? null, error: 'missing sourceId/retrievedAt' }); continue; }
    const meta = srcIdx[d.sourceId];
    if (meta && meta.redistributionAllowed !== true) { skippedSources.push({ file: f.file, sourceId: d.sourceId, reason: `redistributionAllowed: ${JSON.stringify(meta.redistributionAllowed)}` }); continue; }
    if (p.sources && !meta) warnings.push(`${d.sourceId}: not listed in sources.json (licence unknown)`);
    for (const o of d.observations) {
      if (!o || typeof o.metric !== 'string') continue;
      const fm = /^fx_([A-Z]{3})_per_EUR$/.exec(o.metric);
      if (fm && isDec(o.value) && typeof o.referencePeriod === 'string') {
        const cur = fx[fm[1]];
        if (!cur || (periodEnd(o.referencePeriod) ?? 0) > (periodEnd(cur.referencePeriod) ?? 0)) fx[fm[1]] = { rate: o.value, referencePeriod: o.referencePeriod, sourceId: d.sourceId, url: o.url };
      }
      obs.push({ sourceId: d.sourceId, retrievedAt: d.retrievedAt, o });
    }
  }

  /** თანხა `from` ვალუტიდან `to`-ში (EUR-ის გავლით, ECB X per EUR). @returns {{ r: [bigint, bigint], fx: any }|null} */
  const convert = (/** @type {string} */ v, /** @type {string} */ from, /** @type {string} */ to) => {
    let r = rat(v);
    if (from === to) return { r, fx: null };
    const used = [];
    if (from !== 'EUR') { const x = fx[from]; if (!x) return null; const q = rat(x.rate); r = [r[0] * q[1], r[1] * q[0]]; used.push({ pair: `${from}/EUR`, ...x }); }
    if (to !== 'EUR') { const x = fx[to]; if (!x) return null; const q = rat(x.rate); r = [r[0] * q[0], r[1] * q[1]]; used.push({ pair: `${to}/EUR`, ...x }); }
    return { r, fx: used.map((u) => ({ pair: u.pair, rate: u.rate, referencePeriod: u.referencePeriod, sourceId: u.sourceId })) };
  };

  // დაჯგუფება: locationId → metric → კანდიდატები
  /** @type {Map<string, Map<string, any[]>>} */
  const groups = new Map();
  let candidates = 0; const implausible = [];
  for (const { sourceId, retrievedAt, o } of obs) {
    if (!o.locationId || !p.locations.has(o.locationId)) continue;
    if (M.excludeMetricPrefixes.some((x) => o.metric.startsWith(x))) continue;
    if (!isDec(o.value)) continue; // აკლია (null) — არ ითვლება; 0 — არასოდეს
    const loc = p.locations.get(o.locationId);
    const money = typeof o.currency === 'string' && /^[A-Z]{3}$/.test(o.currency) && o.unit !== 'index' && o.unit !== 'rate';
    if (o.currency && !money) continue; // LCU და მსგ. — კონვერტაცია შეუძლებელია
    let value = rat(o.value); let fxUsed = null;
    if (money) {
      const c = convert(o.value, o.currency, loc.currency);
      if (!c) { warnings.push(`${o.locationId}.${o.metric}: no FX ${o.currency}→${loc.currency}`); continue; }
      value = c.r; fxUsed = c.fx;
    }
    candidates++;
    const rule = PLAUSIBILITY_RULES[o.metric];
    const b = rule ? rule.bounds[rule.money ? loc.currency : 'index'] : null;
    if (b && (cmpR(value, rat(b[0])) < 0 || cmpR(value, rat(b[1])) > 0)) { implausible.push(`${o.locationId}.${o.metric}:${sourceId}:bounds`); continue; }
    const geo = M.geoPreference.includes(o.geoMatch) ? o.geoMatch : 'country';
    const byMetric = groups.get(o.locationId) ?? new Map(); groups.set(o.locationId, byMetric);
    const list = byMetric.get(o.metric) ?? []; byMetric.set(o.metric, list);
    list.push({ sourceId, retrievedAt, o, geo, value, money, fxUsed, end: periodEnd(o.referencePeriod) ?? Date.parse(`${retrievedAt}T00:00:00Z`) });
  }

  /** @type {any} */
  const latest = {};
  const prev = p.previous && typeof p.previous === 'object' ? p.previous : null;
  for (const [locationId, loc] of [...p.locations].sort(([a], [b]) => a.localeCompare(b))) {
    const byMetric = groups.get(locationId);
    if (!byMetric) continue;
    const metrics = {};
    for (const [metric, list0] of [...byMetric].sort(([a], [b]) => a.localeCompare(b))) {
      // საუკეთესო გეო-დონე
      const tier = M.geoPreference.find((g) => list0.some((x) => x.geo === g)) ?? 'country';
      let list = list0.filter((x) => x.geo === tier);
      // ერთეული: ყველაზე ხშირი
      const units = list.reduce((a, x) => ((a[x.o.unit] = (a[x.o.unit] || 0) + 1), a), /** @type {Record<string, number>} */ ({}));
      const unit = Object.entries(units).sort((a, b) => b[1] - a[1])[0][0];
      list = list.filter((x) => x.o.unit === unit);
      // თითო წყაროდან უახლესი პერიოდი; ძალიან ძველი წყარო აგრეგაციაში არ შედის
      /** @type {Map<string, any>} */
      const perSource = new Map();
      for (const x of list) { const c = perSource.get(x.sourceId); if (!c || x.end > c.end) perSource.set(x.sourceId, x); }
      const newestEnd = Math.max(...[...perSource.values()].map((x) => x.end));
      const gapMs = M.maxPeriodGapMonths * 30.4375 * 86400000;
      const used = [...perSource.values()].filter((x) => newestEnd - x.end <= gapMs);
      const dropped = perSource.size - used.length;
      const values = used.map((x) => x.value);
      const med = medianR(values);
      const digits = used[0].money ? 2 : 4;
      const recommended = fmt(med, digits, !used[0].money);
      const newest = used.reduce((a, x) => (x.end > a.end ? x : a), used[0]);
      const prov = makeProvenance(newest.sourceId, newest.retrievedAt, typeof newest.o.referencePeriod === 'string' && newest.o.referencePeriod.length !== 10 ? newest.o.referencePeriod : null,
        srcIdx[newest.sourceId]?.frequency || srcIdx[newest.sourceId]?.periodicity || frequencyFromPeriod(newest.o.referencePeriod));
      const stale = prov ? isStale(/** @type {any} */ (prov), now).stale : false;
      let disagreement = null;
      if (values.length >= 2) {
        const s = values.slice().sort(cmpR); const lo = s[0]; const hi = s[s.length - 1];
        // (max − min) / median × 100
        disagreement = fmt([(hi[0] * lo[1] - lo[0] * hi[1]) * med[1] * 100n, hi[1] * lo[1] * med[0]], 1, true) ?? '0';
        if (disagreement === '0') disagreement = null;
      }
      const C = M.confidence; const dis = disagreement === null ? 0 : Number(disagreement);
      const fallback = tier !== 'exact';
      /** @type {string[]} */ const mw = [];
      let confidence = 'medium'; let reason = `${used.length} source(s), ${tier} geo match`;
      if (fallback || stale || dis > C.mediumMaxDisagreementPercent) { confidence = 'low'; reason += fallback ? '; not the city itself' : stale ? '; stale' : `; sources disagree by ${disagreement}%`; }
      else if (used.length >= C.minSourcesHigh && dis <= C.highMaxDisagreementPercent) confidence = 'high';
      if (stale) mw.push('stale');
      if (dropped) mw.push(`${dropped} older source(s) excluded (> ${M.maxPeriodGapMonths} months behind)`);
      // ისტორია: წინა კონსოლიდირებულ მნიშვნელობასთან (კატეგორიის ლიმიტით) — საეჭვო, მაგრამ არ იშლება
      const pm = prev?.[locationId]?.metrics?.[metric];
      const rule = PLAUSIBILITY_RULES[metric];
      if (rule && pm && isDec(pm.recommendedValue) && recommended) {
        const months = pm.retrievedAt ? Math.max(1, (now - Date.parse(`${pm.retrievedAt}T00:00:00Z`)) / (30.4375 * 86400000)) : 1;
        const f = historyFactor(rule, months); const r = Number(recommended) / Number(pm.recommendedValue);
        if (r > f || r < 1 / f) { implausible.push(`${locationId}.${metric}:history:${r.toFixed(2)}`); mw.push(`change vs previous ×${r.toFixed(2)} exceeds ±${f.toFixed(2)}`); confidence = 'low'; reason += '; large change vs previous'; }
      }
      const single = used.length === 1 ? used[0] : null;
      const rangeOf = (/** @type {any} */ x) => {
        const rg = x.o.range; if (!rg || !rg.type || !(isDec(rg.low) || isDec(rg.high))) return { low: null, high: null, type: null };
        const cv = (/** @type {string} */ v) => (isDec(v) ? (x.money ? (() => { const c = convert(v, x.o.currency, loc.currency); return c ? fmt(c.r, 2) : null; })() : v) : null);
        return { low: cv(rg.low), high: cv(rg.high), type: rg.type };
      };
      const fbFrom = tier === 'capital' ? (capitalFor(locationId)?.locationId ?? null) : null;
      metrics[metric] = {
        recommendedValue: recommended, currency: used[0].money ? loc.currency : null, unit,
        ...(used[0].o.base ? { base: String(used[0].o.base) } : {}),
        range: single ? rangeOf(single) : { low: null, high: null, type: null },
        confidence: recommended ? confidence : 'insufficient', confidenceReason: reason.slice(0, 500),
        method: `${M.placeholder ? '[placeholder] ' : ''}${used.length > 1 ? `${M.aggregate} of latest value per source` : 'single source, latest reference period'}${used.some((x) => x.fxUsed) ? '; converted with ECB reference rates (X per EUR)' : ''}`,
        referencePeriod: typeof newest.o.referencePeriod === 'string' ? newest.o.referencePeriod : null,
        retrievedAt: newest.retrievedAt,
        sourceValues: used.map((x) => ({
          sourceId: x.sourceId, value: fmt(x.value, x.money ? 2 : 4, !x.money) ?? x.o.value, currency: x.money ? loc.currency : null,
          referencePeriod: x.o.referencePeriod ?? null, retrievedAt: x.retrievedAt, url: x.o.url, geoMatch: M.geoPreference.includes(x.o.geoMatch) ? x.o.geoMatch : 'country',
          stat: x.o.stat ?? 'average', n: Number.isSafeInteger(x.o.n) ? x.o.n : null,
          ...(x.o.sourceGeo ? { sourceGeo: String(x.o.sourceGeo).slice(0, 200) } : {}),
          ...(x.o.table ? { table: String(x.o.table).slice(0, 200) } : {}),
          ...(x.fxUsed ? { originalValue: x.o.value, originalCurrency: x.o.currency, fx: { steps: x.fxUsed } } : {}),
        })),
        sourceDisagreementPercent: disagreement, estimated: used.some((x) => x.o.estimated === true || x.o.stat === 'computed'),
        fallback, fallbackFrom: fbFrom, stale,
        warnings: [...mw, ...(tier !== 'exact' && !M.geoPreference.includes(used[0].o.geoMatch) ? [`geoMatch "${used[0].o.geoMatch}" treated as country`] : [])].slice(0, 20),
      };
    }
    if (Object.keys(metrics).length) latest[locationId] = { currency: loc.currency, ...(loc.city ? { city: loc.city } : {}), metrics };
  }
  const sourceIds = [...new Set(obs.map((x) => x.sourceId))].sort();
  latest._meta = { generatedAt: p.generatedAt || new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), date: p.date,
    methodology: { version: String(M.version), placeholder: !!M.placeholder }, sources: sourceIds, script: 'scripts/market/consolidate.mjs' };

  // დაფარვა და ცვლილებები
  const cov = (/** @type {any} */ l) => {
    if (!l) return null;
    let values = 0; let locs = 0;
    for (const [k, r] of Object.entries(l)) { if (k === '_meta') continue; const n = Object.values(r.metrics || {}).filter((m) => m && m.recommendedValue != null).length; values += n; if (n) locs++; }
    return { locations: locs, values };
  };
  const now2 = cov(latest); const before = cov(prev);
  latest._meta.coverage = { ...now2, candidates, implausible: implausible.length };
  const reasons = [];
  const G = M.guards;
  if (now2.values < G.minValues) reasons.push(`no values (${now2.values})`);
  if (before && before.values > 0 && now2.values < before.values * (1 - G.maxCoverageDropPercent / 100)) reasons.push(`coverage drop: ${before.values} → ${now2.values} values (> ${G.maxCoverageDropPercent}%)`);
  if (before && now2.locations < before.locations - G.maxLocationDrop) reasons.push(`location drop: ${before.locations} → ${now2.locations} (> ${G.maxLocationDrop})`);
  const share = candidates ? implausible.length / candidates : 0;
  if (share > G.maxImplausibleShare) reasons.push(`implausible share ${(share * 100).toFixed(1)}% > ${G.maxImplausibleShare * 100}%`);
  const v = validateLatest(latest);
  if (!v.ok) reasons.push(`schema/traceability: ${v.errors.slice(0, 5).join('; ')}`);

  const significant = []; const updated = new Set(); const removed = [];
  for (const [loc, r] of Object.entries(latest)) {
    if (loc === '_meta') continue;
    for (const [metric, m] of Object.entries(r.metrics)) {
      const pm = prev?.[loc]?.metrics?.[metric];
      if (!pm || pm.recommendedValue !== m.recommendedValue) updated.add(loc);
      if (pm && isDec(pm.recommendedValue) && isDec(m.recommendedValue)) {
        const ch = (Number(m.recommendedValue) / Number(pm.recommendedValue) - 1) * 100;
        if (Math.abs(ch) >= M.significantChangePercent) significant.push({ locationId: loc, metric, from: pm.recommendedValue, to: m.recommendedValue, changePercent: ch.toFixed(1) });
      }
    }
  }
  if (prev) for (const [loc, r] of Object.entries(prev)) { if (loc === '_meta') continue; for (const metric of Object.keys(r.metrics || {})) if (!latest[loc]?.metrics?.[metric]) removed.push(`${loc}.${metric}`); }
  const changes = {
    date: p.date, generatedAt: latest._meta.generatedAt, methodology: latest._meta.methodology,
    refused: reasons.length > 0, reasons,
    coverage: { now: now2, previous: before, candidates, implausibleShare: Number(share.toFixed(4)) },
    citiesUpdated: [...updated].sort(), significantChanges: significant.slice(0, 1000), removedMetrics: removed.slice(0, 1000),
    implausible: implausible.slice(0, 500), failedSources, skippedSources, warnings: [...new Set(warnings)].slice(0, 500),
  };
  return { latest, changes, ok: reasons.length === 0, reasons };
}

/**
 * ჩაწერა: ok → latest.json + history/<date>.json + changes/<date>.json; უარი → მხოლოდ changes/<date>.json (latest.json უცვლელი).
 * @param {{ latest: any, changes: any, ok: boolean }} r @param {string} outDir @param {string} date
 */
export function writeResult(r, outDir, date) {
  mkdirSync(path.join(outDir, 'changes'), { recursive: true });
  writeFileSync(path.join(outDir, 'changes', `${date}.json`), JSON.stringify(r.changes, null, 1) + '\n');
  if (!r.ok) return { written: ['changes'] };
  mkdirSync(path.join(outDir, 'history'), { recursive: true });
  const text = JSON.stringify(r.latest, null, 1) + '\n';
  writeFileSync(path.join(outDir, 'history', `${date}.json`), text);
  writeFileSync(path.join(outDir, 'latest.json'), text);
  return { written: ['latest', 'history', 'changes'] };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (k) => process.argv.slice(2).find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const date = arg('date') || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { console.error('--date=YYYY-MM-DD'); process.exit(64); }
  const outDir = path.resolve(arg('out-dir') || path.join(ROOT, 'src/data/market'));
  const srcDir = path.resolve(arg('sources-dir') || path.join(ROOT, 'src/data/market/sources'));
  const readIf = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null);
  const methodology = readIf(path.join(ROOT, 'src/data/market/methodology.json'));
  if (!methodology) console.warn('⚠ src/data/market/methodology.json not found — using PLACEHOLDER rules (DEFAULT_METHODOLOGY).');
  const r = consolidate({
    files: loadObservationFiles(srcDir), methodology, sources: readIf(path.join(ROOT, 'src/data/market/sources.json')),
    locations: missionLocations(JSON.parse(readFileSync(path.join(ROOT, 'src/data/normative-data.json'), 'utf8'))),
    previous: readIf(path.join(outDir, 'latest.json')), date,
  });
  const c = r.changes;
  console.log(`${r.ok ? '✓' : '✗ REFUSED'} ${date}: ${c.coverage.now.locations} locations, ${c.coverage.now.values} values (prev ${c.coverage.previous ? c.coverage.previous.values : '—'}), implausible ${c.implausible.length}/${c.coverage.candidates}, updated ${c.citiesUpdated.length}, significant ${c.significantChanges.length}, failed sources ${c.failedSources.length}`);
  for (const x of r.reasons) console.log(`  ${x}`);
  if (process.argv.includes('--dry-run')) process.exit(r.ok ? 0 : 2);
  const w = writeResult(r, outDir, date);
  console.log(`  wrote: ${w.written.join(', ')} → ${path.relative(ROOT, outDir) || '.'}`);
  process.exit(r.ok ? 0 : 2);
}
