// 인스타 댓글 답글 자동 달기 (2026-12-17 사용자 결정 "설정 시작": 승인된 답글은 자동으로)
// queue/<계정>/ig_reply_queue.json 의 status:"wait" 항목을 답글로 달아요.
//   항목: { n, to, comment, post_url, text, comment_id?, status:"wait", approved_at }
//   comment_id 가 없으면 게시물 주소(post_url)와 댓글 단 사람(to)으로 댓글을 찾아요.
// 토큰: IG_TOKEN_<계정> (페이지 토큰, ig_oauth.yml 이 만들어 둠). LIVE=1 일 때만 실제로 달아요.
// 실패하면 텔레그램으로 복사용 답글을 보내 사용자가 직접 달 수 있게 해요.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
const V = 'v27.0';
const LIVE = process.env.LIVE === '1';
const NAME = { moneysunbae: '머니선배', issuepan: '이슈판', pawpick: 'PawPick' };
const read = f => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []);
const write = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n');
const shortcode = u => (String(u || '').match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|tv)\/([^/?#]+)/) || [])[1];

async function api(method, p, params, token) {
  const u = new URL(`https://graph.facebook.com/${V}/${p}`);
  const body = new URLSearchParams({ ...params, access_token: token });
  const r = method === 'GET'
    ? await fetch(u + '?' + body, { signal: AbortSignal.timeout(30000) })
    : await fetch(u, { method, body, signal: AbortSignal.timeout(30000) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j;
}

async function telegram(text) {
  const { TELEGRAM_BOT_TOKEN: t, TELEGRAM_CHAT_ID: c } = process.env;
  if (!t || !c) return;
  await fetch(`https://api.telegram.org/bot${t}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: c, text, disable_web_page_preview: true }),
  }).catch(() => {});
}

async function findComment(igId, token, it) {
  const code = shortcode(it.post_url);
  let url = `${igId}/media`;
  let params = { fields: 'permalink,comments.limit(100){id,username,text}', limit: '50' };
  for (let page = 0; page < 4; page++) {
    const j = await api('GET', url, params, token);
    for (const m of j.data || []) {
      if (code && shortcode(m.permalink) !== code) continue;
      const cs = (m.comments?.data || []).filter(c => c.username === it.to);
      if (cs.length) return (cs.find(c => it.comment && c.text === it.comment) || cs[0]).id;
      if (code) return null;
    }
    const next = j.paging?.cursors?.after;
    if (!next || !j.paging?.next) break;
    params = { ...params, after: next };
  }
  return null;
}

let changed = false;
for (const [acc, a] of Object.entries(config.accounts)) {
  const qf = path.join(root, 'queue', acc, 'ig_reply_queue.json');
  const q = read(qf);
  const todo = q.filter(r => r.status === 'wait');
  if (!todo.length) continue;
  const token = process.env[`IG_TOKEN_${acc.toUpperCase()}`];
  if (!a.ig_id || !token) { console.log(`${acc}: 인스타 토큰 또는 ig_id 없음`); continue; }
  for (const it of todo) {
    if (!LIVE) { console.log(`[연습] ${acc} #${it.n} @${it.to} ← ${it.text}`); continue; }
    try {
      const cid = it.comment_id || await findComment(a.ig_id, token, it);
      if (!cid) throw new Error('댓글을 찾지 못했어요(지워졌거나 주소가 달라요)');
      const j = await api('POST', `${cid}/replies`, { message: it.text }, token);
      Object.assign(it, { status: 'done', comment_id: cid, reply_id: j.id, done_at: new Date().toISOString() });
      console.log(`${acc} #${it.n} @${it.to} 답글 완료`);
    } catch (e) {
      Object.assign(it, { status: 'failed', error: String(e.message).slice(0, 200), failed_at: new Date().toISOString() });
      console.log(`${acc} #${it.n} 실패: ${it.error}`);
      await telegram(`⚠️ [${NAME[acc] || acc}] 인스타 답글 #${it.n} 자동 달기 실패: ${it.error}\n${it.post_url || ''}\n@${it.to}: ${it.comment || ''}\n\n↳ 직접 달 답글:\n${it.text}`);
    }
    changed = true;
  }
  if (changed) write(qf, q);
}
