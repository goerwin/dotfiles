import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readLibrary } from '../../lib/iphone-library.ts';
import {
  backup,
  connect,
  type Options,
  type Phone,
  PhoneGoneError,
} from '../backup-iphone-photos.ts';

const now = new Date('2026-12-26T12:00:00');
const taken = new Date('2025-04-18T12:00:00').getTime();

type Photo = {
  asset: string;
  name: string;
  content?: string;
  created?: number;
  modified?: number;
};

const photo = (asset: string, name: string, more: Partial<Photo> = {}) => ({
  asset,
  name,
  content: `${asset} ${name}`,
  created: taken,
  modified: taken,
  ...more,
});

// A phone whose files hold their `content`. `broken` ones arrive cut short.
function makePhone(
  photos: Photo[],
  {
    broken = [] as string[],
    ...more
  }: Partial<Phone> & { broken?: string[] } = {},
): Phone & { copies: string[] } {
  const copies: string[] = [];
  return {
    device: 'my-iphone',
    icloud: false,
    files: photos.map(({ content = '', ...file }) => ({
      ...file,
      size: content.length,
    })),
    copies,
    copy: async (index, folder) => {
      const { name, content = '' } = photos[index];
      copies.push(name);
      writeFileSync(
        join(folder, name),
        broken.includes(name) ? content.slice(1) : content,
      );
      return name;
    },
    ...more,
  };
}

const makeRoot = () => mkdtempSync(join(tmpdir(), 'iphone-photos-'));

const run = async (root: string, phone: Phone, options: Options = {}) => {
  const lines: string[] = [];
  const result = await backup(phone, root, {
    now,
    log: (line) => lines.push(line),
    ...options,
  });
  return { ...result, output: lines.join('\n') };
};

// The files of the backup, without the script's own.
const tree = (root: string) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((item) => item.isFile() && item.name !== '.iphone-backup.json')
    .map((item) => join(item.parentPath, item.name).slice(root.length + 1))
    .sort();

const many = (length: number) =>
  Array.from({ length }, (_, i) => photo(`P${i}`, `IMG_${i}.HEIC`));

test('copies everything into year and month folders, with its date', async () => {
  const root = makeRoot();
  const result = await run(
    root,
    makePhone([
      photo('A', 'IMG_1.HEIC'),
      photo('A', 'IMG_1.MOV'),
      photo('B', 'IMG_2.PNG', { created: undefined, modified: undefined }),
    ]),
  );
  assert.equal(result.copied, 3);
  assert.deepEqual(tree(root), [
    '2025/04/IMG_1.HEIC',
    '2025/04/IMG_1.MOV',
    'No date/IMG_2.PNG',
  ]);
  assert.equal(statSync(join(root, '2025/04/IMG_1.HEIC')).mtimeMs, taken);
});

test('copies only what is new on the next run', async () => {
  const root = makeRoot();
  const first = photo('A', 'IMG_1.HEIC');
  await run(root, makePhone([first]));
  const phone = makePhone([first, photo('B', 'IMG_2.HEIC')]);
  await run(root, phone);
  assert.deepEqual(phone.copies, ['IMG_2.HEIC']);
});

test('moves what is gone from the phone to Removed', async () => {
  const root = makeRoot();
  const kept = photo('A', 'IMG_1.HEIC');
  await run(root, makePhone([kept, photo('B', 'IMG_2.HEIC')]));
  const result = await run(root, makePhone([kept]));
  assert.equal(result.removed, 1);
  assert.deepEqual(tree(root), [
    '2025/04/IMG_1.HEIC',
    'Removed/2026-12-26/2025/04/IMG_2.HEIC',
  ]);
  assert.equal((await run(root, makePhone([kept]))).removed, 0);
});

test('copies a photo again when it comes back from Recently Deleted', async () => {
  const root = makeRoot();
  const both = [photo('A', 'IMG_1.HEIC'), photo('B', 'IMG_2.HEIC')];
  await run(root, makePhone(both));
  await run(root, makePhone(both.slice(0, 1)));
  await run(root, makePhone(both));
  assert.ok(existsSync(join(root, '2025/04/IMG_2.HEIC')));
});

test('removes nothing when a copy fails, and retries it', async () => {
  const root = makeRoot();
  await run(root, makePhone([photo('A', 'IMG_1.HEIC')]));
  const next = [photo('B', 'IMG_2.HEIC'), photo('C', 'IMG_3.HEIC')];
  const result = await run(root, makePhone(next, { broken: ['IMG_2.HEIC'] }));
  assert.deepEqual([result.copied, result.removed, result.failed], [1, 0, 1]);
  assert.match(result.output, /IMG_2\.HEIC: got 11 bytes instead of 12/);
  assert.deepEqual(tree(root), ['2025/04/IMG_1.HEIC', '2025/04/IMG_3.HEIC']);

  const phone = makePhone(next);
  assert.equal((await run(root, phone)).removed, 1);
  assert.deepEqual(phone.copies, ['IMG_2.HEIC']);
});

test('stops when the phone is gone, and keeps what it copied', async () => {
  const root = makeRoot();
  await run(root, makePhone([photo('A', 'IMG_1.HEIC')]));
  const next = [photo('B', 'IMG_2.HEIC'), photo('C', 'IMG_3.HEIC')];
  const phone = makePhone(next);
  const { copy } = phone;
  phone.copy = async (index, folder) => {
    if (index === 1) throw new PhoneGoneError('unplugged');
    return copy(index, folder);
  };
  await assert.rejects(run(root, phone), /unplugged/);
  assert.deepEqual(tree(root), ['2025/04/IMG_1.HEIC', '2025/04/IMG_2.HEIC']);

  const retry = makePhone(next);
  await run(root, retry);
  assert.deepEqual(retry.copies, ['IMG_3.HEIC']);
});

test('changes nothing when the phone lists no photos', async () => {
  const root = makeRoot();
  await run(root, makePhone([photo('A', 'IMG_1.HEIC')]));
  await assert.rejects(run(root, makePhone([])), /lists no photos/);
  assert.deepEqual(tree(root), ['2025/04/IMG_1.HEIC']);
});

test('refuses the backup of another iPhone', async () => {
  const root = makeRoot();
  await run(root, makePhone([photo('A', 'IMG_1.HEIC')]));
  const other = makePhone([photo('B', 'IMG_2.HEIC')], { device: 'new-iphone' });
  await assert.rejects(run(root, other), /another iPhone/);
  assert.deepEqual(tree(root), ['2025/04/IMG_1.HEIC']);
});

test('asks before removing many files', async () => {
  const root = makeRoot();
  await run(root, makePhone(many(30)));
  const few = makePhone(many(5));
  const kept = await run(root, few);
  assert.equal(kept.removed, 0);
  assert.match(kept.output, /25 files no longer on the iPhone: kept/);

  const questions: string[] = [];
  const confirm = async (question: string) => questions.push(question) > 0;
  assert.equal((await run(root, few, { confirm })).removed, 25);
  assert.match(questions[0], /^25 of 30 files/);
});

test('removes nothing when iCloud Photos is on', async () => {
  const root = makeRoot();
  await run(root, makePhone(many(3)));
  const result = await run(root, makePhone(many(2), { icloud: true }));
  assert.equal(result.removed, 0);
  assert.equal(tree(root).length, 3);
});

test('gives photos with the same name their own number, and keeps pairs together', async () => {
  const root = makeRoot();
  const files = [
    photo('A', 'IMG_1.HEIC'),
    photo('B', 'IMG_1.heic'),
    photo('B', 'IMG_1.MOV'),
  ];
  await run(root, makePhone(files));
  assert.deepEqual(tree(root), [
    '2025/04/IMG_1 (2).MOV',
    '2025/04/IMG_1 (2).heic',
    '2025/04/IMG_1.HEIC',
  ]);
  assert.equal(
    readFileSync(join(root, '2025/04/IMG_1.HEIC'), 'utf8'),
    'A IMG_1.HEIC',
  );
});

test('copies an edited photo again and keeps the old version in Removed', async () => {
  const root = makeRoot();
  await run(root, makePhone([photo('A', 'IMG_E1.HEIC')]));
  const edited = photo('A', 'IMG_E1.HEIC', { content: 'a new edit' });
  await run(root, makePhone([edited]));
  assert.equal(
    readFileSync(join(root, '2025/04/IMG_E1.HEIC'), 'utf8'),
    'a new edit',
  );
  assert.ok(existsSync(join(root, 'Removed/2026-12-26/2025/04/IMG_E1.HEIC')));
});

test('copies again a file that was deleted on the Mac', async () => {
  const root = makeRoot();
  const phone = makePhone(many(2));
  await run(root, phone);
  rmSync(join(root, '2025/04/IMG_1.HEIC'));
  assert.equal((await run(root, phone)).copied, 1);
  assert.equal(tree(root).length, 2);
});

test("leaves the user's own files alone", async () => {
  const root = makeRoot();
  mkdirSync(join(root, '2025/04'), { recursive: true });
  writeFileSync(join(root, '2025/04/IMG_1.HEIC'), 'mine');
  await run(root, makePhone([photo('A', 'IMG_1.HEIC'), photo('B', 'b.png')]));
  await run(root, makePhone([photo('B', 'b.png')]));
  assert.equal(readFileSync(join(root, '2025/04/IMG_1.HEIC'), 'utf8'), 'mine');
  assert.ok(existsSync(join(root, '2025/04/IMG_1 (2).HEIC')) === false);
});

test('recognizes its files after losing the manifest', async () => {
  const root = makeRoot();
  await run(root, makePhone(many(3)));
  rmSync(join(root, '.iphone-backup.json'));
  const phone = makePhone(many(3));
  await run(root, phone);
  assert.deepEqual(phone.copies, []);
  assert.equal((await run(root, makePhone(many(2)))).removed, 1);
});

// The phone's dates have no time zone, so macOS can report them hours off.
test('copies nothing again when all dates shift by hours', async () => {
  const root = makeRoot();
  await run(root, makePhone(many(3)));
  const shifted = many(3).map((file) => ({
    ...file,
    created: taken + 2 * 3_600_000,
    modified: taken + 2 * 3_600_000,
  }));
  const phone = makePhone(shifted);
  await run(root, phone);
  rmSync(join(root, '.iphone-backup.json'));
  await run(root, phone);
  assert.deepEqual(phone.copies, []);
  assert.equal(tree(root).length, 3);
});

test('refuses a damaged manifest', async () => {
  const root = makeRoot();
  writeFileSync(join(root, '.iphone-backup.json'), '{"device"');
  await assert.rejects(run(root, makePhone(many(1))), /is damaged/);
});

test('copies nothing when it would fill the disk', async () => {
  const root = makeRoot();
  await assert.rejects(
    run(root, makePhone(many(1)), { freeBytes: 5e9 }),
    /Not enough space/,
  );
  assert.deepEqual(tree(root), []);
});

test('deletes what was removed over 30 days ago, and nothing else', async () => {
  const root = makeRoot();
  for (const folder of ['2026-11-24', '2026-11-26', 'keep', '2020-99-99']) {
    mkdirSync(join(root, 'Removed', folder), { recursive: true });
  }
  await run(root, makePhone(many(1), { broken: ['IMG_0.HEIC'] }));
  assert.ok(existsSync(join(root, 'Removed/2026-11-24')));
  await run(root, makePhone(many(1)));
  assert.deepEqual(readdirSync(join(root, 'Removed')).sort(), [
    '2020-99-99',
    '2026-11-26',
    'keep',
  ]);
});

test('does not run twice on the same folder, but ignores an old lock', async () => {
  const root = makeRoot();
  writeFileSync(join(root, '.lock'), String(process.pid));
  await assert.rejects(run(root, makePhone(many(1))), /Another backup/);
  writeFileSync(join(root, '.lock'), '');
  assert.equal((await run(root, makePhone(many(1)))).copied, 1);
  assert.ok(!existsSync(join(root, '.lock')));
});

// A Photos database with the tables and columns the script reads.
function makeDatabase(joinTable = 'Z_35ASSETS'): string {
  const path = join(makeRoot(), 'Photos.sqlite');
  const database = new DatabaseSync(path);
  database.exec(`
    CREATE TABLE ZASSET (Z_PK INTEGER, ZUUID TEXT, ZDATECREATED REAL, ZFAVORITE INTEGER,
      ZLATITUDE REAL, ZLONGITUDE REAL, ZTRASHEDSTATE INTEGER, ZHIDDEN INTEGER);
    INSERT INTO ZASSET VALUES (1, 'A', 0, 1, 4.6, -74.1, 0, 0), (2, 'B', 86400, 0, -180, -180, 0, 0),
      (3, 'TRASHED', 0, 0, NULL, NULL, 1, 0), (4, 'HIDDEN', 0, 0, NULL, NULL, 0, 1);
    CREATE TABLE ZADDITIONALASSETATTRIBUTES (ZASSET INTEGER, ZTIMEZONEOFFSET INTEGER, ZEXIFTIMESTAMPSTRING TEXT);
    INSERT INTO ZADDITIONALASSETATTRIBUTES VALUES (1, -18000, '2000:12:31 19:00:00'), (2, 3600, '2026:11:12 00:48:20');
    CREATE TABLE ZGENERICALBUM (Z_PK INTEGER, ZKIND INTEGER, ZTITLE TEXT, ZTRASHEDSTATE INTEGER,
      ZPARENTFOLDER INTEGER, Z_FOK_PARENTFOLDER INTEGER);
    INSERT INTO ZGENERICALBUM VALUES (9, 3999, NULL, 0, NULL, 0), (8, 4000, 'Trips', 0, 9, 1),
      (7, 2, 'Rome', 0, 8, 3), (6, 2, 'Food', 0, 9, 2), (5, 2, 'Deleted', 1, 9, 1);
    CREATE TABLE ${joinTable} (Z_35ALBUMS INTEGER, Z_3ASSETS INTEGER, Z_FOK_3ASSETS INTEGER);
    INSERT INTO ${joinTable} VALUES (7, 1, 20), (7, 2, 10), (7, 3, 5), (6, 1, 1), (5, 1, 1);
  `);
  database.close();
  return path;
}

test('reads dates, favorites, locations and albums from the Photos database', () => {
  assert.deepEqual(readLibrary(makeDatabase()), {
    photos: {
      A: {
        date: Date.parse('2001-01-01T00:00:00Z'),
        offset: -18000,
        changed: false,
        favorite: true,
        latitude: 4.6,
        longitude: -74.1,
      },
      B: {
        date: Date.parse('2001-01-02T00:00:00Z'),
        offset: 3600,
        changed: true,
        favorite: false,
      },
    },
    albums: [
      { name: 'Food', photos: ['A'] },
      { name: 'Rome', folder: 'Trips', photos: ['B', 'A'] },
    ],
  });
  assert.throws(() => readLibrary(makeDatabase('OTHER')), /the albums moved/);
});

const makeLibrary = (dates: Record<string, string>, changed = false) => ({
  database: makeDatabase(),
  data: {
    photos: Object.fromEntries(
      Object.entries(dates).map(([id, date]) => [
        id,
        { date: Date.parse(date), offset: 0, changed, favorite: false },
      ]),
    ),
    albums: [],
  },
});

const pair = [photo('A/L0/001', 'IMG_1.HEIC'), photo('A/L0/001', 'IMG_1.MOV')];

test('uses the date shown in Photos, and saves it with the albums', async () => {
  const root = makeRoot();
  const library = makeLibrary({ A: '2024-02-09T12:00:00' });
  await run(root, makePhone(pair), { library });
  assert.deepEqual(tree(root), [
    '2024/02/IMG_1.HEIC',
    '2024/02/IMG_1.MOV',
    'Library/Photos.sqlite',
    'Library/library.json',
  ]);
  assert.equal(
    statSync(join(root, '2024/02/IMG_1.HEIC')).mtimeMs,
    Date.parse('2024-02-09T12:00:00'),
  );
  assert.deepEqual(
    JSON.parse(readFileSync(join(root, 'Library/library.json'), 'utf8')),
    library.data,
  );
  assert.equal(
    readLibrary(join(root, 'Library/Photos.sqlite')).albums.length,
    2,
  );
});

test('moves a photo whose date changed in Photos, without copying it again', async () => {
  const root = makeRoot();
  await run(root, makePhone(pair));
  const phone = makePhone(pair);
  const library = makeLibrary({ A: '2024-02-09T12:00:00' });
  await run(root, phone, { library });
  // Without the database, the phone sends the original date again.
  await run(root, phone);
  assert.deepEqual(phone.copies, []);
  assert.deepEqual(
    tree(root).filter((path) => !path.startsWith('Library')),
    ['2024/02/IMG_1.HEIC', '2024/02/IMG_1.MOV'],
  );
  assert.equal(
    statSync(join(root, '2024/02/IMG_1.MOV')).mtimeMs,
    Date.parse('2024-02-09T12:00:00'),
  );
});

// Only macOS lets a file's creation date change.
test('Finder shows the date in Photos as created, also after moving it forward', {
  skip: process.platform !== 'darwin',
}, async () => {
  const root = makeRoot();
  const phone = makePhone([photo('A', 'IMG_1.HEIC')]);
  for (const date of ['2024-02-09T12:00:00', '2025-06-01T12:00:00']) {
    await run(root, phone, { library: makeLibrary({ A: date }) });
    const path = join(root, date.slice(0, 4), date.slice(5, 7), 'IMG_1.HEIC');
    const { birthtimeMs, mtimeMs } = statSync(path);
    assert.deepEqual(
      [birthtimeMs, mtimeMs],
      [Date.parse(date), Date.parse(date)],
    );
    assert.equal(readFileSync(path, 'utf8'), 'A IMG_1.HEIC');
  }
  assert.deepEqual(phone.copies, ['IMG_1.HEIC']);
});

// Stands for the real one, which needs macOS: adds the date to the content.
const writeDate: Options['writeDate'] = async (from, to, { date }) =>
  writeFileSync(
    to,
    `${readFileSync(from, 'utf8').split('|')[0]}|${new Date(date).getFullYear()}`,
  );

test('writes a date changed in Photos inside the file, once', async () => {
  const root = makeRoot();
  const files = [photo('A', 'IMG_1.HEIC'), photo('A', 'IMG_1.AAE')];
  const inside = (path: string) => readFileSync(join(root, path), 'utf8');
  const phone = makePhone(files);
  const at = (date: string, changed: boolean) =>
    run(root, phone, { library: makeLibrary({ A: date }, changed), writeDate });

  await at('2025-04-18T12:00:00', false);
  assert.equal(inside('2025/04/IMG_1.HEIC'), 'A IMG_1.HEIC');

  const changed = await at('2024-02-09T12:00:00', true);
  assert.match(changed.output, /Updated 2 files whose date changed/);
  assert.equal(inside('2024/02/IMG_1.HEIC'), 'A IMG_1.HEIC|2024');
  assert.equal(inside('2024/02/IMG_1.AAE'), 'A IMG_1.AAE');

  const again = await at('2024-02-09T12:00:00', true);
  assert.doesNotMatch(again.output, /Updated/);

  await at('2025-04-18T12:00:00', false);
  assert.equal(inside('2025/04/IMG_1.HEIC'), 'A IMG_1.HEIC|2025');
  assert.deepEqual(phone.copies, ['IMG_1.HEIC', 'IMG_1.AAE']);
  assert.ok(!existsSync(join(root, 'Removed')));
});

test('writes the date in new files too, and recognizes them without the manifest', async () => {
  const root = makeRoot();
  const phone = makePhone([photo('A', 'IMG_1.HEIC')]);
  const library = makeLibrary({ A: '2024-02-09T12:00:00' }, true);
  await run(root, phone, { library, writeDate });
  rmSync(join(root, '.iphone-backup.json'));
  await run(root, phone, { library, writeDate });
  await run(root, phone, { library, writeDate });
  assert.deepEqual(phone.copies, ['IMG_1.HEIC']);
  assert.equal(
    readFileSync(join(root, '2024/02/IMG_1.HEIC'), 'utf8'),
    'A IMG_1.HEIC|2024',
  );
});

test('keeps the photo when its date cannot be written inside', async () => {
  const root = makeRoot();
  const result = await run(root, makePhone([photo('A', 'IMG_1.HEIC')]), {
    library: makeLibrary({ A: '2024-02-09T12:00:00' }, true),
    writeDate: async () => {
      throw new Error('not supported');
    },
  });
  assert.deepEqual([result.copied, result.failed], [1, 0]);
  assert.match(result.output, /IMG_1\.HEIC: not supported/);
  assert.equal(
    readFileSync(join(root, '2024/02/IMG_1.HEIC'), 'utf8'),
    'A IMG_1.HEIC',
  );
});

// ImageIO writes the date in a JPEG, but not over the one a HEIC already has.
test('sets the date inside real images', {
  skip: process.platform !== 'darwin',
}, () => {
  const folder = makeRoot();
  const path = (name: string) => join(folder, name);
  const pixel =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  writeFileSync(path('small.png'), Buffer.from(pixel, 'base64'));
  // EXIF dates are plain text.
  const dates = (name: string) => {
    const text = readFileSync(path(name), 'latin1');
    return [...new Set(text.match(/\d{4}:\d\d:\d\d \d\d:\d\d:\d\d/g))];
  };
  const run = (command: string, ...args: string[]) =>
    execFileSync(command, args, { encoding: 'utf8', stdio: 'pipe' });
  const setDate = (from: string, to: string, date: string) =>
    run(
      'swift',
      join(import.meta.dirname, '../../lib/set-photo-date.swift'),
      path(from),
      path(to),
      String(Date.parse(date) / 1000),
      '-18000',
    );
  run(
    'sips',
    '-z',
    '64',
    '64',
    '-s',
    'format',
    'jpeg',
    path('small.png'),
    '--out',
    path('a.jpg'),
  );
  setDate('a.jpg', 'dated.jpg', '2012-03-04T15:00:00Z');
  run(
    'sips',
    '-s',
    'format',
    'heic',
    path('dated.jpg'),
    '--out',
    path('b.heic'),
  );
  assert.deepEqual(dates('b.heic'), ['2012:03:04 10:00:00']);
  setDate('b.heic', 'dated.heic', '2024-02-09T14:48:00Z');
  assert.deepEqual(dates('dated.heic'), ['2024:02:09 09:48:00']);
});

test('keeps the last saved albums when photos were kept or a copy failed', async () => {
  const root = makeRoot();
  const library = makeLibrary({ P0: '2024-02-09T12:00:00' });
  await run(root, makePhone(many(30)), { library });
  const path = join(root, 'Library/library.json');
  const saved = readFileSync(path, 'utf8');
  const other = { library: makeLibrary({}) };
  await run(root, makePhone(many(2)), other);
  await run(root, makePhone(many(31), { broken: ['IMG_30.HEIC'] }), other);
  assert.equal(readFileSync(path, 'utf8'), saved);
});

// A helper that lists one file, then answers each request with `answer`.
const helper = (answer: string) => [
  process.execPath,
  '-e',
  `console.log(JSON.stringify({ status: 'Unlock the iPhone' }));
   console.log(JSON.stringify({ device: 'x', icloud: false, files: [{ asset: 'A', name: 'a', size: 1 }] }));
   process.stdin.on('data', (data) => { ${answer} });`,
];

test('talks to the helper: status, list, copies and errors', async () => {
  const statuses: string[] = [];
  const { phone, close } = await connect(
    helper(`const [index, folder] = String(data).trim().split('\\t');
      console.log(JSON.stringify(folder === '/bad' ? { index, error: 'no' } : { index, name: 'a' }));`),
    (status) => statuses.push(status),
  );
  assert.deepEqual(statuses, ['Unlock the iPhone']);
  assert.equal(phone.files.length, 1);
  assert.equal(await phone.copy(0, '/ok folder'), 'a');
  await assert.rejects(phone.copy(0, '/bad'), /^Error: no$/);
  close();
});

test('reports when the helper stops', async () => {
  const { phone } = await connect(helper('process.exit(1)'), () => {});
  await assert.rejects(phone.copy(0, '/ok'), PhoneGoneError);
  await assert.rejects(phone.copy(0, '/ok'), PhoneGoneError);
  await assert.rejects(
    connect(
      [process.execPath, '-e', `console.log('{"fatal":"No iPhone found"}')`],
      () => {},
    ),
    /No iPhone found/,
  );
});
