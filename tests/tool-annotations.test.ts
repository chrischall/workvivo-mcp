import { annotationProblems, type ListedTool } from '@chrischall/mcp-utils/test';
import { beforeAll, describe, expect, it } from 'vitest';
import { bundleTools } from './bundle-tools.js';

/**
 * Fleet annotation contract, read off the built bundle's tools/list.
 * workvivo-mcp never changes anything in Workvivo. Two tools are not
 * read-only only because they make the BROWSER save a linked document on this
 * machine (workvivo_get_document, and workvivo_digest_space with
 * include_documents) — additive and never overwriting, so destructiveHint
 * must be an explicit false. Any other non-read must be added to that list on
 * purpose (a write to Workvivo would also need a confirmWrite gate).
 */
let tools: ListedTool[];
beforeAll(async () => {
  tools = await bundleTools();
}, 180_000);

describe('tool annotations', () => {
  it('covers the full surface (guards against a registrar being dropped)', () => {
    expect(tools).toHaveLength(23);
  });

  it('meets the fleet annotation rules', () => {
    expect(annotationProblems(tools)).toEqual([]);
  });

  it('marks every tool open-world (all reach Workvivo through the browser bridge)', () => {
    expect(tools.filter((t) => t.annotations?.openWorldHint !== true).map((t) => t.name)).toEqual([]);
  });

  it('has no writes — only the two local-download tools are non-reads, and both are additive', () => {
    const nonReads = tools.filter((t) => t.annotations?.readOnlyHint !== true);
    expect(nonReads.map((t) => t.name).sort()).toEqual(['workvivo_digest_space', 'workvivo_get_document']);
    expect(nonReads.map((t) => t.annotations?.destructiveHint)).toEqual([false, false]);
  });
});
