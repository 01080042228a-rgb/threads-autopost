// Only a scheduled run may claim one owner-approved item. Pushes are read-only checks.
import { createHash } from "node:crypto"
import { pathToFileURL } from "node:url"
const relay="https://ilmanbo-pawpick-queue.01080042228a.workers.dev"
const api="https://graph.threads.net/v1.0/"
const account="pawpick.kr"
const clean=s=>String(s||"").replace(/\r\n/g,"\n").trim()
const url=s=>String(s||"").split(/[?#]/)[0].replace(/\/$/,"").replace("https://www.threads.net/","https://www.threads.com/")
const wait=n=>new Promise(r=>setTimeout(r,n))
async function request(u,init={}){
 const r=await fetch(u,{...init,redirect:"error",signal:AbortSignal.timeout(12000)})
 if(!r.ok)throw Error()
 return r.json()
}
export async function deliver(job,graph,checkInvite,pause=wait){
 let stage="input",sent=false
 try{
  const {text,topic,link}=job
  if(job.account!==account||!/^https:\/\/naver\.me\/[a-zA-Z0-9]+$/.test(link)||!text.endsWith("\n\n"+link)||text.slice(0,-link.length).includes("https://")||[...text].length>500||!topic||Date.now()-job.approved>10800000)throw Error()
  stage="invitation";if(!await checkInvite(link))throw Error()
  let target=""
  if(job.url){
   stage="source"
   const m=job.url.match(/^https:\/\/www\.threads\.com\/@([\w.]+)\/post\/[\w-]+$/)
   if(!m)throw Error()
   const page=await graph("profile_posts",{username:m[1],fields:"id,username,text,permalink,timestamp",limit:"50"})
   const post=page.data.find(p=>url(p.permalink)===job.url)
   if(!post||post.username!==m[1]||!/^\d+$/.test(post.id)||!(Date.parse(post.timestamp)>Date.now()-48*3600000)||createHash("sha256").update(clean(post.text)).digest("hex")!==job.sourceHash)throw Error()
   target=post.id
   stage="replies"
   const replies=await graph("me/replies",{fields:"id,replied_to,root_post,text",limit:"50"})
   if(replies.data.some(p=>[p.replied_to?.id,p.root_post?.id,p.replied_to,p.root_post].includes(target)||clean(p.text)===text)){stage="duplicate";throw Error()}
  }else{
   stage="history"
   const own=await graph("me/threads",{fields:"text",limit:"50"})
   if(own.data.some(p=>clean(p.text)===text)){stage="duplicate";throw Error()}
  }
  stage="prepare"
  const c=await graph("me/threads",{media_type:"TEXT",text,...(target?{reply_to_id:target}:{topic_tag:topic})},true)
  if(!/^\d+$/.test(c.id))throw Error()
  let ready=false
  for(let n=0;n<9;n++){
   await pause(4500)
   const result=await graph(c.id,{fields:"status"})
   if(result.status==="FINISHED"){ready=true;break}
   if(result.status!=="IN_PROGRESS")break
  }
  if(!ready)throw Error()
  stage="publish";sent=true
  const ref=await graph("me/threads_publish",{creation_id:c.id},true)
  if(!/^\d+$/.test(ref.id))throw Error()
  stage="verify";await pause(3500)
  const info=await graph(ref.id,{fields:"username,text,timestamp,permalink,"+(target?"replied_to":"topic_tag")})
  if(info.username!==account||clean(info.text)!==text||!/^https:\/\/www\.threads\.com\/@pawpick\.kr\/post\/[\w-]+$/.test(url(info.permalink))||!Number.isFinite(Date.parse(info.timestamp))||(target?(info.replied_to?.id||info.replied_to)!==target:info.topic_tag!==topic))throw Error()
  return {state:"done",link:url(info.permalink),at:info.timestamp,reason:"verified"}
 }catch{return {state:sent?"unknown":"held",reason:stage}}
}
async function run(){
 const {ACTIONS_ID_TOKEN_REQUEST_URL:base,ACTIONS_ID_TOKEN_REQUEST_TOKEN:auth,THREADS_TOKEN_PAWPICK:token,LIVE,GITHUB_EVENT_NAME:event}=process.env
 const endpoint=new URL(base);endpoint.searchParams.set("audience",relay)
 const {value}=await request(endpoint,{headers:{authorization:"Bearer "+auth}})
 if(!value)throw Error()
 const send=(path,d)=>request(relay+"/bot/"+path,{method:"POST",headers:{authorization:"Bearer "+value,"content-type":"application/json"},body:JSON.stringify(d)})
 const graph=(path,data,post=false)=>{
  const form=new URLSearchParams({...data,access_token:token})
  return request(api+path+(post?"":"?"+form),post?{method:"POST",body:form}:{})
 }
 const checkInvite=async link=>{
  const r=await fetch(link,{signal:AbortSignal.timeout(11000)})
  if(!r.ok||!["m.cafe.naver.com","cafe.naver.com"].includes(new URL(r.url).hostname))return false
  const html=await r.text()
  return ["일만보","31835949","카페 가입하기"].every(s=>html.includes(s))&&!/(만료된 초대|유효하지 않은 초대|초대 인원을 초과)/.test(html)
 }
 let connected=false
 try{if(token)connected=(await graph("me",{fields:"username"})).username===account}catch{}
 const live=event==="workflow_run"&&LIVE==="1"
 const {job}=await send("next",{connected,live})
 if(!connected)throw Error()
 if(!live||!job){console.log("Account and relay verified. No delivery.");return}
 const result=await deliver(job,graph,checkInvite)
 await send("finish",{key:job.key,...result})
 if(result.state!=="done")throw Error()
 console.log("Receipt verified.")
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)run().catch(()=>{console.error("Verification or delivery incomplete. Inspect the private review page. No automatic replay.");process.exitCode=1})
