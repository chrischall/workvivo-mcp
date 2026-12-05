import { checkManifestRoster, checkPackaging, checkReleaseFiles, type ListedTool } from '@chrischall/mcp-utils/test';
import { beforeAll, describe, expect, it } from 'vitest';
import { bundleTools, ROOT } from './bundle-tools.js';

/**
 * Things that otherwise fail only once a tag exists (the fleet kit): npm
 * provenance, `files` shipping the skills and mint.yaml (an npm-sourced
 * mcp-host registration reads the TARBALL), one bin, the plugin's
 * `mcpServers` and `.mcp.json` launching the published package, server.json's
 * registry limits, the mcpb manifest schema, the manifest's tool roster
 * against what the server serves, and release-please's version files.
 */
let registered: ListedTool[];
beforeAll(async () => {
  registered = await bundleTools();
}, 180_000);

describe('packaging', () => {
  it('package.json, plugin, .mcp.json, server.json and manifest.json pass the fleet checks', () => {
    expect(checkPackaging({ root: ROOT, requireFiles: ['server.json', '.claude-plugin', '.mcp.json'] })).toEqual([]);
  });

  it('has a single bin pointing at the bundle', async () => {
    const { default: pkg } = await import('../package.json', { with: { type: 'json' } });
    expect(pkg.bin).toEqual({ 'workvivo-mcp': 'dist/bundle.js' });
  });

  it('manifest.json lists exactly the registered tools, each with a description', () => {
    expect(checkManifestRoster({ root: ROOT, registered })).toEqual([]);
  });

  it('every registered tool has a description', () => {
    expect(registered.filter((t) => !t.description?.trim()).map((t) => t.name)).toEqual([]);
  });

  it('every version-bearing file is registered with release-please and in sync', () => {
    expect(checkReleaseFiles({ root: ROOT, versionFiles: ['src/version.ts'] })).toEqual([]);
  });
});
