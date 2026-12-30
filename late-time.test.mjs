import test from 'node:test';
import assert from 'node:assert/strict';
import { retime, lateTime } from './late-time.mjs';
const day = '2026-12-30', at = t => `${day}T${t}:00+09:00`, now = Date.parse(at('18:50'));
test('늦게 승인한 두 글은 서로, 그리고 남은 예약과 1시간 이상 떨어진 시각으로', () => {
  const q = [{ no: '02', at: at('08:30'), status: 'done', posted_at: '2026-12-29T23:30:00Z' }, { no: '03', at: at('10:00'), status: 'wait' },
    { no: '05', at: at('12:30'), status: 'wait' }, { no: '10', at: at('21:30'), status: 'wait' }];
  assert.deepEqual(retime(q, ['03', '05'], day, now), [{ no: '03', from: '10:00', to: '19:00' }, { no: '05', from: '12:30', to: '20:00' }]);
  assert.equal(q[1].rescheduled_from, at('10:00')); assert.equal(q[3].at, at('21:30'));
});
test('안 늦은 글, 조금 늦은 글, 이번에 승인하지 않은 글은 그대로', () => {
  const q = [{ no: '01', at: at('18:35'), status: 'wait' }, { no: '02', at: at('20:00'), status: 'wait' }, { no: '04', at: at('10:00'), status: 'wait' }];
  assert.deepEqual(retime(q, ['01', '02'], day, now), []); assert.equal(q[2].at, at('10:00'));
});
test('밤늦게는 간격을 줄이고, 하루가 끝나면 옮기지 않음', () => {
  const q = [{ no: '01', at: at('10:00'), status: 'wait' }, { no: '05', at: at('23:00'), status: 'wait' }];
  assert.equal(lateTime(q, '01', day, Date.parse(at('22:45'))), at('23:30'));
  assert.equal(lateTime(q, '01', day, Date.parse(at('23:45'))), null);
  assert.equal(lateTime(q, '01', '2026-12-29', now), null);
});
