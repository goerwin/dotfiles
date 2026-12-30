import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = join(import.meta.dirname, '../menu-bar.zsh');
const options = { skip: process.platform !== 'darwin' && 'needs macOS' };

test(
  'blocked app containers do not stop the other menu bar settings',
  options,
  () => {
    const { status, stdout } = spawnSync(
      '/bin/zsh',
      [
        '-fc',
        `killall() { print -r -- "refresh $*"; }
        defaults() {
          case "$2" in
            com.sindresorhus.Menu-Bar-Calendar|com.if.Amphetamine) return 1 ;;
          esac
          print -r -- "$@"
        }
        source "$1"`,
        'test',
        script,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(status, 1, 'report the partial failure to the installer');
    assert.match(
      stdout,
      /com.apple.Spotlight NSStatusItem Preferred Position Item-0 -float 2/,
    );
    assert.match(stdout, /BadgeBar.slot.0 -float 8/);
    assert.match(stdout, /NSStatusItem VisibleCC Sound -bool true/);
    assert.match(stdout, /refresh -u \S+ ControlCenter/);
  },
);

test('menu bar order with and without GlobalProtect', options, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'menu-bar-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Use real defaults with a temporary plist per app.
  function install() {
    return execFileSync('/bin/zsh', [
      '-fc',
      `prefs=$2
      killall() { print -r -- "$*"; }
      defaults() {
        if [[ $1 == -currentHost ]]; then shift; fi
        argv[2]="$prefs/$2"
        /usr/bin/defaults "$@"
      }
      source "$1" "$prefs"`,
      'test',
      script,
      dir,
    ]).toString();
  }
  function read(domain: string, key: string) {
    return execFileSync('/usr/bin/defaults', ['read', join(dir, domain), key], {
      encoding: 'utf8',
    }).trim();
  }
  const position = (domain: string, name = 'Item-0') =>
    Number(read(domain, `NSStatusItem Preferred Position ${name}`));
  const center = 'com.apple.controlcenter';
  const badgeBar = 'io.github.hk-vk.badgebar';
  const vpn = 'com.paloaltonetworks.GlobalProtect.client';

  assert.match(install(), /^-u \S+ ControlCenter\n$/);
  assert.match(
    install(),
    /^-u \S+ ControlCenter\n$/,
    'refresh the live order even when the saved positions already match',
  );
  assert.deepEqual(
    [
      position('com.sindresorhus.Menu-Bar-Calendar'),
      position('com.apple.Spotlight'),
      position(center, 'Battery'),
      position(center, 'WiFi'),
      position(center, 'Sound'),
      position('com.goerwin.MicMuter'),
      position('io.tailscale.ipn.macsys'),
      position(badgeBar, 'BadgeBar.slot.0'),
      position('com.if.Amphetamine', 'Amphetamine'),
    ],
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
  assert.equal(existsSync(join(dir, `${vpn}.plist`)), false);
  assert.equal(read(center, 'NSStatusItem VisibleCC Sound'), '1');
  const trackedApps = () =>
    execFileSync('/usr/bin/plutil', [
      '-extract',
      'trackedApps',
      'raw',
      join(dir, `${badgeBar}.plist`),
    ])
      .toString()
      .trim();
  const [app] = JSON.parse(Buffer.from(trackedApps(), 'base64').toString());
  assert.equal(app.bundleID, 'com.t3tools.t3code');

  mkdirSync(join(dir, 'GlobalProtect.app'));
  const saved = Buffer.from('[]');
  execFileSync('/usr/bin/defaults', [
    'write',
    join(dir, badgeBar),
    'trackedApps',
    '-data',
    saved.toString('hex'),
  ]);
  assert.match(install(), /^-u \S+ ControlCenter\n$/);
  assert.equal(position(vpn), 10);
  assert.equal(trackedApps(), saved.toString('base64'));
});
