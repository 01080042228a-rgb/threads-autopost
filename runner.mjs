import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const origin='https://mobile-review-desk-dfa9e5cd7d.01080042228a.workers.dev';
const base='https://graph.facebook.com/v27.0/';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const need=(v,why='invalid')=>{if(!v)throw Error(why);return v};
const number=id=>need(/^\d+$/.test(id))&&String(id);
async function request(url,headers,body){
 const r=await fetch(url,{headers,method:body?'POST':'GET',body,redirect:'error',signal:AbortSignal.timeout(30000)});
 // Audio identifiers can exceed Number.MAX_SAFE_INTEGER.
 const data=JSON.parse((await r.text()).replace(/("(?:audio_id|id)"\s*:\s*)(\d{16,})(?=\s*[,}])/g,'$1"$2"'));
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
// Use only music returned for this professional account. Never send the caption
// to search, save a temporary preview URL or copy Instagram music to Facebook.
export function musicTerms(text){
 const body=text.normalize('NFC').replace(/https?:\/\/\S+|#\S+/g,'').trim();
 if(!body||/사망|추모|성범죄|사상자|숨진|숨졌|실종|자살|참사|살인|비극|장례|유가족|학대|폭격|중태|부고/.test(body))return [];
 const lead=body.split(/\n\s*\n/)[0].slice(0,120);
 const rules=[
  [/화재|불길|산불|의인|구조대|건강|검진|병원|치료|간병|기부|금연|의료/,['gentle piano','peaceful piano']],
  [/스포츠|야구|축구|농구|월드컵|우승|NBA|선수|🏀/i,['sport','workout']],
  [/피싱|사기|해킹|불법|제재|폭락|수사|의회|규제|법안|통제|금지|관세/,['suspense','investigation']],
  [/게임|로봇|반도체|스마트폰|인공지능|기술|AI칩/,['arcade','synthwave']],
  [/빌려|손절|후회|야근|본전|불안|손실|퇴사|걱정|이별|갈등|스트레스/,['melancholy','reflective']],
  [/취소|위약금|대출|환불|세금|보험료|정책|전기료|전기요금|정부|예산|금리|결제일|명세서|기한/,['minimal','lofi']],
  [/여행|비행기|고속도로|기차|공항|드라이브|휴가|개통/,['road trip','travel']],
  [/선물|장려금|청년|지원|혜택|합격|할인|보너스|축하|환급|축제/,['optimistic','happy']],
  [/회식|송년회|친구|크리스마스|데이트|웃음|ㅋㅋ|당황|착각|현타/,['playful','funky']],
  [/월급|통장|재테크|카드값|투자|지출|연봉|절약|주식|저축|소비/,['groove','jazz']],
  [/확인|방법|정리|체크|일상|가족/,['acoustic','chill']]
 ];
 return (rules.find(([r])=>r.test(lead))||rules.find(([r])=>r.test(body)))?.[1]||[];
}
export function catalogRows(body){
 const out=new Map();
 function visit(v,depth){
  if(!v||typeof v!=='object'||depth>6)return;
  if(Array.isArray(v)){for(const row of v.slice(0,100))visit(row,depth+1);return}
  const id=String(v.audio_id??v.id??''),title=v.title??v.audio_title;
  if(/^\d{5,30}$/.test(id)&&typeof title==='string'&&title.trim()&&!v.is_explicit&&!v.is_unavailable&&
     (!v.audio_type||String(v.audio_type).toLowerCase()==='music')&&Number(v.duration_in_ms??v.duration_ms??60000)>=10000){
   const artist=v.display_artist||v.artist_name||v.artist?.name||v.artist;
   out.set(id,{id,title:title.toLowerCase(),...(typeof artist==='string'?{artist}:{})});
  }
  for(const x of Object.values(v))visit(x,depth+1);
 }
 visit(body,0);return [...out.values()];
}
export function pawMusic(j){
 const text=j.caption.normalize('NFC');
 if(/사망|추모|학대|사고로|무지개다리|별이 된|실종/.test(text))return [];
 const [title,artist]=String(j.song||'').split(/\s+[·|–—]\s+/).map(s=>s.trim());
 const preferred=title&&title.length<=90&&!/미정|미확정|미선정|미지정|없음|https?:|원본 오디오|오리지널 오디오/.test(title)?[{term:title,artist,preferred:true}]:[];
 const mood=/알람|깨워|기상/.test(text)?['happy morning','playful','cute']:
 /크리스마스|캐럴|산타|성탄/.test(text)?['christmas','playful']:
 /챌린지|춤|댄스|박자|리듬|포즈/.test(text)?['dance','funky']:
 /낮잠|잠들|졸린|꿈나라|포근/.test(text)?['soft piano','lullaby']:
 /뛰|달려|산책|신나/.test(text)?['upbeat','playful']:['playful','cute'];
 return [...preferred,...mood.map(term=>({term}))];
}
export async function selectAudio(api,ig,j,choice={}){
 const terms=j.acc==='pawpick'?pawMusic(j):musicTerms(j.caption).map(term=>({term}));
 const key=[...j.id].reduce((n,c)=>(n*31+c.codePointAt(0))>>>0,0);
 for(const {term,artist,preferred} of terms){
  if(Date.now()>j.due+(j.comic?240000:30000))break;
  const body=await api('ig_audio',{audio_type:'music',user_id:ig,search_query:term});
  const allowed=catalogRows(body).filter(x=>!/(explicit|horror|prank|sexy|murder|funeral|death|vulgar)/.test(x.title));
  if(preferred){
   const clean=s=>norm(s).replace(/[\p{P}\p{S}]/gu,'');
   const found=allowed.find(x=>clean(x.title)===clean(term)&&(!artist||artist.split(/[,&]/).every(a=>clean(x.artist).includes(clean(a)))));
   if(found){Object.assign(choice,found,{term});return found.id}
   continue;
  }
  const exact=allowed.filter(x=>x.title.replace(/[-_]/g,' ').includes(term));
  const pool=(exact.length?exact:allowed).filter(x=>x.id!==j.excludeTrack);
  if(pool.length){Object.assign(choice,pool[key%pool.length],{term});return choice.id}
 }
 return null;
}
async function instagramContainer(api,ig,j,video_url,delay,deadline,onAudio){
 let track=null;const choice={};
 try{track=await selectAudio(api,ig,j,choice)}catch{}
 // Only a draft container is created here. No retry ever calls media_publish twice.
 if(j.comic)need(track,'unavailable');
 for(const music of j.comic?[true,true]:track?[true,false]:[false]){
  try{
   const params={media_type:'REELS',share_to_feed:'true',video_url,caption:j.caption};
   // Meta asks for the AI label on photorealistic media only. Cartoons (comic) are exempt. 2027-01-01 user decision.
   if(j.acc==='pawpick')Object.assign(params,{...(j.comic?{}:{is_ai_generated:'true'}),cross_post_to_threads:'false'});
   else if(j.ai===true)params.is_ai_generated='true';
   if(music)params.audio_configuration=JSON.stringify({audio_id:track,audio_volume:75,video_volume:0});
   need(Date.now()<deadline,'expired');
   const draft=number((await api(ig+'/media',params,true)).id);
   for(let n=0;;n++){
    need(Date.now()<deadline&&n<60,'expired');
    const status=(await api(draft,{fields:'status_code'})).status_code;
    if(status==='FINISHED'){onAudio?.(music?choice:null);console.log(music?'AUDIO catalog':'AUDIO silent');return draft}
    need(status==='IN_PROGRESS'&&(!music||Date.now()<j.due+(j.comic?300000:60000)),'processing');await delay(10000);
   }
   }catch(e){
   if(!music||Date.now()>=deadline-30000||j.excludeTrack)throw e;
   if(j.comic){j={...j,excludeTrack:track};track=need(await selectAudio(api,ig,j),'unavailable')}
  }
 }
}
// Let the Instagram draft finish when the slot has enough lead time.
// Keep the original late-start budget, plus time to prepare the Page copy.
export function audioWindow(due,now){
 const extra=Math.max(0,Math.min(50000,due-now-95000));
 const until=Math.min(due+45000,now+75000+extra);
 return {until,waitMs:Math.max(0,Math.min(40000+extra,until-now-8000))};
}
// The desktop alone can sign a mix. Never create a second Page upload.
export async function facebookSource(j,send,sound,delay=wait){
 const fallback={grant:j.grant,mode:'silent'};
 if(!j.fbMusic||!sound||j.comic)return fallback;
 const {until,waitMs}=audioWindow(j.due,Date.now());
 if(until-Date.now()<10000)return fallback;
 const timed=async(p,ms)=>{
  let t;
  try{return await Promise.race([p,new Promise(resolve=>{t=setTimeout(()=>resolve(null),ms)})])}
  finally{clearTimeout(t)}
 };
 try{
  const choice=await timed(sound,waitMs);
  const key=x=>typeof x==='string'&&x.length<=160?x:'';
  const term=key(choice?.term)||(j.acc==='pawpick'?pawMusic(j).find(x=>!x.preferred)?.term:musicTerms(j.caption)[0]);
  if(!term)return fallback;
  const msg={action:'sound',id:j.id,channel:'fb',term,title:key(choice?.title),artist:key(choice?.artist)};
  for(let n=0;n<10&&Date.now()<until;n++){
   if(n)await delay(3000);
   if(Date.now()>=until)break;
   const r=await timed(send(msg),until-Date.now());
   if(!r?.ok)break;
   if(r.grant){
    if(/^[a-f0-9]{64}$/.test(r.grant)&&r.grant!==j.grant&&['exact','mood'].includes(r.mode))return r;
    break;
   }
  }
 }catch{}
 return fallback;
}
export async function publishPair(j,env){
 const pair={...env};
 if(j.fbMusic&&!j.comic&&j.targets.includes('fb')&&j.targets.includes('ig'))
  pair.sound=new Promise(resolve=>{pair.onAudio=resolve});
 const results=await Promise.all(j.targets.map(k=>publish(j,k,pair)));
 return results.every(Boolean);
}
export async function publish(j,channel,{api,ids,send,upload,delay=wait,sound,onAudio}){
 const ig=channel==='ig',act=(action,more={})=>send({action,id:j.id,channel,...more}).then(x=>need(x.ok,'denied'));
 let begun=false,attempted=false;
 try{
  const paw=j.acc==='pawpick',ai=paw&&!j.comic||j.ai===true;
  if(j.comic)need(paw&&channel==='ig'&&/^\d{4}-\d\d-\d\d__comic__pawpick__\d{4}-\d\d-\d\d$/.test(j.id)&&j.id.endsWith('__'+j.comic),'identity');
  else need((paw?/^\d{4}-\d\d-\d\d__ig__pawpick__03$/.test(j.id):['issuepan','moneysunbae'].includes(j.acc))&&['ig','fb'].includes(channel),'identity');
  const video_url=origin+(paw?'/social/paw/':'/social/')+j.id.slice(0,10)+'/'+j.grant+'.mp4';
  const deadline=j.due+585000;
  need(Date.now()>=j.due-360000&&Date.now()<deadline,'expired');
  await guard(api,ids,channel,j.caption);
  let video;
  if(ig){
   video=await instagramContainer(api,ids.ig,j,video_url,delay,deadline,onAudio);
  }else{
   const source=await facebookSource(j,send,sound,delay);
   if(j.fbMusic)console.log('FB_AUDIO',source.mode);
   need(Date.now()<deadline,'expired');
   video=number((await api('me/video_reels',{upload_phase:'start'},true)).video_id);
   await upload(video,video_url.replace('/'+j.grant+'.mp4','/'+source.grant+'.mp4'));
  }
  if(j.due>Date.now())await delay(j.due-Date.now());
  await guard(api,ids,channel,j.caption);
  need(Date.now()<deadline,'expired');
  attempted=true;await act('begin');begun=true;
  need(Date.now()<deadline,'expired');
  let result;
  if(ig)result=number((await api(ids.ig+'/media_publish',{creation_id:video},true)).id);
  else{
   const res=await api('me/video_reels',{video_id:video,upload_phase:'finish',video_state:'PUBLISHED',description:j.caption,...(ai?{is_ai_generated:'true'}:{})},true);
   need(res.success);result=video;
  }
  await act('finish',{state:'sent',result});
  if(ig)try{
   const info=await api(result,{fields:ai?'media_audio_type,is_ai_generated':'media_audio_type'});
   if(ai)console.log('AI_LABEL',info.is_ai_generated?'confirmed':'pending');
   console.log('AUDIO_VERIFY',info.media_audio_type==='MUSIC'?'music':info.media_audio_type==='ORIGINAL_SOUND'?'original':'pending');
  }catch{console.log('AUDIO_VERIFY pending')}
  return true;
 }catch(e){
  if(begun)await act('finish',{state:'unknown'}).catch(()=>{});
  else if(!attempted)await act('hold',{duplicate:e.message==='duplicate'}).catch(()=>{});
  return false;
 }finally{if(ig)onAudio?.(null)}
}
async function run(config){
 const kst=n=>new Date(Date.now()+32400000+n).toISOString().slice(0,10);
 const msg=JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH,'utf8')).head_commit?.message||'';
 const comicAnchor=/^Dispatch paw comic (\d{4}-\d\d-\d\d) \d+$/.exec(msg)?.[1];
 const dates=comicAnchor?[comicAnchor]:[...new Set([-600000,0,360000].map(kst))];
 const all=[];
 const paw=msg.startsWith('Dispatch paw ');
 for(const date of dates){
  const send=b=>desk((paw?'paw/':'')+date,b);
  const {list}=await send({action:'list'});
  for(const j of list){
   if(comicAnchor)need(j.acc==='pawpick'&&j.id===date+'__comic__pawpick__'+j.comic&&j.targets.length===1&&j.targets[0]==='ig'&&/^[a-f0-9]{64}$/.test(j.grant));
   else need(!j.comic&&(paw?j.acc==='pawpick'&&j.id===date+'__ig__pawpick__03':['issuepan','moneysunbae'].includes(j.acc))&&j.id.startsWith(date+'__ig__'+j.acc+'__')&&/^[a-f0-9]{64}$/.test(j.grant));
   all.push((async()=>{
    const token=need(process.env['IG_TOKEN_'+j.acc.toUpperCase()]);
    const api=graph(token),ids=await identify(api,config[j.acc]);
    const env={api,ids,send,upload:(video,url)=>transfer(token,video,url)};
    return publishPair(j,env);
   })());
  }
 }
 const settled=await Promise.allSettled(all);
 need(settled.every(r=>r.status==='fulfilled'&&r.value));
 // Deployment readiness without a publication grant. No caption, track or token in logs.
 if(!all.length)for(const acc of paw?['pawpick']:['issuepan','moneysunbae']){
  try{
   const api=graph(need(process.env['IG_TOKEN_'+acc.toUpperCase()]));
   const ids=await identify(api,config[acc]);
   if(paw){
    await guard(api,ids,'ig');await guard(api,ids,'fb');
    console.log('CATALOG identity-and-both-read-ok');
   }
   const sample=await api('ig_audio',{audio_type:'music',user_id:ids.ig,search_query:'piano'});
   console.log('CATALOG',catalogRows(sample).length?'ready':'empty');
  }catch(e){console.log('CATALOG',safe(e))}
 }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const config=JSON.parse(fs.readFileSync('targets.json'));
  await run(config);
 }catch(e){console.log(safe(e));process.exitCode=1}
}
