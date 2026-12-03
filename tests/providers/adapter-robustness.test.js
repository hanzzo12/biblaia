// Adapter robustness (2026-12): number formats, currency symbols/codes, per-unit grocery items, city identity on every path.
// SYNTHETIC values only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toDecimalString, cleanNumericString } from '../../src/providers/market-contract.js';
import {
  extractPriceRows, selectItems, groceryUnitFactor, cityIdentityOk, normalizeApify, findRanking,
} from '../../src/providers/apify-numbeo-adapter.js';
import { SYNTHETIC_NAMES, flatPrices, rankingsRows } from './fixtures/apify-synthetic.js';
import realNames from '../../src/providers/numbeo-city-names.json' with { type: 'json' };

test('numbers: thousands separators, decimal comma, currency symbols/codes; ambiguous/garbage → null (never 0)', () => {
  const ok = {
    '1,234.56': '1234.56', '1.234,56': '1234.56', '1 234,56': '1234.56', '1 234,5': '1234.5', "1'234.50": '1234.5', '1’234.50': '1234.5',
    '€ 1,800.00': '1800', '$1,800.00': '1800', 'US$ 3': '3', 'USD 12.5': '12.5', '12,50 €': '12.5', '12.50 EUR': '12.5', '₾ 45': '45',
    '1,234': '1234', '1,5': '1.5', '1.234.567': '1234567', '1.234': '1.234',
  };
  for (const [i, o] of Object.entries(ok)) assert.equal(toDecimalString(i), o, i);
  for (const bad of ['', '0', '0.00', '0,00', '-5', '12-26', '12.00-26.00', '1.5k', 'approx 12', '1,234,56', 'n/a', '—', '1.234,56.7', null, undefined, 0, -3, NaN]) {
    assert.equal(toDecimalString(bad), null, String(bad));
  }
  assert.equal(cleanNumericString('EUR'), null);
});

test('price rows: prices and ranges in mixed formats are parsed; zero/blank prices become null', () => {
  const rows = extractPriceRows([
    { city: 'Vienna', country: 'Austria', category: 'Rent Per Month', item: '1 Bedroom Apartment in City Centre', price: '€1.234,56', currency: 'EUR', range: '900,00-1.800,00' },
    { city: 'Vienna', country: 'Austria', category: 'Utilities (Monthly)', item: 'Broadband Internet (Unlimited Data, 60 Mbps or Higher)', price: '0.00', currency: 'EUR', range: '' },
    { city: 'Vienna', country: 'Austria', category: 'Restaurants', item: 'Meal at an Inexpensive Restaurant', price: '', currency: '€', range: '' },
  ]);
  const s = selectItems(rows);
  assert.deepEqual(s.items.centre_1br, { average: '1234.56', low: '900', high: '1800' });
  assert.equal(s.items.internet, null, '0.00 → null');
  assert.equal(s.items.inexpensiveMeal, null, 'blank → null');
  assert.equal(rows[2].currency, 'EUR', '€ → EUR');
});

test('grocery units: canonical quantity per item (kg, 500 g bread, 1 l milk, 1.5 l water, 12 eggs), exact factors', () => {
  const f = (item) => { const x = groceryUnitFactor(item); return x === 'none' || x === null ? x : `${x[0]}/${x[1]}`; };
  assert.equal(f('Chicken Fillets (1 kg)'), 'none');
  assert.equal(f('Chicken Fillets (500 g)'), '1000/500');
  assert.equal(f('Chicken Fillets (1 lb)'), '100000000/45359237');
  assert.equal(f('Fresh White Bread (500 g Loaf)'), 'none');
  assert.equal(f('Fresh White Bread (1 kg)'), '5/10');
  assert.equal(f('Milk (Regular, 1 Liter)'), 'none');
  assert.equal(f('Milk (0,5 l)'), '10/5');
  assert.equal(f('Bottled Water (1.5 Liter)'), 'none');
  assert.equal(f('Bottled Water (50 oz)'), '150000000000000/147867647812500', 'liquid oz = US fl oz');
  assert.equal(f('Eggs (12, Large Size)'), 'none');
  assert.equal(f('Eggs (6)'), '12/6');
  assert.equal(f('Lettuce (1 Head)'), 'none');
  assert.equal(f('Apples (1 L)'), null, 'mass item in litres → not summed');
  assert.equal(f('Mystery Item (3 oz)'), null, 'unknown imperial item → not summed');
  assert.equal(f('Mystery Item (250 g)'), 'none', 'unknown metric item → as is (unchanged behaviour)');
  const rows = extractPriceRows([
    { city: 'Vienna', category: 'Markets', item: 'Chicken Fillets (500 g)', price: '5,00', currency: 'EUR' },
    { city: 'Vienna', category: 'Markets', item: 'Eggs (6)', price: '1.70', currency: 'EUR' },
    { city: 'Vienna', category: 'Markets', item: 'Milk (0.5 Liter)', price: '0.65', currency: 'EUR' },
    { city: 'Vienna', category: 'Markets', item: 'Apples (1 L)', price: '2', currency: 'EUR' },
  ]);
  const s = selectItems(rows);
  assert.equal(s.basket.sum, '14.7', '10.00 + 3.40 + 1.30');
  assert.deepEqual([s.basket.counted, s.basket.missing], [3, 1]);
});

test('city identity: "Vienna, VA" (USA) or "Odessa, TX" never accepted for the European city; "Vienna, Austria" is', () => {
  const vienna = SYNTHETIC_NAMES.locations['AT-VIENNA'];
  assert.equal(cityIdentityOk({ city: 'Vienna', country: 'Austria' }, vienna), true);
  assert.equal(cityIdentityOk({ city: 'Vienna, Austria', country: '' }, vienna), true);
  assert.equal(cityIdentityOk({ city: 'Vienna, VA', country: '' }, vienna), false, 'US state suffix');
  assert.equal(cityIdentityOk({ city: 'Vienna', country: 'United States' }, vienna), false, 'country mismatch');
  const odesa = realNames.locations['UA-ODESA'];
  assert.equal(cityIdentityOk({ city: 'Odessa, TX', country: '' }, odesa), false);
  assert.equal(cityIdentityOk({ city: 'Odessa', country: 'United States' }, odesa), false);
  assert.equal(cityIdentityOk({ city: 'Odessa', country: 'Ukraine' }, odesa), true);
  const ny = SYNTHETIC_NAMES.locations['US-NEW-YORK'];
  assert.equal(cityIdentityOk({ city: 'New York', country: 'United States' }, ny), true);
  assert.equal(cityIdentityOk({ city: 'New York, NY', country: 'United States' }, ny), true);
  const ganja = realNames.locations['AZ-GANJA'];
  assert.equal(cityIdentityOk({ city: 'Gence', country: 'Azerbaijan' }, ganja), true, 'actor input name');
  assert.equal(cityIdentityOk({ city: 'Gence', country: 'Turkey' }, ganja), false);
});

test('city identity on every path: normalizeApify drops other-country rows (wrong_city when none remain); rankings match city + country', () => {
  const vienna = SYNTHETIC_NAMES.locations['AT-VIENNA'];
  const norm = (items) => normalizeApify({ locationId: 'AT-VIENNA', currency: 'EUR', entry: vienna, prices: { status: 'ok', items }, rankings: { status: 'ok', items: rankingsRows() }, fetchedAt: '2026-11-04T00:00:00Z' });
  const us = norm(flatPrices({ city: 'Vienna, VA', country: '' }));
  assert.equal(us.utilities.status, 'wrong_city');
  assert.equal(us.rent.items.centre_1br, null);
  const mixed = norm([...flatPrices({ city: 'Vienna', country: 'United States', override: { '1 Bedroom Apartment in City Centre': 9999 } }), ...flatPrices()]);
  assert.equal(mixed.rent.items.centre_1br.average, '1234.56', 'only the Austrian rows are used');
  assert.equal(findRanking(rankingsRows(), 'Vienna', 'Austria').costOfLiving, '65.4');
  assert.equal(findRanking(rankingsRows(), 'Vienna', 'United States').costOfLiving, '99');
  // every real entry used for Apify batches has a country to check against (except two without a sibling entry)
  const missing = Object.entries(realNames.locations).filter(([, e]) => !e.numbeoCountry).map(([k]) => k).sort();
  assert.deepEqual(missing, ['CU-HAVANA', 'TM-ASHGABAT']);
});
