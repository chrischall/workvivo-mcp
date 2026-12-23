import { callConfirmed, confirmPreview, ELICIT_ACCEPT, ELICIT_DECLINE, textOf, createTestHarness } from '@chrischall/mcp-utils/test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchInit } from '../src/transport.js';
import { ALL_REGISTRARS, SHELL, harnessFor, makeClient, payload } from './helpers.js';

/**
 * workvivo_give_shoutout, over the stub transport. Everyone and everything
 * here is invented. `world()` is a tiny Workvivo: a POST to /api/posts stores
 * the kudos, which the read-back and the recent list then serve.
 */
const TOOL = 'workvivo_give_shoutout';
const ME = { id: 100, full_name: 'Casey Sender', can_post_globally: true };
const ALICE = { id: 201, full_name: 'Alice Example', first_name: 'Alice', last_name: 'Example', job_title: 'Engineer' };
const BOB = { id: 202, full_name: 'Bob Sample', first_name: 'Bob', last_name: 'Sample', job_title: 'Analyst' };
const BOB2 = { id: 203, full_name: 'Bob Sampleton', first_name: 'Bob', last_name: 'Sampleton', job_title: 'Designer' };
const DANA1 = { id: 204, full_name: 'Dana Twin', first_name: 'Dana', last_name: 'Twin', job_title: 'Manager' };
const DANA2 = { id: 205, full_name: 'Dana Twin', first_name: 'Dana', last_name: 'Twin', job_title: 'Director' };
const GONE = { id: 206, full_name: 'Gail Gone', first_name: 'Gail', last_name: 'Gone', is_alumni: 1 };
const PEOPLE = [ALICE, BOB, BOB2, DANA1, DANA2, GONE];
const SPACE = { id: 30, name: 'Team Space', can_post: true, enable_feed: true, enable_post_approval: false, visibility: 'public', members_count: 12 };

type Rec = Record<string, unknown>;

function world(over: Record<string, unknown> = {}) {
  const kudos: Rec[] = [{ id: 6001, user_id: 999, text: 'Older', user_mentions: [{ user: BOB }] }];
  const store = (init: FetchInit): Rec => {
    const b = JSON.parse(init.body!) as { text: string; kudos_recipients: Array<{ id: number }> };
    const k = {
      id: 6002,
      user_id: ME.id,
      giver: ME,
      text: b.text,
      original_text: b.text,
      relative_permalink: 'comments/kudos/6002',
      user_mentions: b.kudos_recipients.map((r) => ({ user: PEOPLE.find((p) => p.id === r.id) })),
    };
    kudos.unshift(k);
    return k;
  };
  const routes: Record<string, unknown> = {
    '/api/user': ME,
    '/api/people': (init: FetchInit) => {
      const q = new URLSearchParams(init.path.split('?')[1]).get('query')!.toLowerCase();
      const words = q.split(/\s+/);
      return { data: PEOPLE.filter((p) => words.some((w) => p.full_name.toLowerCase().includes(w))), next_page_url: null };
    },
    ...Object.fromEntries(PEOPLE.map((p) => [`/api/people/${p.id}`, p])),
    '/api/spaces/30': SPACE,
    '/api/kudos': () => ({ data: kudos, next_page_url: null }),
    '/api/kudos/6002': () => kudos.find((k) => k.id === 6002) ?? { status: 404, body: '{}' },
    '/api/posts': (init: FetchInit) => ({ data: { id: store(init).id } }),
    ...over,
  };
  return { routes, store, kudos };
}

let h: Awaited<ReturnType<typeof harnessFor>> | undefined;
afterEach(async () => {
  await h?.harness.close();
  h = undefined;
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
const start = async (routes: Record<string, unknown>) => (h = await harnessFor(routes));
const posts = () => h!.transport.apiCalls.filter((c) => c.method === 'POST');
const sent = (i = 0) => JSON.parse(posts()[i]!.body!) as Rec;
const dataOf = (r: unknown): Rec => {
  const p = payload(r);
  return (p.data ?? p) as Rec;
};
const ARGS = { to: ['Alice Example', '202'], message: '**Thank you** both!' };

describe('preview', () => {
  it('shows names with job titles, the exact text and who will see it, and posts nothing', async () => {
    await start(world().routes);
    const p = await confirmPreview(h!.harness, TOOL, ARGS);
    const shown = JSON.stringify(p.preview);
    for (const s of ['Alice Example', 'Engineer', 'Bob Sample', 'Analyst', '**Thank you** both!', 'Everyone']) expect(shown).toContain(s);
    expect(posts()).toEqual([]);
  });

  it('names the space, and says when a post there waits for approval', async () => {
    await start(world({ '/api/spaces/30': { ...SPACE, enable_post_approval: true } }).routes);
    const shown = JSON.stringify((await confirmPreview(h!.harness, TOOL, { ...ARGS, space_id: 30 })).preview);
    expect(shown).toContain('Team Space');
    expect(shown).toMatch(/approv/i);
    expect(posts()).toEqual([]);
  });
});

describe('to followers', () => {
  const FOLLOWERS = { ...ARGS, audience: 'followers' };
  const withFollowers = (n: unknown) => world({ '/api/user': { ...ME, can_post_globally: false }, '/api/people/100': { ...ME, followers_count: n } }).routes;

  it('previews how many people follow the user, and needs no right to post to everyone', async () => {
    await start(withFollowers('7'));
    const shown = JSON.stringify((await confirmPreview(h!.harness, TOOL, FOLLOWERS)).preview);
    expect(shown).toContain('Your followers (7 people)');
    expect(shown).not.toContain('Everyone');
    expect(posts()).toEqual([]);
  });

  it('warns when nobody follows the user', async () => {
    await start(withFollowers('0'));
    expect(JSON.stringify((await confirmPreview(h!.harness, TOOL, FOLLOWERS)).preview)).toMatch(/nobody follows you/i);
  });

  it('claims no count when Workvivo gives none', async () => {
    await start(withFollowers(undefined));
    const shown = JSON.stringify((await confirmPreview(h!.harness, TOOL, FOLLOWERS)).preview);
    expect(shown).toContain('Your followers');
    expect(shown).not.toMatch(/nobody|\d+ (people|person)/i);
  });

  it('sends the followers audience and reads the shout-out back', async () => {
    await start(withFollowers('7'));
    const r = await callConfirmed(h!.harness, TOOL, FOLLOWERS);
    expect(posts()).toHaveLength(1);
    expect(sent().audience).toEqual({ type: 'followers', teams: [], spaces: [] });
    expect(dataOf(r)).toMatchObject({ status: 'posted', verified: true, id: 6002 });
  });

  it('refuses a space and an audience together, and a token given for another audience', async () => {
    await start(world({ '/api/people/100': { ...ME, followers_count: '7' } }).routes);
    const call = (args: Rec) => h!.harness.client.callTool({ name: TOOL, arguments: args });
    const both = await call({ ...FOLLOWERS, space_id: 30 });
    expect(both.isError).toBe(true);
    expect(textOf(both as never)).toContain('space_id');
    const { confirmToken } = await confirmPreview(h!.harness, TOOL, FOLLOWERS);
    expect(textOf((await call({ ...ARGS, confirmToken })) as never)).toContain('DRAFT_CHANGED');
    expect(posts()).toEqual([]);
  });
});

describe('confirming', () => {
  it('posts once, with the web form\'s body, then reads the shout-out back', async () => {
    await start(world().routes);
    const r = await callConfirmed(h!.harness, TOOL, ARGS);
    expect(posts()).toHaveLength(1);
    expect(posts()[0]).toMatchObject({ path: '/api/posts', retryOnTimeout: false });
    expect(sent()).toMatchObject({
      text: '**Thank you** both!',
      audience: { type: 'global', teams: [], spaces: [] },
      kudos_recipients: [{ type: 'person', id: 201 }, { type: 'person', id: 202 }],
      draft_post: { status: 'publish', item: {} },
      publish_at: null,
    });
    expect(dataOf(r)).toMatchObject({
      status: 'posted',
      verified: true,
      id: 6002,
      url: 'https://acme.workvivo.us/comments/kudos/6002',
      to: ['Alice Example', 'Bob Sample'],
    });
  });

  it('sends a space audience by id only', async () => {
    await start(world().routes);
    await callConfirmed(h!.harness, TOOL, { ...ARGS, space_id: 30 });
    expect(sent().audience).toEqual({ type: 'spaces', teams: [], spaces: [{ id: 30 }] });
  });

  it('names one person once, however they were given', async () => {
    await start(world().routes);
    await callConfirmed(h!.harness, TOOL, { ...ARGS, to: ['Alice Example', '201', 'example, alice'] });
    expect(sent().kudos_recipients).toEqual([{ type: 'person', id: 201 }]);
  });

  it('refuses a made-up token, a token for another message, and a reused one', async () => {
    await start(world().routes);
    const call = (args: Rec) => h!.harness.client.callTool({ name: TOOL, arguments: args });
    await call({ ...ARGS, confirmToken: 'made-up' });
    expect(posts()).toEqual([]);
    const { confirmToken } = await confirmPreview(h!.harness, TOOL, ARGS);
    expect(textOf((await call({ ...ARGS, message: 'Changed', confirmToken })) as never)).toContain('DRAFT_CHANGED');
    expect(textOf((await call({ ...ARGS, to: ['Alice Example'], confirmToken })) as never)).toContain('DRAFT_CHANGED');
    expect(textOf((await call({ ...ARGS, space_id: 30, confirmToken })) as never)).toContain('DRAFT_CHANGED');
    expect(posts()).toEqual([]);
    const fresh = await confirmPreview(h!.harness, TOOL, ARGS);
    await call({ ...ARGS, confirmToken: fresh.confirmToken });
    expect(posts()).toHaveLength(1);
    await call({ ...ARGS, confirmToken: fresh.confirmToken });
    expect(posts()).toHaveLength(1);
  });

  it('refuses an expired token', async () => {
    await start(world().routes);
    const { confirmToken } = await confirmPreview(h!.harness, TOOL, ARGS);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 7 * 24 * 3_600_000 });
    const r = await h!.harness.client.callTool({ name: TOOL, arguments: { ...ARGS, confirmToken } });
    expect(textOf(r as never)).toContain('TOKEN_EXPIRED');
    expect(posts()).toEqual([]);
  });

  it('on a client that can be prompted: accept posts, decline does not', async () => {
    for (const [opts, n] of [[ELICIT_DECLINE, 0], [ELICIT_ACCEPT, 1]] as const) {
      const { transport, client } = makeClient(world().routes);
      const harness = await createTestHarness((s) => ALL_REGISTRARS.forEach((r) => r(s, client)), opts);
      try {
        await harness.client.callTool({ name: TOOL, arguments: ARGS });
        expect(transport.apiCalls.filter((c) => c.method === 'POST')).toHaveLength(n);
      } finally {
        await harness.close();
      }
    }
  });
});

describe('who and where', () => {
  const refused = async (args: Rec, routes = world().routes) => {
    await start(routes);
    const r = await h!.harness.client.callTool({ name: TOOL, arguments: { message: 'Thanks', ...args } });
    expect(r.isError).toBe(true);
    expect(posts()).toEqual([]);
    return textOf(r as never);
  };

  it('stops on a name that fits several people, listing them', async () => {
    const t = await refused({ to: ['Alice Example', 'Bob'] });
    expect(t).toContain('Bob Sample');
    expect(t).toContain('Bob Sampleton');
    expect(t).toContain('202');
    expect(t).toContain('Analyst');
  });

  it('stops on two people with the very same name', async () => {
    const t = await refused({ to: ['Dana Twin'] });
    expect(t).toContain('204');
    expect(t).toContain('205');
  });

  it('stops on a name nobody has, even when the search returns someone', async () => {
    expect(await refused({ to: ['Alice Nobody'] })).toMatch(/no one|nobody/i);
    await h!.harness.close();
    expect(await refused({ to: ['Zed Zilch'] })).toMatch(/no one|nobody/i);
  });

  it('does not thank a former colleague', async () => {
    await refused({ to: ['Gail Gone'] });
    await h!.harness.close();
    expect(await refused({ to: ['206'] })).toMatch(/no longer/i);
  });

  it('looks past the first page before calling a name unique', async () => {
    const t = await refused(
      { to: ['Dana Twin'] },
      world({
        '/api/people': (init: FetchInit) =>
          /page=2/.test(init.path)
            ? { data: [DANA2], next_page_url: null }
            : { data: [DANA1], next_page_url: 'https://acme.workvivo.us/api/people?page=2' },
      }).routes,
    );
    expect(t).toContain('205');
  });

  it('asks for a space when the account cannot post to everyone, naming open ones', async () => {
    const t = await refused(
      { to: ['201'] },
      world({
        '/api/user': { ...ME, can_post_globally: false },
        '/api/spaces': { data: [{ id: 30, name: 'Team Space', read_only: 0 }, { id: 31, name: 'Announcements', read_only: 1 }] },
      }).routes,
    );
    expect(t).toContain('space_id');
    expect(t).toContain('followers');
    expect(t).toContain('Team Space');
    expect(t).not.toContain('Announcements');
  });

  it('refuses a space the user cannot post in', async () => {
    expect(await refused({ to: ['201'], space_id: 30 }, world({ '/api/spaces/30': { ...SPACE, can_post: false } }).routes)).toContain('Team Space');
  });

  it('rejects an empty message or no recipients', async () => {
    await start(world().routes);
    for (const args of [{ to: ['201'], message: '   ' }, { to: [], message: 'Hi' }, { message: 'Hi' }]) {
      const r = await h!.harness.client.callTool({ name: TOOL, arguments: args });
      expect(r.isError).toBe(true);
    }
    expect(posts()).toEqual([]);
  });
});

describe('when the POST does not answer cleanly', () => {
  it('a timeout is never re-sent; the result is unknown and says to check first', async () => {
    await start(world({ '/api/posts': () => { throw new Error('bridge timeout after 30000 ms'); } }).routes);
    const r = await callConfirmed(h!.harness, TOOL, ARGS);
    expect(posts()).toHaveLength(1);
    expect(r.isError).toBe(true);
    const t = textOf(r);
    expect(t).toMatch(/unknown/i);
    expect(t).toContain('workvivo_list_shoutouts');
  });

  it('a timeout whose shout-out did land is found among the recent ones', async () => {
    const w = world();
    w.routes['/api/posts'] = (init: FetchInit) => { w.store(init); throw new Error('bridge timeout after 30000 ms'); };
    await start(w.routes);
    const r = await callConfirmed(h!.harness, TOOL, ARGS);
    expect(posts()).toHaveLength(1);
    expect(dataOf(r)).toMatchObject({ status: 'posted', verified: true, id: 6002 });
  });

  it('an identical OLDER shout-out does not pass for the new one', async () => {
    const w = world({ '/api/posts': () => { throw new Error('bridge timeout'); } });
    w.kudos.unshift({ id: 6001, user_id: ME.id, text: ARGS.message, user_mentions: [{ user: ALICE }, { user: BOB }] });
    await start(w.routes);
    expect(textOf(await callConfirmed(h!.harness, TOOL, ARGS))).toMatch(/unknown/i);
  });

  it('a 5xx is unknown too, not a clean failure', async () => {
    await start(world({ '/api/posts': { status: 502, body: 'bad gateway' } }).routes);
    expect(textOf(await callConfirmed(h!.harness, TOOL, ARGS))).toMatch(/unknown/i);
    expect(posts()).toHaveLength(1);
  });

  it('a 2xx with a body that is not JSON is unknown, never a plain failure', async () => {
    await start(world({ '/api/posts': { status: 200, body: '<html>ok</html>' } }).routes);
    const t = textOf(await callConfirmed(h!.harness, TOOL, ARGS));
    expect(posts()).toHaveLength(1);
    expect(t).toMatch(/unknown/i);
    expect(t).toContain('workvivo_list_shoutouts');
  });

  it('a 2xx with a body that is not JSON whose shout-out did land is found', async () => {
    const w = world();
    w.routes['/api/posts'] = (init: FetchInit) => { w.store(init); return { status: 200, body: '<html>ok</html>' }; };
    await start(w.routes);
    const r = await callConfirmed(h!.harness, TOOL, ARGS);
    expect(posts()).toHaveLength(1);
    expect(dataOf(r)).toMatchObject({ status: 'posted', verified: true, id: 6002 });
  });

  it.each([401, 419])('a %i on the POST is reported as not posted, and not re-sent', async (status) => {
    await start(world({ '/api/posts': { status, body: '{"message":"x"}' } }).routes);
    const t = textOf(await callConfirmed(h!.harness, TOOL, ARGS));
    expect(posts()).toHaveLength(1);
    expect(t).toMatch(/not posted/i);
  });

  it('a 422 surfaces Workvivo\'s own reason', async () => {
    await start(world({ '/api/posts': { status: 422, body: '{"message":"The audience is invalid."}' } }).routes);
    expect(textOf(await callConfirmed(h!.harness, TOOL, ARGS))).toContain('The audience is invalid.');
    expect(posts()).toHaveLength(1);
  });

  it('a stale session on the reads before it still recovers, and the POST uses the fresh token', async () => {
    let shells = 0;
    let users = 0;
    await start(
      world({
        '/': () => ({ body: SHELL.replace('csrf-token-synthetic', `token-${++shells}`) }),
        '/api/user': () => (++users === 1 ? { status: 419, body: '' } : { body: JSON.stringify(ME) }),
      }).routes,
    );
    await callConfirmed(h!.harness, TOOL, ARGS);
    expect(posts()).toHaveLength(1);
    expect(posts()[0]!.headers?.['X-CSRF-Token']).toBe('token-2');
  });
});

describe('read-back', () => {
  it('says posted but unverified when the shout-out cannot be read back', async () => {
    await start(world({ '/api/kudos/6002': { status: 404, body: '{}' }, '/api/kudos': { data: [], next_page_url: null } }).routes);
    const d = dataOf(await callConfirmed(h!.harness, TOOL, ARGS));
    expect(d).toMatchObject({ status: 'posted', verified: false, id: 6002 });
    expect(String(d.note)).toMatch(/do not post it again/i);
  });

  it('does not report someone else\'s shout-out as this one', async () => {
    await start(world({ '/api/kudos/6002': { id: 6002, user_id: 999, text: 'Not mine', user_mentions: [] }, '/api/kudos': { data: [], next_page_url: null } }).routes);
    expect(dataOf(await callConfirmed(h!.harness, TOOL, ARGS))).toMatchObject({ verified: false });
  });
});
