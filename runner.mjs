import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const origin='https://mobile-review-desk-dfa9e5cd7d.01080042228a.workers.dev';
const base='https://graph.facebook.com/v27.0/';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const need=(v,why='invalid')=>{if(!v)throw Error(why);return v};
const number=id=>need(/^\d+$/.test(id))&&String(id);
async function request(url,headers,body){
 const r=await fetch(url,{headers,method:body?'POST':'GET',body,redirect:'error',signal:AbortSignal.timeout(30000)});
 const data=await r.json();
 need(r.ok&&!data.error,'http-'+r.status+'-'+Number(data.error?.code||0));
 return data;
}
export function graph(token){
 return async (endpoint,params={},post=false)=>{
  const form=new URLSearchParams(params);
  return request(base+endpoint+(post?'':'?'+form),{Authorization:'Bearer '+token},post?form:undefined);
 };
}
export async function identify(api,config){
 const page=await api('me',{fields:'id,instagram_business_account{id,username}'});
 const user=page.instagram_business_account;
 need(user?.username===config.username&&number(user.id)===String(config.ig_id),'identity');
 return {ig:number(user.id),fb:number(page.id)};
}
const norm=s=>String(s||'').normalize('NFC').replace(/\s+/g,'').toLowerCase();
export async function guard(api,ids,channel,caption){
 const paths=channel==='ig'?[[ids.ig+'/media','id,caption,timestamp']]:[[ids.fb+'/published_posts','id,message,created_time'],[ids.fb+'/scheduled_posts','id,message,scheduled_publish_time']];
 for(const [path,fields] of paths){
  const result=await api(path,{fields,limit:75});
  need(Array.isArray(result.data),'read');
  if(caption)need(!result.data.some(x=>norm(x.caption||x.message)===norm(caption)),'duplicate');
 }
}
async function desk(date,b){
 const url=new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
 url.searchParams.set('audience',origin);
 const {value}=await request(url,{Authorization:'Bearer '+process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN});
 return request(origin+'/social/'+date+'/runner',{Authorization:'Bearer '+need(value),'Content-Type':'application/json'},JSON.stringify(b));
}
const safe=e=>/^(?:http-\d+-\d+|identity|invalid|duplicate|read|expired|processing|denied)$/.test(e?.message)?e.message:'unavailable';
export async function probe(config){
 let failed=false;
 for(const [acc,c] of Object.entries(config)){
  const api=graph(need(process.env['IG_TOKEN_'+acc.toUpperCase()]));
  try{
   const ids=await identify(api,c);
   for(const channel of ['ig','fb'])try{await guard(api,ids,channel);console.log(acc,channel,'ok')}catch(e){failed=true;console.log(acc,channel,safe(e))}
  }catch(e){failed=true;console.log(acc,safe(e))}
 }
 need(!failed);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const config=JSON.parse(fs.readFileSync('targets.json'));
  need((await desk('2026-12-24',{action:'probe'})).ok);
  console.log('verified');
 }catch(e){console.log(safe(e));process.exitCode=1}
}
