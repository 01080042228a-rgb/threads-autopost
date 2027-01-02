// 노트북에서 매일 실행: 그날 카드와 `스레드용` 글을 발행 대기열에 넣고 GitHub에 올려요.
// 사용법: node push_threads.mjs issuepan 2026-12-08      (계정 이름은 config.json)
//         node push_threads.mjs issuepan 2026-12-08 03,07   (고친 카드만 다시 넣기)
//         --no-push 를 붙이면 파일만 만들고 GitHub에는 안 올려요(확인용)
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));

// 스레드용 카드 사진은 위아래 단색 띠를 줄여서 넣어요 (2026-12-11 사용자 요청, crop_thread.ps1)
function cropForThreads(from, to) {
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'crop_thread.ps1'), '-In', from, '-Out', to], { stdio: 'pipe' });
}
const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const noPush = process.argv.includes('--no-push');
const [acc, date, only] = args;
const config = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
const info = config.accounts[acc];
if (!info || !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
  console.error('사용법: node push_threads.mjs <' + Object.keys(config.accounts).join('|') + '> YYYY-MM-DD [03,07]');
  process.exit(1);
}
const local = JSON.parse(fs.readFileSync(path.join(root, 'local.json'), 'utf8')); // 노트북 폴더 경로 (GitHub에 안 올림)
const src = path.join(local[acc], date);
const md = fs.readFileSync(path.join(src, '캡션.md'), 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
const year = date.slice(0, 4);

// 예약 시각표: | 01 | 12.08 07:00 | 01_xxx.png | 분위기 |
const rows = {};
for (const m of md.matchAll(/^\|\s*(\d{2})\s*\|\s*(\d{1,2})\.(\d{1,2})\s+(\d{1,2}):(\d{2})\s*\|\s*([^|]+?\.png)\s*\|/gm)) {
  const [, no, mo, d, h, mi, file] = m;
  rows[no] = { at: `${year}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}T${h.padStart(2, '0')}:${mi}:00+09:00`, file };
}
// 스레드 시각: 인스타 시각표(사용자가 직접 올리는 3묶음) 대신 하루에 나눠 둔 thread_slots를 번호 순서대로 써요.
if (info.thread_slots) {
  Object.keys(rows).sort().forEach((no, i) => {
    const slot = info.thread_slots[i];
    if (slot) rows[no].at = rows[no].at.slice(0, 11) + slot + ':00+09:00';
  });
}
// 스레드용 글: 본문 블록 뒤 "스레드용" 줄 + ``` 블록
const threads = {};
// 2026-12-08: 카드(## NN) 단위로 잘라서 찾아요 — 스레드용이 없는 카드가 있으면 다음 카드 글이 앞 번호에 붙던 문제 수정
for (const sec of md.split(/^(?=## \d{2} )/m)) {
  const m = sec.match(/^## (\d{2}) [\s\S]*?\n스레드용\s*\n```\n([\s\S]*?)\n```/);
  if (m) threads[m[1]] = m[2].trim();
}

// 2027-01-02 PawPick 사용자 결정: 강아지·고양이 게시판보다 Cats of Threads·Dogs of Threads 중심으로 올려요.
// 글에 한 동물만 나오면 그쪽, 둘 다 나오면 태그가 가리키는 쪽, 태그로도 모르면 먼저 나온 쪽이에요. 어디에도 없으면 원래 태그 그대로예요.
function board(text, tag) {
  if (!info.boards) return tag;
  const look = s => [s.search(/고양이|냥|츄르|\bcats?\b/i), s.search(/강아지|댕댕|멍멍|멍뭉|반려견|닥스훈트|코기|푸들|말티즈|비숑|포메|리트리버|진돗개|시바견|\bdogs?\b/i)];
  const one = ([cat, dog]) => cat >= 0 && dog < 0 ? 'cat' : dog >= 0 && cat < 0 ? 'dog' : '';
  const [cat, dog] = look(text);
  const pick = one([cat, dog]) || one(look(tag)) || (cat < 0 ? '' : cat < dog ? 'cat' : 'dog');
  return pick ? info.boards[pick] : tag;
}

// 이슈판 카드 배경이 AI로 만든 실사 연출인지 카드 기록으로 확인해요.
function aiCard(from) {
  if (acc !== 'issuepan') return false;
  try {
    const q = JSON.parse(fs.readFileSync(path.join(src, '../../.card-qa', date, path.basename(from) + '.json'), 'utf8')).query;
    return /(^|\/)ai_/i.test(new URLSearchParams(q).get('bg') || '');
  } catch { return false; }
}
const outDir = path.join(root, 'queue', acc, date);
fs.mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, 'posts.json');
const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
const byNo = Object.fromEntries(old.map(p => [p.no, p]));
const warn = [];
for (const no of Object.keys(rows).sort()) {
  if (only && !only.split(',').includes(no)) continue;
  if (byNo[no] && byNo[no].status !== 'wait') { warn.push(`${no}: 이미 ${byNo[no].status} — 그대로 둠`); continue; }
  const raw = threads[no];
  if (!raw) { warn.push(`${no}: 스레드용 글이 없어 건너뜀`); continue; }
  // 2026-12-07: 맨 끝 "태그: 재테크" 줄 → 주제 태그(topic_tag), "---" 줄 → 그 아래는 내 답글로 이어 쓰기
  // 2026-12-08 사용자 결정: 주제 태그는 달지 않아요("태그:" 줄이 남아 있어도 버려요). 사진은 기본 없음(글만).
  //   인스타 카드 사진은 쓰지 않고, 필요할 때만 블록 끝에 "사진: 파일명" 줄 → <날짜>\스레드사진\파일명(상업적 이용 무료 사진)을 붙여요.
  // 2026-12-08 사용자 요청: 검토 페이지에서 예약 시간을 바꾸면 블록 끝에 "시간: HH:MM" 줄이 생겨요 → thread_slots 대신 그 시간
  let body = raw, photo = '', at = rows[no].at, tag = '';
  for (;;) {
    const tm = body.match(/\n\s*(태그|사진|시간):\s*(\S.*?)\s*$/);
    if (!tm) break;
    // 2026-12-16 PawPick: '사진: 없음'은 사진 없이 글만 올려요(영상 스레드에서 사진을 뺀 경우).
    if (tm[1] === '사진') photo = tm[2] === '없음' ? '' : tm[2];
    // 2026-12-15 PawPick 사용자 결정: 계정에 topic이 있으면 글별 '태그: 강아지' 줄로 게시판을 고를 수 있어요(1~50자, . & 없이). topic 없는 계정은 예전처럼 버려요.
    if (tm[1] === '태그' && info.topic && /^[^.&]{1,50}$/.test(tm[2])) tag = tm[2];
    if (tm[1] === '시간' && /^\d{1,2}:\d{2}$/.test(tm[2])) at = at.slice(0, 11) + tm[2].padStart(5, '0') + ':00+09:00';
    body = body.slice(0, tm.index);
  }
  const [text, ...replies] = body.split(/\n-{3,}\n/).map(s => s.trim()).filter(Boolean);
  const long = [text, ...replies].find(t => [...t].length > 500);
  if (long) { warn.push(`${no}: 500자를 넘는 칸이 있어 건너뜀 (${[...long].length}자)`); continue; }
  let img = '', ai = false;
  if (photo) {
    // "사진: 카드" → 그날 인스타 카드 사진을 그대로 써요 (2026-12-08 사용자 요청: 검토 페이지에서 '인스타 카드로' 선택)
    const from = photo === '카드' ? path.join(src, rows[no].file) : path.join(src, '스레드사진', photo);
    if (!fs.existsSync(from)) { warn.push(`${no}: 사진 파일이 없어 건너뜀 (${from})`); continue; }
    // 2027-01-01 사용자 결정 "AI 표시 빼되 인스타 스레드에서 요구하는 경우에만 넣어": 메타는 실제 사진처럼 보이는 AI 이미지에만 표시를 요구해요.
    // 만화·그림 카드와 직접 찍은 사진, 무료 사진은 표시하지 않아요.
    ai = photo === '카드' ? aiCard(from) : /^\d\d_ai_/.test(photo);
    img = `${no}${path.extname(from).toLowerCase() || '.jpg'}`;
    if (photo === '카드') cropForThreads(from, path.join(outDir, img)); else fs.copyFileSync(from, path.join(outDir, img));
  }
  // 2026-12-15 PawPick 사용자 결정: 계정에 topic이 있으면 그 주제(게시판)로 올려요(Threads topic_tag). topic 없는 계정은 그대로 주제 없음.
  byNo[no] = { no, at,...(img && { image: img }), ...(ai && { ai: true }), ...(info.topic && { topic: board(text, tag || info.topic) }), text, ...(replies.length && { replies }), status: 'wait' };
}
const posts = Object.values(byNo).sort((a, b) => a.no.localeCompare(b.no));
fs.writeFileSync(file, JSON.stringify(posts, null, 2) + '\n');
console.log(`${acc} ${date}: 대기 ${posts.filter(p => p.status === 'wait').length}개`);
for (const p of posts) console.log(`  ${p.no} ${p.at.slice(5, 16).replace('T', ' ')} ${p.status} ${[...p.text].length}자`);
if (warn.length) console.log('주의:\n  ' + warn.join('\n  '));

if (!noPush) {
  const git = (...a) => execFileSync('git', a, { cwd: root, stdio: 'inherit' });
  git('add', 'queue');
  try { git('commit', '-m', `${acc} ${date} 대기열`); } catch { console.log('바뀐 것 없음'); }
  git('pull', '--rebase');
  git('push');
}
