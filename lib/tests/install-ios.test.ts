import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const DAY = 86_400;
const now = Math.floor(Date.now() / 1000);

const profile = (bundleId: string, expiry: number) => `<?xml version="1.0"?>
<plist version="1.0"><dict>
<key>Entitlements</key><dict>
<key>application-identifier</key><string>TEAM.${bundleId}</string></dict>
<key>ExpirationDate</key>
<date>${new Date(expiry * 1000).toISOString().replace(/\.\d+/, '')}</date>
</dict></plist>
`;

// Installs an app with a widget using stand-ins for Xcode's tools. `cached` and
// `built` are the days left on the profiles on the Mac and in the built app.
function install(
  cached: Record<string, number>,
  built: { app: number; widget: number },
) {
  const home = mkdtempSync(join(tmpdir(), 'install-ios-'));
  const bin = join(home, 'bin');
  const profiles = join(
    home,
    'Library/Developer/Xcode/UserData/Provisioning Profiles',
  );
  const app = join(home, 'build/Build/Products/Release-iphoneos/Demo.app');
  const widget = join(app, 'PlugIns/Widget.appex');
  for (const dir of [bin, profiles, widget])
    mkdirSync(dir, { recursive: true });

  const cachedFile = (id: string) => join(profiles, `${id}.mobileprovision`);
  for (const [id, days] of Object.entries(cached)) {
    writeFileSync(cachedFile(id), profile(id, now + days * DAY));
  }
  const embedded = 'embedded.mobileprovision';
  writeFileSync(join(app, embedded), profile('demo', now + built.app * DAY));
  writeFileSync(
    join(widget, embedded),
    profile('demo.widget', now + built.widget * DAY),
  );

  // Like Xcode, a scheme's settings leave out the extensions inside the app.
  const settings = JSON.stringify([
    {
      buildSettings: {
        PRODUCT_NAME: 'Demo',
        PRODUCT_BUNDLE_IDENTIFIER: 'demo',
        WRAPPER_EXTENSION: 'app',
      },
    },
  ]);
  const tools = {
    xcodebuild: `[[ "$*" != *-showBuildSettings* ]] || print -r -- '${settings}'`,
    security: 'cat "$@[-1]"',
    xcrun: ':',
  };
  for (const [name, body] of Object.entries(tools)) {
    writeFileSync(join(bin, name), `#!/bin/zsh\n${body}\n`, { mode: 0o755 });
  }

  const result = join(home, 'result');
  const script = join(import.meta.dirname, '../install-ios.zsh');
  execFileSync('zsh', ['-euc', `source '${script}'; ios_install_app`], {
    env: {
      ...process.env,
      HOME: home,
      TMPDIR: home,
      PATH: `${bin}:${process.env.PATH}`,
      APP_NAME: 'Demo',
      PROJECT_ROOT: home,
      DERIVED_DATA_DIR: join(home, 'build'),
      IOS_DEVICE_UDID: 'udid',
      IOS_INSTALL_RESULT_FILE: result,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  return {
    kept: Object.keys(cached).filter((id) => existsSync(cachedFile(id))),
    expiry: Number(readFileSync(result, 'utf8')),
  };
}

const options = { skip: process.platform !== 'darwin' && 'needs macOS' };

test(
  "renews the app's and its extensions' profiles near expiry",
  options,
  () => {
    const fresh = { app: 7, widget: 7 };
    assert.deepEqual(
      install({ demo: 6, 'demo.widget': 2, demolition: 2 }, fresh).kept,
      ['demo', 'demolition'],
      "the widget's is renewed, another app's isn't",
    );
    assert.deepEqual(install({ demo: 2, 'demo.widget': 6 }, fresh).kept, [
      'demo.widget',
    ]);
  },
);

test('reports the first expiry of the app and its extensions', options, () => {
  assert.equal(install({}, { app: 7, widget: 4 }).expiry, now + 4 * DAY);
  assert.equal(install({}, { app: 4, widget: 7 }).expiry, now + 4 * DAY);
});
