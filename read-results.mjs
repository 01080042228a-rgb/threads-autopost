// GET-only analytics. Independent of other jobs.
import fs from 'node:fs';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
const hour=3600000;
const canonical=s=>String(s||'').normalize('NFC').replace(/[\s\u200b\ufeff]+/g,'');
const fingerprint=s=>crypto.createHash('sha256').update(canonical(s)).digest('hex');
const names=['moneysunbae','issuepan','pawpick'];
export function seal(data,key){
 const secret=crypto.randomBytes(32),iv=crypto.randomBytes(12);
 const cipher=crypto.createCipheriv('aes-256-gcm',secret,iv);
 const body=Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final()]);
 const wrapped=crypto.publicEncrypt({key,oaepHash:'sha256'},secret);
 return 'v1.'+[wrapped,iv,cipher.getAuthTag(),body].map(b=>b.toString('base64')).join('.');
}
async function get(channel,token,route,params){
 const host=channel==='ig'?'https://graph.facebook.com/v27.0/':'https://graph.threads.net/v1.0/';
 if(!/^(me|[0-9]+)(\/(media|insights))?$/.test(route))throw Error('id');
 const url=new URL(host+route);url.search=new URLSearchParams(params);
 let response;
 for(let attempt=0;attempt<2;attempt++){
  try{
   response=await fetch(url,{method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(22000)});
   if(response.status<500||attempt)break;
  }catch{if(attempt)throw Error('network')}
  await new Promise(r=>setTimeout(r,1200));
 }
 const value=await response.json().catch(()=>({}));
 if(!response.ok||value.error)throw Error(({190:'auth',10:'permission',200:'permission',100:'fields',4:'limit',17:'limit',32:'limit'})[value.error?.code]||'unavailable');
 return value;
}
export function posts(acc){
 const out=[];
 for(const day of fs.readdirSync('queue/'+acc).filter(d=>/^\d{4}-\d\d-\d\d$/.test(d)).sort().slice(-7)){
  try{
   for(const p of JSON.parse(fs.readFileSync('queue/'+acc+'/'+day+'/posts.json','utf8')))
    if(p.status==='done'&&p.id&&p.posted_at)out.push({id:p.id,timestamp:p.posted_at,text:p.text,media_type:p.image?'IMAGE':'TEXT'});
  }catch{}
 }
 return out;
}
export async function collect(acc,ch,info,token,now,from,request=get,list=posts){
 const out={acc,ch,state:'ok',rows:[]};
 if(!token||!info?.username||ch==='ig'&&!/^\d+$/.test(String(info.ig_id||'')))return {...out,state:'not-connected'};
 const read=(route,params)=>request(ch,token,route,params);
 const eligible=x=>{const time=Date.parse(x.timestamp);return time<=now-48*hour&&time>=from-48*hour};
 try{
  let entries=[];
  if(ch==='ig'){
   const user=await read(String(info.ig_id),{fields:'id,username'});
   if(user.username!==info.username||String(user.id)!==String(info.ig_id))throw Error('identity');
   const result=await read(info.ig_id+'/media',{fields:'id,timestamp,media_type,media_product_type,caption',limit:'75'});
   entries=result.data.filter(eligible);
  }else{
   entries=list(acc).filter(eligible); 
   const user=await read('me',{fields:'id,username'});
   if(user.username!==info.username)throw Error('identity');
  }
  const metrics=ch==='ig'?['views','shares','saved','likes','comments']:['views','shares','reposts','quotes','likes','replies'];
  const seen=new Set();
  for(const p of entries.slice(0,45)){
   if(!/^\d+$/.test(p.id)||seen.has(String(p.id))||p.media_product_type==='STORY')continue;
   seen.add(String(p.id));
   const values={};
   const query=async keys=>{
    const r=await read(p.id+'/insights',{metric:keys.join(',')});
    if(!Array.isArray(r.data))throw Error('unavailable');
    for(const m of r.data){
     const v=m.values?.[0]?.value??m.total_value?.value;
     if(keys.includes(m.name)&&Number.isSafeInteger(v)&&v>=0)values[m.name]=v;
    }
   };
   try{
    try{await query(metrics)}catch(e){
     if(e.message!=='fields')throw e;
     await query(ch==='ig'?['views','shares','saved']:['views','reposts','quotes','likes','replies']);
    }
    if(!Object.keys(values).length){out.state='missing';continue}
    const type=ch==='ig'?p.media_product_type==='REELS'?'reel':p.media_type==='CAROUSEL_ALBUM'?'carousel':'feed':p.media_type==='IMAGE'?'photo':'text';
    out.rows.push({id:String(p.id),time:Date.parse(p.timestamp),type,hash:fingerprint(ch==='ig'?p.caption:p.text),values});
   }catch(e){
    out.state=e.message;
    if(['auth','permission','limit','network'].includes(e.message))break;
   }
  }
 }catch(e){out.state=e.message}
 if(!/^(ok|not-connected|auth|permission|limit|fields|missing|identity|network|unavailable)$/.test(out.state))out.state='unavailable';
 return out;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const config=JSON.parse(fs.readFileSync('config.json','utf8')).accounts;
  const key=fs.readFileSync('insights-public.pem');
  const now=Date.now(),prior=Number(process.env.PREVIOUS)||0;
  // Initial connection check only. Older observations must be kept apart from the 48h cohort.
  const from=process.env.GITHUB_EVENT_NAME==='push'?now-24*hour:Math.max(now-24*hour,Math.min(now-2*hour,prior-60000));
  const results=await Promise.all(names.flatMap(acc=>['ig','thread'].map(ch=>collect(acc,ch,config[acc],process.env[(ch==='ig'?'IG':'THREADS')+'_TOKEN_'+acc.toUpperCase()],now,from))));
  fs.writeFileSync('result.sealed',seal({v:1,now,results},key),{flag:'wx'});
 }catch{console.error('Collection could not complete.');process.exitCode=1}
}
