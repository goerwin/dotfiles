// Reads what the photo files don't have from a copy of the iPhone's Photos
// database: the date shown in Photos, favorites, locations and albums. Apple
// doesn't document it, so anything unexpected throws instead of guessing.

import { renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export type LibraryPhoto = {
  // Milliseconds since 1970, and the time zone's offset from UTC in seconds.
  date: number;
  offset: number;
  // The user changed the date in Photos, so the file has another one.
  changed: boolean;
  favorite: boolean;
  latitude?: number;
  longitude?: number;
};

export type Library = {
  // By the photo's ID.
  photos: Record<string, LibraryPhoto>;
  // The user's albums, with their photos in order.
  albums: { name: string; folder?: string; photos: string[] }[];
};

// The database counts seconds from 2001.
const EPOCH_2001 = 978_307_200;

const USER_ALBUM = 2;
const USER_FOLDER = 4000;

// Compares the local time in Photos with the one the photo came with, which is
// like "2024:02:09 09:48:00".
function isChanged(shown: number, original: string | null): boolean {
  const [day, time] = (original ?? '').slice(0, 19).split(' ');
  const taken = Date.parse(`${day.replaceAll(':', '-')}T${time}Z`);
  return Math.abs(shown - taken) > 60_000;
}

export function readLibrary(path: string): Library {
  const database = new DatabaseSync(path);
  try {
    const rows = <Row>(sql: string, ...values: number[]) =>
      database.prepare(sql).all(...values) as Row[];

    // The phone may have been writing while it was copied.
    const [check] = rows<{ quick_check: string }>('PRAGMA quick_check');
    if (check.quick_check !== 'ok') throw new Error('the copy is damaged');

    const photos: Library['photos'] = {};
    const ids = new Map<number, string>();
    for (const row of rows<{
      key: number;
      id: string;
      date: number;
      favorite: number;
      latitude: number | null;
      longitude: number | null;
      offset: number | null;
      original: string | null;
    }>(
      `SELECT a.Z_PK AS key, a.ZUUID AS id, a.ZDATECREATED AS date, a.ZFAVORITE AS favorite,
         a.ZLATITUDE AS latitude, a.ZLONGITUDE AS longitude,
         x.ZTIMEZONEOFFSET AS offset, x.ZEXIFTIMESTAMPSTRING AS original
       FROM ZASSET a LEFT JOIN ZADDITIONALASSETATTRIBUTES x ON x.ZASSET = a.Z_PK
       WHERE a.ZTRASHEDSTATE = 0 AND a.ZHIDDEN = 0 AND a.ZDATECREATED IS NOT NULL`,
    )) {
      const { key, id, favorite, latitude, longitude } = row;
      const date = Math.round((row.date + EPOCH_2001) * 1000);
      const offset = row.offset ?? 0;
      ids.set(key, id);
      photos[id] = {
        date,
        offset,
        changed: isChanged(date + offset * 1000, row.original),
        favorite: favorite === 1,
        // -180, -180 means no location.
        ...(latitude !== null && longitude !== null && latitude >= -90
          ? { latitude, longitude }
          : {}),
      };
    }

    // The table that joins albums and photos has numbers in its names, which
    // change between iOS versions: Z_35ASSETS, with Z_35ALBUMS and Z_3ASSETS.
    const join = rows<{ name: string; columns: string }>(
      `SELECT m.name AS name, group_concat(c.name) AS columns
       FROM sqlite_master m, pragma_table_info(m.name) c
       WHERE m.type = 'table' GROUP BY m.name`,
    )
      .map(({ name, columns }) => {
        const all = columns.split(',');
        const column = (pattern: RegExp) => all.find((c) => pattern.test(c));
        return {
          name,
          album: column(/^Z_\d+ALBUMS$/),
          photo: column(/^Z_\d+ASSETS$/),
          order: column(/^Z_FOK_\d+ASSETS$/),
        };
      })
      .find((table) => /^Z_\d+ASSETS$/.test(table.name));
    if (!join?.album || !join.photo || !join.order) {
      throw new Error('the albums moved');
    }

    const albums = rows<{
      key: number;
      name: string | null;
      folder: string | null;
    }>(
      `SELECT a.Z_PK AS key, a.ZTITLE AS name, f.ZTITLE AS folder
       FROM ZGENERICALBUM a
       LEFT JOIN ZGENERICALBUM f ON f.Z_PK = a.ZPARENTFOLDER AND f.ZKIND = ${USER_FOLDER}
       WHERE a.ZKIND = ${USER_ALBUM} AND a.ZTRASHEDSTATE = 0 ORDER BY a.Z_FOK_PARENTFOLDER`,
    ).map(({ key, name, folder }) => ({
      name: name ?? '',
      ...(folder ? { folder } : {}),
      photos: rows<{ photo: number }>(
        `SELECT ${join.photo} AS photo FROM ${join.name} WHERE ${join.album} = ? ORDER BY ${join.order}`,
        key,
      )
        .map(({ photo }) => ids.get(photo))
        .filter((id) => id !== undefined),
    }));
    return { photos, albums };
  } finally {
    database.close();
  }
}

// Saves the database as one file, for what readLibrary leaves out: captions,
// people, memories.
export function saveDatabase(from: string, to: string): void {
  const partial = `${to}.new`;
  rmSync(partial, { force: true });
  const database = new DatabaseSync(from);
  try {
    database.prepare('VACUUM INTO ?').run(partial);
  } finally {
    database.close();
  }
  renameSync(partial, to);
}
