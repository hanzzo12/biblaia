// @ts-check
/**
 * ბაზრის მონაცემის დამაჯერებლობა (data-quality, 2026-12). სუფთა მოდული — Worker (cron), სკრიპტები, ტესტები.
 *
 * ისტორია: 2026-11-04 — Astana (KZT „USD“ ნიშნით), Odessa (ტეხასი). ძველი წესი: პირველივე შესადარებელი ქირა > 3× / < ⅓.
 * ახალი წესი — ყველა კატეგორია ცალ-ცალკე, სამი ტიპის შემოწმებით (ზღვრები ერთ ცხრილშია: PLAUSIBILITY_RULES):
 *   (ა) ისტორია — იმავე ქალაქისა და კატეგორიის წინა ვალიდური მნიშვნელობა (`previous`, მაგ. KV-ის წინა ჩანაწერი):
 *       დასაშვები ფარდობა = min(maxHistoryFactor, (1 + noise) × (1 + monthlyChange)^თვეები), თვეები ≥ 1;
 *   (ბ) სხვა წყარო (`reference`, იმავე ვალუტაში): ფარდობა ≤ referenceFactor და ≥ 1/referenceFactor;
 *   (გ) აბსოლუტური ზღვრები ვალუტის მიხედვით (`bounds[currency]` = [min, max]; სხვა ვალუტა — არ მოწმდება).
 * ვერდიქტი:
 *   - თითო კატეგორია: ok | implausible | unchecked (+ მიზეზები);
 *   - ბლოკი (rent, utilities, groceries, restaurants, budget, indices) უარყოფილია, თუ მისი რომელიმე კატეგორია დაუჯერებელია —
 *     დანარჩენი ბლოკები რჩება, გაფრთხილებით `implausible_value`;
 *   - მთელი ჩანაწერი უარყოფილია, თუ ნიმუში ვალუტის/მასშტაბის ან სხვა ქალაქის შეცდომაზე მიუთითებს:
 *       • შესადარებელი კატეგორიების ≥ 60% (მინ. 3) ერთი მიმართულებით და მსგავსი ფაქტორით (max/min ≤ 3) არის გადახრილი → `currency_or_scale`;
 *       • ≥ 60% გადახრილია, მაგრამ სხვადასხვა მიმართულებით/ფაქტორით → `wrong_city_suspected`;
 *       • ≥ 2 ფულადი კატეგორია ერთი მიმართულებით სცდება აბსოლუტურ ზღვარს → `currency_or_scale`.
 * ზღვრები მიახლოებითია და შეგნებულად ფართო (Numbeo-ს თვიური ხმაური ქირაში ±20–30%-ს აღწევს); docs/market-data/contract.md.
 */
import { STATUSES_WITH_VALUE, overallStatus, isPositiveDecimalString } from './market-contract.js';

/**
 * @typedef {{ block: 'rent'|'utilities'|'groceries'|'restaurants'|'budget'|'indices', money: boolean,
 *   noise: number, monthlyChange: number, maxHistoryFactor: number, referenceFactor: number,
 *   bounds: Record<string, [string, string]> }} PlausibilityRule
 */

/**
 * ზღვრების ცხრილი (მონაცემი, არა ლოგიკა). გასაღები = კონტრაქტის მეტრიკის სახელი (docs/market-data/contract.md §3).
 * noise — ფარდობის დაშვება ერთ თვეზე (წყაროს შერჩევის ხმაური); monthlyChange — დამატებითი დრეიფი თვეში;
 * maxHistoryFactor — ზედა ზღვარი დროის მიუხედავად; referenceFactor — სხვა წყაროსთან; bounds — EUR/USD-ში.
 * ქირა და ბიუჯეტი უფრო მკაცრია, ვიდრე რესტორნები/კომუნალური (ენერგიის ფასები მერყეობს).
 * @type {Readonly<Record<string, Readonly<PlausibilityRule>>>}
 */
export const PLAUSIBILITY_RULES = Object.freeze({
  rent_centre_1br: Object.freeze({ block: 'rent', money: true, noise: 0.35, monthlyChange: 0.03, maxHistoryFactor: 2, referenceFactor: 2.5, bounds: { EUR: ['50', '20000'], USD: ['50', '20000'] } }),
  rent_outside_1br: Object.freeze({ block: 'rent', money: true, noise: 0.35, monthlyChange: 0.03, maxHistoryFactor: 2, referenceFactor: 2.5, bounds: { EUR: ['30', '20000'], USD: ['30', '20000'] } }),
  rent_centre_3br: Object.freeze({ block: 'rent', money: true, noise: 0.35, monthlyChange: 0.03, maxHistoryFactor: 2, referenceFactor: 2.5, bounds: { EUR: ['80', '20000'], USD: ['80', '20000'] } }),
  rent_outside_3br: Object.freeze({ block: 'rent', money: true, noise: 0.35, monthlyChange: 0.03, maxHistoryFactor: 2, referenceFactor: 2.5, bounds: { EUR: ['50', '20000'], USD: ['50', '20000'] } }),
  utilities_85m2: Object.freeze({ block: 'utilities', money: true, noise: 0.5, monthlyChange: 0.05, maxHistoryFactor: 2.5, referenceFactor: 3, bounds: { EUR: ['5', '1500'], USD: ['5', '1500'] } }),
  internet: Object.freeze({ block: 'utilities', money: true, noise: 0.5, monthlyChange: 0.03, maxHistoryFactor: 2.5, referenceFactor: 3, bounds: { EUR: ['3', '400'], USD: ['3', '400'] } }),
  meal_inexpensive: Object.freeze({ block: 'restaurants', money: true, noise: 0.5, monthlyChange: 0.04, maxHistoryFactor: 2.5, referenceFactor: 3, bounds: { EUR: ['0.5', '150'], USD: ['0.5', '150'] } }),
  meal_midrange_2: Object.freeze({ block: 'restaurants', money: true, noise: 0.5, monthlyChange: 0.04, maxHistoryFactor: 2.5, referenceFactor: 3, bounds: { EUR: ['3', '600'], USD: ['3', '600'] } }),
  groceries_items_sum: Object.freeze({ block: 'groceries', money: true, noise: 0.3, monthlyChange: 0.03, maxHistoryFactor: 2, referenceFactor: 2.5, bounds: { EUR: ['5', '500'], USD: ['5', '500'] } }),
  budget_ex_rent_numbeo_single: Object.freeze({ block: 'budget', money: true, noise: 0.25, monthlyChange: 0.02, maxHistoryFactor: 1.6, referenceFactor: 2, bounds: { EUR: ['100', '8000'], USD: ['100', '8000'] } }),
  budget_ex_rent_numbeo_family4: Object.freeze({ block: 'budget', money: true, noise: 0.25, monthlyChange: 0.02, maxHistoryFactor: 1.6, referenceFactor: 2, bounds: { EUR: ['300', '25000'], USD: ['300', '25000'] } }),
  idx_col_ex_rent: Object.freeze({ block: 'indices', money: false, noise: 0.25, monthlyChange: 0.02, maxHistoryFactor: 1.6, referenceFactor: 2, bounds: { index: ['5', '250'] } }),
  idx_col_incl_rent: Object.freeze({ block: 'indices', money: false, noise: 0.25, monthlyChange: 0.02, maxHistoryFactor: 1.6, referenceFactor: 2, bounds: { index: ['5', '250'] } }),
});

/** მთელი ჩანაწერის ვერდიქტის პარამეტრები (ასევე მონაცემი). */
export const RECORD_RULES = Object.freeze({ minComparable: 3, outlierShare: 0.6, similarFactorSpread: 3, minBoundViolations: 2 });

/** MarketData v2-ის ველი თითო მეტრიკისთვის. @type {Readonly<Record<string, (md: any) => unknown>>} */
export const METRIC_GETTERS = Object.freeze({
  rent_centre_1br: (md) => md?.rent?.items?.centre_1br?.average,
  rent_outside_1br: (md) => md?.rent?.items?.outside_1br?.average,
  rent_centre_3br: (md) => md?.rent?.items?.centre_3br?.average,
  rent_outside_3br: (md) => md?.rent?.items?.outside_3br?.average,
  utilities_85m2: (md) => md?.utilities?.basic85m2?.average,
  internet: (md) => md?.utilities?.internet?.average,
  meal_inexpensive: (md) => md?.restaurants?.inexpensiveMeal?.average,
  meal_midrange_2: (md) => md?.restaurants?.midRangeForTwo?.average,
  groceries_items_sum: (md) => md?.groceries?.basketItemsSum,
  budget_ex_rent_numbeo_single: (md) => (md?.budget?.basis === 'estimated-from-index' ? null : md?.budget?.single?.average),
  budget_ex_rent_numbeo_family4: (md) => (md?.budget?.basis === 'estimated-from-index' ? null : md?.budget?.family4?.average),
  idx_col_ex_rent: (md) => md?.indices?.costOfLiving,
  idx_col_incl_rent: (md) => md?.indices?.costOfLivingPlusRent,
});

/** @deprecated თავსებადობა — ქირის ზედა ზღვარი (EUR/USD); ახლა PLAUSIBILITY_RULES.rent_*.bounds. */
export const MAX_ABSOLUTE_RENT = 20000;
/** @deprecated თავსებადობა — ძველი ერთადერთი ფაქტორი. ახლა PLAUSIBILITY_RULES.*.referenceFactor. */
export const MAX_RENT_RATIO = 3;

const DAY_MS = 86400000;
const MONTH_DAYS = 30.4375;

/** @param {unknown} v */
const num = (v) => (isPositiveDecimalString(v) ? Number(v) : null);
/** @param {unknown} s */
const ms = (s) => { const t = typeof s === 'string' ? Date.parse(s.length === 10 ? `${s}T00:00:00Z` : s) : NaN; return Number.isFinite(t) ? t : null; };

/**
 * დასაშვები ფარდობა ისტორიასთან.
 * @param {PlausibilityRule} rule @param {number} months
 */
export function historyFactor(rule, months) {
  const m = Math.max(1, months);
  return Math.min(rule.maxHistoryFactor, (1 + rule.noise) * (1 + rule.monthlyChange) ** m);
}

/**
 * @typedef {{ status: 'ok'|'implausible'|'unchecked', value: number|null, reasons: string[], ratio?: { vs: 'previous'|'reference', value: number } }} CategoryVerdict
 * @typedef {{ record: { implausible: boolean, kind: null|'currency_or_scale'|'wrong_city_suspected', reason: string|null },
 *   categories: Record<string, CategoryVerdict>, rejectedBlocks: string[], implausible: boolean, reason: string|null }} PlausibilityVerdict
 */

/**
 * ყველა კატეგორიის შემოწმება.
 * @param {any} md ახალი MarketData
 * @param {{ previous?: any, reference?: any, currency?: string|null, now?: string|number|null, rules?: Record<string, PlausibilityRule> }} [opts]
 *   previous — იმავე ქალაქის წინა ვალიდური MarketData (ისტორია; მისი fetchedAt ითვლება თვეების გამოსათვლელად);
 *   reference — სხვა წყაროს MarketData იმავე ვალუტაში (cross-source).
 * @returns {PlausibilityVerdict}
 */
export function checkPlausibility(md, opts = {}) {
  const rules = opts.rules || PLAUSIBILITY_RULES;
  const currency = opts.currency ?? md?.currency ?? null;
  const tNew = ms(md?.fetchedAt) ?? (typeof opts.now === 'number' ? opts.now : ms(opts.now));
  const tPrev = ms(opts.previous?.fetchedAt);
  const months = tNew != null && tPrev != null && tNew > tPrev ? (tNew - tPrev) / DAY_MS / MONTH_DAYS : 1;
  /** @type {Record<string, CategoryVerdict>} */
  const categories = {};
  /** @type {{ key: string, ratio: number, out: boolean }[]} */
  const comparisons = [];
  /** @type {{ key: string, dir: 1|-1 }[]} */
  const boundHits = [];
  for (const [key, rule] of Object.entries(rules)) {
    const get = METRIC_GETTERS[key];
    if (!get) continue;
    const v = num(get(md));
    if (v === null) { categories[key] = { status: 'unchecked', value: null, reasons: ['missing'] }; continue; }
    /** @type {CategoryVerdict} */
    const cv = { status: 'ok', value: v, reasons: [] };
    const b = rule.bounds[rule.money ? String(currency) : 'index'];
    if (b) {
      if (v < Number(b[0])) { cv.status = 'implausible'; cv.reasons.push(`below_min:${b[0]}`); boundHits.push({ key, dir: -1 }); }
      if (v > Number(b[1])) { cv.status = 'implausible'; cv.reasons.push(`above_max:${b[1]}`); boundHits.push({ key, dir: 1 }); }
    }
    const prev = opts.previous ? num(get(opts.previous)) : null;
    let compared = false;
    if (prev !== null) {
      const r = v / prev; const f = historyFactor(rule, months);
      cv.ratio = { vs: 'previous', value: r };
      const out = r > f || r < 1 / f;
      if (out) { cv.status = 'implausible'; cv.reasons.push(`history:${r.toFixed(2)}>±${f.toFixed(2)}`); }
      comparisons.push({ key, ratio: r, out }); compared = true;
    }
    const ref = opts.reference ? num(get(opts.reference)) : null;
    if (ref !== null) {
      const r = v / ref; const f = rule.referenceFactor;
      if (!cv.ratio) cv.ratio = { vs: 'reference', value: r };
      const out = r > f || r < 1 / f;
      if (out) { cv.status = 'implausible'; cv.reasons.push(`reference:${r.toFixed(2)}>±${f}`); }
      if (!compared) comparisons.push({ key, ratio: r, out });
    }
    categories[key] = cv;
  }

  // მთელი ჩანაწერის ნიმუში
  /** @type {PlausibilityVerdict['record']} */
  let record = { implausible: false, kind: null, reason: null };
  const outs = comparisons.filter((c) => c.out);
  if (comparisons.length >= RECORD_RULES.minComparable && outs.length / comparisons.length >= RECORD_RULES.outlierShare) {
    const up = outs.every((c) => c.ratio > 1); const down = outs.every((c) => c.ratio < 1);
    const rs = outs.map((c) => (c.ratio >= 1 ? c.ratio : 1 / c.ratio));
    const spread = Math.max(...rs) / Math.min(...rs);
    const med = [...outs.map((c) => c.ratio)].sort((a, b) => a - b)[Math.floor(outs.length / 2)];
    record = (up || down) && spread <= RECORD_RULES.similarFactorSpread
      ? { implausible: true, kind: 'currency_or_scale', reason: `${outs.length}/${comparisons.length} categories shifted ×${med.toPrecision(3)}` }
      : { implausible: true, kind: 'wrong_city_suspected', reason: `${outs.length}/${comparisons.length} categories inconsistent with history/reference` };
  }
  if (!record.implausible) {
    const moneyHits = boundHits.filter((h) => rules[h.key].money);
    for (const dir of [1, -1]) {
      const n = moneyHits.filter((h) => h.dir === dir).length;
      if (n >= RECORD_RULES.minBoundViolations) { record = { implausible: true, kind: 'currency_or_scale', reason: `${n} categories ${dir > 0 ? 'above' : 'below'} absolute bounds` }; break; }
    }
  }
  const rejectedBlocks = [...new Set(Object.entries(categories).filter(([, c]) => c.status === 'implausible').map(([k]) => rules[k].block))];
  const firstBad = Object.entries(categories).find(([, c]) => c.status === 'implausible');
  const reason = record.implausible ? `record:${record.kind}:${record.reason}` : firstBad ? `${firstBad[0]}:${firstBad[1].reasons.join(',')}` : null;
  return { record, categories, rejectedBlocks, implausible: record.implausible || rejectedBlocks.length > 0, reason };
}

const BLOCK_LABEL_KA = Object.freeze({ rent: 'ქირა', utilities: 'კომუნალური', groceries: 'სურსათი', restaurants: 'რესტორნები', budget: 'თვიური ხარჯი', indices: 'ინდექსები' });

/** @param {any} b @param {boolean} hasValue */
function settle(b, hasValue) {
  if (hasValue) { if (!STATUSES_WITH_VALUE.includes(b.status) || b.status === 'fresh' || b.status === 'cached') b.status = 'partial'; }
  else b.status = 'invalid_response';
}

/**
 * ვერდიქტის გამოყენება: უარყოფილი ბლოკების თანხები → null (ინდექსები, თუ ბლოკი თავად `indices` არ არის, რჩება),
 * გაფრთხილება `implausible_value`. მთელი ჩანაწერის უარყოფისას → null. ცვლის ასლს.
 * @param {any} md @param {PlausibilityVerdict} verdict @returns {any|null}
 */
export function applyPlausibility(md, verdict) {
  if (!md) return md;
  if (verdict.record.implausible) return null;
  if (!verdict.rejectedBlocks.length) return md;
  const out = structuredClone(md);
  for (const blk of verdict.rejectedBlocks) {
    if (blk === 'rent' && out.rent) { for (const k of Object.keys(out.rent.items)) out.rent.items[k] = null; settle(out.rent, !!out.rent.rentIndex); }
    if (blk === 'utilities' && out.utilities) { out.utilities.basic85m2 = null; out.utilities.internet = null; settle(out.utilities, false); }
    if (blk === 'groceries' && out.groceries) { Object.assign(out.groceries, { basketItemsSum: null, itemsCounted: 0, itemsMissing: 0 }); settle(out.groceries, !!out.groceries.groceriesIndex); }
    if (blk === 'restaurants' && out.restaurants) { out.restaurants.inexpensiveMeal = null; out.restaurants.midRangeForTwo = null; settle(out.restaurants, !!out.restaurants.restaurantIndex); }
    if (blk === 'budget' && out.budget) { out.budget.single = null; out.budget.family4 = null; settle(out.budget, false); }
    if (blk === 'indices' && out.indices) {
      for (const f of ['costOfLiving', 'rent', 'groceries', 'restaurants', 'costOfLivingPlusRent']) out.indices[f] = null;
      out.indices.period = null; settle(out.indices, false);
      if (out.rent) { out.rent.rentIndex = null; settle(out.rent, Object.values(out.rent.items).some(Boolean)); }
      if (out.groceries) { out.groceries.groceriesIndex = null; settle(out.groceries, !!out.groceries.basketItemsSum); }
      if (out.restaurants) { out.restaurants.restaurantIndex = null; settle(out.restaurants, !!(out.restaurants.inexpensiveMeal || out.restaurants.midRangeForTwo)); }
    }
  }
  const blocks = ['rent', 'utilities', 'groceries', 'restaurants', 'indices', 'budget'].filter((k) => out[k]).map((k) => out[k].status);
  out.status = overallStatus(blocks);
  const labels = verdict.rejectedBlocks.map((b) => /** @type {any} */ (BLOCK_LABEL_KA)[b] || b).join(', ');
  out.warnings = (out.warnings || []).filter((/** @type {any} */ w) => w.code !== 'implausible_value');
  out.warnings.push({ code: 'implausible_value', message_ka: `დაუჯერებელი მნიშვნელობა უარყოფილია: ${labels}` });
  return out;
}

/**
 * თავსებადობა (scripts/build-apify-snapshot.mjs): ახალი ვერდიქტი ერთ ბულზე — მთელი ჩანაწერი ან ქირის ბლოკი დაუჯერებელია.
 * @param {any} md ახალი @param {any} ref საცნობარო (იმავე ვალუტაში) ან null
 * @returns {{ implausible: boolean, reason?: string }}
 */
export function checkAgainstReference(md, ref) {
  const v = checkPlausibility(md, { reference: ref, currency: md?.currency ?? 'EUR' });
  const bad = v.record.implausible || v.rejectedBlocks.includes('rent');
  return bad ? { implausible: true, reason: v.reason ?? 'implausible' } : { implausible: false };
}
