// 댓글·답글 반응 읽기 전용 수집 (2026-12-30 사용자 결정 "나한테 단 댓글이나 내가 단 댓글 답글 반응까지 분석"). 게시·답글·좋아요는 하지 않아요.
// 결과는 read-results.mjs 가 암호화해 저장하고, 다른 사람 이름은 남기지 않고 짧은 표시값으로만 바꿔요.
import crypto from 'node:crypto';
const hour = 3600000, day = 24 * hour;
const states = /^(ok|partial|not-connected|auth|permission|limit|fields|missing|identity|network|unavailable)$/;
const clean = e => states.test(e?.message) ? e.message : 'unavailable';
const mark = (acc, name) => crypto.createHash('sha256').update(acc + '/' + String(name || '').toLowerCase()).digest('hex').slice(0, 12);
const cut = s => String(s || '').slice(0, 240);
const id = v => /^\d{1,32}$/.test(String(v || '')) ? String(v) : '';
const count = v => Number.isSafeInteger(v) && v >= 0 ? v : null;
// 6시간에 한 번이면 충분해요. 정기 실행이 건너뛰어도 다음 실행에서 이어져요.
export const due = (now, prior, event) => event === 'push' || Math.floor(now / (6 * hour)) !== Math.floor((prior || 0) / (6 * hour));
async function pages(read, route, params, max) {
  const out = [];
  let after;
  for (let i = 0; i < max; i++) {
    const r = await read(route, { ...params, ...(after ? { after } : {}) });
    out.push(...(r.data || []));
    const next = r.paging?.cursors?.after;
    if (!next || next === after || !r.data?.length) break;
    after = next;
  }
  return out;
}
// own: 우리가 자동으로 올린 글 [{id, timestamp}] (기간 제한 없음)
export async function threadReactions(acc, info, token, now, request, own, until = Infinity) {
  const out = { acc, ch: 'thread', state: 'ok', comments: [], mine: [] };
  if (!token || !info?.username) return { ...out, state: 'not-connected' };
  const read = (route, params) => request('thread', token, route, params);
  const same = n => String(n || '').toLowerCase() === info.username.toLowerCase();
  try {
    const me = await read('me', { fields: 'id,username' });
    if (!same(me.username)) throw Error('identity');
    const ids = new Set(own.map(p => String(p.id)));
    // 휴대폰에서 직접 올린 글까지 '내 글'로 알아봐요. 목록을 못 읽으면 모르는 글로 남겨요.
    let known = false;
    try { for (const p of await pages(read, 'me/threads', { fields: 'id', limit: '100' }, 6)) ids.add(String(p.id)); known = true; } catch {}
    for (const p of own.filter(p => Date.parse(p.timestamp) > now - 8 * day)) {
      if (Date.now() > until) { out.state = 'partial'; break; }
      try {
        for (const c of await pages(read, p.id + '/conversation', { fields: 'id,text,username,timestamp,replied_to', reverse: 'false' }, 8))
          if (id(c.id)) out.comments.push({ id: id(c.id), post: String(p.id), parent: id(c.replied_to?.id), who: same(c.username) ? 'me' : mark(acc, c.username), text: cut(c.text), time: Date.parse(c.timestamp) });
      } catch (e) {
        // 지운 글 하나 때문에 전체를 실패로 적지 않아요.
        if (e.message === 'fields') { out.skipped = (out.skipped || 0) + 1; continue; }
        out.state = clean(e); if (['auth', 'permission', 'limit', 'network'].includes(out.state)) break;
      }
    }
    const params = { limit: '50', since: String(Math.floor((now - 14 * day) / 1000)) };
    let list;
    try { list = await pages(read, 'me/replies', { ...params, fields: 'id,text,timestamp,has_replies,replied_to,root_post{id,username}' }, 4); }
    catch (e) { if (e.message !== 'fields') throw e; list = await pages(read, 'me/replies', { ...params, fields: 'id,text,timestamp,has_replies,replied_to,root_post' }, 4); }
    // 하루가 지나야 반응을 비교할 수 있어요.
    for (const r of list.filter(r => id(r.id) && now - Date.parse(r.timestamp) >= day).slice(0, 80)) {
      if (Date.now() > until) { out.state = 'partial'; break; }
      const root = r.root_post?.id, by = r.root_post?.username;
      const row = { id: id(r.id), root: id(root), parent: id(r.replied_to?.id), place: ids.has(String(root)) || by && same(by) ? 'own' : root && (by || known) ? 'other' : 'unknown', text: cut(r.text), time: Date.parse(r.timestamp), ...(typeof r.has_replies === 'boolean' ? { answered: r.has_replies } : {}), values: {} };
      try {
        const v = await read(r.id + '/insights', { metric: 'views,likes,replies' });
        for (const m of v.data || []) { const n = count(m.values?.[0]?.value ?? m.total_value?.value); if (['views', 'likes', 'replies'].includes(m.name) && n !== null) row.values[m.name] = n; }
      } catch (e) { row.state = clean(e); if (['auth', 'limit', 'network'].includes(row.state)) { out.state = row.state; break; } }
      out.mine.push(row);
    }
  } catch (e) { out.state = clean(e); }
  return out;
}
export async function igReactions(acc, info, token, now, request, fingerprint, until = Infinity) {
  const out = { acc, ch: 'ig', state: 'ok', comments: [], mine: [] };
  if (!token || !info?.username || !id(info.ig_id)) return { ...out, state: 'not-connected' };
  const read = (route, params) => request('ig', token, route, params);
  try {
    const me = await read(String(info.ig_id), { fields: 'id,username' });
    if (me.username !== info.username) throw Error('identity');
    const media = (await read(info.ig_id + '/media', { fields: 'id,timestamp,caption,comments_count', limit: '90' })).data || [];
    for (const m of media.filter(m => m.comments_count > 0 && Date.parse(m.timestamp) > now - 8 * day)) {
      if (Date.now() > until) { out.state = 'partial'; break; }
      const add = (c, parent = '') => {
        if (id(c.id)) out.comments.push({ id: id(c.id), post: String(m.id), hash: fingerprint(m.caption), posted: Date.parse(m.timestamp), parent, who: c.username === info.username ? 'me' : mark(acc, c.username), text: cut(c.text), time: Date.parse(c.timestamp), likes: count(c.like_count) });
        for (const r of c.replies?.data || []) add(r, id(c.id));
      };
      try { for (const c of await pages(read, m.id + '/comments', { fields: 'id,text,timestamp,username,like_count,replies{id,text,timestamp,username,like_count}', limit: '50' }, 4)) add(c); }
      catch (e) { out.state = clean(e); if (['auth', 'permission', 'limit', 'network'].includes(out.state)) break; }
    }
  } catch (e) { out.state = clean(e); }
  return out;
}
