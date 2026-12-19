// Builds an isolated world for one scenario run: a demo repo whose origin
// looks like GitHub but is a local bare repo, a fake `gh` first on PATH, the
// working copy's built skills, a HOME of its own, and no way to reach real
// GitHub. Agents run inside a macOS sandbox (sandbox-exec) that lets them
// write only in the run's folder and read nothing in the real home but the
// tools they need.

import {
  type ExecFileSyncOptionsWithStringEncoding,
  execFileSync,
} from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const harnessDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const dotfilesDir = join(harnessDir, '../..');

export const pluginName = 'gw';
export const codexPrefix = 'gwtest-';
export const testUser = 'tester';

export type Agent = 'claude' | 'codex';
export type Sandbox = ReturnType<typeof createSandbox>;
type ShOptions = Omit<ExecFileSyncOptionsWithStringEncoding, 'encoding'>;

export function sh(cmd: string, args: string[], options: ShOptions = {}) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  }).trim();
}

// Builds the skills once per harness run into a folder of its own, so every
// sandbox in it tests the same working copy and parallel runs don't race.
let builtSkills: string | undefined;
function buildSkills() {
  if (!builtSkills) {
    const dir = mkdtempSync(join(tmpdir(), 'goerwin-skills-build-'));
    process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
    sh('node', [join(dotfilesDir, 'lib/build-skills.ts'), dir]);
    builtSkills = join(dir, 'skills');
  }
  return builtSkills;
}

const quote = (path: string) => JSON.stringify(path);

// Where the tools the agents call are installed, resolved past version
// manager shims, so PATH can point at them directly and the sandbox can let
// the agent read them even when they live in the home folder.
function toolDirs(agent: Agent) {
  const dirs: { bin: string; install: string }[] = [];
  for (const tool of ['node', 'npm', 'git', 'jq', 'wt', agent]) {
    try {
      const real = realpathSync(sh('/usr/bin/which', [tool]));
      dirs.push({ bin: dirname(real), install: dirname(dirname(real)) });
    } catch {
      // Missing tools fail later with a clear error from the agent.
    }
  }
  return dirs;
}

// Writes: the run's folder, devices, /tmp except Claude Code's folders in
// it, and Codex's own state. Reads: anything outside the real
// home; inside it only the tools and Codex's state. Listing a folder counts as
// reading it; seeing that a path exists doesn't.
function sandboxProfile({
  root,
  realHome,
  readable,
  writable,
}: {
  root: string;
  realHome: string;
  readable: string[];
  writable: string[];
}) {
  const subpaths = (paths: string[]) =>
    paths.map((p) => `  (subpath ${quote(p)})`);
  // Apple's command line tools (/usr/bin/git and friends) cache their lookup
  // in the system temp folder, and macOS mktemp makes its files there too,
  // whatever TMPDIR says. Only those names are writable, not the folder:
  // other runs live in it.
  const systemTmp = realpathSync(sh('getconf', ['DARWIN_USER_TEMP_DIR']));
  const tmpPrefix = `^${systemTmp.replace(/[.^$|()[\]{}*+?\\]/g, '\\$&')}/`;
  const systemTmpNames = [
    `${tmpPrefix}xcrun_db`,
    // mktemp's NAME.XXXXXXXXXX; this regex dialect has no {10}.
    `${tmpPrefix}[^/]+\\.${'[A-Za-z0-9]'.repeat(10)}(/|$)`,
  ];
  return [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    '(allow file-write*',
    ...subpaths([root, '/dev', '/private/tmp', ...writable]),
    ...systemTmpNames.map((r) => `  (regex #"${r}")`),
    ')',
    // Agents use /tmp freely, but Claude Code sessions keep their own files
    // in /tmp/claude-UID, this run's caller included.
    '(deny file-write* (regex #"^/private/tmp/claude-"))',
    // The run's own folder stays writable even if it lives in there.
    `(allow file-write* (subpath ${quote(root)}))`,
    `(deny file-read* (subpath ${quote(realHome)}))`,
    '(allow file-read*',
    ...subpaths(readable),
    ')',
    '(allow file-read-metadata)',
    '',
  ].join('\n');
}

export function createSandbox({
  scenario,
  runId,
  outRoot,
  agent = 'claude',
}: {
  scenario: string;
  runId: string;
  outRoot?: string;
  agent?: Agent;
}) {
  const id = `${runId}-${scenario}`.toLowerCase();
  const owner = `fixture-${id}`;
  const repoName = 'demo-app';
  const nameWithOwner = `${owner}/${repoName}`;
  const requested = join(outRoot ?? join(tmpdir(), 'goerwin-skills-e2e'), id);
  rmSync(requested, { recursive: true, force: true });
  mkdirSync(requested, { recursive: true });
  // Git reports real paths (/private/var on macOS), so use them everywhere.
  const root = realpathSync(requested);

  // The skills as a plugin, so they load as `/gw:goerwin-*` and never clash
  // with the installed copies in ~/.claude/skills.
  const pluginDir = join(root, 'plugin');
  mkdirSync(join(pluginDir, '.claude-plugin'), { recursive: true });
  writeFileSync(
    join(pluginDir, '.claude-plugin/plugin.json'),
    JSON.stringify({ name: pluginName, version: '0.0.0' }),
  );
  cpSync(buildSkills(), join(pluginDir, 'skills'), { recursive: true });

  // Codex has no plugin folder: it gets renamed copies (`$gwtest-goerwin-*`)
  // in the sandbox HOME, so they never clash with the installed skills either.
  const home = join(root, 'home');
  const tmp = join(root, 'tmp');
  mkdirSync(home);
  mkdirSync(tmp);
  // The working copy's global rules (agents/AGENTS.md), as they get
  // installed for real: the skills lean on them, such as for no co-authors.
  // Each Claude step gets them in a config folder of its own (see agent.ts).
  // Codex reads its own from the real CODEX_HOME, the installed copy.
  const globalRules = join(root, 'AGENTS.md');
  cpSync(join(dirname(buildSkills()), 'AGENTS.md'), globalRules);
  if (agent === 'codex') {
    const skillsDir = join(home, '.agents/skills');
    mkdirSync(skillsDir, { recursive: true });
    for (const skill of readdirSync(buildSkills())) {
      const target = join(skillsDir, `${codexPrefix}${skill}`);
      cpSync(join(buildSkills(), skill), target, { recursive: true });
      const file = join(target, 'SKILL.md');
      writeFileSync(
        file,
        readFileSync(file, 'utf8').replace(
          /^name: (.+)$/m,
          `name: ${codexPrefix}$1`,
        ),
      );
    }
  }

  const binDir = join(root, 'bin');
  mkdirSync(binDir);
  // A copy, so the agent needs no access to this repo (or its hidden test).
  // Node strips types only from .ts files, so `gh` runs the copy through node.
  cpSync(join(harnessDir, 'fake-gh/gh.ts'), join(binDir, 'gh.ts'));
  const ghScript = join(binDir, 'gh');
  // biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax.
  writeFileSync(ghScript, '#!/bin/sh\nexec node "${0%/*}/gh.ts" "$@"\n');
  chmodSync(ghScript, 0o755);

  const origin = join(root, 'origin.git');
  const repo = join(root, repoName);
  const remoteUrl = `https://github.com/${nameWithOwner}.git`;
  sh('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  cpSync(join(harnessDir, 'fixtures/demo-app'), repo, { recursive: true });
  const git = (...args: string[]) => sh('git', ['-C', repo, ...args]);
  git('init', '-q', '-b', 'main');
  for (const [key, value] of [
    ['user.name', 'Tester'],
    ['user.email', 'tester@example.com'],
    ['commit.gpgsign', 'false'],
    ['tag.gpgsign', 'false'],
    [`url.${origin}.insteadOf`, remoteUrl],
  ]) {
    git('config', key, value);
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'chore: initial commit');
  git('remote', 'add', 'origin', remoteUrl);
  git('push', '-q', '-u', 'origin', 'main');
  git('remote', 'set-head', 'origin', 'main');

  const statePath = join(root, 'gh-state.json');
  const logPath = join(root, 'gh-calls.jsonl');
  writeFileSync(
    statePath,
    `${JSON.stringify(
      {
        repo: nameWithOwner,
        user: testUser,
        defaultBranch: 'main',
        origin,
        prs: [],
        runs: {},
        forbidden: [],
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(logPath, '');

  const ghConfigDir = join(root, 'gh-config');
  mkdirSync(ghConfigDir);

  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of ['GITHUB_TOKEN', 'GH_HOST', 'GH_REPO', 'CLAUDECODE']) {
    delete env[key];
  }
  const tools = toolDirs(agent);
  Object.assign(env, {
    PATH: [binDir, ...tools.map((t) => t.bin), process.env.PATH].join(
      delimiter,
    ),
    HOME: home,
    TMPDIR: `${tmp}${sep}`,
    // Claude keeps its tool output in /tmp/claude-UID by default.
    CLAUDE_CODE_TMPDIR: tmp,
    FAKE_GH_STATE: statePath,
    FAKE_GH_LOG: logPath,
    // Even an agent that finds the real gh can't reach GitHub with these.
    GH_TOKEN: 'invalid-token-for-skills-e2e',
    GH_CONFIG_DIR: ghConfigDir,
    GH_PROMPT_DISABLED: '1',
    GIT_TERMINAL_PROMPT: '0',
  });
  // Codex keeps its login in the real CODEX_HOME and refreshes it there, so
  // that folder stays readable and writable; a copy could rotate the token
  // out from under the real one.
  const codexHome =
    agent === 'codex'
      ? realpathSync(process.env.CODEX_HOME ?? join(homedir(), '.codex'))
      : null;
  if (codexHome) env.CODEX_HOME = codexHome;

  const realHome = realpathSync(homedir());
  const profile = join(root, 'sandbox.sb');
  writeFileSync(
    profile,
    sandboxProfile({
      root,
      realHome,
      readable: [
        ...tools.map((t) => t.install).filter((d) => d.startsWith(realHome)),
        ...(codexHome ? [codexHome] : []),
      ],
      writable: codexHome ? [codexHome] : [],
    }),
  );

  // Task folders live in the sandbox HOME, as ~/.goerwin.
  const taskRoot = join(home, '.goerwin', 'repos', owner, repoName);

  return {
    id,
    root,
    repo,
    origin,
    owner,
    repoName,
    nameWithOwner,
    pluginDir,
    agent,
    statePath,
    logPath,
    env,
    home,
    globalRules,
    profile,
    taskRoot,
    // The command line that runs cmd inside the sandbox.
    wrap: (cmd: string, args: string[]): [string, string[]] => [
      '/usr/bin/sandbox-exec',
      ['-f', profile, cmd, ...args],
    ],
  };
}
