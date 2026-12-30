// 스레드 초안 승인 → 예약 (2026-12-08 사용자 결정: "니가 스레드 글투로 글 작성 -> 작성된거 내가 승인해주면 -> 스레드에 니가 자동으로 예약 걸기")
// 두 계정을 한 번에: node approve.mjs 2026-12-09 머니선배=전부 이슈판=01,07
//   계정 이름: 머니선배·머니·moneysunbae / 이슈판·이슈·issuepan,  번호: 전부(all) 또는 02,04
// 사용자가 채팅에서 직접 승인한 번호만 넣어요. 승인 없이 실행하지 않아요.
import fs from 'fs';
import path from 'path';
import { retime } from './late-time.mjs';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));
const NAMES = { 머니선배: 'moneysunbae', 머니: 'moneysunbae', moneysunbae: 'moneysunbae', 이슈판: 'issuepan', 이슈: 'issuepan', issuepan: 'issuepan', PawPick: 'pawpick', 포픽: 'pawpick', pawpick: 'pawpick' };
const [date, ...picks] = process.argv.slice(2);
if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !picks.length) {
  console.error('사용법: node approve.mjs YYYY-MM-DD 머니선배=전부 이슈판=01,07');
  process.exit(1);
}
const git = (...a) => execFileSync('git', a, { cwd: root, stdio: 'inherit' });
git('pull', '--rebase', '-q');
for (const pick of picks) {
  const [name, nos = '전부'] = pick.split('=');
  const acc = NAMES[name];
  if (!acc) { console.error(`모르는 계정: ${name}`); process.exit(1); }
  const args = [path.join(root, 'push_threads.mjs'), acc, date];
  if (!/^(전부|all)$/i.test(nos)) args.push(nos);
  args.push('--no-push');
  execFileSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  // 예정 시각이 이미 지난 글은 그날 새 시각으로 (2026-12-30 사용자 결정)
  const file = path.join(root, 'queue', acc, date, 'posts.json'), posts = JSON.parse(fs.readFileSync(file, 'utf8'));
  const moved = retime(posts, /^(전부|all)$/i.test(nos) ? null : nos.split(','), date, Date.now());
  if (moved.length) {
    fs.writeFileSync(file, JSON.stringify(posts, null, 2) + '\n');
    console.log('새 시각: ' + moved.map(m => `${m.no} ${m.from} → ${m.to}`).join(', '));
  }
}
git('add', 'queue');
try { git('commit', '-q', '-m', `승인 예약 ${date} ${picks.join(' ')}`); } catch { console.log('바뀐 것 없음'); }
// GitHub 발행기가 그 사이 상태를 올렸으면 받아서 다시 push 해요.
for (let i = 1; ; i++) {
  try { git('push', '-q'); break; } catch (e) { if (i === 3) throw e; git('pull', '--rebase', '-q'); }
}
console.log('예약 완료: GitHub이 시각표대로 올려요(LIVE=1일 때).');
