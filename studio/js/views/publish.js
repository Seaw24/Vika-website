// Đăng thẳng và hẹn giờ (Nam, 2026-11-30): the panel at the top of a card, its states, and the two sheets that
// confirm. The card page (views/card.js) owns the data and the actions; this file draws them.
import { esc, icon, firstLine } from '../ui.js?v=20261201e';
import { vnClock, vnDay, dayName, dateLine, whenLine, countdown, presets, checkWhen, errorText, isSending, parts, dayChoices, HOURS, MINUTES } from '../lib/schedule.js?v=20261201e';

const stepsHtml = (row, sending) => {
  const list = parts(row);
  const now = sending ? list.findIndex((p) => !p.done) : -1;
  return `<ol class="sch-steps">${list.map((p, i) => `<li class="${p.done ? 'done' : i === now ? 'now' : ''}"><i>${p.done ? icon('check') : i + 1}</i><span>${p.label}</span></li>`).join('')}</ol>`;
};
const timeBlock = (at) => `<div class="sch-time"><b>${vnClock(at)}</b><span><em>${esc(dayName(at))}</em>${esc(dateLine(at))}</span></div>`;
const badge = (cls, text) => `<span class="sch-badge ${cls}"><i aria-hidden="true"></i>${text}</span>`;
const shell = (cls, body) => `<section class="pick" id="pick"><div class="sch ${cls}">${body}</div></section>`;

// The schedule of a card, in whichever state it stands.
export function scheduleHtml(row, handle, { dirty = false } = {}) {
  const who = `<p class="sch-who">${icon('threads')}<span>@${esc(handle)}</span><span class="sch-zone">Giờ Việt Nam</span></p>`;
  if (row.state === 'posted') {
    const at = row.posted_at ?? row.publish_at;
    return shell('is-posted', `<div class="sch-top">${badge('ok', 'Đã đăng')}</div>${timeBlock(at)}${who}${stepsHtml(row, false)}
      ${row.permalink ? `<div class="sch-acts"><a class="btn btn-gold sm" href="${esc(row.permalink)}" target="_blank" rel="noopener noreferrer">Xem trên Threads${icon('out')}</a></div>` : ''}
      <p class="sch-note">Nhớ mở Threads và ghim bình luận 2.</p>`);
  }
  if (row.state === 'failed') {
    const some = Boolean(row.op_id);
    return shell('is-failed', `<div class="sch-top">${badge('warn', some ? 'Đăng chưa đủ' : 'Chưa đăng được')}</div>${timeBlock(row.publish_at)}${who}
      <p class="sch-error">${icon('info')}<span>${esc(errorText(row.error))}</span></p>${stepsHtml(row, false)}
      <div class="sch-acts">${row.error === 'uncertain' ? '' : `<button type="button" class="btn btn-gold sm" data-sch="retry">${some ? 'Đăng phần còn lại' : 'Đăng lại ngay'}</button>`}
        ${row.error === 'reconnect' ? '<a class="btn btn-ghost sm" href="#/cai-dat">Mở Cài đặt</a>' : ''}
        ${some ? '' : '<button type="button" class="btn btn-ghost sm" data-sch="cancel">Bỏ lịch này</button>'}</div>`);
  }
  if (isSending(row)) {
    return shell('is-sending', `<div class="sch-top">${badge('gold', 'Đang đăng')}<span class="sch-count">Chừng 1 đến 2 phút</span></div>
      <p class="sch-big">Studio đang đăng lên Threads</p>${who}${stepsHtml(row, true)}<p class="sch-note">Bạn đóng trang cũng được, bài vẫn lên.</p>`);
  }
  return shell('is-scheduled', `<div class="sch-top">${badge('gold', 'Đã hẹn giờ')}<span class="sch-count" data-countdown="${esc(row.publish_at)}">${esc(countdown(row.publish_at))}</span></div>
    ${timeBlock(row.publish_at)}${who}${stepsHtml(row, false)}
    <div class="sch-dirty" data-dirty${dirty ? '' : ' hidden'}><span>Bạn đã sửa chữ, lịch vẫn giữ bản cũ.</span><button type="button" class="btn btn-gold sm" data-sch="save">Lưu vào bài đã hẹn</button></div>
    <div class="sch-acts"><button type="button" class="btn btn-ghost sm" data-sch="move">${icon('clock')}Đổi giờ</button>
      <button type="button" class="btn btn-ghost sm" data-sch="now">Đăng ngay</button><button type="button" class="sch-link" data-sch="cancel">Huỷ lịch</button></div>`);
}

// A connected account and a card with no schedule: post now or pick a time. pick is the account chooser.
export function readyHtml(handle, pick, { held = true, suggest } = {}) {
  return shell('is-ready', `<div class="sch-top">${badge('ok', 'Đã kết nối')}<span class="sch-count">Không cần sao chép</span></div>
    <p class="sch-big">Đăng thẳng lên <b>@${esc(handle)}</b></p>${pick}
    <button type="button" class="btn btn-gold sch-quickgo" data-sch="quick" data-at="${suggest.iso}">${icon('check')}<span>Hẹn <b>${vnClock(suggest.iso)}</b> ${esc(dayName(suggest.iso).toLowerCase())}</span></button>
    <p class="sch-why">${esc(suggest.why)} · ${esc(dateLine(suggest.iso))}, giờ Việt Nam</p>
    <div class="sch-acts main"><button type="button" class="btn btn-ghost" data-sch="new">${icon('clock')}Giờ khác</button>
      <button type="button" class="btn btn-ghost" data-sch="now-new">${icon('send')}Đăng ngay</button></div>
    <p class="sch-note">Studio đăng bài và 2 bình luận. Bạn chỉ cần ghim bình luận 2.</p>
    <div class="sch-foot"><button type="button" class="sch-link" data-posted>Tôi đã đăng tay</button>${held ? '<button type="button" class="sch-link" data-release>Bỏ giữ bài này</button>' : ''}</div>`);
}

function sheet(inner, wire) {
  return new Promise((resolve) => {
    document.querySelector('dialog.sch-sheet')?.remove();
    const dialog = document.createElement('dialog');
    dialog.className = 'sheet sch-sheet';
    dialog.innerHTML = `<div class="sheet-grip"></div>${inner}`;
    document.body.append(dialog);
    const done = (value) => { dialog.close(); dialog.remove(); resolve(value); };
    dialog.addEventListener('click', (e) => { if (e.target === dialog || e.target.closest('[data-close]')) done(null); });
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
    wire(dialog, done);
    dialog.showModal();
  });
}

// Before she leaves for Meta's sign-in (Nam, 2026-11-30): it connects whichever Threads account this browser is signed
// in to, so she checks that first. Resolves true or null.
export function confirmConnect(handle) {
  return sheet(`<h2>Bạn sắp kết nối @${esc(handle)}</h2>
    <ol class="cn-steps"><li><b>1</b><span>Trình duyệt này phải đang đăng nhập Threads bằng <strong>@${esc(handle)}</strong>.</span></li>
      <li><b>2</b><span>Trang tiếp theo ghi <strong>Continue as ${esc(handle)}</strong> thì bấm. Thấy tên khác thì bấm Cancel.</span></li></ol>
    <a class="btn btn-line cn-open" href="https://www.threads.com/@${esc(handle)}" target="_blank" rel="noopener noreferrer">Mở Threads để đổi tài khoản${icon('out')}</a>
    <div class="sch-sheet-acts"><button type="button" class="btn btn-gold" data-yes>${icon('right')}Tiếp tục kết nối</button><button type="button" class="btn btn-line" data-close>Để sau</button></div>`,
  (dialog, done) => { dialog.querySelector('[data-yes]').onclick = () => done(true); });
}

// What happened at Meta, said on her return and kept on screen until she closes it.
export function showConnectResult({ good, title, text }, { signedIn = true } = {}) {
  return sheet(`<div class="cn-result ${good ? 'good' : 'bad'}"><span class="cn-mark" aria-hidden="true">${icon(good ? 'check' : 'info')}</span>
    <h2>${esc(title)}</h2><p>${esc(text)}</p>
    ${signedIn ? '' : '<p class="small muted">Trình duyệt này chưa đăng nhập Studio. Đăng nhập để xem tài khoản trong Cài đặt, hoặc quay lại ứng dụng Studio bạn đang dùng.</p>'}</div>
    <div class="sch-sheet-acts"><button type="button" class="btn btn-ink" data-close>Đã hiểu</button></div>`, () => {});
}

// Something is on its way to the server: a spinner with words over the page, so a wait never looks like a stuck screen
// and a second tap does nothing (Nam, 2026-11-30). Returns the function that takes it away.
export function showWait(text) {
  const dialog = document.createElement('dialog');
  dialog.className = 'wait';
  dialog.innerHTML = `<span class="spin" aria-hidden="true"></span><p role="status">${esc(text)}</p>`;
  dialog.addEventListener('cancel', (e) => e.preventDefault());
  document.body.append(dialog);
  dialog.showModal();
  return () => { dialog.close(); dialog.remove(); };
}

// "Đăng ngay" goes public at once, so it asks first. Resolves true or null.
export function confirmNow(handle, op) {
  return sheet(`<h2>Đăng ngay lên @${esc(handle)}?</h2><p class="sch-preview">${esc(op)}</p>
    <p class="small muted">Bài đăng và 2 bình luận lên công khai trong 1 đến 2 phút.</p>
    <div class="sch-sheet-acts"><button type="button" class="btn btn-gold" data-yes>${icon('send')}Đăng ngay</button><button type="button" class="btn btn-line" data-close>Để sau</button></div>`,
  (dialog, done) => { dialog.querySelector('[data-yes]').onclick = () => done(true); });
}

// Picks a time in Vietnam time. others are the posts already waiting on this account. Resolves an ISO time or null.
export function pickTime({ handle, current = null, suggested = null, others = [] }) {
  const quick = presets();
  const start = current ?? suggested ?? quick[0].iso;
  const [hour, minute] = vnClock(start).split(':');
  const options = (list, on) => list.map((x) => `<option value="${x.value ?? x}"${(x.value ?? x) === on ? ' selected' : ''}>${x.label ?? x}</option>`).join('');
  return sheet(`<h2>${current ? 'Đổi giờ đăng' : 'Hẹn giờ đăng'}</h2><p class="small muted">@${esc(handle)} · giờ Việt Nam</p>
    <div class="sch-quick" role="group" aria-label="Chọn nhanh">${quick.map((p) => `<button type="button" data-quick="${p.day} ${p.time}" aria-pressed="false"><small>${esc(p.label)}</small><b>${p.time}</b></button>`).join('')}</div>
    <div class="sch-fields"><label><span>Ngày</span><select name="day">${options(dayChoices(), vnDay(start))}</select></label>
      <label><span>Giờ</span><select name="hour">${options(HOURS, hour)}</select></label>
      <label><span>Phút</span><select name="minute">${options(MINUTES, minute)}</select></label></div>
    <p class="sch-summary" aria-live="polite" data-summary></p>
    ${others.length ? `<div class="sch-others"><p class="eyebrow">Đã hẹn trên tài khoản này</p><ul>${others.slice(0, 4).map((r) => `<li><b>${esc(whenLine(r.publish_at))}</b><span>${esc(firstLine(r.op, 48))}</span></li>`).join('')}</ul></div>` : ''}
    <div class="sch-sheet-acts"><button type="button" class="btn btn-gold" data-yes></button><button type="button" class="btn btn-line" data-close>Huỷ</button></div>`,
  (dialog, done) => {
    const day = dialog.querySelector('[name="day"]');
    const hours = dialog.querySelector('[name="hour"]');
    const minutes = dialog.querySelector('[name="minute"]');
    const time = () => `${hours.value}:${minutes.value}`;
    const yes = dialog.querySelector('[data-yes]');
    const summary = dialog.querySelector('[data-summary]');
    const update = () => {
      const when = checkWhen(day.value, time());
      summary.classList.toggle('bad', Boolean(when.error));
      summary.innerHTML = when.error ? `${icon('info')}<span>${esc(errorText(when.error))}</span>`
        : `${icon('clock')}<span>Đăng lúc <b>${vnClock(when.iso)}</b> ${esc(dayName(when.iso).toLowerCase())}, ${esc(dateLine(when.iso))} · ${esc(countdown(when.iso))}</span>`;
      yes.disabled = Boolean(when.error);
      yes.innerHTML = `${icon('check')}${when.error ? 'Hẹn giờ' : `Hẹn ${vnClock(when.iso)} ${esc(dayName(when.iso).toLowerCase())}`}`;
      dialog.querySelectorAll('[data-quick]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.quick === `${day.value} ${time()}`)));
      return when;
    };
    dialog.addEventListener('click', (e) => {
      const b = e.target.closest('[data-quick]');
      if (!b) return;
      const [d, t] = b.dataset.quick.split(' ');
      day.value = d;
      [hours.value, minutes.value] = t.split(':');
      update();
    });
    dialog.addEventListener('input', update);
    yes.onclick = () => { const when = update(); if (!when.error) done(when.iso); };
    update();
  });
}
