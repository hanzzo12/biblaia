// @ts-check
/**
 * ოფლაინ (file:// / გადმოსაწერი HTML) ბაზრის მონაცემი — იგივე `buildMarketData`, რასაც Worker იყენებს (src/providers/market-db.js).
 * ცოცხალი საიტის გაყინული პასუხი (market-live-snapshot.json, scripts/import-live-market.mjs) აქ Worker-ის KV ფენის როლს ასრულებს:
 * `numbeoLayerOf` შლის შერწყმის არტეფაქტებს და ხელახლა აეწყობა ოფიციალურ ბაზასთან (runtime.json) — ონლაინისა და ოფლაინის
 * შედეგი ერთნაირია (tests/providers/market-db.test.js).
 */
import { buildMarketData, numbeoLayerOf, METHODOLOGY } from './market-db.js';
import { capitalFor } from './resolve.js';
import { validateMarketData } from './market-contract.js';

/**
 * @param {{ liveSnapshot?: any, userSnapshot?: any, apifySnapshot?: any, runtime?: any, methodology?: any, now?: () => number }} deps
 * @returns {(locationId: string, currency: 'EUR'|'USD') => any|null}
 */
export function createOfflineMarket(deps) {
  const userSnapshotDate = deps.userSnapshot?.source?.retrievedAt ?? null;
  const layer = (/** @type {string} */ loc, /** @type {string} */ cur) => {
    const e = deps.liveSnapshot?.entries?.[`${loc}|${cur}`];
    return e && validateMarketData(e).ok ? numbeoLayerOf(e, { userSnapshotDate }) : null;
  };
  return (locationId, currency) => {
    const cap = capitalFor(locationId);
    const md = buildMarketData({
      locationId, currency, primary: layer(locationId, currency), capitalPrimary: cap ? layer(cap.locationId, currency) : null,
      userSnapshot: deps.userSnapshot ?? null, apifySnapshot: deps.apifySnapshot ?? null, runtime: deps.runtime ?? null,
      methodology: deps.methodology ?? METHODOLOGY, now: deps.now ? deps.now() : null,
    });
    return md && validateMarketData(md).ok ? md : null;
  };
}
