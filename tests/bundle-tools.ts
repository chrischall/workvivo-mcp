import { join } from 'node:path';
import { listBundleTools, type ListedTool } from '@chrischall/mcp-utils/test';

export const ROOT = join(import.meta.dirname, '..');

/** The built bundle's tools/list — what a host sees — booted with no host on an isolated bridge port. */
export const bundleTools = (): Promise<ListedTool[]> =>
  listBundleTools({ root: ROOT, blankEnv: ['WORKVIVO_HOST'], env: { WORKVIVO_WS_PORT: '41778' } });
