// Plausibility (2026-12): every category is checked (not just the first rent), per-category verdicts, block-level rejection,
// whole-record verdict for currency/scale or wrong-city patterns; limits are one exported data table. SYNTHETIC values only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkPlausibility, applyPlausibility, checkAgainstReference, historyFactor, PLAUSIBILITY_RULES, METRIC_GETTERS, RECORD_RULES,
} from '../../src/providers/plausibility.js';
import { validateMarketData } from '../../src/providers/market-contract.js';
import { normalizeApify } from '../../src/providers/apify-numbeo-adapter.js';
import { SYNTHETIC_NAMES, flatPrices, ITEMS, rankingsRows } from './fixtures/apify-synthetic.js';

const entry = SYNTHETIC_NAMES.locations['AT-VIENNA'];
/** synthetic Vienna MarketData; every price × factor, or only the items in `only` */
function vienna(factor = 1, { only = null, fetchedAt = '2026-11-04T00:00:00Z', currency = 'EUR' } = {}) {
  const override = Object.fromEntries(ITEMS.filter(([c, item]) => !only || only.includes(c) || only.includes(item)).map(([, item, p]) => [item, Math.round(p * factor * 100) / 100]));
  return normalizeApify({ locationId: 'AT-VIENNA', currency, entry, prices: { status: 'ok', items: flatPrices({ override, currency }) }, rankings: { status: 'ok', items: rankingsRows() }, fetchedAt });
}
/** every money value × f (bypasses the adapter's own currency guard) */
function scaled(md, f) {
  const out = structuredClone(md);
  const mul = (v) => (v == null ? v : String(Math.round(Number(v) * f * 100) / 100));
  for (const b of [out.rent.items, out.utilities, out.restaurants]) for (const k of Object.keys(b)) if (b[k] && typeof b[k] === 'object') for (const x of ['average', 'low', 'high']) b[k][x] = mul(b[k][x]);
  out.groceries.basketItemsSum = mul(out.groceries.basketItemsSum);
  return out;
}
const budget = (single, family4) => ({ status: 'cached', single: { average: single, low: null, high: null }, family4: { average: family4, low: null, high: null }, sourceUpdatedAt: null, source: 'snapshot', basis: 'numbeo', estimated: false });

test('rules table: one exported data table, rent and budgets tighter than restaurants/utilities, every rule has a getter', () => {
  for (const [k, r] of Object.entries(PLAUSIBILITY_RULES)) {
    assert.ok(METRIC_GETTERS[k], k);
    for (const f of ['noise', 'monthlyChange', 'maxHistoryFactor', 'referenceFactor']) assert.equal(typeof r[f], 'number', `${k}.${f}`);
    assert.ok(Object.isFrozen(r));
  }
  const R = PLAUSIBILITY_RULES;
  assert.ok(historyFactor(R.rent_centre_1br, 1) < historyFactor(R.meal_inexpensive, 1));
  assert.ok(historyFactor(R.budget_ex_rent_numbeo_single, 1) < historyFactor(R.utilities_85m2, 1));
  assert.ok(R.rent_centre_1br.monthlyChange < R.meal_inexpensive.monthlyChange);
  assert.ok(historyFactor(R.rent_centre_1br, 3) > historyFactor(R.rent_centre_1br, 1), 'longer gap allows more drift');
  assert.equal(historyFactor(R.rent_centre_1br, 120), R.rent_centre_1br.maxHistoryFactor, 'capped');
  assert.ok(RECORD_RULES.minComparable >= 3);
});

test('ALL categories are checked (old bug: returned after the first comparable rent) — implausible utilities with fine rent is caught', () => {
  const ref = vienna(1);
  const md = vienna(1, { only: ['Utilities (Monthly)'] }); // same values …
  md.utilities.basic85m2 = { average: '2105', low: null, high: null }; // … except utilities ×10
  const v = checkPlausibility(md, { reference: ref });
  assert.equal(v.categories.rent_centre_1br.status, 'ok');
  assert.equal(v.categories.utilities_85m2.status, 'implausible');
  assert.match(v.categories.utilities_85m2.reasons.join(), /reference:10\.00/);
  for (const k of ['rent_outside_1br', 'rent_centre_3br', 'rent_outside_3br', 'internet', 'meal_inexpensive', 'meal_midrange_2', 'groceries_items_sum', 'idx_col_ex_rent']) {
    assert.equal(v.categories[k].status, 'ok', k);
  }
  assert.deepEqual(v.rejectedBlocks, ['utilities']);
  assert.equal(v.record.implausible, false);
  const out = applyPlausibility(md, v);
  assert.ok(validateMarketData(out).ok, validateMarketData(out).errors.join());
  assert.equal(out.utilities.basic85m2, null);
  assert.equal(out.utilities.status, 'invalid_response');
  assert.equal(out.rent.items.centre_1br.average, '1234.56', 'other blocks kept');
  assert.ok(out.warnings.some((w) => w.code === 'implausible_value' && w.message_ka.includes('კომუნალური')));
  assert.equal(md.utilities.basic85m2.average, '2105', 'input not mutated');
});

test('per-category verdicts include budgets and missing categories are "unchecked" (null, never 0)', () => {
  const md = { ...vienna(1), budget: budget('1000', '3500') };
  const prev = { ...vienna(1, { fetchedAt: '2026-10-04T00:00:00Z' }), budget: budget('1000', '1500') };
  const v = checkPlausibility(md, { previous: prev });
  assert.equal(v.categories.budget_ex_rent_numbeo_single.status, 'ok');
  assert.equal(v.categories.budget_ex_rent_numbeo_family4.status, 'implausible', '×2.33 in a month > budget limit');
  assert.deepEqual(v.rejectedBlocks, ['budget']);
  const empty = checkPlausibility({ currency: 'EUR', rent: { items: {} } });
  assert.equal(empty.categories.rent_centre_1br.status, 'unchecked');
  assert.equal(empty.categories.rent_centre_1br.value, null);
  assert.equal(empty.implausible, false);
});

test('history limits are category-specific and time-aware: rent +60% in a month rejected, restaurants +50% accepted; rent +60% over a year accepted', () => {
  const prev = vienna(1, { fetchedAt: '2026-10-04T00:00:00Z' });
  const md = vienna(1, { fetchedAt: '2026-11-04T00:00:00Z' });
  md.rent.items.centre_1br = { average: '1975.3', low: null, high: null }; // +60%
  md.restaurants.inexpensiveMeal = { average: '22.5', low: null, high: null }; // +50%
  const v = checkPlausibility(md, { previous: prev });
  assert.equal(v.categories.rent_centre_1br.status, 'implausible');
  assert.equal(v.categories.meal_inexpensive.status, 'ok');
  const prevYear = vienna(1, { fetchedAt: '2025-11-04T00:00:00Z' });
  assert.equal(checkPlausibility(md, { previous: prevYear }).categories.rent_centre_1br.status, 'ok');
});

test('absolute per-currency bounds: rent 25 000 EUR rejected; unknown currency → bounds not applied', () => {
  const md = vienna(1); md.rent.items.centre_1br = { average: '25000', low: null, high: null };
  const v = checkPlausibility(md);
  assert.match(v.categories.rent_centre_1br.reasons.join(), /above_max:20000/);
  assert.deepEqual(v.rejectedBlocks, ['rent']);
  const kzt = vienna(1); kzt.currency = 'KZT'; kzt.rent.items.centre_1br = { average: '250000', low: null, high: null };
  assert.equal(checkPlausibility(kzt).categories.rent_centre_1br.status, 'ok', 'no KZT bounds in the table');
});

test('whole record: most categories shifted by a similar large factor → currency_or_scale (e.g. KZT labelled USD)', () => {
  const ref = vienna(1);
  const md = scaled(vienna(1), 480); // everything ×480 (≈ KZT per USD)
  const v = checkPlausibility(md, { reference: ref });
  assert.equal(v.record.implausible, true);
  assert.equal(v.record.kind, 'currency_or_scale');
  assert.equal(applyPlausibility(md, v), null, 'whole record dropped');
  // without any reference: ≥ 2 money categories above absolute bounds → currency_or_scale
  const v2 = checkPlausibility(md);
  assert.equal(v2.record.kind, 'currency_or_scale');
});

test('whole record: most categories off in inconsistent directions → wrong_city_suspected', () => {
  const ref = vienna(1);
  const md = vienna(1);
  md.rent.items.centre_1br.average = '6000'; md.rent.items.outside_1br.average = '4500'; // ×4.9, ×5.3
  md.utilities.basic85m2.average = '20'; md.utilities.internet.average = '3.5'; // ×0.1
  md.restaurants.inexpensiveMeal.average = '60'; // ×4
  md.groceries.basketItemsSum = '1.20'; // ÷5.6
  md.restaurants.midRangeForTwo.average = '400'; md.rent.items.centre_3br.average = '300'; // ×5, ÷8
  const v = checkPlausibility(md, { reference: ref });
  assert.equal(v.record.kind, 'wrong_city_suspected');
});

test('compat wrapper checkAgainstReference (build-apify-snapshot): unchanged behaviour on the old cases', () => {
  const md = (v) => ({ rent: { items: { centre_1br: { average: v } } } });
  assert.equal(checkAgainstReference(md('1000'), md('900')).implausible, false);
  assert.equal(checkAgainstReference(md('3100'), md('1000')).implausible, true);
  assert.equal(checkAgainstReference(md('300'), md('1000')).implausible, true);
  assert.equal(checkAgainstReference(md('25000'), null).implausible, true);
  // new: a non-rent block alone does not make the wrapper reject (rent is fine)
  const a = vienna(1); a.utilities.basic85m2.average = '2105';
  assert.equal(checkAgainstReference(a, vienna(1)).implausible, false);
});
