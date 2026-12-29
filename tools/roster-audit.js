#!/usr/bin/env node
/* 地铁食单 · 清单每日校验 CLI
   用法：node tools/roster-audit.js             （按今天）
        node tools/roster-audit.js 2027-01-30  （模拟某天，看会不会过期）
   退出码：0 = 自检通过；1 = 有遗留问题（详见输出） */
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const argDate = process.argv[2];
const now = argDate ? new Date(argDate + 'T12:00:00') : new Date();

const ctx = {}; ctx.window = ctx; ctx.console = console;
vm.createContext(ctx);
['roster-notes.js', 'roster.js', 'line7-data.js'].forEach(f =>
  vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, {filename: f}));

const j = ctx.LINE7;
const stations = j.stations.map((st, i) => ({
  line: '7 号线', n: st.n, idx: i,
  shops: (st.sh || []).map(r => {
    const cur = r.length === 10;
    return {n: r[0], lat: r[2], lng: r[3], dist: r[4], addr: r[5], tip: cur ? r[6] : '', note: cur ? r[7] : '', tier: cur ? r[8] : 'b', src: cur ? r[9] : '机器初筛'};
  })
}));
const d = ctx.DSD.build(stations, {now});
const a = d.audit;
console.log('核对日：' + d.today + '　规则：' + (d.meta.version || '-') + '　数据：' + (d.meta.updated || '-'));
console.log(`覆盖 ${d.stations} 站 · 原始 ${a.totalEntries} 家 → 去重后 ${a.afterMerge} 家（合并重复 ${a.merged}）`);
console.log(`入选 ${a.in} · 候选 ${a.cand} · 剔除 ${a.out}　| 分类：${Object.keys(d.cats).map(k => k + ' ' + d.cats[k]).join(' / ')}`);
console.log('入选：');
d.rows.filter(r => r.status === 'in').sort((x, y) => y.score - x.score).forEach(r =>
  console.log(`  [${r.score}] ${r.n}（${r.s}站 ${r.dist}m · ${r.cshort} · ${r.price}）`));
const stale = d.rows.filter(r => r.reviewFlag);
if (stale.length) {
  console.log('\n待复核（超 ' + ((d.meta && d.meta.staleDays) || 30) + ' 天未核，已自动降为候选）：');
  stale.slice(0, 10).forEach(r => console.log(`  ${r.n}（${r.s}站）— ${r.why}`));
  if (stale.length > 10) console.log(`  …共 ${stale.length} 条`);
}
if (a.problems.length) { console.log('\n✗ 自检问题：'); a.problems.forEach(p => console.log('  - ' + p)); process.exit(1); }
console.log('\n✓ 自检通过：分类互斥（' + a.catSum + '/' + (a.in + a.cand) + ' 条保留，无交集）· 条目无重复 · 入选四件套齐全');
