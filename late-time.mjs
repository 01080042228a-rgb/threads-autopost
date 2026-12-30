// 예정 시각이 지난 뒤 승인한 글은 그날 새 시각을 바로 잡아요 (2026-12-30 사용자 결정 "고쳐줘").
const MIN = 60000;
const iso = t => new Date(t + 9 * 3600000).toISOString().slice(0, 16) + ':00+09:00';
// 지금부터 10분 뒤 이후, 같은 계정의 다른 글과 1시간(안 되면 30분, 10분) 이상 떨어진 첫 시각. 그날 23:50을 넘으면 null.
export function lateTime(posts, no, day, now) {
  const end = Date.parse(`${day}T23:50:00+09:00`);
  const busy = posts.filter(p => p.no !== no && ['wait', 'done'].includes(p.status))
    .map(p => Date.parse(p.status === 'done' ? p.posted_at || p.at : p.at))
    .filter(t => t > now - 60 * MIN);
  const start = Math.ceil((now + 10 * MIN) / (5 * MIN)) * 5 * MIN;
  for (const gap of [60, 30, 10])
    for (let t = start; t <= end; t += 5 * MIN)
      if (busy.every(b => Math.abs(b - t) >= gap * MIN)) return iso(t);
  return null;
}
// 방금 승인한 글(nos, 없으면 전부) 중 20분 넘게 지난 것만 옮겨요. 옮긴 목록을 돌려줘요.
export function retime(posts, nos, day, now) {
  const moved = [];
  const late = p => p.status === 'wait' && (!nos || nos.includes(p.no)) && now - Date.parse(p.at) > 20 * MIN;
  for (const p of posts.filter(late).sort((a, b) => a.at.localeCompare(b.at))) {
    const others = posts.filter(q => q === p || !late(q));
    const at = lateTime(others, p.no, day, now);
    if (!at) continue;
    p.rescheduled_from ??= p.at;
    moved.push({ no: p.no, from: p.at.slice(11, 16), to: at.slice(11, 16) });
    p.at = at;
  }
  return moved;
}
