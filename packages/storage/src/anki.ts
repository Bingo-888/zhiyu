import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { decompress } from 'fzstd';
import { createGenericCard, restoreReviews, type GenericFlashcard } from './cards.js';
import type { ExportableAnkiCard } from './project-anki.js';
import type { SqlDatabase, SqlQueryExecutor } from './types.js';

const DAY = 86400000;
const MODEL_ID = 1730000000000;
const TAB = '\t';
const SEPARATOR = '\x1f';

const defaultDeckConfig = {
  id: 1,
  name: 'Default',
  mod: 0,
  usn: -1,
  maxTaken: 60,
  autoplay: true,
  timer: 0,
  replayq: true,
  new: { delays: [1, 10], ints: [1, 4, 0], initialFactor: 2500, order: 1, perDay: 20, bury: true },
  rev: { perDay: 200, ease4: 1.3, fuzz: 0.05, minSpace: 1, ivlFct: 1, maxIvl: 36500, bury: true, hardFactor: 1.2 },
  lapse: { delays: [10], mult: 0, minInt: 1, leechFails: 8, leechAction: 0 },
};

const ANKI_SCHEMA_STATEMENTS = [
  `CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null,
    scm integer not null, ver integer not null, dty integer not null, usn integer not null,
    ls integer not null, conf text not null, models text not null, decks text not null,
    dconf text not null, tags text not null)`,
  `CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null,
    mod integer not null, usn integer not null, tags text not null, flds text not null,
    sfld integer not null, csum integer not null, flags integer not null, data text not null)`,
  `CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null,
    ord integer not null, mod integer not null, usn integer not null, type integer not null,
    queue integer not null, due integer not null, ivl integer not null, factor integer not null,
    reps integer not null, lapses integer not null, left integer not null, odue integer not null,
    odid integer not null, flags integer not null, data text not null)`,
  `CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null,
    ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null,
    time integer not null, type integer not null)`,
  'CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null)',
  'CREATE INDEX ix_cards_nid ON cards (nid)',
  'CREATE INDEX ix_cards_sched ON cards (did, queue, due)',
  'CREATE INDEX ix_revlog_cid ON revlog (cid)',
] as const;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function plainText(html: string): string {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(?:br\s*\/?|\/(?:p|div|li|tr|h[1-6]))>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (match, entity: string) => {
      if (!entity.startsWith('#')) return ENTITIES[entity] ?? match;
      const point =
        entity[1].toLowerCase() === 'x'
          ? Number.parseInt(entity.slice(2), 16)
          : Number(entity.slice(1));
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
    })
    .trim();
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll(SEPARATOR, ' ')
    .replaceAll('\n', '<br>');
}

function headersOf(text: string): Record<string, string> {
  return Object.fromEntries(
    text.split(/\r?\n/).flatMap((line) => {
      const match = line.match(/^#([\w -]+):(.*)$/);
      return match ? [[match[1].trim().toLowerCase(), match[2].trim()]] : [];
    }),
  );
}

function readDelimited(text: string, delimiter: string): string[][] {
  const result: string[][] = [];
  let values: string[] = [];
  let field = '';
  let quoted = false;
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < lines.length; i++) {
    const char = lines[i];
    if (!quoted && !field && !values.length && char === '#') {
      const end = lines.indexOf('\n', i);
      if (end === -1) break;
      i = end;
    } else if (char === '"' && (quoted || field === '')) {
      if (quoted && lines[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && (char === delimiter || char === '\n')) {
      values.push(field);
      field = '';
      if (char === '\n') {
        result.push(values);
        values = [];
      }
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error('导入文本中存在未闭合的引号');
  if (field || values.length) result.push([...values, field]);
  return result;
}

const DELIMITERS: Record<string, string> = {
  tab: TAB,
  comma: ',',
  semicolon: ';',
  pipe: '|',
  colon: ':',
};

export function readAnkiText(text: string, fallbackDeck = 'Anki 导入', csv = false): GenericFlashcard[] {
  const headers = headersOf(text);
  const delimiter = DELIMITERS[headers.separator] ?? (csv ? ',' : TAB);
  const deckColumn = Number(headers['deck column'] ?? headers.deckcolumn) - 1;
  const tagColumn = Number(headers['tags column'] ?? headers.tagscolumn) - 1;
  const ignored = new Set([
    deckColumn,
    tagColumn,
    Number(headers['guid column'] ?? headers.guidcolumn) - 1,
    Number(headers['notetype column'] ?? headers.notetypecolumn) - 1,
  ]);
  const normalize = headers.html === 'true' ? plainText : (value: string) => value.trim();
  return readDelimited(text, delimiter).flatMap((values) => {
    const [front = '', back = ''] = values.filter((_, index) => !ignored.has(index)).map(normalize);
    if (!front || !back) return [];
    const tags = values[tagColumn]?.trim().split(/\s+/).filter(Boolean) ?? [];
    return [
      createGenericCard(front, back, values[deckColumn]?.trim() || headers.deck || fallbackDeck, { tags }),
    ];
  });
}

export function writeAnkiText(cards: readonly Pick<ExportableAnkiCard, 'front' | 'back' | 'deck' | 'tags'>[]): string {
  const quote = (value: string) => `"${String(value).replaceAll('"', '""')}"`;
  return [
    '#separator:tab',
    '#html:false',
    '#deck column:3',
    '#tags column:4',
    ...cards.map((card) =>
      [card.front, card.back, card.deck, (card.tags ?? []).join(' ')].map(quote).join(TAB),
    ),
  ].join('\n');
}

function clozeText(fields: readonly string[], order: number): [string, string] {
  const source = fields[0] ?? '';
  const pattern = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/gi;
  const front = source.replace(pattern, (_, index: string, text: string, hint?: string) =>
    Number(index) === order + 1 ? `[${hint || '…'}]` : text,
  );
  const back = source.replace(pattern, (_, _index: string, text: string) => text);
  return [front, [back, fields[1]].filter(Boolean).join('\n\n')];
}

export function unpackApkg(input: Uint8Array): Uint8Array {
  let total = 0;
  const entries = unzipSync(input, {
    filter: (entry) => {
      if (!['collection.anki2', 'collection.anki21', 'collection.anki21b'].includes(entry.name)) {
        return false;
      }
      total += entry.originalSize;
      if (total > 192 * 1024 * 1024) throw new Error('Anki 牌组数据库超过 192 MB');
      return true;
    },
  });
  const collection = entries['collection.anki21b'] ?? entries['collection.anki21'] ?? entries['collection.anki2'];
  if (!collection) throw new Error('压缩包中没有找到 Anki 牌组数据库');
  return entries['collection.anki21b'] ? decompress(collection) : collection;
}

/**
 * 将 SQLite 数据库字节打包为 `.apkg` 压缩包；若数据库在 WAL 模式下创建（如 Turso
 * 在 `PRAGMA wal_checkpoint(TRUNCATE)` 后仍保留文件头 WAL 版本标记 `2, 2`），
 * 规范化为标准回滚日志标记 `1, 1`，以兼容 Anki Desktop 与各类只读 SQLite 读取器。
 */
export function packApkg(collectionDbBytes: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(collectionDbBytes);
  if (bytes.length >= 20 && bytes[18] === 2 && bytes[19] === 2) {
    bytes[18] = 1;
    bytes[19] = 1;
  }
  return zipSync({ 'collection.anki2': bytes, media: strToU8('{}') });
}

export async function importApkgFromDb(
  db: SqlQueryExecutor,
  now: Date = new Date(),
): Promise<GenericFlashcard[]> {
  const col = await db.get<{ crt?: number; decks?: string; models?: string }>('SELECT * FROM col LIMIT 1');
  const tableRows = await db.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type='table'",
  );
  const tables = new Set(tableRows.map((row) => String(row.name)));

  let decks: Record<string, { name?: string }> = {};
  if (tables.has('decks')) {
    const deckRows = await db.all<{ id: number | string; name: string }>('SELECT id, name FROM decks');
    decks = Object.fromEntries(deckRows.map((row) => [String(row.id), { name: String(row.name) }]));
  } else if (col?.decks) {
    decks = JSON.parse(String(col.decks)) as Record<string, { name?: string }>;
  }

  let models: Record<string, { type?: number }> = {};
  if (tables.has('notetypes')) {
    const modelRows = await db.all<{ id: number | string; name: string }>('SELECT id, name FROM notetypes');
    models = Object.fromEntries(modelRows.map((row) => [String(row.id), row as unknown as { type?: number }]));
  } else if (col?.models) {
    models = JSON.parse(String(col.models)) as Record<string, { type?: number }>;
  }

  const history = new Map<string, { rating: number; at: Date }[]>();
  const revRows = await db.all<{ cid: number | string; ease: number; id: number }>(
    'SELECT cid, ease, id FROM revlog WHERE ease BETWEEN 1 AND 4 ORDER BY id',
  );
  for (const row of revRows) {
    const cid = String(row.cid);
    const list = history.get(cid) ?? [];
    list.push({ rating: Number(row.ease), at: new Date(Number(row.id)) });
    history.set(cid, list);
  }

  const cardRows = await db.all<{
    id: number | string;
    did: number | string;
    ord: number;
    type: number;
    queue: number;
    due: number;
    odue: number;
    odid: number | string;
    flds: string;
    guid: string;
    mid: number | string;
    tags: string;
  }>(
    `SELECT cards.id, did, ord, type, queue, due, odue, odid, flds, guid, mid, tags
     FROM cards JOIN notes ON cards.nid = notes.id ORDER BY cards.id`,
  );

  const crt = Number(col?.crt) || 0;
  return cardRows.flatMap((row) => {
    const fields = String(row.flds ?? '')
      .split(SEPARATOR)
      .map(plainText);
    const ord = Number(row.ord) || 0;
    const isCloze = models[String(row.mid)]?.type === 1 || /\{\{c\d+::/.test(fields[0] ?? '');
    const [front, back] = isCloze
      ? clozeText(fields, ord)
      : ord === 1
        ? [fields[1] ?? '', fields[0] ?? '']
        : [fields[0] ?? '', fields[1] ?? ''];
    if (!front || !back) return [];

    const deckKey = String(Number(row.odid) ? row.odid : row.did);
    const deck = (decks[deckKey]?.name || 'Anki 导入').replaceAll(SEPARATOR, '::');
    const card = restoreReviews(
      createGenericCard(front, back, deck, {
        suspended: Number(row.queue) === -1,
        ankiKey: `anki:${String(row.guid)}:${ord}`,
        tags: String(row.tags ?? '')
          .trim()
          .split(/\s+/)
          .filter(Boolean),
      }),
      history.get(String(row.id)) ?? [],
    );

    const due = Number(row.odue) || Number(row.due);
    const cardType = Number(row.type);
    if (cardType === 2 && due < 1000000 && due >= 0 && crt) {
      card.schedule.due = new Date(crt * 1000 + due * DAY);
    } else if (due > 1000000000 && (cardType === 1 || cardType === 3)) {
      card.schedule.due = new Date(due * 1000);
    } else if (!card.reviews.length) {
      card.schedule.due = now;
    }
    return [card];
  });
}

function modelField(name: string, ord: number) {
  return { name, ord, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] };
}

function legacyDeck(id: number, name: string, mod: number) {
  return {
    id,
    name,
    mod,
    usn: -1,
    conf: 1,
    desc: '',
    dyn: 0,
    collapsed: false,
    browserCollapsed: false,
    newToday: [0, 0],
    revToday: [0, 0],
    lrnToday: [0, 0],
    timeToday: [0, 0],
    extendNew: 0,
    extendRev: 0,
  };
}

/** 纯 JS SHA-1 前 32 位（无符号整数），用于无 `crypto.subtle` 的 React Native Hermes 环境。 */
function sha1Checksum32(text: string): number {
  const input = strToU8(text);
  const bitLen = input.length * 8;
  const paddedLen = Math.ceil((input.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(input);
  buf[input.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Int32Array(80);

  const rotl = (n: number, s: number) => (n << s) | (n >>> (32 - s));
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getInt32(offset + i * 4, false);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[i]) | 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }
  return h0 >>> 0;
}

export async function exportApkgToDb(
  db: SqlDatabase,
  cards: readonly ExportableAnkiCard[],
  now: Date = new Date(),
): Promise<void> {
  const seconds = Math.floor(now.getTime() / 1000);
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const model = {
    id: MODEL_ID,
    name: '知屿问答卡',
    type: 0,
    mod: seconds,
    usn: -1,
    sortf: 0,
    did: 1,
    tmpls: [
      {
        name: '问答卡',
        ord: 0,
        qfmt: '{{Front}}',
        afmt: '{{FrontSide}}<hr id=answer>{{Back}}',
        bqfmt: '',
        bafmt: '',
        did: null,
      },
    ],
    flds: [modelField('Front', 0), modelField('Back', 1)],
    css: '.card { font-family: Arial, sans-serif; font-size: 21px; text-align: center; }',
    latexPre: '',
    latexPost: '',
    latexsvg: false,
    req: [[0, 'all', [0]]],
    tags: [],
    vers: [],
  };
  const decks: Record<number, ReturnType<typeof legacyDeck>> = { 1: legacyDeck(1, 'Default', seconds) };
  const deckIds = new Map<string, number>([['Default', 1]]);
  let nextDeck = MODEL_ID + 1;
  function deckId(name: string): number {
    if (!deckIds.has(name)) {
      const separator = name.lastIndexOf('::');
      if (separator > 0) deckId(name.slice(0, separator));
      deckIds.set(name, nextDeck);
      decks[nextDeck] = legacyDeck(nextDeck, name, seconds);
      nextDeck++;
    }
    return deckIds.get(name)!;
  }

  await db.transaction(async (tx) => {
    for (const stmt of ANKI_SCHEMA_STATEMENTS) {
      await tx.exec(stmt);
    }
    let nextLogId = 0;
    const usedLogIds = new Set<number>();
    for (const [index, card] of cards.entries()) {
      const id = now.getTime() + index;
      const did = deckId(card.deck);
      const guid = card.id.replaceAll('-', '').slice(0, 20) || `card${index}`;
      const tags = (card.tags ?? []).filter(Boolean).map((tag) => tag.replace(/\s+/g, '_'));
      const schedule = card.schedule;
      const due = new Date(schedule.due).getTime();
      const reviewing = schedule.state === 2;
      const type = ([0, 1, 2, 3] as const)[schedule.state] ?? 0;
      const queue = card.suspended ? -1 : type === 3 ? 1 : type;
      const dueNumber = !type
        ? index + 1
        : reviewing
          ? Math.round((due - midnight) / DAY)
          : Math.floor(due / 1000);
      const first = escapeHtml(card.front);
      await tx.run('INSERT INTO notes VALUES (?,?,?,?,?,?,?,?,?,?,?)', [
        id,
        guid,
        MODEL_ID,
        seconds,
        -1,
        tags.length ? ` ${tags.join(' ')} ` : '',
        `${first}${SEPARATOR}${escapeHtml(card.back)}`,
        card.front,
        sha1Checksum32(card.front),
        0,
        '',
      ]);
      await tx.run('INSERT INTO cards VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
        id,
        id,
        did,
        0,
        seconds,
        -1,
        type,
        queue,
        Math.max(0, dueNumber),
        schedule.scheduled_days,
        2500,
        schedule.reps,
        schedule.lapses,
        queue === 1 ? 1001 : 0,
        0,
        0,
        0,
        '',
      ]);
      for (const log of card.reviews) {
        nextLogId = new Date(log.review).getTime();
        while (usedLogIds.has(nextLogId)) nextLogId += 1;
        usedLogIds.add(nextLogId);
        const ivl = log.scheduled_days || -Math.max(60, Math.round((due - new Date(log.review).getTime()) / 1000));
        await tx.run('INSERT INTO revlog VALUES (?,?,?,?,?,?,?,?,?)', [
          nextLogId,
          id,
          -1,
          log.rating,
          ivl,
          log.last_elapsed_days ?? 0,
          2500,
          0,
          log.state === 2 ? 1 : 0,
        ]);
      }
    }
    await tx.run('INSERT INTO col VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', [
      1,
      Math.floor(midnight / 1000),
      now.getTime(),
      now.getTime(),
      11,
      0,
      -1,
      0,
      JSON.stringify({
        curDeck: 1,
        activeDecks: [1],
        curModel: MODEL_ID,
        nextPos: cards.length + 1,
        schedVer: 2,
      }),
      JSON.stringify({ [MODEL_ID]: model }),
      JSON.stringify(decks),
      JSON.stringify({ 1: defaultDeckConfig }),
      '{}',
    ]);
  });
}
