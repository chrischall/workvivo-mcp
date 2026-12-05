// Boot smoke test: the npm bin and the `.mcpb` bundle (copied alone into a temp
// dir with NO node_modules) must answer initialize + tools/list WITHOUT
// WORKVIVO_HOST (the deferred-config-error contract), on an isolated bridge
// port so they never peer with a developer's live fetchproxy bridge.
import { join } from 'node:path';
import { defineServerBootSuite } from '@chrischall/mcp-utils/test';

defineServerBootSuite({
  root: join(import.meta.dirname, '..'),
  bin: 'dist/bundle.js',
  minTools: 23,
  mustInclude: [
    'workvivo_healthcheck',
    'workvivo_get_feed',
    'workvivo_list_news',
    'workvivo_get_article',
    'workvivo_search',
    'workvivo_search_people',
    'workvivo_list_events',
    'workvivo_list_spaces',
  ],
  blankEnv: ['WORKVIVO_HOST'],
  env: { WORKVIVO_WS_PORT: '41777' },
});
