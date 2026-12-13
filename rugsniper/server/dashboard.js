// Tableau de bord mobile servi par le serveur (aucune dépendance). Tout texte venant du réseau est échappé.
export const DASHBOARD_HTML = String.raw`<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#06080d"><title>RugSniper · Serveur</title>
<style>
:root{--bg:#06080d;--p:#ff3df2;--c:#22d3ee;--g:#34d399;--y:#facc15;--t:#e8ecf4;--m:#7d8799}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(1200px 500px at 50% -10%,#1a1030,var(--bg));color:var(--t);font:14px/1.4 -apple-system,system-ui,sans-serif;padding:14px;padding-bottom:60px;overflow-x:hidden}
.mono{font-family:ui-monospace,Menlo,monospace}.tiny{font-size:11px}.muted{color:var(--m)}
.panel{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);border-radius:14px;padding:12px;margin-bottom:10px;backdrop-filter:blur(6px)}
.pl{display:flex;justify-content:space-between;align-items:center;font-size:11px;letter-spacing:.08em;color:var(--m);margin-bottom:8px}
.big{font-size:30px;font-weight:700}.pos{color:var(--g)}.neg{color:var(--p)}
.chip{border:1px solid rgba(255,255,255,.2);border-radius:99px;padding:2px 8px;font-size:11px}.ok{color:var(--g);border-color:var(--g)}.bad{color:var(--p);border-color:var(--p)}
button{background:linear-gradient(90deg,var(--p),var(--c));border:0;border-radius:12px;color:#fff;font-weight:700;padding:12px 16px;font-size:15px;width:100%}
button.sec{background:rgba(255,255,255,.08)}button.red{background:#7f1d3a}
.row{display:flex;gap:8px;align-items:center;justify-content:space-between}.row>*{flex:1}
.pos-row,.tr-row{display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid rgba(255,255,255,.06)}
.log{max-height:260px;overflow:auto;font-size:11px}.log div{padding:2px 0;border-top:1px solid rgba(255,255,255,.05);word-break:break-word}
input{background:#0d1220;border:1px solid rgba(255,255,255,.15);color:var(--t);border-radius:10px;padding:10px;width:100%;font-size:15px}
label{display:block;font-size:11px;color:var(--m);margin:8px 0 2px}
</style></head><body>
<div id="login" class="panel" hidden>
  <div class="pl mono"><span>RUGSNIPER · SERVEUR</span></div>
  <p class="muted">Entre le jeton d'accès de ton serveur (variable TOKEN, ou affiché dans les logs au premier démarrage).</p>
  <input id="tok" type="password" placeholder="Jeton d'accès" autocomplete="off"><div style="height:8px"></div>
  <button id="go">Se connecter</button><p id="lerr" class="neg tiny"></p>
</div>
<div id="app" hidden>
  <div class="panel">
    <div class="pl mono"><span>BOT_SERVER // <span id="st">—</span></span><span class="chip ok">SIMULATION · 24H/24</span></div>
    <div class="muted tiny">CAPITAL TOTAL (SOL)</div><div class="big mono" id="eq">—</div>
    <div class="muted tiny" style="margin-top:6px">PNL DU JOUR (RÉALISÉ + LATENT)</div><div class="big mono" id="pnl" style="font-size:24px">—</div>
    <svg id="spark" viewBox="0 0 300 50" width="100%" height="50" preserveAspectRatio="none"></svg>
    <div class="muted tiny mono" id="stats"></div><div style="height:10px"></div>
    <div class="row"><button id="start">▶ Lancer</button><button id="stop" class="sec">■ Arrêter</button></div>
  </div>
  <div class="panel"><div class="pl mono"><span>GARDE-FOUS</span><span class="chip" id="gate">—</span></div><div id="gateinfo" class="tiny mono muted"></div></div>
  <div class="panel"><div class="pl mono"><span>POSITIONS OUVERTES</span><span id="npos"></span></div><div id="pos"></div></div>
  <div class="panel"><div class="pl mono"><span>CERVEAU</span><span id="regime"></span></div><div id="funnel" class="tiny mono muted"></div></div>
  <div class="panel"><div class="pl mono"><span>DERNIERS TRADES</span></div><div id="trades"></div></div>
  <div class="panel"><div class="pl mono"><span>JOURNAL</span></div><div id="logs" class="log mono"></div></div>
  <div class="panel"><div class="pl mono"><span>RÉGLAGES RAPIDES</span></div><div id="set"></div><div style="height:10px"></div><button id="save" class="sec">Enregistrer</button><p id="sres" class="tiny muted"></p></div>
  <button id="panic" class="red">VENDRE TOUT</button>
  <p class="tiny muted mono" id="foot" style="text-align:center"></p>
</div>
<script>
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let token=null;try{token=localStorage.getItem('rs.srv.tok')}catch{}
const sg=(v,d=4)=>(v>=0?'+':'')+Number(v).toFixed(d);
async function api(p,body){const r=await fetch(p,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 if(r.status===401){token=null;try{localStorage.removeItem('rs.srv.tok')}catch{};show();throw new Error('jeton invalide')}return r.json()}
function show(){$('login').hidden=!!token;$('app').hidden=!token}
$('go').onclick=async()=>{token=$('tok').value.trim();try{await api('/api/state');try{localStorage.setItem('rs.srv.tok',token)}catch{};show();tick()}catch{$('lerr').textContent='Jeton refusé'}};
let formBuilt=false;
function render(d){
 $('st').textContent=d.running?'ACTIF':'ARRÊTÉ';$('st').className=d.running?'pos':'neg';
 $('eq').textContent=d.equity==null?'—':d.equity.toFixed(4);
 $('pnl').textContent=sg(d.dayPnl);$('pnl').className='big mono '+(d.dayPnl>=0?'pos':'neg');
 const c=d.curve||[];if(c.length>1){const lo=Math.min(...c),hi=Math.max(...c),r=(hi-lo)||1;$('spark').innerHTML='<polyline fill="none" stroke="#22d3ee" stroke-width="2" points="'+c.map((v,i)=>(i/(c.length-1)*300).toFixed(1)+','+(46-(v-lo)/r*42).toFixed(1)).join(' ')+'"/>'}
 const s=d.stats;$('stats').textContent=s.trades+' TRADES · WIN '+(s.winRate==null?'—':Math.round(s.winRate*100)+'%')+' · TOTAL '+sg(s.totalPnl)+' SOL';
 $('gate').textContent=d.gate.pass?'PASS':'BLOCK';$('gate').className='chip '+(d.gate.pass?'ok':'bad');
 $('gateinfo').innerHTML=(d.gate.pass?'':d.gate.blocks.map(b=>'<div class="neg">⛔ '+esc(b)+'</div>').join(''))+d.gate.info.tradesToday+' trades aujourd’hui · pertes d’affilée '+d.gate.info.streak+' · exposition '+d.gate.info.exposurePct.toFixed(0)+'%';
 $('npos').textContent=d.positions.length;
 $('pos').innerHTML=d.positions.length?d.positions.map(p=>'<div class="pos-row mono"><span>'+esc(p.sym)+' <span class="muted tiny">'+esc(p.chain)+' · '+Math.round((d.now-p.openedAt)/1000)+'s</span></span><span class="'+(p.pnlPct>=0?'pos':'neg')+'">'+(p.pnlPct>=0?'+':'')+p.pnlPct.toFixed(1)+'% <span class="muted tiny">('+p.solIn.toFixed(3)+')</span></span></div>').join(''):'<div class="muted tiny mono">AUCUNE POSITION — LE BOT ATTEND LA BONNE OCCASION</div>';
 $('regime').textContent='MARCHÉ '+String(d.regime).toUpperCase();
 const f=d.funnel;$('funnel').textContent=f.analysed?f.analysed+' analysés → −'+f.filtered+' filtres → −'+f.quality+' qualité → −'+f.timing+' timing → −'+f.brain+' cerveau → '+f.bought+' achetés':'EN ATTENTE DE DONNÉES';
 $('trades').innerHTML=d.trades.length?d.trades.map(t=>'<div class="tr-row mono"><span>'+esc(t.sym)+' <span class="muted tiny">'+esc(t.reason||'')+'</span></span><span class="'+(t.pnlSol>=0?'pos':'neg')+'">'+sg(t.pnlSol)+' ('+(t.pct>=0?'+':'')+t.pct.toFixed(0)+'%)</span></div>').join(''):'<div class="muted tiny mono">AUCUN TRADE</div>';
 $('logs').innerHTML=d.logs.map(l=>'<div class="'+(l.level==='err'?'neg':l.level==='ok'?'pos':'')+'">'+new Date(l.t).toLocaleTimeString('fr-FR')+' '+esc(l.msg)+'</div>').join('');
 if(!formBuilt){formBuilt=true;$('set').innerHTML=Object.entries(d.settings).map(([k,v])=>'<label>'+esc(k)+'</label><input data-k="'+esc(k)+'" type="number" step="any" value="'+esc(v)+'">').join('')}
 $('foot').textContent='SERVEUR EN LIGNE DEPUIS '+Math.round(d.uptimeS/60)+' MIN'+(d.scan?' · '+d.scan.watching+' TOKENS SUIVIS · '+d.scan.ms+' MS':'');
}
async function tick(){if(!token)return;try{render(await api('/api/state'))}catch{}}
$('start').onclick=async()=>{render(await api('/api/start',{}))};
$('stop').onclick=async()=>{render(await api('/api/stop',{}))};
$('panic').onclick=async()=>{if(confirm('Vendre toutes les positions ?'))render(await api('/api/panic',{}))};
$('save').onclick=async()=>{const p={};document.querySelectorAll('#set input').forEach(i=>{p[i.dataset.k]=Number(i.value)});const r=await api('/api/settings',p);$('sres').textContent=r.rejected&&r.rejected.length?'Refusés : '+r.rejected.join(', '):'Enregistré ✓'};
show();tick();setInterval(tick,2000);
</script></body></html>`;
