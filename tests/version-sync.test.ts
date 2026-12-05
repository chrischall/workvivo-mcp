// Every `// x-release-please-version` line in src/ must carry package.json's
// version (a VERSION constant that release-please skips drifts silently).
import { join } from 'node:path';
import { versionSyncTest } from '@chrischall/mcp-utils/test';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');

describe('version sync', () => {
  it('every `x-release-please-version` annotation matches package.json', () => {
    expect(versionSyncTest({ srcDir: join(ROOT, 'src'), pkgPath: join(ROOT, 'package.json') })).toEqual([]);
  });
});
