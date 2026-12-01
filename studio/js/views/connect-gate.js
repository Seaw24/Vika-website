// The connect pop-up on Kho bài (Nam, 2026-12-01): while one of her active accounts is not connected to Threads, a
// pop-up covers the blurred page. Each such account has two ways out: connect it, or stop using it. The pop-up has no
// close button and Escape does nothing; it goes away only when no such account is left. take_card refuses by the same
// rule (lib/connect.js, migration pick_needs_connect).
import { loadThreadsAccounts, loadScheduled, threadsCall, setAccountActive } from '../data.js?v=20261201a';
import { unlinkedAccounts } from '../lib/connect.js?v=20261201a';
import { connection, renamed, needsScopes, errorText, isWaiting } from '../lib/schedule.js?v=20261201a';
import { confirmConnect, showWait } from './publish.js?v=20261201a';
import { esc, toast, icon, initial } from '../ui.js?v=20261201a';

let open = null;

function stateText(tokens, account) {
  if (connection(tokens, account) === 'none') return 'Chưa kết nối';
  if (needsScopes(tokens, account)) return 'Cần kết nối lại một lần để Studio đọc số liệu bài';
  return renamed(tokens, account) ? 'Tên tài khoản đã đổi, cần kết nối lại' : 'Kết nối đã hết hạn, cần kết nối lại';
}

function rowHtml(tokens, a) {
  return `<li class="gate-row" data-id="${esc(a.id)}">
    <div class="gate-acct"><i class="ac-av ${a.kind === 'card' ? '' : 'cre'}" aria-hidden="true">${esc(initial(a.handle.split('.').at(0)))}</i>
      <span><b>@${esc(a.handle)}</b><small>${esc(stateText(tokens, a))}</small></span></div>
    <div class="gate-acts" data-acts>
      <button type="button" class="btn btn-gold sm" data-connect>${icon('threads')}Kết nối</button>
      <button type="button" class="btn btn-line sm" data-stop>Ngừng dùng</button></div>
    <div class="gate-confirm" data-confirm hidden>
      <p>Ngừng dùng @${esc(a.handle)}? Bài đã đăng và số liệu vẫn giữ nguyên. Muốn dùng lại thì bật lại trong Cài đặt.</p>
      <div class="gate-acts"><button type="button" class="btn btn-ink sm" data-stop-yes>Ngừng dùng</button>
        <button type="button" class="btn btn-line sm" data-stop-no>Thôi</button></div></div></li>`;
}

// Shows the pop-up if she has an account to fix. onDone runs once every account is connected or stopped.
export async function connectGate(ctx, onDone) {
  if (ctx.me.is_demo || open) return;
  const tokens = await loadThreadsAccounts();
  const left = unlinkedAccounts(ctx.team.accounts, tokens, ctx.me.id);
  if (!left.length) return;

  const dialog = document.createElement('dialog');
  dialog.className = 'sheet gate';
  dialog.setAttribute('aria-labelledby', 'gate-h');
  dialog.innerHTML = `<span class="gate-mark" aria-hidden="true">${icon('threads')}</span>
    <h2 id="gate-h">Kết nối tài khoản Threads để lấy bài</h2>
    <p>Studio đọc số liệu bài đăng thẳng từ Threads, nên mỗi tài khoản bạn đang dùng cần được kết nối. Tài khoản nào bạn không dùng nữa thì bấm Ngừng dùng.</p>
    <ul class="gate-list">${left.map((a) => rowHtml(tokens, a)).join('')}</ul>
    <p class="tiny muted">Bấm Kết nối mà báo lỗi? Tài khoản cần được thêm làm Threads Tester và đã chấp nhận lời mời. Nhắn quản lý.</p>`;
  dialog.addEventListener('cancel', (e) => e.preventDefault());
  document.body.append(dialog);
  open = dialog;

  const finishIfDone = () => {
    if (dialog.querySelector('.gate-row')) return;
    dialog.close();
    dialog.remove();
    open = null;
    toast('Xong. Mọi tài khoản đã sẵn sàng.');
    onDone?.();
  };

  for (const row of dialog.querySelectorAll('.gate-row')) {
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
        // The browser leaves for Meta. On her return Kho bài loads again and shows what is still left.
        if (out.url) { window.addEventListener('pageshow', stop, { once: true }); window.location.assign(out.url); return; }
        stop();
        row.remove();
        finishIfDone();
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
        const { keepHome } = await import('./settings.js?v=20261201a');
        await keepHome(ctx, account.member_id, async () => {
          await setAccountActive(account.id, false);
          account.active = false;
        });
        toast(`Đã ngừng dùng @${account.handle}.`);
        row.remove();
        finishIfDone();
      } catch (error) {
        console.error(error);
        toast('Chưa ngừng được. Thử lại nhé.');
        button.disabled = false;
      }
    };
  }
  dialog.showModal();
}
