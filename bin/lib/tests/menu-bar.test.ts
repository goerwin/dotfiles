import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';

const script = join(import.meta.dirname, '../menu-bar.zsh');
const options = { skip: process.platform !== 'darwin' && 'needs macOS' };
const key = 'TrailingItemPreferredPositions';

// Sends the write to MenuBarAgent's list to a temporary file, since macOS only
// accepts group container paths in the real home. Other changes are printed.
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'menu-bar-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const list = join(dir, 'list');
  const install = (blocked = false) =>
    spawnSync(
      '/bin/zsh',
      [
        '-fc',
        `list=$2 blocked=$3
        killall() { print -r -- "refresh $*"; }
        defaults() {
          if [[ $2 != "$HOME/Library/Group Containers/com.apple.MenuBar/Library/Preferences/com.apple.MenuBar" ]]; then
            print -r -- "$*"
            return
          fi
          [[ $blocked == false ]] || return 1
          argv[2]=$list
          /usr/bin/defaults "$@"
        }
        source "$1"`,
        'test',
        script,
        list,
        String(blocked),
      ],
      { encoding: 'utf8' },
    );
  return { list, install };
}

test(
  'puts our icons first and leaves the others where they were',
  options,
  (t) => {
    const { list, install } = setup(t);
    execFileSync('/usr/bin/defaults', [
      ...['write', list, key, '-dict', 'module:Clock', '-float', '0'],
      ...['module:Sound', '-float', '308'],
      ...['status:io.tailscale.ipn.macsys::Item-0', '-float', '330'],
      ...['status:com.pais.handy::Item-0', '-float', '278'],
    ]);

    const { status, stdout } = install();
    assert.equal(status, 0);
    assert.match(stdout, /refresh -u \S+ ControlCenter MenuBarAgent/);

    const exported = execFileSync('/usr/bin/defaults', ['export', list, '-']);
    const saved: Record<string, number> = JSON.parse(
      execFileSync(
        '/usr/bin/plutil',
        ['-extract', key, 'json', '-o', '-', '-'],
        {
          input: exported,
          encoding: 'utf8',
        },
      ),
    );
    assert.deepEqual(
      Object.keys(saved).sort((a, b) => saved[a] - saved[b]),
      [
        'module:Clock',
        'module:BentoBox-0',
        'status:com.sindresorhus.Menu-Bar-Calendar::Item-0',
        'status:com.apple.campo::Item-0',
        'module:Battery',
        'module:WiFi',
        'module:Sound',
        'status:com.goerwin.MicMuter::Item-0',
        'status:io.tailscale.ipn.macsys::Item-0',
        'status:io.github.hk-vk.badgebar::BadgeBar.slot.0',
        'status:com.if.Amphetamine::Amphetamine',
        'status:com.paloaltonetworks.GlobalProtect.client::Item-0',
        'status:com.pais.handy::Item-0',
      ],
    );
    assert.equal(saved['status:com.pais.handy::Item-0'], 278);
  },
);

test(
  'a blocked list is reported and the other settings still apply',
  options,
  (t) => {
    const { status, stdout } = setup(t).install(true);
    assert.equal(status, 1);
    assert.match(stdout, /NSStatusItem VisibleCC Sound -bool true/);
    assert.match(stdout, /refresh -u \S+ ControlCenter MenuBarAgent/);
  },
);
