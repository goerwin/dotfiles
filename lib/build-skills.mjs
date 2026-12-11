// Builds build/skills from agents/skills, replacing each
// `<!-- include: name.md -->` line with agents/skills/shared/name.md, or
// `<!-- include: name.md#Heading -->` with just that heading's section.

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourcesDir = join(root, 'agents/skills');
const sharedDir = join(sourcesDir, 'shared');
const outputDir = join(root, 'build/skills');
const includePattern = /^<!-- include: (\S+) -->$/gm;

function listFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== '.DS_Store')
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
}

// Returns the heading's line and everything until the next heading of the
// same or higher level.
function section(text, name, heading) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) =>
    new RegExp(`^#+ ${RegExp.escape(heading)}$`).test(line),
  );
  if (start === -1) throw new Error(`${name} has no "${heading}" heading`);
  const level = lines[start].indexOf(' ');
  const end = lines.findIndex(
    (line, index) => index > start && new RegExp(`^#{1,${level}} `).test(line),
  );
  return lines
    .slice(start, end === -1 ? undefined : end)
    .join('\n')
    .trim();
}

function render(text) {
  return text.replace(includePattern, (_, include) => {
    const [name, heading] = include.split('#');
    const file = readFileSync(join(sharedDir, name), 'utf8');
    const shared = heading ? section(file, name, heading) : file.trim();
    if (shared.includes('<!-- include: ')) {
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
    writeFileSync(destination, file === 'SKILL.md' ? render(text) : text);
  }
}
