#!/usr/bin/env node
/* 地铁食单 · 全路网站点坐标抓取（按线路一次搜全线，尽量省调用）
   用法：node tools/fetch-network.js 2号线 3号线…（不传=除7号线外全部）
   读：data/bjsubway-lines.json（官网线路→站序）；../../.workbuddy/keys.json（两把 key）
   写：data/all-stations.json = { "线路": { "站名": {lat,lng} } }
       data/station-miss.json = 没找到坐标的站（后续可逐站补搜） */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const keys = Object.values(JSON.parse(fs.readFileSync(path.join(root, '..', '.workbuddy', 'keys.json'), 'utf8'))).filter(x => x.key);
const lines = JSON.parse(fs.readFileSync(path.join(root, 'data', 'bjsubway-lines.json'), 'utf8'));
const day = new Date().toISOString().slice(0, 10);
const logFile = path.join(root, '..', '.workbuddy', 'usage-' + day + '.json');
const usage = fs.existsSync(logFile) ? JSON.parse(fs.readFileSync(logFile, 'utf8')) : {};
let ki = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function searchKeyword(line) {
  if (line.indexOf('S1') === 0) return 'S1号线';
  if (line.indexOf('T1') >= 0) return '亦庄T1线';
  if (line.indexOf('机场线') >= 0) return line;
  if (line.indexOf('西郊线') >= 0) return '西郊线';
  if (line.indexOf('燕房线') >= 0) return '燕房线';
  return /^\d+/.test(line) ? '地铁' + line.match(/^\d+/)[0] + '号线' : '地铁' + line;
}
function cleanName(t) {
  return String(t || '').replace(/\[地铁站\].*$/, '').replace(/\[.*?\]/g, '').replace(/[（(][^）)]*[）)]/g, '').trim();
}
async function call(url) {
  for (let a = 0; a < keys.length + 1; a++) {
    const k = keys[ki % keys.length];
    let j;
    try { j = await (await fetch(url + '&key=' + k.key)).json(); } catch (e) { j = {status: -1, message: String(e)}; }
    usage[k.owner] = (usage[k.owner] || 0) + 1;
    if (j.status === 0) { ki++; return j; }
    if (j.status === 121) { console.log(`  [额度] ${k.owner} 撞 121，换 key`); ki++; continue; }
    throw new Error('status ' + j.status + ': ' + j.message);
  }
  throw new Error('所有 key 今日额度用尽');
}

async function fetchLine(line) {
  const kw = searchKeyword(line);
  const found = {}, raw = [];
  for (let page = 1; page <= 4; page++) {
    const url = 'https://apis.map.qq.com/ws/place/v1/search?' + new URLSearchParams({
      keyword: kw, boundary: 'region(北京市,0)', page_size: '20', page_index: String(page)
    }).toString();
    const j = await call(url);
    const d = j.data || [];
    for (const p of d) {
      if (String(p.title || '').indexOf('[地铁站]') < 0) continue;
      if (String(p.address || '').indexOf(kw.replace(/^地铁/, '')) < 0 &&
          String(p.title || '').indexOf(kw.replace(/^地铁/, '')) < 0) continue;
      if (!p.location) continue;
      raw.push(p);
      const n = cleanName(p.title);
      if (n && !found[n]) found[n] = {lat: p.location.lat, lng: p.location.lng};
    }
    await sleep(150);
    /* 命中全部官方站名就收手，省调用；否则看是否翻完 */
    if (lines[line].every(n => found[n] || found[n + '站'] || Object.keys(found).some(k => k.indexOf(n) === 0))) break;
    if (d.length < 20 || raw.length >= (j.count || 0)) break;
  }
  const official = lines[line];
  const out = {}, miss = [];
  official.forEach(n => {
    const hit = found[n] || found[n + '站'] || raw.find(p => cleanName(p.title).indexOf(n) === 0);
    if (hit && hit.location) out[n] = {lat: hit.location.lat, lng: hit.location.lng};
    else if (hit) out[n] = hit;
    else miss.push(n);
  });
  console.log(`${line}（${kw}）：${Object.keys(out).length}/${official.length} 站命中${miss.length ? '，缺 ' + miss.join('、') : ''}`);
  return {out, miss};
}

(async () => {
  const args = process.argv.slice(2);
  const list = args.length ? args : Object.keys(lines).filter(l => l[0] !== '_' && l !== '7号线');
  const file = path.join(root, 'data', 'all-stations.json');
  const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  /* 7 号线先用已核验坐标补齐 */
  const l7 = JSON.parse(fs.readFileSync(path.join(root, 'data', 'line7_stations.json'), 'utf8'));
  all['7号线'] = Object.fromEntries(Object.keys(l7).map(n => [n, {lat: l7[n].lat, lng: l7[n].lng}]));
  const mf = path.join(root, 'data', 'station-miss.json');
  const missAll = fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, 'utf8')) : {};
  let callsBefore = Object.values(usage).reduce((a, b) => a + b, 0);
  for (const l of list) {
    try { const r = await fetchLine(l); all[l] = Object.assign(all[l] || {}, r.out); if (r.miss.length) missAll[l] = r.miss; }
    catch (e) { console.log(`${l}: 失败 — ${e.message}`); }
  }
  /* 逐站补缺：对每条线还缺的官方站名，逐站精确搜一次（只调用需要的次数） */
  const missNames = uniq(Object.keys(lines).filter(l => l[0] !== '_').flatMap(l => (missAll[l] || []).filter(n => !all[l][n])));
  if (missNames.length) {
    console.log('\n逐站补缺 ' + missNames.length + ' 个站名…');
    for (const n of missNames) {
      try {
        const url = 'https://apis.map.qq.com/ws/place/v1/search?' + new URLSearchParams({keyword: n, boundary: 'region(北京市,0)', page_size: '20', page_index: '1'}).toString();
        const j = await call(url);
        const hit = (j.data || []).find(p => String(p.title || '').indexOf('[地铁站]') >= 0 && cleanName(p.title) === n && p.location);
        if (hit) {
          Object.keys(lines).forEach(l => { if (missAll[l] && missAll[l].indexOf(n) >= 0) { all[l][n] = {lat: hit.location.lat, lng: hit.location.lng}; delete missAll[l][missAll[l].indexOf(n)]; } });
          console.log('  ✓ ' + n + ' ' + hit.location.lat + ',' + hit.location.lng);
        } else console.log('  ✗ ' + n + ' 未查到');
        await sleep(140);
      } catch (e) { console.log('  ✗ ' + n + ' ' + e.message); }
    }
  }
  function uniq(a) { const o = {}, r = []; a.forEach(x => { if (!o[x]) { o[x] = 1; r.push(x); } }); return r; }
  Object.keys(missAll).forEach(l => { missAll[l] = missAll[l].filter(n => !all[l][n]); if (!missAll[l].length) delete missAll[l]; });
  fs.writeFileSync(file, JSON.stringify(all, null, 1));
  fs.writeFileSync(mf, JSON.stringify(missAll, null, 1));
  fs.writeFileSync(logFile, JSON.stringify(usage, null, 1));
  let total = 0, hit = 0;
  Object.keys(lines).forEach(l => { total += lines[l].length; hit += Object.keys(all[l] || {}).length; });
  console.log(`\n本批新增调用 ${Object.values(usage).reduce((a, b) => a + b, 0) - callsBefore} 次，今日累计 ${JSON.stringify(usage)}`);
  console.log(`全路网坐标：${hit}/${total} 站`);
})();
