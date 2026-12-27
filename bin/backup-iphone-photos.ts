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
// Library/ has what the files don't: the dates shown in Photos, favorites,
// locations and albums in library.json, and the phone's whole Photos database.
// The year and month folders and the files' dates follow the date in Photos. When
// you change it there, the new date is also written inside the copy, and the
// original isn't kept. Reading that database isn't
// supported by Apple: when it fails, the photos are still copied.
//
// Apple's API doesn't list the Hidden album or Recently Deleted, so a photo you
// hide counts as gone.

import { execFile, spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createInterface as createPrompt } from 'node:readline/promises';
import { promisify } from 'node:util';
import {
  type Library,
  type LibraryPhoto,
  readLibrary,
  saveDatabase,
} from '../lib/iphone-library.ts';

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
const LIBRARY = 'Library';

export type PhoneFile = {
  // The photo it belongs to: a Live Photo or an edited one has several files.
  asset: string;
  name: string;
  size: number;
  // Milliseconds since 1970.
  created?: number;
  modified?: number;
  // The date shown in Photos, which the user can change.
  shown?: number;
  changed?: boolean;
};

export type Phone = {
  device: string;
  // With iCloud Photos on, the phone may not have every original.
  icloud: boolean;
  files: PhoneFile[];
  // Copies files[index] into a folder and returns the new file's name.
  copy: (index: number, folder: string) => Promise<string>;
};

type Entry = {
  path: string;
  // On the phone.
  size: number;
  // The date written inside the copy, and the size it has since then.
  dated?: number;
  datedSize?: number;
};

// The files this script copied. Any other file in the folder isn't its own.
type Manifest = { device: string; files: Record<string, Entry> };

export type Options = {
  now?: Date;
  library?: { data: Library; database: string };
  freeBytes?: number;
  // Writes a photo's date inside a new copy of the file.
  writeDate?: (from: string, to: string, photo: LibraryPhoto) => Promise<void>;
  confirm?: (question: string) => Promise<boolean>;
  log?: (line: string) => void;
  progress?: (line: string) => void;
};

export type Result = { copied: number; removed: number; failed: number };

// The ID in the Photos database: the phone sends "<id>/L0/001".
const photoId = (file: PhoneFile) => file.asset.split('/')[0];

const dateOf = (file: PhoneFile) => file.shown ?? file.created ?? file.modified;

function folderOf(file: PhoneFile): string {
  const date = dateOf(file);
  if (date === undefined) return 'No date';
  const at = new Date(date);
  return join(String(at.getFullYear()), pad(at.getMonth() + 1));
}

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

// Same size and date. Without the Photos database, dates come without a time zone
// and can be off by whole quarters of an hour.
function isSame(path: string, file: PhoneFile): boolean {
  const date = dateOf(file);
  const size = sizeOnDisk(path);
  if (date === undefined || size === undefined) return false;
  // Writing the date inside changed its size.
  if (size !== file.size && !file.changed) return false;
  const quarter = 15 * 60_000;
  const off = Math.abs(lstatSync(path).mtimeMs - date);
  const rest = off % quarter;
  return off < DAY_MS + 2000 && Math.min(rest, quarter - rest) < 2000;
}

// Whether the backup still has the file as it is on the phone.
function isIntact(root: string, entry: Entry, file: PhoneFile): boolean {
  return (
    entry.size === file.size &&
    sizeOnDisk(join(root, entry.path)) === (entry.datedSize ?? entry.size)
  );
}

// Sets the dates Finder shows as created and modified.
function setDate(path: string, file: PhoneFile, partial: string): void {
  const time = dateOf(file);
  if (time === undefined) return;
  const date = new Date(time);
  const { mtimeMs, birthtimeMs } = lstatSync(path);
  if (Math.abs(mtimeMs - time) >= 2000) utimesSync(path, date, date);
  // On macOS that also moves the creation date, but only back. A copy gets a
  // new one.
  if (process.platform === 'darwin' && birthtimeMs < time - 2000) {
    const copy = join(partial, 'dated');
    copyFileSync(path, copy);
    utimesSync(copy, date, date);
    renameSync(copy, path);
  }
}

// Where the new files of one photo go: <year>/<month>/<name>. They share the
// number that tells them apart from another photo's files, so a Live Photo's
// image and video keep the same name.
function newPaths(
  root: string,
  files: PhoneFile[],
  used: Set<string>,
): string[] {
  for (let number = 1; ; number++) {
    const paths = files.map((file) => {
      const name = file.name.replace(/[/:]/g, '_').replace(/^\./, '_');
      return join(folderOf(file), numbered(name, number));
    });
    const free = paths.every(
      (path, i) =>
        !used.has(path.toLowerCase()) &&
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

async function writeDateInside(
  from: string,
  to: string,
  { date, offset }: LibraryPhoto,
): Promise<void> {
  const helper = join(import.meta.dirname, '../lib/set-photo-date.swift');
  const args = [helper, from, to, String(date / 1000), String(offset)];
  await promisify(execFile)('swift', args).catch((error) => {
    throw new Error((error.stderr || error.message).trim());
  });
}

async function sync(
  phone: Phone,
  root: string,
  {
    now = new Date(),
    library,
    freeBytes,
    writeDate = writeDateInside,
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
  const files = phone.files.map((file) => {
    const shown = library?.data.photos[photoId(file)];
    return { ...file, shown: shown?.date, changed: shown?.changed };
  });

  const used = new Set(
    Object.values(entries).map((entry) => entry.path.toLowerCase()),
  );

  const partial = join(root, PARTIAL);
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial);

  // Writes the date in Photos inside a file, when the user changed it there.
  // Returns whether it did. A file that can't have it keeps its own.
  const undated: string[] = [];
  const dateInside = async (path: string, file: PhoneFile, entry: Entry) => {
    const shown = library?.data.photos[photoId(file)];
    if (!shown || extname(file.name).toUpperCase() === '.AAE') return false;
    // Also when it was changed back to the original.
    if (!shown.changed && entry.dated === undefined) return false;
    if (entry.dated === shown.date) return false;
    const copy = join(partial, `dated${extname(file.name)}`);
    try {
      await writeDate(path, copy, shown);
    } catch (error) {
      undated.push(`${entry.path}: ${(error as Error).message}`);
      return false;
    }
    renameSync(copy, path);
    entry.dated = shown.date;
    entry.datedSize = sizeOnDisk(path);
    return true;
  };

  // Follows dates changed in Photos.
  const redated = new Set<PhoneFile>();
  const moves: PhoneFile[] = [];
  for (const file of files) {
    const entry = entries[fileKey(file)];
    if (!entry || file.shown === undefined || !isIntact(root, entry, file)) {
      continue;
    }
    const path = join(root, entry.path);
    if (await dateInside(path, file, entry)) {
      saveManifest(root, manifest);
      redated.add(file);
    }
    setDate(path, file, partial);
    if (dirname(entry.path) !== folderOf(file)) {
      moves.push(file);
      redated.add(file);
    }
  }
  for (const moved of Map.groupBy(moves, (file) => file.asset).values()) {
    newPaths(root, moved, used).forEach((path, i) => {
      const entry = entries[fileKey(moved[i])];
      mkdirSync(dirname(join(root, path)), { recursive: true });
      renameSync(join(root, entry.path), join(root, path));
      used.delete(entry.path.toLowerCase());
      used.add(path.toLowerCase());
      entry.path = path;
      saveManifest(root, manifest);
    });
  }
  if (redated.size) {
    log(`📅 Updated ${count(redated.size)} whose date changed in Photos`);
  }

  const copies: { index: number; path: string }[] = [];
  const newFiles = new Map<string, number[]>();
  files.forEach((file, index) => {
    const entry = entries[fileKey(file)];
    // Dates don't count: macOS can report them hours off (see isSame).
    if (!entry) {
      newFiles.set(file.asset, [...(newFiles.get(file.asset) ?? []), index]);
    } else if (!isIntact(root, entry, file)) {
      copies.push({ index, path: entry.path });
    }
  });
  for (const indexes of newFiles.values()) {
    const added = indexes.map((index) => files[index]);
    newPaths(root, added, used).forEach((path, i) => {
      used.add(path.toLowerCase());
      if (existsSync(join(root, path))) {
        const { size, changed, shown } = added[i];
        const datedSize = sizeOnDisk(join(root, path));
        entries[fileKey(added[i])] =
          changed && datedSize !== size
            ? { path, size, dated: shown, datedSize }
            : { path, size };
      } else {
        copies.push({ index: indexes[i], path });
      }
    });
  }

  const total = copies.reduce((sum, { index }) => sum + files[index].size, 0);
  const disk = statfsSync(root);
  const free = freeBytes ?? disk.bavail * disk.bsize;
  if (copies.length && total + SPARE_BYTES > free) {
    throw new Error(
      `Not enough space: ${size(total)} to copy, ${size(free)} free, and ${size(SPARE_BYTES)} has to stay free.`,
    );
  }
  saveManifest(root, manifest);

  if (copies.length) {
    log(`Copying ${count(copies.length)} (${size(total)})`);
  }
  let copied = 0;
  let done = 0;
  const failures: string[] = [];
  for (const { index, path } of copies) {
    const file = files[index];
    progress(
      `[${copied + failures.length + 1}/${copies.length}] ${size(done)} of ${size(total)} · ${path}`,
    );
    try {
      const copy = join(partial, await phone.copy(index, partial));
      const got = sizeOnDisk(copy);
      if (got !== file.size) {
        throw new Error(`got ${got ?? 'no'} bytes instead of ${file.size}`);
      }
      const entry: Entry = { path, size: file.size };
      await dateInside(copy, file, entry);
      // Photos sorts by the file's date when a photo has none inside.
      setDate(copy, file, partial);
      // An older version, or a file changed on the Mac.
      if (existsSync(join(root, path))) moveToRemoved(root, path, now);
      mkdirSync(dirname(join(root, path)), { recursive: true });
      renameSync(copy, join(root, path));
      entries[fileKey(file)] = entry;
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

  if (undated.length) {
    log(
      `⚠️  Couldn't write the date in Photos inside ${count(undated.length)}, only in Finder:`,
    );
    for (const problem of undated.slice(0, 10)) log(`   ${problem}`);
  }

  if (failures.length) {
    log(`❌ ${count(failures.length)} couldn't be copied:`);
    for (const failure of failures.slice(0, 10)) log(`   ${failure}`);
    log('⚠️  Nothing was removed. Run this again to retry.');
    return { copied, removed: 0, failed: failures.length };
  }

  const present = new Set(files.map(fileKey));
  const gone = Object.keys(entries).filter((key) => !present.has(key));
  let removed = 0;
  let kept = false;
  if (gone.length && phone.icloud) {
    log(
      `⚠️  ${count(gone.length)} no longer on the iPhone, but iCloud Photos is on, so they may only be in iCloud: kept`,
    );
    kept = true;
  } else if (
    gone.length > MANY_FILES &&
    gone.length > Object.keys(entries).length * MANY_SHARE &&
    !(await confirm(
      `${gone.length} of ${Object.keys(entries).length} files are no longer on the iPhone. Move them to ${REMOVED}?`,
    ))
  ) {
    log(`⚠️  ${count(gone.length)} no longer on the iPhone: kept`);
    kept = true;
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

  // Matches the photos in the folder, so it waits when some were kept.
  if (library && !kept) {
    const folder = join(root, LIBRARY);
    mkdirSync(folder, { recursive: true });
    saveDatabase(library.database, join(folder, 'Photos.sqlite'));
    const path = join(folder, 'library.json');
    writeFileSync(`${path}.new`, JSON.stringify(library.data, null, 1));
    renameSync(`${path}.new`, path);
    log(`✅ Saved dates, favorites and ${library.data.albums.length} albums`);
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

// Copies the phone's Photos database to a folder and reads it.
async function fetchLibrary(phone: Phone, folder: string) {
  const helper = join(
    import.meta.dirname,
    '../lib/iphone-photos-database.swift',
  );
  await promisify(execFile)('swift', [helper, folder], { timeout: 120_000 });
  const database = join(folder, 'Photos.sqlite');
  const data = readLibrary(database);
  const known = phone.files.filter((file) => data.photos[photoId(file)]);
  if (known.length < phone.files.length / 2) {
    throw new Error("it doesn't have the same photos");
  }
  return { data, database };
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
  const temporary = mkdtempSync(join(tmpdir(), 'iphone-photos-'));
  // Also after Ctrl-C, so no copy of the Photos database stays behind.
  process.on('exit', () => rmSync(temporary, { recursive: true, force: true }));
  process.on('SIGINT', () => process.exit(130));
  try {
    const photos = new Set(phone.files.map((file) => file.asset)).size;
    const bytes = phone.files.reduce((sum, file) => sum + file.size, 0);
    console.log(`  ✅ ${photos} photos and videos (${size(bytes)})`);
    const library = await fetchLibrary(phone, temporary).catch((error) => {
      const reason = (error.stderr || error.message).trim();
      console.log(
        `  ⚠️  Couldn't read the dates in Photos, favorites and albums: ${reason}`,
      );
      return undefined;
    });

    console.log(`\n🖼️  Backing up to ${root}`);
    const { failed } = await backup(phone, root, {
      library,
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
