// @ts-check
/**
 * კონსოლიდირებული ბაზა (`src/data/market/latest.json`, contract §4) → გაშვებისთვის საჭირო ქვესიმრავლე (`runtime.json`) და MarketData v2.
 * runtime.json = latest.json შემოკლებული sourceValues-ით (წყარო, მნიშვნელობა, პერიოდი, თარიღი, ბმული). იგივე სქემა.
 * ოჯახის შემადგენლობების ოფიციალური მნიშვნელობები რჩება — აპი მათ იყენებს, რომ latest.json-ს ცენტამდე დაემთხვეს.
 */
import { mergeWithNumbeo, METHODOLOGY } from './market-db.js';

const SV_KEEP = Object.freeze(['sourceId', 'value', 'currency', 'referencePeriod', 'retrievedAt', 'url', 'geoMatch', 'stat', 'n', 'role']);
/** budget_ex_rent_1a-ის sourceValues-დან runtime-ში რჩება: ძირითადი (CC), კურსი, ბოლო ინდექსი (სრული სია — latest.json-ში). */
const BUDGET_ROLES = Object.freeze(['primary', 'fx', 'index-latest', 'age-latest']);

/** @param {any} latest @returns {any} */
export function runtimeView(latest) {
  /** @type {any} */
  const out = {};
  for (const [loc, rec] of Object.entries(latest || {})) {
    if (loc === '_meta') { out._meta = { ...rec, runtimeView: true }; continue; }
    /** @type {Record<string, any>} */
    const metrics = {};
    for (const [k, m] of Object.entries(/** @type {any} */ (rec).metrics || {})) {
      let svs = /** @type {any[]} */ (m.sourceValues || []);
      // შემადგენლობები (2a, 1a1c, …) რჩება ცენტამდე ზუსტი მნიშვნელობისთვის (D6): ერთი წყარო (CC), მიკვლევადობისთვის
      if (/^budget_ex_rent_(?!1a$)/.test(k)) svs = svs.slice(0, 1);
      if (k === 'budget_ex_rent_1a') svs = svs.filter((s) => BUDGET_ROLES.includes(s.role));
      const slim = /^budget_ex_rent_(?!1a$)/.test(k) ? { confidenceReason: 'see budget_ex_rent_1a', method: `budget_ex_rent_1a inputs × household scale (${k.slice(15)})`, warnings: [] } : {};
      metrics[k] = { ...m, ...slim, sourceValues: svs.map((s) => Object.fromEntries(Object.entries(s).filter(([f]) => SV_KEEP.includes(f)))) };
    }
    out[loc] = { ...(/** @type {any} */ (rec)), metrics };
  }
  return out;
}

/**
 * მხოლოდ ოფიციალური მონაცემით (Numbeo-ს გარეშე) MarketData v2 + metricDetails. ვალუტის კონვერტაცია არ ხდება.
 * @param {any} latest @param {string} locationId @param {'EUR'|'USD'} currency @param {{ now?: number, methodology?: any }} [opts]
 */
export function latestToMarketData(latest, locationId, currency, opts = {}) {
  const rec = latest && Object.prototype.hasOwnProperty.call(latest, locationId) ? latest[locationId] : null;
  return mergeWithNumbeo(rec, null, opts.methodology ?? METHODOLOGY, opts.now ?? null, { locationId, currency });
}
