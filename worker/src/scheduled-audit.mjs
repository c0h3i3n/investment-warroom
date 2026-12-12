import '../../js/config.js';
import {auditScope, collectData} from '../../scripts/lib/collect-audit.mjs';
import {inspectData, makeReport} from '../../scripts/lib/data-consistency.mjs';

const config = globalThis.WarroomConfig;
const scope = auditScope(config);
const key = 'market:audit:v1';

// The private binding makes the same requests as the GitHub audit, even if Pages is down.
export async function runAudit(env, fetchOfficial = fetch) {
  const previous = await env.MARKET_CACHE.get(key, {type:'json'});
  // Leave room for the previous-report read and the final write even on retries.
  let requests=0;
  const request = (url, options) => {
    if (++requests>47) throw Object.assign(new Error('Audit request budget reached'),{retryable:false});
    if (url.startsWith(config.MARKET_API + '/')) return env.MARKET.fetch(url, options);
    return fetchOfficial(url, options);
  };
  const data = await collectData(config.MARKET_API, scope, request);
  const now = Date.now();
  if (Date.parse(previous?.checkedAt) >= now) return;
  const report = makeReport(inspectData(data, now), scope, previous, now);
  await env.MARKET_CACHE.put(key, JSON.stringify(report), {expirationTtl:86400});
  console.log('Data audit', report.checkedAt, report.counts);
  return report;
}

export default {
  async scheduled(controller, env) {
    await runAudit(env);
  },
};
