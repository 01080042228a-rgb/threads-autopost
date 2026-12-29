// 사용자가 휴대폰에서 직접 답한 댓글은 '답 안 한 댓글'에서 빼요 (2026-12-30 사용자 결정, 세 계정 공통).
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
// conversation: 글 하나에 달린 모든 답글 [{id, username, replied_to:{id}}]. 바뀐 개수를 돌려줘요.
export function markOwnerAnswered(comments, conversation, owner) {
  const parents = new Set(conversation.filter(c => same(c.username, owner) && c.replied_to?.id).map(c => String(c.replied_to.id)));
  let n = 0;
  for (const c of comments) if (c.status === 'new' && parents.has(String(c.id))) { c.status = 'answered'; c.by = 'owner'; n++; }
  return n;
}
// 댓글이 많은 글은 여러 쪽으로 나뉘어 와요. 끝까지(최대 20쪽) 읽어요.
export async function readConversation(get, max = 20) {
  const out = [];
  let after;
  for (let i = 0; i < max; i++) {
    const r = await get(after);
    out.push(...(r.data || []));
    const next = r.paging?.cursors?.after;
    if (!next || !r.data?.length || next === after) break;
    after = next;
  }
  return out;
}
// 이미 직접 답한 댓글의 초안을 골라내요.
export function dropAnswered(drafts, commentsOf) {
  return drafts.filter(d => !commentsOf(d.acc).some(c => String(c.id) === String(d.comment_id) && c.by === 'owner'));
}
