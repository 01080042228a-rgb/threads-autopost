// 스레드 자동 발행 (GitHub Actions에서 15분마다 실행)
// queue/<계정>/<날짜>/posts.json 에서 시각이 된 글을 Threads API로 올리고 status를 done으로 바꿔요.
// 안전장치: 저장소 변수 LIVE=1 일 때만 실제로 올려요. 그 밖에는 무엇을 올릴지 기록만 해요.
import fs from 'fs';
import path from 'path';

const API = 'https://graph.threads.net/v1.0';
const LIVE = process.env.LIVE === '1';
const LATE_LIMIT_MIN = 180;   // 예정보다 3시간 넘게 늦었으면 올리지 않고 late로 표시 (뉴스가 식음)
const MAX_PER_RUN = 3;        // 한 번 실행에 최대 3개
const RAW = `https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY}/${process.env.GITHUB_REF_NAME || 'main'}`;
const config = JSON.parse(fs.readFileSync('config.json', 'utf8'));

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(method, url, params) {
  const body = method === 'POST' ? new URLSearchParams(params) : undefined;
  const u = method === 'GET' ? `${url}?${new URLSearchParams(params)}` : url;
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
      if (now - due > LATE_LIMIT_MIN * 60000) { p.status = 'late'; changed = true; continue; }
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
        const c = await call('POST', `${API}/${me.id}/threads`, { ...(p.image ? { media_type: 'IMAGE', image_url: image } : { media_type: 'TEXT' }), text: p.text, ...(p.topic && { topic_tag: p.topic }), access_token: token });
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
      } catch (e) {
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
console.log(LIVE ? `완료: ${posted}개 올림` : '연습 모드(LIVE≠1): 아무것도 올리지 않았어요');
if (errors.length) {
  console.error(errors.join('\n'));
  await notify(`⚠️ 스레드 자동 발행 문제\n${errors.join('\n')}`);
}
