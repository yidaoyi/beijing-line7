#!/usr/bin/env node
/* 地铁食单 · 离线初筛：node tools/ingest.js [线路名]，默认 7号线
   规则（v2 · 2026-12-29 统一口径，全 29 个 raw 站重算）：
     1) 只要「美食」类；_distance ≤ 800m（腾讯 autoExtend 会偷偷扩半径，必须自己砍）
     2) 废词过滤：美食城/大排档/食堂/酒店/超市/便利店/自助餐/快餐盒饭/早点店 等
     3) 连锁词表（roster-notes.js 的 chainWords + avoid + 本文件 BIG_CHAIN）
     4) 跨站同名 ≥2 站（品牌根名）→ 初筛阶段直接不要（宁可少）
     5) 同品牌去重（留最近）；同品牌+坐标≤120m 跨站=同一家：只留离站更近的站；与已精编站(广安门内)同址的也不要
     6) 打分：字号用字 / 本地菜关键词 / 清真·北京菜 / 距站 ≤250·≤450 / 有电话 → 取前 12
   逐条剔除原因写入对应线路的 pick-log 文件 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const CUR_STATION = '广安门内';
const MAX_PER_STATION = 30;   /* v3：内部核验池每站 30；页面 sh 仍取前 12 */

/* 载入笔记/算法，复用同一套分类与品牌根名 */
const ctx = {}; ctx.window = ctx; vm.createContext(ctx);
['roster-notes.js', 'roster.js'].forEach(f => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, {filename: f}));
const NOTE = ctx.ROSTER_NOTES || {};
const CHAIN = (NOTE.chainWords || []).concat(NOTE.avoid || []);
const CHAIN_L = NOTE.chainLocal || [];

/* 泛连锁/大加盟：不是某一家，是全城到处都是的牌子 → 初筛直接不要 */
const BIG_CHAIN = ['正新鸡排', '绝味鸭脖', '乡村基', '米村拌饭',
  '华莱士', '蜜雪冰城', '塔斯汀', '五谷磨房', '紫燕百味鸡', '久久丫', '周黑鸭', '杨国福', '张亮麻辣烫', '杨铭宇',
  '大米先生', '鱼你在一起', '夸父炸串', '喜姐炸串', '袁记云饺', '吉祥馄饨', '巴比馒头',
  '汉堡王', '德克士', '达美乐', '库迪', '茶百道', '古茗', '沪上阿姨', '书亦烧仙草', '霸王茶姬', '一点点',
  '快乐柠檬', '赛百味', '萨莉亚', '比格', '滨寿司', '寿司郎', '南城香', '和合谷', '吉野家', '麦当劳', '肯德基',
  '必胜客', '星巴克', '瑞幸', '海底捞', '呷哺', '西贝', '外婆家', '绿茶餐厅', '太二', '九毛九'];
const JUNK = /美食城|大排档|食堂|酒店|宾馆|超市|便利店|自助餐|快餐盒饭|盒饭|早点店|烟酒|茶庄|蛋糕店|面包店|奶茶店|水果|生鲜|菜市场|熟食店|食品/;
const LOCAL = /北京|京味|京菜|卤煮|豆汁|涮肉|爆肚|烤鸭|炸酱|门钉|烧饼|炒肝|咯吱|焦圈|年糕|糖火烧|清真/;
const ZIHAO = /[老记斋顺福祥盛源居轩堂坊号楼府院泰和兴隆德茂]/;

function rootBrand(n) { return ctx.DSD.rootBrand(n); }
function hav(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const la1 = a.lat * r, la2 = b.lat * r, dla = (b.lat - a.lat) * r, dlo = (b.lng - a.lng) * r;
  const h = Math.sin(dla / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dlo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const line = process.argv[2] ?? '7号线';
const lines = require('../data/bjsubway-lines.json');
const coords = require('../data/all-stations.json')[line];
const order = lines[line];
if (process.argv.length > 3 || !Array.isArray(order) || !coords) {
  console.error('用法：node tools/ingest.js [线路名]，可选线路：' +
    Object.keys(lines).filter(k => Array.isArray(lines[k])).join('、'));
  process.exit(1);
}
const isSeven = line === '7号线';
const suffix = isSeven ? '' : '-' + line;
const files = {
  pick: isSeven ? 'data/line7_pick.json' : 'data/pick-' + line + '.json',
  log: 'data/pick-log' + suffix + '.json',
  summary: 'data/pick-summary' + suffix + '.json',
  js: isSeven ? 'line7-data.js' : 'data/line-' + line + '-data.js'
};
for (const name of order) {
  if (!Number.isFinite(coords[name]?.lat) || !Number.isFinite(coords[name]?.lng)) {
    throw new Error(line + ' 缺少有效坐标：' + name);
  }
}
const stationNames = order.filter(n => n !== CUR_STATION);
const missing = new Set();

/* 按线路站序读取，换乘站共用同名 raw。缺文件与筛后零候选分开标记。 */
const pool = [];
stationNames.forEach(name => {
  const f = path.join(root, 'data', 'raw', name + '.json');
  if (!fs.existsSync(f)) {
    missing.add(name);
    return;
  }
  const arr = JSON.parse(fs.readFileSync(f, 'utf8'));
  arr.forEach(p => {
    if (!p.location) return;
    pool.push({s: name, title: p.title, address: p.address || '', tel: p.tel || '', category: p.category || '',
      lat: p.location.lat, lng: p.location.lng, dist: Math.round(p._distance != null ? p._distance : hav(coords[name], p.location)),
      brand: rootBrand(p.title)});
  });
});

const log = {rules: 'v2 2026-12-29', dropped: {}};
function drop(it, why) {
  const k = it.s;
  (log.dropped[k] = log.dropped[k] || {});
  const w = log.dropped[k];
  (w[why] = w[why] || []).push(it.title + '（' + it.dist + 'm）');
}

/* 1) v3 基础门槛：美食类 + ≤800m + 废词只查店名（地址场所词不再触发删除）+ 连锁三分类 */
const RESTAURANTISH = /烤|涮|锅|鸭|面|饭|菜|粥|串|虾|鱼|蟹|羊|牛|鸡|烧|包|饺|馄|粉|汤|卤煮|小吃|烧烤|火锅|家常菜|京菜|清真|居|楼|轩|坊|府|院|阁|厅|馆|店/;
const stripJunk = t => t.replace(/美食城|大排档|食堂|酒店|宾馆|超市|便利店|自助餐|快餐盒饭|盒饭|早点店|烟酒|茶庄|蛋糕店|面包店|奶茶店|水果|生鲜|菜市场|熟食店|食品/g, '');
const stage1 = [];
pool.forEach(it => {
  if (!/^美食/.test(it.category)) return drop(it, '非美食类');
  if (it.dist > 800) return drop(it, '超出800m');
  if (JUNK.test(it.title) && !RESTAURANTISH.test(stripJunk(it.title))) return drop(it, '废词/酒店/食堂等');
  if (JUNK.test(it.title)) it.flag = (it.flag ? it.flag + '|' : '') + '废词待核';
  const nhit = CHAIN.concat(BIG_CHAIN).find(w => it.title.indexOf(w) >= 0);
  if (nhit) return drop(it, '全国连锁：' + nhit);
  const lhit = CHAIN_L.find(w => it.title.indexOf(w) >= 0);
  if (lhit) it.flag = (it.flag ? it.flag + '|' : '') + '本地连锁:' + lhit;
  stage1.push(it);
});

/* 2) v3-F5：取消「跨站同名≥2 站全删」。同实体合并挪到 stage3 联合判定；
     同品牌分店 / 同名不同店 → 保留候选并标注（flag），由人工核验裁决 */
const stage2 = stage1;

/* 3) 同站同品牌去重（留最近）+ 同品牌≤120m 跨站=同店（留离站更近的站）
     并与「已精编 21 家」比对：同品牌≤120m → 视为上游站已收编，raw 站不要 */
const oldSrc = fs.readFileSync(path.join(root, 'line7-data.js'), 'utf8');
const old = JSON.parse(oldSrc.match(/window\.LINE7\s*=\s*(\{[\s\S]*\});/)[1]);
const curated = old.stations.find(st => st.n === CUR_STATION);
const CUR_SHOPS = curated.sh.map(r => ({n: r[0], lat: r[2], lng: r[3], addr: r[5], brand: rootBrand(r[0])}));
/* v3-F6：同实体判定 = 坐标≤120m 且（地址前缀相似 或 电话一致） */
const addrSim = (a, b) => !!(a && b && (a.slice(0, 6) === b.slice(0, 6) || (b.length >= 8 && a.indexOf(b.slice(0, 8)) >= 0)));
const sameEntity = (x, y) => hav(x, y) <= 120 && (addrSim(x.addr || x.address, y.addr || y.address) || (!!x.tel && !!y.tel && x.tel === y.tel));
const stage3 = [];
stage2.sort((a, b) => a.dist - b.dist || a.s.localeCompare(b.s)).forEach(it => {
  const curHit = CUR_SHOPS.find(c => c.brand === it.brand);
  if (curHit && sameEntity(curHit, it)) return drop(it, '已在精编站(广安门内)收编（同实体）');
  if (curHit) it.flag = (it.flag ? it.flag + '|' : '') + '同品牌分店(广安门内)';
  const dupSame = stage3.find(x => x.s === it.s && x.brand === it.brand);
  if (dupSame && sameEntity(dupSame, it)) return drop(it, '同站同品牌重复（并入 ' + dupSame.title + '）');
  const dupNear = stage3.find(x => x.brand === it.brand && hav(x, it) <= 120);
  if (dupNear && sameEntity(dupNear, it)) return drop(it, '同店已被「' + dupNear.s + '」收（同实体合并）');
  if (dupNear) it.flag = (it.flag ? it.flag + '|' : '') + '同名待核';
  stage3.push(it);
});

/* 4) 打分 + 每站取前 12 */
function score(it) {
  let s = 0;
  if (ZIHAO.test(it.title)) s += 3;
  if (LOCAL.test(it.title) || LOCAL.test(it.category)) s += 4;
  if (/清真|北京菜|京菜/.test(it.category + it.title)) s += 2;
  if (it.dist <= 250) s += 3; else if (it.dist <= 450) s += 2; else if (it.dist <= 650) s += 1;
  if (it.tel) s += 2;
  if (/老字号|老店|总店|本店/.test(it.title)) s += 3;
  return s;
}
const picks = {}, kept = [];
stationNames.forEach(name => {
  const list = stage3.filter(x => x.s === name).map(x => Object.assign({score: score(x)}, x)).sort((a, b) => b.score - a.score || a.dist - b.dist);
  const top = list.slice(0, MAX_PER_STATION);
  list.slice(MAX_PER_STATION).forEach(x => drop(x, '第' + (MAX_PER_STATION + 1) + '名以后（内部池截断）'));
  picks[name] = top;
  kept.push(...top);
});
console.log(line + ' 初筛站数：' + (stationNames.length - missing.size) + '　raw 池：' + pool.length + ' → 过门槛 ' + stage1.length + ' → 跨站 ' + stage2.length + ' → 去重 ' + stage3.length + ' → 入初筛 ' + kept.length);
stationNames.forEach(n => {
  if (missing.has(n)) return console.log('  ' + n + '：待补 raw');
  console.log('  ' + n + '：' + picks[n].length + ' 家' + (picks[n].length ? '（第1名 ' + picks[n][0].title + ' ' + picks[n][0].dist + 'm）' : '（0 家！）'));
});

/* 写 pick（只留后续要的字段，_d 占位 null 保持旧格式） */
const pickOut = {};
Object.keys(picks).forEach(n => {
  pickOut[n] = picks[n].map(x => ({title: x.title, address: x.address, tel: x.tel, category: x.category, location: {lat: x.lat, lng: x.lng}, flag: x.flag || '', _d: null}));
});

/* 5) 官网站序、线路坐标，广安门内原样保留 */
const K_MAP = {lzh: 'lzh', hot: 'shuan', yq: 'xg', xc: 'xc', mf: 'xc', df: 'xc', xg: 'xg'};
const outStations = order.map(name => {
  if (name === CUR_STATION) return curated;
  const st = coords[name];
  const pk = pickOut[name];
  return {
    n: name, lat: st.lat, lng: st.lng, s: missing.has(name) ? 'pend' : 'raw',
    sh: pk.slice(0, 12).map(x => {
      const cat = ctx.DSD.classify([x.title, '', '', x.address].join(' '));
      const dist = Math.round(hav({lat: st.lat, lng: st.lng}, x.location));
      return [x.title, K_MAP[cat] || 'xg', x.location.lat, x.location.lng, dist, x.address, x.flag || ''];
    })
  };
});
/* 5.1 初筛汇总（给页面「剔除」页展示：前置砍掉了多少、为什么砍） */
const reasons = {}, chainTop = {};
Object.keys(log.dropped || {}).forEach(st => {
  Object.keys(log.dropped[st]).forEach(k => {
    const n = log.dropped[st][k].length;
    if (k.indexOf('连锁/大加盟') === 0) {
      const nm = k.split('：')[1] || '其他';
      chainTop[nm] = (chainTop[nm] || 0) + n;
      reasons['连锁/大加盟'] = (reasons['连锁/大加盟'] || 0) + n;
    } else if (k.indexOf('第') === 0) {
      reasons['站内分低（第12名以后）'] = (reasons['站内分低（第12名以后）'] || 0) + n;
    } else {
      const key = k.split('（')[0];
      reasons[key] = (reasons[key] || 0) + n;
    }
  });
});
const summary = {
  pool: pool.length, passed: stage1.length, afterCross: stage2.length, afterDedupe: stage3.length, picked: kept.length,
  reasons: reasons,
  chainTop: Object.entries(chainTop).sort((a, b) => b[1] - a[1]).slice(0, 20)
};
console.log('前置剔除 ' + (summary.pool - summary.picked) + ' 条：', reasons);

const header = `/* 北京地铁 7 号线 · 逐站数据（2026-12-29 更新：补齐东段 9 站，初筛口径 v2 重算）\n   站序：北京西站 → 环球度假区，共 30 站\n   s: cur=人工精编 · raw=机器初筛（未核口碑）· pend=待补\n   sh 每项：[店名, 分类, lat, lng, 距站米, 地址]（cur 站是 10 字段：[…, 招牌, 备注, 档位, 来源]）*/\n`;
const prefix = isSeven ? header + 'window.LINE7 = ' :
  'window.LINES = window.LINES || {};\nwindow.LINES[' + JSON.stringify(line) + '] = ';
fs.writeFileSync(path.join(root, files.pick), JSON.stringify(pickOut, null, 1));
fs.writeFileSync(path.join(root, files.log), JSON.stringify(log, null, 1));
fs.writeFileSync(path.join(root, files.summary), JSON.stringify(summary, null, 1));
fs.writeFileSync(path.join(root, files.js), prefix + JSON.stringify({summary, stations: outStations}) + ';\n');
const count = outStations.reduce((sum, st) => sum + st.sh.length, 0);
console.log(line + ' ' + outStations.length + ' 站 / ' + count + ' 家，待补 ' + missing.size + ' 站');
console.log('已写 ' + Object.values(files).join(' / '));
