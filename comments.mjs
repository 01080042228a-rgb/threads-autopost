// 스레드 댓글 답글: 초안 → 사용자 승인 → GitHub이 자동으로 달기 (2026-12-08 사용자 결정)
//   node comments.mjs list              새 댓글 보기(GitHub이 매시간 모아 둔 것). 두 계정 모두.
//   (Claude가 replies_draft.json 에 초안을 써요: [{n, acc, comment_id, to, comment, post_text, draft}])
//   node comments.mjs approve 1,3       승인한 번호만 답글 대기열에 넣고 push → 다음 실행(15분 안)에 달림
//   node comments.mjs approve 전부
//   node comments.mjs skip 2,4          답 안 할 댓글 표시
// 사용자가 채팅에서 직접 승인한 번호만 approve 해요.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { pcLock } from './pc-lock.mjs';
import { dropAnswered } from './owner-replies.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const git = (...a) => execFileSync('git', a, { cwd: root, stdio: 'inherit' });
const config = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
const NAME = { moneysunbae: '머니선배', issuepan: '이슈판', pawpick: 'PawPick' };
const [cmd, arg] = process.argv.slice(2);
const read = f => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []);
const write = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n');
// 2026-12-13 PawPick 추가: own_review 계정(PawPick)은 자기 검토 페이지에서 따로 다뤄요.
//   node comments.mjs list            → own_review 아닌 계정만(머니선배·이슈판, 예전과 같음)
//   node comments.mjs list pawpick    → 이름 준 계정만
//   REPLIES_DRAFT=<파일> 이면 그 답글 초안 파일을 써요(PawPick\review\replies_draft.json)
const draftFile = process.env.REPLIES_DRAFT || path.join(root, 'replies_draft.json');

if (cmd === 'list') {
  if (!await pcLock()) { console.error('다른 예약 작업이 진행 중이에요. 잠시 뒤 다시 실행해 주세요.'); process.exit(1); }
  git('pull', '--rebase', '-q');
  const out = [];
  const want = process.argv.slice(3);
  for (const acc of Object.keys(config.accounts).filter(a => want.length ? want.includes(a) : !config.accounts[a].own_review)) {
    for (const c of read(path.join(root, 'queue', acc, 'comments.json')).filter(c => c.status === 'new'))
      out.push({ acc, comment_id: c.id, to: c.username, comment: c.text, post_text: c.post_text, post: `${c.post_day} ${c.post_no}`, at: c.timestamp });
  }
  console.log(JSON.stringify(out, null, 2));
  console.log(`새 댓글 ${out.length}개`);
  // 사용자가 휴대폰에서 직접 답한 댓글의 초안은 지워요 (2026-12-30 사용자 결정)
  const drafts = read(draftFile), left = dropAnswered(drafts, acc => read(path.join(root, 'queue', acc, 'comments.json')));
  if (left.length < drafts.length) { write(draftFile, left); console.log(`직접 답한 댓글 초안 ${drafts.length - left.length}개 뺌`); }
} else if (cmd === 'approve' || cmd === 'skip') {
  const drafts = read(draftFile);
  const pick = /^(전부|all)$/i.test(arg || '') ? drafts.map(d => d.n) : String(arg || '').split(',').map(Number);
  const chosen = drafts.filter(d => pick.includes(d.n));
  if (!chosen.length) { console.error('번호가 맞지 않아요'); process.exit(1); }
  git('pull', '--rebase', '-q');
  for (const acc of new Set(chosen.map(d => d.acc))) {
    const cf = path.join(root, 'queue', acc, 'comments.json');
    const qf = path.join(root, 'queue', acc, 'reply_queue.json');
    const comments = read(cf), q = read(qf);
    for (const d of chosen.filter(d => d.acc === acc)) {
      const c = comments.find(c => c.id === d.comment_id);
      if (c) c.status = cmd === 'approve' ? 'answered' : 'skipped';
      if (cmd === 'approve' && !q.some(r => r.comment_id === d.comment_id))
        q.push({ comment_id: d.comment_id, to: d.to, text: d.draft, status: 'wait', approved_at: new Date().toISOString() });
    }
    write(cf, comments);
    if (cmd === 'approve') write(qf, q);
  }
  write(draftFile, drafts.filter(d => !pick.includes(d.n)));
  git('add', 'queue');
  try { git('commit', '-q', '-m', `댓글 답글 ${cmd} ${chosen.map(d => `${NAME[d.acc]}#${d.n}`).join(' ')}`); } catch {}
  git('push', '-q');
  console.log(cmd === 'approve' ? `${chosen.length}개 승인: 15분 안에 달려요(LIVE=1일 때).` : `${chosen.length}개 건너뜀`);
} else {
  console.error('사용법: node comments.mjs list | approve 1,3 | skip 2');
  process.exit(1);
}
