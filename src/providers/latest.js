// @ts-check
/**
 * კონსოლიდირებული ბაზა (`src/data/market/latest.json`, docs/market-data/contract.md §4) → MarketData v2.
 * სუფთა მოდული: Worker-ი (ონლაინ) და ოფლაინ HTML ერთსა და იმავე ადაპტერს გამოიყენებენ (ჯერ UI-ში არ არის ჩართული).
 *
 * თავსებადობა: ძველი ბლოკები/ველები უცვლელია (Price = { average, low, high }). დამატებით:
 *  - თითო ბლოკს — `provenance` { id, retrievedAt, referencePeriod, frequency } (quality.js);
 *  - ზედა დონეზე — `metricDetails[<მეტრიკა>]` = { value, confidence, confidenceReason, method, range{low,high,type},
 *    sources[], referencePeriod, retrievedAt, fallback, estimated, sourceDisagreementPercent, warnings };
 *  - დედაქალაქის მონაცემი → ბლოკზე `fallback: true` + ზედა `fallback: { kind: "capital", … }`.
 * Price.low/high ივსება მხოლოდ `range.type = "published-min-max"`-ით (როგორც Numbeo; სხვა ტიპი — მხოლოდ metricDetails-ში).
 * `confidence: "insufficient"` ან `recommendedValue: null` → ველი null (არასოდეს 0). ვალუტის კონვერტაცია არ ხდება.
 */
import {
  MARKET_SCHEMA_VERSION, NUMBEO_BASELINE_KA, isPositiveDecimalString, isIsoDateTime, isPartialDate, isSafeUrl, compareDecimalStrings,
  validateMarketData, overallStatus,
} from './market-contract.js';
import { makeProvenance, applyStaleness, capitalFallbackOf, BLOCKS } from './quality.js';
import { capitalFor } from './resolve.js';

/**
 * მეტრიკა → MarketData ბლოკი/ველი. kind: price (Price), dec (Dec), index (Dec, მხოლოდ ბაზით „New York = 100“).
 * @type {Readonly<Record<string, { block: string, path: string[], kind: 'price'|'dec'|'index', also?: string[][] }>>}
 */
export const LATEST_METRIC_MAP = Object.freeze({
  rent_centre_1br: { block: 'rent', path: ['items', 'centre_1br'], kind: 'price' },
  rent_outside_1br: { block: 'rent', path: ['items', 'outside_1br'], kind: 'price' },
  rent_centre_3br: { block: 'rent', path: ['items', 'centre_3br'], kind: 'price' },
  rent_outside_3br: { block: 'rent', path: ['items', 'outside_3br'], kind: 'price' },
  utilities_85m2: { block: 'utilities', path: ['basic85m2'], kind: 'price' },
  internet: { block: 'utilities', path: ['internet'], kind: 'price' },
  groceries_items_sum: { block: 'groceries', path: ['basketItemsSum'], kind: 'dec' },
  meal_inexpensive: { block: 'restaurants', path: ['inexpensiveMeal'], kind: 'price' },
  meal_midrange_2: { block: 'restaurants', path: ['midRangeForTwo'], kind: 'price' },
  budget_ex_rent_numbeo_single: { block: 'budget', path: ['single'], kind: 'price' },
  budget_ex_rent_numbeo_family4: { block: 'budget', path: ['family4'], kind: 'price' },
  idx_col_ex_rent: { block: 'indices', path: ['costOfLiving'], kind: 'index' },
  idx_col_incl_rent: { block: 'indices', path: ['costOfLivingPlusRent'], kind: 'index' },
  idx_rent: { block: 'indices', path: ['rent'], kind: 'index', also: [['rent', 'rentIndex']] },
  idx_groceries: { block: 'indices', path: ['groceries'], kind: 'index', also: [['groceries', 'groceriesIndex']] },
  idx_restaurants: { block: 'indices', path: ['restaurants'], kind: 'index', also: [['restaurants', 'restaurantIndex']] },
});

/** referencePeriod-ის ფორმიდან სიხშირე (sources.json-ის არქონისას): YYYY → annual, YYYY-S1 → semiannual, YYYY-Q1 → quarterly, სხვა → monthly. @param {unknown} rp */
export function frequencyFromPeriod(rp) {
  if (typeof rp !== 'string') return 'monthly';
  if (/^\d{4}$/.test(rp)) return 'annual';
  if (/^\d{4}-S[12]$/.test(rp)) return 'semiannual';
  if (/^\d{4}-Q[1-4]$/.test(rp)) return 'quarterly';
  return 'monthly';
}

/** @param {any} m */
const isNewYorkBase = (m) => {
  const base = m.base ?? m.sourceValues?.find((/** @type {any} */ s) => s.base)?.base ?? null;
  if (typeof base === 'string') return /new\s*york\s*=\s*100/i.test(base);
  return (m.sourceValues || []).length > 0 && m.sourceValues.every((/** @type {any} */ s) => /^numbeo/.test(String(s.sourceId)));
};
/** @param {unknown} s */
const dayOf = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);
/** @param {string|null} a @param {string|null} b */
const older = (a, b) => (!a ? b : !b ? a : a < b ? a : b);

/**
 * @param {any} latest latest.json-ის შიგთავსი
 * @param {string} locationId @param {'EUR'|'USD'} currency
 * @param {{ now?: number, sources?: Record<string, { frequency?: string, periodicity?: string }>, cityNames?: Record<string, string> }} [opts]
 *   sources — sources.json-ის წყაროები (სიხშირე მოძველებისთვის); now — მოძველების შემოწმება (ms).
 * @returns {any|null} MarketData v2 (+ metricDetails) ან null (ჩანაწერი არ არის / ვალუტა არ ემთხვევა / მნიშვნელობა არ არის)
 */
export function latestToMarketData(latest, locationId, currency, opts = {}) {
  const rec = latest && typeof latest === 'object' && Object.prototype.hasOwnProperty.call(latest, locationId) ? latest[locationId] : null;
  if (!rec || typeof rec !== 'object' || !rec.metrics || rec.currency !== currency) return null;
  const cc = /^([A-Z]{2})-/.exec(locationId);
  /** @type {any} */
  const md = {
    schemaVersion: MARKET_SCHEMA_VERSION, requestedLocationId: locationId,
    resolvedLocation: { city: typeof rec.city === 'string' ? rec.city : null, countryCode: cc ? cc[1] : null, providerCity: null, matchStatus: 'exact' },
    provider: null, currency, status: 'not_found',
    rent: { status: 'not_found', items: { centre_1br: null, outside_1br: null, centre_3br: null, outside_3br: null }, rentIndex: null },
    utilities: { status: 'not_found', basic85m2: null, internet: null },
    groceries: { status: 'not_found', basketItemsSum: null, itemsCounted: 0, itemsMissing: 0, groceriesIndex: null },
    restaurants: { status: 'not_found', inexpensiveMeal: null, midRangeForTwo: null, restaurantIndex: null },
    indices: { costOfLiving: null, rent: null, groceries: null, restaurants: null, costOfLivingPlusRent: null, baseline: NUMBEO_BASELINE_KA, status: 'not_found', period: null },
    budget: { status: 'not_found', single: null, family4: null, sourceUpdatedAt: null, source: 'consolidated', basis: 'numbeo', estimated: false },
    fetchedAt: null, sourceUpdatedAt: null, cache: { state: 'snapshot', expiresAt: null }, warnings: [],
  };
  /** @type {Record<string, any>} */
  const details = {};
  /** @type {Record<string, { ids: Set<string>, retrievedAt: string|null, referencePeriod: string|null, frequency: string|null, fallback: boolean, n: number }>} */
  const blockInfo = {};
  /** @type {string[]} */ const low = [];
  /** @type {Set<string>} */ const allSources = new Set();
  let fallbackFrom = /** @type {string|null} */ (null);
  let mapped = 0; let mappedFallback = 0; let minmax = false; let budgetEstimated = false;
  let newest = /** @type {string|null} */ (null); let newestPeriod = /** @type {string|null} */ (null);

  for (const [metric, m] of Object.entries(rec.metrics)) {
    if (!m || typeof m !== 'object') continue;
    const sv = Array.isArray(m.sourceValues) ? m.sourceValues.slice(0, 20) : [];
    const value = isPositiveDecimalString(m.recommendedValue) && m.confidence !== 'insufficient' ? m.recommendedValue : null;
    const fb = m.fallback === true ? (m.fallbackFrom ? { kind: 'capital', fromLocationId: String(m.fallbackFrom) } : { kind: 'country', fromLocationId: null }) : null;
    const range = m.range && typeof m.range === 'object'
      ? { low: isPositiveDecimalString(m.range.low) ? m.range.low : null, high: isPositiveDecimalString(m.range.high) ? m.range.high : null, type: ['published-min-max', 'interquartile', 'computed-ci95'].includes(m.range.type) ? m.range.type : null }
      : null;
    if (Object.keys(details).length < 200 && /^[a-z][a-z0-9_]{0,63}$/.test(metric)) {
      details[metric] = {
        value, currency: m.currency ?? null, unit: m.unit ?? null,
        confidence: ['high', 'medium', 'low', 'insufficient'].includes(m.confidence) ? m.confidence : 'insufficient',
        confidenceReason: typeof m.confidenceReason === 'string' ? m.confidenceReason.slice(0, 300) : null,
        method: typeof m.method === 'string' ? m.method.slice(0, 300) : null,
        range, referencePeriod: typeof m.referencePeriod === 'string' && /^\d{4}(?:-(?:0[1-9]|1[0-2]|S[12]|Q[1-4]))?$/.test(m.referencePeriod) ? m.referencePeriod : null,
        retrievedAt: dayOf(m.retrievedAt), fallback: fb, estimated: m.estimated === true,
        sourceDisagreementPercent: typeof m.sourceDisagreementPercent === 'number' || typeof m.sourceDisagreementPercent === 'string' ? String(m.sourceDisagreementPercent) : null,
        sources: sv.filter((/** @type {any} */ s) => s && /^[a-z0-9][a-z0-9_.-]{0,63}$/.test(String(s.sourceId))).map((/** @type {any} */ s) => ({
          sourceId: s.sourceId, url: isSafeUrl(s.url) ? s.url : null, value: isPositiveDecimalString(s.value) ? s.value : null, currency: s.currency ?? null,
          referencePeriod: s.referencePeriod ?? null, retrievedAt: dayOf(s.retrievedAt), geoMatch: s.geoMatch ?? null, stat: s.stat ?? null, n: Number.isSafeInteger(s.n) ? s.n : null,
        })),
        warnings: Array.isArray(m.warnings) ? m.warnings.filter((/** @type {unknown} */ w) => typeof w === 'string').slice(0, 10) : [],
      };
    }
    const map = /** @type {any} */ (LATEST_METRIC_MAP)[metric];
    if (!map || value === null) continue;
    if (map.kind !== 'index' && m.currency !== currency) continue; // ვალუტა არ ემთხვევა — არ ვაკონვერტირებთ
    if (map.kind === 'index' && !isNewYorkBase(m)) continue; // UI-ს ინდექსი = ნიუ-იორკი = 100
    const blk = md[map.block];
    const target = map.path.slice(0, -1).reduce((/** @type {any} */ o, /** @type {string} */ k) => o[k], blk);
    const leaf = map.path[map.path.length - 1];
    if (map.kind === 'price') {
      let lo = range && range.type === 'published-min-max' ? range.low : null; let hi = range && range.type === 'published-min-max' ? range.high : null;
      if ((lo && compareDecimalStrings(lo, value) > 0) || (hi && compareDecimalStrings(value, hi) > 0)) { lo = null; hi = null; }
      if (lo || hi) minmax = true;
      target[leaf] = { average: value, low: lo, high: hi };
    } else target[leaf] = value;
    for (const a of map.also || []) md[a[0]][a[1]] = value;
    if (map.block === 'budget' && m.estimated === true) budgetEstimated = true;
    if (map.block === 'groceries') { md.groceries.itemsCounted = Number.isSafeInteger(m.itemsCounted) && m.itemsCounted > 0 ? m.itemsCounted : 1; md.groceries.itemsMissing = Number.isSafeInteger(m.itemsMissing) && m.itemsMissing >= 0 ? m.itemsMissing : 0; }
    mapped++;
    if (fb) mappedFallback++;
    if (fb && fb.kind === 'capital') fallbackFrom = fb.fromLocationId;
    if (m.confidence === 'low') low.push(metric);
    const bi = (blockInfo[map.block] ??= { ids: new Set(), retrievedAt: null, referencePeriod: null, frequency: null, fallback: false, n: 0 });
    for (const s of sv) if (s && s.sourceId) { bi.ids.add(String(s.sourceId)); allSources.add(String(s.sourceId)); }
    const got = dayOf(m.retrievedAt) || sv.map((/** @type {any} */ s) => dayOf(s.retrievedAt)).filter(Boolean).sort()[0] || null;
    bi.retrievedAt = older(bi.retrievedAt, got);
    const rp = details[metric]?.referencePeriod ?? null;
    if (rp && (!bi.referencePeriod || rp < bi.referencePeriod)) bi.referencePeriod = rp;
    const srcFreq = [...bi.ids].map((id) => opts.sources?.[id]?.frequency || opts.sources?.[id]?.periodicity).find((f) => ['monthly', 'quarterly', 'semiannual', 'annual'].includes(String(f)));
    bi.frequency = srcFreq || frequencyFromPeriod(bi.referencePeriod);
    if (fb && fb.kind === 'capital') bi.fallback = true;
    bi.n++;
    if (got && (!newest || got > newest)) newest = got;
    if (rp && isPartialDate(rp) && (!newestPeriod || rp > newestPeriod)) newestPeriod = rp;
  }
  if (!mapped) return null;

  for (const k of BLOCKS) {
    const bi = blockInfo[k];
    const b = md[k];
    if (!bi) continue;
    const ids = [...bi.ids];
    b.status = 'cached';
    const prov = makeProvenance(ids.length === 1 ? ids[0] : 'consolidated', bi.retrievedAt || newest, bi.referencePeriod, bi.frequency || 'monthly');
    if (prov) b.provenance = prov;
    if (bi.fallback) b.fallback = true;
  }
  // ბლოკები, რომლებიც მხოლოდ სხვა ბლოკის ინდექსით შეივსო (rentIndex/groceriesIndex/restaurantIndex)
  for (const k of ['rent', 'groceries', 'restaurants']) if (md[k].status === 'not_found' && (md[k].rentIndex || md[k].groceriesIndex || md[k].restaurantIndex)) { md[k].status = 'cached'; if (md.indices.provenance) md[k].provenance = md.indices.provenance; }
  if (md.indices.status === 'cached') md.indices.period = typeof newestPeriod === 'string' && /^\d{4}(-\d{2})?$/.test(newestPeriod) ? newestPeriod : null;
  if (md.budget.status === 'cached') {
    md.budget.sourceUpdatedAt = blockInfo.budget?.referencePeriod && isPartialDate(blockInfo.budget.referencePeriod) ? blockInfo.budget.referencePeriod : null;
    if (budgetEstimated) Object.assign(md.budget, { basis: 'estimated-from-index', estimated: true });
  }
  if (fallbackFrom) {
    const cap = capitalFor(locationId);
    md.resolvedLocation.fallbackFrom = { locationId: fallbackFrom, city_ka: cap && cap.locationId === fallbackFrom ? cap.city_ka : (opts.cityNames?.[fallbackFrom] || fallbackFrom) };
    if (mappedFallback === mapped) md.resolvedLocation.matchStatus = 'capital-fallback';
    md.warnings.push({ code: 'capital_fallback', message_ka: `დედაქალაქის მონაცემი — საორიენტაციო სცენარი (${md.resolvedLocation.fallbackFrom.city_ka})` });
  }
  md.status = overallStatus(BLOCKS.map((k) => md[k].status));
  const ids = [...allSources];
  md.provider = {
    id: 'market-consolidated', name: 'საბაზრო მონაცემების ერთიანი ბაზა', via: null, sourceUrl: null,
    attribution_ka: `წყაროები: ${ids.join(', ')}`.slice(0, 300),
  };
  const gen = latest._meta && isIsoDateTime(latest._meta.generatedAt) ? latest._meta.generatedAt : null;
  md.fetchedAt = gen || (newest ? `${newest}T00:00:00Z` : null);
  md.sourceUpdatedAt = newestPeriod;
  md.metricDetails = details;
  if (minmax) md.warnings.push({ code: 'range_is_not_confidence_interval' });
  if (md.indices.status === 'cached') md.warnings.push({ code: 'index_is_not_money' });
  if (ids.length > 1) md.warnings.push({ code: 'mixed_sources' });
  if (budgetEstimated) md.warnings.push({ code: 'budget_estimated' });
  if (md.status === 'partial') md.warnings.push({ code: 'partial_data' });
  if (low.length) md.warnings.push({ code: 'low_confidence', message_ka: `დაბალი სანდოობა: ${low.join(', ')}`.slice(0, 300) });
  const cfb = capitalFallbackOf(md);
  if (cfb) md.fallback = cfb;
  const out = applyStaleness(md, opts.now);
  return validateMarketData(out).ok ? out : null;
}
