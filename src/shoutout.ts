// Posting a shout-out (kudos): who, where, the request, and what came of it.
//
// The request is the web app's own composer's (docs/WORKVIVO-API.md, "Posting
// a shout-out"): `POST /api/posts`, where a non-empty `kudos_recipients` is
// what makes a post a shout-out. `planShoutout` only reads; `sendShoutout` is
// the only code in this server that changes anything in Workvivo, and it sends
// its POST at most once.

import { asArray, asString, isRecord, McpToolError, messageOf, refuseIfWriteCancelled } from '@chrischall/mcp-utils';
import { WorkvivoWriteUnknownError, type WorkvivoClient } from './client.js';
import { nextPage, person, post } from './project.js';

type Rec = Record<string, unknown>;

export interface Recipient {
  id: number;
  name: string;
  job_title?: string;
}

export interface ShoutoutPlan {
  /** The signed-in user's id: who gives it. */
  giverId: number;
  to: Recipient[];
  message: string;
  /** Who will see it, in words, for the preview. */
  visibleTo: string;
  /** True when a post in the space waits for a moderator. */
  needsApproval: boolean;
  /** Exactly what is POSTed. */
  body: Rec;
}

/** Directory pages read before a name counts as too broad (24 people a page). */
const MAX_NAME_PAGES = 5;
/** People listed when a name does not settle on one. */
const MAX_LISTED = 10;

// ---------------------------------------------------------------- people

/** Lower-cased words without accents or punctuation: "Hall, Zoë" → ["hall", "zoe"]. */
const words = (s: string): string[] =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const sameWords = (a: string[], b: string[]): boolean => [...a].sort().join(' ') === [...b].sort().join(' ');

const toRecipient = (p: Rec): Recipient | undefined => {
  const { id, name, job_title } = person(p);
  if (typeof id !== 'number' || typeof name !== 'string') return undefined;
  return { id, name, ...(typeof job_title === 'string' ? { job_title } : {}) };
};

const label = (r: Recipient): string => `${r.name}${r.job_title ? ` — ${r.job_title}` : ''} (id ${r.id})`;

/** One entry of `to` as a person, or the reason it is not exactly one. */
async function resolveOne(client: WorkvivoClient, entry: string): Promise<Recipient | string> {
  if (/^\d+$/.test(entry)) {
    const p = await client.get(`people/${entry}`);
    const r = isRecord(p) ? toRecipient(p) : undefined;
    if (!r) return `Workvivo has no person with id ${entry}.`;
    return person(p).is_alumni ? `${r.name} (id ${r.id}) is no longer at the company.` : r;
  }
  const wanted = words(entry);
  if (!wanted.length) return `${JSON.stringify(entry)} is not a name.`;
  // The search is looser than a name, so its hits are matched again here.
  const hits = new Map<number, { r: Recipient; full: string[]; all: string[] }>();
  let page: number | undefined = 1;
  for (let read = 0; page !== undefined && read < MAX_NAME_PAGES; read++) {
    const data: unknown = await client.get('people', { page, query: entry.replace(/,/g, ' ').trim(), includeExternal: 'true' });
    for (const p of asArray(isRecord(data) ? data.data : undefined)) {
      if (!isRecord(p) || person(p).is_alumni) continue;
      const r = toRecipient(p);
      if (!r) continue;
      const all = words([p.full_name, p.display_name, p.first_name, p.last_name].map((s) => asString(s) ?? '').join(' '));
      hits.set(r.id, { r, full: words(r.name), all });
    }
    page = isRecord(data) ? nextPage(data) : undefined;
  }
  const people = [...hits.values()];
  const exact = people.filter((h) => sameWords(h.full, wanted));
  const matches = exact.length ? exact : people.filter((h) => wanted.every((w) => h.all.some((a) => a.startsWith(w))));
  if (matches.length === 1 && page === undefined) return matches[0]!.r;
  const listed = (matches.length ? matches : people).slice(0, MAX_LISTED).map((h) => label(h.r));
  if (!matches.length) {
    return `No one matches ${JSON.stringify(entry)}.${listed.length ? ` The directory search returned: ${listed.join('; ')}.` : ''}`;
  }
  const more = matches.length > MAX_LISTED || page !== undefined ? '; and possibly more' : '';
  return `${JSON.stringify(entry)} could be more than one person: ${listed.join('; ')}${more}.`;
}

async function resolveRecipients(client: WorkvivoClient, to: string[]): Promise<Recipient[]> {
  const found = new Map<number, Recipient>();
  const problems: string[] = [];
  for (const entry of new Set(to.map((t) => t.trim()))) {
    const r = await resolveOne(client, entry);
    if (typeof r === 'string') problems.push(r);
    else found.set(r.id, r);
  }
  if (problems.length) {
    throw new McpToolError(`Nothing was posted. ${problems.join(' ')}`, {
      hint: 'Ask the user who they meant, then pass that person\'s id in `to`.',
    });
  }
  return [...found.values()];
}

// ---------------------------------------------------------------- audience

async function spaceAudience(client: WorkvivoClient, spaceId: number) {
  const s = await client.get<Rec>(`spaces/${spaceId}`, { info: 1 });
  const name = asString(s?.name) ?? `space ${spaceId}`;
  if (s?.can_post === false || s?.enable_feed === false) {
    throw new McpToolError(`Nothing was posted. You can't post in the space "${name}" (id ${spaceId}).`, {
      hint: 'Ask the user for a space they can post in (workvivo_list_spaces lists theirs).',
    });
  }
  const members = typeof s?.members_count === 'number' ? `, ${s.members_count} members` : '';
  const kind = asString(s?.visibility);
  const needsApproval = Boolean(s?.enable_post_approval);
  return {
    visibleTo:
      `The space "${name}" (id ${spaceId}${kind ? `, ${kind}` : ''}${members})` +
      `${needsApproval ? '. Posts there may wait for a moderator\'s approval first' : ''}`,
    needsApproval,
  };
}

/** The signed-in user's followers, with their number where Workvivo gives it. */
async function followersAudience(client: WorkvivoClient, userId: number) {
  const me = await client.get<Rec>(`people/${userId}`);
  const raw = me?.followers_count; // a numeric string
  const n = typeof raw === 'number' || (typeof raw === 'string' && /^\d+$/.test(raw)) ? Number(raw) : undefined;
  const count = n === undefined ? '' : ` (${n} ${n === 1 ? 'person' : 'people'})`;
  return {
    visibleTo: `Your followers${count}${n === 0 ? '. Nobody follows you, so it would show up in no one\'s feed' : ''}`,
    needsApproval: false,
  };
}

/** The user's spaces that any member may post in — a suggestion only, so best-effort. */
async function openSpaces(client: WorkvivoClient): Promise<string> {
  try {
    const data = await client.get<Rec>('spaces', { page: 1, type: 'my', pageSize: 50 });
    const names = asArray(data?.data)
      .filter(isRecord)
      .filter((s) => !s.read_only && asString(s.name))
      .slice(0, MAX_LISTED)
      .map((s) => `${s.name} (id ${s.id})`);
    return names.length ? ` Your spaces that members can post in: ${names.join('; ')}.` : '';
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------- plan

/** Resolve people and audience and build the request. Reads only. */
export async function planShoutout(
  client: WorkvivoClient,
  input: { to: string[]; message: string; audience?: 'everyone' | 'followers' | undefined; space_id?: number | undefined },
): Promise<ShoutoutPlan> {
  if (input.space_id !== undefined && input.audience !== undefined) {
    throw new McpToolError('Nothing was posted. A shout-out goes to one place: pass `space_id` or `audience`, not both.');
  }
  const type = input.space_id !== undefined ? 'spaces' : input.audience === 'followers' ? 'followers' : 'global';
  const user = await client.get<Rec>('user');
  const giverId = person(user).id;
  if (typeof giverId !== 'number') throw new McpToolError('Workvivo did not say who is signed in, so nothing was posted.');
  if (type === 'global' && user.can_post_globally === false) {
    throw new McpToolError(
      `Nothing was posted. Your Workvivo account can't post to everyone, so a shout-out needs a space or your followers.${await openSpaces(client)}`,
      { hint: 'Ask the user where to post, then pass a space\'s id as `space_id`, or `audience: "followers"`.' },
    );
  }
  const audience =
    input.space_id !== undefined
      ? await spaceAudience(client, input.space_id)
      : type === 'followers'
        ? await followersAudience(client, giverId)
        : { visibleTo: 'Everyone in the organization', needsApproval: false };
  const to = await resolveRecipients(client, input.to);
  return {
    giverId,
    to,
    message: input.message,
    ...audience,
    // The composer's whole form at its defaults, so nothing is left for the server to guess.
    body: {
      text: input.message,
      audience: {
        type,
        teams: [],
        spaces: input.space_id === undefined ? [] : [{ id: input.space_id }],
      },
      kudos_recipients: to.map((r) => ({ type: 'person', id: r.id })),
      goal: null,
      images: [],
      video: null,
      link: null,
      poll: null,
      attachments: [],
      publish_at: null,
      social_sharing: { enabled: false, default_text: '', everyonesocial_link: '' },
      acknowledgement: { enabled: false, button_labels_key: null },
      draft_post: { status: 'publish', item: {} },
      campaigns: null,
      classifications: [],
      disable_comments: false,
    },
  };
}

// ---------------------------------------------------------------- send

const idOf = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/** Is `k` a shout-out from this giver to everyone in the plan? */
function isFromPlan(k: unknown, plan: ShoutoutPlan): k is Rec {
  if (!isRecord(k)) return false;
  const giver = idOf(k.user_id) ?? (isRecord(k.giver) ? idOf(k.giver.id) : undefined);
  const thanked = new Set(asArray(k.user_mentions).map((m) => (isRecord(m) && isRecord(m.user) ? idOf(m.user.id) : undefined)));
  return giver === plan.giverId && plan.to.every((r) => thanked.has(r.id));
}

const squash = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

const recentKudos = async (client: WorkvivoClient): Promise<Rec[]> =>
  asArray((await client.get<Rec>('kudos', { page: 1 }))?.data).filter(isRecord);

const highestId = (rows: Rec[]): number => Math.max(0, ...rows.map((k) => idOf(k.id) ?? 0));

/** The planned shout-out among the recent ones: newer than `after`, same giver, people and text. */
async function findPosted(client: WorkvivoClient, plan: ShoutoutPlan, after: number): Promise<Rec | undefined> {
  return (await recentKudos(client)).find(
    (k) =>
      (idOf(k.id) ?? 0) > after &&
      isFromPlan(k, plan) &&
      squash(asString(k.original_text) ?? asString(k.text)) === squash(plan.message),
  );
}

function posted(client: WorkvivoClient, k: Rec): Rec {
  const { url, ...rest } = post(k, 'kudos');
  return {
    status: 'posted',
    verified: true,
    ...rest,
    ...(typeof url === 'string' ? { url: new URL(url, `${client.origin}/`).href } : {}),
  };
}

/** Post the plan — one request, never repeated — and read the result back. */
export async function sendShoutout(client: WorkvivoClient, plan: ShoutoutPlan): Promise<Rec> {
  // Taken first, so an earlier identical shout-out can't be mistaken for this one.
  const before = highestId(await recentKudos(client));
  refuseIfWriteCancelled();
  let res: unknown;
  try {
    res = await client.postOnce('posts', plan.body);
  } catch (e) {
    if (!(e instanceof WorkvivoWriteUnknownError)) throw e;
    const found = await findPosted(client, plan, before).catch(() => undefined);
    if (found) return posted(client, found);
    throw new McpToolError(`${e.message} It was sent once and is not among the most recent shout-outs yet.`, {
      kind: 'unknown',
      cause: e,
      hint: 'Do not post it again yet: check workvivo_list_shoutouts first, and ask the user before another try.',
    });
  }
  // From here on it is posted: a failed read-back must never look like a failed post.
  const data = isRecord(res) && isRecord(res.data) ? res.data : isRecord(res) ? res : {};
  const id = idOf(data.id);
  let why = 'Workvivo accepted it, but it could not be found afterwards';
  try {
    if (id !== undefined) {
      const k = await client.get(`kudos/${id}`).catch((e: unknown) => {
        why = `Workvivo accepted it, but reading it back failed (${messageOf(e)})`;
      });
      if (isFromPlan(k, plan)) return posted(client, k);
    }
    const found = await findPosted(client, plan, before);
    if (found) return posted(client, found);
  } catch (e) {
    why = `Workvivo accepted it, but reading it back failed (${messageOf(e)})`;
  }
  return {
    status: 'posted',
    verified: false,
    ...(id !== undefined ? { id } : {}),
    to: plan.to.map((r) => r.name),
    note:
      `${why}. Do not post it again: check workvivo_list_shoutouts.` +
      `${plan.needsApproval ? ' It may be waiting for the space\'s moderators.' : ''}`,
  };
}
