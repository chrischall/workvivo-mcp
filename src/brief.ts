import { asArray, briefResult, isRecord } from '@chrischall/mcp-utils';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { nextPage } from './project.js';
import { WV_WHO_WROTE } from './view.js';

/**
 * The `view: "brief"` rung of a canonical read (mcp-host's context-groups
 * contract): one line per item from `@chrischall/mcp-utils`' `briefLine`
 * (`title — <YYYY-MM-DD | no date> — <status>`, at most 120 characters, a
 * note-like title escaped), plus the contract's `-- ` notes. Titles are
 * written by other people in the organization, so the lines answer inside
 * the untrusted-data envelope, like every other rung of the same tool.
 *
 * What is Workvivo's own here: reading a Laravel page — its items, its
 * `total`, and whether another page exists.
 */

/** The items of a Laravel page (or a bare array). */
export function pageItems(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  return isRecord(data) ? asArray(data.data) : [];
}

/** The `total` / `more` a Laravel page carries, for the brief's notes. */
export function pageCounts(data: unknown): { total?: number; more?: boolean } {
  if (!isRecord(data)) return {};
  const more = nextPage(data) !== undefined || (typeof data.next_page_url === 'string' && data.next_page_url !== '');
  return { ...(typeof data.total === 'number' ? { total: data.total } : {}), ...(more ? { more } : {}) };
}

/** A brief answer for a Laravel page: one line per item, the page's notes, in the untrusted envelope. */
export function briefPage(data: unknown, line: (item: unknown) => string): CallToolResult {
  return briefResult(pageItems(data).map(line), { ...pageCounts(data), whoWrote: WV_WHO_WROTE });
}
