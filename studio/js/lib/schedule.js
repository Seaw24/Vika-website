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

// The four next posting times from fixed Vietnamese slots, at least 10 minutes ahead.
const SLOTS = ['07:00', '12:00', '20:00', '22:00'];
export function presets(now = Date.now()) {
  const out = [];
  for (let d = 0; out.length < 4 && d < 3; d += 1) {
    const day = vnDay(now + d * DAY);
    for (const time of SLOTS) {
      const iso = vnToIso(day, time);
      if (out.length < 4 && Date.parse(iso) > now + 10 * MINUTE) out.push({ day, time, iso, label: dayName(iso, now) });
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
  return row.broken || row.username !== account.handle || Date.parse(row.expires_at) <= now ? 'expired' : 'connected';
}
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
