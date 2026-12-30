import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = join(import.meta.dirname, '../menu-bar.zsh');
const options = { skip: process.platform !== 'darwin' && 'needs macOS' };

test('menu bar order with and without GlobalProtect', options, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'menu-bar-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Use real defaults with a temporary plist per app.
  function install() {
    execFileSync('/bin/zsh', [
      '-fc',
      `prefs=$2
      defaults() {
        if [[ $1 == -currentHost ]]; then shift; fi
        argv[2]="$prefs/$2"
        /usr/bin/defaults "$@"
      }
      source "$1" "$prefs"`,
      'test',
      script,
      dir,
    ]);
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

  install();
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
  install();
  assert.equal(position(vpn), 10);
  assert.equal(trackedApps(), saved.toString('base64'));
});
