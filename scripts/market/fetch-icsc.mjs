#!/usr/bin/env node
// ICSC (UN International Civil Service Commission) cost-of-living data for the market-data base
// (contract: docs/market-data/contract.md; research notes: docs/market-data/icsc.md).
//
// Datasets (both publicly downloadable from icsc.un.org without login):
//   icsc-pai  Post Adjustment Index per duty station, current month, from the machine-readable
//             classification file  /Resources/COLD/PostAdjustmentReports/Classifications/pac_DSID_xml.xml
//             metric icsc_pai  (base: New York PAI = 100 at the system base date, November 1997)
//   icsc-rpi  Retail Price Indices relating to living expenditures of UN officials (bi-monthly),
//             from the "Compressed Zip (ZIP)" download on /Home/DataRPI (zip -> xlsx)
//             metrics icsc_rpi (total) and icsc_rpi_ex_housing  (base: New York = 100, same index date)
//   NOT covered: RPI with Details (RPID) and COL survey data - log-in / "Restricted Access" on icsc.un.org.
//
// LICENCE: the icsc.un.org Terms of Use grant download/copy only "for the User's personal,
// non-commercial use, without any right to resell or redistribute them or to compile or create
// derivative works there from" -> redistributionAllowed: false. Per contract rule 5 this script
// therefore REFUSES to write into src/data/market/sources/ and requires --out-dir outside it.
//
// Usage:
//   node scripts/market/fetch-icsc.mjs --out-dir <dir> [--raw-dir <dir>] [--date YYYY-MM-DD]
//   node scripts/market/fetch-icsc.mjs --from-dir <dir> --out-dir <dir>   # re-normalise saved files
//   node scripts/market/fetch-icsc.mjs --from-dir <dir> --compare src/data/market-live-snapshot.json
//       (prints Spearman rank correlations ICSC vs Numbeo indices to stdout; writes nothing)
//
// --from-dir expects the raw files as downloaded with curl:
//   *.xml  containing <dataroot> (the PAC classification XML)
//   *.zip  (RPI zip, contains the .xlsx) or the extracted *.xlsx
// Downloads (without --from-dir) use `curl` (honours the environment's HTTPS proxy).
// Values are kept as published (decimal strings); nothing is estimated. No npm dependencies.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, readdirSync, mkdtempSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = 'scripts/market/fetch-icsc.mjs';
const BASE = 'https://icsc.un.org';
const PAC_XML_URL = `${BASE}/Resources/COLD/PostAdjustmentReports/Classifications/pac_DSID_xml.xml`;
const RPI_PAGE_URL = `${BASE}/Home/DataRPI`;

const LICENCE = {
  redistributionAllowed: false,
  termsUrl: 'https://icsc.un.org/Home/DataRPI (footer "Terms of Use", identical on every icsc.un.org page)',
  quote: 'The International Civil Service Commission grants permission to Users to visit the Site and to download and copy the information, documents and materials (collectively, "Materials") from the Site for the User\'s personal, non-commercial use, without any right to resell or redistribute them or to compile or create derivative works there from',
};

const args = process.argv.slice(2);
const opt = (name, def = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const retrievedAt = opt('--date', new Date().toISOString().slice(0, 10));
const fromDir = opt('--from-dir');
const outDir = opt('--out-dir');
const compareWith = opt('--compare');

// ---------------------------------------------------------------------------------------------
// City mapping: calculator locationId -> ICSC labels.
//   pai: label of the <originalcount> field in the PAC XML (footnote digits stripped). geoMatch:
//        exact   = the ICSC label names the same city;
//        capital = country-wide ICSC classification and our location is the national capital;
//        country = country-wide (or "... and Elsewhere") classification, our city is not the capital.
//   rpi: duty-station name in the RPI table; only mapped when it is the SAME city (exact).
//   null = no usable ICSC entry (never substituted by another city).
// ---------------------------------------------------------------------------------------------
const MAP = {
  'AT-VIENNA': { pai: ['Austria', 'capital'], rpi: 'Vienna' },
  'BE-BRUSSELS': { pai: ['Belgium', 'capital'], rpi: 'Brussels' },
  'BG-SOFIA': { pai: ['Bulgaria', 'capital'], rpi: 'Sofia' },
  'DE-BERLIN': { pai: ['Germany, Berlin', 'exact'], rpi: null }, // RPI Germany = Bonn
  'DK-COPENHAGEN': { pai: ['Denmark', 'capital'], rpi: 'Copenhagen' },
  'GB-LONDON': { pai: ['United Kingdom', 'capital'], rpi: 'London' },
  'FR-STRASBOURG': { pai: ['France, Lyon and Elsewhere', 'country'], rpi: null },
  'ES-MADRID': { pai: ['Spain', 'capital'], rpi: 'Madrid' },
  'ES-BARCELONA': { pai: ['Spain', 'country'], rpi: null },
  'EE-TALLINN': { pai: ['Estonia', 'capital'], rpi: 'Tallinn' },
  'TR-ANKARA': { pai: ['Türkiye, Ankara', 'exact'], rpi: 'Ankara' },
  'TR-ISTANBUL': { pai: ['Türkiye, Istanbul', 'exact'], rpi: null },
  'TR-TRABZON': { pai: null, rpi: null },
  'IE-DUBLIN': { pai: ['Ireland', 'capital'], rpi: 'Dublin' },
  'IT-ROME': { pai: ['Italy, Rome', 'exact'], rpi: 'Rome' },
  'CY-NICOSIA': { pai: ['Cyprus', 'capital'], rpi: 'Nicosia' },
  'LV-RIGA': { pai: ['Latvia', 'capital'], rpi: 'Riga' },
  'LT-VILNIUS': { pai: ['Lithuania', 'capital'], rpi: 'Vilnius' },
  'MD-CHISINAU': { pai: ['Moldova', 'capital'], rpi: 'Kishinev' },
  'NL-THE-HAGUE': { pai: ['Netherlands', 'country'], rpi: 'The Hague' },
  'NO-OSLO': { pai: ['Norway', 'capital'], rpi: 'Oslo' },
  'PL-WARSAW': { pai: ['Poland', 'capital'], rpi: 'Warsaw' },
  'PT-LISBON': { pai: ['Portugal, Lisbon', 'exact'], rpi: 'Lisbon' },
  'RO-BUCHAREST': { pai: ['Romania', 'capital'], rpi: 'Bucharest' },
  'GR-ATHENS': { pai: ['Greece', 'capital'], rpi: 'Athens' },
  'FR-PARIS': { pai: ['France, Paris', 'exact'], rpi: 'Paris' },
  'SK-BRATISLAVA': { pai: ['Slovak Republic', 'capital'], rpi: 'Bratislava' },
  'SI-LJUBLJANA': { pai: ['Slovenia, Republic of', 'capital'], rpi: 'Ljubljana' },
  'HU-BUDAPEST': { pai: ['Hungary', 'capital'], rpi: 'Budapest' },
  'GR-THESSALONIKI': { pai: ['Greece', 'country'], rpi: null },
  'DE-FRANKFURT': { pai: ['Germany, Frankfurt', 'exact'], rpi: null },
  'SE-STOCKHOLM': { pai: ['Sweden', 'capital'], rpi: 'Stockholm' },
  'CH-BERN': { pai: ['Switzerland', 'capital'], rpi: null }, // RPI Switzerland = Geneva
  'CH-GENEVA': { pai: ['Switzerland', 'country'], rpi: 'Geneva' },
  'CZ-PRAGUE': { pai: ['Czech Republic', 'capital'], rpi: 'Prague' },
  'VA-VATICAN-CITY': { pai: null, rpi: null },
  'FI-HELSINKI': { pai: ['Finland', 'capital'], rpi: 'Helsinki' },
  'IT-BARI': { pai: null, rpi: null }, // ICSC has Brindisi, not Bari
  'DE-STUTTGART': { pai: null, rpi: null },
  'HR-ZAGREB': { pai: ['Croatia, Republic of', 'capital'], rpi: 'Zagreb' },
  'IT-MILAN': { pai: null, rpi: null },
  'FR-LYON': { pai: ['France, Lyon and Elsewhere', 'exact'], rpi: null },
  'PL-KRAKOW': { pai: ['Poland', 'country'], rpi: null },
  'AU-CANBERRA': { pai: ['Australia', 'capital'], rpi: null }, // RPI Australia = Sydney
  'AR-BUENOS-AIRES': { pai: ['Argentina', 'capital'], rpi: 'Buenos Aires' },
  'AZ-BAKU': { pai: ['Azerbaijan', 'capital'], rpi: 'Baku' },
  'US-WASHINGTON': { pai: ['USA, Washington D.C.', 'exact'], rpi: 'Washington, DC' },
  'US-NEW-YORK': { pai: ['USA, New York', 'exact'], rpi: null }, // RPI base (=100), not a table row
  'BY-MINSK': { pai: ['Belarus', 'capital'], rpi: 'Minsk' },
  'BR-BRASILIA': { pai: ['Brazil', 'capital'], rpi: 'Brasilia' },
  'EG-CAIRO': { pai: ['Egypt', 'capital'], rpi: 'Cairo' },
  'TM-ASHGABAT': { pai: ['Turkmenistan', 'capital'], rpi: 'Ashgabat' },
  'JP-TOKYO': { pai: ['Japan, Tokyo', 'exact'], rpi: 'Tokyo' },
  'JO-AMMAN': { pai: ['Jordan', 'capital'], rpi: 'Amman' },
  'IL-TEL-AVIV': { pai: ['Israel, Tel Aviv', 'exact'], rpi: null }, // RPI row is Jerusalem
  'IN-NEW-DELHI': { pai: ['India', 'capital'], rpi: 'New Delhi' },
  'ID-JAKARTA': { pai: ['Indonesia', 'capital'], rpi: 'Jakarta' },
  'IR-TEHRAN': { pai: ['Iran', 'capital'], rpi: 'Teheran' },
  'QA-DOHA': { pai: ['Qatar', 'capital'], rpi: 'Doha' },
  'CA-OTTAWA': { pai: ['Canada, Ottawa', 'exact'], rpi: null }, // RPI Canada = Montreal
  'KR-SEOUL': { pai: ['Korea, Republic of', 'capital'], rpi: 'Seoul' },
  'MY-KUALA-LUMPUR': { pai: ['Malaysia', 'capital'], rpi: 'Kuala Lumpur' },
  'MX-MEXICO-CITY': { pai: ['Mexico', 'capital'], rpi: 'Mexico City' },
  'RU-MOSCOW': { pai: ['Russian Federation', 'capital'], rpi: 'Moscow' },
  'ZA-PRETORIA': { pai: ['South Africa', 'capital'], rpi: 'Pretoria' },
  'AM-YEREVAN': { pai: ['Armenia', 'capital'], rpi: 'Yerevan' },
  'SA-RIYADH': { pai: ['Saudi Arabia', 'capital'], rpi: 'Riyadh' },
  'UZ-TASHKENT': { pai: ['Uzbekistan', 'capital'], rpi: 'Tashkent' },
  'UA-KYIV': { pai: ['Ukraine', 'capital'], rpi: 'Kiev' },
  'KW-KUWAIT-CITY': { pai: ['Kuwait', 'capital'], rpi: 'Kuwait' },
  'UA-ODESA': { pai: ['Ukraine', 'country'], rpi: null },
  'UA-DONETSK': { pai: ['Ukraine', 'country'], rpi: null },
  'AZ-GANJA': { pai: ['Azerbaijan', 'country'], rpi: null },
  'KZ-ASTANA': { pai: ['Kazakhstan', 'capital'], rpi: 'Astana' },
  'CN-BEIJING': { pai: ['China, Beijing', 'exact'], rpi: 'Beijing' },
  'CU-HAVANA': { pai: ['Cuba', 'capital'], rpi: 'Havana' },
  'ET-ADDIS-ABABA': { pai: ['Ethiopia', 'capital'], rpi: 'Addis Ababa' },
  'AE-ABU-DHABI': { pai: ['United Arab Emirates', 'capital'], rpi: 'Abu Dhabi' },
  'VN-HANOI': { pai: ['Vietnam', 'capital'], rpi: 'Hanoi' },
  'US-SAN-FRANCISCO': { pai: ['USA, San Francisco', 'exact'], rpi: null },
};

// RPI table footnotes (as printed under the table; numbers are attached to country names).
const RPI_FOOTNOTES = {
  3: 'ICSC footnote 3: the "total" index was calculated on the basis of the cost of government or subsidized housing which is normally lower than prevailing rents.',
  4: 'ICSC footnote 4: publication suspended (no recent cost-of-living survey).',
  5: 'ICSC footnote 5: lack of reliable CPI data; RPI may not adequately reflect the evolution of price levels.',
  6: 'ICSC footnote 6: RPI no longer meets the minimum quality criteria for dissemination (outdated survey results or changed PA classification methods); publication discontinued after October 2026.',
};

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const ym = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
const decodeXml = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
// "78.260000000000005" -> "78.26" (removes binary float artefacts of the xlsx, adds no precision)
const cleanNum = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return String(parseFloat(n.toPrecision(12)));
};
const norm = (s) => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

function curl(url, dest) {
  execFileSync('curl', ['-sS', '-L', '--fail', '--max-time', '120', '-o', dest, url], { stdio: ['ignore', 'ignore', 'inherit'] });
  return dest;
}

// Minimal ZIP reader (central directory; stored or deflated entries) - enough for .zip and .xlsx.
function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip central directory');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const loff = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    const lnlen = buf.readUInt16LE(loff + 26), lelen = buf.readUInt16LE(loff + 28);
    const start = loff + 30 + lnlen + lelen;
    const data = buf.subarray(start, start + csize);
    files.set(name, () => (method === 0 ? Buffer.from(data) : method === 8 ? inflateRawSync(data) : null));
    p += 46 + nlen + elen + clen;
  }
  return files;
}

// Minimal xlsx -> rows (array of arrays of strings) for the first worksheet.
function readXlsx(buf) {
  const z = unzip(buf);
  const get = (n) => (z.has(n) ? z.get(n)().toString('utf8') : null);
  const shared = [];
  const ss = get('xl/sharedStrings.xml');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    shared.push(decodeXml([...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  }
  const sheetName = [...z.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()[0];
  const xml = get(sheetName);
  const rows = [];
  for (const r of xml.matchAll(/<row\b[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const c of r[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+)\d+"/.exec(c[1])[1];
      const col = [...ref].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const t = (/\bt="(\w+)"/.exec(c[1]) || [])[1];
      const body = c[2] || '';
      let v = (/<v>([\s\S]*?)<\/v>/.exec(body) || [])[1];
      if (t === 's' && v != null) v = shared[+v];
      else if (t === 'inlineStr') v = decodeXml([...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
      else if (v != null) v = decodeXml(v);
      row[col] = v ?? null;
    }
    rows[+r[1] - 1] = row;
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------
// raw inputs
// ---------------------------------------------------------------------------------------------
function locateInputs() {
  if (fromDir) {
    const files = readdirSync(fromDir).map((f) => join(fromDir, f)).filter((f) => statSync(f).isFile());
    const xml = files.find((f) => /\.xml$/i.test(f) && readFileSync(f, 'utf8').includes('<dataroot'));
    let xlsx = files.find((f) => /\.xlsx$/i.test(f));
    let xlsxBuf = xlsx ? readFileSync(xlsx) : null;
    if (!xlsxBuf) {
      for (const f of files) {
        const b = readFileSync(f);
        if (b.readUInt32LE(0) !== 0x04034b50) continue;
        try {
          const z = unzip(b);
          const name = [...z.keys()].find((n) => /\.xlsx$/i.test(n));
          if (name) { xlsx = `${f}!${name}`; xlsxBuf = z.get(name)(); break; }
        } catch { /* not a zip we can read */ }
      }
    }
    return { xml, xlsx, xlsxBuf, rpiUrl: null };
  }
  const raw = opt('--raw-dir') || mkdtempSync(join(tmpdir(), 'icsc-raw-'));
  mkdirSync(raw, { recursive: true });
  const xml = curl(PAC_XML_URL, join(raw, 'pac_DSID_xml.xml'));
  const page = readFileSync(curl(RPI_PAGE_URL, join(raw, 'DataRPI.html')), 'utf8');
  const zipSection = page.slice(page.indexOf('Compressed Zip'));
  const id = (/\/Home\/GetDataFile\/(\d+)/.exec(zipSection) || [])[1];
  if (!id) throw new Error('RPI zip link not found on ' + RPI_PAGE_URL);
  const rpiUrl = `${BASE}/Home/GetDataFile/${id}`;
  const zipPath = curl(rpiUrl, join(raw, `rpi_${id}.zip`));
  const z = unzip(readFileSync(zipPath));
  const name = [...z.keys()].find((n) => /\.xlsx$/i.test(n));
  console.error(`raw files saved in ${raw}`);
  return { xml, xlsx: `${zipPath}!${name}`, xlsxBuf: name ? z.get(name)() : null, rpiUrl };
}

// ---------------------------------------------------------------------------------------------
// PAI (PAC XML)
// ---------------------------------------------------------------------------------------------
function parsePac(xmlText) {
  const generated = (/<dataroot[^>]*generated="([^"]+)"/.exec(xmlText) || [])[1] || null;
  const recs = [];
  for (const m of xmlText.matchAll(/<dataXML>([\s\S]*?)<\/dataXML>/g)) {
    const g = (k) => { const x = new RegExp(`<${k}>([\\s\\S]*?)</${k}>`).exec(m[1]); return x ? decodeXml(x[1]).trim() : ''; };
    recs.push({
      // <originalcount> = country plus city/area where a country has several duty stations
      dsid: g('dsid'), asofdate: g('asofdate'), label: g('originalcount').replace(/\s+\d+\/?$/, '').trim(), rawLabel: g('originalcount'),
      exch: g('exch'), index: g('Index'), multiplier: g('Multiplier'), group: g('DS_GROUP'), effDate: g('eff_date'), reason: g('reason'),
    });
  }
  const d = /^(\d{1,2})\/([A-Za-z]{3})\/(\d{4})$/.exec(recs[0]?.asofdate || '');
  if (!d) throw new Error('PAC XML: cannot read asofdate');
  return { generated, period: ym(d[3], MONTHS[d[2].toLowerCase()]), recs };
}

function paiObservations(pac) {
  const byLabel = new Map(pac.recs.map((r) => [norm(r.label), r]));
  const ny = byLabel.get(norm('USA, New York'));
  const obs = [];
  for (const [loc, m] of Object.entries(MAP)) {
    if (!m.pai) continue;
    const [label, geoMatch] = m.pai;
    const r = byLabel.get(norm(label));
    if (!r) { console.error(`PAI: label not found for ${loc}: ${label}`); continue; }
    obs.push({
      locationId: loc, sourceGeo: `${r.rawLabel} (dsid ${r.dsid})`, geoMatch,
      metric: 'icsc_pai', value: cleanNum(r.index), currency: null, unit: 'index',
      base: 'New York PAI = 100 at the post adjustment system base date (November 1997); divide by the New York PAI of the same month for a New York = 100 relativity',
      stat: 'index', referencePeriod: pac.period, n: null,
      range: { low: null, high: null, type: null },
      url: PAC_XML_URL, table: 'Post Adjustment Classification XML (pac_DSID_xml.xml)', page: null,
      notes: [
        `ICSC duty-station group ${r.group}; post adjustment multiplier ${r.multiplier} (eff. ${r.effDate}${r.reason ? ', reason ' + r.reason : ''}); UN operational rate of exchange ${r.exch} local currency per USD.`,
        ny ? `New York PAI same month: ${ny.index}.` : '',
        geoMatch === 'capital' ? 'Country-wide ICSC classification (not city-specific).' : '',
        geoMatch === 'country' ? 'Country-wide ICSC classification applied to a non-capital city; not city-specific.' : '',
        'PAI = full UN Professional-staff cost-of-living index incl. housing, out-of-area, pension and medical components and margin-management scaling; NOT a consumer-price (ex-rent) index.',
        pac.generated ? `File generated ${pac.generated}.` : '',
      ].filter(Boolean).join(' '),
    });
  }
  return obs;
}

// ---------------------------------------------------------------------------------------------
// RPI (xlsx)
// ---------------------------------------------------------------------------------------------
function parseRpi(rows) {
  const title = rows.flat().find((c) => typeof c === 'string' && /Index date\s*=/i.test(c)) || '';
  const t = /Index date\s*=\s*([A-Za-z]+)\s+(\d{4})/i.exec(title);
  if (!t) throw new Error('RPI xlsx: cannot read "Index date"');
  const period = ym(t[2], MONTHS[t[1].slice(0, 3).toLowerCase()]);
  const recs = [];
  for (const r of rows) {
    if (!r || !r[0] || !r[1]) continue;
    const total = r[4], exh = r[5];
    if (r[2] == null || (cleanNum(total) == null && !/n\/a/i.test(String(total)))) continue;
    const fn = /\s(\d)\s*$/.exec(String(r[0]));
    recs.push({
      country: String(r[0]).replace(/\s+\d\s*$/, '').replace(/\s+-\s+.*$/, '').trim(),
      station: String(r[1]).trim(), rate: cleanNum(r[2]), currencyName: r[3],
      total: cleanNum(total), exHousing: cleanNum(exh), footnote: fn ? +fn[1] : null,
    });
  }
  return { period, recs };
}

function rpiObservations(rpi, url) {
  const byStation = new Map(rpi.recs.map((r) => [norm(r.station), r]));
  const obs = [];
  for (const [loc, m] of Object.entries(MAP)) {
    if (!m.rpi) continue;
    const r = byStation.get(norm(m.rpi));
    if (!r) { console.error(`RPI: duty station not found for ${loc}: ${m.rpi}`); continue; }
    const common = {
      locationId: loc, sourceGeo: `${r.station} (${r.country})`, geoMatch: 'exact', currency: null, unit: 'index',
      base: 'New York = 100 (same index date)', stat: 'index', referencePeriod: rpi.period, n: null,
      range: { low: null, high: null, type: null }, url, table: 'Retail price indices relating to living expenditures of United Nations officials (xlsx in RPI zip)', page: null,
    };
    const notes = [
      `Rate used: ${r.rate} ${r.currencyName} per USD (rate relevant to cost-of-living indexes for international officials).`,
      r.footnote && RPI_FOOTNOTES[r.footnote] ? RPI_FOOTNOTES[r.footnote] : '',
      'Measures cost of living of UN international staff (UN-specific basket), not the general/local cost of living.',
    ].filter(Boolean).join(' ');
    obs.push({ ...common, metric: 'icsc_rpi', value: r.total, notes: 'Total index (incl. housing = rent, utilities, domestic service). ' + notes });
    obs.push({ ...common, metric: 'icsc_rpi_ex_housing', value: r.exHousing, notes: 'Excluding housing (rent, utilities and domestic service excluded). ' + notes });
  }
  return obs;
}

// ---------------------------------------------------------------------------------------------
// Spearman comparison with the Numbeo snapshot (stdout only)
// ---------------------------------------------------------------------------------------------
function ranks(a) {
  const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
  const r = new Array(a.length);
  for (let i = 0; i < idx.length;) {
    let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}
function pearson(x, y) {
  const n = x.length, mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxy / Math.sqrt(sxx * syy);
}
function compare(obs, snapshotPath) {
  const snap = JSON.parse(readFileSync(snapshotPath, 'utf8')).entries;
  const numbeo = {};
  for (const e of Object.values(snap)) {
    if (e.resolvedLocation?.matchStatus !== 'exact' || !e.indices) continue;
    numbeo[e.requestedLocationId] = { col: Number(e.indices.costOfLiving), colRent: Number(e.indices.costOfLivingPlusRent) };
  }
  const pick = (metric, geo) => Object.fromEntries(obs.filter((o) => o.metric === metric && o.value != null && geo.includes(o.geoMatch)).map((o) => [o.locationId, Number(o.value)]));
  const tests = [
    ['RPI ex-housing vs Numbeo costOfLiving (ex-rent)', pick('icsc_rpi_ex_housing', ['exact']), 'col'],
    ['RPI total vs Numbeo costOfLivingPlusRent', pick('icsc_rpi', ['exact']), 'colRent'],
    ['PAI (exact+capital) vs Numbeo costOfLiving (ex-rent)', pick('icsc_pai', ['exact', 'capital']), 'col'],
    ['PAI (exact+capital) vs Numbeo costOfLivingPlusRent', pick('icsc_pai', ['exact', 'capital']), 'colRent'],
  ];
  for (const [name, icsc, key] of tests) {
    // Numbeo values <= 0 are treated as missing (the snapshot holds e.g. costOfLiving "0" for one city).
    const ids = Object.keys(icsc).filter((k) => numbeo[k] && Number.isFinite(numbeo[k][key]) && numbeo[k][key] > 0);
    const x = ids.map((k) => icsc[k]), y = ids.map((k) => numbeo[k][key]);
    const rho = pearson(ranks(x), ranks(y));
    const rx = ranks(x), ry = ranks(y);
    const gaps = ids.map((k, i) => [k, rx[i] - ry[i]]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 8);
    console.log(`${name}: n=${ids.length}, Spearman rho=${rho.toFixed(3)}, Pearson r=${pearson(x, y).toFixed(3)}`);
    console.log(`   largest rank gaps (ICSC rank - Numbeo rank, 1 = cheapest): ${gaps.map(([k, g]) => `${k} ${g > 0 ? '+' : ''}${g}`).join(', ')}`);
  }
}

// ---------------------------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------------------------
const inp = locateInputs();
const obsAll = [];
const outputs = [];
if (inp.xml) {
  const pac = parsePac(readFileSync(inp.xml, 'utf8'));
  const obs = paiObservations(pac);
  obsAll.push(...obs);
  outputs.push({ sourceId: 'icsc-pai', period: pac.period, obs });
  console.error(`PAI ${pac.period}: ${pac.recs.length} ICSC duty stations; ${obs.length}/80 locations matched ` +
    `(exact ${obs.filter((o) => o.geoMatch === 'exact').length}, capital ${obs.filter((o) => o.geoMatch === 'capital').length}, country ${obs.filter((o) => o.geoMatch === 'country').length})`);
} else console.error('PAI: no PAC XML found');
if (inp.xlsxBuf) {
  const rpi = parseRpi(readXlsx(inp.xlsxBuf));
  const url = inp.rpiUrl || `${RPI_PAGE_URL} (Compressed Zip, index date ${rpi.period}; file ${inp.xlsx})`;
  const obs = rpiObservations(rpi, url);
  obsAll.push(...obs);
  outputs.push({ sourceId: 'icsc-rpi', period: rpi.period, obs });
  const locs = new Set(obs.filter((o) => o.value != null).map((o) => o.locationId));
  console.error(`RPI ${rpi.period}: ${rpi.recs.length} ICSC duty stations; ${new Set(obs.map((o) => o.locationId)).size}/80 locations matched exactly, ${locs.size} with values`);
} else console.error('RPI: no xlsx/zip found');

if (compareWith) {
  compare(obsAll, compareWith);
} else {
  if (!outDir) {
    console.error('\n--out-dir is required. ICSC terms of use do not allow redistribution (redistributionAllowed: false),');
    console.error('so normalized output must not go to src/data/market/sources/ (contract rule 5).');
    process.exit(2);
  }
  const abs = resolve(outDir);
  const rel = relative(join(ROOT, 'src', 'data', 'market', 'sources'), abs);
  if (!LICENCE.redistributionAllowed && (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)))) {
    console.error(`Refusing to write into ${abs}: ICSC redistributionAllowed=false (contract rule 5).`);
    process.exit(2);
  }
  for (const o of outputs) {
    const dir = join(abs, o.sourceId);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${o.period}.json`);
    writeFileSync(file, JSON.stringify({
      sourceId: o.sourceId, retrievedAt, script: SCRIPT,
      licence: { redistributionAllowed: LICENCE.redistributionAllowed, terms: LICENCE.termsUrl, quote: LICENCE.quote },
      observations: o.obs,
    }, null, 2) + '\n');
    console.error(`wrote ${file} (${o.obs.length} observations)`);
  }
}
