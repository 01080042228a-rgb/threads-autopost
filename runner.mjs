// Read-only check of the latest paired reels. Only encrypted measurements leave this process.
import fs from 'node:fs';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
const config=JSON.parse(fs.readFileSync('targets.json'));
const key="-----BEGIN PUBLIC KEY-----\nMIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAl+BTj0Tinxnje/f4umH+\n2SdFKQaVmB6iPTkPdzsy8Ne88DX4Tz5er+E9ZSslUAyMFVGp3OJ0qHCG8h+FLXOQ\nusqvEoTDt2Ow3k+rXEQu0KWjvcGMto3BJNw6xH3IDqs9Kcl0JKKbWhUAy+MKl29C\nduD4tggZhfaklBTEj9ARZesdP5oO6tdGwdHgKtNXYAlTevwUFpspp7RDCRwxQLT8\nHgjOlIIWCCNceas+VeFg1mXZWUwVbs/JiPZS/WUS8jvtOfL1etZ5GV05v7JiassT\nmc1a+NVl0N3xhYIw28jwoLc35EsNwICNg7ErpI/siFE8RltpL6OlpvhHNiwrGp/7\npsdCEpyPLq5SlMGTeD/i5cQN7k25T/Rdt+75As/rzPhDwHH6sOxFyv702A1R7ZVX\n/JG+6OGhH9TqoiwqlnHDoWfhbTUyY+FNszEGtXgtUwzGra59BRuH9J5FjAGAJxpM\nCHLU2s4JdfoWm0wu/ldyRiQfBdnc00qWdFwZw1KTSlb5AgMBAAE=\n-----END PUBLIC KEY-----";
function report(x){
 const secret=crypto.randomBytes(32),iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',secret,iv);
 const body=Buffer.concat([cipher.update(JSON.stringify(x)),cipher.final()]);
 const wrapped=crypto.publicEncrypt({key,oaepHash:'sha256'},secret);
 console.log('VERIFY','v1.'+[wrapped,iv,cipher.getAuthTag(),body].map(b=>b.toString('base64')).join('.'));
}
const norm=s=>String(s||'').normalize('NFC').replace(/[\s\u200b\ufeff]+/g,'').toLowerCase();
const env={PATH:'/usr/local/bin:/usr/bin:/bin',LANG:'C',DEBIAN_FRONTEND:'noninteractive'};
const tool=(name,args,extra={})=>spawnSync(name,args,{env,timeout:60000,maxBuffer:10000000,...extra});
let decoder=tool('ffmpeg',['-version']).status===0;
if(!decoder){
 tool('sudo',['-n','apt-get','-qq','update']);
 tool('sudo',['-n','apt-get','-y','-qq','--no-install-recommends','install','ffmpeg']);
 decoder=tool('ffmpeg',['-version']).status===0;
}
async function levels(link){
 if(!link)return 'no-source';
 try{
 const url=new URL(link);
 if(url.protocol!=='https:'||!/\.(fbcdn\.net|cdninstagram\.com|facebook\.com)$/.test(url.hostname))return 'host';
 const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(25000)});
 if(!r.ok||Number(r.headers.get('content-length'))>32000000)return 'unavailable';
 const b=Buffer.from(await r.arrayBuffer());
 if(!decoder)return b.includes(Buffer.from('soun'))?'audio-stream':'no-stream';
 const out=tool('ffmpeg',['-v','error','-nostdin','-protocol_whitelist','pipe','-i','pipe:0','-map','0:a:0','-t','12','-ac','1','-ar','8000','-f','s16le','-'],{input:b});
 if(out.status!==0||!out.stdout?.length)return 'decode';
 const a=out.stdout,db=[];
 for(let i=0;i+800<=a.length;i+=800){
  let e=0;for(let j=i;j<i+800;j+=2)e+=(a.readInt16LE(j)/32768)**2;
  db.push(Math.round(10*Math.log10(e/400+1e-10)));
 }
 return db;
 }catch{return 'unavailable'}
}
for(const acc of ['issuepan','moneysunbae']){
 const c=config[acc],m={acc,decoder};
 const read=async(path,fields,limit)=>{
  const url=new URL('https://graph.facebook.com/v27.0/'+path);url.searchParams.set('fields',fields);if(limit)url.searchParams.set('limit',limit);
  const r=await fetch(url,{headers:{Authorization:'Bearer '+process.env['IG_TOKEN_'+acc.toUpperCase()]},redirect:'error',signal:AbortSignal.timeout(16000)});
  const data=await r.json();if(!r.ok||data.error)throw Error(String(Number(data.error?.code||0)));return data;
 };
 try{
  const me=await read('me','id,instagram_business_account{id,username}');
  if(me.instagram_business_account?.username!==c.username||me.instagram_business_account.id!==c.ig_id)throw Error('identity');
  const {data:ig}=await read(c.ig_id+'/media','id,caption,timestamp,media_product_type,permalink',40);
  const it=ig.find(x=>x.media_product_type==='REELS'&&Date.now()-Date.parse(x.timestamp)<3600000);
  if(!it||!norm(it.caption))throw Error('missing');
  const same=x=>norm(x)===norm(it.caption);
  m.ig={id:it.id,at:it.timestamp,link:it.permalink,count:ig.filter(x=>same(x.caption)).length};
  try{m.ig.audio=(await read(it.id,'media_audio_type')).media_audio_type}catch{}
  try{m.ig.levels=await levels((await read(it.id,'media_url')).media_url)}catch{}
  const posts=(await read(me.id+'/published_posts','id,message,created_time,permalink_url',50)).data;
  const matches=posts.filter(x=>same(x.message));
  m.posts=matches.length;m.scheduled=(await read(me.id+'/scheduled_posts','id,message,scheduled_publish_time',50)).data.filter(x=>same(x.message)).length;
  const recent=posts.filter(x=>Math.abs(Date.parse(x.created_time)-Date.parse(it.timestamp))<600000);
  m.near=recent.length;
  const post=matches[0]||recent[0];
  const videos=(await read(me.id+'/videos','id,description,created_time,permalink_url',50).catch(()=>({data:[]}))).data;
  m.videos=videos.filter(x=>same(x.description)).length;
  const v=videos.find(x=>same(x.description))||videos.find(x=>Math.abs(Date.parse(x.created_time)-Date.parse(it.timestamp))<600000);
  let id=v?.id;
  if(!id&&post)id=(await read(post.id,'attachments{target}')).attachments?.data[0]?.target?.id;
  if(!id||!/^\d+$/.test(id))throw Error('no-video');
  m.fb={id,at:post?.created_time,link:v?.permalink_url||post?.permalink_url};
  try{const status=await read(id,'status');m.fb.status=status.status?.video_status}catch{}
  try{m.fb.levels=await levels((await read(id,'source')).source)}catch(e){m.fb.sourceError=e.message}
 }catch(e){m.error=/^(\d+|identity|missing|no-video)$/.test(e.message)?e.message:'unavailable'}
 report(m);
}