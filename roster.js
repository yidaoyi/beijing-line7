/* ============================================================
   地铁食单 · 清单模块（不上图也能用）  v1  2026-12-28
   依赖：roster-notes.js（window.ROSTER_NOTES，人工审核注释）
   用法：
     DSD.open(stations[, {now:Date}]) / DSD.close() / DSD.toggle(stations)
     stations = [{line, n, idx, shops:[{n, dist, addr, tip, note, tier, src}]}]
   同时把纯函数挂在 DSD 上，便于 node 里做每日校验：
     DSD.build(stations, {now}) → {rows, out, merges, cats, audit, today}
   ============================================================ */
(function(){
'use strict';
var W = window;
var N = (W.ROSTER_NOTES || {});

/* ---------- 1. 决策分类：按优先级「首个命中即停」，保证互斥、无交集 ---------- */
var CATS = [
  {k:'lzh', label:'老字号 · 清真名店', short:'老字号', c:'#B33A2B', re:/老字号|聚宝源|奶酪魏|牛街洪记|洪记小吃|吐鲁番|致美楼|锦芳|月盛斋|大顺斋|白记年糕|白记四益轩|小肠陈|南来顺|鸿宾楼|烤肉宛|烤肉季|砂锅居|同和居|同春园|丰泽园|仿膳|都一处|玉华台|曲园|柳泉居|萃华楼|便宜坊|全聚德|东来顺|六必居|天福号|稻香村|年糕钱|爆肚冯|豆腐脑白/},
  {k:'hot', label:'铜锅涮肉 · 烤肉 · 羊蝎子', short:'涮肉烤肉', c:'#C2703D', re:/涮肉|涮羊肉|羊蝎子|烤肉|炙子|爆肚|火锅|碳火烧烤|炭火烧烤/},
  {k:'yq',  label:'烤鸭 · 京菜 · 鲁菜', short:'京菜烤鸭', c:'#A8572F', re:/烤鸭|京菜|鲁菜|京味|北京菜|家常菜|饭庄|餐厅/},
  {k:'xc',  label:'京味小吃 · 早点 · 糕点', short:'小吃早点', c:'#C99A2E', re:/豆汁|焦圈|烧饼|包子|年糕|甑糕|元宵|火烧|咯吱|卤煮|炒肝|炸糕|糕点|馒头|早点|小吃|灌肠|门钉|烤鸡|熟食|酱货|烧麦/},
  {k:'mf',  label:'面食 · 饺子 · 肉饼', short:'面食', c:'#B98A3E', re:/面馆|拉面|刀削|板面|饺子|肉饼|馄饨|面条|拉条子|米粉|米线|泡馍|臊子面|手擀面|炸酱面|面$/},
  {k:'df',  label:'甜品 · 烘焙 · 茶饮', short:'甜品', c:'#8C6A8E', re:/奶酪|甜品|蛋糕|面包|咖啡|奶茶|冰淇淋|双皮奶|糖水/},
  {k:'xg',  label:'街坊小馆 · 各地风味', short:'小馆', c:'#4E7A3A', re:/[\s\S]/}
];
var CATMAP = {}; CATS.forEach(function(x){ CATMAP[x.k] = x; });
var BAND_REF = {lzh:'¥30–90', hot:'¥70–120', yq:'¥50–100', xc:'¥10–35', mf:'¥15–40', df:'¥15–40', xg:'¥40–80'};
var BAND_LABEL = ['', '平价', '中档', '偏贵'];

function classify(text){
  for(var i=0;i<CATS.length;i++){ if(CATS[i].re.test(text)) return CATS[i].k; }
  return 'xg';
}
/* 去掉分店后缀 → 品牌根名（用于跨站同名/同站去重） */
function rootBrand(n){
  return String(n)
    .replace(/[（(][^）)]*[）)]/g,'')
    .replace(/[·・.\-—\s]/g,'')
    .replace(/(总店|老店|本店|分店)$/,'');
}
function pad(n){ return (n<10?'0':'')+n; }
function ymd(d){ return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()); }
function daysBetween(dateStr, now){
  var p = String(dateStr||'').split('-');
  if(p.length!==3) return 9999;
  var t = Date.UTC(+p[0], +p[1]-1, +p[2]);
  var n = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((n-t)/86400000);
}
function hav(a,b){
  if(a.lat==null||b.lat==null) return 1e9;
  var R=6371000, r=Math.PI/180;
  var la1=a.lat*r, la2=b.lat*r, dla=(b.lat-a.lat)*r, dlo=(b.lng-a.lng)*r;
  var h=Math.sin(dla/2)*Math.sin(dla/2) + Math.cos(la1)*Math.cos(la2)*Math.sin(dlo/2)*Math.sin(dlo/2);
  return 2*R*Math.asin(Math.sqrt(h));
}
function esc(s){ return String(s==null?'':s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }

/* ---------- 2. 核心：筛选 / 去重 / 分类 / 打分 ---------- */
function build(stations, opts){
  opts = opts || {};
  var now = opts.now || new Date();
  var today = ymd(now);
  var staleDays = (N.meta && N.meta.staleDays) || 30;
  var chains = N.chainWords || [];
  var reviewed = N.reviewed || {};

  /* 2.1 摊平 */
  var flat = [];
  (stations||[]).forEach(function(st, si){
    (st.shops||[]).forEach(function(sh){
      flat.push({
        n: sh.n, s: st.n, line: st.line||'', idx: (st.idx!=null? st.idx : si),
        dist: sh.dist, addr: sh.addr||'', tip: sh.tip||'', note0: sh.note||'',
        tier: sh.tier||'b', src: sh.src||'', lat: sh.lat, lng: sh.lng, brand: rootBrand(sh.n)
      });
    });
  });

  /* 2.2 跨站同名统计（品牌根名 × 站集合） */
  var bst = {};
  flat.forEach(function(it){ (bst[it.brand] = bst[it.brand] || []).push(it.s); });
  Object.keys(bst).forEach(function(k){ bst[k] = uniq(bst[k]); });

  /* 2.3 去重：同品牌根名 + 实际相距 ≤120m = 同一家店（哪怕落在两个站的 800m 圈里）
     留离站最近的那条；重复的记进 merges（注明并入谁、原属哪站） */
  var kept = [], merges = [];
  flat.forEach(function(it){
    for(var i=0;i<kept.length;i++){
      var a = kept[i];
      if(a.brand === it.brand && hav(a, it) <= 120){
        if(it.dist < a.dist){ merges.push({n:a.n, s:a.s, dist:a.dist, into:it.n}); kept[i] = it; }
        else merges.push({n:it.n, s:it.s, dist:it.dist, into:a.n});
        return;
      }
    }
    kept.push(it);
  });

  /* 2.4 逐条判状态：out 剔除 / in 入选 / cand 候选 */
  var rows = [], out = [];
  kept.forEach(function(it){
    var text = [it.n, it.tip, it.note0, it.addr].join(' ');
    var note = reviewed[it.s + '|' + it.n] || null;
    var cat = (note && note.cat) || classify(text);
    var c = CATMAP[cat] || CATMAP.xg;
    var sts = bst[it.brand] || [it.s];

    var status = 'cand', outReason = '', reviewFlag = false, reviewNote = '';

    if(note && note.out){
      status = 'out'; outReason = note.out;
    }else if(note && note.keep){
      /* 人工确认保留：不判连锁，但要看复核时效 */
      var age = note.verified ? daysBetween(note.verified, now) : 9999;
      var ttl = note.ttl || (it.tier === 'a' ? staleDays : ((N.meta && N.meta.ttlOld) || 90));
      if(age > ttl){
        reviewFlag = true;
        reviewNote = '超 ' + ttl + ' 天未复核（上次 ' + (note.verified || '无记录') + '，已 ' + (age>=9999 ? '∞' : age) + ' 天）';
      }else if(it.dist > 800){
        outReason = '超出 800m 步行圈（' + it.dist + 'm）';
        status = 'out';
      }else{
        status = 'in';
      }
    }else{
      var hit = null;
      for(var i=0;i<chains.length;i++){ if(it.n.indexOf(chains[i]) >= 0){ hit = chains[i]; break; } }
      if(hit){ status = 'out'; outReason = '全国连锁「' + hit + '」'; }
      /* v3-F5：跨站同名 ≥3 站不再前置剔除（初筛已改为同实体合并 + 标注），仅保留注记 */
    }

    var cross2 = (status === 'cand' && sts.length === 2) ? sts : null;

    var row = {
      id: it.s + '|' + it.n, n: it.n, s: it.s, line: it.line, idx: it.idx, dist: it.dist,
      addr: it.addr, cat: cat, c: c.c, cshort: c.short, clabel: c.label,
      status: status, tier: it.tier, src: it.src, note: note,
      reviewFlag: reviewFlag, cross2: cross2, outReason: outReason,
      score: 0, why: '', value: '', srcText: '', price: '', badge: ''
    };

    if(status === 'out'){
      row.why = '剔除：' + outReason;
    }else if(status === 'in'){
      row.why = note.why;
      row.value = note.value + (note.priceChecked ? '' : '（价位为参考区间，待核）');
      row.srcText = note.src + (note.verified ? ' · 核验 ' + note.verified : '') + (note.grade ? ' · 证据 ' + note.grade : '');
      row.price = (BAND_LABEL[note.band] || '价位') + (note.priceRef ? ' · 参考 ' + note.priceRef : '');
    }else{
      row.why = reviewFlag
        ? reviewNote
        : (function(){
            var m = /本地连锁:([^|]+)/.exec(it.src || '');
            if(m){
              var sig = (N.signature && N.signature[m[1]]) || '';
              return '本地连锁品牌「' + m[1] + '」· 外地人可认 · 距' + it.s + '站 ' + it.dist + 'm'
                + (sig ? ' · 王牌产品参考：' + sig + '（品牌级信息，待核）' : '')
                + (cross2 ? '（注：跨站同名 2 站）' : '');
            }
            if(/废词待核/.test(it.src || '')) return '店名含场所词但像餐馆，待人工核：距' + it.s + '站 ' + it.dist + 'm · 规则分类「' + c.label + '」';
            if(/同品牌分店|同名待核/.test(it.src || '')) return '与已知品牌同名/同品牌分店，待人工核：距' + it.s + '站 ' + it.dist + 'm · 规则分类「' + c.label + '」';
            return '机器初筛保留：距' + it.s + '站 ' + it.dist + 'm · 规则分类「' + c.label + '」· 未命中连锁词表' + (cross2 ? '（注：跨站同名 2 站，疑似分店）' : '');
          })();
      row.value = '按「' + c.short + '」品类参考 ' + (BAND_REF[cat]||'—') + '；候选阶段不写死价格，待逐家核';
      row.srcText = (it.src && it.src !== '待补' && it.src !== '机器初筛')
        ? it.src + ' · 口碑出处待复核'
        : '腾讯地图 POI（坐标/地址/距离）+ 机器初筛 · 口碑与价位待核';
      row.price = '价位待核';
    }

    /* 推荐分 0–100：基础 50；必吃口碑 +20；老字号 +8；越近越高（最高 +12）；人工核过 +12；平价 +4 / 中档 +2 */
    var distBonus = Math.max(0, 12 - Math.round(it.dist / 80));
    var sc = 50 + (it.tier === 'a' ? 20 : 0) + (cat === 'lzh' ? 8 : 0) + distBonus
      + (note && note.keep ? 12 : 0) + (note && note.band === 1 ? 4 : note && note.band === 2 ? 2 : 0)
      + (note && note.grade === 'A' ? 4 : note && note.grade === 'B' ? 2 : 0);
    row.score = Math.max(0, Math.min(100, sc));

    (status === 'out' ? out : rows).push(row);
  });

  /* 2.5 分类计数 + 自检（互斥/去重/字段齐全/距离红线） */
  var cats = {};
  rows.forEach(function(r){ cats[r.cat] = (cats[r.cat] || 0) + 1; });
  var inRows = rows.filter(function(r){ return r.status === 'in'; });
  var candRows = rows.filter(function(r){ return r.status === 'cand'; });
  var problems = [], catSum = 0;
  CATS.forEach(function(c){ catSum += (cats[c.k] || 0); });
  if(catSum !== rows.length) problems.push('分类计数 ' + catSum + ' ≠ 保留条目 ' + rows.length);
  Object.keys(cats).forEach(function(k){ if(!CATMAP[k]) problems.push('未知分类：' + k); });
  inRows.forEach(function(r){
    if(!r.why) problems.push('入选缺「入选理由」：' + r.n);
    if(!r.value) problems.push('入选缺「性价比依据」：' + r.n);
    if(!r.srcText) problems.push('入选缺「数据来源」：' + r.n);
    if(!(r.note && r.note.band >= 1 && r.note.band <= 3)) problems.push('入选缺「价位档」：' + r.n);
    if(!r.note || !r.note.verified) problems.push('入选缺「核验日」：' + r.n);
    if(r.dist > 800) problems.push('入选超出 800m：' + r.n);
  });
  var seen = {};
  rows.concat(out).forEach(function(r){ if(seen[r.id]) problems.push('重复条目：' + r.id); seen[r.id] = 1; });

  return {
    rows: rows, out: out, merges: merges, cats: cats, today: today,
    stations: (stations||[]).length, meta: N.meta || {},
    audit: {
      totalEntries: flat.length, afterMerge: kept.length,
      in: inRows.length, cand: candRows.length, out: out.length, merged: merges.length,
      catSum: catSum, problems: problems
    }
  };
}
function uniq(a){ var o = {}, r = []; a.forEach(function(x){ if(!o[x]){ o[x] = 1; r.push(x); } }); return r; }

/* ---------- 3. 界面 ---------- */
var S = { tab:'in', cat:'', sort:'score', q:'' };
var DATA = null, opened = false, SUMMARY = null;
var CSS_DONE = false;
var CSS = `
.ds-head{padding:11px 13px 9px; border-bottom:1px solid var(--line); display:flex; align-items:flex-start; justify-content:space-between; gap:8px; flex:0 0 auto;}
.ds-title b{font-size:14px; letter-spacing:.3px;}
.ds-title span{display:block; font-size:10px; color:var(--ink3); margin-top:3px; line-height:1.5;}
.ds-close{border:0; background:none; font-size:20px; color:var(--ink3); cursor:pointer; line-height:1; padding:0 2px; font-family:inherit;}
.ds-stats{padding:7px 13px; background:#FBF7F1; border-bottom:1px solid var(--line); font-size:10.5px; color:var(--ink2); line-height:1.65; flex:0 0 auto;}
.ds-stats b{color:var(--ink);}
.ds-tabs{display:flex; gap:5px; padding:9px 12px 0; flex:0 0 auto;}
.ds-tab{flex:1; border:1px solid var(--line); background:#fff; border-radius:9px; padding:6px 2px; font-size:11.5px; color:var(--ink2); cursor:pointer; font-family:inherit;}
.ds-tab i{font-style:normal; font-weight:700; color:var(--ink);}
.ds-tab.on{background:#241F1C; border-color:#241F1C; color:#fff;}
.ds-tab.on i{color:#F3D9A4;}
.ds-main{overflow:auto; padding:8px 12px 14px; flex:1 1 auto; -webkit-overflow-scrolling:touch;}
.ds-rule{font-size:10.5px; color:var(--ink3); line-height:1.6; margin:2px 1px 8px;}
.ds-ctrl{display:flex; gap:6px; margin-bottom:7px;}
.ds-ctrl input{flex:1; min-width:0; height:30px; border:1px solid var(--line); border-radius:8px; padding:0 9px; font-size:11.5px; font-family:inherit; outline:none; background:#fff; color:var(--ink);}
.ds-ctrl select{height:30px; border:1px solid var(--line); border-radius:8px; background:#fff; font-size:11px; font-family:inherit; color:var(--ink2); padding:0 4px;}
.ds-cats{display:flex; flex-wrap:wrap; gap:5px; margin-bottom:8px;}
.ds-chip{font-size:10.5px; padding:3px 8px; border-radius:14px; border:1px solid var(--line); background:#fff; color:var(--ink2); cursor:pointer; white-space:nowrap;}
.ds-chip.on{background:#241F1C; border-color:#241F1C; color:#fff;}
.ds-card{border:1px solid var(--line); border-radius:11px; padding:8px 10px 8px; margin-bottom:7px; background:#fff;}
.ds-card.in{border-left:3px solid #B33A2B;}
.ds-top{display:flex; align-items:center; gap:5px; flex-wrap:wrap;}
.ds-cat{font-size:9.5px; color:#fff; padding:1px 5px; border-radius:5px; white-space:nowrap;}
.ds-name{font-size:12.5px; font-weight:700; color:var(--ink);}
.ds-b{font-size:9.5px; padding:1px 5px; border-radius:5px; white-space:nowrap;}
.ds-b.in{background:#B33A2B; color:#fff;}
.ds-b.ca{background:#F2ECE2; color:var(--ink2);}
.ds-b.rv{background:#FBEBCC; color:#8A5A00;}
.ds-score{margin-left:auto; font-size:10.5px; color:var(--gold); font-weight:700;}
.ds-meta{font-size:10.5px; color:var(--ink2); margin-top:4px;}
.ds-line{font-size:11px; line-height:1.65; color:var(--ink); margin-top:4px;}
.ds-line i{font-style:normal; font-size:9.5px; padding:0 4px; border-radius:4px; background:#F2ECE2; color:var(--ink2); margin-right:4px; white-space:nowrap;}
.ds-card.in .ds-line i{background:#FBEBCC; color:#7A5200;}
.ds-src{font-size:10px; color:var(--ink3); margin-top:5px; padding-top:4px; border-top:1px dashed var(--line); line-height:1.55;}
.ds-card.out{background:#FAF6F0;}
.ds-out-reason{color:#9A4B3B; font-size:11px;}
.ds-sub{font-size:10.5px; color:var(--ink3); font-weight:600; letter-spacing:.5px; margin:12px 1px 6px;}
.ds-empty{padding:28px 12px; text-align:center; font-size:12px; color:var(--ink2); line-height:1.9;}
.ds-ref{margin-top:14px; border-top:1px solid var(--line); padding-top:4px;}
@media (min-width:861px){ #roster{width:min(560px, calc(100vw - 28px)); max-height:min(88vh, 780px);} }
@media (max-width:860px){ #roster .ds-main{padding-bottom:calc(16px + 22px + env(safe-area-inset-bottom));} }
`;
function injectCSS(){
  if(CSS_DONE || typeof document === 'undefined') return;
  var st = document.createElement('style'); st.id = 'ds-css'; st.textContent = CSS;
  document.head.appendChild(st); CSS_DONE = true;
}

function catCountsFor(){
  return (DATA && DATA.cats) || {};
}
function pool(){
  if(!DATA) return [];
  if(S.tab === 'out') return DATA.out.slice();
  return DATA.rows.filter(function(r){ return r.status === S.tab; });
}
function visible(){
  var arr = pool().filter(function(r){
    if(S.cat && r.cat !== S.cat) return false;
    if(S.q){
      var hay = [r.n, r.s, r.addr, r.why, r.value, r.cshort, r.clabel].join(' ').toLowerCase();
      if(hay.indexOf(S.q) < 0) return false;
    }
    return true;
  });
  var sort = S.sort;
  arr.sort(function(a,b){
    if(sort === 'dist') return a.dist - b.dist || a.idx - b.idx;
    if(S.tab === 'out') return (a.idx - b.idx) || (a.dist - b.dist);
    if(sort === 'st') return (a.idx - b.idx) || (a.dist - b.dist);
    return (b.score - a.score) || (a.dist - b.dist);
  });
  return arr;
}
var RULES = {
  in: '「入选」= 已人工核过：有口碑出处 + 非全国连锁（或老字号本店例外）+ 直线 ≤800m + 复核期内（必吃 30 天 / 稳定老号 90 天）+ 证据等级 A/B（C 级不入选）。每条四件套：入选理由 / 距站距离 / 性价比依据 / 数据来源。',
  cand: '「候选」= 机器初筛留下、但口碑或价位还没核的：不进入选，只作备选；按推荐分排，越靠前越值得先去核。',
  out: '「剔除」= 连锁品牌（全城同名 ≥3 家）/ 跨站同名 ≥3 站（疑似连锁）/ 同站同品牌重复（并入最近那家）。'
};
function cardHTML(r){
  if(r.status === 'out'){
    return '<div class="ds-card out"><div class="ds-top"><span class="ds-cat" style="background:#B9AFA3">剔除</span><b class="ds-name">' + esc(r.n) + '</b></div>' +
      '<div class="ds-meta">' + esc(r.s) + '站 · 直线 ' + r.dist + ' m</div>' +
      '<div class="ds-line ds-out-reason">' + esc(r.why) + '</div></div>';
  }
  var badge = r.status === 'in' ? '<span class="ds-b in">入选</span>'
    : r.reviewFlag ? '<span class="ds-b rv">待复核</span>' : '<span class="ds-b ca">候选</span>';
  return '<div class="ds-card ' + r.status + '"><div class="ds-top">' +
    '<span class="ds-cat" style="background:' + r.c + '">' + esc(r.cshort) + '</span>' +
    '<b class="ds-name">' + esc(r.n) + '</b>' + badge +
    '<span class="ds-score">' + r.score + '</span></div>' +
    '<div class="ds-meta">' + esc(r.s) + '站 · 直线 ' + r.dist + ' m · ' + esc(r.price) + '</div>' +
    '<div class="ds-line"><i>' + (r.status === 'in' ? '入选理由' : '候选理由') + '</i>' + esc(r.why) + '</div>' +
    '<div class="ds-line"><i>性价比</i>' + esc(r.value) + '</div>' +
    '<div class="ds-src">来源：' + esc(r.srcText) + '</div></div>';
}
function refHTML(){
  var a = (N.avoid || []), rb = N.roster || {};
  var roster = Object.keys(rb).map(function(t){
    return '<div class="rb">' + esc(t) + '</div><div>' + rb[t].map(function(x){ return '<span class="rtag">' + esc(x) + '</span>'; }).join('') + '</div>';
  }).join('');
  var sig = N.signature || {};
  var sigHTML = Object.keys(sig).map(function(k){
    return '<div class="rb">' + esc(k) + '</div><div>' + esc(sig[k]) + '</div>';
  }).join('');
  return '<div class="ds-ref"><div class="ds-sub">全国连锁速查（不上图 · 出站将就吃可以，不进清单）</div><div>' +
    a.map(function(x){ return '<span class="rtag">' + esc(x) + '</span>'; }).join('') + '</div>' +
    '<div class="rb" style="margin-top:8px">本地连锁 · 王牌产品参考（外地人不认识连锁时照着点 · 品牌级信息待核）</div>' + sigHTML +
    '<div class="rb" style="margin-top:8px">北京老字号 / 副食名册（带得走的手信 · 不上图、不进清单）</div>' + roster + '</div>';
}
function shellHTML(d){
  var a = d.audit;
  var check = a.problems.length
    ? '<span style="color:#B33A2B">' + a.problems.length + ' 个问题：' + esc(a.problems.slice(0,2).join('；')) + '</span>'
    : '通过 ✓（分类互斥 ' + a.catSum + '/' + a.afterMerge + ' · 条目无重复 · 入选字段齐全）';
  return '<div class="ds-head"><div class="ds-title"><b>地铁食单 · 清单</b><span>不上图也能用 · 规则 ' + esc(d.meta.version || 'v1') +
    ' · 数据 ' + esc(d.meta.updated || '—') + ' · 今日核对 ' + esc(d.today) + '</span></div>' +
    '<button class="ds-close" id="rosterX" aria-label="关闭">×</button></div>' +
    '<div class="ds-stats">覆盖 ' + d.stations + ' 站 · ' + a.totalEntries + ' 家 → 去重后 ' + a.afterMerge + ' 家：入选 <b>' + a.in +
    '</b> · 候选 <b>' + a.cand + '</b> · 剔除 <b>' + a.out + '</b>（另合并重复 ' + a.merged + '）<br>自检：' + check + '</div>' +
    '<div class="ds-tabs">' +
      '<button class="ds-tab' + (S.tab==='in'?' on':'') + '" data-tab="in">入选 <i>' + a.in + '</i></button>' +
      '<button class="ds-tab' + (S.tab==='cand'?' on':'') + '" data-tab="cand">候选 <i>' + a.cand + '</i></button>' +
      '<button class="ds-tab' + (S.tab==='out'?' on':'') + '" data-tab="out">剔除 <i>' + a.out + '</i></button>' +
    '</div>' +
    '<div class="ds-main">' +
      '<div class="ds-rule" id="dsRule"></div>' +
      '<div class="ds-ctrl"><input id="dsQ" type="search" placeholder="搜店名 / 站名 / 品类 / 理由" autocomplete="off">' +
      '<select id="dsSort"><option value="score">推荐分</option><option value="dist">距离近</option><option value="st">站序</option></select></div>' +
      '<div class="ds-cats" id="dsCats"></div>' +
      '<div class="ds-list" id="dsList"></div>' +
    '</div>';
}
function summaryHTML(){
  var s = SUMMARY; if(!s) return '';
  var rs = Object.keys(s.reasons || {}).sort(function(a,b){ return s.reasons[b]-s.reasons[a]; })
    .map(function(k){ return k + ' ' + s.reasons[k]; }).join(' · ');
  var ct = (s.chainTop || []).map(function(x){ return x[0] + '×' + x[1]; }).join('、');
  return '<div class="ds-sub">初筛前置剔除（还没进候选表就被砍掉的）</div>' +
    '<div class="ds-card out"><div class="ds-meta">抓取池 ' + s.pool + ' 条 → 过门槛（美食/≤800m/非废词/非连锁）' + s.passed +
    ' → 去跨站同名 ' + s.afterCross + ' → 去重 ' + s.afterDedupe + ' → 每站取前 12 共 ' + s.picked + ' 家</div>' +
    '<div class="ds-line"><i>原因</i>' + esc(rs) + '</div>' +
    (ct ? '<div class="ds-source ds-src">连锁/大加盟命中 Top：' + esc(ct) + '</div>' : '') + '</div>';
}
function paint(){
  if(!DATA || typeof document === 'undefined') return;
  var el = document.getElementById('roster'); if(!el) return;
  el.querySelectorAll('.ds-tab').forEach(function(b){ b.classList.toggle('on', b.dataset.tab === S.tab); });
  var rule = el.querySelector('#dsRule'); if(rule) rule.textContent = RULES[S.tab];
  var sortSel = el.querySelector('#dsSort'); if(sortSel) sortSel.value = S.sort;
  var catsEl = el.querySelector('#dsCats');
  if(catsEl){
    if(S.tab === 'out'){ catsEl.style.display = 'none'; }
    else{
      catsEl.style.display = '';
      var cnt = catCountsFor(), total = 0;
      CATS.forEach(function(c){ total += (cnt[c.k] || 0); });
      var html = '<span class="ds-chip' + (S.cat===''?' on':'') + '" data-cat="">全部 ' + total + '</span>';
      CATS.forEach(function(c){
        if(!cnt[c.k]) return;
        html += '<span class="ds-chip' + (S.cat===c.k?' on':'') + '" data-cat="' + c.k + '">' + esc(c.short) + ' ' + cnt[c.k] + '</span>';
      });
      catsEl.innerHTML = html;
      catsEl.querySelectorAll('.ds-chip').forEach(function(ch){
        ch.onclick = function(){ S.cat = ch.dataset.cat; paint(); };
      });
    }
  }
  var list = el.querySelector('#dsList'); if(!list) return;
  var arr = visible();
  var html = '';
  if(S.tab === 'out') html += summaryHTML();
  if(!arr.length){
    if(!(S.tab === 'out' && SUMMARY)) html += '<div class="ds-empty">这个筛选下没有条目。<br>试试清空搜索、换一个分类，或切到「候选 / 入选」。</div>';
  }else{
    arr.forEach(function(r){ html += cardHTML(r); });
  }
  if(S.tab === 'out'){
    if(DATA.merges.length && !S.q){
      html += '<div class="ds-sub">同站同名重复 → 合并（留离站最近的那家）</div>';
      DATA.merges.forEach(function(m){
        html += '<div class="ds-card out"><div class="ds-top"><span class="ds-cat" style="background:#B9AFA3">合并</span><b class="ds-name">' + esc(m.n) + '</b></div>' +
          '<div class="ds-meta">' + esc(m.s) + '站 · 直线 ' + m.dist + ' m</div>' +
          '<div class="ds-line ds-out-reason">重复条目，并入「' + esc(m.into) + '」</div></div>';
      });
    }
    if(!S.q) html += refHTML();
  }
  list.innerHTML = html;
}
function bind(){
  var el = document.getElementById('roster'); if(!el) return;
  var x = el.querySelector('#rosterX'); if(x) x.onclick = close;
  el.querySelectorAll('.ds-tab').forEach(function(b){
    b.onclick = function(){ if(S.tab === b.dataset.tab) return; S.tab = b.dataset.tab; S.cat = ''; paint(); };
  });
  var q = el.querySelector('#dsQ');
  if(q) q.oninput = function(){ S.q = q.value.trim().toLowerCase(); paint(); };
  var s = el.querySelector('#dsSort');
  if(s) s.onchange = function(){ S.sort = s.value; paint(); };
}
function open(stations, opts){
  DATA = build(stations || [], opts || {});
  SUMMARY = (opts && opts.summary) || null;
  if(typeof document === 'undefined') return DATA;
  injectCSS();
  var el = document.getElementById('roster'); if(!el) return DATA;
  el.innerHTML = shellHTML(DATA);
  bind(); opened = true;
  el.classList.add('on');
  var mk = document.getElementById('rosterMask'); if(mk) mk.classList.add('on');
  if(W.innerWidth <= 860) document.body.classList.add('rosterOpen');
  paint();
  return DATA;
}
function close(){
  opened = false;
  if(typeof document === 'undefined') return;
  var el = document.getElementById('roster'); if(el) el.classList.remove('on');
  var mk = document.getElementById('rosterMask'); if(mk) mk.classList.remove('on');
  document.body.classList.remove('rosterOpen');
}
function toggle(stations, opts){ return opened ? close() : open(stations, opts); }

W.DSD = {
  build: build, classify: classify, rootBrand: rootBrand, daysBetween: daysBetween,
  open: open, close: close, toggle: toggle, isOpen: function(){ return opened; },
  CATS: CATS, _state: S, _data: function(){ return DATA; }
};
})();
