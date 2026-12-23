/**
 * Context-group hints, published on each tool as `_meta.mint` (mcp-host's
 * context-groups contract; the vocabulary and builder live in
 * `@chrischall/mcp-utils/mint`).
 *
 * Every tool here is in the `work` group. Two reads are canonical:
 * `workvivo_list_notifications` (what's new for you — standing: the latest,
 * whatever the window) and `workvivo_list_events` (what's on — ranged by its
 * `start` / `end`). Nothing in Workvivo answers "what's
 * due", and no canonical read names a `subject`: the only listable sets are
 * spaces, which are not a person's subjects. The one write,
 * `workvivo_give_shoutout`, is `send`.
 */
import { mintMeta } from '@chrischall/mcp-utils/mint';

/** `_meta` for a Workvivo tool. */
export const workMeta = mintMeta('work');

/** `_meta` for a plain read that answers a lookup. */
export const LOOKUP = workMeta('lookup');

/** `_meta` for posting a shout-out, the only tool that writes to Workvivo. */
export const GIVE_SHOUTOUT = workMeta('send', {
  aliases: ['give a shoutout', 'give kudos', 'recognize', 'thank a colleague', 'post a shoutout'],
});
