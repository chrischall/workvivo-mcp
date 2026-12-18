import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { textOf } from '@chrischall/mcp-utils/test';
import { MAX_RANGE_PAGES } from '../src/event-range.js';
import { harnessFor, payload } from './helpers.js';
import * as fx from './fixtures.js';

/** `start` / `end` on workvivo_list_events: inclusive days in the user's zone, by start date. */

const LIST = '/api/events/listings';
const nextUrl = (page: number) => `https://acme.workvivo.us${LIST}?page=${page}`;
const ev = (id: number, starts: string | undefined, over: Record<string, unknown> = {}) => ({
  id,
  title: `Event ${id}`,
  ...(starts ? { scheduled_at_utc: starts } : {}),
  is_going: true,
  ...over,
});

let b: Awaited<ReturnType<typeof harnessFor>> | undefined;
beforeEach(() => {
  vi.stubEnv('MCP_USER_TZ', 'UTC');
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-09T12:00:00Z') });
});
afterEach(async () => {
  await b?.harness.close();
  b = undefined;
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function list(routes: Record<string, unknown>, args: Record<string, unknown>) {
  await b?.harness.close();
  b = await harnessFor(routes);
  const result = await b.harness.client.callTool({ name: 'workvivo_list_events', arguments: args });
  return { result, paths: b.transport.apiCalls.map((c) => c.path) };
}
const brief = async (routes: Record<string, unknown>, args: Record<string, unknown>) => {
  const { result, paths } = await list(routes, { view: 'brief', ...args });
  return { lines: payload(result).data as string[], paths };
};

const WEEK = { start: '2026-11-10', end: '2026-11-12' };
const onePage = {
  total: 5,
  data: [
    ev(1, '2026-11-09T23:59:59Z'),
    ev(2, '2026-11-10T00:00:00Z'),
    ev(3, '2026-11-11T15:00:00Z', { is_going: false }),
    ev(4, '2026-11-12T23:59:59Z'),
    ev(5, '2026-11-13T00:00:00Z'),
  ],
  next_page_url: null,
};

describe('brief', () => {
  it('keeps only events starting in the range, both ends inclusive, with no partial note when all was read', async () => {
    const { lines, paths } = await brief({ [LIST]: onePage }, WEEK);
    expect(lines).toEqual([
      'Event 2 — 2026-11-10 — going',
      'Event 3 — 2026-11-11 — not going',
      'Event 4 — 2026-11-12 — going',
    ]);
    // The range is applied here: Workvivo is sent no date parameter.
    expect(paths).toEqual([`${LIST}?page=1`]);
  });

  it('leaves an omitted end open', async () => {
    expect((await brief({ [LIST]: onePage }, { start: '2026-11-12' })).lines).toEqual([
      'Event 4 — 2026-11-12 — going',
      'Event 5 — 2026-11-13 — going',
    ]);
    expect((await brief({ [LIST]: onePage }, { end: '2026-11-10' })).lines).toEqual([
      'Event 1 — 2026-11-09 — going',
      'Event 2 — 2026-11-10 — going',
    ]);
  });

  it("uses the user's calendar day, the one the line prints", async () => {
    vi.stubEnv('MCP_USER_TZ', 'America/New_York');
    const page = { data: [ev(1, '2026-11-12T02:00:00Z')], next_page_url: null };
    expect((await brief({ [LIST]: page }, { start: '2026-11-11', end: '2026-11-11' })).lines).toEqual([
      'Event 1 — 2026-11-11 — going',
    ]);
    expect((await brief({ [LIST]: page }, { start: '2026-11-12', end: '2026-11-12' })).lines).toEqual(['-- none']);
  });

  it('reads every page, for a space too, without assuming an order', async () => {
    const path = '/api/spaces/30/events';
    const { lines, paths } = await brief(
      {
        [`${path}?page=1`]: { data: [ev(1, '2026-12-01T10:00:00Z')], links: { next: `https://acme.workvivo.us${path}?page=2` } },
        [`${path}?page=2`]: { data: [ev(2, '2026-11-11T10:00:00Z')], next_page_url: null },
      },
      { ...WEEK, space_id: 30 },
    );
    expect(paths).toEqual([`${path}?page=1`, `${path}?page=2`]);
    expect(lines).toEqual(['Event 2 — 2026-11-11 — going']);
  });

  it('counts undated events, and earlier ones still running, in a note each', async () => {
    const { lines } = await brief(
      {
        [LIST]: {
          data: [
            ev(1, undefined),
            ev(2, 'some day'),
            ev(3, '2026-11-08T09:00:00Z', { ends_at_utc: '2026-11-10T17:00:00Z' }),
            // Ends as the range opens: not running in it.
            ev(4, '2026-11-09T22:00:00Z', { ends_at_utc: '2026-11-10T00:00:00Z' }),
          ],
          next_page_url: null,
        },
      },
      WEEK,
    );
    expect(lines).toEqual([
      '-- none',
      '-- 2 events with no readable date left out of this range',
      '-- 1 event that began before 2026-11-10 is still running in this range',
    ]);
  });

  it('stops at the page cap and says so, never claiming there is nothing', async () => {
    const endless = (init: { path: string }) => {
      const page = Number(/page=(\d+)/.exec(init.path)![1]);
      return { data: [ev(page, '2027-01-01T10:00:00Z')], next_page_url: nextUrl(page + 1) };
    };
    const { lines, paths } = await brief({ [LIST]: endless }, { ...WEEK, page: 3 });
    expect(paths).toHaveLength(MAX_RANGE_PAGES);
    expect(paths[0]).toBe(`${LIST}?page=3`);
    const next = 3 + MAX_RANGE_PAGES;
    expect(lines).toEqual([`-- only pages 3-${next - 1} of events were checked; pass page ${next} for later ones`, '-- more']);
  });

  it('says a range wholly in the past may be missing events: the list is of upcoming ones', async () => {
    const { lines } = await brief({ [LIST]: { data: [], next_page_url: null } }, { end: '2026-11-08' });
    expect(lines).toEqual(['-- none', '-- Workvivo lists upcoming events, so past ones may be missing']);
    expect((await brief({ [LIST]: { data: [], next_page_url: null } }, { end: '2026-11-09' })).lines).toEqual(['-- none']);
  });
});

describe('compact and full', () => {
  it('honour the range and carry the same notes', async () => {
    const page = { ...onePage, data: [...onePage.data, ev(6, undefined), { ...fx.event }] };
    const compact = payload((await list({ [LIST]: page }, WEEK)).result) as { items: Array<{ id: number }>; notes: string[] };
    expect(compact.items.map((e) => e.id)).toEqual([2, 3, 4, 8001]);
    expect(compact.notes).toEqual(['1 event with no readable date left out of this range']);

    const { result } = await list({ [LIST]: page }, { ...WEEK, view: 'full' });
    const full = payload(result) as { data: Array<Record<string, unknown>>; notes: string[] };
    expect(full.data.map((e) => e.id)).toEqual([2, 3, 4, 8001]);
    expect(full.data[3]).toHaveProperty('scheduled_at');
    expect(full.notes).toEqual(compact.notes);
    expect(textOf(result)).not.toContain('hunter2-synthetic');
  });

  it('hand back next_page at the page cap', async () => {
    const endless = (init: { path: string }) => {
      const page = Number(/page=(\d+)/.exec(init.path)![1]);
      return { data: [ev(page, '2026-11-11T10:00:00Z')], next_page_url: nextUrl(page + 1) };
    };
    const p = payload((await list({ [LIST]: endless }, WEEK)).result) as { items: unknown[]; next_page: number };
    expect(p.items).toHaveLength(MAX_RANGE_PAGES);
    expect(p.next_page).toBe(MAX_RANGE_PAGES + 1);
  });
});

describe('arguments', () => {
  it('without dates reads one page, exactly as sent, undated items and all', async () => {
    const page = { data: [ev(1, '2020-01-01T00:00:00Z'), ev(2, undefined)], next_page_url: nextUrl(2) };
    const { lines, paths } = await brief({ [LIST]: page }, {});
    expect(paths).toEqual([`${LIST}?page=1`]);
    expect(lines).toEqual(['Event 1 — 2020-01-01 — going', 'Event 2 — no date — going', '-- more']);
    const compact = payload((await list({ [LIST]: page }, {})).result);
    expect(compact).toMatchObject({ next_page: 2 });
    expect(compact).not.toHaveProperty('notes');
  });

  it('refuses a malformed date and a start after the end, before any request', async () => {
    for (const args of [{ start: '11/10/2026' }, { start: '2026-11-12', end: '2026-11-10' }]) {
      const { result, paths } = await list({ [LIST]: onePage }, args);
      expect((result as { isError?: boolean }).isError).toBe(true);
      expect(paths).toEqual([]);
    }
  });

  it('refuses an answer that is not a list rather than reporting an empty range', async () => {
    const { result } = await list({ [LIST]: { message: 'odd' } }, { ...WEEK, view: 'brief' });
    expect((result as { isError?: boolean }).isError).toBe(true);
  });
});
