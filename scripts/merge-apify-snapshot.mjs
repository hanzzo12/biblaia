#!/usr/bin/env node
// ნაწილობრივი განახლება: Apify-ის ახალი city_prices dataset(ებ)ი → მხოლოდ ამ ქალაქების ჩანაცვლება
// src/data/market-apify-snapshot.json-ში (თითო ქალაქს ეწერება საკუთარი fetchedAt). ინდექსები, თუ ახალ
// გაშვებაში rankings არ არის, რჩება წინა ასლიდან. ტოკენი არ სჭირდება.
//   node scripts/merge-apify-snapshot.mjs --eur=EUR.json [--usd=USD.json] [--rank=RANK.json] --fetched=2026-12-01
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildApifySnapshot } from './build-apify-snapshot.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k) => process.argv.slice(2).filter((a) => a.startsWith(`--${k}=`)).map((a) => a.slice(k.length + 3));
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const fetched = arg('fetched')[0];
if (!/^\d{4}-\d{2}-\d{2}$/.test(fetched || '')) { console.error('--fetched=YYYY-MM-DD is required'); process.exit(2); }
const file = path.join(root, 'src/data/market-apify-snapshot.json');
const current = read(file);
const rank = arg('rank').flatMap(read);
const fresh = buildApifySnapshot({
  files: { EUR: arg('eur').map(read), USD: arg('usd').map(read) }, rank,
  names: read(path.join(root, 'src/providers/numbeo-city-names.json')), normative: read(path.join(root, 'src/data/normative-data.json')), fetched,
  userSnapshot: read(path.join(root, 'src/data/market-snapshot.json')),
});
const hasPrices = (c) => Object.values(c.rent?.items || {}).some(Boolean) || c.utilities?.basic85m2 || c.restaurants?.inexpensiveMeal;
const updated = [];
for (const [loc, c] of Object.entries(fresh.cities)) {
  if (!hasPrices(c)) continue; // მხოლოდ ინდექსები (ამ გაშვებაში ფასები არ ჰქონდა) — ძველი რჩება
  const old = current.cities[loc];
  if (!rank.length && old?.indices) c.indices = old.indices;
  current.cities[loc] = { ...c, fetchedAt: fetched };
  updated.push(loc);
}
current.source.partialUpdates = [...(current.source.partialUpdates || []), { fetchedAt: fetched, cities: updated.length, indicesKept: !rank.length }];
writeFileSync(file, JSON.stringify(current, null, 1) + '\n');
console.log(`✓ ${path.relative(root, file)}: განახლდა ${updated.length} ქალაქი (${fetched}): ${updated.join(', ')}; rejected: ${(fresh.stats.rejected || []).join(', ') || '—'}`);
