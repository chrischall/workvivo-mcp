import { defineFleetConfig } from '@chrischall/mcp-utils/test/vitest';

// The preset excludes agent worktrees (.claude/**) along with node_modules and dist.
export default defineFleetConfig({
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
    },
  },
});
