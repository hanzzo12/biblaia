#!/usr/bin/env node
// Exchange rates for the market-data base (contract: docs/market-data/contract.md).
//
//  1. ECB euro foreign exchange reference rates (ECB Data Portal, dataset EXR):
//     daily (D.<CUR>.EUR.SP00.A, last observation) and monthly averages
//     (M.<CUR>.EUR.SP00.A, last 13 months) for USD and every local currency of
//     the calculator's locations that the ECB publishes.
//     -> src/data/market/sources/ecb-exr/<date>.json
//  2. For local currencies the ECB does not publish: the issuing central bank's
//     own official rate against the euro, where it is openly available as a
//     plain file/API (no scraping behind bot protection).
//     -> <raw-dir>/central-bank-fx/<date>.json by default (licence "unclear", contract
//        rule 5); written to src/data/market/sources/central-bank-fx/ only with --include-unclear.
//
// Usage:
//   (add --include-unclear to write the central-bank file into the repo)
//   node scripts/market/fetch-fx.mjs [--date YYYY-MM-DD] [--months 40] [--raw-dir DIR] [--out-dir DIR]
//   node scripts/market/fetch-fx.mjs --from-dir DIR      # re-normalise saved raw files
//
// Downloads use `curl` (honours the HTTPS proxy settings of the environment).
// Values are kept exactly as published (string form); nothing is estimated.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (name, def = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const today = opt('--date', new Date().toISOString().slice(0, 10));
const MONTHS = Number(opt('--months', '13')); // თვიური საშუალოების რაოდენობა (ქირის კვლევის თვის კურსისთვის საჭიროა ≥ 30)
const fromDir = opt('--from-dir');
const rawDir = fromDir || opt('--raw-dir') || mkdtempSync(join(tmpdir(), 'fx-raw-'));
const outDir = opt('--out-dir', join(ROOT, 'src', 'data', 'market', 'sources'));
const SCRIPT = 'scripts/market/fetch-fx.mjs';

// Country -> ISO 4217 local currency for the calculator's countries.
// BG adopted the euro on 2026-01-01; HR on 2023-01-01; VA uses EUR.
const COUNTRY_CURRENCY = {
  AT: 'EUR', BE: 'EUR', BG: 'EUR', DE: 'EUR', DK: 'DKK', GB: 'GBP', FR: 'EUR', ES: 'EUR', EE: 'EUR',
  TR: 'TRY', IE: 'EUR', IT: 'EUR', CY: 'EUR', LV: 'EUR', LT: 'EUR', MD: 'MDL', NL: 'EUR', NO: 'NOK',
  PL: 'PLN', PT: 'EUR', RO: 'RON', GR: 'EUR', SK: 'EUR', SI: 'EUR', HU: 'HUF', SE: 'SEK', CH: 'CHF',
  CZ: 'CZK', VA: 'EUR', FI: 'EUR', HR: 'EUR', AU: 'AUD', AR: 'ARS', AZ: 'AZN', US: 'USD', BY: 'BYN',
  BR: 'BRL', EG: 'EGP', TM: 'TMT', JP: 'JPY', JO: 'JOD', IL: 'ILS', IN: 'INR', ID: 'IDR', IR: 'IRR',
  QA: 'QAR', CA: 'CAD', KR: 'KRW', MY: 'MYR', MX: 'MXN', RU: 'RUB', ZA: 'ZAR', AM: 'AMD', SA: 'SAR',
  UZ: 'UZS', UA: 'UAH', KW: 'KWD', KZ: 'KZT', CN: 'CNY', CU: 'CUP', ET: 'ETB', AE: 'AED', VN: 'VND',
};

// Central-bank sources for currencies the ECB does not publish (or no longer publishes).
// `fetch: false` = official source identified, but not openly machine-readable from here
// (blocked by bot protection / unreachable / JS-only) -> recorded, value null.
const CB = {
  GEL: { bank: 'National Bank of Georgia', file: 'nbg.json', url: 'https://nbg.gov.ge/gw/api/ct/monetarypolicy/currencies/en/json/' },
  RUB: { bank: 'Bank of Russia', file: 'cbr.xml', url: 'https://www.cbr.ru/scripts/XML_daily_eng.asp' },
  UAH: { bank: 'National Bank of Ukraine', file: 'nbu.json', url: 'https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json' },
  UZS: { bank: 'Central Bank of the Republic of Uzbekistan', file: 'cbu.json', url: 'https://cbu.uz/en/arkhiv-kursov-valyut/json/' },
  BYN: { bank: 'National Bank of the Republic of Belarus', file: 'nbrb.json', url: 'https://api.nbrb.by/exrates/rates?periodicity=0' },
  MDL: { bank: 'National Bank of Moldova', file: 'bnm.xml', url: 'https://www.bnm.md/en/official_exchange_rates?get_xml=1&date={DMY}' },
  AZN: { bank: 'Central Bank of the Republic of Azerbaijan', file: 'cbar.xml', url: 'https://www.cbar.az/currencies/{DMY}.xml' },
  KZT: { bank: 'National Bank of Kazakhstan', file: 'nbk.xml', url: 'https://nationalbank.kz/rss/get_rates.cfm?fdate={DMY}' },
  AMD: { bank: 'Central Bank of Armenia', file: 'cba.xml', url: 'https://api.cba.am/exchangerates.asmx', soap: 'ExchangeRatesLatest' },
  ARS: { bank: 'Banco Central de la República Argentina', file: 'bcra.json', url: 'https://api.bcra.gob.ar/estadisticascambiarias/v1.0/Cotizaciones' },
  TMT: { bank: 'Central Bank of Turkmenistan', file: 'cbt.html', url: 'https://www.cbt.tm/kurs/kurs_today_en.html' },
  EGP: { bank: 'Central Bank of Egypt', fetch: false, url: 'https://www.cbe.org.eg/en/economic-research/statistics/cbe-exchange-rates', why: 'Request rejected by the site firewall (HTTP 200 "Request Rejected" page) on 2026-12-02.' },
  IRR: { bank: 'Central Bank of the Islamic Republic of Iran', fetch: false, url: 'https://www.cbi.ir/exrates/rates_en.aspx', why: 'Host not reachable from the build environment (connection failed) on 2026-12-02.' },
  QAR: { bank: 'Qatar Central Bank', fetch: false, url: 'https://www.qcb.gov.qa/en/Pages/default.aspx', why: 'Host not reachable (connection failed) on 2026-12-02. QAR is pegged to USD.' },
  SAR: { bank: 'Saudi Central Bank (SAMA)', fetch: false, url: 'https://www.sama.gov.sa/en-US/Pages/default.aspx', why: 'Exchange-rate widget is filled by JavaScript; no open file found. SAR is pegged to USD.' },
  AED: { bank: 'Central Bank of the UAE', fetch: false, url: 'https://www.centralbank.ae/en/forex-eibor/exchange-rates/', why: 'Cloudflare JavaScript challenge (HTTP 403) on 2026-12-02; not circumvented. AED is pegged to USD.' },
  KWD: { bank: 'Central Bank of Kuwait', fetch: false, url: 'https://www.cbk.gov.kw/en/statistics-and-publication/key-indicators/exchange-rates', why: 'Exchange-rate page URL returned 404 on 2026-12-02; open file not located.' },
  JOD: { bank: 'Central Bank of Jordan', fetch: false, url: 'https://www.cbj.gov.jo/', why: 'Exchange-rate page not located as an open file (404) on 2026-12-02. JOD is pegged to USD.' },
  CUP: { bank: 'Banco Central de Cuba', fetch: false, url: 'https://www.bc.gob.cu/tasas-de-cambio', why: 'Host not reachable (connection failed) on 2026-12-02.' },
  ETB: { bank: 'National Bank of Ethiopia', fetch: false, url: 'https://nbe.gov.et/exchange/indicatives-rates/', why: 'Rate table is loaded by JavaScript; values not present in the page HTML on 2026-12-02.' },
  VND: { bank: 'State Bank of Vietnam', fetch: false, url: 'https://www.sbv.gov.vn/TyGia/faces/TyGiaTrungTam.jspx', why: 'HTTP 403 (web application firewall) on 2026-12-02; not circumvented.' },
};

const ECB_BASE = 'https://data-api.ecb.europa.eu/service/data/EXR';
const dmy = today.split('-').reverse().join('.');

function curl(url, file, extra = []) {
  const dest = join(rawDir, file);
  execFileSync('curl', ['-sS', '-L', '--fail', '--max-time', '60', '-A', 'biblaia-market-data/1.0 (open-data research)', ...extra, '-o', dest, url], { stdio: ['ignore', 'ignore', 'inherit'] });
  return dest;
}
const readRaw = (file) => (existsSync(join(rawDir, file)) ? readFileSync(join(rawDir, file), 'utf8') : null);

function download(ecbCurrencies) {
  mkdirSync(rawDir, { recursive: true });
  const list = ecbCurrencies.join('+');
  curl(`${ECB_BASE}/D.${list}.EUR.SP00.A?lastNObservations=1&format=jsondata`, 'ecb-daily.json');
  curl(`${ECB_BASE}/M.${list}.EUR.SP00.A?lastNObservations=${MONTHS}&format=jsondata`, 'ecb-monthly.json');
  for (const [cur, s] of Object.entries(CB)) {
    if (s.fetch === false) continue;
    const url = s.url.replace('{DMY}', dmy);
    try {
      if (s.soap) {
        const body = `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${s.soap} xmlns="http://www.cba.am/" /></soap:Body></soap:Envelope>`;
        curl(url, s.file, ['-X', 'POST', '-H', 'Content-Type: text/xml; charset=utf-8', '-H', `SOAPAction: "http://www.cba.am/${s.soap}"`, '--data', body]);
      } else curl(url, s.file);
    } catch (e) {
      console.warn(`! ${cur}: download failed (${url})`);
    }
  }
  writeFileSync(join(rawDir, 'meta.json'), JSON.stringify({ downloadedAt: today, dmy }, null, 2));
}

// --- ECB SDMX-JSON parsing -----------------------------------------------------
function parseEcb(json) {
  const s = json.structure.dimensions.series;
  const curDim = s.findIndex((d) => d.id === 'CURRENCY');
  const curVals = s[curDim].values.map((v) => v.id);
  const times = json.structure.dimensions.observation[0].values.map((v) => v.id);
  const out = [];
  for (const [key, ser] of Object.entries(json.dataSets[0].series)) {
    const cur = curVals[+key.split(':')[curDim]];
    for (const [ti, o] of Object.entries(ser.observations)) {
      if (o[0] == null) continue;
      // strip binary floating-point noise from averaged series (e.g. 1.7771700000000004)
      out.push({ cur, period: times[+ti], value: String(Number(Number(o[0]).toPrecision(12))) });
    }
  }
  return out;
}

const obs = (o) => ({
  locationId: null, sourceGeo: null, geoMatch: null,
  metric: null, value: null, currency: null, unit: 'rate', stat: 'price',
  referencePeriod: null, n: null, range: { low: null, high: null, type: null },
  url: null, table: null, page: null, notes: '', ...o,
});

function locationsByCurrency() {
  const d = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'normative-data.json'), 'utf8'));
  const ids = [...new Set(d.missions.map((m) => m.locationId).filter(Boolean))];
  const byCur = {};
  for (const id of ids) {
    const cur = COUNTRY_CURRENCY[id.slice(0, 2)];
    if (!cur) throw new Error(`no currency mapping for ${id}`);
    (byCur[cur] ||= []).push(id);
  }
  return byCur;
}

function main() {
  const byCur = locationsByCurrency();
  const needed = Object.keys(byCur).filter((c) => c !== 'EUR');
  if (!needed.includes('USD')) needed.push('USD'); // funding currency
  const ECB_PUBLISHED = ['USD', 'JPY', 'CZK', 'DKK', 'GBP', 'HUF', 'PLN', 'RON', 'SEK', 'CHF', 'ISK', 'NOK', 'TRY',
    'AUD', 'BRL', 'CAD', 'CNY', 'HKD', 'IDR', 'ILS', 'INR', 'KRW', 'MXN', 'MYR', 'NZD', 'PHP', 'SGD', 'THB', 'ZAR'];
  const ecbCurs = needed.filter((c) => ECB_PUBLISHED.includes(c)).sort();
  const nonEcb = needed.filter((c) => !ECB_PUBLISHED.includes(c)).sort();
  if (!fromDir) download(ecbCurs);

  const list = ecbCurs.join('+');
  const urlD = `${ECB_BASE}/D.${list}.EUR.SP00.A?lastNObservations=1&format=jsondata`;
  const urlM = `${ECB_BASE}/M.${list}.EUR.SP00.A?lastNObservations=${MONTHS}&format=jsondata`;
  const ecb = [];
  const note = (cur) => `${cur} per 1 EUR. Applies to: ${(byCur[cur] || ['(funding currency)']).join(', ')}.`;
  for (const r of parseEcb(JSON.parse(readRaw('ecb-daily.json')))) {
    ecb.push(obs({ metric: `fx_${r.cur}_per_EUR`, value: r.value, currency: r.cur, stat: 'price', referencePeriod: r.period,
      url: urlD.replace(list, r.cur), table: `EXR D.${r.cur}.EUR.SP00.A`, notes: `ECB euro reference rate (daily, ~16:00 CET). ${note(r.cur)}` }));
  }
  for (const r of parseEcb(JSON.parse(readRaw('ecb-monthly.json')))) {
    ecb.push(obs({ metric: `fx_${r.cur}_per_EUR`, value: r.value, currency: r.cur, stat: 'average', referencePeriod: r.period,
      url: urlM.replace(list, r.cur), table: `EXR M.${r.cur}.EUR.SP00.A`, notes: `ECB monthly average of daily reference rates. ${note(r.cur)}` }));
  }
  ecb.sort((a, b) => a.metric.localeCompare(b.metric) || a.stat.localeCompare(b.stat) || a.referencePeriod.localeCompare(b.referencePeriod));

  // --- central banks ---------------------------------------------------------
  const cb = [];
  const add = (cur, value, period, extraNote = '') => {
    const s = CB[cur];
    cb.push(obs({ metric: `fx_${cur}_per_EUR`, value, currency: cur, stat: 'price', referencePeriod: period,
      url: s.url.replace('{DMY}', dmy), table: s.bank,
      notes: `${s.bank} official rate, ${cur} per 1 EUR${value == null ? ' — NOT OBTAINED: ' + (s.why || 'download/parse failed') : ''}. ${extraNote}${byCur[cur] ? 'Applies to: ' + byCur[cur].join(', ') + '.' : 'Georgian lari (calculator home currency).'}`.replace(/\s+/g, ' ').trim() }));
  };
  const dmyToIso = (s) => s.split('.').reverse().join('-');
  const handlers = {
    GEL: (t) => { const j = JSON.parse(t)[0]; const e = j.currencies.find((c) => c.code === 'EUR'); return [String(e.rate / e.quantity), j.date.slice(0, 10), 'Valid from date as published (validFromDate).']; },
    RUB: (t) => { const d = t.match(/ValCurs Date="([\d.]+)"/)[1]; const m = t.match(/<CharCode>EUR<\/CharCode>.*?<VunitRate>([\d,E+-]+)<\/VunitRate>/s); return [m[1].replace(',', '.'), dmyToIso(d), 'Rate set by the Bank of Russia for the date shown.']; },
    UAH: (t) => { const e = JSON.parse(t).find((x) => x.cc === 'EUR'); return [String(e.rate), dmyToIso(e.exchangedate), '']; },
    UZS: (t) => { const e = JSON.parse(t).find((x) => x.Ccy === 'EUR'); if (e.Nominal !== '1') throw new Error('nominal'); return [e.Rate, dmyToIso(e.Date), '']; },
    BYN: (t) => { const e = JSON.parse(t).find((x) => x.Cur_Abbreviation === 'EUR'); if (e.Cur_Scale !== 1) throw new Error('scale'); return [String(e.Cur_OfficialRate), e.Date.slice(0, 10), '']; },
    MDL: (t) => { const d = t.match(/ValCurs Date="([\d.]+)"/)[1]; const m = t.match(/<CharCode>EUR<\/CharCode>\s*<Nominal>1<\/Nominal>.*?<Value>([\d.]+)<\/Value>/s); return [m[1], dmyToIso(d), '']; },
    AZN: (t) => { const d = t.match(/ValCurs Date="([\d.]+)"/)[1]; const m = t.match(/Code="EUR">\s*<Nominal>1<\/Nominal>.*?<Value>([\d.]+)<\/Value>/s); return [m[1], dmyToIso(d), '']; },
    KZT: (t) => { const d = t.match(/<date>([\d.]+)<\/date>/)[1]; const m = t.match(/<title>EUR<\/title>\s*<description>([\d.]+)<\/description>\s*<quant>1<\/quant>/); return [m[1], dmyToIso(d), '']; },
    AMD: (t) => { const d = t.match(/<CurrentDate>(\d{4}-\d\d-\d\d)/)[1]; const m = t.match(/<ISO>EUR<\/ISO><Amount>1<\/Amount><Rate>([\d.]+)<\/Rate>/); return [m[1], d, 'SOAP method ExchangeRatesLatest.']; },
    ARS: (t) => { const j = JSON.parse(t).results; const e = j.detalle.find((x) => x.codigoMoneda === 'EUR'); return [String(e.tipoCotizacion), j.fecha, 'BCRA "tipoCotizacion" (ARS per unit), API Estadísticas Cambiarias v1.0.']; },
    TMT: (t) => {
      const txt = t.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
      const date = new Date(`${txt.match(/valid (\w+ \d{1,2}, \d{4})/)[1]} UTC`).toISOString().slice(0, 10);
      const m = txt.match(/EURO \/ USD DOLLAR ([\d,]+) ([\d,]+)/);
      return [m[2].replace(',', '.'), date, `Row "EURO / USD DOLLAR" (EUR/USD ${m[1]}), manat column.`];
    },
  };
  for (const cur of [...nonEcb, 'GEL'].sort()) {
    const s = CB[cur];
    if (!s) { console.warn(`! ${cur}: no central-bank source configured`); continue; }
    if (s.fetch === false) { add(cur, null, null); continue; }
    const t = readRaw(s.file);
    try {
      if (!t) throw new Error('raw file missing');
      const [v, p, n] = handlers[cur](t);
      if (!/^\d+(\.\d+)?(E-?\d+)?$/.test(v)) throw new Error(`bad value ${v}`);
      add(cur, v, p, n ? n + ' ' : '');
    } catch (e) {
      console.warn(`! ${cur}: ${e.message}`);
      add(cur, null, null);
    }
  }

  const write = (sourceId, observations, base = outDir) => {
    const dir = join(base, sourceId);
    mkdirSync(dir, { recursive: true });
    const f = join(dir, `${today}.json`);
    writeFileSync(f, JSON.stringify({ sourceId, retrievedAt: today, script: SCRIPT, observations }, null, 2) + '\n');
    console.log(`wrote ${f} (${observations.length} observations, ${observations.filter((o) => o.value != null).length} with value)`);
  };
  write('ecb-exr', ecb);
  // Central-bank reuse terms were not verified individually (redistributionAllowed: "unclear"),
  // so per contract rule 5 this file is NOT written into the public repo unless the lead
  // decides so (--include-unclear). By default it goes next to the raw files.
  write('central-bank-fx', cb, args.includes('--include-unclear') ? outDir : rawDir);
  const daily = new Map(ecb.filter((o) => o.stat === 'price').map((o) => [o.currency, o.referencePeriod]));
  for (const c of ecbCurs) if (!daily.has(c)) console.warn(`! ECB: no daily value for ${c}`);
  console.log(`raw files in ${rawDir}`);
}

main();
