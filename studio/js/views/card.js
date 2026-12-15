import { loadAssignment, loadEvents, loadPosts, recordEvent, loadComments, releaseCard, loadPostedSince, loadThreadsAccounts, loadScheduled, threadsCall, loadCard, takeCard, loadTargets } from '../data.js?v=20261215b';
import { connection, liveSchedules, isWaiting, isSending, countdown, whenLine, errorText, threadsLength, suggestTime, vnClock, dayName } from '../lib/schedule.js?v=20261215b';
import { scheduleHtml, readyHtml, confirmNow, pickTime, showWait } from './publish.js?v=20261215b';
import { issuedLink, postingState, vnDate, skippedIds, nextRead } from '../lib/week.js?v=20261215b';
import { targetOn } from '../lib/board.js?v=20261215b';
import { appLink, buildCt, replyText, withHttps } from '../lib/ct.js?v=20261215b';
import { ENGINE_LABEL, PULL_LABEL, isEdited } from '../lib/edits.js';
import { pendingCards } from '../lib/chat.js';
import { esc, copyText, toast, draftStore, icon, cardTags, autoGrow } from '../ui.js?v=20261215b';
import { memberR2, postAccounts, linkCode } from './shared.js';
import { SKIP_REASONS } from '../lib/feedback.js';
import { takeMessage } from '../lib/feed.js?v=20261215b';
import { liveNotes } from '../lib/feed.js?v=20261215b';
import { talkHtml, wireTalk, threads } from './talk.js?v=20261215b';

const THREADS_LIMIT = 500;
const THREADS_URL = 'https://www.threads.com/';
const PARTS = [
  ['op', 'Bài đăng', 'Đăng lên Threads'],
  ['r1', 'Bình luận 1', 'Tự trả lời ngay dưới bài'],
  ['r2', 'Bình luận 2', 'Trả lời ngay dưới bình luận 1'],
];
const TABS = [['why', 'Vì sao chọn'], ['src', 'Bài gốc'], ['keep', 'Ý cần giữ']];

// The page renders once. Every action after that updates only the piece it changed, so typing,
// copying and choosing never reload the page or move the reader.
export async function renderCard(main, ctx, assignmentId, cardId = null) {
  // Opened from Kho chung to read: a stand-in for the assignment she does not have yet.
  const card = cardId ? await loadCard(cardId) : null;
  const a = cardId ? card && { id: `xem-${cardId}`, member_id: ctx.me.id, released_at: null, card } : await loadAssignment(assignmentId);
  if (!a) {
    main.innerHTML = `<a class="linkish" href="#/">${icon('left')}Kho bài</a><div class="empty" style="margin-top:16px"><h2>Không tìm thấy bài này</h2><p>Bài có thể đã được đổi tuần.</p></div>`;
    return;
  }
  const mine = a.member_id === ctx.me.id && !a.released_at;
  // A Insights note written from this page carries the card (views/jot.js); main.js clears it on the next page.
  ctx.jotCard = { id: a.card.id, op: a.card.op };
  // A card she has not held has no assignment yet, so nothing is asked for one: the stand-in id is not a real one.
  const held = cardId ? [] : [a.id];
  const [events, posts, notes, today, connected, scheduled, targets] = await Promise.all([loadEvents(held), loadPosts(held), loadComments([a.card.id]),
    mine ? loadPostedSince(a.member_id, new Date(`${vnDate()}T00:00:00+07:00`).toISOString()).catch(() => []) : [],
    loadThreadsAccounts(), loadScheduled(a.member_id), loadTargets().catch(() => [])]);
  threads.set(a.card.id, liveNotes(notes));
  const view = {
    main,
    ctx,
    a,
    card: a.card,
    // A card released to the shared pool (migration card_pool) is nobody's until a member takes it again.
    released: Boolean(a.released_at),
    mine,
    unheld: Boolean(cardId),
    cardAccounts: ctx.team.accounts.filter((x) => x.member_id === a.member_id && x.kind === 'card'),
    events,
    post: posts[0] ?? null,
    tab: 'why',
    connected,
    scheduled,
    targets,
    // The cards she already posted today, for how much today still owes.
    doneToday: [...new Map(today.map((e) => [e.assignment_id, e.type])).entries()].filter(([, type]) => type === 'posted').map(([id]) => id),
    // Text she changed on a scheduled card and has not saved into the schedule.
    typed: {},
    answered: new Set(events.filter((e) => e.type === 'answered' && ['edit', 'chat'].includes(e.payload?.kind)).map((e) => e.payload.part)),
  };
  // Her Bình luận 2 text is hers, one for every seeding account (Nam, 2026-09-27); its link carries the code of the
  // account she posts on (Nam, 2026-11-04), which she picks above Bình luận 2.
  view.r2 = memberR2(ctx, a.member_id);
  view.home = view.r2?.account ?? null;
  view.accounts = postAccounts(ctx, a.member_id);
  view.linkAccount = startAccount(view);
  // A scheduled card stays on the account it was scheduled for.
  if (sched(view)) view.linkAccount = ctx.team.accounts.find((x) => x.id === sched(view).account_id) ?? view.linkAccount;
  ctx.onLeave = () => askLeave(view);
  paint(view);
  watch(view);
}

// Reading holds nothing. The first thing she does with the card holds it: an edit, a copy, a post or a schedule.
// Resolves false, and says why, when the card cannot be hers.
function ensureHeld(view) {
  if (!view.unheld) return Promise.resolve(true);
  view.holding ??= (async () => {
    if (!view.cardAccounts.some((x) => x.active !== false)) {
      toast('Thêm một tài khoản seeding trong Cài đặt rồi dùng bài nhé.');
      return false;
    }
    let result;
    try { result = await takeCard(view.card.id); } catch (error) { console.error(error); result = null; }
    if (!result?.assignment_id) { toast(takeMessage(result)); return false; }
    view.a.id = result.assignment_id;
    view.unheld = false;
    // The address becomes the held card's own, without painting the page again.
    history.replaceState(null, '', `#/bai/${encodeURIComponent(view.a.id)}`);
    // What she typed while the hold was on its way is kept under the card's real name.
    for (const [part] of PARTS) {
      const area = q(view, `[data-edit="${part}"]`);
      if (area && area.value !== originals(view)[part]) draftStore.set(draftKey(view, part, originals(view).account), area.value);
    }
    q(view, '.post-intro').innerHTML = introHtml(view);
    q(view, '#pick').outerHTML = pickBlock(view);
    sync(view);
    toast('Đã giữ bài này cho bạn.');
    return true;
  })().finally(() => { view.holding = null; });
  return view.holding;
}

// The time Studio proposes for this card (lib/schedule.js suggestTime), so one tap can schedule it.
const suggestion = (view) => suggestTime({ rows: view.scheduled, accountId: view.linkAccount?.id, assignmentId: view.a.id, done: view.doneToday,
  target: (day) => targetOn(view.targets, view.ctx.team.accounts, view.a.member_id, day).seeding });

// Done with a card, she goes back where she came from, at the same place on it (Nam, 2026-11-30): the pool, her held
// cards, wherever that was. A card opened from a bare link goes to Kho bài.
function goBack(view) {
  if (!view.root.isConnected) return;
  if (view.ctx.cameFrom) history.back(); else location.hash = '#/';
}

const sched = (view) => liveSchedules(view.scheduled).get(view.a.id) ?? null;
const canPublish = (view) => view.mine && !view.post && !view.released && !isClaimed(view) && view.linkAccount
  && connection(view.connected, view.linkAccount) === 'connected';

// The account a card starts on: where it was posted, else her last pick on this card, else the account its link was
// made for, else the one she picked last on any card (Nam, 2026-11-30), else a connected one.
const PICK_KEY = 'studio.cardAccount.';
const LAST_KEY = 'studio.lastAccount.';
function rememberAccount(view, id) {
  try { localStorage.setItem(LAST_KEY + view.a.member_id, id); } catch { /* storage blocked: her latest schedule still says */ }
}
// On this device, her last pick; on another one, the account of her latest schedule.
function lastAccount(view) {
  let kept = null;
  try { kept = localStorage.getItem(LAST_KEY + view.a.member_id); } catch { /* storage blocked */ }
  const latest = [...view.scheduled].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  return view.accounts.find((x) => x.id === kept) ?? view.accounts.find((x) => x.id === latest?.account_id) ?? null;
}
function startAccount(view) {
  const find = (id) => view.accounts.find((x) => x.id === id) ?? null;
  if (view.post) return view.ctx.team.accounts.find((x) => x.id === view.post.account_id) ?? null;
  let kept = null;
  try { kept = localStorage.getItem(PICK_KEY + view.a.id); } catch { /* storage blocked */ }
  const chosen = find(kept) ?? find(issuedLink(view.events, view.a.id)?.account_id);
  if (chosen) return chosen;
  return lastAccount(view) ?? view.accounts.find((x) => connection(view.connected, x) === 'connected') ?? view.accounts[0] ?? view.home;
}

// The card's link: the posted one, else the one already issued for the chosen account, else a new one from that
// account's code. A link issued before codes were per account carries her first account, so it stays on that account.
function ctOf(view) {
  if (view.post?.ct) return view.post.ct;
  const issued = issuedLink(view.events, view.a.id);
  const account = view.linkAccount;
  if (issued && (!account || issued.account_id === account.id)) return issued.ct;
  return account ? buildCt(linkCode(view.ctx, account), view.card.card_code) : issued?.ct ?? null;
}
const postedOn = (view) => view.post ? view.ctx.team.accounts.find((x) => x.id === view.post.account_id) ?? null : null;
// The member's own word: "posted" (claimed) until the daily read confirms it, or "missing" when that read found nothing.
const claim = (view) => postingState(view.events, view.post ? [view.post] : []).get(view.a.id) ?? null;
const isClaimed = (view) => claim(view)?.status === 'claimed';
const VN = 'Asia/Ho_Chi_Minh';
const vnTime = (at) => new Intl.DateTimeFormat('vi-VN', { timeZone: VN, hour: '2-digit', minute: '2-digit' }).format(new Date(at));
const whenPosted = (at) => `${vnTime(at)}${vnDate(new Date(at)) === vnDate() ? ' hôm nay' : ` ngày ${vnDate(new Date(at)).split('-').reverse().slice(0, 2).map(Number).join('/')}`}`;

function originals(view) {
  const account = view.linkAccount;
  const ct = ctOf(view);
  const r2 = account && ct ? replyText(view.card.r2, view.r2.r2_template, appLink(ct)) : null;
  return { op: view.card.op, r1: view.card.r1, r2, account };
}

const draftKey = (view, part, account) => `${view.a.id}.${part}${part === 'r2' && account ? `.${account.id}` : ''}`;
// Bình luận 2 counts as copied only with the link it carries now: after she switches account, she copies it again.
const copiedParts = (view) => {
  const ct = ctOf(view);
  return new Set(view.events.filter((e) => e.type === 'copied' && (e.payload?.part !== 'r2' || !e.payload.ct || e.payload.ct === ct))
    .map((e) => e.payload?.part));
};
const textOf = (view, part, o) => {
  const row = sched(view);
  if (row) return view.typed[part] ?? row[part];
  const draft = draftStore.get(draftKey(view, part, o.account));
  return draft == null ? o[part] : withHttps(draft);
};
const locked = (view) => !view.mine || ['publishing', 'posted'].includes(sched(view)?.state) || (sched(view) ? isSending(sched(view)) : false);
const dirty = (view) => Object.entries(view.typed).some(([part, text]) => sched(view) && text !== sched(view)[part]);
const lastEdit = (view, part) => view.events.filter((e) => e.type === 'edited' && e.payload?.part === part).at(-1) ?? null;
const base = (view) => ({ assignment_id: view.a.id, card_id: view.card.id, account_id: view.post?.account_id ?? view.linkAccount?.id ?? view.home?.id ?? null });
const q = (view, sel) => view.root.querySelector(sel);

// The next thing to do: the first part not yet copied.
function nextStep(view, o, copied) {
  if (isClaimed(view) || sched(view) || canPublish(view)) return null;
  for (const [part] of PARTS) {
    if (copied.has(part)) continue;
    if (part === 'r2' && o.r2 === null) return null;
    return part;
  }
  return null;
}

/* ---------- Markup ---------- */

const countText = (text) => `${threadsLength(text)}/${THREADS_LIMIT}`;
const copyLabel = (done) => done ? `${icon('check')}Đã sao chép` : `${icon('copy')}Sao chép`;

function stateHtml(view, part, edited) {
  if (!edited) return '';
  const said = view.answered.has(part) ? '<span class="said">· đã gửi lý do</span>' : '';
  return `<span class="edited">Đã sửa<button type="button" data-restore="${part}">Về bản gốc</button>${said}</span>`;
}

function partBlock(view, [part, label, where], i, o) {
  const head = `<div class="part-head"><span class="label"><b>${esc(label)}</b><span class="where">${esc(where)}</span></span>`;
  if (part === 'r2' && o.r2 === null) {
    return `<li class="part" id="part-r2" data-i="${i}"><span class="step">${i + 1}</span><div class="part-card">${head}</div>
      <p class="part-empty">Bình luận 2 hiện khi thành viên có tài khoản đăng bài trong Cài đặt.</p></div></li>`;
  }
  const text = textOf(view, part, o);
  return `<li class="part" id="part-${part}" data-i="${i}">
    <span class="step">${i + 1}</span>
    <div class="part-card">
      ${head}<span class="count${threadsLength(text) > THREADS_LIMIT ? ' over' : ''}" data-count="${part}">${countText(text)}</span></div>
      ${part === 'r2' ? accountPick(view) : ''}
      <textarea rows="1" aria-label="${esc(label)}" data-edit="${part}" spellcheck="false"${locked(view) ? ' readonly' : ''}>${esc(text)}</textarea>
      <div class="part-foot"><span class="state" data-state="${part}">${stateHtml(view, part, isEdited(o[part], text))}</span>
        <button class="btn copy btn-line" data-copy="${part}">${copyLabel(false)}</button></div>
      ${part === 'op' && view.card.runner_up_op ? `<details class="alt"><summary>Có bản thay thế cho bài đăng<span class="plus"></span></summary>
        <p class="plain">${esc(view.card.runner_up_op)}</p>
        <button class="btn sm btn-line" data-copy-alt style="margin-bottom:12px">${icon('copy')}Sao chép bản thay thế</button></details>` : ''}
    </div></li>`;
}

// The account she posts on, picked above Bình luận 2 because its link carries that account's code. Fixed once she
// marked the card posted or the read found it; a single account needs no pick.
function accountPick(view) {
  const on = view.linkAccount;
  if (!on) return '';
  if (view.post || isClaimed(view) || sched(view) || canChoose(view) || !view.mine || view.accounts.length < 2) {
    return `<p class="acct-on">${icon('link')}<span>Link của <b>@${esc(on.handle)}</b>${view.post ? '' : ' · đăng bài trên tài khoản này'}</span></p>`;
  }
  return chooser(view);
}

const chooser = (view) => `<div class="acct-pick" role="radiogroup" aria-label="Đăng trên tài khoản nào"><span class="acct-pick-l">Đăng trên</span>
  ${view.accounts.map((x) => `<button type="button" role="radio" aria-checked="${x.id === view.linkAccount.id}" data-acct="${esc(x.id)}">@${esc(x.handle)}</button>`).join('')}</div>`;
// With any account connected, the account is picked in the posting panel at the top, not above Bình luận 2.
const canChoose = (view) => view.mine && view.accounts.some((x) => connection(view.connected, x) === 'connected');

// Where the card stands. The daily read finds the post on any of her accounts.
function pickBlock(view) {
  const k = claim(view);
  const row = sched(view);
  if (row) return scheduleHtml(row, view.ctx.team.accounts.find((x) => x.id === row.account_id)?.handle ?? '', { dirty: dirty(view) });
  if (canPublish(view)) return readyHtml(view.linkAccount.handle, view.accounts.length > 1 ? chooser(view) : '', { held: !view.unheld, suggest: suggestion(view) });
  if (view.post) {
    return `<section class="pick" id="pick"><div class="posted-banner">${icon('check')}<span>Đã đăng trên <b>@${esc(postedOn(view)?.handle ?? '')}</b>. Lần đọc Threads đã xác nhận bài này.</span></div></section>`;
  }
  if (view.released) {
    return `<section class="pick" id="pick"><p class="notice">${icon('info')}<span>Bài này đã về kho chung. Muốn đăng thì lấy lại trong kho, nếu chưa bạn nào lấy.</span></p></section>`;
  }
  if (!view.mine) {
    return `<section class="pick" id="pick"><p class="notice">${icon('info')}<span>Bài của thành viên khác. Bạn xem và sao chép được, nhưng không đánh dấu đã đăng.</span></p></section>`;
  }
  if (k?.status === 'claimed') {
    return `<section class="pick" id="pick"><div class="claim-banner">${icon('check')}<span class="grow"><b>Đã đăng</b> lúc ${esc(whenPosted(k.posted_at))}.
      <small>Máy đọc Threads tìm bài trên các tài khoản của bạn lúc ${nextRead()}. Bạn vẫn sửa được bên dưới cho đến lúc đó.</small></span>
      <button class="linkish" data-unpost>${icon('undo')}Chưa đăng, bỏ đánh dấu</button></div></section>`;
  }
  const missing = k?.status === 'missing';
  const state = view.linkAccount ? connection(view.connected, view.linkAccount) : 'none';
  const offer = view.linkAccount && view.connected ? `<div class="sch-offer">${icon('clock')}<span><b>${state === 'expired' ? `@${esc(view.linkAccount.handle)} cần kết nối lại` : 'Đăng thẳng và hẹn giờ'}</b>
    <small>${state === 'expired' ? 'Kết nối lại để đăng và hẹn giờ.' : `Kết nối @${esc(view.linkAccount.handle)} một lần, khỏi sao chép.`}</small></span><a class="btn btn-ink sm" href="#/cai-dat">Kết nối</a></div>` : '';
  return `<section class="pick" id="pick">${canChoose(view) && view.accounts.length > 1 ? chooser(view) : ''}${offer}${missing ? `<p class="notice warn">${icon('info')}<span>Lần đọc Threads chưa thấy bài này trên tài khoản nào của bạn sau khi bạn đánh dấu đã đăng. Kiểm tra link ở bình luận 2, rồi bấm Đã đăng xong khi bài đã lên.</span></p>` : ''}
    <div class="pick-foot"><span class="tiny muted">Đăng trên tài khoản đã chọn ở Bình luận 2. Máy đọc Threads tự tìm bài.</span><span class="pick-acts">${view.unheld ? '' : `<button class="linkish" data-release>${icon('bookmark')}Bỏ giữ bài này</button>`}<button class="linkish strong" data-posted>${icon('check')}Đã đăng xong</button></span></div></section>`;
}

function introHtml(view) {
  const k = claim(view);
  const row = sched(view);
  const [h, p] = row?.state === 'posted' ? ['Bài đã lên Threads.', 'Studio đã đăng bài này cho bạn.']
    : row?.state === 'failed' ? ['Bài cần bạn xem.', 'Studio chưa đăng xong. Lý do ở bên dưới.']
    : row && isSending(row) ? ['Đang đăng bài.', 'Studio đang gửi bài và 2 bình luận lên Threads.']
    : row ? ['Bài đã có lịch.', `Studio tự đăng lúc ${whenLine(row.publish_at)}, giờ Việt Nam. Bạn vẫn sửa chữ và đổi giờ được trước đó.`]
    : view.unheld ? ['Cả bài đây.', 'Bạn chưa giữ bài này. Sửa, sao chép, đăng hay hẹn giờ thì bài mới thành của bạn.']
    : canPublish(view) ? ['Đăng bài này', 'Đọc và sửa ngay trong khung, rồi đăng ngay hoặc hẹn giờ.']
    : view.post ? ['Bài đã đăng.', 'Nội dung bên dưới là bản viết sẵn.']
    : k?.status === 'claimed' ? ['Đã đăng, chờ xác nhận.', 'Máy đọc Threads sẽ tìm bài này trên các tài khoản của bạn và bắt đầu đếm số liệu.']
    : ['Đăng bài này', 'Chọn tài khoản ở Bình luận 2, rồi sao chép từng phần theo thứ tự và dán vào Threads trên tài khoản đó. Sửa thẳng trong khung nếu cần.'];
  return `<h1>${h}</h1><p class="muted" style="margin-top:8px">${p}</p>`;
}

function dockInner(view, next) {
  const label = PARTS.find(([p]) => p === next)?.[1];
  const row = sched(view);
  const quick = !row && canPublish(view) ? suggestion(view) : null;
  const done = (ico, text) => `<span class="done-msg">${icon(ico)}<span>${text}</span></span>`;
  const act = row?.state === 'posted' ? done('check', 'Đã đăng lên Threads')
    : row?.state === 'failed' ? done('info', 'Chưa đăng được')
    : row && isSending(row) ? done('send', 'Đang đăng…')
    : row ? done('clock', `Đã hẹn ${esc(whenLine(row.publish_at))}`)
    : quick ? `<button class="btn btn-gold main-act" data-sch="quick" data-at="${quick.iso}">${icon('check')}<span>Hẹn ${vnClock(quick.iso)} ${esc(dayName(quick.iso).toLowerCase())}</span></button><button class="btn btn-ghost" data-sch="new">Giờ khác</button>`
    : view.post ? `<span class="done-msg">${icon('check')}<span>Bài đã đăng</span></span>`
    : isClaimed(view) ? `<span class="done-msg">${icon('check')}<span>Đã đăng · chờ xác nhận</span></span>`
    : view.released ? '<span class="done-msg"><span>Bài đã về kho chung</span></span>'
    : !view.mine ? '<span class="done-msg"><span>Bài của thành viên khác</span></span>'
    : next
    ? `<button class="btn btn-gold main-act" data-dock="${next}">${icon('copy')}<span>Sao chép ${esc(label.toLowerCase())}</span></button>`
    : `<button class="btn btn-gold main-act" data-dock="posted">${icon('check')}<span>Đã đăng xong</span></button>`;
  return `<a class="icon-btn" href="#/" aria-label="Về Kho bài">${icon('left')}</a>${act}
    <a class="icon-btn" href="${THREADS_URL}" target="_blank" rel="noopener noreferrer" aria-label="Mở Threads">${icon('out')}</a>`;
}

function tabPanel(view) {
  const card = view.card;
  const n = (v) => new Intl.NumberFormat('vi-VN').format(v);
  const stats = [[card.source_likes, 'lượt thích'], [card.source_replies, 'trả lời'], [card.source_views, 'lượt xem']].filter(([v]) => v != null);
  if (view.tab === 'src') {
    return `<p class="quote">${esc(card.source_original)}</p>
      ${card.source_gloss_vi ? `<p class="small muted" style="margin-top:14px"><b style="color:var(--ink);font-weight:500">Dịch sát:</b> ${esc(card.source_gloss_vi)}</p>` : ''}
      ${stats.length ? `<div class="src-stats">${stats.map(([v, l]) => `<div><b>${n(v)}</b><span>${l}</span></div>`).join('')}</div>` : ''}
      ${card.source_url ? `<p style="margin-top:14px"><a class="linkish" href="${esc(card.source_url)}" target="_blank" rel="noopener noreferrer">Mở bài gốc${icon('out')}</a></p>` : ''}`;
  }
  if (view.tab === 'keep') {
    return card.point_vi || card.build_vi
      ? `<p style="font-size:19px;letter-spacing:-.01em;line-height:1.5">${esc(card.point_vi ?? '')}</p>${card.build_vi ? `<p class="muted" style="margin-top:12px">${esc(card.build_vi)}</p>` : ''}`
      : '<p class="muted">Bài này chưa ghi ý cần giữ.</p>';
  }
  return `<dl>${card.reader_vi ? `<dt>Người đọc</dt><dd>${esc(card.reader_vi)}</dd>` : ''}
    ${card.move_vi ? `<dt>Người lạ sẽ làm gì</dt><dd>${esc(card.move_vi)}</dd>` : ''}
    ${card.pull ? `<dt>Dự đoán sức lan</dt><dd>${esc(PULL_LABEL[card.pull].replace('Dự đoán: ', '').replace(/^./, (c) => c.toUpperCase()))}</dd>` : ''}
    ${card.engine ? `<dt>Cách kéo tương tác</dt><dd>${esc(ENGINE_LABEL[card.engine])}</dd>` : ''}</dl>`;
}

// Không dùng bài này (Nam, 2026-09-28) is gone since the pool became a feed (Nam, 2026-10-27): a card she does not want
// gets a note in Góp ý nội dung, or goes back with Trả về kho chung. A card she set aside before keeps its Dùng lại.
const setAside = (view) => skippedIds(view.events).has(view.a.id);
const reasonLabels = (e) => (e?.payload?.reasons ?? []).map((r) => SKIP_REASONS.find(([code]) => code === r)?.[1]).filter(Boolean);

function flagCard(view) {
  if (['claimed', 'confirmed'].includes(claim(view)?.status) || !setAside(view)) return '';
  const last = view.events.filter((e) => e.type === 'skipped').at(-1);
  const why = [...reasonLabels(last), last?.payload?.words].filter(Boolean);
  return `<section class="flag-card" id="flag">
    <div class="flag-head"><span class="flag-ic">${icon('check')}</span>
      <div><h3>Bạn đã bỏ bài này</h3><p>Bài nằm ở mục Bạn đã bỏ qua trong Kho bài.${why.length ? ` Lý do: ${esc(why.join(' · '))}.` : ''}</p></div></div>
    <div><button class="btn btn-ink" data-take-back>${icon('undo')}Dùng lại</button></div></section>`;
}

function paint(view) {
  const o = originals(view);
  view.main.innerHTML = `<div class="post-layout"><div class="post-main">
      <div class="post-top"><a class="linkish" href="#/">${icon('left')}Kho bài</a><span class="tags">${cardTags(view.card)}</span></div>
      <div class="post-intro">${introHtml(view)}</div>
      ${pickBlock(view)}
      <ol class="thread">${PARTS.map((p, i) => partBlock(view, p, i, o)).join('')}</ol>
      <div class="dock" role="region" aria-label="Bước tiếp theo"></div></div>
    <aside class="post-aside"><section class="backstage"><p class="eyebrow">Hậu trường</p>
      <div class="seg" role="tablist" aria-label="Thông tin về bài">${TABS.map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-pressed="${view.tab === k}" aria-selected="${view.tab === k}">${l}</button>`).join('')}</div>
      <div class="panel bs-panel" role="tabpanel" data-tab-panel>${tabPanel(view)}</div></section>
      ${view.mine ? flagCard(view) : ''}
      ${talkHtml(view.ctx, view.card, threads.get(view.card.id) ?? [], { place: 'card' })}</aside></div>`;
  view.root = view.main.querySelector('.post-layout');
  view.root.querySelectorAll('[data-edit]').forEach(autoGrow);
  wire(view);
  sync(view);
}

/* ---------- In-place updates ---------- */

// Step states, copy buttons and the dock follow the events; nothing else is touched.
function sync(view) {
  const o = originals(view);
  const copied = copiedParts(view);
  const next = nextStep(view, o, copied);
  for (const [part] of PARTS) {
    const li = q(view, `#part-${part}`);
    if (!li) continue;
    const done = copied.has(part);
    li.classList.toggle('done', done);
    li.classList.toggle('next', next === part);
    li.querySelector('.step').innerHTML = done ? icon('check') : String(Number(li.dataset.i) + 1);
    const btn = li.querySelector('[data-copy]');
    if (btn) {
      btn.className = `btn copy ${done ? 'is-copied' : next === part ? 'btn-gold' : 'btn-line'}`;
      btn.innerHTML = copyLabel(done);
    }
  }
  const alt = q(view, '[data-copy-alt]');
  if (alt && copied.has('runner_up')) { alt.className = 'btn sm is-copied btn-ok'; alt.innerHTML = `${icon('check')}Đã sao chép bản thay thế`; }
  q(view, '.dock').innerHTML = dockInner(view, next);
}

function setState(view, part, text) {
  const edited = isEdited(originals(view)[part], text);
  q(view, `[data-state="${part}"]`).innerHTML = stateHtml(view, part, edited);
  return edited;
}

function onEdit(view, area) {
  if (view.unheld) void ensureHeld(view);
  const part = area.dataset.edit;
  const o = originals(view);
  if (sched(view)) {
    view.typed[part] = area.value;
    const bar = q(view, '[data-dirty]');
    if (bar) bar.hidden = !dirty(view);
  } else draftStore.set(draftKey(view, part, o.account), area.value);
  const count = q(view, `[data-count="${part}"]`);
  count.textContent = countText(area.value);
  count.classList.toggle('over', threadsLength(area.value) > THREADS_LIMIT);
  setState(view, part, area.value);
}

function restore(view, part) {
  const o = originals(view);
  draftStore.drop(draftKey(view, part, o.account));
  const area = q(view, `[data-edit="${part}"]`);
  area.value = o[part];
  area.dispatchEvent(new Event('input', { bubbles: true }));
  toast('Đã về bản viết sẵn.');
}

// The member's word that the post is up; the daily read confirms later. Returns true when a feedback chat waits for
// the card she edited, which opens on Hôm nay (Nam, 2026-10-12).
async function recordPosted(view) {
  view.events.push(await recordEvent({ ...base(view), type: 'posted', payload: { ct: ctOf(view), from: 'card' } }));
  const own = view.events.map((e) => ({ ...e, member_id: e.member_id ?? view.ctx.me.id }));
  if (!pendingCards({ events: own, questions: [], memberId: view.ctx.me.id }).length) return false;
  try { sessionStorage.setItem('studio.chatFor', view.a.id); } catch { /* storage blocked: the card still waits on Hôm nay */ }
  return true;
}

async function markPosted(view) {
  if (view.post || isClaimed(view) || !view.mine || !view.linkAccount || !(await ensureHeld(view))) return;
  if (await recordPosted(view)) {
    toast('Đã ghi: đã đăng. Kể nhanh vì sao bạn sửa nhé.');
    location.hash = '#/';
    return;
  }
  toast('Đã ghi: đã đăng.');
  // Right after a post is when a member has an idea to keep: Insights asks once a day (views/jot.js).
  import('./jot.js?v=20261215b').then((m) => m.nudgeAfterPost(view.ctx, view.card)).catch(() => {});
  afterChoice(view);
  goBack(view);
}

// A new account gives Bình luận 2 a new link; the copy step opens again until she copies it.
function pickAccount(view, id) {
  const account = view.accounts.find((x) => x.id === id);
  if (!account || account.id === view.linkAccount?.id || view.post || isClaimed(view) || sched(view)) return;
  view.linkAccount = account;
  try { localStorage.setItem(PICK_KEY + view.a.id, account.id); } catch { /* storage blocked */ }
  rememberAccount(view, account.id);
  const li = q(view, '#part-r2');
  const tpl = document.createElement('template');
  tpl.innerHTML = partBlock(view, PARTS[2], 2, originals(view)).trim();
  li.replaceWith(tpl.content.firstElementChild);
  const area = q(view, '[data-edit="r2"]');
  if (area) autoGrow(area);
  q(view, '#pick').outerHTML = pickBlock(view);
  q(view, '.post-intro').innerHTML = introHtml(view);
  q(view, `[data-acct="${CSS.escape(id)}"]`)?.focus();
  sync(view);
}

async function unpost(view) {
  if (view.post || !isClaimed(view)) return;
  view.events.push(await recordEvent({ ...base(view), type: 'posted_undo' }));
  toast('Đã bỏ đánh dấu. Bài lại đang đăng.');
  afterChoice(view);
}

// A posted tap changes only the status block, the intro line and Bình luận 2.
function afterChoice(view) {
  const o = originals(view);
  q(view, '.post-intro').innerHTML = introHtml(view);
  q(view, '#pick').outerHTML = pickBlock(view);
  const li = q(view, '#part-r2');
  const tpl = document.createElement('template');
  tpl.innerHTML = partBlock(view, PARTS[2], 2, o).trim();
  li.replaceWith(tpl.content.firstElementChild);
  const area = q(view, '[data-edit="r2"]');
  if (area) autoGrow(area);
  sync(view);
}

async function copyPart(view, part) {
  const area = q(view, `[data-edit="${part}"]`);
  const text = area.value;
  if (!(await copyText(text))) {
    toast('Chưa sao chép được. Hãy chọn chữ và sao chép.');
    return;
  }
  if (!view.mine || !(await ensureHeld(view))) return;
  toast(`Đã sao chép ${PARTS.find(([p]) => p === part)[1].toLowerCase()}. Dán vào Threads nhé.`);
  const original = originals(view)[part];
  if (isEdited(original, text) && lastEdit(view, part)?.payload?.after !== text) {
    view.events.push(await recordEvent({ ...base(view), type: 'edited', payload: { part, before: original, after: text, where: 'portal' } }));
  }
  // Copying Bình luận 2 is the moment the link leaves the portal, so the copy carries its code.
  view.events.push(await recordEvent({ ...base(view), type: 'copied', payload: { part, text, ...(part === 'r2' ? { ct: ctOf(view) } : {}) } }));
  sync(view);
  // Bring the next part up.
  const next = nextStep(view, originals(view), copiedParts(view));
  const el = next ? q(view, `#part-${next}`) : null;
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function copyAlt(view) {
  const text = view.card.runner_up_op;
  if (!(await copyText(text))) {
    toast('Chưa sao chép được. Hãy chọn chữ và sao chép.');
    return;
  }
  if (!view.mine || !(await ensureHeld(view))) return;
  toast('Đã sao chép bản thay thế.');
  view.events.push(await recordEvent({ ...base(view), type: 'used_runner_up', payload: { text } }));
  view.events.push(await recordEvent({ ...base(view), type: 'copied', payload: { part: 'runner_up', text } }));
  sync(view);
}

// Bỏ giữ: the card goes back to the pool for the others, and she picks another in Kho bài.
async function release(view, button) {
  if (!view.mine || view.post || isClaimed(view)) return;
  button.disabled = true;
  try {
    await releaseCard(view.a.id);
    view.released = true;
    toast('Đã bỏ giữ. Bài về kho chung cho cả nhóm.');
    goBack(view);
  } catch (error) { console.error(error); toast('Chưa trả được. Thử lại nhé.'); button.disabled = false; }
}

async function takeBack(view, button) {
  button.disabled = true;
  try {
    view.events.push(await recordEvent({ ...base(view), type: 'skip_undo' }));
    toast('Bài đã về mục Bạn đang giữ.');
    q(view, '#flag').outerHTML = flagCard(view);
  } catch { toast('Chưa lưu được. Thử lại nhé.'); button.disabled = false; }
}

/* ---------- Đăng thẳng và hẹn giờ (Nam, 2026-11-30) ---------- */

const textsNow = (view) => Object.fromEntries(PARTS.map(([part]) => [part, q(view, `[data-edit="${part}"]`)?.value ?? '']));
const othersOn = (view, accountId) => view.scheduled.filter((r) => r.account_id === accountId && isWaiting(r) && r.assignment_id !== view.a.id)
  .sort((x, y) => Date.parse(x.publish_at) - Date.parse(y.publish_at));

// Her changes to the writer's text count as edits, the same as when she copies them.
async function recordEdits(view, texts) {
  const o = originals(view);
  for (const [part] of PARTS) {
    if (o[part] == null || !isEdited(o[part], texts[part]) || lastEdit(view, part)?.payload?.after === texts[part]) continue;
    view.events.push(await recordEvent({ ...base(view), type: 'edited', payload: { part, before: o[part], after: texts[part], where: 'portal' } }));
  }
}

// Everything the page shows follows the schedule, so it is read again and the page painted again, in place.
async function reload(view) {
  const [scheduled, events] = await Promise.all([loadScheduled(view.a.member_id), loadEvents([view.a.id])]);
  if (!view.root.isConnected) return;
  view.scheduled = scheduled;
  view.events = events;
  const y = window.scrollY;
  paint(view);
  window.scrollTo({ top: y, behavior: 'instant' });
}

let busy = false;
const WAITING = { schedule: 'Đang hẹn giờ…', update: 'Đang lưu…', cancel: 'Đang huỷ lịch…', retry: 'Đang đăng lại…' };
async function send(view, body, said, stop = showWait(WAITING[body.action])) {
  if (busy) { stop(); return false; }
  busy = true;
  view.root.querySelectorAll('[data-sch]').forEach((b) => { b.disabled = true; });
  try {
    await threadsCall(body);
    toast(said);
    view.typed = {};
    return true;
  } catch (error) {
    console.error(error);
    toast(errorText(error.code === 'failed' ? null : error.code));
    return false;
  } finally {
    busy = false;
    await reload(view).catch((error) => console.error(error));
    stop();
  }
}

async function act(view, what, asked = null) {
  const row = sched(view);
  const account = view.linkAccount;
  if (what === 'new' || what === 'now-new' || what === 'quick') {
    if (!canPublish(view)) return;
    const texts = textsNow(view);
    // One tap takes the time on the button, unless the page stood open until it passed.
    const at = what === 'quick' ? (Date.parse(asked) > Date.now() + 60_000 ? asked : suggestion(view).iso)
      : what === 'new' ? await pickTime({ handle: account.handle, suggested: suggestion(view).iso, others: othersOn(view, account.id) })
      : (await confirmNow(account.handle, texts.op)) && 'now';
    if (!at) return;
    rememberAccount(view, account.id);
    // The wait shows from the tap: holding the card and saving her edits take a moment too.
    const stop = showWait(at === 'now' ? 'Đang gửi bài lên Threads…' : 'Đang hẹn giờ…');
    if (!(await ensureHeld(view))) { stop(); return; }
    try { await recordEdits(view, texts); } catch (error) { stop(); throw error; }
    await send(view, { action: 'schedule', client_id: crypto.randomUUID(), assignment_id: view.a.id, account_id: account.id, ...texts,
      ct: ctOf(view), publish_at: at === 'now' ? null : at }, at === 'now' ? 'Studio đang đăng bài.' : `Đã hẹn ${whenLine(at)}.`, stop)
      .then((sent) => { if (sent) goBack(view); });
  } else if (!row) {
    return;
  } else if (what === 'save') {
    const texts = textsNow(view);
    await recordEdits(view, texts);
    await send(view, { action: 'update', id: row.id, ...texts }, 'Đã lưu vào bài đã hẹn.');
  } else if (what === 'move') {
    const at = await pickTime({ handle: account.handle, current: row.publish_at, others: othersOn(view, row.account_id) });
    if (at && await send(view, { action: 'update', id: row.id, ...textsNow(view), publish_at: at }, `Đã đổi sang ${whenLine(at)}.`)) goBack(view);
  } else if (what === 'now') {
    const texts = textsNow(view);
    if (await confirmNow(account.handle, texts.op)
      && await send(view, { action: 'update', id: row.id, ...texts, publish_at: new Date().toISOString() }, 'Studio đang đăng bài.')) goBack(view);
  } else if (what === 'cancel') {
    // The text she had on the schedule stays in the boxes.
    for (const [part] of PARTS) if (row[part] && row[part] !== originals(view)[part]) draftStore.set(draftKey(view, part, account), row[part]);
    await send(view, { action: 'cancel', id: row.id }, 'Đã huỷ lịch. Bài vẫn ở mục Bạn đang giữ.');
  } else if (what === 'retry') {
    await send(view, { action: 'retry', id: row.id }, 'Studio đang đăng lại.');
  }
}

// Keeps the countdown true, and reads the schedule again while its time is at hand.
function watch(view) {
  let last = Date.now();
  const timer = setInterval(() => {
    if (!view.root?.isConnected) { if (Date.now() - last > 10_000) clearInterval(timer); return; }
    last = Date.now();
    const row = sched(view);
    view.root.querySelectorAll('[data-countdown]').forEach((el) => { el.textContent = countdown(el.dataset.countdown); });
    if (row && isWaiting(row) && isSending(row) && !busy && !dirty(view)) reload(view).catch((error) => console.error(error));
  }, 4000);
}

/* ---------- Leaving a card she started ---------- */

// She leaves a card she holds after she copied or changed a part, and has not tapped Đã đăng xong: Studio asks whether
// it went out (Nam, 2026-10-27), because members took card after card and never marked one posted. A card she only
// read leaves without a question.
function started(view) {
  const o = originals(view);
  return copiedParts(view).size > 0 || PARTS.some(([part]) => o[part] != null && isEdited(o[part], textOf(view, part, o)));
}
const mustAsk = (view) => view.mine && !view.post && !isClaimed(view) && !view.released && !sched(view) && started(view);

function askLeave(view) {
  if (!mustAsk(view)) return Promise.resolve(true);
  const copied = copiedParts(view).size > 0;
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'sheet leave-sheet';
    dialog.setAttribute('aria-labelledby', 'leave-title');
    dialog.innerHTML = `<div class="sheet-grip"></div>
      <h2 id="leave-title">Bạn đã đăng bài này lên Threads chưa?</h2>
      <p class="muted small">${copied ? 'Bạn đã sao chép bài này' : 'Bạn đã sửa bài này'} nhưng chưa bấm Đã đăng xong.</p>
      <p class="leave-op"><span>${esc(view.card.op)}</span></p>
      <div class="leave-acts">
        <button type="button" class="btn btn-gold" data-leave="posted">${icon('check')}Đã đăng xong</button>
        <button type="button" class="btn btn-line" data-leave="keep">Chưa đăng, giữ bài này</button>
        <button type="button" class="btn btn-line" data-leave="release">Không đăng, bỏ giữ bài này</button>
        <button type="button" class="linkish" data-leave="stay">${icon('left')}Ở lại bài này</button>
      </div>`;
    document.body.append(dialog);
    let done = false;
    async function finish(choice) {
      if (done) return;
      done = true;
      dialog.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      let go = choice !== 'stay';
      try {
        if (choice === 'posted') toast(await recordPosted(view) ? 'Đã ghi: đã đăng. Kể nhanh vì sao bạn sửa nhé.' : 'Đã ghi: đã đăng.');
        else if (choice === 'release') { await releaseCard(view.a.id); view.released = true; toast('Đã bỏ giữ. Bài về kho chung cho cả nhóm.'); }
        else if (choice === 'keep') toast('Bài vẫn ở mục Bạn đang giữ.');
      } catch (error) { console.error(error); toast('Chưa lưu được. Thử lại nhé.'); go = false; }
      dialog.close();
      dialog.remove();
      resolve(go);
    }
    dialog.addEventListener('click', (e) => { const b = e.target.closest('[data-leave]'); if (b) finish(b.dataset.leave); });
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish('stay'); });
    dialog.showModal();
  });
}

/* ---------- One set of listeners for the whole page ---------- */

function wire(view) {
  const { root } = view;
  root.addEventListener('input', (e) => {
    if (e.target.matches('[data-edit]')) onEdit(view, e.target);
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !root.contains(b)) return;
    const d = b.dataset;
    if (d.sch) act(view, d.sch, d.at);
    else if ('posted' in d || d.dock === 'posted') markPosted(view);
    else if ('unpost' in d) unpost(view);
    else if (d.copy) copyPart(view, d.copy);
    else if ('copyAlt' in d) copyAlt(view);
    else if (d.dock) copyPart(view, d.dock);
    else if (d.restore) restore(view, d.restore);
    else if (d.acct) pickAccount(view, d.acct);
    else if (d.tab) {
      view.tab = d.tab;
      root.querySelectorAll('[data-tab]').forEach((x) => { x.setAttribute('aria-pressed', String(x === b)); x.setAttribute('aria-selected', String(x === b)); });
      q(view, '[data-tab-panel]').innerHTML = tabPanel(view);
    } else if ('release' in d) release(view, b);
    else if ('takeBack' in d) takeBack(view, b);
  });
  wireTalk(root, view.ctx);
}
