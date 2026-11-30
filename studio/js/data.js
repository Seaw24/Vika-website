import { supabase } from './supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { createPendingQueue, createPendingStore } from './lib/pending.js';

let email = null;
const queues = new Map();
const stores = new Map();
const readCache = new Map();
function cached(key, ttl, read) {
  const hit = readCache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = Promise.resolve().then(read);
  readCache.set(key, { value, until: Date.now() + ttl });
  value.catch(() => { if (readCache.get(key)?.value === value) readCache.delete(key); });
  return value;
}
export function clearReadCache() { readCache.clear(); }
const idsKey = (ids) => [...new Set(ids)].sort().join(',');
function storeFor(owner) {
  if (!stores.has(owner)) stores.set(owner, createPendingStore({
    readText: () => localStorage.getItem(`studio.pending.${owner}`),
    writeText: (text) => localStorage.setItem(`studio.pending.${owner}`, text),
  }));
  return stores.get(owner);
}
const readPending = () => storeFor(email).read();
function queueFor(owner) {
  if (!queues.has(owner)) queues.set(owner, createPendingQueue({
    ...storeFor(owner),
    async send(row) {
      if (navigator.onLine === false || await currentEmail() !== owner) return false;
      const { error } = await supabase.from('events').insert(row);
      if (error && ['42501', '23514', '23503', '22P02'].includes(error.code)) {
        // A confirmed post may invalidate an offline choice. Preserve the rejected
        // action separately, notify the member, and let later valid actions sync.
        const rejectedKey = `studio.rejected.${owner}`;
        try {
          const rejected = JSON.parse(localStorage.getItem(rejectedKey) || '[]');
          localStorage.setItem(rejectedKey, JSON.stringify([...rejected, { ...row, rejected_at: new Date().toISOString(), code: error.code }].slice(-100)));
        } catch { /* The UI still reports rejection if storage is unavailable. */ }
        window.dispatchEvent(new CustomEvent('studio:rejected', { detail: { type: row.type } }));
        return true;
      }
      if (error && error.code !== '23505') return false;
      // The link row exists before its code can bring an install: on a posted tap or a copied Bình luận 2 (and the older choice).
      if (row.payload?.ct && (['chose_account', 'creative_link', 'posted'].includes(row.type) || (row.type === 'copied' && row.payload.part === 'r2'))) {
        await ensureLink({ ct: row.payload.ct, account_id: row.account_id, card_id: row.card_id,
          kind: row.type === 'creative_link' ? 'creative' : 'card' });
      }
      return true;
    },
  }));
  return queues.get(owner);
}

function must({ data, error }) {
  if (error) throw error;
  return data;
}

export async function currentEmail() {
  const { data } = await supabase.auth.getSession();
  const next = data.session?.user?.email?.toLowerCase() ?? null;
  if (next !== email) clearReadCache();
  email = next;
  return email;
}

export async function signIn(email, password) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export const signOut = () => supabase.auth.signOut();

const ACCOUNT = 'id,handle,member_id,kind,active,created_at';

export async function loadTeam() {
  const [members, accounts, settings] = await Promise.all([
    supabase.from('members').select('id,name,email,is_demo,is_fixture,tiktok,avatar_path').order('name'),
    supabase.from('accounts').select(ACCOUNT).order('handle'),
    supabase.from('account_settings_current').select('account_id,r2_template,account_code,created_at'),
  ]);
  const people = must(members).map((m) => ({ ...m, avatar_url: avatarUrl(m.avatar_path) }));
  return { members: people, accounts: must(accounts), settings: must(settings) };
}

// Profile pictures (Nam, 2026-11-04; migration member_avatar): a public bucket with one folder per member. Each upload
// takes a new name, so no browser shows an old photo from its cache.
const AVATARS = 'avatars';
export const avatarUrl = (path) => path ? `${SUPABASE_URL}/storage/v1/object/public/${AVATARS}/${path}` : null;
// A file left behind after a remove does no harm, so a failed remove is not an error.
const dropFile = (path) => path ? supabase.storage.from(AVATARS).remove([path]).catch(() => null) : null;
export async function saveAvatar(memberId, blob, oldPath = null) {
  const path = `${memberId}/${Date.now().toString(36)}.jpg`;
  const { error } = await supabase.storage.from(AVATARS).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
  if (error) throw error;
  try {
    await updateOwn('members', memberId, { avatar_path: path });
  } catch (failed) {
    await dropFile(path);
    throw failed;
  }
  dropFile(oldPath);
  return { avatar_path: path, avatar_url: avatarUrl(path) };
}
export async function removeAvatar(memberId, oldPath) {
  await updateOwn('members', memberId, { avatar_path: null });
  dropFile(oldPath);
}

export async function currentWeekId(today) {
  const rows = must(await supabase.from('weeks').select('id').lte('id', today).order('id', { ascending: false }).limit(1));
  return rows[0]?.id ?? null;
}

// PostgREST limits each response. Read every page so charts do not silently lose history.
async function allRows(query) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const page = must(await query().range(offset, offset + 999));
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

// A long id list makes the request URL too long, so an .in() read goes 100 ids at a time (one queue: every card
// she was ever dealt).
async function inChunks(ids, read) {
  const unique = [...new Set(ids)];
  const parts = [];
  for (let i = 0; i < unique.length; i += 100) parts.push(unique.slice(i, i + 100));
  return (await Promise.all(parts.map((part) => allRows(() => read(part))))).flat();
}

export async function loadPosts(assignmentIds) {
  if (!assignmentIds.length) return [];
  return cached(`posts:${idsKey(assignmentIds)}`, 15000,
    () => allRows(() => supabase.from('posts').select('*').in('assignment_id', assignmentIds).order('id')));
}

// The newest reading of each post, for the Hôm nay ledger.
export async function loadLatestObservations(postIds) {
  if (!postIds.length) return new Map();
  return cached(`observations:${idsKey(postIds)}`, 30000, async () => {
    const rows = await allRows(() => supabase.from('observations').select('post_id,captured_at,views,likes,replies,other_replies,reposts')
      .in('post_id', postIds).order('captured_at', { ascending: false }).order('id', { ascending: false }));
    const latest = new Map();
    for (const r of rows) if (!latest.has(r.post_id)) latest.set(r.post_id, r);
    return latest;
  });
}

export async function loadQuestions(memberId) {
  return cached(`questions:${memberId}`, 30000,
    () => allRows(() => supabase.from('questions').select('*,assignment:assignments(card_id)').eq('member_id', memberId).order('created_at').order('id')));
}

export async function loadAnswerQuestions(ids) {
  return ids.length ? allRows(() => supabase.from('questions').select('*').in('id', ids).order('id')) : [];
}

export async function loadAnalytics() {
  return cached('analytics', 60000, async () => {
    const tables = { posts: 'posts', observations: 'observations', installs: 'install_observations',
      versions: 'post_versions', cards: 'cards', runs: 'collection_runs', keywords: 'card_keywords' };
    const out = Object.fromEntries(await Promise.all(Object.entries(tables).map(async ([key, table]) =>
      [key, await allRows(() => supabase.from(table).select('*').order(table === 'card_keywords' ? 'card_id' : 'id'))])));
    // The link reply's views (migration link_and_growth, 2026-11-09). Before the migration the page runs without them.
    out.links = await allRows(() => supabase.from('link_observations').select('post_id,captured_at,r2_views').order('id')).catch(() => []);
    // Taps on the counted link vikavn.app/tai, one row per link code (migration link_tap_counts, 2026-11-27).
    // Before the migration, or on an error, the page runs without them.
    out.taps = await supabase.rpc('link_tap_counts').then(({ data, error }) => (error ? [] : data ?? []), () => []);
    return out;
  });
}

// Tăng trưởng's app numbers from PostHog, one row per period and metric (migration link_and_growth, 2026-11-09).
export function loadGrowth() {
  return cached('growth', 5 * 60000, async () => allRows(() => supabase.from('growth_metrics').select('kind,start,metric,value,updated_at').order('start')));
}

const ASSIGNMENT = 'id,week_id,member_id,suggested_order,released_at,card:cards(*)';

export async function loadAssignments(weekId, memberId) {
  return cached(`assignments:${weekId}:${memberId}`, 30000,
    async () => must(await supabase.from('assignments').select(ASSIGNMENT).eq('week_id', weekId).eq('member_id', memberId).order('suggested_order')));
}

// Every card she was dealt and did not give back to the pool (migration card_pool), for Hôm nay.
export async function loadMyCards(memberId) {
  return cached(`assignments:all:${memberId}`, 30000,
    () => allRows(() => supabase.from('assignments').select(ASSIGNMENT).eq('member_id', memberId).is('released_at', null)
      .order('week_id', { ascending: false }).order('suggested_order').order('id')));
}

// Who else holds these cards, and who posted them (lib/week.js heldIds). A released copy holds nothing.
export async function loadCardHolders(cardIds) {
  if (!cardIds.length) return [];
  return cached(`holders:${idsKey(cardIds)}`, 30000,
    () => inChunks(cardIds, (part) => supabase.from('assignments').select('id,card_id,member_id,week_id').in('card_id', part).is('released_at', null).order('id')));
}

export async function loadCardPosts(cardIds) {
  if (!cardIds.length) return [];
  return cached(`card-posts:${idsKey(cardIds)}`, 15000,
    () => inChunks(cardIds, (part) => supabase.from('posts').select('*').in('card_id', part).order('id')));
}

// One card on its own, for a card she reads before she holds it.
export async function loadCard(id) {
  const rows = must(await supabase.from('cards').select('*').eq('id', id).limit(1));
  return rows[0] ?? null;
}

export async function loadAssignment(id) {
  const rows = must(await supabase.from('assignments').select(ASSIGNMENT).eq('id', id).limit(1));
  return rows[0] ?? null;
}

export async function loadEvents(assignmentIds) {
  const rows = assignmentIds.length ? await cached(`events:${idsKey(assignmentIds)}`, 15000,
    () => inChunks(assignmentIds, (part) => supabase.from('events').select('id,client_id,at,member_id,type,assignment_id,card_id,account_id,payload').in('assignment_id', part).order('id'))) : [];
  const seen = new Set(rows.map((r) => r.client_id));
  const pending = readPending()
    .filter((p) => !seen.has(p.client_id) && assignmentIds.includes(p.assignment_id))
    .map((p) => ({ ...p, id: Number.MAX_SAFE_INTEGER }));
  return [...rows, ...pending];
}

// Her posted taps since a moment (Vietnam midnight), for the account a new card should go on.
export async function loadPostedSince(memberId, sinceIso) {
  return cached(`posted:${memberId}:${sinceIso}`, 15000, () => allRows(() => supabase.from('events')
    .select('assignment_id,account_id,type,at').eq('member_id', memberId).in('type', ['posted', 'posted_undo']).gte('at', sinceIso).order('id')));
}

export async function loadAnswers(memberIds, limit = 200) {
  if (!memberIds.length) return [];
  return must(await supabase.from('events')
    .select('id,client_id,at,type,card_id,payload,member:members(id,name),card:cards(op),account:accounts(handle)')
    .in('type', ['answered', 'edited', 'skipped', 'flagged'])
    .in('member_id', memberIds)
    .order('id', { ascending: false })
    .limit(limit));
}

// Keep actions in storage before sending, with an in-memory fallback if storage is blocked.
// client_id is unique in the database, so a retry cannot create a duplicate.
export async function recordEvent({ type, assignment_id = null, card_id = null, account_id = null, payload = {} }) {
  if (!email) throw new Error('Chưa đăng nhập được.');
  const row = { client_id: crypto.randomUUID(), at: new Date().toISOString(), type, assignment_id, card_id, account_id, payload };
  queueFor(email).add(row);
  clearReadCache();
  void flushPending();
  return { ...row, id: Number.MAX_SAFE_INTEGER };
}

export async function flushPending() {
  return email ? queueFor(email).flush() : 0;
}

export async function ensureLink({ ct, account_id, card_id = null, kind }) {
  const { error } = await supabase.from('links').insert({ ct, account_id, card_id, kind });
  if (error && error.code !== '23505') throw error;
}

export async function saveSettings({ account_id, r2_template, account_code }) {
  must(await supabase.from('account_settings').insert({ account_id, r2_template, account_code }));
}

// Members may change only their own name and their own accounts' handles (migration member_self_edit).
async function updateOwn(table, id, values) {
  const rows = must(await supabase.from(table).update(values).eq('id', id).select('id'));
  if (!rows.length) throw Object.assign(new Error('not yours'), { code: '42501' });
}
export const saveMemberName = (id, name) => updateOwn('members', id, { name });
export const saveHandle = (id, handle) => updateOwn('accounts', id, { handle });
// Members add their own accounts and retire them; an account is never deleted (migration member_add_account).
export const setAccountActive = (id, active) => updateOwn('accounts', id, { active });
export async function addAccount({ member_id, handle, kind }) {
  return must(await supabase.from('accounts').insert({ member_id, handle, kind }).select(ACCOUNT))[0];
}

// One shared pool (Nam, 2026-10-27; migration card_pool): fills her empty slots, one per seeding account, from the
// top of the pool. Returns { dealt, short, pool }; short is what the empty pool could not give.
export async function nextCards() {
  const result = must(await supabase.rpc('next_cards')) ?? { dealt: 0, short: 0, pool: 0 };
  if (result.dealt) clearReadCache();
  return result;
}

// The pool every member sees, in deal order: [{ ord, id, card_code, op, engine, pull }].
export function loadPool() {
  return cached('pool', 30000, async () => (must(await supabase.rpc('card_pool')) ?? []).sort((a, b) => a.ord - b.ord));
}

/* ---------- Kho chung as a feed, and Góp ý nội dung (Nam, 2026-10-27; migration card_feed) ---------- */

// One chunk of the pool in deal order, each card with its notes, so a chunk is one request. Her own held cards stay in
// it with held set to their assignment id. like_mine marks a card whose look-alike she posted or holds this week or last
// week. Returns { cards, total }.
export async function loadPoolPage({ offset = 0, limit = 12, filter = 'all', pillar = '' } = {}) {
  // p_pillar exists from migration content_pillars on; it is sent only when she picked a pillar.
  const args = { p_filter: filter, p_offset: offset, p_limit: limit, ...(pillar ? { p_pillar: pillar } : {}) };
  const rows = must(await supabase.rpc('pool_feed', args)) ?? [];
  return { cards: rows, total: rows[0]?.total ?? (offset ? offset : 0) };
}

// Giữ bài: she holds a card, at most 3 unposted at once. Returns { assignment_id } or { error: 'taken' | 'limit', by }.
export async function takeCard(cardId) {
  const result = must(await supabase.rpc('take_card', { p_card: cardId }));
  if (result?.assignment_id) clearReadCache();
  return result;
}

// Bỏ giữ: a card she holds and has not posted goes back to the pool for the others.
export async function releaseCard(assignmentId) {
  const released = must(await supabase.rpc('release_card', { p_assignment: assignmentId }));
  clearReadCache();
  if (released === false) throw Object.assign(new Error('not held'), { code: 'not_held' });
}

const COMMENT = 'id,client_id,card_id,member_id,body,tags,created_at';
// client_id is unique, so a retry after a lost answer returns the row it already wrote.
export async function addComment({ client_id, card_id, body, tags }) {
  const { data, error } = await supabase.from('card_comments').insert({ client_id, card_id, body, tags }).select(COMMENT).single();
  if (!error) return data;
  if (error.code !== '23505') throw error;
  return must(await supabase.from('card_comments').select(COMMENT).eq('client_id', client_id).single());
}

// Only her own notes. A deleted note keeps its row with deleted_at set, and Studio stops showing it.
export async function deleteComment(id) {
  const rows = must(await supabase.from('card_comments').update({ deleted_at: new Date().toISOString() }).eq('id', id).select('id'));
  if (!rows.length) throw Object.assign(new Error('not yours'), { code: '42501' });
}

export async function loadComments(cardIds) {
  if (!cardIds.length) return [];
  return inChunks(cardIds, (part) => supabase.from('card_comments').select(COMMENT).in('card_id', part).is('deleted_at', null).order('created_at').order('id'));
}

/* ---------- Insights (Nam, 2026-11-07; migration intuitions) ---------- */

const INTUITION = 'id,client_id,member_id,parent_id,body,tags,card_id,created_at,edited_at,read_at,outcome,outcome_note,intuition_reactions(member_id,kind)';
// reactions: [{ member_id, kind }]; agrees: who chose Đồng ý, which Nổi bật and the seat's read count.
const shapeIntuition = ({ intuition_reactions: reactions, ...x }) => {
  const list = (reactions ?? []).map((r) => ({ member_id: r.member_id, kind: r.kind }));
  return { ...x, reactions: list, agrees: list.filter((r) => r.kind === 'agree').map((r) => r.member_id) };
};
// The whole chat, notes and replies, newest first. A team writes a few notes a day, so one read holds them all.
export function loadIntuitions() {
  return cached('intuitions', 10000, async () => (await allRows(() => supabase.from('intuitions').select(INTUITION)
    .is('deleted_at', null).order('created_at', { ascending: false }).order('id'))).map(shapeIntuition));
}
const dropIntuitions = () => readCache.delete('intuitions');
// client_id is unique, so a retry after a lost answer returns the note it already wrote.
export async function addIntuition({ client_id, body, tags, card_id = null, parent_id = null }) {
  dropIntuitions();
  const { data, error } = await supabase.from('intuitions').insert({ client_id, body, tags, card_id, parent_id }).select(INTUITION).single();
  if (!error) return shapeIntuition(data);
  if (error.code !== '23505') throw error;
  return shapeIntuition(must(await supabase.from('intuitions').select(INTUITION).eq('client_id', client_id).single()));
}
export async function editIntuition(id, { body, tags }) {
  dropIntuitions();
  const rows = must(await supabase.from('intuitions').update({ body, tags, edited_at: new Date().toISOString() }).eq('id', id).select(INTUITION));
  if (!rows.length) throw Object.assign(new Error('not yours'), { code: '42501' });
  return shapeIntuition(rows[0]);
}
export async function deleteIntuition(id) {
  dropIntuitions();
  const rows = must(await supabase.from('intuitions').update({ deleted_at: new Date().toISOString() }).eq('id', id).select('id'));
  if (!rows.length) throw Object.assign(new Error('not yours'), { code: '42501' });
}
// A reaction on a note or a reply, or taking it back. Đồng ý is never on her own note.
export async function reactIntuition(id, memberId, kind, on) {
  dropIntuitions();
  if (on) {
    const { error } = await supabase.from('intuition_reactions').insert({ intuition_id: id, kind });
    if (error && error.code !== '23505') throw error;
  } else {
    must(await supabase.from('intuition_reactions').delete().eq('intuition_id', id).eq('member_id', memberId).eq('kind', kind));
  }
}

/* ---------- The feedback chat (docs/plans/2026-10-12-feedback-chat-v2.md) ---------- */

// Her edits and answers of the last weeks, from any card week, for the Kể lý do sửa list on Hôm nay.
export async function loadMyFeedback(memberId, sinceIso) {
  return cached(`feedback:${memberId}:${sinceIso.slice(0, 10)}`, 15000, async () => {
    const rows = await allRows(() => supabase.from('events').select('id,client_id,at,member_id,type,assignment_id,card_id,account_id,payload')
      .eq('member_id', memberId).in('type', ['edited', 'answered', 'question_dismissed']).gte('at', sinceIso).order('id'));
    const seen = new Set(rows.map((r) => r.client_id));
    const pending = readPending().filter((p) => !seen.has(p.client_id) && ['edited', 'answered', 'question_dismissed'].includes(p.type))
      .map((p) => ({ ...p, member_id: memberId, id: Number.MAX_SAFE_INTEGER }));
    return [...rows, ...pending];
  });
}

export async function loadCardsBrief(ids) {
  return ids.length ? must(await supabase.from('cards').select('id,op,r1,point_vi,source_gloss_vi,writer_version').in('id', [...new Set(ids)])) : [];
}

// One bot turn. Returns { reply, model }, or throws so the sheet can fall back to the reason form.
// The thrown message carries the function's own error and detail, which the fallback shows.
export async function askFeedbackChat(body) {
  const { data, error } = await supabase.functions.invoke('feedback-chat', { body });
  if (error) {
    let message = error.message;
    try {
      const j = await error.context?.json();
      if (j?.error) message = [j.error, j.detail].filter(Boolean).join(': ');
    } catch { /* the body was not JSON */ }
    throw new Error(message);
  }
  return data;
}

// An admin's login carries app_metadata.studio_admin, which only the service key sets (Nam, 2026-10-21).
// getUser reads the login from Auth, so the flag shows without a new sign-in.
export function isAdmin() {
  return cached(`admin.${email}`, 10 * 60_000, async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error) throw error;
    return data.user?.app_metadata?.studio_admin === true;
  });
}

// A manager (Nam and Thái Hà, Nam 2026-11-03) may set daily targets. The flag is app_metadata.studio_manager,
// apart from studio_admin, which only lets a member add people.
export function isManager() {
  return cached(`manager.${email}`, 10 * 60_000, async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error) throw error;
    return data.user?.app_metadata?.studio_manager === true;
  });
}

// A member fixes a content pillar (migration content_pillars). kind is 'card' or 'post'. The cached reads drop, so the
// next paint reads the fix.
export async function setPillar(kind, id, pillar) {
  must(await supabase.rpc('set_pillar', { p_kind: kind, p_id: id, p_pillar: pillar }));
  clearReadCache();
  return pillar;
}

// Daily targets (migration member_targets): every row, oldest first; lib/board.js targetOn picks the one in force.
export async function loadTargets() {
  return cached('targets', 30000, async () => allRows(() => supabase.from('member_targets').select('*').order('id')));
}
// Only a manager may call it. seeding and creative are 7 counts each, Monday first; the row starts today in Vietnam.
export async function setMemberTarget(memberId, seeding, creative) {
  const { data, error } = await supabase.rpc('set_member_target', { p_member: memberId, p_seeding: seeding, p_creative: creative });
  if (error) throw error;
  readCache.delete('targets');
  return data;
}
// Links members made for posts of their own: until the morning read finds the post, each counts as creative work.
export async function loadCreativeLinks() {
  return cached('creativeLinks', 30000, async () => allRows(() => supabase.from('events').select('id,at,member_id,type,payload')
    .eq('type', 'creative_link').order('id')));
}

// Adds a person to the team. Returns { member, password }; throws an Error whose code the screen words.
export async function addMember(email, name) {
  const { data, error } = await supabase.functions.invoke('add-member', { body: { email, name } });
  if (error) {
    let code = 'failed';
    try { code = (await error.context?.json())?.error ?? code; } catch { /* the body was not JSON */ }
    throw Object.assign(new Error(code), { code });
  }
  return data;
}

/* ---------- The owner's team view (every member already reads every row under RLS) ---------- */

// Everything that places a post on a day, across all card weeks: members post a card week's
// cards before and after its Monday, so the page groups by the day posted, not by card week.
// Edits, answers and the daily read's questions feed each member's reason ratio.
export async function loadTeamActivity() {
  return cached('teamActivity', 30000, async () => {
    const [assignments, events, posts, questions] = await Promise.all([
      allRows(() => supabase.from('assignments').select(ASSIGNMENT).order('id')),
      allRows(() => supabase.from('events').select('id,client_id,at,member_id,type,assignment_id,card_id,account_id,payload')
        .in('type', ['chose_account', 'undo_choice', 'choice_expired', 'skipped', 'posted', 'posted_undo', 'edited', 'answered', 'question_dismissed']).order('id')),
      allRows(() => supabase.from('posts').select('*').order('id')),
      allRows(() => supabase.from('questions').select('id,member_id,assignment_id,part,created_at').order('id')),
    ]);
    return { assignments, events, posts, questions };
  });
}

// The newest captured OP of each post, for posts that have no card text.
export async function loadLatestOps(postIds) {
  if (!postIds.length) return new Map();
  return cached(`ops:${idsKey(postIds)}`, 30000, async () => {
    const rows = await allRows(() => supabase.from('post_versions').select('post_id,op,captured_at,id')
      .in('post_id', postIds).order('captured_at', { ascending: false }).order('id', { ascending: false }));
    const latest = new Map();
    for (const r of rows) if (!latest.has(r.post_id)) latest.set(r.post_id, r.op);
    return latest;
  });
}

// The newest capture of each post as the daily read saw it on Threads: Map post_id → { op, r1 }.
export async function loadLatestVersions(postIds) {
  if (!postIds.length) return new Map();
  return cached(`versions:${idsKey(postIds)}`, 30000, async () => {
    const rows = await inChunks(postIds, (part) => supabase.from('post_versions').select('post_id,op,r1,captured_at,id')
      .in('post_id', part).order('captured_at', { ascending: false }).order('id', { ascending: false }));
    const latest = new Map();
    for (const r of rows) if (!latest.has(r.post_id)) latest.set(r.post_id, { op: r.op, r1: r.r1 });
    return latest;
  });
}

// The parts members copied or edited on these cards, for the text a claimed post went out with (lib/team.js postedText).
export async function loadCopies(assignmentIds) {
  if (!assignmentIds.length) return [];
  return cached(`copies:${idsKey(assignmentIds)}`, 15000, () => inChunks(assignmentIds, (part) => supabase.from('events')
    .select('id,at,type,assignment_id,payload').in('assignment_id', part).in('type', ['copied', 'edited']).order('id')));
}

/* ---------- TikTok (Nam, 2026-10-09): only members with members.tiktok on read these rows and files ---------- */

export async function loadTikTok() {
  return cached('tiktok', 30000, async () => must(await supabase.from('tiktok_videos').select('*').order('created_at').order('slug')));
}

// Signed links to the private bucket, kept until a minute before they expire, so a return to the tab
// reuses them and the browser cache serves the posters again.
const signed = new Map();
// `fresh` signs the paths again, for a video whose link failed while it still looked valid.
export async function signedTikTokUrls(paths, ttl = 3600, { fresh = false } = {}) {
  if (fresh) for (const p of paths) signed.delete(p);
  const missing = [...new Set(paths.filter(Boolean))].filter((p) => !(signed.get(p)?.until > Date.now() + 60000));
  if (missing.length) {
    const data = must(await supabase.storage.from('tiktok').createSignedUrls(missing, ttl));
    for (const d of data) if (d.signedUrl) signed.set(d.path, { url: d.signedUrl, until: Date.now() + ttl * 1000 });
  }
  return new Map(paths.filter((p) => signed.has(p)).map((p) => [p, signed.get(p).url]));
}

// Only the posted and skipped columns are hers to change (migrations tiktok_queue, tiktok_skip). Posting or
// skipping filters on a waiting row, so when two members tap at once only the first one lands; the other gets
// null back. `mine` names the column that must hold her id to take her own mark back.
export async function updateTikTok(id, patch, { waiting = false, mine = null, by = 'posted_by' } = {}) {
  let query = supabase.from('tiktok_videos').update(patch).eq('id', id);
  if (waiting) query = query.is('posted_by', null).is('skipped_by', null);
  if (mine) query = query.eq(by, mine);
  const rows = must(await query.select('*'));
  readCache.delete('tiktok');
  return rows[0] ?? null;
}

// Thay video (migration tiktok_edit): her edited file goes to edits/<video id>/ in the bucket, then a function points
// the waiting video at it. A plain request, because a 30 MB upload from a phone needs a progress line and supabase-js
// reports none. Uploads never overwrite, so the name is the upload time.
export async function uploadTikTokEdit(videoId, file, { ext, type, onProgress }) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('signed out');
  const path = `edits/${videoId}/${Date.now()}.${ext}`;
  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${SUPABASE_URL}/storage/v1/object/tiktok/${path}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('apikey', SUPABASE_ANON_KEY);
    xhr.setRequestHeader('Content-Type', type);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(event.loaded / event.total); };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`upload ${xhr.status}: ${xhr.responseText}`)));
    xhr.onerror = () => reject(new Error('upload failed'));
    xhr.send(file);
  });
  return path;
}

// Her own files in the video's folder go, except `keep`. The storage policy lets her remove only her uploads and never
// the file a video plays, and the desktop's clean sweeps whatever stays.
async function sweepEdits(videoId, keep = null) {
  try {
    const { data } = await supabase.storage.from('tiktok').list(`edits/${videoId}`, { limit: 100 });
    const gone = (data ?? []).map((f) => `edits/${videoId}/${f.name}`).filter((p) => p !== keep);
    if (gone.length) await supabase.storage.from('tiktok').remove(gone);
  } catch { /* left for the desktop's clean */ }
}

// The video plays her upload from now on. If the function refuses (posted, skipped, or another member's edit), her
// upload goes again.
export async function useTikTokEdit(id, path) {
  try {
    const row = must(await supabase.rpc('tiktok_use_edit', { p_video: id, p_path: path }));
    readCache.delete('tiktok');
    sweepEdits(id, path);
    return row;
  } catch (error) {
    sweepEdits(id, null);
    throw error;
  }
}

// Dùng lại bản gốc: the edit comes out and her file goes.
export async function dropTikTokEdit(id) {
  const row = must(await supabase.rpc('tiktok_drop_edit', { p_video: id }));
  readCache.delete('tiktok');
  sweepEdits(id);
  return row;
}

/* ---------- Đăng thẳng và hẹn giờ trên Threads (Nam, 2026-11-30; migration threads_posting) ---------- */

// Which accounts are connected, without any token. Before the migration the screens run as they did.
export function loadThreadsAccounts() {
  return cached('threadsAccounts', 30000, async () => supabase.rpc('threads_accounts').then(({ data, error }) => (error ? [] : data ?? []), () => []));
}
export function loadScheduled(memberId) {
  return cached(`scheduled:${memberId}`, 5000, async () => supabase.from('scheduled_posts').select('*').eq('member_id', memberId)
    .order('created_at', { ascending: false }).limit(200).then(({ data, error }) => (error ? [] : data ?? []), () => []));
}
// connect, disconnect, schedule, update, cancel, retry. Throws an Error whose code the screen words (lib/schedule.js).
export async function threadsCall(body) {
  const { data, error } = await supabase.functions.invoke('threads', { body });
  clearReadCache();
  if (error) {
    let code = 'failed';
    try { code = (await error.context?.json())?.error ?? code; } catch { /* the body was not JSON */ }
    throw Object.assign(new Error(code), { code });
  }
  return data;
}
