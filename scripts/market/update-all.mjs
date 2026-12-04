#!/usr/bin/env node
// საბაზრო მონაცემების ავტომატური განახლება: წყაროების ჩამოტვირთვა პერიოდულობის მიხედვით → consolidate → validate.
// მხოლოდ გასავრცელებლად ნებადართული წყაროები (src/data/market/sources.json). Numbeo/ICSC/OECD — არა.
//
//   node scripts/market/update-all.mjs [--date=YYYY-MM-DD] [--set=monthly|all] [--no-prune]
//     monthly — ECB კურსები, Eurostat HICP (ყოველთვიური)
//     all     — + Eurostat კოეფიციენტები/ქირის კვლევა/ენერგია (ნახევარწლიური/ყოველწლიური), World Bank
//
// გასვლის კოდი: 0 — წარმატება; 2 — consolidate-მა უარი თქვა (ბოლო ვალიდური latest.json უცვლელია,
// changes/<date>.json აღწერს მიზეზს); 1 — სხვა შეცდომა. ძველი თარიღიანი წყაროს ფაილები იშლება მხოლოდ წარმატებისას
// (ისინი git-ის ისტორიაში და latest.json-ის history/-ში რჩება).
import { execFileSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const arg = (k, d = null) => process.argv.slice(2).find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const date = arg('date', new Date().toISOString().slice(0, 10));
const set = arg('set', 'monthly');
const prune = !process.argv.includes('--no-prune');
if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !['monthly', 'all'].includes(set)) { console.error('usage: --date=YYYY-MM-DD --set=monthly|all'); process.exit(64); }

const run = (script, args = []) => {
  console.log(`\n▶ node ${script} ${args.join(' ')}`);
  execFileSync(process.execPath, [path.join(ROOT, script), ...args], { stdio: 'inherit', cwd: ROOT });
};

const failed = [];
const step = (name, fn) => { try { fn(); } catch (e) { failed.push(name); console.error(`✗ ${name}: ${e.message}`); } };

// ყოველთვიური
step('ecb-exr', () => run('scripts/market/fetch-fx.mjs', [`--date`, date, `--months`, '42']));
step('eurostat-hicp', () => run('scripts/market/fetch-eurostat-extra.mjs', ['--parts', 'hicp', '--hicp-since', '2019-01', '--retrieved-at', date]));
if (set === 'all') {
  step('eurostat-colc+energy', () => run('scripts/market/fetch-eurostat.mjs', ['--retrieved-at', date]));
  step('eurostat-ppp', () => run('scripts/market/fetch-eurostat-extra.mjs', ['--parts', 'ppp', '--retrieved-at', date]));
  step('worldbank', () => run('scripts/market/fetch-worldbank.mjs', ['--date', date]));
}

let code = 0;
try {
  run('scripts/market/consolidate.mjs', [`--date=${date}`]);
  run('scripts/market/validate.mjs', []);
} catch (e) {
  code = e.status === 2 ? 2 : 1;
  console.error(code === 2 ? '✗ consolidate refused the update — last valid latest.json kept (see changes/)' : `✗ ${e.message}`);
}

if (code === 0 && prune) {
  // თითო წყაროში — მხოლოდ უახლესი თარიღიანი ფაილი (YYYY-MM-DD.json); წლის/პერიოდის სახელიანი (2020.json, 2021.json) რჩება.
  const dir = path.join(ROOT, 'src/data/market/sources');
  for (const id of readdirSync(dir)) {
    const dated = readdirSync(path.join(dir, id)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    for (const f of dated.slice(0, -1)) { rmSync(path.join(dir, id, f)); console.log(`pruned sources/${id}/${f}`); }
  }
}

if (failed.length) console.error(`\nწყაროები, რომლებიც ვერ განახლდა: ${failed.join(', ')} (წინა ფაილები გამოიყენება)`);
process.exit(code || (failed.length ? 3 : 0));
