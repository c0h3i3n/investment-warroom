import fs from 'node:fs/promises';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import {inspectData,makeReport} from './lib/data-consistency.mjs';
import {auditScope,collectData,volumeSymbols} from './lib/collect-audit.mjs';
export {collectData,readJson} from './lib/collect-audit.mjs';

const reportFile=new URL('../data/audit.json',import.meta.url);

export function auditNeedsRecovery(report,now=Date.now()) {
  const checkedAt=Date.parse(report?.checkedAt);
  const expiresAt=Date.parse(report?.expiresAt);
  return report?.schemaVersion!==1||!Number.isFinite(checkedAt)||checkedAt>now
    ||now-checkedAt>=30*60000||!(expiresAt>now)
    ||!Array.isArray(report.checks)
    ||!volumeSymbols.every(symbol=>report.checks.some(check=>check?.id===`volume:${symbol}`));
}

async function main() {
  const previous=await fs.readFile(reportFile,'utf8').then(JSON.parse).catch(()=>null);
  if (process.argv.includes('--recover-if-stale')&&!auditNeedsRecovery(previous)) {
    console.log(`Recent report already published at ${previous.checkedAt}; skipping recovery.`);
    return;
  }
  const context=vm.createContext({});
  vm.runInContext(await fs.readFile(new URL('../js/config.js',import.meta.url),'utf8'),context);
  const config=vm.runInContext('CONFIG',context);
  const scope=auditScope(config);
  const data=await collectData(config.MARKET_API.replace(/\/$/,''),scope);
  const now=Date.now(),report=makeReport(inspectData(data,now),scope,previous,now);
  await fs.writeFile(reportFile,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({status:report.status,checkedAt:report.checkedAt,counts:report.counts}));
  for(const c of report.checks.filter(c=>['pending','warning'].includes(c.status))) console.log(`${c.status}: ${c.id}: ${c.message}`);
  if(process.env.GITHUB_STEP_SUMMARY) {
    const summary=`資料一致性巡檢：${report.status}\n\n查核時間：${report.checkedAt}\n\n通過 ${report.counts.pass}／未比對 ${report.counts.skip}／待確認 ${report.counts.pending}／持續異常 ${report.counts.warning}\n`;
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,summary);
  }
  // Publish every result, including failures. The workflow flags confirmed issues AFTER publishing.
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) await main();
