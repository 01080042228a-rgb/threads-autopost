import test from 'node:test';
import assert from 'node:assert/strict';
import {threadReactions,igReactions,due} from './reactions.mjs';
const now=Date.parse('2026-12-30T12:00:00Z'),t=h=>new Date(now-h*3600000).toISOString();
test('댓글과 내 답글을 읽고 이름은 남기지 않는다',async()=>{
 const calls=[];
 const get=async(ch,token,route,params)=>{calls.push(route);
  if(route==='me')return {id:'1',username:'our'};
  if(route==='10/conversation')return params.after?{data:[]}:{data:[{id:'11',text:'저도요',username:'reader_kim',timestamp:t(30)},{id:'12',text:'ㅋㅋ 맞아',username:'our',timestamp:t(29),replied_to:{id:'11'}}],paging:{cursors:{after:'x'}}};
  if(route==='me/threads')return {data:[{id:'20'}]};
  if(route==='me/replies'){if(params.fields.includes('{'))throw Error('fields');return {data:[{id:'12',text:'ㅋㅋ 맞아',timestamp:t(29),has_replies:true,root_post:{id:'10'}},{id:'13',text:'방금',timestamp:t(2),root_post:{id:'99'}},{id:'14',text:'남의 글',timestamp:t(40),root_post:{id:'99'}},{id:'15',text:'직접 올린 글',timestamp:t(40),root_post:{id:'20'}}]}}
  if(route==='12/insights')return {data:[{name:'views',values:[{value:20}]},{name:'likes',values:[{value:3}]}]};
  throw Error('permission');};
 const r=await threadReactions('a',{username:'our'},'k',now,get,[{id:'10',timestamp:t(40)},{id:'9',timestamp:t(900)}]);
 assert.equal(r.state,'ok');assert.equal(r.comments.length,2);assert.equal(r.comments[1].who,'me');assert.equal(r.comments[1].parent,'11');
 assert(!JSON.stringify(r).includes('reader_kim')&&!JSON.stringify(r).includes('someone'));
 assert.deepEqual(r.mine.map(x=>[x.id,x.place]),[['12','own'],['14','other'],['15','own']]);
 assert.equal(r.mine[0].answered,true);assert.deepEqual(r.mine[0].values,{views:20,likes:3});assert.equal(r.mine[1].state,'permission');
 assert(!calls.includes('9/conversation'));
});
test('다른 계정 토큰이면 읽지 않는다',async()=>{
 const r=await threadReactions('a',{username:'our'},'k',now,async()=>({username:'x'}),[]);assert.equal(r.state,'identity');
 assert.equal((await igReactions('a',{username:'our'},'',now,null,null)).state,'not-connected');
});
test('인스타 댓글과 답글을 함께 읽는다',async()=>{
 const get=async(ch,k,route)=>route==='5'?{id:'5',username:'our'}:route==='5/media'?{data:[{id:'7',timestamp:t(50),caption:'c',comments_count:2},{id:'8',timestamp:t(50),comments_count:0}]}:
  {data:[{id:'71',text:'좋아요',username:'u',timestamp:t(40),like_count:1,replies:{data:[{id:'72',text:'고마워요',username:'our',timestamp:t(39)}]}}]};
 const r=await igReactions('a',{username:'our',ig_id:'5'},'k',now,get,()=>'h');
 assert.deepEqual(r.comments.map(c=>[c.id,c.parent,c.who==='me',c.likes]),[['71','',false,1],['72','71',true,null]]);
});
test('여섯 시간에 한 번',()=>{assert(due(now,0,'schedule'));assert(due(now,now,'push'));assert(!due(now+60000,now,'schedule'));});
