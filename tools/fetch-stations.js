#!/usr/bin/env node
/* 地铁食单 · 站点 800m 美食抓取（多 key 轮转，撞 121 自动换 key）
   用法：node tools/fetch-stations.js 黄厂 郎辛庄 ...
   读：data/line7_stations.json（站名→{lat,lng}）；../../.workbuddy/keys.json（key 池，不进仓库）
   写：data/raw/<站名>.json（POI 数组）
   额度：每个站最多 10 页 × 20 条 = 200 条上限；~8–10 次调用/站 */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const keysFile = path.join(root, '..', '.workbuddy', 'keys.json');
const onlyArg = (process.argv.find(x => x.indexOf('--only=') === 0) || '').slice(7);
const keys = Object.values(JSON.parse(fs.readFileSync(keysFile, 'utf8')))
  .filter(x => x.key && (!onlyArg || x.owner === onlyArg));
if (!keys.length) { console.error('没有匹配的 key：--only=' + onlyArg); process.exit(2); }
const stations = JSON.parse(fs.readFileSync(path.join(root, 'data', 'line7_stations.json'), 'utf8'));
const allFile = path.join(root, 'data', 'all-stations.json');
if (fs.existsSync(allFile)) {
  const all = JSON.parse(fs.readFileSync(allFile, 'utf8'));
  Object.keys(all).forEach(l => Object.keys(all[l]).forEach(n => { if (!stations[n]) stations[n] = all[l][n]; }));
}
const names = process.argv.slice(2).filter(x => x[0] !== '-');
if (!names.length) { console.error('用法：node tools/fetch-stations.js 站名…'); process.exit(2); }

const usage = {}; keys.forEach(k => usage[k.owner] = 0);
let ki = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function call(url) {
  for (let attempt = 0; attempt < keys.length + 1; attempt++) {
    const k = keys[ki % keys.length];
    const u = url + '&key=' + k.key;
    let j;
    try { j = await (await fetch(u)).json(); } catch (e) { j = {status: -1, message: String(e)}; }
    usage[k.owner]++;
    if (j.status === 0) { ki++; return j; }
    if (j.status === 121) { console.log(`  [额度] ${k.owner} 撞 121，换下一把 key`); ki++; continue; }
    throw new Error(`status ${j.status}: ${j.message}`);
  }
  throw new Error('ALL_KEYS_EXHAUSTED');
}

async function fetchStation(name) {
  const outFile = path.join(root, 'data', 'raw', name + '.json');
  if (fs.existsSync(outFile) && process.argv.indexOf('--force') < 0) { console.log(name + ': 已有原始文件，跳过'); return 0; }
  const c = stations[name];
  if (!c) throw new Error('没有坐标：' + name);
  const out = [], seen = new Set();
  let calls = 0, total = 0;
  for (let page = 1; page <= 12; page++) {
    const url = 'https://apis.map.qq.com/ws/place/v1/search?' + new URLSearchParams({
      keyword: '美食',
      boundary: `nearby(${c.lat},${c.lng},800,1)`,
      page_size: '20', page_index: String(page)
    }).toString();
    const j = await call(url);
    calls++;
    total = j.count || 0;
    const d = j.data || [];
    for (const p of d) {
      const id = p.id || (p.title + '|' + p.location.lat + ',' + p.location.lng);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(p);
    }
    await sleep(160);
    if (d.length < 20 || out.length >= total) break;
  }
  fs.writeFileSync(outFile, JSON.stringify(out));
  console.log(`${name}: 取到 ${out.length} 条（接口 count=${total}，调用 ${calls} 次）`);
  return out.length;
}

(async () => {
  for (const n of names) {
    try { await fetchStation(n); }
    catch (e) {
      console.log(`${n}: 失败 — ${e.message}`);
      if (e.message === 'ALL_KEYS_EXHAUSTED') { console.log('额度耗尽，本批停止，未跑站记入待跑清单'); break; }
    }
  }
  console.log('本批各 key 调用：' + JSON.stringify(usage));
  // 记录累计用量（当天）
  const d0 = new Date();
  const day = d0.getFullYear() + '-' + String(d0.getMonth() + 1).padStart(2, '0') + '-' + String(d0.getDate()).padStart(2, '0');
  const logFile = path.join(root, '..', '.workbuddy', 'usage-' + day + '.json');
  let log = fs.existsSync(logFile) ? JSON.parse(fs.readFileSync(logFile, 'utf8')) : {};
  Object.keys(usage).forEach(o => log[o] = (log[o] || 0) + usage[o]);
  fs.writeFileSync(logFile, JSON.stringify(log, null, 1));
  console.log('今日累计：' + JSON.stringify(log) + ' → ' + logFile);
})();
