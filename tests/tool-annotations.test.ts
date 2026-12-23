import { annotationProblems, type ListedTool } from '@chrischall/mcp-utils/test';
import { beforeAll, describe, expect, it } from 'vitest';
import { bundleTools } from './bundle-tools.js';

/**
 * Fleet annotation contract, read off the built bundle's tools/list.
 * Exactly one tool changes anything in Workvivo: workvivo_give_shoutout, which
 * posts (additive, not idempotent) behind the confirmWrite gate. Two more are
 * not read-only only because they make the BROWSER save a linked document on
 * this machine (workvivo_get_document, and workvivo_digest_space with
 * include_documents). None overwrites or deletes, so destructiveHint must be
 * an explicit false. Any other non-read must be added to that list on purpose
 * (a write to Workvivo also needs a confirmWrite gate).
 */
let tools: ListedTool[];
beforeAll(async () => {
  tools = await bundleTools();
}, 180_000);

describe('tool annotations', () => {
  it('covers the full surface (guards against a registrar being dropped)', () => {
    expect(tools).toHaveLength(24);
  });

  it('meets the fleet annotation rules', () => {
    expect(annotationProblems(tools)).toEqual([]);
  });

  it('marks every tool open-world (all reach Workvivo through the browser bridge)', () => {
    expect(tools.filter((t) => t.annotations?.openWorldHint !== true).map((t) => t.name)).toEqual([]);
  });

  it('the only non-reads are the shout-out write and the two local-download tools, all additive', () => {
    const nonReads = tools.filter((t) => t.annotations?.readOnlyHint !== true);
    expect(nonReads.map((t) => t.name).sort()).toEqual([
      'workvivo_digest_space',
      'workvivo_get_document',
      'workvivo_give_shoutout',
    ]);
    expect(nonReads.map((t) => t.annotations?.destructiveHint)).toEqual([false, false, false]);
  });

  it('gates the shout-out write on a confirmation, and marks it as not repeatable', () => {
    const t = tools.find((x) => x.name === 'workvivo_give_shoutout');
    expect(t?.annotations).toMatchObject({ readOnlyHint: false, idempotentHint: false });
    expect(t?.inputSchema?.properties).toHaveProperty('confirmToken');
  });
});
