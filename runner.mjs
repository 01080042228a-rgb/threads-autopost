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
async function transfer(token,video,url){
 const r=await request('https://rupload.facebook.com/video-upload/v27.0/'+number(video),
  {Authorization:'OAuth '+token,file_url:url},new Uint8Array(0));
 need(r.success);
}
export async function publish(j,channel,{api,ids,send,upload,delay=wait}){
 const ig=channel==='ig',act=(action,more={})=>send({action,id:j.id,channel,...more}).then(x=>need(x.ok,'denied'));
 let begun=false,attempted=false;
 try{
  const video_url=origin+'/social/'+j.id.slice(0,10)+'/'+j.grant+'.mp4';
  const deadline=j.due+585000;
  need(Date.now()>=j.due-360000&&Date.now()<deadline,'expired');
  await guard(api,ids,channel,j.caption);
  let video;
  if(ig){
   need(['issuepan','moneysunbae'].includes(j.acc),'identity');
   video=number((await api(ids.ig+'/media',{media_type:'REELS',share_to_feed:'true',video_url,caption:j.caption},true)).id);
   for(let n=0;;n++){
    need(Date.now()<deadline&&n<60,'expired');
    const status=(await api(video,{fields:'status_code'})).status_code;
    if(status==='FINISHED')break;
    need(status==='IN_PROGRESS','processing');await delay(10000);
   }
  }else{
   video=number((await api('me/video_reels',{upload_phase:'start'},true)).video_id);
   await upload(video,video_url);
  }
  if(j.due>Date.now())await delay(j.due-Date.now());
  await guard(api,ids,channel,j.caption);
  need(Date.now()<deadline,'expired');
  attempted=true;await act('begin');begun=true;
  need(Date.now()<deadline,'expired');
  let result;
  if(ig)result=number((await api(ids.ig+'/media_publish',{creation_id:video},true)).id);
  else{
   const res=await api('me/video_reels',{video_id:video,upload_phase:'finish',video_state:'PUBLISHED',description:j.caption},true);
   need(res.success);result=video;
  }
  await act('finish',{state:'sent',result});
  return true;
 }catch(e){
  if(begun)await act('finish',{state:'unknown'}).catch(()=>{});
  else if(!attempted)await act('hold',{duplicate:e.message==='duplicate'}).catch(()=>{});
  return false;
 }
}
async function run(config){
 const kst=n=>new Date(Date.now()+32400000+n).toISOString().slice(0,10);
 const dates=[...new Set([-600000,0,360000].map(kst))];
 const all=[];
 for(const date of dates){
  const send=b=>desk(date,b);
  const {list}=await send({action:'list'});
  for(const j of list){
   need(['issuepan','moneysunbae'].includes(j.acc)&&j.id.startsWith(date+'__ig__'+j.acc+'__')&&/^[a-f0-9]{64}$/.test(j.grant));
   all.push((async()=>{
    const token=need(process.env['IG_TOKEN_'+j.acc.toUpperCase()]);
    const api=graph(token),ids=await identify(api,config[j.acc]);
    const env={api,ids,send,upload:(video,url)=>transfer(token,video,url)};
    const results=await Promise.all(j.targets.map(k=>publish(j,k,env)));
    return results.every(Boolean);
   })());
  }
 }
 const settled=await Promise.allSettled(all);
 need(settled.every(r=>r.status==='fulfilled'&&r.value));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const config=JSON.parse(fs.readFileSync('targets.json'));
  await run(config);
 }catch(e){console.log(safe(e));process.exitCode=1}
}
