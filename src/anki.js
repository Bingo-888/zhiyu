import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { decompress } from 'fzstd';
import { createCard, restoreReviews } from './cards.js';

const DAY = 86400000;
const MODEL_ID = 1730000000000;
const defaultDeckConfig = {
  id: 1, name: 'Default', mod: 0, usn: -1, maxTaken: 60, autoplay: true, timer: 0, replayq: true,
  new: { delays: [1, 10], ints: [1, 4, 0], initialFactor: 2500, order: 1, perDay: 20, bury: true },
  rev: { perDay: 200, ease4: 1.3, fuzz: 0.05, minSpace: 1, ivlFct: 1, maxIvl: 36500, bury: true, hardFactor: 1.2 },
  lapse: { delays: [10], mult: 0, minInt: 1, leechFails: 8, leechAction: 0 },
};
const TAB = '\t';
const SEPARATOR = '\x1f';
const sqlSchema = `
CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null,
 scm integer not null, ver integer not null, dty integer not null, usn integer not null,
 ls integer not null, conf text not null, models text not null, decks text not null,
 dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null,
 mod integer not null, usn integer not null, tags text not null, flds text not null,
 sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null,
 ord integer not null, mod integer not null, usn integer not null, type integer not null,
 queue integer not null, due integer not null, ivl integer not null, factor integer not null,
 reps integer not null, lapses integer not null, left integer not null, odue integer not null,
 odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null,
 ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null,
 time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_cards_nid ON cards (nid);
CREATE INDEX ix_cards_sched ON cards (did, queue, due);
CREATE INDEX ix_revlog_cid ON revlog (cid);
`;

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function plainText(html) {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(?:br\s*\/?|\/(?:p|div|li|tr|h[1-6]))>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (match, entity) => {
      if (!entity.startsWith('#')) return entities[entity] ?? match;
      const point = entity[1].toLowerCase() === 'x'
        ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
    }).trim();
}

const escapeHtml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll(SEPARATOR, ' ').replaceAll('\n', '<br>');

function rows(db, sql, args = []) {
  const statement = db.prepare(sql, args);
  try {
    const result = [];
    while (statement.step()) result.push(statement.getAsObject());
    return result;
  } finally {
    statement.free();
  }
}

function headersOf(text) {
  return Object.fromEntries(text.split(/\r?\n/).flatMap(line => {
    const match = line.match(/^#([\w -]+):(.*)$/);
    return match ? [[match[1].trim().toLowerCase(), match[2].trim()]] : [];
  }));
}

function readDelimited(text, delimiter) {
  const result = [];
  let values = [], field = '', quoted = false;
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
      } else quoted = !quoted;
    } else if (!quoted && (char === delimiter || char === '\n')) {
      values.push(field);
      field = '';
      if (char === '\n') {
        result.push(values);
        values = [];
      }
    } else field += char;
  }
  if (quoted) throw new Error('导入文本中存在未闭合的引号');
  if (field || values.length) result.push([...values, field]);
  return result;
}

export function readAnkiText(text, fallbackDeck = 'Anki 导入', csv = false) {
  const headers = headersOf(text);
  const delimiter = ({ tab: TAB, comma: ',', semicolon: ';', pipe: '|', colon: ':' })[headers.separator]
    ?? (csv ? ',' : TAB);
  const deckColumn = Number(headers['deck column'] ?? headers.deckcolumn) - 1;
  const tagColumn = Number(headers['tags column'] ?? headers.tagscolumn) - 1;
  const ignored = new Set([deckColumn, tagColumn, Number(headers['guid column'] ?? headers.guidcolumn) - 1,
    Number(headers['notetype column'] ?? headers.notetypecolumn) - 1]);
  const normalize = headers.html === 'true' ? plainText : value => value.trim();
  return readDelimited(text, delimiter).flatMap(values => {
    const [front = '', back = ''] = values.filter((_, index) => !ignored.has(index)).map(normalize);
    if (!front || !back) return [];
    const tags = values[tagColumn]?.trim().split(/\s+/).filter(Boolean) ?? [];
    return [createCard(front, back, values[deckColumn]?.trim() || headers.deck || fallbackDeck, { tags })];
  });
}

export function writeAnkiText(cards) {
  const quote = value => '"' + String(value).replaceAll('"', '""') + '"';
  return [
    '#separator:tab', '#html:false', '#deck column:3', '#tags column:4',
    ...cards.map(card => [card.front, card.back, card.deck, (card.tags ?? []).join(' ')].map(quote).join(TAB)),
  ].join('\n');
}

function clozeText(fields, order) {
  const source = fields[0] ?? '';
  const pattern = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/gi;
  const front = source.replace(pattern, (_, index, text, hint) =>
    Number(index) === order + 1 ? '[' + (hint || '…') + ']' : text);
  const back = source.replace(pattern, (_, _index, text) => text);
  return [front, [back, fields[1]].filter(Boolean).join('\n\n')];
}

function unpack(input) {
  let total = 0;
  return unzipSync(input, { filter: entry => {
    if (!['collection.anki2', 'collection.anki21', 'collection.anki21b'].includes(entry.name)) return false;
    total += entry.originalSize;
    if (total > 192 * 1024 * 1024) throw new Error('Anki 牌组数据库超过 192 MB');
    return true;
  } });
}

export function importApkg(SQL, input, now = new Date()) {
  const entries = unpack(input);
  const collection = entries['collection.anki21b'] ?? entries['collection.anki21'] ?? entries['collection.anki2'];
  if (!collection) throw new Error('压缩包中没有找到 Anki 牌组数据库');
  const compressed = Boolean(entries['collection.anki21b']);
  const db = new SQL.Database(compressed ? decompress(collection) : collection);
  try {
    const [col] = rows(db, 'SELECT * FROM col LIMIT 1');
    const tables = new Set(rows(db, "SELECT name FROM sqlite_master WHERE type='table'").map(row => row.name));
    const decks = tables.has('decks')
      ? Object.fromEntries(rows(db, 'SELECT id, name FROM decks').map(row => [row.id, { name: row.name }]))
      : JSON.parse(col.decks || '{}');
    const models = tables.has('notetypes')
      ? Object.fromEntries(rows(db, 'SELECT id, name FROM notetypes').map(row => [row.id, row]))
      : JSON.parse(col.models || '{}');
    const history = new Map();
    for (const row of rows(db, 'SELECT cid, ease, id FROM revlog WHERE ease BETWEEN 1 AND 4 ORDER BY id')) {
      if (!history.has(row.cid)) history.set(row.cid, []);
      history.get(row.cid).push({ rating: row.ease, at: new Date(row.id) });
    }
    return rows(db, `SELECT cards.id, did, ord, type, queue, due, odue, odid, flds, guid, mid, tags
      FROM cards JOIN notes ON cards.nid = notes.id ORDER BY cards.id`).flatMap(row => {
      const fields = row.flds.split(SEPARATOR).map(plainText);
      const isCloze = models[row.mid]?.type === 1 || /\{\{c\d+::/.test(fields[0] ?? '');
      const [front, back] = isCloze ? clozeText(fields, row.ord)
        : row.ord === 1 ? [fields[1], fields[0]] : [fields[0], fields[1]];
      if (!front || !back) return [];
      const deck = (decks[row.odid || row.did]?.name || 'Anki 导入').replaceAll(SEPARATOR, '::');
      const card = restoreReviews(createCard(front, back, deck, {
        suspended: row.queue === -1,
        ankiKey: 'anki:' + row.guid + ':' + row.ord,
        tags: row.tags.trim().split(/\s+/).filter(Boolean),
      }), history.get(row.id) ?? []);
      const due = row.odue || row.due;
      if (row.type === 2 && due < 1000000 && due >= 0 && col.crt) {
        card.schedule.due = new Date(col.crt * 1000 + due * DAY);
      } else if (due > 1000000000 && (row.type === 1 || row.type === 3)) {
        card.schedule.due = new Date(due * 1000);
      } else if (!card.reviews.length) card.schedule.due = now;
      return [card];
    });
  } finally {
    db.close();
  }
}

const modelField = (name, ord) => ({
  name, ord, sticky: false, rtl: false, font: 'Arial', size: 20, media: [],
});

function legacyDeck(id, name, now) {
  return {
    id, name, mod: now, usn: -1, conf: 1, desc: '', dyn: 0, collapsed: false, browserCollapsed: false,
    newToday: [0, 0], revToday: [0, 0], lrnToday: [0, 0], timeToday: [0, 0], extendNew: 0, extendRev: 0,
  };
}

async function checksum(text) {
  const hash = await crypto.subtle.digest('SHA-1', strToU8(text));
  return new DataView(hash).getUint32(0);
}

export async function exportApkg(SQL, cards, now = new Date()) {
  const db = new SQL.Database();
  const seconds = Math.floor(now.getTime() / 1000);
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const model = {
    id: MODEL_ID, name: '知屿问答卡', type: 0, mod: seconds, usn: -1, sortf: 0, did: 1,
    tmpls: [{ name: '问答卡', ord: 0, qfmt: '{{Front}}', afmt: '{{FrontSide}}<hr id=answer>{{Back}}',
      bqfmt: '', bafmt: '', did: null }],
    flds: [modelField('Front', 0), modelField('Back', 1)],
    css: '.card { font-family: Arial, sans-serif; font-size: 21px; text-align: center; }',
    latexPre: '', latexPost: '', latexsvg: false, req: [[0, 'all', [0]]], tags: [], vers: [],
  };
  const decks = { 1: legacyDeck(1, 'Default', seconds) };
  const deckIds = new Map([['Default', 1]]);
  let nextDeck = MODEL_ID + 1;
  function deckId(name) {
    if (!deckIds.has(name)) {
      const separator = name.lastIndexOf('::');
      if (separator > 0) deckId(name.slice(0, separator));
      deckIds.set(name, nextDeck);
      decks[nextDeck] = legacyDeck(nextDeck, name, seconds);
      nextDeck++;
    }
    return deckIds.get(name);
  }
  try {
    db.run(sqlSchema);
    db.run('BEGIN');
    let nextLogId = 0;
    const usedLogIds = new Set();
    for (const [index, card] of cards.entries()) {
      const id = now.getTime() + index;
      const did = deckId(card.deck);
      const guid = card.id.replaceAll('-', '').slice(0, 20);
      const tags = (card.tags ?? []).filter(Boolean).map(tag => tag.replace(/\s+/g, '_'));
      const schedule = card.schedule;
      const due = new Date(schedule.due).getTime();
      const reviewing = schedule.state === 2;
      const type = [0, 1, 2, 3][schedule.state] ?? 0;
      const queue = card.suspended ? -1 : type === 3 ? 1 : type;
      const dueNumber = !type ? index + 1 : reviewing ? Math.round((due - midnight) / DAY) : Math.floor(due / 1000);
      const first = escapeHtml(card.front);
      db.run('INSERT INTO notes VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        [id, guid, MODEL_ID, seconds, -1, tags.length ? ' ' + tags.join(' ') + ' ' : '',
          first + SEPARATOR + escapeHtml(card.back), card.front, await checksum(card.front), 0, '']);
      db.run('INSERT INTO cards VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, id, did, 0, seconds, -1, type, queue, Math.max(0, dueNumber), schedule.scheduled_days,
          2500, schedule.reps, schedule.lapses, queue === 1 ? 1001 : 0, 0, 0, 0, '']);
      for (const log of card.reviews) {
        nextLogId = new Date(log.review).getTime();
        while (usedLogIds.has(nextLogId)) nextLogId += 1;
        usedLogIds.add(nextLogId);
        const ivl = log.scheduled_days || -Math.max(60, Math.round((due - new Date(log.review)) / 1000));
        db.run('INSERT INTO revlog VALUES (?,?,?,?,?,?,?,?,?)',
          [nextLogId, id, -1, log.rating, ivl, log.last_elapsed_days ?? 0, 2500, 0, log.state === 2 ? 1 : 0]);
      }
    }
    db.run('INSERT INTO col VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', [
      1, Math.floor(midnight / 1000), now.getTime(), now.getTime(), 11, 0, -1, 0,
      JSON.stringify({ curDeck: 1, activeDecks: [1], curModel: MODEL_ID, nextPos: cards.length + 1, schedVer: 2 }),
      JSON.stringify({ [MODEL_ID]: model }), JSON.stringify(decks), JSON.stringify({ 1: defaultDeckConfig }), '{}',
    ]);
    db.run('COMMIT');
    return zipSync({ 'collection.anki2': db.export(), media: strToU8('{}') });
  } finally {
    db.close();
  }
}

