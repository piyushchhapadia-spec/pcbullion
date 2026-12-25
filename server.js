const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 3000);
const SOURCE_URL = 'https://kdbullion.in/';
const MARKUP_PER_10G = 1000;
const POLL_MS = 15000;
const DATA_FILE = path.join(__dirname, 'last-rate.json');
let state = { status:'SOURCE_UNAVAILABLE', sourceRate:null, finalRate:null, lastSuccess:null, checkedAt:null, message:'Waiting for first source check.' };
try { if (fs.existsSync(DATA_FILE)) { const saved=JSON.parse(fs.readFileSync(DATA_FILE,'utf8')); state={...state,...saved,status:'STALE',message:'Last saved rate retained; awaiting fresh verification.'}; } } catch {}

function strip(s) { return String(s||'').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim(); }
function extractExactProduct(html) {
  const re=/GOLD\s*999\s*\(\s*WITH\s+GST\s*\)/ig;
  let m;
  while ((m=re.exec(html))) {
    const start=m.index;
    const before=html.slice(Math.max(0,start-500),start);
    const after=html.slice(start,Math.min(html.length,start+1400));
    const trStart=before.toLowerCase().lastIndexOf('<tr');
    const trEnd=after.toLowerCase().indexOf('</tr>');
    let region=(trStart>=0 && trEnd>=0) ? before.slice(trStart)+after.slice(0,trEnd+5) : after.slice(0,500);
    const text=strip(region);
    const label='GOLD 999 (WITH GST)';
    const at=text.toUpperCase().indexOf(label);
    const tail=at>=0?text.slice(at+label.length):text;
    const n=tail.match(/(?:₹|INR\s*)?\s*([0-9]{1,3}(?:,[0-9]{2,3})+|[0-9]{5,7})(?:\.([0-9]{1,2}))?/i);
    if (!n) continue;
    const value=Number(n[1].replace(/,/g,'' )+(n[2]?'.'+n[2]:''));
    if (!Number.isFinite(value) || value<50000 || value>300000) throw new Error('Exact product found but price failed validation.');
    return value;
  }
  throw new Error('Could not find exact GOLD 999 (WITH GST) product row in homepage HTML.');
}
async function refresh() {
  const checkedAt=new Date().toISOString();
  try {
    const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),12000);
    let response;
    try { response=await fetch(SOURCE_URL,{signal:controller.signal,headers:{'User-Agent':'PCBullionRateMonitor/1.0','Accept':'text/html,application/xhtml+xml'}}); }
    finally { clearTimeout(timer); }
    if (!response.ok) throw new Error('KDBULLION returned HTTP '+response.status);
    const html=await response.text();
    const sourceRate=extractExactProduct(html);
    const finalRate=sourceRate+MARKUP_PER_10G;
    state={status:'LIVE',sourceRate,markup:MARKUP_PER_10G,finalRate,lastSuccess:checkedAt,checkedAt,message:'Exact KDBULLION GST-inclusive product row verified.'};
    fs.writeFileSync(DATA_FILE,JSON.stringify(state,null,2));
  } catch(e) {
    const cause=e && e.cause ? `; cause: ${e.cause.code||e.cause.name||'unknown'} ${e.cause.message||''}` : '';\n    state={...state,status:state.lastSuccess?'STALE':'SOURCE_UNAVAILABLE',checkedAt,message:`${e.name||'Error'}: ${e.message||e}${cause}`};
  }
}
function send(res,code,data,type='application/json; charset=utf-8') { res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','Access-Control-Allow-Origin':'*'}); res.end(type.startsWith('application/json')?JSON.stringify(data):data); }
const server=http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/api/health') return send(res,200,{ok:true,service:'PC BULLION'});
  if(u.pathname==='/api/rates/current') return send(res,200,state);
  if(u.pathname==='/api/rates/quote') {
    const grams=Number(u.searchParams.get('grams')||10);
    if(!Number.isFinite(grams)||grams<=0||grams>10000) return send(res,400,{error:'Invalid grams'});
    if(state.status!=='LIVE'||state.finalRate==null) return send(res,503,{error:'No currently verified live rate',status:state.status});
    return send(res,200,{grams,amount:Number((state.finalRate*grams/10).toFixed(2)),ratePer10g:state.finalRate,status:state.status});
  }
  if(u.pathname==='/') { try { return send(res,200,fs.readFileSync(path.join(__dirname,'public','index.html'),'utf8'),'text/html; charset=utf-8'); } catch { return send(res,500,'Frontend missing','text/plain'); } }
  if(u.pathname==='/styles.css') { try { return send(res,200,fs.readFileSync(path.join(__dirname,'public','styles.css'),'utf8'),'text/css; charset=utf-8'); } catch { return send(res,404,'Not found','text/plain'); } }
  return send(res,404,{error:'Not found'});
});
server.listen(PORT,'0.0.0.0',()=>console.log('PC BULLION listening on '+PORT));
refresh(); setInterval(refresh,POLL_MS);
