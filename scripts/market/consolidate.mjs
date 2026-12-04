#!/usr/bin/env node
// კონსოლიდაცია (docs/market-data/contract.md §2–§5, src/data/market/methodology.json):
//   src/data/market/sources/**/*.json (მხოლოდ sources.json → redistributionAllowed === true)
//   → latest.json, city-mapping.json, quality-report.json, history/<date>.json, changes/<date>.json.
// Numbeo latest.json-ში არასოდეს ხვდება (ლიცენზია) — ის ერთვება გაშვებისას (src/providers/market-db.js). quality-report.json-ში
// Numbeo-სთან მხოლოდ პროცენტული სხვაობებია (მნიშვნელობების გარეშე), გამოთვლილი ლოკალური ასლებიდან.
// დეტერმინისტულია: ყველა თარიღი --date-იდან (generatedAt = <date>T00:00:00Z, მოძველება — ამ დღით).
// ბოლო ვალიდური latest.json არ გადაიწერება, თუ შედეგი არასრული/საეჭვოა — იწერება მხოლოდ changes/<date>.json (refused) და exit 2.
//   node scripts/market/consolidate.mjs --date=YYYY-MM-DD [--out-dir=DIR] [--sources-dir=DIR] [--dry-run]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateLatest, listJson } from './validate.mjs';
import { PLAUSIBILITY_RULES, historyFactor } from '../../src/providers/plausibility.js';
import { isStale, makeProvenance, referencePeriodEnd } from '../../src/providers/quality.js';
import { capitalFor } from '../../src/providers/resolve.js';
import { runtimeView } from '../../src/providers/latest.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const r2 = (p) => path.join(ROOT, p);

/** საინჟინრო პარამეტრები (არა მეთოდოლოგია): ჩაწერის დაცვა და ცვლილებების ანგარიში. methodology.json → `consolidation` გადაფარავს. */
export const CONSOLIDATION_DEFAULTS = Object.freeze({
  significantChangePercent: 10,
  guards: Object.freeze({ maxCoverageDropPercent: 10, maxLocationDrop: 5, maxImplausibleShare: 0.05, minValues: 1 }),
});
/** ევროზონა (+ BGN/DKK ფიქსირებული კურსი): ქირის HICP-ინდექსაცია EUR-ში კურსის გარეშე სწორია. სხვა ვალუტაზე — არა (კვლევის თვის ECB კურსი ფაილში არ არის). */
/** ევროს გარეშე ქვეყნების ეროვნული ვალუტა (ECB კოდი) — ქირის ინდექსირებისთვის ეროვნულ ვალუტაში. */
export const NATIONAL_CURRENCY = { GB: 'GBP', CH: 'CHF', NO: 'NOK', SE: 'SEK', DK: 'DKK', PL: 'PLN', CZ: 'CZK', HU: 'HUF', RO: 'RON', TR: 'TRY', IS: 'ISK', RS: 'RSD', MK: 'MKD', AL: 'ALL', BA: 'BAM', MD: 'MDL' };
/** D4 — EU-ის გარეთ (prc_colc_ext) ოფიციალური ცხოვრების ხარჯი მხოლოდ გადამოწმებაა. */
export const NON_EU_WARNING = 'expat basket at official exchange rate; cross-check only outside the EU';
export const EURO_OR_PEGGED = Object.freeze(['AT', 'BE', 'BG', 'CY', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PT', 'SI', 'SK']);
/** გადატანადი ოფიციალური მეტრიკები (latest-ში უცვლელად, ვალუტის გადაყვანით, თუ ECB-ს კურსი აქვს). */
export const PASS_THROUGH = Object.freeze(['electricity_kwh', 'gas_kwh', 'gas_mcf', 'gas_m3', 'transport_single', 'transport_monthly', 'fuel_litre', 'rent_per_m2', 'idx_rent_change']);

/* ------------------------------------------------------------ exact decimals */
/** @param {string} d @returns {[bigint, bigint]} */
export const rat = (d) => { const [i, f = ''] = String(d).split('.'); return [BigInt(i + f), 10n ** BigInt(f.length)]; };
const mulR = (a, b) => [a[0] * b[0], a[1] * b[1]];
const divR = (a, b) => [a[0] * b[1], a[1] * b[0]];
const cmpR = (a, b) => { const x = a[0] * b[1]; const y = b[0] * a[1]; return x < y ? -1 : x > y ? 1 : 0; };
/** half-up, k ათწილადი; trim → ბოლო ნულები მოიჭრება. 0 → null. */
export function fmt(r, k, trim = false) {
  const s = 10n ** BigInt(k); const num = r[0] * s; let n = num / r[1];
  if ((num % r[1]) * 2n >= r[1]) n += 1n;
  if (n === 0n) return null;
  let out = k ? `${n / s}.${(n % s).toString().padStart(k, '0')}` : `${n}`;
  if (trim && k) out = out.replace(/\.?0+$/, '');
  return out;
}
const medianR = (xs) => { const s = xs.slice().sort(cmpR); const m = s.length; if (m % 2) return s[(m - 1) / 2]; const a = s[m / 2 - 1]; const b = s[m / 2]; return [a[0] * b[1] + b[0] * a[1], 2n * a[1] * b[1]]; };
const isDec = (v) => typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v) && /[1-9]/.test(v);
const periodEnd = (rp) => (typeof rp === 'string' ? referencePeriodEnd(rp.length === 10 ? rp.slice(0, 7) : rp) : null);
const MONTH_MS = 30.4375 * 86400000;
const shortPeriod = (rp) => (typeof rp === 'string' && /^\d{4}(?:-(?:0[1-9]|1[0-2]|S[12]|Q[1-4]))?$/.test(rp) ? rp : null);

/* ------------------------------------------------------------ inputs */
export function loadObservationFiles(dir) {
  return listJson(dir).map((file) => {
    try { return { file: path.relative(ROOT, file), data: JSON.parse(readFileSync(file, 'utf8')) }; } catch (e) { return { file: path.relative(ROOT, file), error: `invalid JSON: ${e.message}` }; }
  });
}
/** მისიის ლოკაციები: ვალუტა, სახელი, ქვეყნის ISO2. */
export function missionLocations(normative) {
  const m = new Map();
  const loc = Object.fromEntries((normative.locations || []).map((l) => [l.id, l]));
  const iso = Object.fromEntries((normative.countries || []).map((c) => [c.id, c.iso2]));
  for (const x of normative.missions || []) {
    if (!x.locationId || !x.fundingCurrency || m.has(x.locationId)) continue;
    const l = loc[x.locationId];
    m.set(x.locationId, { currency: x.fundingCurrency, city: l?.name_en ?? null, country: iso[l?.countryId] ?? x.locationId.slice(0, 2) });
  }
  return m;
}
function registry(sources) { const s = sources?.sources ?? sources ?? {}; return Array.isArray(s) ? Object.fromEntries(s.map((x) => [x.id, x])) : s; }
const freqOf = (meta, rp) => {
  const p = String(meta?.periodicity ?? meta?.frequency ?? '');
  if (/half|semi/i.test(p)) return 'semiannual';
  if (/annual|5 years|rounds/i.test(p)) return 'annual';
  if (/quarter/i.test(p)) return 'quarterly';
  if (/monthly|daily/i.test(p)) return 'monthly';
  return /^\d{4}$/.test(String(rp)) ? 'annual' : /S[12]$/.test(String(rp)) ? 'semiannual' : 'monthly';
};

/* ------------------------------------------------------------ consolidate */

/**
 * @param {{ files: { file: string, data?: any, error?: string }[], methodology: any, sources: any, locations: Map<string, any>,
 *           previous?: any, date: string, numbeo?: (locationId: string, currency: string) => any }} p
 *   numbeo — მხოლოდ quality-report-ის % შედარებისთვის (runtime ასლი; მნიშვნელობები არ იწერება).
 */
export function consolidate(p) {
  const M = p.methodology;
  if (!M || !M.categories || !M.householdScale) throw new Error('methodology.json is required (categories, householdScale)');
  const C = { ...CONSOLIDATION_DEFAULTS, ...(M.consolidation || {}), guards: { ...CONSOLIDATION_DEFAULTS.guards, ...(M.consolidation?.guards || {}) } };
  const now = Date.parse(`${p.date}T00:00:00Z`);
  const generatedAt = `${p.date}T00:00:00Z`;
  const reg = registry(p.sources);
  const failedSources = []; const skippedSources = []; const warnings = []; const implausible = [];
  /** @type {any[]} */ const obs = [];
  for (const f of p.files) {
    if (f.error) { failedSources.push({ file: f.file, sourceId: null, error: f.error }); continue; }
    const d = f.data;
    if (!d || !Array.isArray(d.observations)) { skippedSources.push({ file: f.file, sourceId: d?.sourceId ?? null, reason: 'no observations' }); continue; }
    if (!d.sourceId || !/^\d{4}-\d{2}-\d{2}$/.test(String(d.retrievedAt))) { failedSources.push({ file: f.file, sourceId: d.sourceId ?? null, error: 'missing sourceId/retrievedAt' }); continue; }
    const meta = reg[d.sourceId];
    if (!meta) { skippedSources.push({ file: f.file, sourceId: d.sourceId, reason: 'not in sources.json' }); continue; }
    if (meta.redistributionAllowed !== true) { skippedSources.push({ file: f.file, sourceId: d.sourceId, reason: `redistributionAllowed: ${JSON.stringify(meta.redistributionAllowed)}` }); continue; }
    for (const o of d.observations) if (o && typeof o.metric === 'string') obs.push({ sourceId: d.sourceId, retrievedAt: d.retrievedAt, o });
  }
  const sourcesUsed = new Set();
  const sv = (x, extra = {}) => {
    sourcesUsed.add(x.sourceId);
    return {
      sourceId: x.sourceId, value: x.o.value, currency: x.o.currency ?? null, referencePeriod: x.o.referencePeriod ?? null, retrievedAt: x.retrievedAt,
      url: x.o.url, geoMatch: ['exact', 'capital', 'region', 'country'].includes(x.o.geoMatch) ? x.o.geoMatch : 'country', stat: x.o.stat ?? 'average', n: Number.isSafeInteger(x.o.n) ? x.o.n : null,
      ...(x.o.sourceGeo ? { sourceGeo: String(x.o.sourceGeo).slice(0, 200) } : {}), ...(x.o.table ? { table: String(x.o.table).slice(0, 200) } : {}),
      ...(x.o.base ? { base: String(x.o.base) } : {}), ...(x.o.unit ? { unit: String(x.o.unit) } : {}), ...extra,
    };
  };

  // ---- ინდექსები: ქვეყანა/მეტრიკა/პერიოდი
  const byCountry = new Map(); // `${country}|${metric}` → Map(period → x)
  const fxMonthly = new Map(); const fxDaily = new Map(); const fxCities = new Map();
  for (const x of obs) {
    const o = x.o;
    const fm = /^fx_([A-Z]{3})_per_EUR$/.exec(o.metric);
    if (fm && isDec(o.value)) {
      const cur = fm[1];
      if (o.stat === 'price') { const c = fxDaily.get(cur); if (!c || o.referencePeriod > c.o.referencePeriod) fxDaily.set(cur, x); }
      else (fxMonthly.get(cur) ?? fxMonthly.set(cur, new Map()).get(cur)).set(o.referencePeriod, x);
      const m = /Applies to: ([^.]*)/.exec(String(o.notes || ''));
      if (m) fxCities.set(cur, m[1].split(',').map((s) => s.trim()).filter(Boolean));
      continue;
    }
    if (o.countryId && !o.locationId && isDec(o.value)) {
      const k = `${o.countryId}|${o.metric}`;
      (byCountry.get(k) ?? byCountry.set(k, new Map()).get(k)).set(o.referencePeriod, x);
    }
  }
  const series = (country, metric) => byCountry.get(`${country}|${metric}`) ?? new Map();
  const lastMonthIn = (s, notAfter) => [...s.keys()].filter((k) => /^\d{4}-\d{2}$/.test(k) && (!notAfter || k <= notAfter)).sort().pop() ?? null;
  const fxFor = (cur, month) => {
    const s = fxMonthly.get(cur); if (!s) return null;
    if (s.has(month)) return { x: s.get(month), exact: true };
    const ks = [...s.keys()].sort(); if (!ks.length) return null;
    const near = ks.reduce((a, k) => (Math.abs(Date.parse(`${k}-15`) - Date.parse(`${month}-15`)) < Math.abs(Date.parse(`${a}-15`) - Date.parse(`${month}-15`)) ? k : a), ks[0]);
    return { x: s.get(near), exact: false };
  };
  /** ECB-ით გადაყვანა (თვიური საშუალო, თუ month; სხვაგვარად — უახლესი დღიური). */
  const convert = (valR, from, to, month = null) => {
    if (from === to) return { r: valR, steps: [] };
    let r = valR; const steps = [];
    const rate = (cur) => (month ? fxFor(cur, month)?.x : fxDaily.get(cur)) ?? null;
    if (from !== 'EUR') { const x = rate(from); if (!x) return null; r = divR(r, rat(x.o.value)); steps.push(x); }
    if (to !== 'EUR') { const x = rate(to); if (!x) return null; r = mulR(r, rat(x.o.value)); steps.push(x); }
    return { r, steps };
  };

  // ---- ქალაქის დონის დაკვირვებები
  const byLoc = new Map(); // loc → metric → [x]
  const mapping = {}; // loc → sourceId → [{ sourceGeo, geoMatch }]
  for (const x of obs) {
    const o = x.o;
    const locs = o.locationId ? [o.locationId] : Array.isArray(o.locationIds) ? o.locationIds : [];
    for (const l of locs) {
      if (!p.locations.has(l)) continue;
      const mm = (mapping[l] ??= {}); const arr = (mm[x.sourceId] ??= []);
      const geo = o.locationId ? o.geoMatch : 'country';
      if (!arr.some((a) => a.sourceGeo === (o.sourceGeo ?? null) && a.geoMatch === geo)) arr.push({ sourceGeo: o.sourceGeo ?? null, geoMatch: geo });
      if (o.locationId && isDec(o.value)) ((byLoc.get(l) ?? byLoc.set(l, new Map()).get(l)).get(o.metric) ?? byLoc.get(l).set(o.metric, []).get(o.metric)).push(x);
    }
  }

  const latest = {};
  const metricOut = (loc, metric, m) => { ((latest[loc] ??= { currency: p.locations.get(loc).currency, ...(p.locations.get(loc).city ? { city: p.locations.get(loc).city } : {}), metrics: {} }).metrics)[metric] = m; };
  const staleOf = (x, freq) => { const pr = makeProvenance(x.sourceId, x.retrievedAt, shortPeriod(x.o.referencePeriod), freq); return pr ? isStale(pr, now).stale : false; };
  const base = (o) => ({ range: { low: null, high: null, type: null }, sourceDisagreementPercent: null, estimated: false, fallback: false, fallbackFrom: null, ...o });

  // ---- BE baseline (livingExRent): HBS 2020 one adult × (1 − excluded‰) × PPP AIC 2020 / 12 / HICP_BE 2020 avg
  const hbs = (m) => series('BE', m).get('2020');
  const hbsA1 = hbs('hbs_pps_hh_a1');
  const excl = ['hbs_share_cp041_a1', 'hbs_share_cp042_a1', 'hbs_share_cp10_a1', 'hbs_share_cp125_a1'].map(hbs);
  const ppp = series('BE', 'ppp_eur_per_pps_aic').get('2020');
  const hicpBE = series('BE', 'hicp_total');
  const be2020 = [...hicpBE.entries()].filter(([k]) => k.startsWith('2020-')).map(([, x]) => x);
  let baseline = null;
  if (hbsA1 && excl.every(Boolean) && ppp && be2020.length === 12) {
    const exclSum = excl.reduce((a, x) => a + Number(x.o.value), 0);
    let n = 0n; let d = 1n; for (const x of be2020) { const v = rat(x.o.value); n = n * v[1] + v[0] * d; d *= v[1]; }
    const avg2020 = /** @type {[bigint, bigint]} */ ([n, d * 12n]); // 2020 წლის საშუალო (ზუსტი)
    // A × (1000 − Σ‰)/1000 × PPP / 12  (EUR per month at 2020 Belgian prices)
    const monthly2020 = divR(mulR(mulR(rat(hbsA1.o.value), [BigInt(1000 - exclSum), 1000n]), rat(ppp.o.value)), [12n, 1n]);
    baseline = { monthly2020, avg2020, exclSum, inputs: [hbsA1, ...excl, ppp] };
  } else warnings.push('livingExRent: Belgian HBS/PPP/HICP 2020 inputs incomplete — budgets not computed');
  const scale = M.householdScale.compositions;

  for (const [loc, L] of [...p.locations].sort(([a], [b]) => a.localeCompare(b))) {
    const mets = byLoc.get(loc) ?? new Map();
    const cc = L.country;

    // (1) rent_1br/2br/3br — Eurostat survey (exact, ≤ maxAge y) × HICP actual rentals (June → latest month)
    for (const metric of M.categories.rent.metrics) {
      const xs = (mets.get(metric) ?? []).filter((x) => x.sourceId === 'eurostat-prc_colc_rents' && x.o.geoMatch === 'exact');
      if (!xs.length) continue;
      const newest = xs.reduce((a, x) => (x.o.referencePeriod > a.o.referencePeriod ? x : a));
      const Y = Number(newest.o.referencePeriod);
      if (!(Number(p.date.slice(0, 4)) - Y <= Number(M.freshness.eurostatRentMaxAgeYears))) continue;
      const mw = [];
      let value = rat(newest.o.value); const svs = [sv(newest, { role: 'primary' })];
      let method = `Eurostat rent survey ${Y} (June, EUR at July rate)`;
      const hr = series(cc, 'hicp_rent');
      const from = `${Y}-06`; const to = lastMonthIn(hr, p.date.slice(0, 7));
      const ncur = EURO_OR_PEGGED.includes(cc) ? null : NATIONAL_CURRENCY[cc] ?? null;
      if (!hr.get(from) || !to || to <= from) mw.push('not_indexed: HICP actual rentals not available after the survey month');
      else if (!EURO_OR_PEGGED.includes(cc) && !ncur) mw.push('not_indexed: national currency unknown');
      else {
        const a = hr.get(from); const b = hr.get(to);
        const idx = divR(rat(b.o.value), rat(a.o.value));
        if (!ncur) {
          value = mulR(value, idx);
          svs.push(sv(a, { role: 'index-base' }), sv(b, { role: 'index-latest' }));
          method += ` × HICP actual rentals (CP041, ${cc}) ${to}/${from} = ${fmt(idx, 4)}`;
        } else {
          // Eurostat-ის EUR = ეროვნული ვალუტა ივლისის კურსით → ეროვნულ ვალუტაში ინდექსირება → EUR ბოლო თვის კურსით
          const f0 = fxMonthly.get(ncur)?.get(`${Y}-07`); const f1 = fxMonthly.get(ncur)?.get(to);
          if (!f0 || !f1) mw.push(`not_indexed: no ECB monthly ${ncur} rate for ${!f0 ? `${Y}-07` : to}`);
          else {
            value = divR(mulR(mulR(value, rat(f0.o.value)), idx), rat(f1.o.value));
            svs.push(sv(a, { role: 'index-base' }), sv(b, { role: 'index-latest' }), sv(f0, { role: 'fx-survey-month' }), sv(f1, { role: 'fx-index-month' }));
            method += ` → ${ncur} at ${Y}-07 ECB average ${f0.o.value} × HICP actual rentals (CP041, ${cc}) ${to}/${from} = ${fmt(idx, 4)} → EUR at ${to} ECB average ${f1.o.value}`;
          }
        }
      }
      const prevYear = xs.find((x) => Number(x.o.referencePeriod) === Y - 1);
      if (prevYear) {
        const jump = Number(newest.o.value) / Number(prevYear.o.value) - 1;
        if (Math.abs(jump) > 0.25) mw.push(`year_over_year_jump: ${(jump * 100).toFixed(0)}% (${Y - 1}→${Y})`);
        svs.push(sv(prevYear, { role: 'previous-year' }));
      }
      let cur = 'EUR'; const conv = L.currency === 'EUR' ? { r: value, steps: [] } : convert(value, 'EUR', L.currency);
      if (!conv) { warnings.push(`${loc}.${metric}: no ECB rate EUR→${L.currency}`); continue; }
      cur = L.currency; for (const s of conv.steps) svs.push(sv(s, { role: 'fx' }));
      const rv = fmt(conv.r, 2);
      const stale = staleOf(newest, 'annual');
      metricOut(loc, metric, base({
        recommendedValue: rv, currency: cur, unit: 'month', confidence: stale ? 'low' : 'medium',
        confidenceReason: stale ? 'official survey, stale' : 'single official source for this city (Eurostat), no independent cross-check in the repository (Numbeo is compared at runtime)',
        method, referencePeriod: to && !mw.some((w) => w.startsWith('not_indexed')) ? to : String(Y), retrievedAt: newest.retrievedAt,
        sourceValues: svs, stale, warnings: mw,
      }));
      // დამაჯერებლობა (აბსოლუტური ზღვარი)
      const rule = PLAUSIBILITY_RULES[`rent_centre_${metric.slice(5)}`];
      if (rule && (Number(rv) < Number(rule.bounds[cur]?.[0] ?? 0) || Number(rv) > Number(rule.bounds[cur]?.[1] ?? Infinity))) { implausible.push(`${loc}.${metric}:bounds`); delete latest[loc].metrics[metric]; }
    }

    // (2) cc_total / cc_ex_rent — უახლესი (prc_colc_tot exact ↔ prc_colc_ext); capital ასლი → fallback
    /**
     * კოეფიციენტის არჩევა + დამაჯერებლობა (methodology.plausibility.correctionCoefficient, D5): იმავე სერიის წინა პერიოდთან
     * ცვლილება > ±25% → გაფრთხილება cc_jump; > ±50% → მნიშვნელობა არ გამოიყენება, რჩება წინა ვალიდური (low).
     */
    const ccPick = (metric) => {
      const xs = (mets.get(metric) ?? []).filter((x) => ['eurostat-prc_colc_tot', 'eurostat-prc_colc_ext'].includes(x.sourceId));
      if (!xs.length) return null;
      const refMonth = (x) => (x.sourceId === 'eurostat-prc_colc_tot' ? `${x.o.referencePeriod.slice(0, 4)}-${x.o.referencePeriod.endsWith('S1') ? '01' : '07'}` : `${x.o.referencePeriod}-07`);
      const rank = (x) => `${refMonth(x)}|${x.o.geoMatch === 'exact' ? 1 : 0}|${x.sourceId === 'eurostat-prc_colc_tot' ? 1 : 0}`;
      const sorted = xs.slice().sort((a, b) => (rank(b) > rank(a) ? 1 : rank(b) < rank(a) ? -1 : 0));
      const ccw = []; let rejected = false;
      for (const cand of sorted) {
        const prev = xs.filter((x) => x.sourceId === cand.sourceId && x.o.geoMatch === cand.o.geoMatch && refMonth(x) < refMonth(cand))
          .sort((a, b) => (refMonth(b) > refMonth(a) ? 1 : -1))[0];
        const ch = prev ? Number(cand.o.value) / Number(prev.o.value) - 1 : 0;
        if (Math.abs(ch) > 0.5) { ccw.push(`cc_jump_rejected: ${cand.sourceId} ${cand.o.referencePeriod} ${(ch * 100).toFixed(0)}% vs ${prev.o.referencePeriod} — previous valid value kept`); rejected = true; warnings.push(`${loc}.${metric}: ${ccw.at(-1)}`); continue; }
        if (Math.abs(ch) > 0.25) ccw.push(`cc_jump: ${(ch * 100).toFixed(0)}% vs ${prev.o.referencePeriod}`);
        return { x: cand, refMonth: refMonth(cand), ext: cand.sourceId === 'eurostat-prc_colc_ext', warnings: ccw, rejected };
      }
      return null;
    };
    for (const metric of ['cc_total', 'cc_ex_rent']) {
      const c = ccPick(metric); if (!c) continue;
      const capital = c.x.o.geoMatch !== 'exact';
      const stale = staleOf(c.x, c.x.sourceId === 'eurostat-prc_colc_tot' ? 'semiannual' : 'annual');
      const jump = c.warnings.length > 0;
      metricOut(loc, metric, base({
        recommendedValue: c.x.o.value, currency: null, unit: 'index', base: 'Brussels=100',
        confidence: capital || stale || jump ? 'low' : 'medium', confidenceReason: capital ? 'capital-city coefficient applied to this station' : stale ? 'stale' : c.rejected ? 'newest coefficient rejected (> ±50% change); previous valid value kept' : jump ? 'large change vs the previous period (> ±25%)' : 'official, exact duty station',
        method: `${c.x.sourceId} ${c.x.o.referencePeriod} (reference ${c.refMonth})${c.ext ? '; outside-EU series excludes housing costs' : ''}`,
        referencePeriod: c.x.o.referencePeriod, retrievedAt: c.x.retrievedAt, sourceValues: [sv(c.x, { role: 'primary' })],
        fallback: capital, fallbackFrom: capital ? (capitalFor(loc)?.locationId ?? null) : null, stale, warnings: [...(c.ext && metric === 'cc_ex_rent' ? ['cc_outside_eu_excludes_housing'] : []), ...c.warnings],
      }));
    }

    // (3) budget_ex_rent_<hh> = baseline × HICP_BE(ref)/HICP_BE(2020) × CC_ex_rent/100 × scale  (exact CC only)
    const c = ccPick('cc_ex_rent');
    if (baseline && c && c.x.o.geoMatch === 'exact') {
      const mw = [];
      let hm = c.refMonth;
      if (!hicpBE.get(hm)) { const alt = lastMonthIn(hicpBE, hm); mw.push(`hicp_month_substituted: ${hm}→${alt}`); hm = alt; }
      const hx = hm ? hicpBE.get(hm) : null;
      if (hx) {
        let v = mulR(mulR(baseline.monthly2020, divR(rat(hx.o.value), baseline.avg2020)), divR(rat(c.x.o.value), [100n, 1n]));
        const svs = [sv(c.x, { role: 'primary' }), ...baseline.inputs.map((x) => sv(x, { role: 'input' })), sv(hx, { role: 'index-latest' }),
          { ...sv(be2020[0], { role: 'index-base' }), value: fmt(baseline.avg2020, 4, true), referencePeriod: '2020', stat: 'computed', notes: 'mean of the 12 monthly HICP values of 2020 (Belgium)' }];
        // D9 (EU, prc_colc_tot): კოეფიციენტის თვიდან ბოლო HICP თვემდე ქვეყნის HICP total-ით; ევროს გარეშე — ეროვნულ ვალუტაში
        // (ECB-ის თვიური კურსით CC თვეში → HICP ფარდობა → EUR ბოლო თვის კურსით), იგივე სქემა, რაც ქირისთვის.
        let agedTo = null;
        if (!c.ext) {
          const ht = series(cc, 'hicp_total'); const hFrom = ht.get(c.refMonth); const hTo = lastMonthIn(ht, p.date.slice(0, 7));
          const ncur = EURO_OR_PEGGED.includes(cc) ? null : NATIONAL_CURRENCY[cc] ?? null;
          if (!hFrom || !hTo || hTo <= c.refMonth) mw.push(`not_aged: HICP total (${cc}) not available after ${c.refMonth}`);
          else if (!EURO_OR_PEGGED.includes(cc) && !ncur) mw.push('not_aged: national currency unknown');
          else {
            const b = ht.get(hTo); const idx = divR(rat(b.o.value), rat(hFrom.o.value));
            if (!ncur) { v = mulR(v, idx); svs.push(sv(hFrom, { role: 'age-base' }), sv(b, { role: 'age-latest' })); agedTo = hTo; }
            else {
              const f0 = fxMonthly.get(ncur)?.get(c.refMonth); const f1 = fxMonthly.get(ncur)?.get(hTo);
              if (!f0 || !f1) mw.push(`not_aged: no ECB monthly ${ncur} rate for ${!f0 ? c.refMonth : hTo}`);
              else { v = divR(mulR(mulR(v, rat(f0.o.value)), idx), rat(f1.o.value)); svs.push(sv(hFrom, { role: 'age-base' }), sv(b, { role: 'age-latest' }), sv(f0, { role: 'fx-age-base' }), sv(f1, { role: 'fx-age-latest' })); agedTo = hTo; }
            }
          }
        }
        if (L.currency !== 'EUR') {
          const fm = agedTo ?? c.refMonth;
          const f = fxFor(L.currency, fm);
          if (!f) { warnings.push(`${loc}.budget: no ECB monthly rate for ${L.currency}`); v = null; }
          else { v = mulR(v, rat(f.x.o.value)); svs.push(sv(f.x, { role: 'fx' })); if (!f.exact) mw.push(`fx_month_substituted: ${fm}→${f.x.o.referencePeriod}`); }
        }
        if (v) {
          // D4: EU-ის გარეთ კოეფიციენტი მხოლოდ გადამოწმებაა (methodology.categories.livingExRent.nonEu) — latest-ში low + გაფრთხილება;
          // რეკომენდებული ითვლება გაშვებისას (Numbeo single × calibrationFactor, market-db.js).
          if (c.ext) mw.push('cc_outside_eu_excludes_housing', NON_EU_WARNING);
          mw.push(...c.warnings);
          const stale = staleOf(c.x, c.ext ? 'annual' : 'semiannual');
          for (const metric of M.categories.livingExRent.metrics) {
            const hh = metric.replace('budget_ex_rent_', '');
            if (!scale[hh]) continue;
            const val = fmt(mulR(v, rat(scale[hh])), 2);
            const conf = stale || c.ext || c.warnings.length ? 'low' : 'medium';
            metricOut(loc, metric, base({
              recommendedValue: val, currency: L.currency, unit: 'month', confidence: conf,
              confidenceReason: stale ? 'correction coefficient stale' : c.ext ? 'outside the EU the coefficient (expatriate basket at the official exchange rate) is a cross-check only; the runtime recommendation uses calibrated Numbeo' : c.warnings.length ? 'correction coefficient changed sharply vs the previous period' : 'official estimate (Eurostat HBS × correction coefficient), no independent cross-check in the repository',
              method: `Belgium HBS 2020 one-adult (PPS) × (1 − ${baseline.exclSum}‰ rent/imputed rent/education/insurance) × PPP AIC 2020 / 12 × HICP_BE ${hm}/2020 × CC ${c.x.o.referencePeriod}/100${agedTo ? ` × HICP total (${cc}) ${agedTo}/${c.refMonth}` : ''}${L.currency !== 'EUR' ? ` × ECB ${L.currency} ${agedTo ?? c.refMonth}` : ''} × household scale ${scale[hh]} (${M.householdScale.id})${hh === '1a' ? '' : '; inputs listed under budget_ex_rent_1a'}`,
              // ზომა: სრული შემავალი სია მხოლოდ 1a-ზე; შემადგენლობები = 1a × მასშტაბი (+ CC, მიკვლევადობისთვის)
              referencePeriod: c.x.o.referencePeriod, retrievedAt: c.x.retrievedAt, sourceValues: hh === '1a' ? svs : [svs[0]], stale, warnings: mw,
            }));
            const rule = PLAUSIBILITY_RULES[hh === '1a' ? 'budget_ex_rent_numbeo_single' : 'budget_ex_rent_numbeo_family4'];
            if (rule && (Number(val) < Number(rule.bounds[L.currency]?.[0] ?? 0) || Number(val) > Number(rule.bounds[L.currency]?.[1] ?? Infinity) * 2)) { implausible.push(`${loc}.${metric}:bounds`); delete latest[loc].metrics[metric]; }
          }
        }
      }
    }

    // (4) pass-through official metrics
    for (const metric of PASS_THROUGH) {
      const xs = mets.get(metric) ?? []; if (!xs.length) continue;
      const tiers = ['exact', 'capital', 'region', 'country'];
      const tier = tiers.find((t) => xs.some((x) => x.o.geoMatch === t)) ?? 'country';
      const pool = xs.filter((x) => (tiers.includes(x.o.geoMatch) ? x.o.geoMatch : 'country') === tier);
      const lastP = pool.map((x) => x.o.referencePeriod).sort().pop();
      const used = pool.filter((x) => x.o.referencePeriod === lastP);
      const unit = used[0].o.unit; const from = used[0].o.currency;
      const mw = [];
      let vals = used.map((x) => rat(x.o.value)); let cur = from; const fxSteps = [];
      if (from && from !== L.currency) {
        const cv = vals.map((v) => convert(v, from, L.currency));
        if (cv.every(Boolean)) { vals = cv.map((c2) => c2.r); cur = L.currency; fxSteps.push(...cv[0].steps); } else mw.push(`not_converted: no ECB rate ${from}→${L.currency}`);
      }
      if (used.length > 1) mw.push(`${used.length} values for the same period (tariff tiers/products) — median shown`);
      if (tier !== 'exact') mw.push(`geoMatch ${tier}`);
      const isMoney = !!from;
      const rv = fmt(medianR(vals), isMoney ? (Number(fmt(medianR(vals), 4, true)) < 10 ? 4 : 2) : 2, true);
      const stale = staleOf(used[0], freqOf(reg[used[0].sourceId], lastP));
      const info = metric === 'rent_per_m2' || metric === 'idx_rent_change';
      metricOut(loc, metric, base({
        recommendedValue: rv, currency: isMoney ? cur : null, unit: String(unit), ...(used[0].o.base ? { base: String(used[0].o.base) } : {}),
        confidence: tier !== 'exact' || stale || info || used.length > 1 ? 'low' : 'medium',
        confidenceReason: info ? 'information only (local statistics office; not comparable with the survey rent)' : tier !== 'exact' ? `${tier}-level official data` : stale ? 'stale' : 'official tariff/price for this city',
        method: `official pass-through (${used[0].sourceId}${used[0].o.table ? `, ${used[0].o.table}` : ''})${fxSteps.length ? '; converted with ECB daily reference rate' : ''}`,
        referencePeriod: lastP ?? null, retrievedAt: used[0].retrievedAt,
        sourceValues: [...used.map((x) => sv(x, { role: 'primary' })), ...fxSteps.map((s) => sv(s, { role: 'fx' }))],
        fallback: tier === 'capital', fallbackFrom: tier === 'capital' ? (capitalFor(loc)?.locationId ?? null) : null, stale, warnings: mw,
      }));
    }
  }
  // (5) fx_<CUR>_per_EUR — ქალაქებზე, რომლებსაც ECB ჩამოთვლის (უახლესი დღიური)
  for (const [cur, x] of fxDaily) for (const loc of fxCities.get(cur) ?? []) if (p.locations.has(loc) && latest[loc]) {
    metricOut(loc, `fx_${cur}_per_EUR`, base({ recommendedValue: x.o.value, currency: cur, unit: 'rate', confidence: 'high', confidenceReason: 'official reference rate', method: 'ECB euro reference rate (daily)', referencePeriod: x.o.referencePeriod, retrievedAt: x.retrievedAt, sourceValues: [sv(x, { role: 'primary' })], stale: false, warnings: [] }));
  }
  // დეტერმინისტული რიგი
  const sorted = {};
  for (const loc of Object.keys(latest).sort()) if (Object.keys(latest[loc].metrics).length) sorted[loc] = { ...latest[loc], metrics: Object.fromEntries(Object.entries(latest[loc].metrics).sort(([a], [b]) => a.localeCompare(b))) };
  sorted._meta = { generatedAt, date: p.date, methodology: { version: String(M.version), placeholder: false, householdScale: M.householdScale.id }, sources: [...sourcesUsed].sort(), script: 'scripts/market/consolidate.mjs' };
  const out = sorted;

  // ---- ისტორია (წინა latest) → საეჭვო ცვლილებები
  const prev = p.previous && typeof p.previous === 'object' ? p.previous : null;
  for (const [loc, r] of Object.entries(out)) {
    if (loc === '_meta') continue;
    for (const [metric, m] of Object.entries(r.metrics)) {
      const pm = prev?.[loc]?.metrics?.[metric];
      const rule = PLAUSIBILITY_RULES[metric.startsWith('rent_') ? `rent_centre_${metric.slice(5)}` : metric.startsWith('budget_') ? 'budget_ex_rent_numbeo_single' : metric];
      if (!rule || !pm || !isDec(pm.recommendedValue) || !isDec(m.recommendedValue) || pm.currency !== m.currency) continue;
      const months = pm.retrievedAt ? Math.max(1, (now - Date.parse(`${pm.retrievedAt}T00:00:00Z`)) / MONTH_MS) : 1;
      const f = historyFactor(rule, months); const q = Number(m.recommendedValue) / Number(pm.recommendedValue);
      if (q > f || q < 1 / f) { implausible.push(`${loc}.${metric}:history:${q.toFixed(2)}`); m.warnings.push(`change vs previous ×${q.toFixed(2)} exceeds ±${f.toFixed(2)}`); m.confidence = 'low'; }
    }
  }

  // ---- დაფარვა, დაცვა, ცვლილებები
  const cov = (l) => { if (!l) return null; let values = 0; let locs = 0; for (const [k, r] of Object.entries(l)) { if (k === '_meta') continue; const n = Object.values(r.metrics || {}).filter((m) => m && m.recommendedValue != null).length; values += n; if (n) locs++; } return { locations: locs, values }; };
  const nowCov = cov(out); const before = cov(prev);
  const candidates = Object.values(out).reduce((a, r) => a + (r.metrics ? Object.keys(r.metrics).length : 0), 0) + implausible.filter((x) => x.includes(':bounds')).length;
  out._meta.coverage = { ...nowCov, implausible: implausible.length };
  const reasons = []; const G = C.guards;
  if (nowCov.values < G.minValues) reasons.push(`no values (${nowCov.values})`);
  if (before && before.values > 0 && nowCov.values < before.values * (1 - G.maxCoverageDropPercent / 100)) reasons.push(`coverage drop: ${before.values} → ${nowCov.values} values (> ${G.maxCoverageDropPercent}%)`);
  if (before && nowCov.locations < before.locations - G.maxLocationDrop) reasons.push(`location drop: ${before.locations} → ${nowCov.locations} (> ${G.maxLocationDrop})`);
  const share = candidates ? implausible.length / candidates : 0;
  if (share > G.maxImplausibleShare) reasons.push(`implausible share ${(share * 100).toFixed(1)}% > ${G.maxImplausibleShare * 100}%`);
  const v = validateLatest(out);
  if (!v.ok) reasons.push(`schema/traceability: ${v.errors.slice(0, 5).join('; ')}`);
  const significant = []; const updated = new Set(); const removed = [];
  for (const [loc, r] of Object.entries(out)) {
    if (loc === '_meta') continue;
    for (const [metric, m] of Object.entries(r.metrics)) {
      const pm = prev?.[loc]?.metrics?.[metric];
      if (!pm || pm.recommendedValue !== m.recommendedValue) updated.add(loc);
      if (pm && isDec(pm.recommendedValue) && isDec(m.recommendedValue)) {
        const ch = (Number(m.recommendedValue) / Number(pm.recommendedValue) - 1) * 100;
        if (Math.abs(ch) >= C.significantChangePercent) significant.push({ locationId: loc, metric, from: pm.recommendedValue, to: m.recommendedValue, changePercent: ch.toFixed(1) });
      }
    }
  }
  if (prev) for (const [loc, r] of Object.entries(prev)) { if (loc === '_meta') continue; for (const metric of Object.keys(r.metrics || {})) if (!out[loc]?.metrics?.[metric]) removed.push(`${loc}.${metric}`); }
  const changes = {
    date: p.date, generatedAt, methodology: out._meta.methodology, refused: reasons.length > 0, reasons,
    coverage: { now: nowCov, previous: before, candidates, implausibleShare: Number(share.toFixed(4)) },
    citiesUpdated: [...updated].sort(), significantChanges: significant, removedMetrics: removed, implausible, failedSources, skippedSources, warnings: [...new Set(warnings)].sort(),
  };
  const cityMapping = { _meta: { generatedAt, note: 'locationId → source → [{ sourceGeo, geoMatch }] (generated by scripts/market/consolidate.mjs; Numbeo mapping: src/providers/numbeo-city-names.json)' } };
  for (const loc of Object.keys(mapping).sort()) cityMapping[loc] = Object.fromEntries(Object.entries(mapping[loc]).sort(([a], [b]) => a.localeCompare(b)));
  return { latest: out, changes, cityMapping, qualityReport: qualityReport(out, p, now, generatedAt), ok: reasons.length === 0, reasons };
}

/* ------------------------------------------------------------ quality report */
const pctStats = (xs) => {
  if (!xs.length) return { n: 0, median: null, p25: null, p75: null, within35: 0, within75: 0 };
  const s = xs.slice().sort((a, b) => a - b); const q = (f) => s[Math.min(s.length - 1, Math.floor(f * (s.length - 1) + 0.5))];
  return { n: s.length, median: Number(q(0.5).toFixed(1)), p25: Number(q(0.25).toFixed(1)), p75: Number(q(0.75).toFixed(1)), within35: s.filter((x) => Math.abs(x) <= 35).length, within75: s.filter((x) => Math.abs(x) <= 75).length };
};
function qualityReport(latest, p, now, generatedAt) {
  const locs = [...p.locations.keys()];
  const metrics = new Set(); for (const [k, r] of Object.entries(latest)) if (k !== '_meta') for (const m of Object.keys(r.metrics)) metrics.add(m);
  const coverage = {}; const confidence = {}; const stale = {};
  for (const m of [...metrics].sort()) {
    const vals = locs.map((l) => latest[l]?.metrics?.[m]).filter(Boolean);
    coverage[m] = { cities: vals.filter((x) => x.recommendedValue != null).length, of: locs.length };
    confidence[m] = Object.fromEntries(['high', 'medium', 'low', 'insufficient'].map((c) => [c, vals.filter((x) => x.confidence === c).length]));
    stale[m] = vals.filter((x) => x.stale).length;
  }
  const disagreement = {};
  for (const m of metrics) { const d = locs.map((l) => latest[l]?.metrics?.[m]?.sourceDisagreementPercent).filter((x) => x != null).map(Number); if (d.length) disagreement[m] = pctStats(d); }
  // % vs Numbeo (runtime copy, local only — no Numbeo values written)
  const vsNumbeo = { note: 'Percentage difference official/Numbeo − 1 (×100), computed locally from the runtime Numbeo copies; Numbeo values are not stored (licence).', rent_1br_vs_centre_1br: null, budget_1a_vs_single_x_calibration: null, perCity: {} };
  if (p.numbeo) {
    const rent = []; const bud = []; const k = Number(p.methodology.categories?.livingExRent?.calibrationFactor ?? '1.71');
    for (const l of locs) {
      const cur = p.locations.get(l).currency; const md = p.numbeo(l, cur); const rec = latest[l]?.metrics;
      if (!md || !rec || md.resolvedLocation?.matchStatus === 'capital-fallback') continue;
      const row = {};
      const nr = md.rent?.items?.centre_1br; const er = rec.rent_1br?.recommendedValue;
      if (nr && !md.rent.fallback && er) { const d = (Number(er) / Number(nr.average) - 1) * 100; rent.push(d); row.rent_1br = Math.round(d); }
      const nb = md.budget?.single; const eb = rec.budget_ex_rent_1a?.recommendedValue;
      if (nb && md.budget.basis === 'numbeo' && !md.budget.fallback && eb) { const d = (Number(eb) / (Number(nb.average) * k) - 1) * 100; bud.push(d); row.budget_1a = Math.round(d); }
      if (Object.keys(row).length) vsNumbeo.perCity[l] = row;
    }
    vsNumbeo.rent_1br_vs_centre_1br = pctStats(rent); vsNumbeo.budget_1a_vs_single_x_calibration = pctStats(bud);
  }
  return { generatedAt, date: p.date, cities: locs.length, citiesWithAnyValue: Object.keys(latest).filter((k) => k !== '_meta').length, coverage, confidence, stale, sourceDisagreement: disagreement, vsNumbeo };
}

/**
 * ჩაწერა: ok → latest.json, city-mapping.json, quality-report.json, history/<date>.json, changes/<date>.json;
 * უარი → მხოლოდ changes/<date>.json (latest.json და სხვები უცვლელი).
 */
export function writeResult(r, outDir, date) {
  const j = (x) => JSON.stringify(x, null, 1) + '\n';
  mkdirSync(path.join(outDir, 'changes'), { recursive: true });
  writeFileSync(path.join(outDir, 'changes', `${date}.json`), j(r.changes));
  if (!r.ok) return { written: ['changes'] };
  mkdirSync(path.join(outDir, 'history'), { recursive: true });
  writeFileSync(path.join(outDir, 'history', `${date}.json`), j(r.latest));
  writeFileSync(path.join(outDir, 'latest.json'), j(r.latest));
  writeFileSync(path.join(outDir, 'runtime.json'), JSON.stringify(runtimeView(r.latest)) + '\n'); // Worker + ოფლაინ HTML (კომპაქტური)
  if (r.cityMapping) writeFileSync(path.join(outDir, 'city-mapping.json'), j(r.cityMapping));
  if (r.qualityReport) writeFileSync(path.join(outDir, 'quality-report.json'), j(r.qualityReport));
  return { written: ['latest', 'runtime', 'history', 'changes', ...(r.cityMapping ? ['city-mapping'] : []), ...(r.qualityReport ? ['quality-report'] : [])] };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (k) => process.argv.slice(2).find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const date = arg('date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) { console.error('--date=YYYY-MM-DD is required (deterministic output)'); process.exit(64); }
  const outDir = path.resolve(arg('out-dir') || r2('src/data/market'));
  const srcDir = path.resolve(arg('sources-dir') || r2('src/data/market/sources'));
  const readIf = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null);
  const { marketDataFromSnapshot } = await import('../../src/providers/resolve.js');
  const user = readIf(r2('src/data/market-snapshot.json')); const apify = readIf(r2('src/data/market-apify-snapshot.json'));
  const r = consolidate({
    files: loadObservationFiles(srcDir), methodology: readIf(r2('src/data/market/methodology.json')), sources: readIf(r2('src/data/market/sources.json')),
    locations: missionLocations(JSON.parse(readFileSync(r2('src/data/normative-data.json'), 'utf8'))),
    previous: readIf(path.join(outDir, 'latest.json')), date,
    numbeo: user ? (l, c) => marketDataFromSnapshot(user, l, c, { apifySnapshot: apify }) : undefined,
  });
  const c = r.changes;
  console.log(`${r.ok ? '✓' : '✗ REFUSED'} ${date}: ${c.coverage.now.locations} locations, ${c.coverage.now.values} values (prev ${c.coverage.previous ? c.coverage.previous.values : '—'}), implausible ${c.implausible.length}, updated ${c.citiesUpdated.length}, significant ${c.significantChanges.length}, failed ${c.failedSources.length}, skipped ${c.skippedSources.length}`);
  for (const x of r.reasons) console.log(`  ${x}`);
  if (process.argv.includes('--dry-run')) process.exit(r.ok ? 0 : 2);
  const w = writeResult(r, outDir, date);
  console.log(`  wrote: ${w.written.join(', ')} → ${path.relative(ROOT, outDir) || '.'}`);
  process.exit(r.ok ? 0 : 2);
}
