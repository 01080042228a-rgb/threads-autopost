import fs from 'node:fs';
const cfg=JSON.parse(fs.readFileSync('targets.json'));
let ok=true;
for(const acc of ['issuepan','moneysunbae']){
 const token=process.env['IG_TOKEN_'+acc.toUpperCase()];
 let canRead=false;
 for(const opt of [{user_id:cfg[acc].ig_id},{}]){
  try{
   const url=new URL('https://graph.facebook.com/v27.0/ig_audio');
   url.search=new URLSearchParams({audio_type:'music',...opt});
   const res=await fetch(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(12000)});
   const body=await res.json();
   const rows=body.data;
   if(res.ok&&Array.isArray(rows)&&rows.some(r=>/^\d+$/.test(r.audio_id||r.id)&&typeof r.title==='string')){
    console.log('Music catalog available',!!opt.user_id);canRead=true;break
   }
   console.log('Check',res.status,Number(body.error?.code||0),Array.isArray(rows));
  }catch{console.log('Unavailable')}
 }
 ok=ok&&canRead;
}
if(!ok)process.exitCode=1;