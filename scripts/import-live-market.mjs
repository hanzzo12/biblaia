#!/usr/bin/env node
// ცოცხალი საიტის ბაზრის მონაცემების ასლი ოფლაინ ფაილისთვის: src/data/market-live-snapshot.json.
// ინახება ზუსტად ის MarketData v2, რასაც Worker-ი აბრუნებს (/api/market) თითო დაწესებულების ქალაქზე
// დაფინანსების ვალუტაში — ოფლაინ ფაილი ცოცხალ საიტს ემთხვევა (KV → ასლები → დედაქალაქი უკვე შედგენილია).
//
// გამოყენება:
//   node scripts/import-live-market.mjs                 # პირდაპირ ჩამოტვირთვა (fetch)
//   node scripts/import-live-market.mjs --from-dir DIR  # წინასწარ ჩამოტვირთული DIR/<LOC>.<CUR>.json (მაგ. curl-ით)
//   [--base https://rotation-calculator.gizo1212.workers.dev]
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateMarketData } from '../src/providers/market-contract.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const base = (opt('--base') || 'https://rotation-calculator.gizo1212.workers.dev').replace(/\/$/, '');
const fromDir = opt('--from-dir');

const data = JSON.parse(await readFile(path.join(ROOT, 'src/data/normative-data.json'), 'utf8'));
const pairs = new Map();
for (const m of data.missions) if (m.locationId && m.fundingCurrency && !pairs.has(m.locationId)) pairs.set(m.locationId, m.fundingCurrency);

const WITH_DATA = new Set(['fresh', 'cached', 'stale', 'partial']);
const entries = {};
const skipped = [];
let newest = '';
for (const [loc, cur] of [...pairs].sort()) {
  let md;
  try {
    md = fromDir
      ? JSON.parse(await readFile(path.join(fromDir, `${loc}.${cur}.json`), 'utf8'))
      : await (await fetch(`${base}/api/market?location=${encodeURIComponent(loc)}&currency=${cur}`)).json();
  } catch (e) { skipped.push(`${loc}: ${e.message}`); continue; }
  if (!md || md.schemaVersion !== 2 || md.requestedLocationId !== loc || md.currency !== cur) { skipped.push(`${loc}: unexpected payload`); continue; }
  if (!WITH_DATA.has(md.status)) { skipped.push(`${loc}: status ${md.status}`); continue; }
  const v = validateMarketData(md);
  if (!v.ok) { skipped.push(`${loc}: invalid (${(v.errors || []).slice(0, 2).join('; ')})`); continue; }
  // ოფლაინ ფაილში ეს გაყინული ასლია — ქეშის ვადა აღარ მოქმედებს.
  md.cache = { state: 'snapshot', expiresAt: null };
  // ნიშანი: ამ ქალაქის მონაცემის თარიღი (ცოცხალ საიტზე „შენახული მონაცემი, 31.10.2026“ ბიუჯეტის ასლს ეხება).
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(md.fetchedAt || '');
  const when = d ? `${d[3]}.${d[2]}.${d[1]}` : null;
  md.warnings = (md.warnings || []).filter((w) => w.code !== 'snapshot_copy');
  if (when) md.warnings.push({ code: 'snapshot_copy', message_ka: `შენახული მონაცემი · ${when}` });
  entries[`${loc}|${cur}`] = md;
  if ((md.fetchedAt || '') > newest) newest = md.fetchedAt;
}
if (Object.keys(entries).length < pairs.size * 0.9) {
  console.error(`ძალიან ცოტა ჩანაწერი (${Object.keys(entries).length}/${pairs.size}); ფაილი არ ჩაიწერა.\n${skipped.join('\n')}`);
  process.exit(1);
}
const out = {
  kind: 'market-live-export', schemaVersion: 1,
  exportedAt: new Date().toISOString().slice(0, 10),
  newestFetchedAt: newest || null,
  source: `${base}/api/market`,
  note: 'ცოცხალი საიტის პასუხების ასლი (Numbeo.com Apify-ის მეშვეობით + შენახული ასლები/დედაქალაქის წესი, როგორც Worker-ში). ოფლაინ ფაილი ამას იყენებს პირველ რიგში.',
  entries,
};
await writeFile(path.join(ROOT, 'src/data/market-live-snapshot.json'), JSON.stringify(out) + '\n', 'utf8');
console.log(`✓ src/data/market-live-snapshot.json: ${Object.keys(entries).length}/${pairs.size} ქალაქი, უახლესი ${newest || '—'}`);
if (skipped.length) console.log(`გამოტოვებული:\n${skipped.join('\n')}`);
