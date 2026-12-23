import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = join(import.meta.dirname, '../ai-usage-statusline.ts');

test('draws the footer for a plan with a single limit', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'codex-statusline-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const request = {
    jsonrpc: '2.0',
    id: 1,
    method: 'resources/read',
    params: {
      uri: 'ui://ai-usage-statusline/footer',
      _meta: {
        'com.openai/codex-statusline-state': {
          thread: {
            model: { display_name: 'GPT', reasoning_level: 'high' },
            workspace: { cwd: home },
            usage: { context: {} },
          },
          account: {
            rate_limits: [
              {
                limit_id: 'codex',
                primary_limit: {
                  used_percent: 100,
                  window_minutes: 43200,
                  resets_at: null,
                },
                secondary_limit: null,
              },
            ],
          },
        },
      },
    },
  };
  const output = execFileSync(process.execPath, [script], {
    input: `${JSON.stringify(request)}\n`,
    encoding: 'utf8',
    // With nowhere to cache them, it leaves the budgets out.
    env: { HOME: home, PATH: process.env.PATH, XDG_CACHE_HOME: '/dev/null' },
  });
  const { result, error } = JSON.parse(output);
  assert.equal(error, undefined);
  const strings = (node: string | { children: [] }): string =>
    typeof node === 'string' ? node : node.children.map(strings).join('');
  assert.match(
    strings(JSON.parse(result.contents[0].text)),
    /^GPT high · ~\nmo:100%/,
  );
});
