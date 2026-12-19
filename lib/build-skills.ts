// Builds build/skills from agents/skills and build/AGENTS.md from
// agents/AGENTS.md, replacing each `[Include: name.md](../shared/name.md)`
// line with the linked file from agents/skills/shared, or
// `[Include: name.md#heading](../shared/name.md#heading)` with just that
// heading's section. Links resolve from the including file's folder and
// anchors use GitHub's heading slugs, so the lines also work as links on
// GitHub. `node lib/build-skills.ts DIR` builds into DIR instead of build/.

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourcesDir = join(root, 'agents/skills');
const sharedDir = join(sourcesDir, 'shared');
// An optional argument builds into another folder, so parallel test runs
// don't share build/.
const buildDir = process.argv[2]
  ? resolve(process.argv[2])
  : join(root, 'build');
const outputDir = join(buildDir, 'skills');
const agentsFile = join(root, 'agents/AGENTS.md');
const includePattern = /^\[Include: ([^\]]+)\]\(([^)]+)\)$/gm;

function listFiles(dir: string) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== '.DS_Store')
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
}

// Marks the lines inside fenced code blocks, whose `#` lines aren't headings.
function fencedLines(lines: string[]) {
  let fence: string | null = null;
  return lines.map((line) => {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (!fence) {
      if (marker) fence = marker;
      return false;
    }
    if (marker?.[0] === fence[0] && marker.length >= fence.length) {
      fence = null;
    }
    return true;
  });
}

function slug(heading: string) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

// Returns the anchored heading's line and everything until the next heading
// of the same or higher level.
function section(text: string, name: string, anchor: string) {
  const lines = text.split('\n');
  const fenced = fencedLines(lines);
  const start = lines.findIndex(
    (line, index) =>
      !fenced[index] && slug(line.match(/^#+ (.*)$/)?.[1] ?? '') === anchor,
  );
  if (start === -1) throw new Error(`${name} has no "#${anchor}" heading`);
  const level = (lines[start] ?? '').indexOf(' ');
  const end = lines.findIndex(
    (line, index) =>
      index > start &&
      !fenced[index] &&
      new RegExp(`^#{1,${level}} `).test(line),
  );
  return lines
    .slice(start, end === -1 ? undefined : end)
    .join('\n')
    .trim();
}

// Fails when a `](#anchor)` link points to no heading in the built skill,
// since a skill may include only part of a shared file.
function checkLinks(text: string, skill: string) {
  const lines = text.split('\n');
  const fenced = fencedLines(lines);
  const prose = lines.filter((_, index) => !fenced[index]);
  const headings = prose.map((line) => line.match(/^#+ (.*)$/)?.[1]);
  const anchors = new Set(
    headings.filter((heading) => heading !== undefined).map(slug),
  );
  for (const [, anchor] of prose.join('\n').matchAll(/\]\(#([^)]+)\)/g)) {
    if (!anchor || !anchors.has(anchor)) {
      throw new Error(`${skill} links to "#${anchor}", which it doesn't have`);
    }
  }
}

// Puts exactly one blank line around each heading and collapses repeated
// blank lines, leaving fenced code blocks as they are.
function tidy(text: string) {
  const lines = text.split('\n');
  const fenced = fencedLines(lines);
  const output: string[] = [];
  for (const [index, line] of lines.entries()) {
    const heading = !fenced[index] && /^#+ /.test(line);
    if (!fenced[index] && line.trim() === '' && output.at(-1) === '') continue;
    if (heading && output.length > 0 && output.at(-1) !== '') output.push('');
    output.push(line);
    if (heading) output.push('');
  }
  return `${output.join('\n').trim()}\n`;
}

function render(text: string, dir: string) {
  return text.replace(includePattern, (_, label: string, link: string) => {
    const [path = '', anchor] = link.split('#');
    const name = basename(path);
    if (label !== (anchor ? `${name}#${anchor}` : name)) {
      throw new Error(`"${label}" doesn't match its link ${link}`);
    }
    if (dirname(join(dir, path)) !== sharedDir) {
      throw new Error(`${link} is outside agents/skills/shared`);
    }
    const file = readFileSync(join(dir, path), 'utf8');
    const shared = anchor ? section(file, name, anchor) : file.trim();
    if (shared.match(includePattern)) {
      throw new Error(`${name} has an include; shared files can't nest`);
    }
    return shared;
  });
}

rmSync(outputDir, { recursive: true, force: true });
for (const skill of readdirSync(sourcesDir, { withFileTypes: true })) {
  if (!skill.isDirectory() || skill.name === 'shared') continue;
  const skillDir = join(sourcesDir, skill.name);
  for (const file of listFiles(skillDir)) {
    const text = readFileSync(join(skillDir, file), 'utf8');
    const destination = join(outputDir, skill.name, file);
    mkdirSync(dirname(destination), { recursive: true });
    if (file !== 'SKILL.md') {
      writeFileSync(destination, text);
      continue;
    }
    const rendered = tidy(render(text, skillDir));
    checkLinks(rendered, skill.name);
    writeFileSync(destination, rendered);
  }
}

const agents = tidy(
  render(readFileSync(agentsFile, 'utf8'), dirname(agentsFile)),
);
checkLinks(agents, 'AGENTS.md');
writeFileSync(join(buildDir, 'AGENTS.md'), agents);
