#!/usr/bin/env node
/* 生成「误杀审计素材包」给 codex：从全部 pick-log 聚合压缩，样本 ≤3/品牌 */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const files = fs.readdirSync(path.join(root, 'data')).filter(f => /^pick-log/.test(f));
const lines = JSON.parse(fs.readFileSync(path.join(root, 'data', 'bjsubway-lines.json'), 'utf8'));
const lineOf = {};
Object.keys(lines).filter(k => Array.isArray(lines[k])).forEach(l => lines[l].forEach(n => lineOf[n] = l));
const BIG = new Set(['肯德基','麦当劳','必胜客','汉堡王','赛百味','达美乐','德克士','华莱士','星巴克','瑞幸','呷哺','海底捞','西贝','庆丰','永和大王','真功夫','老乡鸡','大米先生','乡村基','塔斯汀','吉祥馄饨','嘉和一品','老边饺子','沙县小吃','兰州牛肉面','周黑鸭','久久丫','南城香','和合谷','吉野家','味千','紫光园','护国寺','庆丰包子','魏家凉皮','田老师','姐弟俩','张亮麻辣烫','杨国福','沪上阿姨','茶百道','蜜雪冰城','喜茶','奈雪','霸王茶姬']);
const nameOf = s => s.replace(/（\d+m）$/, '');
const distOf = s => parseInt((s.match(/（(\d+)m）$/) || [])[1] || 999);
const cross = {}, chain = {}, r13 = [], waste = [];
files.forEach(f => {
  const log = JSON.parse(fs.readFileSync(path.join(root, 'data', f), 'utf8'));
  Object.keys(log.dropped || {}).forEach(st => {
    Object.keys(log.dropped[st]).forEach(k => {
      const items = log.dropped[st][k] || [];
      if (k === '跨站同名≥2站') {
        items.forEach(x => { const n = nameOf(x); (cross[n] = cross[n] || { count: 0, samples: [] }).count++; if (cross[n].samples.length < 3) cross[n].samples.push({ station: st, dist: distOf(x) }); });
      } else if (k.indexOf('连锁') === 0) {
        const b = k.split('：')[1] || '';
        if (!BIG.has(b)) { const n = nameOf(x0(items)); }
        function x0(a){return a[0];}
        (chain[b] = chain[b] || { count: 0, samples: [] }).count += items.length;
        items.slice(0, 3).forEach(x => chain[b].samples.push({ name: nameOf(x), station: st, dist: distOf(x) }));
      } else if (k.indexOf('第13名') === 0) {
        items.slice(0, 3).forEach(x => r13.push({ station: st, name: nameOf(x), dist: distOf(x) }));
      } else if (k === '废词/酒店/食堂等') {
        items.forEach(x => { const n = nameOf(x); if (/[涮烤肉菜馆饭庄居城饺子面馆羊蝎子卤煮]/.test(n)) waste.push({ station: st, name: n, dist: distOf(x) }); });
      }
    });
  });
});
const NOISE=/公司|中心|大厦|酒店|宾馆|食堂|超市|便利|市场|市场部|服务部|经营部|培训|学校|教育|招待所|公寓|家园|小区|社区|工体|停车场|汽配/;
const crossTop = Object.entries(cross)
  .filter(([n, v]) => v.count >= 3 && n.length >= 3 && !NOISE.test(n))
  .sort((a, b) => b[1].count - a[1].count).slice(0, 250);
const pack = {
  generated: '2026-12-31',
  note: '给 codex 的误杀审计素材（全部 pick-log 聚合压缩，样本≤3/品牌）',
  crossStationByBrand: crossTop.map(([n, v]) => ({ brand: n, count: v.count, samples: v.samples })),
  localChainByBrand: Object.entries(chain).map(([b, v]) => ({ brandOrWord: b, count: v.count, samples: v.samples })).sort((a, b) => b.count - a.count),
  rank13to15: r13.slice(0, 200),
  wasteWordSuspect: waste.slice(0, 200)
};
fs.writeFileSync(path.join(root, 'docs', '审计素材-误杀候选-2026-12-31.json'), JSON.stringify(pack, null, 1));
console.log('跨站品牌', pack.crossStationByBrand.length, '| 本地连锁词', pack.localChainByBrand.length, '| 第13-15名', pack.rank13to15.length, '| 废词嫌疑', pack.wasteWordSuspect.length);
