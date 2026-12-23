import { expectCanonicalReadContract, expectMintHintContract, mintHintReport, type ListedTool } from '@chrischall/mcp-utils/test';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bundleTools } from './bundle-tools.js';
import { harnessFor, payload } from './helpers.js';
import * as fx from './fixtures.js';

/**
 * Context-group hints (`_meta.mint`, mcp-host's context-groups contract),
 * read off the built bundle's `tools/list` — what a host sees. Group: `work`.
 * The contract rules are the fleet kit's; the intent table is this repo's.
 */

/** The intent every tool declares — this table is the assertion. */
const EXPECTED_INTENT: Record<string, string> = {
  workvivo_get_feed: 'whats-new',
  workvivo_list_news: 'whats-new',
  workvivo_get_article: 'lookup',
  workvivo_get_post: 'lookup',
  workvivo_list_shoutouts: 'whats-new',
  workvivo_give_shoutout: 'send',
  workvivo_get_comments: 'lookup',
  workvivo_list_events: 'whats-on',
  workvivo_get_event: 'lookup',
  workvivo_search_people: 'lookup',
  workvivo_get_person: 'lookup',
  workvivo_get_me: 'lookup',
  workvivo_get_my_team: 'lookup',
  workvivo_list_spaces: 'lookup',
  workvivo_get_space: 'lookup',
  workvivo_list_notifications: 'whats-new',
  workvivo_search: 'lookup',
  workvivo_get_question: 'lookup',
  workvivo_list_pages: 'lookup',
  workvivo_get_page: 'lookup',
  workvivo_get_document: 'other',
  workvivo_digest_space: 'lookup',
  workvivo_api_get: 'other',
};

let tools: ListedTool[];
beforeAll(async () => {
  tools = await bundleTools();
}, 180_000);

const byIntent = (table: Record<string, string>): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  for (const [name, intent] of Object.entries(table)) (out[intent] ??= []).push(name);
  for (const names of Object.values(out)) names.sort();
  return out;
};

describe('_meta.mint on tools/list', () => {
  it('meets the host contract: domain work, a hint on every tool but the healthcheck', () => {
    expectMintHintContract(tools, { prefix: 'workvivo', domain: 'work' });
    expect(tools.find((t) => t.name === 'workvivo_healthcheck')?._meta?.mint).toBeUndefined();
  });

  it('declares the intent table', () => {
    const report = mintHintReport(tools, { prefix: 'workvivo' });
    const actual = Object.fromEntries(Object.entries(report.byIntent).map(([k, v]) => [k, [...v].sort()]));
    expect(actual).toEqual(byIntent(EXPECTED_INTENT));
  });

  it('marks exactly two canonical reads: notifications (whats-new) and events (whats-on), with no subject', () => {
    const canonical = mintHintReport(tools, { prefix: 'workvivo' }).canonical.sort();
    expect(canonical).toEqual(['workvivo_list_events', 'workvivo_list_notifications']);
    // Nothing in Workvivo answers "what's due"; no subject is listable (spaces
    // are not a person's subjects), so no canonical read names one.
    for (const name of canonical) expect(tools.find((t) => t.name === name)?._meta?.mint).not.toHaveProperty('subject');
  });

  it('records whether each canonical read is ranged or standing (and offers view: brief)', () => {
    expectCanonicalReadContract(tools, {
      // What's on: answers only for the days asked about, by start date.
      workvivo_list_events: 'ranged',
      // What's new: the latest notifications, read or unread, whatever the window.
      workvivo_list_notifications: 'standing',
    });
    expect(tools.find((t) => t.name === 'workvivo_list_events')?._meta?.mint).toMatchObject({
      when: { start: 'start', end: 'end' },
    });
  });
});

describe('view: brief', () => {
  let b: Awaited<ReturnType<typeof harnessFor>> | undefined;
  // The date slot is the calendar date in the user's zone (MCP_USER_TZ);
  // pin it so the expectations do not depend on the machine's zone.
  const savedTz = process.env.MCP_USER_TZ;
  beforeEach(() => {
    process.env.MCP_USER_TZ = 'UTC';
  });
  afterEach(async () => {
    await b?.harness.close();
    b = undefined;
    if (savedTz === undefined) delete process.env.MCP_USER_TZ;
    else process.env.MCP_USER_TZ = savedTz;
  });
  const call = async (routes: Record<string, unknown>, name: string, args: Record<string, unknown> = {}) => {
    b = await harnessFor(routes);
    const result = await b.harness.client.callTool({ name, arguments: { view: 'brief', ...args } });
    return { result, transport: b.transport };
  };
  const linesOf = (result: unknown): string[] => {
    const p = payload(result);
    expect(p.untrusted_content).toBe(true);
    expect(String(p.note)).toMatch(/other Workvivo users/);
    expect(Array.isArray(p.data)).toBe(true);
    return p.data as string[];
  };
  const LINE = /^.+ — (\d{4}-\d{2}-\d{2}|no date) — .+$/;

  it('notifications: one line per item inside the untrusted envelope, read state as status', async () => {
    const page = {
      current_page: 1,
      data: [
        ...fx.notifications.data,
        { id: 'b2', type: 'App\\Notifications\\MentionNotification', read_at: '2026-11-03 09:00:00', created_at: '2026-11-02 10:00:00', data: { id: 5001, type: 'update' } },
        { id: 'b3', read_at: null, data: { title: 'x'.repeat(300) } },
      ],
      next_page_url: null,
    };
    const { result, transport } = await call({ '/api/notifications': page }, 'workvivo_list_notifications');
    // Brief needs no unread-count call.
    expect(transport.apiCalls.map((c) => c.path)).toEqual(['/api/notifications?page=1']);
    const lines = linesOf(result);
    expect(lines).toEqual([
      'Quarterly update — 2026-11-03 — unread',
      'MentionNotification — 2026-11-02 — read',
      expect.stringMatching(/^x+… — no date — unread$/),
    ]);
    for (const l of lines) {
      expect(l.length).toBeLessThanOrEqual(120);
      expect(l).toMatch(LINE);
    }
  });

  it('notifications: "-- none" when empty, "-- more" when another page exists', async () => {
    let r = await call({ '/api/notifications': { data: [], next_page_url: null } }, 'workvivo_list_notifications');
    expect(linesOf(r.result)).toEqual(['-- none']);
    await b!.harness.close();
    r = await call(
      { '/api/notifications': { ...fx.notifications, next_page_url: 'https://acme.workvivo.us/api/notifications?page=2' } },
      'workvivo_list_notifications',
    );
    expect(linesOf(r.result)).toEqual(['Quarterly update — 2026-11-03 — unread', '-- more']);
  });

  it('events: one line per upcoming event with RSVP state; "-- N of M shown" when a total says so', async () => {
    const page = {
      current_page: 1,
      total: 5,
      data: [fx.event, { id: 8002, title: 'Office hours', scheduled_at_utc: '2026-11-12T15:00:00Z', is_going: false }, { id: 8003 }],
      next_page_url: 'https://acme.workvivo.us/api/events/listings?page=2',
    };
    const { result } = await call({ '/api/events/listings': page }, 'workvivo_list_events');
    expect(linesOf(result)).toEqual([
      'Town Hall — 2026-11-11 — going',
      'Office hours — 2026-11-12 — not going',
      'Event — no date — no rsvp',
      '-- 3 of 5 shown',
    ]);
  });

  it('events: "-- none" for a space with nothing upcoming', async () => {
    const { result } = await call({ '/api/spaces/30/events': { data: [] } }, 'workvivo_list_events', { space_id: 30 });
    expect(linesOf(result)).toEqual(['-- none']);
  });

  it('escapes a title that starts with "-- " or "\\" with one backslash, so it never reads as a note', async () => {
    const page = {
      data: [
        { id: 'e1', read_at: null, created_at: '2026-11-02 10:00:00', data: { title: '-- none' } },
        { id: 'e2', read_at: null, created_at: '2026-11-02 10:00:00', data: { title: '\\server\\share moved' } },
        { id: 'e3', read_at: null, created_at: '2026-11-02 10:00:00', data: { title: '--no space is fine' } },
      ],
      next_page_url: null,
    };
    const { result } = await call({ '/api/notifications': page }, 'workvivo_list_notifications');
    expect(linesOf(result)).toEqual([
      '\\-- none — 2026-11-02 — unread',
      '\\\\server\\share moved — 2026-11-02 — unread',
      '--no space is fine — 2026-11-02 — unread',
    ]);
  });

  it("dates are the user's calendar date, not the UTC one", async () => {
    process.env.MCP_USER_TZ = 'America/New_York';
    const page = { data: [{ id: 8010, title: 'Late call', scheduled_at_utc: '2026-11-12T02:00:00Z', is_going: true }], next_page_url: null };
    const { result } = await call({ '/api/events/listings': page }, 'workvivo_list_events');
    expect(linesOf(result)).toEqual(['Late call — 2026-11-11 — going']);
  });

  it('cuts each line to 120 chars as a WHOLE, title first; a date that is not one reads "no date"', async () => {
    const page = {
      data: [{ id: 8009, title: 'Long '.repeat(40), scheduled_at_utc: 'sometime '.repeat(20), is_going: true }],
      next_page_url: null,
    };
    const { result } = await call({ '/api/events/listings': page }, 'workvivo_list_events');
    const [l] = linesOf(result);
    expect(l.length).toBeLessThanOrEqual(120);
    expect(l.startsWith('Long')).toBe(true);
    expect(l).toMatch(/… — no date — going$/);
  });

  it('other rungs are unchanged (compact still the default)', async () => {
    b = await harnessFor({ '/api/events/listings': { data: [fx.event], next_page_url: null } });
    const result = await b.harness.client.callTool({ name: 'workvivo_list_events', arguments: {} });
    expect((payload(result) as { items: unknown[] }).items).toHaveLength(1);
  });
});
