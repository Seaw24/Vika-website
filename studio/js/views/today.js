import { loadMyCards, loadCardHolders, loadCardPosts, loadEvents, loadQuestions, loadLatestObservations, recordEvent, loadMyFeedback, loadCardsBrief, loadPoolPage, takeCard, releaseCard, setPillar, loadScheduled } from '../data.js?v=20261215b';
import { liveSchedules, upcoming, isWaiting, isSending, vnClock, dayName, dateLine, countdown, errorText } from '../lib/schedule.js?v=20261215b';
import { PILLARS, pillarMeta, pillarTag, pickPillar } from '../lib/pillars.js?v=20261215b';
import { vnDate, mondayOf, postingState, remaining, postedDay, skippedIds, heldIds, deadIds, nextRead } from '../lib/week.js?v=20261215b';
import { pendingCards, doneChats, LIST_DAYS } from '../lib/chat.js?v=20261215b';
import { PART_LABEL } from '../lib/edits.js';
import { appLink, buildCt, fillTemplate, mintCreativeCode } from '../lib/ct.js?v=20261215b';
import { connectGate } from './connect-gate.js?v=20261215b';
import { FEED_CHUNK, FEED_FILTERS, HOLD_LIMIT, shortCount, takeMessage } from '../lib/feed.js?v=20261215b';
import { esc, copyText, toast, icon, cardTags, firstLine, autoGrow } from '../ui.js?v=20261215b';
import { settingsFor, isActive, memberR2, postAccounts, linkCode } from './shared.js';
import { openChat } from './chat.js?v=20261215b';
import { talkHtml, wireTalk, threads } from './talk.js?v=20261215b';
// Insights (2026-11-07): a composer bar under the hero, so a member writes the idea the moment it comes.
import { inlineHtml, wireInline } from './intuitions.js?v=20261215b';

const DAYS = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const VN = 'Asia/Ho_Chi_Minh';
const vnTime = (at) => new Intl.DateTimeFormat('vi-VN', { timeZone: VN, hour: '2-digit', minute: '2-digit' }).format(new Date(at));
const num = (v) => new Intl.NumberFormat('vi-VN').format(v);
// Accounts of one member differ by their last part (…a, …b), so that letter marks them.
const mark = (handle) => String(handle).split(/[._]/).filter(Boolean).at(-1)?.charAt(0) ?? '@';
const handleHtml = (account) => `<span class="handle"><i class="av sm">${esc(mark(account.handle))}</i><span>@${esc(account.handle)}</span></span>`;

// "hôm nay", "hôm qua", or the weekday and date, in Vietnam time.
function whenLabel(at, today) {
  const day = vnDate(new Date(at));
  if (day === today) return `${vnTime(at)} · hôm nay`;
  const [y, m, d] = day.split('-').map(Number);
  const diff = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86400000);
  return diff === 1 ? `${vnTime(at)} · hôm qua` : `${vnTime(at)} · ${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}/${m}`;
}

/* ---------- Giữ bài: the bookmark (Nam, 2026-10-27) ---------- */

// She holds at most HOLD_LIMIT cards she has not posted. A held card leaves the pool for the others and stays in her
// feed with its bookmark filled, so the same tap gives it back.
const holdButton = (c, { small = false } = {}) => `<button type="button" class="hold${small ? ' sm' : ''}" data-hold="${esc(c.id)}"${c.held ? ` data-assignment="${esc(c.held)}"` : ''}
  aria-pressed="${Boolean(c.held)}" aria-label="${c.held ? 'Bỏ giữ bài này' : 'Giữ bài này'}">${icon('bookmark')}${small ? '' : `<span>${c.held ? 'Đang giữ' : 'Giữ bài'}</span>`}</button>`;
function actsHtml(c) {
  const row = c.held ? feed.mine?.schedules.get(c.held) : null;
  if (row && row.state !== 'posted') {
    const text = row.state === 'failed' ? 'Chưa đăng được' : `Đã hẹn ${vnClock(row.publish_at)} ${dayName(row.publish_at).toLowerCase()}`;
    return `<a class="sch-chip${row.state === 'failed' ? ' bad' : ''}" href="#/bai/${esc(c.held)}">${icon(row.state === 'failed' ? 'info' : 'clock')}${esc(text)}</a>`;
  }
  return heldActs(c);
}
const heldActs = (c) => `${c.held ? `<a class="btn btn-ink sm fc-open" href="#/bai/${esc(c.held)}">Đăng bài này${icon('right')}</a>` : ''}${holdButton(c)}`;
const countHtml = (n) => `${icon('bookmark')}<span>Đang giữ <b>${n}/${HOLD_LIMIT}</b></span>`;

// A card she holds and has not posted. She posts it on whichever of her accounts she likes.
function heldTicket(a, s) {
  const href = `#/bai/${esc(a.id)}`;
  return `<article class="ticket is-open">
    <div class="ticket-top"><span class="handle"><span>Đang giữ</span></span>${s?.status === 'missing' ? '<span class="tag warn">Chưa thấy trên Threads</span>' : ''}${holdButton({ id: a.card.id, held: a.id }, { small: true })}</div>
    <a class="ticket-link" href="${href}"><span class="ticket-op">${esc(a.card.op)}</span></a>
    <div class="ticket-foot"><span class="tags">${cardTags(a.card)}</span><span class="acts"><a class="go" href="${href}">Đăng bài này${icon('right')}</a></span></div></article>`;
}

// Lịch đăng (Nam, 2026-11-30): every post still to go, soonest first, with its time large and in Vietnam time.
function agendaHtml(ctx, m) {
  if (!m.agenda.length) return '';
  const row = (r) => {
    const card = m.assignments.find((a) => a.id === r.assignment_id)?.card;
    const handle = ctx.team.accounts.find((x) => x.id === r.account_id)?.handle ?? '';
    const failed = r.state === 'failed';
    const sending = !failed && isSending(r);
    return `<li class="${failed ? 'bad' : sending ? 'now' : ''}"><a href="#/bai/${esc(r.assignment_id)}">
      <span class="ag-time"><b>${vnClock(r.publish_at)}</b><small>${esc(dayName(r.publish_at))}</small></span>
      <span class="ag-body"><span class="ag-op">${esc(firstLine(card?.op ?? r.op, 70))}</span>
        <small>@${esc(handle)} · ${esc(dateLine(r.publish_at))}</small></span>
      <span class="ag-state">${failed ? `<em class="bad" title="${esc(errorText(r.error))}">Chưa đăng được</em>` : sending ? '<span class="spin" aria-hidden="true"></span><em>Đang đăng</em>' : `<em>${esc(countdown(r.publish_at))}</em>`}${icon('right')}</span></a></li>`;
  };
  return `<div class="ag"><h3 class="kb-held-h">${icon('clock')}Đã hẹn giờ <span>${m.agenda.length} bài · giờ Việt Nam</span></h3>
    <p class="ag-sub">Studio tự đăng đúng giờ. Bạn không cần làm gì thêm.</p><ol>${m.agenda.map(row).join('')}</ol></div>`;
}

/* ---------- The ledger: this week's posts and where the read of Threads stands ---------- */

function ledgerRow(item, today, observation) {
  const { a, s } = item;
  const account = item.account;
  const at = s.status === 'confirmed' ? (s.posted_at ?? s.published_at) : s.posted_at;
  const dot = s.status === 'confirmed' ? icon('check') : '';
  let foot;
  if (s.status === 'claimed') foot = `<span class="tag gold">Chờ xác nhận</span><span>Máy đọc Threads lúc ${nextRead()}</span>`;
  else foot = `<span class="tag ok">${icon('check')}Đã xác nhận</span>${observation
    ? `<span class="num"><b>${num(observation.views ?? 0)}</b> lượt xem · <b>${num(observation.other_replies ?? observation.replies ?? 0)}</b> trả lời · <b>${num(observation.reposts ?? 0)}</b> đăng lại</span>`
    : '<span>Số liệu có sau lần đọc đầu tiên.</span>'}`;
  return `<li class="led ${s.status}"><span class="led-rail"><i>${dot}</i></span>
    <div class="led-body"><div class="led-top">${account ? handleHtml(account) : ''}<span class="led-when">${esc(whenLabel(at, today))}</span></div>
      <a class="led-op" href="#/bai/${esc(a.id)}">${esc(a.card.op)}</a>
      <div class="led-foot">${foot}</div></div></li>`;
}

/* ---------- Hint and the self-written post link ---------- */

// The portal sends no reminders, so it asks once to be added to the home screen. It hides for good after
// "Đã hiểu", and never shows inside the home-screen app itself.
const A2HS = 'studio.a2hs';
function showHint() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let dismissed = false;
  try { dismissed = localStorage.getItem(A2HS) === '1'; } catch { /* storage blocked */ }
  return !standalone && !dismissed;
}

// Every member gets the tile (Nam, 2026-10-26). A creative account keeps its own Bình luận 2 and link code. Without
// one, the link takes her Bình luận 2 text and the code of the seeding account she picks (Nam, 2026-11-04).
function linkSource(ctx, creative, account = null) {
  if (creative) return { account: creative, ...settingsFor(ctx, creative) };
  const r2 = memberR2(ctx, ctx.me.id);
  const on = account ?? postAccounts(ctx, ctx.me.id)[0] ?? r2?.account;
  return r2 && on ? { ...r2, account: on, account_code: linkCode(ctx, on) } : null;
}

function linkPick(ctx, s) {
  const list = postAccounts(ctx, ctx.me.id);
  if (list.length < 2) return '';
  return `<div class="acct-pick" role="radiogroup" aria-label="Đăng trên tài khoản nào"><span class="acct-pick-l">Đăng trên</span>
    ${list.map((x) => `<button type="button" role="radio" aria-checked="${x.id === s.account.id}" data-link-acct="${esc(x.id)}">@${esc(x.handle)}</button>`).join('')}</div>`;
}

function creativeBody(ctx, creative, s) {
  return `<p class="small muted">${creative ? `Tài khoản sáng tạo @${esc(creative.handle)}. ` : 'Link mang tên tài khoản bạn đăng bài. '}Tạo link cho từng bài mới rồi dán vào bình luận 2, để biết bài nào mang về lượt cài.</p>
    ${creative ? '' : linkPick(ctx, s)}
    <div class="row-actions"><button class="btn btn-ink sm" id="mint">${icon('link')}Tạo link cho bài mới</button></div>
    <div id="minted"></div>`;
}

async function mint(root, s) {
  const code = mintCreativeCode();
  const ct = buildCt(s.account_code, code);
  const link = appLink(ct);
  await recordEvent({ type: 'creative_link', account_id: s.account.id, payload: { ct, code, settings_at: s.created_at } });
  // Her own post needs its own words (Nam, 2026-12-15): she edits Bình luận 2 here, or copies the link alone.
  const box = root.querySelector('#minted');
  box.innerHTML = `<div class="minted"><label class="eyebrow" for="creative-text">Bình luận 2 · sửa được</label>
    <textarea id="creative-text" rows="1" spellcheck="false">${esc(fillTemplate(s.r2_template, link))}</textarea>
    <p class="warn" data-warn hidden>${icon('info')}Link bị thiếu hoặc đã đổi, nên bài này sẽ không đếm được lượt cài. Bấm Chỉ sao chép link để lấy lại.</p>
    <div class="row-actions"><button type="button" class="btn btn-ink sm" id="copy-creative">${icon('copy')}Sao chép cả bình luận</button>
      <button type="button" class="btn btn-line sm" id="copy-link">${icon('link')}Chỉ sao chép link</button></div></div>`;
  const area = box.querySelector('textarea');
  autoGrow(area);
  area.addEventListener('input', () => { box.querySelector('[data-warn]').hidden = area.value.split(link).slice(1).some((rest) => !/^\w/.test(rest)); });
  const copy = async (text) => toast(await copyText(text) ? 'Đã sao chép. Dán vào Threads nhé.' : 'Chưa sao chép được. Hãy chọn chữ và sao chép.');
  box.querySelector('#copy-creative').onclick = () => copy(area.value);
  box.querySelector('#copy-link').onclick = () => copy(link);
}

/* ---------- Kể lý do sửa: cards she changed and has not explained (docs/plans/2026-10-12-feedback-chat-v2.md) ---------- */

const changedWhat = (entry) => [...new Set(entry.changes.map((c) => `${(PART_LABEL[c.part] ?? c.part).toLowerCase()}${c.source === 'posted' ? ' khi đăng' : ''}`))].join(', ');

// The list stays until each card is explained; closing the chat keeps the card in it. Since 2026-11-04 it lives behind
// the hero's Kể lý do sửa button, whose red badge counts the cards. A card she just posted after editing opens its chat
// at once (card.js sets studio.chatFor).
const fb = { list: [], cards: new Map(), done: [] };
async function loadFeedback(main, ctx, questions) {
  let want = null;
  try { want = sessionStorage.getItem('studio.chatFor'); sessionStorage.removeItem('studio.chatFor'); } catch { /* storage blocked */ }
  const since = new Date(Date.now() - LIST_DAYS * 86400000).toISOString();
  const events = await loadMyFeedback(ctx.me.id, since);
  const list = pendingCards({ events, questions, memberId: ctx.me.id });
  const done = doneChats(events);
  const cards = list.length ? new Map((await loadCardsBrief([...list, ...done].map((e) => e.card_id).filter(Boolean))).map((c) => [c.id, c])) : new Map();
  Object.assign(fb, { list, cards, done });
  const bar = main.querySelector('#kb-acts');
  if (bar && feed.mine) bar.outerHTML = actsBar(feed.mine);
  const asked = want && list.find((e) => e.assignment_id === want);
  if (asked) talkAbout(main, ctx, questions, asked);
}
function talkAbout(main, ctx, questions, entry) {
  openChat({ entry, card: fb.cards.get(entry.card_id) ?? null, entries: fb.list, cards: fb.cards, done: fb.done,
    onSaved: () => loadFeedback(main, ctx, questions).catch(() => { /* the badge returns on the next visit */ }) });
}

/* ---------- Her cards: what she holds, this week's posts, the strip ---------- */

async function loadMine(ctx) {
  const today = vnDate();
  const mine = ctx.team.accounts.filter((a) => a.member_id === ctx.me.id);
  // A retired account still names its old posts, but holds no slot and no creative tile.
  const cardAccounts = mine.filter((a) => a.kind === 'card');
  const creative = mine.find((a) => a.kind === 'creative' && isActive(a)) ?? null;
  const seeding = cardAccounts.filter(isActive).length;
  const [assignments, questions, scheduled] = await Promise.all([loadMyCards(ctx.me.id), loadQuestions(ctx.me.id), loadScheduled(ctx.me.id)]);
  const current = mondayOf(today);
  const ids = assignments.map((a) => a.id);
  const cardIds = [...new Set(assignments.map((a) => a.card.id))];
  const [cardPosts, holders, events] = await Promise.all([
    loadCardPosts(cardIds),
    loadCardHolders(cardIds),
    loadEvents([...new Set([...ids, ...questions.map((q) => q.assignment_id).filter(Boolean)])]),
  ]);
  const posts = cardPosts.filter((p) => ids.includes(p.assignment_id));
  const states = postingState(events, posts);
  const skipped = skippedIds(events);
  const held = heldIds(assignments, holders, cardPosts);
  // An old copy of a card that someone else posted, or holds in a newer week, is hidden here but still counted by
  // take_card's hold limit (Nam, 2026-11-04: "I can only save two posts"). Give such copies back, so the server counts
  // what she sees.
  const dead = [...deadIds(assignments, held, skipped, states)];
  if (dead.length) await Promise.allSettled(dead.map((id) => releaseCard(id)));
  const available = assignments.filter((a) => held.has(a.id) && !skipped.has(a.id));
  const accountOf = (id) => cardAccounts.find((x) => x.id === id) ?? null;
  const ledger = assignments.map((a) => ({ a, s: states.get(a.id) }))
    .filter(({ s }) => s && (s.status === 'claimed' || postedDay(s) >= current))
    .map((it) => ({ ...it, account: it.s.status === 'confirmed' ? accountOf(it.s.account_id) : null }));
  const rank = { claimed: 0, missing: 1, confirmed: 2 };
  const stamp = (s) => Date.parse(s.posted_at ?? s.published_at ?? s.at ?? 0);
  ledger.sort((x, y) => rank[x.s.status] - rank[y.s.status] || stamp(y.s) - stamp(x.s));
  const observations = await loadLatestObservations(ledger.filter(({ s }) => s.status === 'confirmed').map(({ s }) => s.post.id));
  const schedules = liveSchedules(scheduled);
  return {
    today, current, seeding, creative, questions, assignments, states, observations, schedules,
    // A post that went out in part is already claimed, so the agenda still lists it while it needs her.
    agenda: upcoming(scheduled).filter((r) => assignments.some((a) => a.id === r.assignment_id)),
    linkFrom: linkSource(ctx, creative),
    holding: remaining(available, states).map((a) => ({ a, s: states.get(a.id) })),
    // Cards she copied or edited: one may be up on Threads already, so giving it back asks first.
    started: new Set(events.filter((e) => ['copied', 'edited'].includes(e.type)).map((e) => e.assignment_id)),
    // Cards she set aside before the pool became a feed stay skipped; Kho bài no longer lists them (Nam, 2026-11-04).
    ledger: ledger.filter(({ s }) => s.status !== 'missing'),
  };
}

// The page since 2026-11-04 (Nam), from the top: the dark hero (#today-hero), the team's week (#team-week), the pool.
// Everything of hers lives in the hero: her day (drawn by board.js into #my-day), the cards she holds, and a bar of
// small buttons for the rest. A red badge marks what asks for her (cards to explain); a quiet count marks the rest
// (posts waiting for the read). Each button opens a bottom sheet with the details and its actions, like a phone app's
// notifications.
function actsBar(m) {
  const waiting = m.ledger.filter(({ s }) => s.status === 'claimed').length;
  const act = (key, ico, label, { alert = 0, count = 0 } = {}) => `<button type="button" class="kb-act${alert ? ' is-alert' : ''}" data-sheet="${key}">
    <span class="kb-act-i">${icon(ico)}${alert ? `<b class="kb-badge" aria-label="${alert} việc cần làm">${alert}</b>` : count ? `<b class="kb-count">${count}</b>` : ''}</span><span>${label}</span></button>`;
  return `<nav class="kb-acts" id="kb-acts" aria-label="Việc của bạn">
    ${fb.list.length ? act('fix', 'feedback', 'Kể lý do sửa', { alert: fb.list.length }) : ''}
    ${act('posted', 'check', waiting ? 'Chờ xác nhận' : 'Đã đăng tuần này', { count: waiting || m.ledger.length })}
    ${m.linkFrom ? act('link', 'link', 'Tạo link') : ''}
    ${showHint() ? act('home', 'download', 'Mở nhanh') : ''}
  </nav>`;
}

// The cards she holds and has not scheduled. A scheduled card, or one that failed, is listed under Đã hẹn giờ only.
const unscheduled = (m) => m.holding.filter(({ a }) => !m.agenda.some((r) => r.assignment_id === a.id));

function heroHtml(ctx, m) {
  const waiting = unscheduled(m);
  const scheduled = m.holding.length - waiting.length;
  const empty = m.holding.length ? 'Mọi bài bạn giữ đều đã hẹn giờ.'
    : !m.seeding ? 'Thêm một tài khoản seeding trong Cài đặt để giữ và đăng bài. Trước đó bạn vẫn xem và góp ý được mọi bài trong kho chung.'
    : `Chưa giữ bài nào. Bấm dấu giữ trên bài bạn thích trong kho chung, tối đa ${HOLD_LIMIT} bài, rồi mở bài để đăng.`;
  return `${ctx.me.is_demo ? `<p class="notice">${icon('info')}<span>Tài khoản mẫu để thử portal. Bài là nội dung đã chuẩn bị; các tên @vika.demo chưa phải tài khoản Threads thật.</span></p>` : ''}
    <section class="stage today-hero kb-hero" aria-label="Hôm nay của bạn">
      ${actsBar(m)}
      <div id="my-day">${teamCache.day}</div>
      ${agendaHtml(ctx, m)}
      <div class="kb-held"><h3 class="kb-held-h">${icon('bookmark')}${m.agenda.length ? 'Đang giữ, chưa hẹn giờ' : 'Bài bạn đang giữ'} <span>${m.agenda.length ? `${waiting.length} bài` : `${m.holding.length}/${HOLD_LIMIT}`}</span></h3>
        ${scheduled ? `<p class="ag-sub">Giới hạn ${HOLD_LIMIT} bài tính cả bài đã hẹn: bạn đang dùng ${m.holding.length}/${HOLD_LIMIT}.</p>` : ''}
        ${waiting.length ? `<div class="tickets">${waiting.map(({ a, s }) => heldTicket(a, s)).join('')}</div>` : `<p class="kb-held-empty">${esc(empty)}</p>`}
        <button type="button" class="btn btn-gold sm jump" data-jump>${icon('down')}Xem kho chung</button></div>
    </section>`;
}

// One bottom sheet at a time; its own clicks go to onClick. Closing it, by the button, Esc or the backdrop, removes it.
function openSheet(inner, onClick = () => {}) {
  document.querySelector('dialog.kb-sheet')?.remove();
  const dialog = document.createElement('dialog');
  dialog.className = 'sheet kb-sheet';
  dialog.innerHTML = `<div class="sheet-grip"></div><button type="button" class="kb-sheet-x" data-x aria-label="Đóng">${icon('close')}</button>${inner}`;
  document.body.append(dialog);
  const close = () => { dialog.close(); dialog.remove(); };
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog || e.target.closest('[data-x]')) { close(); return; }
    onClick(e, close, dialog);
  });
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dialog.showModal();
  return { dialog, close };
}

function sheetFor(main, ctx, key) {
  const m = feed.mine;
  if (!m) return;
  if (key === 'fix') {
    const op = (e) => fb.cards.get(e.card_id)?.op ?? e.changes[0].before;
    openSheet(`<h2>${fb.list.length === 1 ? 'Bạn đã sửa một bài' : `Bạn đã sửa ${fb.list.length} bài`}</h2>
      <p class="small muted">Nói nhanh vì sao bạn sửa câu chữ, để bài sau viết đúng hơn. Mỗi bài chừng một phút.</p>
      <ol class="fb-rows">${fb.list.map((e) => `<li><span class="fb-t"><span class="t">${esc(firstLine(op(e), 90))}</span><span class="tiny muted">Đã sửa ${esc(changedWhat(e))}</span></span>
        <button type="button" class="btn sm btn-ink" data-talk="${esc(e.assignment_id)}">Nói về bài này</button></li>`).join('')}</ol>`, (e, close) => {
      const b = e.target.closest('[data-talk]');
      if (!b) return;
      close();
      talkAbout(main, ctx, m.questions, fb.list.find((x) => x.assignment_id === b.dataset.talk));
    });
  } else if (key === 'posted') {
    const waiting = m.ledger.filter(({ s }) => s.status === 'claimed').length;
    const confirmed = m.ledger.filter(({ s }) => s.status === 'confirmed').length;
    openSheet(`<h2>Đã đăng tuần này</h2><p class="small muted">${confirmed} đã xác nhận${waiting ? `, ${waiting} chờ máy đọc Threads lúc ${nextRead()}` : ''}. Máy đọc Threads 6 tiếng một lần.</p>
      ${m.ledger.length ? `<ol class="ledger">${m.ledger.map((it) => ledgerRow(it, m.today, it.s.post ? m.observations.get(it.s.post.id) : null)).join('')}</ol>`
        : '<p class="muted small">Chưa có bài nào tuần này. Bài bạn đăng sẽ nằm ở đây, chờ máy đọc Threads xác nhận.</p>'}`);
  } else if (key === 'link' && !m.linkFrom) {
    openSheet('<h2>Tạo link cho bài tự viết</h2><p class="small muted">Bạn chưa có Bình luận 2. Vào Cài đặt, thêm Bình luận 2 cho tài khoản của bạn rồi quay lại tạo link.</p><div class="row-actions"><a class="btn btn-ink" href="#/cai-dat">Mở Cài đặt</a></div>');
  } else if (key === 'link') {
    openSheet(`<h2>Tạo link cho bài tự viết</h2>${creativeBody(ctx, m.creative, m.linkFrom)}`, (e, close, root) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'mint') mint(root, m.linkFrom);
      else if (b.dataset.linkAcct) {
        m.linkFrom = linkSource(ctx, null, ctx.team.accounts.find((x) => x.id === b.dataset.linkAcct));
        root.querySelectorAll('[data-link-acct]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        root.querySelector('#minted').innerHTML = '';
      }
    });
  } else if (key === 'home') {
    // The portal sends no reminders, so it asks once to be added to the home screen; Đã hiểu hides the button for good.
    openSheet(`<h2>Mở nhanh hơn từ màn hình chính</h2><p class="small muted">iPhone: nút Chia sẻ, chọn "Thêm vào MH chính". Android: ⋮, chọn "Thêm vào màn hình chính".</p>
      <div class="row-actions"><button type="button" class="btn btn-ink" data-ok>Đã hiểu</button></div>`, (e, close) => {
      if (!e.target.closest('[data-ok]')) return;
      try { localStorage.setItem(A2HS, '1'); } catch { /* storage blocked */ }
      close();
      main.querySelector('[data-sheet="home"]')?.remove();
    });
  }
}

/* ---------- Kho chung: the whole pool as a feed ---------- */

// The feed outlives the page, so a trip to a card and back lands on the same chunks, filter and notes, and main.js
// puts her back where she was. After FRESH_MS the page reads the pool again from the top.
const FRESH_MS = 5 * 60_000;
// Bảng vàng's Nội dung opens Kho bài on one pillar through this key (Nam, 2026-11-04).
export const POOL_PILLAR_KEY = 'studio.pool.pillar';
const filtered = () => feed.filter !== 'all' || Boolean(feed.pillar);
const feed = { member: null, filter: 'all', pillar: '', cards: [], total: 0, allTotal: 0, done: false, at: 0, token: 0, next: null, mine: null, holdCount: 0, refreshing: null };

// A card keeps what she did to it (c.cut once measured, c.open, c.showOld), so a feed painted again from
// memory has the same heights and main.js lands her on the same card.
function feedCard(ctx, c, i) {
  const stats = [[shortCount(c.source_likes), 'thích'], [shortCount(c.source_reposts), 'đăng lại']].filter(([v]) => v && v !== '0');
  const cut = c.cut === true;
  return `<li class="fc${c.held ? ' is-held' : ''}" data-card="${esc(c.id)}" style="--i:${i}">
    <article class="fc-post">
      <div class="fc-top"><span class="tags">${pillarTag(c.pillar ?? null, { edit: `card:${c.id}` })}${cardTags({ ...c, pillar: null })}</span>${c.source_url ? `<a class="fc-src" href="${esc(c.source_url)}" target="_blank" rel="noopener noreferrer">Bài gốc${stats.length ? ` · ${stats.map(([v, l]) => `${v} ${l}`).join(' · ')}` : ''}${icon('out')}</a>` : ''}</div>
      <div class="fc-text${cut ? ' is-cut' : ''}" data-clamp>
        <p class="fc-op">${esc(c.op)}</p>
        ${c.r1 ? `<div class="fc-r1"><span class="fc-lbl">Bình luận 1</span><p>${esc(c.r1)}</p></div>` : ''}
      </div>
      <button type="button" class="fc-more" data-more>Mở bài${icon('right')}</button>
      <div class="fc-foot">
        ${c.like_mine ? `<span class="fc-note">${icon('info')}Giống một bài bạn đã đăng tuần này. Vẫn đăng được, tuỳ bạn.</span>` : '<span></span>'}
        <span class="fc-acts" data-acts>${actsHtml(c)}</span>
      </div>
    </article>
    ${talkHtml(ctx, c, threads.get(c.id) ?? [], { open: c.open, showOld: c.showOld })}
  </li>`;
}

const skeletons = (n = 2) => Array.from({ length: n }, (_, i) => `<div class="fc fc-sk" style="--sk-index:${i}" aria-hidden="true">
  <div class="fc-post"><span class="sk-line" style="--sk-width:30%"></span><span class="sk-line" style="--sk-width:92%"></span><span class="sk-line" style="--sk-width:84%"></span><span class="sk-line" style="--sk-width:58%"></span><span class="sk-pill"></span></div>
  <div class="talk"></div></div>`).join('');

const poolTitle = (n) => `${num(n)} bài trong kho chung`;

// A bottom sheet with a few choices. Resolves with the data-choice she taps, or null when she closes it.
function ask(inner) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'sheet';
    dialog.innerHTML = `<div class="sheet-grip"></div>${inner}`;
    document.body.append(dialog);
    const done = (choice) => { dialog.close(); dialog.remove(); resolve(choice); };
    dialog.addEventListener('click', (e) => { const b = e.target.closest('[data-choice]'); if (b) done(b.dataset.choice); });
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
    dialog.showModal();
  });
}

function paintCount(main) {
  const el = main.querySelector('[data-hold-count]');
  if (!el) return;
  el.innerHTML = countHtml(feed.holdCount);
  el.classList.toggle('is-full', feed.holdCount >= HOLD_LIMIT);
}

// Her cards again after a hold, an unhold or a return from a card. The top repaints in place only when it changed.
function refreshTop(main, ctx) {
  feed.refreshing = loadMine(ctx).then((fresh) => {
    const before = feed.mine;
    feed.mine = fresh;
    feed.holdCount = fresh.holding.length;
    paintCount(main);
    // Feed cards follow what changed on a card's page: a card held there, or given back, and its schedule.
    for (const c of feed.cards) {
      const now = fresh.holding.find(({ a }) => a.card.id === c.id)?.a.id ?? null;
      if (!now && !c.held) continue;
      c.held = now;
      main.querySelector(`#feed [data-card="${CSS.escape(c.id)}"]`)?.classList.toggle('is-held', Boolean(now));
      const acts = main.querySelector(`#feed [data-card="${CSS.escape(c.id)}"] [data-acts]`);
      if (acts) acts.innerHTML = actsHtml(c);
    }
    const hero = main.querySelector('#today-hero');
    const heroNew = heroHtml(ctx, fresh);
    if (hero && !(before && heroNew === heroHtml(ctx, before))) hero.innerHTML = heroNew;
  }).catch((error) => console.error(error));
  return feed.refreshing;
}

function wireFeed(main, ctx, { seeding }) {
  const list = main.querySelector('#feed');
  const end = main.querySelector('#feed-end');
  const title = main.querySelector('#pool-title');
  const count = main.querySelector('#feed-count');
  let busy = false;

  // A card's text opens fully on a tap. Whether it is cut is measured once per card, a whole chunk in one frame.
  const cardOf = (li) => feed.cards.find((c) => c.id === li.dataset.card);
  function measure(lis) {
    const fresh = lis.filter((li) => cardOf(li)?.cut === undefined);
    if (!fresh.length) return;
    requestAnimationFrame(() => {
      const cuts = fresh.map((li) => { const text = li.querySelector('[data-clamp]'); return text.scrollHeight > text.clientHeight + 4; });
      fresh.forEach((li, i) => {
        const card = cardOf(li);
        if (card) card.cut = cuts[i];
        li.querySelector('[data-clamp]').classList.toggle('is-cut', cuts[i]);
      });
    });
  }

  // The first chunk loads before the router puts the page on screen; once she has left the page, nothing more loads.
  let shown = false;
  const gone = () => { if (main.isConnected) shown = true; return shown && !main.isConnected; };
  const near = () => main.isConnected && end.getBoundingClientRect().top < window.innerHeight + 1600;
  const pageKey = () => `${feed.filter}:${feed.pillar}:${feed.cards.length}`;
  const fetchNext = () => {
    if (feed.next?.key !== pageKey()) feed.next = { key: pageKey(), promise: loadPoolPage({ offset: feed.cards.length, limit: FEED_CHUNK, filter: feed.filter, pillar: feed.pillar }) };
    return feed.next.promise;
  };

  function append(cards, { animate = true } = {}) {
    const start = list.children.length;
    list.insertAdjacentHTML('beforeend', cards.map((c, i) => feedCard(ctx, c, animate ? i : 0)).join(''));
    const added = [...list.children].slice(start);
    if (!animate) added.forEach((li) => li.classList.add('no-enter'));
    measure(added);
  }
  function paintEnd() {
    end.innerHTML = feed.done
      ? `<p class="feed-done">${feed.cards.length ? (!filtered() ? `Hết kho. Bạn đã xem cả ${num(feed.cards.length)} bài.` : `Hết bài khớp bộ lọc này · ${num(feed.cards.length)} bài.`)
        : !filtered() ? 'Kho chung đã hết bài. Admin sẽ thêm bài mới.' : 'Không có bài nào khớp bộ lọc này.'}</p>`
      : skeletons(feed.cards.length ? 1 : 3);
  }

  async function more() {
    if (busy || feed.done || gone()) return;
    busy = true;
    const token = feed.token;
    paintEnd();
    try {
      const page = await fetchNext();
      if (token !== feed.token || gone()) return;
      feed.next = null;
      // Someone may have taken a card since the last chunk, so the offsets move; a card already shown stays once.
      const seen = new Set(feed.cards.map((c) => c.id));
      const fresh = page.cards.filter((c) => !seen.has(c.id));
      for (const c of fresh) threads.set(c.id, c.comments ?? []);
      feed.cards.push(...fresh);
      feed.total = page.total;
      feed.done = page.cards.length < FEED_CHUNK;
      feed.at = Date.now();
      if (!filtered()) { feed.allTotal = page.total; title.textContent = poolTitle(page.total); }
      count.textContent = !filtered() ? '' : `${num(page.total)} bài`;
      append(fresh);
      paintEnd();
      if (!feed.done) fetchNext().catch(() => { feed.next = null; });
    } catch (error) {
      console.error(error);
      feed.next = null;
      end.innerHTML = '<p class="feed-done">Chưa tải được thêm bài. <button type="button" class="linkish strong" data-feed-retry>Thử lại</button></p>';
    } finally {
      if (token === feed.token) busy = false;
    }
    if (near()) more();
  }

  const watch = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) more(); }, { rootMargin: '0px 0px 1600px 0px' });
  watch.observe(end);

  // A card that left the pool folds away where it stood.
  function dropRow(id) {
    feed.cards = feed.cards.filter((c) => c.id !== id);
    const li = list.querySelector(`[data-card="${CSS.escape(id)}"]`);
    if (!li) return;
    li.style.height = `${li.offsetHeight}px`;
    requestAnimationFrame(() => li.classList.add('is-leaving'));
    setTimeout(() => li.remove(), 380);
  }

  function setHeld(id, assignmentId) {
    const card = feed.cards.find((c) => c.id === id);
    if (card) card.held = assignmentId;
    const li = list.querySelector(`[data-card="${CSS.escape(id)}"]`);
    if (!card || !li) return;
    li.classList.toggle('is-held', Boolean(assignmentId));
    li.querySelector('[data-acts]').innerHTML = actsHtml(card);
  }
  const waiting = (button, on) => { if (!button) return; button.disabled = on; button.classList.toggle('is-busy', on); };

  async function hold(id, button) {
    waiting(button, true);
    button?.setAttribute('aria-pressed', 'true');
    let result;
    try { result = await takeCard(id); } catch (error) { console.error(error); result = { error: 'failed' }; }
    if (result?.assignment_id) {
      feed.holdCount += 1;
      setHeld(id, result.assignment_id);
      paintCount(main);
      toast(feed.holdCount >= HOLD_LIMIT ? `Đã giữ bài. Bạn đang giữ đủ ${HOLD_LIMIT} bài.` : `Đã giữ bài. Bạn đang giữ ${feed.holdCount}/${HOLD_LIMIT} bài.`);
      refreshTop(main, ctx);
      return true;
    }
    waiting(button, false);
    button?.setAttribute('aria-pressed', 'false');
    if (result?.error === 'limit') { await refreshTop(main, ctx); limitSheet(id); return false; }
    toast(takeMessage(result));
    if (result?.error === 'taken') dropRow(id);
    return false;
  }

  async function unhold(id, assignmentId, button) {
    waiting(button, true);
    try { await releaseCard(assignmentId); } catch (error) {
      console.error(error);
      toast('Chưa bỏ giữ được. Thử lại nhé.');
      waiting(button, false);
      return false;
    }
    feed.holdCount = Math.max(0, feed.holdCount - 1);
    setHeld(id, null);
    paintCount(main);
    refreshTop(main, ctx);
    return true;
  }

  // A card over the limit: the sheet says the limit plainly and lets her swap one of her held cards for it in one tap.
  async function limitSheet(id) {
    await feed.refreshing;
    // A scheduled card cannot be swapped away.
    const held = (feed.mine?.holding ?? []).filter(({ a }) => !isWaiting(feed.mine.schedules.get(a.id)));
    const choice = await ask(`<h2>Bạn đang giữ đủ ${HOLD_LIMIT} bài</h2>
      <p class="muted small">Mỗi bạn giữ tối đa ${HOLD_LIMIT} bài chưa đăng, để kho còn bài cho cả nhóm. Đăng một bài trước, hoặc đổi một bài dưới đây lấy bài vừa chọn.</p>
      <ol class="limit-list">${held.map(({ a }) => `<li><span class="t">${esc(firstLine(a.card.op, 90))}${feed.mine.started.has(a.id) ? '<span class="tag gold">Đang làm dở</span>' : ''}</span>
        <button type="button" class="btn btn-line sm" data-choice="${esc(a.id)}">Đổi</button></li>`).join('')}</ol>
      <div class="row-actions"><button type="button" class="btn btn-ink" data-choice="later">Để sau</button></div>`);
    const old = held.find(({ a }) => a.id === choice)?.a;
    if (!old || !(await unhold(old.card.id, old.id))) return;
    if (await hold(id, list.querySelector(`[data-card="${CSS.escape(id)}"] [data-hold]`))) toast('Đã đổi. Bài cũ về kho chung, bài mới là của bạn.');
  }

  async function toggleHold(button) {
    const id = button.dataset.hold;
    const assignmentId = button.dataset.assignment;
    if (assignmentId) {
      if (isWaiting(feed.mine?.schedules.get(assignmentId))) {
        toast('Bài này đã hẹn giờ. Mở bài và huỷ lịch trước.');
        return;
      }
      // A card she copied or edited may be up on Threads already: ask before it goes back.
      if (feed.mine?.started.has(assignmentId)) {
        const choice = await ask(`<h2>Bỏ giữ bài bạn đang làm dở?</h2>
          <p class="muted small">Bạn đã sao chép hoặc sửa bài này. Nếu bạn đã đăng rồi, mở bài và bấm Đã đăng xong.</p>
          <div class="leave-acts"><button type="button" class="btn btn-ink" data-choice="open">Mở bài</button>
            <button type="button" class="btn btn-line" data-choice="release">Bỏ giữ, trả về kho chung</button>
            <button type="button" class="linkish" data-choice="keep">Giữ lại</button></div>`);
        if (choice === 'open') { location.hash = `#/bai/${encodeURIComponent(assignmentId)}`; return; }
        if (choice !== 'release') return;
      }
      if (await unhold(id, assignmentId, button)) toast('Đã bỏ giữ. Bài về kho chung cho cả nhóm.');
      return;
    }
    if (!seeding) { toast('Thêm một tài khoản seeding trong Cài đặt rồi giữ bài nhé.'); return; }
    if (feed.holdCount >= HOLD_LIMIT) { limitSheet(id); return; }
    hold(id, button);
  }

  // One tap goes straight into the card's page (Nam, 2026-11-30), holding nothing: reading is not taking. A card she
  // already holds opens as hers.
  function openFull(id) {
    const c = feed.cards.find((x) => x.id === id);
    if (c) location.hash = c.held ? `#/bai/${encodeURIComponent(c.held)}` : `#/xem/${encodeURIComponent(c.id)}`;
  }

  function setFilter(button) {
    if (feed.filter === button.dataset.filter) return;
    feed.filter = button.dataset.filter;
    main.querySelectorAll('[data-filter]').forEach((x) => x.setAttribute('aria-pressed', String(x === button)));
    restart();
  }

  // A pillar picked in the toolbar, or brought from Bảng vàng.
  function setPillarFilter(key) {
    if (feed.pillar === key) return;
    feed.pillar = key;
    const pick = main.querySelector('[data-pool-pillar]');
    if (pick) { pick.value = key; paintPillarPick(pick.closest('.fd-pick')); }
    restart();
  }

  function restart() {
    feed.token += 1;
    feed.cards = [];
    feed.done = false;
    feed.next = null;
    busy = false;
    // The list starts again at the top of the pool, and so does she if she had scrolled past it.
    const top = main.querySelector('#pool').getBoundingClientRect().top + window.scrollY - 70;
    if (window.scrollY > top) window.scrollTo({ top, behavior: 'instant' });
    list.innerHTML = '';
    more();
  }

  main.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) {
      // A tap on the post itself opens it; a link, the pillar picker or selected text does not.
      const post = e.target.closest('.fc-post');
      if (post && list.contains(post) && !e.target.closest('a,select,label,input,textarea') && !String(window.getSelection())) openFull(post.closest('.fc').dataset.card);
      return;
    }
    if (!main.contains(b)) return;
    if (b.dataset.hold) toggleHold(b);
    else if ('holdCount' in b.dataset) main.querySelector('#today-hero').scrollIntoView({ behavior: 'smooth', block: 'start' });
    else if ('more' in b.dataset) openFull(b.closest('.fc').dataset.card);
    else if (b.dataset.filter) setFilter(b);
    else if ('feedRetry' in b.dataset) more();
    else if ('talkToggle' in b.dataset || 'talkOlder' in b.dataset) {
      // talk.js has already opened the thread; the card remembers it for the way back.
      const li = b.closest('.fc');
      const card = li && cardOf(li);
      if (card) Object.assign(card, { open: li.querySelector('.talk').classList.contains('is-open'), showOld: card.showOld || 'talkOlder' in b.dataset });
    }
    else if ('jump' in b.dataset) main.querySelector('#pool').scrollIntoView({ behavior: 'smooth', block: 'start' });
    else if (b.dataset.pillarEdit) editPillar(b);
  });
  main.querySelector('[data-pool-pillar]')?.addEventListener('change', (e) => setPillarFilter(e.target.value));

  // Any member fixes a card's pillar (Nam, 2026-11-04); the tag changes in place.
  async function editPillar(b) {
    const id = b.dataset.pillarEdit.split(':')[1];
    const card = feed.cards.find((c) => c.id === id);
    const next = await pickPillar(card?.pillar ?? null);
    if (!next || next === card?.pillar) return;
    try {
      await setPillar('card', id, next);
      if (card) card.pillar = next;
      b.outerHTML = pillarTag(next, { edit: `card:${id}` });
      toast(`Đã đổi sang ${pillarMeta(next).vi}`);
    } catch (error) {
      console.error(error);
      toast('Chưa đổi được dạng bài. Thử lại nhé.');
    }
  }

  // Bảng vàng sent her here for one pillar: the pool starts again on it.
  let brought = null;
  try { brought = sessionStorage.getItem(POOL_PILLAR_KEY); sessionStorage.removeItem(POOL_PILLAR_KEY); } catch { /* storage blocked */ }
  const arrived = Boolean(brought && (brought === 'none' || PILLARS.some((p) => p.key === brought)) && brought !== feed.pillar);
  if (arrived) {
    setPillarFilter(brought);
    requestAnimationFrame(() => main.querySelector('#pool')?.scrollIntoView({ block: 'start' }));
  }

  // The chunks already in memory come back at once and without the entry motion; otherwise the first chunk loads.
  if (arrived) { /* restart() above loads the pillar's first chunk */ }
  else if (feed.cards.length) {
    append(feed.cards, { animate: false });
    paintEnd();
  } else more();

  wireTalk(list, ctx, {
    onChange(cardId, notes) {
      const card = feed.cards.find((c) => c.id === cardId);
      if (card) card.comments = notes;
    },
  });
}

/* ---------- The page ---------- */

// The hero keeps one listener across its repaints: a button of the bar, or a kind's button in her day, opens its sheet.
function wireHero(main, ctx, m) {
  main.querySelector('#today-hero').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sheet]');
    if (b) sheetFor(main, ctx, b.dataset.sheet);
  });
  loadFeedback(main, ctx, m.questions).catch(() => { /* the badge returns on the next visit */ });
}

// The pillar picker beside the filters: one pillar, or all.
function poolPillarPick() {
  const p = feed.pillar ? pillarMeta(feed.pillar) : null;
  return `<label class="fd-pick fd-pl${p ? ' on' : ''}"${p ? ` style="--pc:${p.color}"` : ''}><i class="pl-dot" aria-hidden="true"></i>
    <select data-pool-pillar aria-label="Lọc theo dạng bài"><option value="">Mọi dạng bài</option>${PILLARS.map((x) => `<option value="${x.key}"${feed.pillar === x.key ? ' selected' : ''}>${esc(x.vi)}</option>`).join('')}</select>${icon('down')}</label>`;
}
function paintPillarPick(label) {
  if (!label) return;
  const p = feed.pillar ? pillarMeta(feed.pillar) : null;
  label.classList.toggle('on', Boolean(p));
  if (p) label.style.setProperty('--pc', p.color); else label.style.removeProperty('--pc');
}

/* ---------- Hoạt động của nhóm: everyone's week at the top (Nam, 2026-11-04) ---------- */

// Bảng vàng's old Hoạt động tab, drawn by board.js. It loads after the page so the pool is not held up, and the last
// drawing paints at once on the way back from a card, so the feed below keeps its place while the fresh one loads.
const teamCache = { html: '', day: '' };
const teamSkeleton = `<div class="bv-quests kb-team-sk" aria-hidden="true"><span class="sk-line" style="--sk-width:40%"></span>
  <span class="sk-line" style="--sk-width:90%"></span><span class="sk-line" style="--sk-width:84%"></span><span class="sk-line" style="--sk-width:76%"></span></div>`;
async function paintTeam(main, ctx) {
  const host = main.querySelector('#team-week');
  try {
    const { mountTeamWeek } = await import('./board.js?v=20261215b');
    if (!host.isConnected) return;
    const { day } = await mountTeamWeek(host, ctx, { still: Boolean(teamCache.html) });
    // Her day fills the hero's slot; refreshTop draws the hero again from this copy.
    teamCache.day = day;
    const slot = main.querySelector('#my-day');
    if (slot && slot.innerHTML !== day) slot.innerHTML = day;
    // Kept without the entry motion, so a return from a card does not play it again.
    teamCache.html = host.innerHTML.replace('class="bv kb-team"', 'class="bv kb-team is-still"');
  } catch (error) {
    console.error(error);
    if (!teamCache.html) host.innerHTML = '<p class="muted small">Chưa tải được hoạt động của nhóm. Mở lại trang để thử lại.</p>';
  }
}

export async function renderToday(main, ctx) {
  if (feed.member !== ctx.me.id || Date.now() - feed.at > FRESH_MS) {
    Object.assign(feed, { member: ctx.me.id, cards: [], total: 0, allTotal: 0, done: false, next: null, mine: null, token: feed.token + 1 });
    threads.clear();
  }
  const reuse = Boolean(feed.mine && feed.cards.length);
  // Coming back from a card, the page paints from memory at once and main.js restores her place; her cards load
  // behind it and the top repaints in place. A first visit waits for her cards and the first chunk together.
  if (!feed.cards.length) feed.next = { key: `${feed.filter}:${feed.pillar}:0`, promise: loadPoolPage({ offset: 0, limit: FEED_CHUNK, filter: feed.filter, pillar: feed.pillar }) };
  const m = reuse ? feed.mine : await loadMine(ctx);
  if (!reuse && feed.next) await feed.next.promise.catch(() => null);
  feed.mine = m;
  feed.holdCount = m.holding.length;

  main.innerHTML = `<div id="today-hero">${heroHtml(ctx, m)}</div>
    ${inlineHtml(ctx)}
    <div id="team-week" class="kb-team-host">${teamCache.html || teamSkeleton}</div>
    <section class="pool-sec" id="pool" aria-labelledby="pool-title">
      <div class="feed-head"><div><p class="eyebrow">Kho chung · cả nhóm</p><h2 class="section-title" id="pool-title">${feed.allTotal ? poolTitle(feed.allTotal) : 'Kho chung'}</h2>
        <p class="sub">Bấm dấu giữ để giữ bài cho bạn, tối đa ${HOLD_LIMIT} bài; bài bạn giữ rời kho của cả nhóm. Thấy ý bài có vấn đề thì viết vào Góp ý nội dung, bài vẫn ở kho cho bạn khác.</p></div></div>
      <div class="feed-tools"><div class="seg" role="group" aria-label="Lọc bài">${FEED_FILTERS.map(([v, l]) => `<button type="button" data-filter="${v}" aria-pressed="${feed.filter === v}">${l}</button>`).join('')}</div>
        ${poolPillarPick()}
        <span class="feed-count" id="feed-count">${filtered() && feed.total ? `${num(feed.total)} bài` : ''}</span>
        <button type="button" class="hold-count${feed.holdCount >= HOLD_LIMIT ? ' is-full' : ''}" data-hold-count aria-label="Bài bạn đang giữ">${countHtml(feed.holdCount)}</button></div>
      <ol class="feed" id="feed"></ol>
      <div class="feed-end" id="feed-end" aria-live="polite"></div>
    </section>`;
  if (reuse) main.dataset.keepScroll = '1';
  wireHero(main, ctx, m);
  wireInline(main.querySelector('.bk-inline'), ctx);
  wireFeed(main, ctx, { seeding: m.seeding });
  paintTeam(main, ctx);
  // Her slots change when she stops an account, so Kho bài paints again after the pop-up.
  connectGate(ctx, () => renderToday(main, ctx));

  // Back from a card, the page is painted from memory first; the line says her cards and schedule are still coming.
  if (reuse) {
    const hero = main.querySelector('#today-hero');
    hero.insertAdjacentHTML('beforebegin', '<p class="kb-loading" role="status"><span class="spin" aria-hidden="true"></span>Đang cập nhật bài và lịch đăng…</p>');
    refreshTop(main, ctx).finally(() => { main.querySelector('.kb-loading')?.remove(); follow(main, ctx); });
  } else follow(main, ctx);
}

// While a post is being sent, the page reads again every 5 seconds, so the schedule moves on by itself.
function follow(main, ctx) {
  let seen = false;
  const tick = () => {
    seen ||= main.isConnected;
    if (seen && !main.isConnected) return;
    if (!feed.mine?.agenda.some((r) => r.state !== 'failed' && isSending(r))) return;
    refreshTop(main, ctx).finally(() => setTimeout(tick, 5000));
  };
  setTimeout(tick, 5000);
}
