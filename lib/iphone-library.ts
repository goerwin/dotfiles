// Reads what the photo files don't have from a copy of the iPhone's Photos
// database: the date shown in Photos, favorites, locations and albums. Apple
// doesn't document it, so anything unexpected throws instead of guessing.

import { renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export type Library = {
  // By the photo's ID. Dates are milliseconds since 1970.
  photos: Record<
    string,
    { date: number; favorite: boolean; latitude?: number; longitude?: number }
  >;
  // The user's albums, with their photos in order.
  albums: { name: string; folder?: string; photos: string[] }[];
};

// The database counts seconds from 2001.
const EPOCH_2001 = 978_307_200;

const USER_ALBUM = 2;
const USER_FOLDER = 4000;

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
    }>(
      `SELECT Z_PK AS key, ZUUID AS id, ZDATECREATED AS date, ZFAVORITE AS favorite,
         ZLATITUDE AS latitude, ZLONGITUDE AS longitude
       FROM ZASSET WHERE ZTRASHEDSTATE = 0 AND ZHIDDEN = 0 AND ZDATECREATED IS NOT NULL`,
    )) {
      const { key, id, date, favorite, latitude, longitude } = row;
      ids.set(key, id);
      photos[id] = {
        date: Math.round((date + EPOCH_2001) * 1000),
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
