export const APP_LINK_BASE = 'apps.apple.com/app/id6768359920?pt=128883254&ct=';
const ACCOUNT_CODE = /^[a-z0-9]{1,20}$/;
const CARD_CODE = /^[a-z0-9]{1,18}$/;

export function cleanAccountCode(handle) {
  const code = String(handle ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 20);
  return code || 'acc';
}

export const isValidAccountCode = (code) => ACCOUNT_CODE.test(String(code));
export const isValidCardCode = (code) => CARD_CODE.test(String(code));

export function buildCt(accountCode, cardCode) {
  if (!isValidAccountCode(accountCode)) throw new Error(`bad account code: ${accountCode}`);
  if (!isValidCardCode(cardCode)) throw new Error(`bad card code: ${cardCode}`);
  return `${accountCode}_${cardCode}`;
}

// The counted link (Nam, 2026-11-24): vikavn.app/tai counts the tap, then opens the App Store with the same code.
// On trial: only the account codes in TAP_LINK_CODES get it, until a post shows that the App Store still opens from
// Threads' browser. Every reader of posted text finds either form by its "ct=".
export const TAP_LINK_BASE = 'vikavn.app/tai?ct=';
export const TAP_LINK_CODES = new Set(['nganneez']);
export const appLink = (ct) => (TAP_LINK_CODES.has(String(ct).split('_')[0]) ? TAP_LINK_BASE : APP_LINK_BASE) + ct;
export const hasLinkSlot = (template) => String(template ?? '').includes('{link}');
export const fillTemplate = (template, link) => String(template ?? '').split('{link}').join(link);

export function mintCreativeCode(random = Math.random) {
  let code = 's';
  for (let i = 0; i < 6; i += 1) code += Math.floor(random() * 36).toString(36);
  return code;
}
