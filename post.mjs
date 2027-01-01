// 스레드 자동 발행 (GitHub Actions에서 15분마다 실행)
// queue/<계정>/<날짜>/posts.json 에서 시각이 된 글을 Threads API로 올리고 status를 done으로 바꿔요.
// 안전장치: 저장소 변수 LIVE=1 일 때만 실제로 올려요. 그 밖에는 무엇을 올릴지 기록만 해요.
import fs from 'fs';
import path from 'path';
import { lateTime } from './late-time.mjs';
import { markOwnerAnswered, readConversation } from './owner-replies.mjs';

const API = 'https://graph.threads.net/v1.0';
const LIVE = process.env.LIVE === '1';
const LATE_LIMIT_MIN = 180;   // 예정보다 3시간 넘게 늦었으면 올리지 않고 late로 표시 (뉴스가 식음)
const MAX_PER_RUN = 3;        // 한 번 실행에 최대 3개
const RAW = `https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY}/${process.env.GITHUB_REF_NAME || 'main'}`;
const config = JSON.parse(fs.readFileSync('config.json', 'utf8'));

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(method, url, params) {
  const body = method === 'POST' ? new URLSearchParams(params) : undefined;
  const u = method === 'GET' || method === 'DELETE' ? `${url}?${new URLSearchParams(params)}` : url;
  const r = await fetch(u, { method, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error?.message || `HTTP ${r.status}`);
  return j;
}
async function notify(msg) {
  const { TELEGRAM_BOT_TOKEN: t, TELEGRAM_CHAT_ID: c } = process.env;
  if (!t || !c) return;
  await fetch(`https://api.telegram.org/bot${t}/sendMessage`, { method: 'POST', body: new URLSearchParams({ chat_id: c, text: msg }) }).catch(() => {});
}

// 점검 모드: 토큰마다 계정 이름만 확인하고 끝 (아무것도 올리지 않음)
if (process.env.CHECK === '1') {
  let bad = 0;
  for (const [acc, info] of Object.entries(config.accounts)) {
    const token = process.env[info.secret];
    if (!token) { console.log(`${acc}: 토큰 없음`); bad++; continue; }
    try {
      const me = await call('GET', `${API}/me`, { fields: 'id,username', access_token: token });
      const ok = me.username === info.username;
      console.log(`${acc}: ${me.username} ${ok ? '✅ 맞음' : `❌ 기대 ${info.username}`}`);
      if (!ok) bad++;
    } catch (e) { console.log(`${acc}: ❌ ${e.message}`); bad++; }
  }
  process.exit(bad ? 1 : 0);
}

const now = Date.now();
let posted = 0;
const errors = [];
const done = [];
const BLOCK_RE = /API access blocked|access token|OAuth|session has expired|has not authorized/i;
const blocked = new Set();
let blockReason = '';
const moved = [];
// 그날(day=YYYY-MM-DD, KST) 슬롯 중 지금 이후이고, 같은 계정 그날 글(wait·done)이 안 쓰는 첫 시각
function nextFreeSlot(slots, day, posts) {
  const used = new Set(posts.filter(q => q.status === 'wait' || q.status === 'done').map(q => String(q.at).slice(11, 16)));
  for (const t of [...slots].sort()) {
    const iso = `${day}T${t}:00+09:00`;
    if (Date.parse(iso) >= now && !used.has(t)) return iso;
  }
  return null;
}
for (const [acc, info] of Object.entries(config.accounts)) {
  const dir = path.join('queue', acc);
  if (!fs.existsSync(dir)) continue;
  const token = process.env[info.secret];
  let me = null;
  for (const day of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, day, 'posts.json');
    if (!fs.existsSync(file)) continue;
    const posts = JSON.parse(fs.readFileSync(file, 'utf8'));
    let changed = false;
    for (const p of posts) {
      if (p.status !== 'wait') continue;
      const due = Date.parse(p.at);
      if (due > now) continue;
      if (now - due > LATE_LIMIT_MIN * 60000) {
        // 2026-12-10 사용자 결정("전부 적용"): 3시간 넘게 밀린 글은 버리지 않고 그날 남은 빈 슬롯으로 다시 잡아요. 빈 슬롯이 없을 때만 late.
        const slot = nextFreeSlot(info.thread_slots || [], day, posts) || lateTime(posts, p.no, day, now);
        if (slot) { const from = p.at; p.rescheduled_from = p.rescheduled_from || from; p.at = slot; changed = true; moved.push(`${info.username} ${p.no}: ${from.slice(11, 16)} → ${slot.slice(11, 16)}`); continue; }
        p.status = 'late'; changed = true; errors.push(`${acc} ${day} ${p.no}: 예정 시각보다 3시간 넘게 늦었고 오늘 남은 빈 시간이 없어서 안 올렸어요(late)`); continue;
      }
      if (posted >= MAX_PER_RUN) continue;
      const image = p.image ? `${RAW}/queue/${acc}/${day}/${encodeURIComponent(p.image)}` : '(글만)';
      if (!LIVE) { console.log(`[연습] ${acc} ${day} ${p.no} → ${image} (${p.text.length}자)`); continue; }
      if (!token) { errors.push(`${acc}: 토큰(${info.secret})이 없어요`); break; }
      try {
        if (!me) {
          me = await call('GET', `${API}/me`, { fields: 'id,username', access_token: token });
          if (me.username !== info.username) throw new Error(`토큰 계정이 ${me.username}이에요 (기대: ${info.username})`);
        }
        if ([...p.text].length > 500) throw new Error(`글이 500자를 넘어요 (${[...p.text].length}자)`);
        const c = await call('POST', `${API}/${me.id}/threads`, { ...(p.image ? { media_type: 'IMAGE', image_url: image } : { media_type: 'TEXT' }), text: p.text, ...(p.topic && { topic_tag: p.topic }), ...(p.image && p.ai === true && { is_made_with_ai: 'true' }), access_token: token });
        let st = 'IN_PROGRESS';
        for (let i = 0; i < 12 && st === 'IN_PROGRESS'; i++) {
          await sleep(5000);
          const s = await call('GET', `${API}/${c.id}`, { fields: 'status,error_message', access_token: token });
          st = s.status;
          if (st === 'ERROR') throw new Error(`이미지 처리 실패: ${s.error_message}`);
        }
        const pub = await call('POST', `${API}/${me.id}/threads_publish`, { creation_id: c.id, access_token: token });
        const link = await call('GET', `${API}/${pub.id}`, { fields: 'permalink', access_token: token }).catch(() => ({}));
        Object.assign(p, { status: 'done', id: pub.id, permalink: link.permalink || '', posted_at: new Date().toISOString() });
        // 답글 이어쓰기 (push_threads가 "---"로 나눈 칸). 실패해도 본글은 done으로 두고 알림만 보내요.
        let parent = pub.id;
        for (const [i, r] of (p.replies || []).entries()) {
          try {
            await sleep(3000);
            const rc = await call('POST', `${API}/${me.id}/threads`, { media_type: 'TEXT', text: r, reply_to_id: parent, access_token: token });
            await sleep(3000);
            const rp = await call('POST', `${API}/${me.id}/threads_publish`, { creation_id: rc.id, access_token: token });
            parent = rp.id;
          } catch (e) { errors.push(`${acc} ${day} ${p.no} 답글 ${i + 1}: ${String(e.message).slice(0, 200)}`); break; }
        }
        posted++;
        console.log(`올림 ${acc} ${day} ${p.no} ${p.permalink || pub.id}`);
        done.push(`${info.username} ${p.no} ${p.permalink || ''}`);
      } catch (e) {
        // 2026-12-09: 계정·앱 단위 차단("API access blocked", 토큰 만료 등)은 글 탓이 아니라서 횟수를 세지 않고 wait로 둬요.
        // 사용자가 developers.facebook.com에 로그인해 확인을 통과하면 다음 실행에서 자동으로 올라가요(3시간 안).
        if (BLOCK_RE.test(e.message)) { blocked.add(acc); blockReason ||= String(e.message).replace(/[A-Za-z0-9_-]{40,}/g, '…').slice(0, 160); console.error(`${acc}: 계정 차단 — ${e.message}`); break; }
        p.tries = (p.tries || 0) + 1;
        if (p.tries >= 3) p.status = 'error';
        p.error = String(e.message).slice(0, 300);
        errors.push(`${acc} ${day} ${p.no}: ${p.error}${p.status === 'error' ? ' (3번 실패, 멈춤)' : ''}`);
        if (/토큰 계정|access token|OAuth/i.test(p.error)) { changed = true; break; }
      }
      changed = true;
    }
    if (changed) fs.writeFileSync(file, JSON.stringify(posts, null, 2) + '\n');
  }
}
if (LIVE && !blocked.size) await replies();
if (LIVE && !blocked.size) await deletes();
// 차단 알림: 같은 차단은 처음 한 번만 (2026-12-25 사용자 "로그인도 여러번 요구하지마"). 실제로 글이 올라가야 "풀림"을 한 번 알려요
{
  const sf = path.join('queue', 'block_state.json'); // queue 안에 둬야 워크플로가 커밋해요
  const st = fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, 'utf8')) : {};
  let ch = false;
  if (blocked.size) {
    if (!st.since) { st.since = new Date().toISOString(); ch = true; }
    if (st.reason !== blockReason) { st.reason = blockReason; ch = true; }
    if (!st.notifiedAt) {
      await notify(`🚫 스레드 발행이 Meta에서 막혔어요 (${[...blocked].join(', ')})
글은 그대로 대기 중이에요. 폰이나 PC에서 developers.facebook.com 에 로그인해 '확인'을 통과하면 15분 안에 자동으로 올라가요.
(3시간 넘게 밀린 글은 그날 남은 빈 시간으로 자동으로 다시 잡혀요)`);
      st.notifiedAt = new Date().toISOString(); ch = true;
    }
  } else if (LIVE && st.since && posted) {
    await notify(`✅ 스레드가 다시 올라가고 있어요. 따로 확인하실 것 없어요.\n방금 올린 글 ${posted}개\n${done.slice(0, posted).join('\n')}\n아직 남은 글도 자동으로 올라가요.`);
    for (const k of Object.keys(st)) delete st[k]; ch = true;
  }
  if (ch) fs.writeFileSync(sf, JSON.stringify(st, null, 2) + '\n');
}
console.log(LIVE ? `완료: ${posted}개 올림` : '연습 모드(LIVE≠1): 아무것도 올리지 않았어요');
// 2026-12-09 사용자 결정(텔레그램 알림 줄이기): "✅ 올라감" 성공 알림은 보내지 않고, 실패·지연(⚠️)만 보내요
if (done.length) console.log(`올라감\n${done.join('\n')}`);
if (moved.length) {
  console.log(`다시 잡음\n${moved.join('\n')}`);
  await notify(`🔁 시간을 놓친 스레드를 오늘 빈 시간으로 다시 잡았어요\n${moved.join('\n')}`);
}
if (errors.length) {
  console.error(errors.join('\n'));
  await notify(`⚠️ 스레드 자동 발행 문제\n${errors.join('\n')}`);
}

// ── 댓글 (2026-12-08 사용자 결정: 답글 초안 → 사용자 승인 → 자동으로 달기) ──
// 1) 승인된 답글: queue/<계정>/reply_queue.json 의 status wait 항목을 reply_to_id 로 달아요(Claude가 사용자 승인 뒤에만 넣음).
// 2) 새 댓글 모으기: 매시 0~14분 실행 때만, 최근 3일 우리 글의 댓글을 queue/<계정>/comments.json 에 쌓고 새 댓글 수를 알려요.
//    필요한 권한: threads_read_replies(읽기)·threads_manage_replies(답글). 없으면 오류 알림이 와요.
async function replies() {
  const hourly = new Date().getUTCMinutes() < 15;
  const newCount = [];
  for (const [acc, info] of Object.entries(config.accounts)) {
    const token = process.env[info.secret];
    const dir = path.join('queue', acc);
    if (!token || !fs.existsSync(dir)) continue;
    let me;
    try { me = await call('GET', `${API}/me`, { fields: 'id,username', access_token: token }); } catch (e) { errors.push(`${acc} 댓글: ${e.message}`); continue; }
    if (me.username !== info.username) continue;
    // 1) 승인된 답글 달기 (한 번에 계정당 5개까지). 그 사이 사용자가 직접 답한 댓글은 달지 않아요.
    const qf = path.join(dir, 'reply_queue.json');
    if (fs.existsSync(qf)) {
      const q = JSON.parse(fs.readFileSync(qf, 'utf8'));
      let ch = false;
      for (const r of q.filter(r => r.status === 'wait').slice(0, 5)) {
        try {
          const own = await call('GET', `${API}/${r.comment_id}/replies`, { fields: 'id,username', access_token: token }).catch(() => ({}));
          if ((own.data || []).some(x => x.username === info.username)) { r.status = 'skipped'; r.by = 'owner'; ch = true; continue; }
          const c = await call('POST', `${API}/${me.id}/threads`, { media_type: 'TEXT', text: r.text, reply_to_id: r.comment_id, access_token: token });
          await sleep(3000);
          const pub = await call('POST', `${API}/${me.id}/threads_publish`, { creation_id: c.id, access_token: token });
          Object.assign(r, { status: 'done', id: pub.id, posted_at: new Date().toISOString() });
          done.push(`${info.username} 답글 → @${r.to || ''}: ${r.text.slice(0, 30)}`);
        } catch (e) {
          r.tries = (r.tries || 0) + 1; if (r.tries >= 3) r.status = 'error';
          r.error = String(e.message).slice(0, 200); errors.push(`${acc} 답글(${r.comment_id}): ${r.error}`);
        }
        ch = true; await sleep(2000);
      }
      if (ch) fs.writeFileSync(qf, JSON.stringify(q, null, 2) + '\n');
    }
    // 2) 새 댓글 모으기
    if (!hourly) continue;
    const cf = path.join(dir, 'comments.json');
    const known = fs.existsSync(cf) ? JSON.parse(fs.readFileSync(cf, 'utf8')) : [];
    const seen = new Set(known.map(c => c.id));
    const since = Date.now() - 3 * 86400000;
    // 오래된 글은 하루 두 번(한국 5시·11시)만, 답 안 한 댓글이 남은 글만 다시 확인해요.
    const deep = [2, 20].includes(new Date().getUTCHours());
    const open = new Set(known.filter(c => c.status === 'new' && Date.parse(c.timestamp) > Date.now() - 30 * 86400000).map(c => `${c.post_day}|${c.post_no}`));
    let added = 0, answered = 0;
    for (const day of fs.readdirSync(dir).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d))) {
      const file = path.join(dir, day, 'posts.json');
      if (!fs.existsSync(file)) continue;
      for (const p of JSON.parse(fs.readFileSync(file, 'utf8'))) {
        if (p.status !== 'done' || !p.id || (Date.parse(p.posted_at || p.at) < since && !(deep && open.has(`${day}|${p.no}`)))) continue;
        try {
          const conv = await readConversation(after => call('GET', `${API}/${p.id}/conversation`, { fields: 'id,text,username,timestamp,replied_to', reverse: 'false', ...(after ? { after } : {}), access_token: token }));
          for (const c of conv) {
            if (seen.has(c.id) || c.username === info.username) continue;
            known.push({ id: c.id, post_no: p.no, post_day: day, post_text: p.text.slice(0, 80), username: c.username, text: c.text || '', timestamp: c.timestamp, status: 'new' });
            seen.add(c.id); added++;
          }
          answered += markOwnerAnswered(known, conv, info.username);
        } catch (e) { errors.push(`${acc} ${day} ${p.no} 댓글 읽기: ${String(e.message).slice(0, 150)}`); break; }
        await sleep(500);
      }
    }
    if (added || answered) fs.writeFileSync(cf, JSON.stringify(known, null, 2) + '\n');
    if (added) newCount.push(`${info.username} ${added}개`);
    if (answered) console.log(`직접 답한 댓글 ${info.username} ${answered}개 → 답함`);
  }
  // 2026-12-09 사용자 결정(텔레그램 알림 줄이기): 새 댓글 알림은 보내지 않아요. 13:00 답글 초안 알림에서 한 번에 봐요
  if (newCount.length) console.log(`새 댓글: ${newCount.join(', ')}`);
}

// ── 글 삭제 (2026-12-11 사용자 결정 "삭제 권한도 새로 받아") ──
// queue/<계정>/delete_queue.json 의 status wait 항목({id, permalink, reason})을 지워요.
// Claude가 사용자 승인 뒤에만 넣어요. 필요한 권한: threads_delete. 지운 건 텔레그램으로 알려요.
async function deletes() {
  const gone = [];
  for (const [acc, info] of Object.entries(config.accounts)) {
    const token = process.env[info.secret];
    const qf = path.join('queue', acc, 'delete_queue.json');
    if (!token || !fs.existsSync(qf)) continue;
    const q = JSON.parse(fs.readFileSync(qf, 'utf8'));
    const todo = q.filter(d => d.status === 'wait');
    if (!todo.length) continue;
    try {
      const me = await call('GET', `${API}/me`, { fields: 'id,username', access_token: token });
      if (me.username !== info.username) { errors.push(`${acc} 삭제: 토큰 계정이 ${me.username}이에요`); continue; }
    } catch (e) { errors.push(`${acc} 삭제: ${e.message}`); continue; }
    for (const d of todo) {
      try {
        await call('DELETE', `${API}/${d.id}`, { access_token: token });
        Object.assign(d, { status: 'done', deleted_at: new Date().toISOString() });
        gone.push(`${info.username}: ${d.permalink || d.id}`);
      } catch (e) {
        d.tries = (d.tries || 0) + 1; if (d.tries >= 3) d.status = 'error';
        d.error = String(e.message).slice(0, 200); errors.push(`${acc} 삭제(${d.id}): ${d.error}`);
      }
    }
    fs.writeFileSync(qf, JSON.stringify(q, null, 2) + '\n');
  }
  if (gone.length) await notify(`🗑️ 스레드 글을 지웠어요\n${gone.join('\n')}`);
}
