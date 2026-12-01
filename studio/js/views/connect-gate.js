// The connect pop-up on Kho bài (Nam, 2026-12-01): while one of her active accounts is not connected to Threads, a
// pop-up covers the blurred page. It lists every active account of hers: the ones still to do have two ways out,
// connect or stop using; the done ones carry a check, so she sees her progress. It has no close button and Escape does
// nothing; it goes away only when nothing is left. Back from Meta's sign-in she lands on Kho bài again, and the pop-up
// opens with the result on top and the next account ready (setGateResult, called from main.js). take_card refuses by
// the same rule (lib/connect.js, migration pick_needs_connect).
import { loadThreadsAccounts, loadScheduled, threadsCall, setAccountActive, clearReadCache } from '../data.js?v=20261201b';
import { connection, renamed, needsScopes, errorText, isWaiting } from '../lib/schedule.js?v=20261201b';
import { confirmConnect, showWait } from './publish.js?v=20261201b';
import { esc, toast, icon, initial } from '../ui.js?v=20261201b';

let open = null;
let returned = null;

// What Meta's sign-in said, kept until the pop-up shows it once.
export function setGateResult(result) { returned = result; }

function stateText(tokens, account) {
  if (connection(tokens, account) === 'none') return 'Chưa kết nối';
  if (needsScopes(tokens, account)) return 'Cần kết nối lại một lần để Studio đọc số liệu bài';
  return renamed(tokens, account) ? 'Tên tài khoản đã đổi, cần kết nối lại' : 'Kết nối đã hết hạn, cần kết nối lại';
}

const avatar = (a) => `<i class="ac-av ${a.kind === 'card' ? '' : 'cre'}" aria-hidden="true">${esc(initial(a.handle.split('.').at(0)))}</i>`;

function doneHtml(a, text) {
  return `<li class="gate-row is-done" data-id="${esc(a.id)}">
    <div class="gate-acct">${avatar(a)}<span><b>@${esc(a.handle)}</b><small>${esc(text)}</small></span>
      <span class="gate-check" aria-hidden="true">${icon('check')}</span></div></li>`;
}

function todoHtml(tokens, a) {
  return `<li class="gate-row" data-id="${esc(a.id)}" data-left>
    <div class="gate-acct">${avatar(a)}<span><b>@${esc(a.handle)}</b><small>${esc(stateText(tokens, a))}</small></span></div>
    <div class="gate-acts" data-acts>
      <button type="button" class="btn btn-gold sm" data-connect>${icon('threads')}Kết nối</button>
      <button type="button" class="btn btn-line sm" data-stop>Ngừng dùng</button></div>
    <div class="gate-confirm" data-confirm hidden>
      <p>Ngừng dùng @${esc(a.handle)}? Bài đã đăng và số liệu vẫn giữ nguyên. Muốn dùng lại thì bật lại trong Cài đặt.</p>
      <div class="gate-acts"><button type="button" class="btn btn-ink sm" data-stop-yes>Ngừng dùng</button>
        <button type="button" class="btn btn-line sm" data-stop-no>Thôi</button></div></div></li>`;
}

function resultHtml(result) {
  if (!result) return '';
  return `<p class="gate-result ${result.good ? 'good' : 'bad'}" role="status">${icon(result.good ? 'check' : 'info')}
    <span><b>${esc(result.title)}</b> ${result.good ? '' : esc(result.text)}</span></p>`;
}

// Shows the pop-up if she has an account to fix. onDone runs once every account is connected or stopped.
export async function connectGate(ctx, onDone) {
  if (ctx.me.is_demo || open) return;
  const result = returned;
  returned = null;
  if (result) clearReadCache();
  const tokens = await loadThreadsAccounts();
  const mine = ctx.team.accounts.filter((a) => a.member_id === ctx.me.id && a.active !== false)
    .sort((a, b) => a.handle.localeCompare(b.handle));
  const left = mine.filter((a) => connection(tokens, a) !== 'connected');
  if (!left.length) {
    if (result?.good) toast('Đã kết nối. Mọi tài khoản đã sẵn sàng, bạn lấy bài được rồi.');
    else if (result) toast(result.title);
    return;
  }

  const dialog = document.createElement('dialog');
  dialog.className = 'sheet gate';
  dialog.setAttribute('aria-labelledby', 'gate-h');
  dialog.innerHTML = `<span class="gate-mark" aria-hidden="true">${icon('threads')}</span>
    <h2 id="gate-h">Kết nối tài khoản Threads để lấy bài</h2>
    <p>Studio đọc số liệu bài đăng thẳng từ Threads, nên mỗi tài khoản bạn đang dùng cần được kết nối. Tài khoản nào bạn không dùng nữa thì bấm Ngừng dùng.</p>
    ${resultHtml(result)}
    <div class="gate-progress"><span data-count></span><span class="gate-bar" aria-hidden="true"><i data-bar></i></span></div>
    <ul class="gate-list">${mine.map((a) => (left.includes(a) ? todoHtml(tokens, a) : doneHtml(a, 'Đã kết nối'))).join('')}</ul>
    <p class="tiny muted">Bấm Kết nối mà báo lỗi? Tài khoản cần được thêm làm Threads Tester và đã chấp nhận lời mời. Nhắn quản lý.</p>`;
  dialog.addEventListener('cancel', (e) => e.preventDefault());
  document.body.append(dialog);
  open = dialog;

  // "Xong 1/3" and the bar, then the next account's Kết nối is ready under her thumb.
  const paint = () => {
    const todo = dialog.querySelectorAll('[data-left]').length;
    const done = mine.length - todo;
    dialog.querySelector('[data-count]').textContent = `Xong ${done}/${mine.length} · còn ${todo} tài khoản`;
    dialog.querySelector('[data-bar]').style.width = `${Math.round((done / mine.length) * 100)}%`;
    dialog.querySelector('[data-left] [data-connect]')?.focus();
  };

  const finish = () => {
    if (dialog.querySelector('[data-left]')) { paint(); return; }
    paint();
    setTimeout(() => {
      dialog.close();
      dialog.remove();
      open = null;
      toast('Xong. Mọi tài khoản đã sẵn sàng, bạn lấy bài được rồi.');
      onDone?.();
    }, 700);
  };

  const markDone = (row, account, text) => {
    row.outerHTML = doneHtml(account, text);
    finish();
  };

  for (const row of dialog.querySelectorAll('[data-left]')) {
    const account = left.find((a) => a.id === row.dataset.id);
    const acts = row.querySelector('[data-acts]');
    const confirm = row.querySelector('[data-confirm]');

    row.querySelector('[data-connect]').onclick = async (e) => {
      // Read the button before the first await: currentTarget is null once the click event is over.
      const button = e.currentTarget;
      if (!(await confirmConnect(account.handle))) return;
      button.disabled = true;
      const stop = showWait('Đang mở trang kết nối của Meta…');
      try {
        const out = await threadsCall({ action: 'connect', account_id: account.id });
        // The browser leaves for Meta. On her return Kho bài opens this pop-up again with the result and what is left.
        if (out.url) { window.addEventListener('pageshow', stop, { once: true }); window.location.assign(out.url); return; }
        stop();
        markDone(row, account, 'Đã kết nối');
      } catch (error) {
        console.error(error);
        stop();
        toast(errorText(error.code === 'failed' ? null : error.code));
        button.disabled = false;
      }
    };

    row.querySelector('[data-stop]').onclick = () => { acts.hidden = true; confirm.hidden = false; confirm.querySelector('[data-stop-no]').focus(); };
    row.querySelector('[data-stop-no]').onclick = () => { confirm.hidden = true; acts.hidden = false; };
    row.querySelector('[data-stop-yes]').onclick = async (e) => {
      const button = e.currentTarget;
      button.disabled = true;
      try {
        // A post waiting on this account would never go out, so its schedule is cancelled first.
        if ((await loadScheduled(account.member_id)).some((r) => r.account_id === account.id && isWaiting(r))) {
          toast(errorText('has_scheduled'));
          button.disabled = false;
          return;
        }
        // The Bình luận 2 text moves to her next account when this one was the first (settings.js keepHome).
        const { keepHome } = await import('./settings.js?v=20261201b');
        await keepHome(ctx, account.member_id, async () => {
          await setAccountActive(account.id, false);
          account.active = false;
        });
        markDone(row, account, 'Đã ngừng dùng');
      } catch (error) {
        console.error(error);
        toast('Chưa ngừng được. Thử lại nhé.');
        button.disabled = false;
      }
    };
  }
  dialog.showModal();
  paint();
}
