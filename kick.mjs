// 노트북 보조 실행기: GitHub 정기 실행(schedule)이 안 돌 때를 대비해요.
// 올릴 시각이 된 글(또는 승인된 답글)이 'wait'로 남아 있고, 지금 도는 실행이 없으면
// kick.txt 를 바꿔 push 해요 → 워크플로의 push 트리거(paths: kick.txt)가 실행돼요.
// 토큰을 쓰지 않고 평소 git push 권한만 써요. Windows 작업 스케줄러가 15분마다 실행해요.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pcLock } from './pc-lock.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const LOG = path.join(dir, '..', 'threads-kick.log');
const REPO = '01080042228a-rgb/threads-autopost';
const WINDOW_MIN = 170; // post.mjs 의 LATE_LIMIT(180분)보다 조금 짧게
const log = m => fs.appendFileSync(LOG, `${new Date().toISOString()} ${m}\n`);
const git = c => execSync(`git ${c}`, { cwd: dir, windowsHide: true, timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] }).toString();

try {
  // 승인 예약과 동시에 git을 쓰면 한쪽이 실패해요(2026-12-27 07:06). 같은 잠금을 써요.
  if (!await pcLock()) { log('skip(승인 처리 중)'); process.exit(0); }
  git('pull --rebase -q');
  const now = Date.now(), due = [];
  const qdir = path.join(dir, 'queue');
  for (const acc of fs.existsSync(qdir) ? fs.readdirSync(qdir) : []) {
    const adir = path.join(qdir, acc);
    if (!fs.statSync(adir).isDirectory()) continue;
    for (const day of fs.readdirSync(adir)) {
      const f = path.join(adir, day, 'posts.json');
      if (!fs.existsSync(f)) continue;
      for (const p of JSON.parse(fs.readFileSync(f, 'utf8'))) {
        const t = Date.parse(p.at);
        if (p.status === 'wait' && t <= now && now - t < WINDOW_MIN * 60000) due.push(`${acc} ${day} ${p.no}`);
      }
    }
    const rq = path.join(adir, 'reply_queue.json');
    if (fs.existsSync(rq) && JSON.parse(fs.readFileSync(rq, 'utf8')).some(r => r.status === 'wait')) due.push(`${acc} 답글`);
  }
  if (!due.length) process.exit(0);

  // 이미 돌거나 기다리는 실행이 있으면 건너뛰기
  for (const st of ['in_progress', 'queued']) {
    const r = await fetch(`https://api.github.com/repos/${REPO}/actions/runs?status=${st}&per_page=1`, { headers: { 'User-Agent': 'threads-kick' }, signal: AbortSignal.timeout(20000) });
    if (r.ok && (await r.json()).total_count > 0) { log(`skip(${st}) ${due.join(', ')}`); process.exit(0); }
  }

  fs.writeFileSync(path.join(dir, 'kick.txt'), new Date().toISOString() + '\n');
  git('add kick.txt');
  git('commit -q -m "자동 실행 깨우기"');
  let ok = false;
  for (let i = 0; i < 3 && !ok; i++) { try { git('push -q'); ok = true; } catch { git('pull --rebase -q'); } }
  log(`${ok ? 'kick' : 'push 실패'} ${due.join(', ')}`);
} catch (e) {
  log(`오류 ${String(e.message).split('\n')[0]}`);
}
