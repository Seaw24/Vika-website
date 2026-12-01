import { connection } from './schedule.js?v=20261201b';

// A member takes no new card while one of her active accounts is not connected to Threads (Nam, 2026-12-01). Kho bài
// shows a pop-up over a blurred page until she connects or stops every such account. Migration pick_needs_connect
// refuses take_card with error 'connect' by the same rule. The daily reading moves to the Threads API, which reads
// only connected accounts.

// Her active accounts that are not connected, or whose sign-in ended.
export function unlinkedAccounts(accounts, tokens, memberId, now = Date.now()) {
  return accounts.filter((a) => a.member_id === memberId && a.active !== false && connection(tokens, a, now) !== 'connected');
}

const list = (handles) => handles.map((h) => `@${h}`).join(', ');

// What take_card() says for error 'connect'.
export const connectRefusal = (handles = []) =>
  `Chưa lấy được bài: ${handles.length ? list(handles) : 'một tài khoản'} chưa kết nối Threads. Kết nối hoặc ngừng dùng tài khoản đó.`;
