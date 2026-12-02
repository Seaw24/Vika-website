// The team's scheduled Threads posts, for the team week and each profile (Nam, 2026-12-01: everyone checks at a glance
// whether a member has scheduled enough, and what). Every member can read every schedule (migration threads_posting).
import { liveSchedules, vnDay, isWaiting } from './schedule.js?v=20261201d';
import { addDays } from './week.js?v=20261201d';

const at = (r) => Date.parse(r.publish_at);
const EMPTY = Object.freeze({ waiting: Object.freeze([]), failed: Object.freeze([]) });

// Per member, the posts still to go out (scheduled or being sent) and the posts that failed, soonest first. A card's
// newest row speaks for it, so a post scheduled again after a failure shows once. A posted row is left out: its posted
// event already counts it in the day.
export function scheduleBook(rows = []) {
  const by = new Map();
  for (const r of liveSchedules(rows).values()) {
    if (!isWaiting(r) && r.state !== 'failed') continue;
    const e = by.get(r.member_id) ?? { waiting: [], failed: [] };
    (r.state === 'failed' ? e.failed : e.waiting).push({ ...r, day: vnDay(r.publish_at) });
    by.set(r.member_id, e);
  }
  for (const e of by.values()) for (const list of [e.waiting, e.failed]) list.sort((a, b) => at(a) - at(b));
  const of = (memberId) => by.get(memberId) ?? EMPTY;
  return { of, on: (memberId, day) => of(memberId).waiting.filter((r) => r.day === day) };
}

// Her seeding plan against what is posted or scheduled, day by day from today. Scheduled posts are cards, so they count
// for seeding. Today counts what she posted plus what waits; a later day counts what waits. A day the plan asks nothing
// of is covered. quest(day) is the board's quest day (lib/board.js makeQuests).
// Returns the days, the run of covered days from today (until: its last day, null when today is short), the first
// short day and how many posts the days lack.
export function coverage({ book, memberId, quest, today, days = 7 }) {
  const list = Array.from({ length: days }, (_, i) => {
    const day = addDays(today, i);
    const q = quest(day);
    const want = q.status === 'before' ? 0 : q.target.seeding;
    const done = i === 0 ? q.seeding : 0;
    const sched = book.on(memberId, day).length;
    return { day, want, done, sched, have: done + sched, short: Math.max(0, want - done - sched) };
  });
  const gap = list.findIndex((d) => d.short > 0);
  const run = gap === -1 ? list.length : gap;
  return { days: list, run, until: run ? list[run - 1].day : null, firstShort: gap === -1 ? null : list[gap].day,
    lacking: list.reduce((s, d) => s + d.short, 0), waiting: book.of(memberId).waiting.length, failed: book.of(memberId).failed.length };
}

// The waiting posts grouped by day, in day order.
export function byDay(rows) {
  const out = new Map();
  for (const r of rows) out.set(r.day, [...(out.get(r.day) ?? []), r]);
  return [...out.entries()].map(([day, list]) => ({ day, list }));
}
