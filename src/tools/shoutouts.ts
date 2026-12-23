import type { McpServer } from '@modelcontextprotocol/server';
import {
  CONFIRM_FLOW_SENTENCE,
  CONFIRM_INJECTION_RULE,
  confirmTokenParam,
  confirmWrite,
  toolAnnotations,
  untrustedResult,
} from '@chrischall/mcp-utils';
import { z } from 'zod';
import type { WorkvivoClient } from '../client.js';
import { redactSensitive } from '../project.js';
import { planShoutout, sendShoutout } from '../shoutout.js';
import { WV_UNTRUSTED_NOTE } from '../view.js';
import { GIVE_SHOUTOUT } from './hints.js';

const TITLE = 'Give a Workvivo shout-out';

/** The one WRITE to Workvivo, behind the fleet confirm gate. */
export function registerShoutoutTools(server: McpServer, client: WorkvivoClient): void {
  server.registerTool(
    'workvivo_give_shoutout',
    {
      title: TITLE,
      description:
        'Post a shout-out (kudos: a public thank-you) to one or more colleagues on Workvivo, as the signed-in ' +
        'user. `to` takes names or person ids; a name that fits no one or several people stops with the list. ' +
        'It goes to one place: a space (`space_id`), the user\'s followers (`audience: "followers"`), or, by ' +
        'default, everyone, if the account may post to everyone. ' +
        'The preview shows each person with their job title, the exact text and who will see it. The post is ' +
        'sent once, then read back for its id and link. If the result is reported as unknown, check ' +
        `workvivo_list_shoutouts instead of posting again. ${CONFIRM_FLOW_SENTENCE} ${CONFIRM_INJECTION_RULE}`,
      _meta: GIVE_SHOUTOUT,
      annotations: toolAnnotations({ title: TITLE, readOnly: false, destructive: false, idempotent: false, openWorld: true }),
      inputSchema: z.object({
        to: z
          .array(z.string().trim().min(1).max(200))
          .min(1)
          .max(50)
          .describe('Who to thank: full names, or person ids from workvivo_search_people (e.g. "1234").'),
        message: z.string().trim().min(1).describe('The shout-out text, as Markdown.'),
        audience: z
          .enum(['everyone', 'followers'])
          .optional()
          .describe('Who sees it when it is not posted in a space: "everyone" (the default) or "followers" (only people who follow the user). Not with `space_id`.'),
        space_id: z.coerce
          .number()
          .int()
          .positive()
          .optional()
          .describe('Post in this space instead of to everyone (an id from workvivo_list_spaces).'),
        confirmToken: confirmTokenParam,
      }),
    },
    async ({ to, message, audience, space_id, confirmToken }, ctx) => {
      const plan = await planShoutout(client, { to, message, audience, space_id });
      const gate = await confirmWrite(ctx, {
        tool: 'workvivo_give_shoutout',
        action: 'shoutout.give',
        summary: `Post a shout-out to ${plan.to.map((r) => r.name).join(', ')}`,
        account: `${client.host}/${plan.giverId}`,
        request: { method: 'POST', path: '/api/posts', body: plan.body },
        willSend: { to: plan.to, message: plan.message, visible_to: plan.visibleTo },
        preview: { warning: 'It is posted under your name, and the people thanked are notified (their managers may be too), as soon as you confirm.' },
        confirmToken,
      });
      if (gate) return gate;
      return untrustedResult(redactSensitive(await sendShoutout(client, plan)), { note: WV_UNTRUSTED_NOTE });
    },
  );
}
