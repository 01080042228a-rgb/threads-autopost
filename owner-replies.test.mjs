import test from 'node:test';
import assert from 'node:assert/strict';
import { markOwnerAnswered, readConversation, dropAnswered } from './owner-replies.mjs';
test('직접 답한 댓글만 답함으로 바뀌고 건너뛴 댓글과 글 전체 답글은 그대로', () => {
  const list = [{ id: '1', status: 'new' }, { id: '2', status: 'new' }, { id: '3', status: 'skipped' }];
  const conv = [{ id: '1', username: 'fan' }, { id: '9', username: 'Me', replied_to: { id: '1' } }, { id: '10', username: 'me', replied_to: { id: 'post' } },
    { id: '11', username: 'other', replied_to: { id: '2' } }, { id: '12', username: 'me', replied_to: { id: '3' } }];
  assert.equal(markOwnerAnswered(list, conv, 'me'), 1);
  assert.deepEqual(list, [{ id: '1', status: 'answered', by: 'owner' }, { id: '2', status: 'new' }, { id: '3', status: 'skipped' }]);
  assert.equal(markOwnerAnswered(list, conv, 'me'), 0);
});
test('여러 쪽을 끝까지 읽고 반복되는 쪽에서 멈춤', async () => {
  const pages = { undefined: { data: [1], paging: { cursors: { after: 'a' } } }, a: { data: [2], paging: { cursors: { after: 'b' } } }, b: { data: [3], paging: { cursors: { after: 'b' } } } };
  assert.deepEqual(await readConversation(async a => pages[a]), [1, 2, 3]);
});
test('직접 답한 댓글의 초안만 뺌', () => {
  const of = () => [{ id: '1', by: 'owner', status: 'answered' }, { id: '2', status: 'new' }];
  assert.deepEqual(dropAnswered([{ n: 1, acc: 'x', comment_id: '1' }, { n: 2, acc: 'x', comment_id: '2' }], of).map(d => d.n), [2]);
});
