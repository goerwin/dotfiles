import { execFileSync } from 'node:child_process';

// A folder's branch for the status lines, or the commit when detached. Skips
// git's optional locks, so it never waits on another git command.
export function gitBranch(cwd: string) {
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 500,
    }).trim();
  try {
    return git('symbolic-ref', '--short', 'HEAD');
  } catch {
    try {
      return git('rev-parse', '--short', 'HEAD');
    } catch {
      return '';
    }
  }
}
