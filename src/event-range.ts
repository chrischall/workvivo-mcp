import { asArray, BRIEF_NONE, briefDate, briefNote, briefResult, inBriefWindow, isRecord, NO_DATE, todayIso } from '@chrischall/mcp-utils';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { WorkvivoApiError } from './client.js';
import { event, nextPage } from './project.js';
import { WV_WHO_WROTE } from './view.js';

/**
 * A date range over Workvivo's event lists. Neither list endpoint has a known
 * date parameter (docs/WORKVIVO-API.md), and their order is not documented, so
 * the range is applied here: every page is read, up to {@link MAX_RANGE_PAGES},
 * and each event is judged by its start date — the date its brief line prints.
 */

/** Inclusive `YYYY-MM-DD` days in the user's zone; an omitted end is open. */
export interface EventRange {
  start?: string | undefined;
  end?: string | undefined;
}

/** Pages one ranged call reads (5 events each) before it stops and says so. */
export const MAX_RANGE_PAGES = 10;

export interface RangedEvents {
  /** Workvivo's own records, in the order sent. */
  events: unknown[];
  /** What the range left out, or could not check, one sentence each. */
  notes: string[];
  /** Where to carry on, when the page cap was reached. */
  next_page?: number;
}

const count = (n: number) => `${n} event${n === 1 ? '' : 's'}`;

/** Whether an event that began before `start` is still running on that day (ending exactly as it opens is not). */
function runsInto(ends: unknown, start: string): boolean {
  const at = typeof ends === 'string' ? Date.parse(ends) : NaN;
  return !Number.isNaN(at) && briefDate(new Date(at - 1)) >= start;
}

/** Read the list from `firstPage` on and keep the events that start in `range`. */
export async function eventsInRange(
  getPage: (page: number) => Promise<unknown>,
  { start, end }: EventRange,
  firstPage = 1,
): Promise<RangedEvents> {
  if (start && end && start > end) throw new WorkvivoApiError('start must not be after end.', 400);

  const events: unknown[] = [];
  let undated = 0;
  let running = 0;
  let page = firstPage;
  let next: number | undefined;
  for (let read = 1; ; read++) {
    const data = await getPage(page);
    if (!Array.isArray(data) && !(isRecord(data) && Array.isArray(data.data))) {
      throw new WorkvivoApiError('Workvivo did not answer with a list of events, so the range could not be checked.', 502);
    }
    for (const e of Array.isArray(data) ? data : asArray(data.data)) {
      const { starts, ends } = event(e);
      const date = briefDate(starts);
      if (inBriefWindow(date, start, end)) events.push(e);
      else if (date === NO_DATE) undated++;
      else if (start && date < start && runsInto(ends, start)) running++;
    }
    next = isRecord(data) ? nextPage(data) : undefined;
    if (next === undefined || next <= page) {
      next = undefined;
      break;
    }
    if (read === MAX_RANGE_PAGES) break;
    page = next;
  }

  const notes: string[] = [];
  if (undated) notes.push(`${count(undated)} with no readable date left out of this range`);
  if (running) {
    notes.push(`${count(running)} that began before ${start} ${running === 1 ? 'is' : 'are'} still running in this range`);
  }
  if (end && end < todayIso()) notes.push('Workvivo lists upcoming events, so past ones may be missing');
  if (next !== undefined) {
    notes.push(`only pages ${firstPage}-${page} of events were checked; pass page ${next} for later ones`);
  }
  return { events, notes, ...(next !== undefined ? { next_page: next } : {}) };
}

/** The brief rung of a ranged read: its lines, then its notes; `-- none` only when every page was read. */
export function briefRange({ events, notes, next_page }: RangedEvents, line: (e: unknown) => string): CallToolResult {
  const more = next_page !== undefined;
  const lines = events.length > 0 || more ? events.map(line) : [BRIEF_NONE];
  return briefResult([...lines, ...notes.map((n) => briefNote(n))], { more, whoWrote: WV_WHO_WROTE });
}
