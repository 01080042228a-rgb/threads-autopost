// 카드 그림을 고친 뒤 이미 예약된 스레드 사진도 최신 카드로 바꿔요 (2026-12-10 사용자 요청:
// "그림 수정되면 스레드 글에 인스타 사진과 같이 올라가는 경우는 수정본으로 자동 반영되게").
// 사용법: node refresh_card_images.mjs [YYYY-MM-DD ...] [--no-push]   (날짜를 안 주면 오늘·내일, KST)
// 대상: queue/<계정>/<날짜>/posts.json 중 status "wait" 이고, 캡션.md 스레드용 블록이 "사진: 카드"인 글.
// 카드 PNG(template/out/<날짜>/<시각표 파일>)가 대기열 사진과 다르면 복사 → commit → push.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));

// 스레드용 카드 사진은 위아래 단색 띠를 줄여서 넣어요 (2026-12-11 사용자 요청, crop_thread.ps1)
function cropForThreads(from, to) {
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'crop_thread.ps1'), '-In', from, '-Out', to], { stdio: 'pipe' });
}
const noPush = process.argv.includes('--no-push');
let dates = process.argv.slice(2).filter(a => /^\d{4}-\d{2}-\d{2}$/.test(a));
if (!dates.length) {
  const kst = d => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
  const now = new Date(); dates = [kst(now), kst(new Date(now.getTime() + 864e5))];
}
const local = JSON.parse(fs.readFileSync(path.join(root, 'local.json'), 'utf8'));
const changed = [];

for (const acc of Object.keys(local)) for (const date of dates) {
  const qDir = path.join(root, 'queue', acc, date), qFile = path.join(qDir, 'posts.json');
  const src = path.join(local[acc], date), mdFile = path.join(src, '캡션.md');
  if (!fs.existsSync(qFile) || !fs.existsSync(mdFile)) continue;
  const md = fs.readFileSync(mdFile, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const files = {};
  for (const m of md.matchAll(/^\|\s*(\d{2})\s*\|\s*\d{1,2}\.\d{1,2}\s+\d{1,2}:\d{2}\s*\|\s*([^|]+?\.png)\s*\|/gm)) files[m[1]] = m[2].trim();
  const usesCard = {};
  for (const sec of md.split(/^(?=## \d{2} )/m)) {
    const m = sec.match(/^## (\d{2}) [\s\S]*?\n스레드용\s*\n```\n([\s\S]*?)\n```/);
    if (m) usesCard[m[1]] = /\n\s*사진:\s*카드\s*(\n|$)/.test('\n' + m[2]);
  }
  for (const p of JSON.parse(fs.readFileSync(qFile, 'utf8'))) {
    if (p.status !== 'wait' || !p.image || !usesCard[p.no] || !files[p.no]) continue;
    const from = path.join(src, files[p.no]), to = path.join(qDir, p.image);
    if (!fs.existsSync(from)) continue;
    const tmp = to + '.tmp.png'; cropForThreads(from, tmp);
    if (fs.existsSync(to) && fs.readFileSync(tmp).equals(fs.readFileSync(to))) { fs.unlinkSync(tmp); continue; }
    fs.renameSync(tmp, to); changed.push(`${acc} ${date} ${p.no}`);
  }
}

if (!changed.length) { console.log('NONE'); process.exit(0); }
console.log('바꾼 사진: ' + changed.join(', '));
if (!noPush) {
  const git = (...a) => execFileSync('git', a, { cwd: root, stdio: 'inherit' });
  git('add', 'queue');
  git('commit', '-m', '스레드 사진을 최신 카드로 교체: ' + changed.join(', '));
  git('pull', '--rebase');
  git('push');
}
console.log('DONE');
