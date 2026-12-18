import type { McpServer } from '@modelcontextprotocol/server';
import { asString, briefDate, briefLine, briefWindowParams, isRecord } from '@chrischall/mcp-utils';
import { z } from 'zod';
import type { WorkvivoClient } from '../client.js';
import { event, listOf } from '../project.js';
import { briefPage } from '../brief.js';
import { briefRange, eventsInRange, MAX_RANGE_PAGES } from '../event-range.js';
import { briefViewArg, respond, untrustedDescription, viewArg } from '../view.js';
import { LOOKUP, workMeta } from './hints.js';
import { idArg, pageArg, readAnnotations } from './common.js';

/** One event as a brief line: title, start date, RSVP state. */
function eventLine(e: unknown): string {
  const x = event(e);
  const status = x.is_going === true ? 'going' : x.is_going === false ? 'not going' : 'no rsvp';
  return briefLine({ title: asString(x.title), date: briefDate(x.starts), status }, { untitled: 'Event' });
}

export function registerEventTools(server: McpServer, client: WorkvivoClient): void {
  server.registerTool(
    'workvivo_list_events',
    {
      title: 'List upcoming Workvivo events',
      description: untrustedDescription(
        'List upcoming company events on Workvivo — town halls, office hours, webinars, social events — with ' +
          'start/end times in UTC, location or meeting link, whether you are going, and the hosting spaces. Pass ' +
          '`space_id` for one space\'s events, and `start` / `end` (YYYY-MM-DD, inclusive) for the events that start ' +
          `on those days: that reads up to ${MAX_RANGE_PAGES} pages, and notes say what was ` +
          'left out. Full details: workvivo_get_event. Read-only.',
      ),
      annotations: readAnnotations('List upcoming Workvivo events'),
      _meta: workMeta('whats-on', {
        canonical: true,
        when: { start: 'start', end: 'end' },
        aliases: ['company events', 'work events', 'town hall', 'all hands', 'webinar', 'office hours'],
      }),
      inputSchema: z.object({
        space_id: idArg('space').optional().describe('Only this space\'s events.'),
        ...briefWindowParams(),
        page: pageArg,
        view: briefViewArg(
          'id, title, UTC start/end, location, RSVP state, spaces and a short description per event',
          'going, not going or no rsvp, and its date is the start',
        ),
      }),
    },
    async ({ space_id, start, end, page, view }) => {
      const path = space_id !== undefined ? `spaces/${space_id}/events` : 'events/listings';
      const getPage = (p: number) => client.get(path, { page: p });
      const compact = listOf((e) => event(e));

      if (start !== undefined || end !== undefined) {
        const ranged = await eventsInRange(getPage, { start, end }, page);
        if (view === 'brief') return briefRange(ranged, eventLine);
        const { events, ...rest } = ranged;
        return respond(
          view,
          { data: events, ...rest },
          (d) => {
            const out = compact(d);
            return isRecord(out) ? { ...out, ...rest } : undefined;
          },
          'events',
        );
      }

      const data = await getPage(page ?? 1);
      if (view === 'brief') return briefPage(data, eventLine);
      return respond(view, data, compact, 'events');
    },
  );

  server.registerTool(
    'workvivo_get_event',
    {
      title: 'Read a Workvivo event',
      description: untrustedDescription(
        'Read one Workvivo event in full: title, UTC start/end, all-day flag, location or meeting link, host, ' +
          'how many are going, and the description. Meeting passcodes are always redacted. Read-only.',
      ),
      annotations: readAnnotations('Read a Workvivo event'),
      _meta: LOOKUP,
      inputSchema: z.object({
        event_id: idArg('event'),
        view: viewArg('the event\'s details and full description'),
      }),
    },
    async ({ event_id, view }) => {
      // `events/<id>` answers 500; the SPA reads `events/show/<id>` (verified live).
      const data = await client.get(`events/show/${event_id}`);
      return respond(view, data, (d) => event(d, { detail: true }), 'event');
    },
  );
}
