// Posting and scheduling to Threads, on the screen side (Nam, 2026-11-30). Every time shown or typed is Vietnam time,
// wherever the phone or computer is. Vietnam has no daylight saving, so the offset is always +07:00.
const VN = 'Asia/Ho_Chi_Minh';
const DAYS = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
export const HORIZON_DAYS = 30;
const MINUTE = 60_000;
const DAY = 86_400_000;

const dateParts = new Intl.DateTimeFormat('en-CA', { timeZone: VN, year: 'numeric', month: '2-digit', day: '2-digit' });
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: VN, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const vnDay = (at) => dateParts.format(new Date(at));
export const vnClock = (at) => clock.format(new Date(at));
export const vnToIso = (day, time) => new Date(`${day}T${time}:00+07:00`).toISOString();

const dayStart = (day) => Date.parse(`${day}T00:00:00Z`);
const daysApart = (day, today) => Math.round((dayStart(day) - dayStart(today)) / DAY);
const weekday = (day) => DAYS[new Date(dayStart(day)).getUTCDay()];
const shortDate = (day) => `${Number(day.slice(8))}/${Number(day.slice(5, 7))}`;

// "Hôm nay", "Ngày mai", "Hôm qua", else "Thứ ba".
export function dayName(at, now = Date.now()) {
  const day = vnDay(at);
  return { 0: 'Hôm nay', 1: 'Ngày mai', [-1]: 'Hôm qua' }[daysApart(day, vnDay(now))] ?? weekday(day);
}
export const dateLine = (at) => `${weekday(vnDay(at))}, ${shortDate(vnDay(at))}`;
export const whenLine = (at, now = Date.now()) => `${vnClock(at)} · ${dayName(at, now).toLowerCase()} ${shortDate(vnDay(at))}`;

export function countdown(at, now = Date.now()) {
  const minutes = Math.ceil((Date.parse(at) - now) / MINUTE);
  if (minutes <= 1) return 'sắp đăng';
  if (minutes < 60) return `còn ${minutes} phút`;
  if (minutes < 24 * 60) return `còn ${Math.floor(minutes / 60)} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ''}`;
  const days = Math.floor(minutes / (24 * 60));
  const hours = Math.floor((minutes % (24 * 60)) / 60);
  return `còn ${days} ngày${hours ? ` ${hours} giờ` : ''}`;
}

// The quick times (Nam, 2026-11-30): the next time each of these comes round in Vietnam, at least 10 minutes ahead,
// soonest first.
// Each is 1 minute before the hour Nam named (2026-12-01), because the publisher runs every 30 seconds and posts 6 to 40
// seconds late, so the post lands on the named minute.
const SLOTS = ['06:59', '12:29', '16:29', '20:29', '21:29'];
export function presets(now = Date.now()) {
  const out = [];
  for (let d = 0; out.length < SLOTS.length && d < 3; d += 1) {
    const day = vnDay(now + d * DAY);
    for (const time of SLOTS) {
      const iso = vnToIso(day, time);
      if (out.length < SLOTS.length && Date.parse(iso) > now + 10 * MINUTE) out.push({ day, time, iso, label: dayName(iso, now) });
    }
  }
  return out;
}

// The days a post can be scheduled on, worded in Vietnamese whatever the phone's language is.
export const dayChoices = (now = Date.now()) => Array.from({ length: HORIZON_DAYS }, (_, i) => {
  const at = now + i * DAY;
  return { value: vnDay(at), label: i < 2 ? `${dayName(at, now)}, ${shortDate(vnDay(at))}` : dateLine(at) };
});
const two = (n) => String(n).padStart(2, '0');
export const HOURS = Array.from({ length: 24 }, (_, i) => two(i));
export const MINUTES = Array.from({ length: 60 }, (_, i) => two(i));

/* ---------- The proposed time: one tap should be enough (Nam, 2026-11-30) ---------- */

const GAP = 60 * MINUTE;
const counted = (r) => ['scheduled', 'publishing', 'posted'].includes(r.state);
// The last time picked on an account (Nam, 2026-11-30: "just what every last pick is"). A picked time falls on a whole
// minute; "Đăng ngay" does not. Changing a waiting post's time counts as a new pick.
const pickedAt = (r) => String((r.state === 'scheduled' && r.updated_at) || r.created_at);
export function lastPick(rows, accountId) {
  const row = rows.filter((r) => r.account_id === accountId && counted(r) && Date.parse(r.publish_at) % MINUTE === 0)
    .sort((a, b) => pickedAt(b).localeCompare(pickedAt(a)))[0];
  return row ? vnClock(row.publish_at) : null;
}

// The first day that still lacks posts, today first while her target for it is open (the target is hers, over all her
// accounts). The time is the account's last pick; when that is taken or past on the day, the next one after it. rows
// are all her scheduled posts, target(day) her seeding target, done the assignment ids posted today.
export function suggestTime({ rows = [], accountId, assignmentId = null, target = () => 1, done = [], now = Date.now() }) {
  const others = rows.filter((r) => r.assignment_id !== assignmentId && counted(r));
  const days = Array.from({ length: HORIZON_DAYS }, (_, i) => vnDay(now + i * DAY));
  // With no plan at all, one post a day.
  const planned = days.slice(0, 7).some((d) => target(d) > 0);
  const wanted = (day) => (planned ? target(day) : 1);
  const have = (day) => new Set([...others.filter((r) => vnDay(r.publish_at) === day).map((r) => r.assignment_id),
    ...(day === days[0] ? done.filter((id) => id !== assignmentId) : [])]).size;
  const kept = lastPick(rows, accountId);
  const pool = [...new Set([...SLOTS, ...(kept ? [kept] : [])])].sort();
  // An hour apart on one account, and never within 15 minutes of her other accounts, so two of them do not post at once.
  const free = (at, gap = GAP) => at >= now + 10 * MINUTE
    && others.every((r) => Math.abs(at - Date.parse(r.publish_at)) >= (r.account_id === accountId ? gap : 15 * MINUTE));

  for (const [i, day] of days.entries()) {
    const need = wanted(day);
    const n = have(day);
    if (n >= need) continue;
    const open = pool.map((time) => Date.parse(vnToIso(day, time))).filter((at) => free(at));
    let at = (kept ? open.find((x) => vnClock(x) >= kept) : null) ?? open[0];
    // Today still owes a post but its good times are gone: a quarter of an hour from now.
    if (at == null && i === 0) {
      const soon = Math.ceil((now + 15 * MINUTE) / (5 * MINUTE)) * 5 * MINUTE;
      if (vnDay(soon) === day && free(soon, 20 * MINUTE)) at = soon;
    }
    if (at == null) continue;
    const iso = new Date(at).toISOString();
    const why = i === 0 ? (n ? `Hôm nay còn thiếu ${need - n} bài` : `Hôm nay cần ${need} bài`)
      : wanted(days[0]) === 0 ? 'Hôm nay là ngày nghỉ' : have(days[0]) >= wanted(days[0]) ? 'Hôm nay đủ bài rồi' : 'Hôm nay hết giờ trống';
    return { iso, day, time: vnClock(iso), why };
  }
  const iso = vnToIso(vnDay(now + DAY), SLOTS[0]);
  return { iso, day: vnDay(iso), time: SLOTS[0], why: 'Các ngày tới đã đủ bài' };
}

export function checkWhen(day, time, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return { error: 'bad_time' };
  const iso = vnToIso(day, time);
  if (Date.parse(iso) < now + MINUTE) return { error: 'past' };
  if (Date.parse(iso) > now + HORIZON_DAYS * DAY) return { error: 'too_far' };
  return { iso };
}

const ERRORS = {
  empty: 'Bài đăng đang trống.', too_long: 'Có phần dài hơn 500 ký tự.', bad_time: 'Chọn ngày và giờ.',
  past: 'Giờ này đã qua. Chọn giờ muộn hơn.', too_far: `Chỉ hẹn trước tối đa ${HORIZON_DAYS} ngày.`,
  reconnect: 'Tài khoản Threads cần kết nối lại trong Cài đặt.', already_scheduled: 'Bài này đã có lịch hoặc đã đăng.',
  posted_by_hand: 'Bài này đã được đánh dấu đăng tay.', busy: 'Bài đang được đăng, không đổi được nữa.',
  late: 'Đã quá giờ hẹn hơn 2 tiếng nên Studio không tự đăng.',
  uncertain: 'Threads không trả lời lúc đăng. Mở Threads kiểm tra, rồi đăng tay phần còn thiếu.',
  network: 'Không kết nối được tới Threads.', has_scheduled: 'Tài khoản còn bài hẹn giờ. Huỷ lịch trước.',
  not_yours: 'Bài hoặc tài khoản này không còn là của bạn.',
  retired: 'Tài khoản này đã ngừng dùng nên Studio không đăng.',
};
export const errorText = (code) => ERRORS[code] ?? (code ? `Threads báo lỗi: ${code}` : 'Chưa làm được. Thử lại nhé.');

// The length as the server and Meta count it: an emoji counts by its UTF-8 bytes (supabase/functions/threads/core.ts).
export const threadsLength = (text) => [...String(text)].reduce((n, c) => n + (/\p{Extended_Pictographic}/u.test(c) ? new TextEncoder().encode(c).length : 1), 0);

// Connected, needing a new sign-in, or never connected. A sign-in stands only for the Threads name it was made with:
// after the Studio handle changes, it would post to the old account, so it counts as ended.
export function connection(accounts, account, now = Date.now()) {
  const row = accounts.find((x) => x.account_id === account.id);
  if (!row) return 'none';
  // can_read false: a sign-in made before Studio asked for the reading's scopes (Nam, 2026-12-01). Absent in old data.
  return row.broken || row.username !== account.handle || Date.parse(row.expires_at) <= now || row.can_read === false ? 'expired' : 'connected';
}
export const needsScopes = (accounts, account) => accounts.some((x) => x.account_id === account.id && x.can_read === false);
export const renamed = (accounts, account) => accounts.some((x) => x.account_id === account.id && x.username !== account.handle);

// What Studio says when Meta's sign-in sends her back, from the address (?threads=ok&want=...).
export function connectResult(query) {
  const want = query.get('want');
  const got = query.get('got');
  return {
    ok: { good: true, title: `Đã kết nối @${want}`, text: 'Từ giờ bạn đăng thẳng và hẹn giờ được trên tài khoản này.' },
    wrong_account: { good: false, title: 'Sai tài khoản, chưa kết nối', text: `Trình duyệt đang đăng nhập @${got}, còn bạn cần @${want}. Đổi tài khoản trên Threads rồi kết nối lại. Chưa có gì được lưu.` },
    denied: { good: false, title: 'Chưa kết nối', text: 'Bạn chưa cho phép. Bấm Kết nối lại khi sẵn sàng.' },
    expired: { good: false, title: 'Lần kết nối đã quá hạn', text: 'Mỗi lần kết nối chỉ có 15 phút. Bấm Kết nối Threads lại.' },
    failed: { good: false, title: 'Chưa kết nối được', text: 'Tài khoản cần được thêm làm Threads Tester, đã chấp nhận lời mời và để công khai.' },
  }[query.get('threads')] ?? null;
}

// The one schedule that speaks for a card: the newest row that was not cancelled.
export function liveSchedules(rows) {
  const out = new Map();
  for (const row of [...rows].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))) {
    if (row.state === 'cancelled') out.delete(row.assignment_id); else out.set(row.assignment_id, row);
  }
  return out;
}
export const isWaiting = (row) => row?.state === 'scheduled' || row?.state === 'publishing';
// What Kho bài lists: posts still to go and posts that need her, soonest first.
export const upcoming = (rows) => [...liveSchedules(rows).values()].filter((r) => r.state !== 'posted')
  .sort((a, b) => Date.parse(a.publish_at) - Date.parse(b.publish_at));
// "Đăng ngay" and a post whose time has come show as being sent, not as waiting.
export const isSending = (row, now = Date.now()) => row.state === 'publishing' || (row.state === 'scheduled' && Date.parse(row.publish_at) <= now + MINUTE);
export const parts = (row) => [['op', 'Bài đăng'], ['r1', 'Bình luận 1'], ['r2', 'Bình luận 2']]
  .filter(([key]) => row[key]).map(([key, label]) => ({ key, label, done: Boolean(row[`${key}_id`]) }));
