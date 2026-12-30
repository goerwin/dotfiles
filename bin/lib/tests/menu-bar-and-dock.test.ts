import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';

const script = join(import.meta.dirname, '../menu-bar-and-dock.zsh');
const options = { skip: process.platform !== 'darwin' && 'needs macOS' };
const key = 'TrailingItemPreferredPositions';

// Sends the writes to MenuBarAgent's list and the Dock to temporary files, since
// macOS only accepts group container paths in the real home. Other changes are
// printed.
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'menu-bar-and-dock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const list = join(dir, 'list');
  const dock = join(dir, 'dock');
  const install = (blocked = false) =>
    spawnSync(
      '/bin/zsh',
      [
        '-fc',
        `listFile=$2 dockFile=$3 blocked=$4
        killall() { print -r -- "refresh $*"; }
        defaults() {
          case "$2" in
            "$HOME/Library/Group Containers/com.apple.MenuBar/Library/Preferences/com.apple.MenuBar")
              [[ $blocked == false ]] || return 1
              argv[2]=$listFile ;;
            com.apple.dock) argv[2]=$dockFile ;;
            *) print -r -- "$*"; return ;;
          esac
          /usr/bin/defaults "$@"
        }
        source "$1"`,
        'test',
        script,
        list,
        dock,
        String(blocked),
      ],
      { encoding: 'utf8' },
    );
  return { list, dock, install };
}

function read(file: string, key: string) {
  const input = execFileSync('/usr/bin/defaults', ['export', file, '-']);
  const args = ['-extract', key, 'json', '-o', '-', '-'];
  return JSON.parse(
    execFileSync('/usr/bin/plutil', args, { input, encoding: 'utf8' }),
  );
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

    const saved: Record<string, number> = read(list, key);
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

test(
  'our apps go first in the Dock and the rest stays after them',
  options,
  (t) => {
    const { dock, install } = setup(t);
    const app = (label: string, url: string) =>
      `{ "tile-data" = { "file-label" = ${label}; "file-data" = { "_CFURLString" = "${url}"; }; }; }`;
    const write = (key: string, ...tiles: string[]) =>
      execFileSync('/usr/bin/defaults', [
        'write',
        dock,
        key,
        '-array',
        ...tiles,
      ]);
    const urls = () =>
      read(dock, 'persistent-apps').map(
        (tile: { 'tile-data'?: { 'file-data': { _CFURLString: string } } }) =>
          tile['tile-data']?.['file-data']._CFURLString ?? 'spacer',
      );
    const ours = [
      'file:///System/Applications/Mail.app/',
      'file:///Applications/Google%20Chrome.app/',
      'file:///Applications/T3%20Code%20(Beta).app/',
    ];
    const maps = 'file:///System/Applications/Maps.app/';
    const other = 'file:///Applications/Q&A.app/';
    write(
      'persistent-apps',
      app('Maps', maps),
      app('Mail', ours[0]),
      '{ "tile-type" = "spacer-tile"; }',
      app('Other', other),
    );
    write('persistent-others', '{ label = Downloads; }');

    const { status, stdout } = install();
    assert.equal(status, 0);
    assert.match(stdout, /refresh .* Dock\n/);
    assert.deepEqual(urls(), [...ours, maps, 'spacer', other]);
    assert.equal(
      read(dock, 'persistent-apps')[3]['tile-data']['file-label'],
      'Maps',
      'the others keep all their settings',
    );
    assert.deepEqual(read(dock, 'persistent-others'), [{ label: 'Downloads' }]);

    assert.doesNotMatch(
      install().stdout,
      /refresh .* Dock/,
      'nothing to change',
    );
  },
);
