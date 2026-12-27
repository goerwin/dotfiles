#!/usr/bin/env node
// alfred-title: Backup iPhone Photos
// alfred-subtitle: Copy new photos and videos from the iPhone, connected by cable and unlocked
// alfred-args: another folder, e.g. on an external disk

// Makes ~/Pictures/iPhone Backup, or the folder passed, match the photos and
// videos on the iPhone. It copies what's new, checks it, and only then moves
// what's gone from the phone to Removed/<date>, deleted KEEP_REMOVED_DAYS later.
// Nothing is removed when a copy failed or the phone's list isn't complete, and
// it asks before removing a lot at once.
//
// The copies are the original files, in year and month folders. A Live Photo is
// an image and a video, and an edited photo also has its IMG_E version. Nothing
// on the phone or in the Photos app changes, and files you add to the folder
// yourself are left alone. A folder belongs to one iPhone: for a new phone,
// rename the old folder first.
//
// This isn't a way to put a phone back as it was: Apple's API doesn't give
// albums, favorites, dates changed in Photos (the original one is used), the
// Hidden album or Recently Deleted. So a photo you hide counts as gone. A full
// backup of the iPhone in Finder keeps all of that.

import { spawn } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createInterface as createPrompt } from 'node:readline/promises';

const KEEP_REMOVED_DAYS = 30;

// Asks before removing more than this many files, if they're also more than
// this share of the backup.
const MANY_FILES = 20;
const MANY_SHARE = 0.2;

// Left free on the disk after copying.
const SPARE_BYTES = 5e9;

const DAY_MS = 24 * 60 * 60_000;
const MANIFEST = '.iphone-backup.json';
const PARTIAL = '.partial';
const LOCK = '.lock';
const REMOVED = 'Removed';

export type PhoneFile = {
  // The photo it belongs to: a Live Photo or an edited one has several files.
  asset: string;
  name: string;
  size: number;
  // Milliseconds since 1970.
  created?: number;
  modified?: number;
};

export type Phone = {
  device: string;
  // With iCloud Photos on, the phone may not have every original.
  icloud: boolean;
  files: PhoneFile[];
  // Copies files[index] into a folder and returns the new file's name.
  copy: (index: number, folder: string) => Promise<string>;
};

type Entry = { path: string; size: number };

// The files this script copied. Any other file in the folder isn't its own.
type Manifest = { device: string; files: Record<string, Entry> };

export type Options = {
  now?: Date;
  freeBytes?: number;
  confirm?: (question: string) => Promise<boolean>;
  log?: (line: string) => void;
  progress?: (line: string) => void;
};

export type Result = { copied: number; removed: number; failed: number };

const fileKey = (file: PhoneFile) => `${file.asset}/${file.name}`;

const pad = (value: number) => String(value).padStart(2, '0');

const dayName = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function size(bytes: number): string {
  return bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : `${(bytes / 1e6).toFixed(1)} MB`;
}

const count = (files: number) => `${files} file${files === 1 ? '' : 's'}`;

function sizeOnDisk(path: string): number | undefined {
  const stats = lstatSync(path, { throwIfNoEntry: false });
  return stats?.isFile() ? stats.size : undefined;
}

// Adds " (2)", " (3)"... before the extension.
function numbered(path: string, number: number): string {
  if (number === 1) return path;
  const extension = extname(path);
  return `${path.slice(0, path.length - extension.length)} (${number})${extension}`;
}

function freePath(path: string): string {
  let number = 1;
  while (existsSync(numbered(path, number))) number++;
  return numbered(path, number);
}

function readManifest(root: string): Manifest | undefined {
  const path = join(root, MANIFEST);
  if (!existsSync(path)) return undefined;
  try {
    const manifest = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof manifest.device === 'string' && manifest.files) return manifest;
  } catch {
    // Reported below.
  }
  throw new Error(
    `${path} is damaged. Delete it and run this again: files already copied are recognized.`,
  );
}

function saveManifest(root: string, manifest: Manifest): void {
  const path = join(root, MANIFEST);
  writeFileSync(`${path}.new`, JSON.stringify(manifest, null, 1));
  renameSync(`${path}.new`, path);
}

// Moves a file of the backup to Removed/<today>, keeping its subfolders.
function moveToRemoved(root: string, path: string, now: Date): void {
  const target = freePath(join(root, REMOVED, dayName(now), path));
  mkdirSync(dirname(target), { recursive: true });
  renameSync(join(root, path), target);
}

// Same size and date. The phone sends dates without a time zone, so they can be
// off by whole quarters of an hour.
function isSame(path: string, file: PhoneFile): boolean {
  if (file.modified === undefined || sizeOnDisk(path) !== file.size) {
    return false;
  }
  const quarter = 15 * 60_000;
  const off = Math.abs(lstatSync(path).mtimeMs - file.modified);
  const rest = off % quarter;
  return off < DAY_MS + 2000 && Math.min(rest, quarter - rest) < 2000;
}

// Where the new files of one photo go: <year>/<month>/<name>. They share the
// number that tells them apart from another photo's files, so a Live Photo's
// image and video keep the same name.
function newPaths(
  root: string,
  files: PhoneFile[],
  taken: Set<string>,
): string[] {
  for (let number = 1; ; number++) {
    const paths = files.map((file) => {
      const date = file.created ?? file.modified;
      const at = new Date(date ?? 0);
      const folder =
        date === undefined
          ? 'No date'
          : join(String(at.getFullYear()), pad(at.getMonth() + 1));
      const name = file.name.replace(/[/:]/g, '_').replace(/^\./, '_');
      return join(folder, numbered(name, number));
    });
    const free = paths.every(
      (path, i) =>
        !taken.has(path.toLowerCase()) &&
        // An identical file is from a run that lost its manifest.
        (!existsSync(join(root, path)) || isSame(join(root, path), files[i])),
    );
    if (free) return paths;
  }
}

function lock(root: string): () => void {
  const path = join(root, LOCK);
  if (existsSync(path)) {
    // A run that was interrupted leaves its lock behind.
    const owner = Number(readFileSync(path, 'utf8'));
    let running = owner > 0;
    try {
      if (running) process.kill(owner, 0);
    } catch {
      running = false;
    }
    if (running) throw new Error('Another backup to this folder is running.');
    rmSync(path);
  }
  writeFileSync(path, String(process.pid), { flag: 'wx' });
  return () => rmSync(path, { force: true });
}

export async function backup(
  phone: Phone,
  root: string,
  options: Options = {},
): Promise<Result> {
  if (!phone.files.length) {
    throw new Error(
      "The iPhone lists no photos, so the backup wasn't changed.",
    );
  }
  mkdirSync(root, { recursive: true });
  const unlock = lock(root);
  try {
    return await sync(phone, root, options);
  } finally {
    rmSync(join(root, PARTIAL), { recursive: true, force: true });
    unlock();
  }
}

async function sync(
  phone: Phone,
  root: string,
  {
    now = new Date(),
    freeBytes,
    confirm = async () => false,
    log = () => {},
    progress = () => {},
  }: Options,
): Promise<Result> {
  const manifest = readManifest(root) ?? { device: phone.device, files: {} };
  if (manifest.device !== phone.device) {
    throw new Error(
      `${root} is the backup of another iPhone. Rename that folder to keep it, then run this again to start a new one.`,
    );
  }
  const entries = manifest.files;

  const taken = new Set(
    Object.values(entries).map((entry) => entry.path.toLowerCase()),
  );
  const copies: { index: number; path: string }[] = [];
  const newFiles = new Map<string, number[]>();
  phone.files.forEach((file, index) => {
    const entry = entries[fileKey(file)];
    // Dates don't count: macOS can report them hours off (see isSame).
    if (!entry) {
      newFiles.set(file.asset, [...(newFiles.get(file.asset) ?? []), index]);
    } else if (
      entry.size !== file.size ||
      sizeOnDisk(join(root, entry.path)) !== file.size
    ) {
      copies.push({ index, path: entry.path });
    }
  });
  for (const indexes of newFiles.values()) {
    const files = indexes.map((index) => phone.files[index]);
    newPaths(root, files, taken).forEach((path, i) => {
      taken.add(path.toLowerCase());
      if (existsSync(join(root, path))) {
        entries[fileKey(files[i])] = { path, size: files[i].size };
      } else {
        copies.push({ index: indexes[i], path });
      }
    });
  }

  const total = copies.reduce(
    (sum, { index }) => sum + phone.files[index].size,
    0,
  );
  const disk = statfsSync(root);
  const free = freeBytes ?? disk.bavail * disk.bsize;
  if (copies.length && total + SPARE_BYTES > free) {
    throw new Error(
      `Not enough space: ${size(total)} to copy, ${size(free)} free, and ${size(SPARE_BYTES)} has to stay free.`,
    );
  }
  saveManifest(root, manifest);

  const partial = join(root, PARTIAL);
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial);
  if (copies.length) {
    log(`Copying ${count(copies.length)} (${size(total)})`);
  }
  let copied = 0;
  let done = 0;
  const failures: string[] = [];
  for (const { index, path } of copies) {
    const file = phone.files[index];
    progress(
      `[${copied + failures.length + 1}/${copies.length}] ${size(done)} of ${size(total)} · ${path}`,
    );
    try {
      const copy = join(partial, await phone.copy(index, partial));
      const got = sizeOnDisk(copy);
      if (got !== file.size) {
        throw new Error(`got ${got ?? 'no'} bytes instead of ${file.size}`);
      }
      // Photos sorts by the file's date when a photo has none inside.
      if (file.modified !== undefined) {
        const modified = new Date(file.modified);
        utimesSync(copy, modified, modified);
      }
      // An older version, or a file changed on the Mac.
      if (existsSync(join(root, path))) moveToRemoved(root, path, now);
      mkdirSync(dirname(join(root, path)), { recursive: true });
      renameSync(copy, join(root, path));
      entries[fileKey(file)] = { path, size: file.size };
      saveManifest(root, manifest);
      copied++;
    } catch (error) {
      if (error instanceof PhoneGoneError) throw error;
      failures.push(`${path}: ${(error as Error).message}`);
    }
    done += file.size;
  }
  progress('');
  log(copied ? `✅ Copied ${count(copied)}` : '✅ Nothing new to copy');

  if (failures.length) {
    log(`❌ ${count(failures.length)} couldn't be copied:`);
    for (const failure of failures.slice(0, 10)) log(`   ${failure}`);
    log('⚠️  Nothing was removed. Run this again to retry.');
    return { copied, removed: 0, failed: failures.length };
  }

  const present = new Set(phone.files.map(fileKey));
  const gone = Object.keys(entries).filter((key) => !present.has(key));
  let removed = 0;
  if (gone.length && phone.icloud) {
    log(
      `⚠️  ${count(gone.length)} no longer on the iPhone, but iCloud Photos is on, so they may only be in iCloud: kept`,
    );
  } else if (
    gone.length > MANY_FILES &&
    gone.length > Object.keys(entries).length * MANY_SHARE &&
    !(await confirm(
      `${gone.length} of ${Object.keys(entries).length} files are no longer on the iPhone. Move them to ${REMOVED}?`,
    ))
  ) {
    log(`⚠️  ${count(gone.length)} no longer on the iPhone: kept`);
  } else {
    for (const key of gone) {
      const { path } = entries[key];
      if (existsSync(join(root, path))) {
        moveToRemoved(root, path, now);
        removed++;
      }
      delete entries[key];
      saveManifest(root, manifest);
    }
    if (removed) {
      log(
        `🗑️  Moved ${count(removed)}, deleted or hidden on the iPhone, to ${REMOVED}/${dayName(now)}`,
      );
    }
  }

  const purged = purge(root, now);
  if (purged.length) {
    log(
      `🧹 Deleted what was removed over ${KEEP_REMOVED_DAYS} days ago: ${purged.join(', ')}`,
    );
  }
  return { copied, removed, failed: 0 };
}

// Deletes the Removed/<date> folders that are too old. Anything else in there
// isn't from this script.
function purge(root: string, now: Date): string[] {
  const removed = join(root, REMOVED);
  if (!existsSync(removed)) return [];
  const old = readdirSync(removed, { withFileTypes: true })
    .filter((item) => item.isDirectory())
    .map((item) => item.name)
    .filter((name) => {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(name)
        ? new Date(`${name}T00:00:00`)
        : undefined;
      return (
        day !== undefined &&
        now.getTime() - day.getTime() > (KEEP_REMOVED_DAYS + 1) * DAY_MS
      );
    });
  for (const name of old) rmSync(join(removed, name), { recursive: true });
  return old.sort();
}

// The phone was unplugged or its helper ended, so no other file can be copied.
export class PhoneGoneError extends Error {}

type Message = {
  status?: string;
  fatal?: string;
  device?: string;
  icloud?: boolean;
  files?: PhoneFile[];
  index?: number;
  name?: string;
  error?: string;
};

// Starts a helper that speaks the protocol of lib/iphone-photos.swift.
export async function connect(
  command: string[],
  onStatus: (text: string) => void,
): Promise<{ phone: Phone; close: () => void }> {
  const child = spawn(command[0], command.slice(1), {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const listed = Promise.withResolvers<Message>();
  let waiting: PromiseWithResolvers<string> | undefined;
  let gone: PhoneGoneError | undefined;
  const end = (message: string) => {
    gone ??= new PhoneGoneError(message);
    listed.reject(gone);
    waiting?.reject(gone);
  };
  child.on('error', (error) => end(error.message));
  child.stdin.on('error', () => {});
  createInterface({ input: child.stdout })
    .on('line', (line) => {
      const message: Message = JSON.parse(line);
      if (message.status) onStatus(message.status);
      else if (message.fatal) end(message.fatal);
      else if (message.files) listed.resolve(message);
      else if (message.name !== undefined) waiting?.resolve(message.name);
      else waiting?.reject(new Error(message.error));
    })
    .on('close', () => end('The connection to the iPhone ended.'));

  const { device = '', icloud = true, files = [] } = await listed.promise;
  const copy = async (index: number, folder: string) => {
    if (gone) throw gone;
    waiting = Promise.withResolvers<string>();
    // Far slower than a cable should be: the phone stopped answering.
    const seconds = 60 + files[index].size / 1e6;
    const timer = setTimeout(
      () => end('The iPhone stopped answering.'),
      seconds * 1000,
    );
    child.stdin.write(`${index}\t${folder}\n`);
    try {
      return await waiting.promise;
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    phone: { device, icloud, files, copy },
    close: () => {
      child.stdin.end();
      child.kill();
    },
  };
}

async function askInTerminal(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const prompt = createPrompt({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`  ${question} [y/N] `);
  prompt.close();
  return /^y(es)?$/i.test(answer.trim());
}

async function main(): Promise<void> {
  const folder = process.argv.slice(2).join(' ').trim();
  const root = folder
    ? resolve(folder.replace(/^~(?=\/|$)/, homedir()))
    : join(homedir(), 'Pictures', 'iPhone Backup');
  // Without this, a disk that isn't connected becomes a folder on the Mac's.
  if (folder && !existsSync(dirname(root))) {
    throw new Error(`${dirname(root)} doesn't exist. Is the disk connected?`);
  }

  console.log('◆ iPhone Photos Backup');
  console.log('\n📱 Reading the iPhone');
  const helper = join(import.meta.dirname, '../lib/iphone-photos.swift');
  // caffeinate keeps the Mac awake during a long copy.
  const { phone, close } = await connect(
    ['caffeinate', '-i', 'swift', helper],
    (status) => console.log(`  ⏳ ${status}`),
  );
  try {
    const photos = new Set(phone.files.map((file) => file.asset)).size;
    const bytes = phone.files.reduce((sum, file) => sum + file.size, 0);
    console.log(`  ✅ ${photos} photos and videos (${size(bytes)})`);

    console.log(`\n🖼️  Backing up to ${root}`);
    const { failed } = await backup(phone, root, {
      confirm: askInTerminal,
      log: (line) => console.log(`  ${line}`),
      progress: (line) => {
        if (!process.stdout.isTTY) return;
        const width = process.stdout.columns - 3;
        process.stdout.write(
          `\r\x1b[2K${line ? `  ${line.slice(0, width)}` : ''}`,
        );
      },
    });
    if (failed) process.exitCode = 1;
    else console.log('\n🎉 Done!');
  } finally {
    close();
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`\n  ❌ ${error.message}`);
    process.exit(1);
  });
}
