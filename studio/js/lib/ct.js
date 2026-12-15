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
// Every account gets it since 2026-11-28 (Nam: "Yes, all accounts"). Posts made before keep the App Store link;
// every reader of posted text finds either form by its "ct=".
// The https:// stays (Nam, 2026-12-15): the Threads phone app left a pasted link with no scheme as plain text, with no
// picture card.
export const TAP_LINK_BASE = 'https://vikavn.app/tai?ct=';
export const appLink = (ct) => TAP_LINK_BASE + ct;
export const hasLinkSlot = (template) => String(template ?? '').includes('{link}');
// A template that already types https:// before {link} does not get it twice.
export const fillTemplate = (template, link) => String(template ?? '').replace(/(?:https?:\/\/)?\{link\}/gi, () => link);
// A draft saved before 2026-12-15 holds the link with no scheme.
export const withHttps = (text) => String(text ?? '').replace(/(?:https?:\/\/)?(vikavn\.app\/tai\?ct=)/gi, 'https://$1');
// Bình luận 2 (Nam, 2026-11-29: "the dynamic one for R2"): the card's own R2 from the writer, with the counted link
// alone on its last line. A card with no R2 of its own keeps the account's saved template.
export const replyText = (cardR2, template, link) =>
  String(cardR2 ?? '').trim() ? `${String(cardR2).trim()}\n${link}` : fillTemplate(template, link);

export function mintCreativeCode(random = Math.random) {
  let code = 's';
  for (let i = 0; i < 6; i += 1) code += Math.floor(random() * 36).toString(36);
  return code;
}
