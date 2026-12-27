// 이 PC에서 대기열 git을 쓰는 작업은 한 번에 하나만. 승인 처리기와 같은 잠금 파일을 써요.
// approve.mjs 와 comments.mjs approve/skip 은 부르는 쪽(sync·morning)이 이미 잠그고 있어서 여기서 또 잠그지 않아요.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const guard = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '공통자료', '승인전환', 'cloud', 'queue-guard.mjs');
export async function pcLock(waitMs = 60000, state) {
  const { claimQueue } = await import(pathToFileURL(guard).href);
  for (const end = Date.now() + waitMs; ;) {
    const release = claimQueue(state);
    if (release) { process.on('exit', release); return release; }
    if (Date.now() >= end) return null;
    await new Promise(r => setTimeout(r, 1000));
  }
}
