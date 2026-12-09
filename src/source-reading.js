/**
 * AI 资料读取的纯函数适配层（DOM-free，可在 Node 中单测）。
 *
 * 读取分两步：normalizeReadRequest 只根据资料本身校验范围（页码、时间、
 * 章节或 CFI），不做任何文件解析；readSourceText 接收由平台层提取好的内容
 * （PDF 每页文字、电子书每节文字、视频字幕/逐字稿），返回带定位的文字。
 * 没有文字层或字幕时明确拒绝：0.5.0 不自动转写，也不做 OCR。
 */

import { MAX_BOOK_CHAPTER_LENGTH, formatSeconds } from './outline.js';
import { timeLabel } from './subtitles.js';

export const MAX_READ_CHARS = 6000;
export const MAX_READ_PAGES = 12;
export const MAX_READ_CFI_LENGTH = 500;
export const MAX_READ_OFFSET = 5000000;

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function textOf(value) {
  return typeof value === 'string' ? value : '';
}

function fail(code, error) {
  return { ok: false, code, error };
}

function roundOne(value) {
  return Math.round(value * 10) / 10;
}

function normalizeText(raw) {
  return String(raw ?? '').replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeOffset(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, offset: 0 };
  const offset = Number(raw);
  if (!Number.isInteger(offset) || offset < 0 || offset > MAX_READ_OFFSET) {
    return fail('INVALID_OFFSET', '读取偏移无效，需为不小于 0 的整数');
  }
  return { ok: true, offset };
}

function acceptRequest(source, locator, offset) {
  return { ok: true, request: { sourceId: source.id, locator, offset } };
}

function pdfLocator(source, locator) {
  const start = Math.round(Number(locator.start));
  const end = Math.round(Number(locator.end));
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end < start) {
    return fail('INVALID_RANGE', '页码范围无效，起始页需从 1 开始且结束页不小于起始页');
  }
  const pageCount = Number(source.pageCount);
  if (Number.isFinite(pageCount) && pageCount > 0 && end > pageCount) {
    return fail('INVALID_RANGE', '结束页不能超过资料页数 ' + pageCount);
  }
  if (end - start + 1 > MAX_READ_PAGES) {
    return fail('RANGE_TOO_LARGE', '一次最多读取 ' + MAX_READ_PAGES + ' 页，请分批读取');
  }
  return { ok: true, locator: { kind: 'pages', start, end } };
}

function bookLocator(locator) {
  if (locator.kind === 'chapter') {
    const chapter = textOf(locator.chapter).trim();
    if (!chapter) return fail('INVALID_RANGE', '请填写电子书章节');
    if (chapter.length > MAX_BOOK_CHAPTER_LENGTH) {
      return fail('INVALID_RANGE', '电子书章节不能超过 ' + MAX_BOOK_CHAPTER_LENGTH + ' 个字');
    }
    return { ok: true, locator: { kind: 'chapter', chapter } };
  }
  if (locator.kind === 'cfi') {
    const cfi = textOf(locator.cfi).trim();
    if (!cfi) return fail('INVALID_RANGE', '请填写电子书 CFI 定位');
    if (cfi.length > MAX_READ_CFI_LENGTH) return fail('INVALID_RANGE', 'CFI 定位过长');
    return { ok: true, locator: { kind: 'cfi', cfi } };
  }
  return fail('RANGE_KIND_MISMATCH', '电子书资料需按章节或 CFI 读取');
}

function videoLocator(source, locator) {
  const duration = Number(source.duration);
  if (locator.kind === 'time') {
    const start = roundOne(Number(locator.start));
    const end = roundOne(Number(locator.end));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
      return fail('INVALID_RANGE', '视频时间范围无效，结束时间需大于开始时间');
    }
    if (Number.isFinite(duration) && duration > 0 && end > duration + 0.5) {
      return fail('INVALID_RANGE', '结束时间不能超过视频时长 ' + formatSeconds(duration));
    }
    return { ok: true, locator: { kind: 'time', start, end } };
  }
  if (locator.kind === 'percent') {
    const start = roundOne(Number(locator.start));
    const end = roundOne(Number(locator.end));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 100 || end <= start) {
      return fail('INVALID_RANGE', '视频百分比范围需在 0–100 之间，且结束大于开始');
    }
    if (!Number.isFinite(duration) || duration <= 0) {
      return fail('INVALID_RANGE', '资料还没有时长，无法按百分比读取，请改用时间范围');
    }
    return { ok: true, locator: { kind: 'percent', start, end } };
  }
  return fail('RANGE_KIND_MISMATCH', '视频资料需按时间或百分比读取');
}

/**
 * 校验 AI 或界面提出的读取范围。只看资料元数据：页码不超过总页数、时间不超过
 * 时长、电子书章节或 CFI 非空；具体有没有文字在执行期判断。
 */
export function normalizeReadRequest(source, raw) {
  if (!source || typeof source !== 'object' || typeof source.id !== 'string' || !source.id) {
    return fail('SOURCE_NOT_FOUND', '请选择要读取的资料');
  }
  if (source.kind !== 'video' && source.kind !== 'pdf' && source.kind !== 'book') {
    return fail('UNSUPPORTED_SOURCE_KIND', '不支持的资料类型');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fail('INVALID_RANGE', '请设置要读取的资料范围');
  }
  const locator = raw.locator;
  if (!locator || typeof locator !== 'object' || Array.isArray(locator)) {
    return fail('INVALID_RANGE', '请设置要读取的资料范围');
  }
  const offset = normalizeOffset(raw.offset);
  if (!offset.ok) return offset;

  const checked = source.kind === 'pdf'
    ? pdfLocator(source, locator)
    : source.kind === 'book' ? bookLocator(locator) : videoLocator(source, locator);
  if (!checked.ok) return checked;
  return acceptRequest(source, checked.locator, offset.offset);
}

function pageLabel(start, end) {
  return start === end ? '第 ' + start + ' 页' : '第 ' + start + '–' + end + ' 页';
}

function pdfContent(source, content, locator) {
  const pages = new Map();
  for (const row of asArray(content?.pages)) {
    const page = Math.round(Number(row?.page));
    if (Number.isFinite(page)) pages.set(page, normalizeText(row?.text));
  }
  const blocks = [];
  let hasText = false;
  for (let page = locator.start; page <= locator.end; page += 1) {
    const text = pages.get(page) || '';
    if (text) hasText = true;
    blocks.push('[第 ' + page + ' 页]\n' + (text || '（本页没有文字层）'));
  }
  if (!hasText) {
    return fail('NO_TEXT_LAYER',
      '「' + textOf(source.title) + '」' + pageLabel(locator.start, locator.end)
      + '没有文字层，AI 无法读取；扫描版 PDF 需要先做文字识别（0.5.0 不做 OCR）。');
  }
  return {
    ok: true,
    text: blocks.join('\n\n'),
    label: pageLabel(locator.start, locator.end),
    chapter: null,
  };
}

function bookSections(content) {
  return asArray(content?.sections)
    .filter(row => row && typeof row === 'object')
    .map((row, position) => ({
      index: Number.isFinite(Number(row.index)) ? Number(row.index) : position,
      chapter: textOf(row.chapter).trim(),
      cfi: textOf(row.cfi).trim(),
      text: normalizeText(row.text),
    }));
}

function findBookSections(sections, locator) {
  if (!sections.length) return { ok: false, code: 'NO_TEXT_LAYER' };
  if (locator.kind === 'chapter') {
    const chapter = locator.chapter;
    let selected = sections.filter(row => row.chapter === chapter);
    if (!selected.length) {
      const lower = chapter.toLowerCase();
      selected = sections.filter(row => row.chapter.toLowerCase() === lower);
    }
    if (!selected.length) {
      return { ok: false, code: 'READ_RANGE_NOT_FOUND', error: '电子书里找不到章节「' + chapter + '」' };
    }
    return { ok: true, chapter, sections: selected };
  }
  // CFI 只做定位：取 CFI 前缀匹配最深的一节，再返回该节所属章节的文字。
  // 节 CFI 是形如 epubcfi(/6/6) 的基址；子节点 CFI 用 ! 接在基址内部，
  // 所以比较前缀时要先去掉基址末尾的右括号。
  const baseOf = cfi => (cfi.endsWith(')') ? cfi.slice(0, -1) : cfi);
  let best = null;
  for (const row of sections) {
    if (!row.cfi) continue;
    const base = baseOf(row.cfi);
    if (locator.cfi === row.cfi || locator.cfi.startsWith(base)) {
      if (!best || row.cfi.length > best.cfi.length) best = row;
    } else if (row.cfi.startsWith(locator.cfi)) {
      if (!best || row.cfi.length < best.cfi.length) best = row;
    }
  }
  if (!best) {
    return { ok: false, code: 'READ_RANGE_NOT_FOUND', error: '找不到 CFI「' + locator.cfi + '」所在的位置' };
  }
  const chapter = best.chapter;
  const selected = chapter ? sections.filter(row => row.chapter === chapter) : [best];
  return { ok: true, chapter, sections: selected.length ? selected : [best] };
}

function bookContent(source, content, locator) {
  const sections = bookSections(content);
  if (!sections.some(row => row.text)) {
    return fail('NO_TEXT_LAYER',
      '「' + textOf(source.title) + '」没有可读取的文字（图片版电子书暂不支持 OCR）。');
  }
  const found = findBookSections(sections, locator);
  if (!found.ok) {
    if (found.code === 'NO_TEXT_LAYER') {
      return fail('NO_TEXT_LAYER',
        '「' + textOf(source.title) + '」没有可读取的文字（图片版电子书暂不支持 OCR）。');
    }
    return fail(found.code, found.error);
  }
  const groups = [];
  for (const row of found.sections) {
    if (!row.text) continue;
    const last = groups.at(-1);
    if (!last || last.chapter !== row.chapter) groups.push({ chapter: row.chapter, texts: [row.text] });
    else last.texts.push(row.text);
  }
  const text = groups.map(group =>
    (group.chapter ? '[章节：' + group.chapter + ']\n' : '') + group.texts.join('\n\n')).join('\n\n');
  if (!text) {
    return fail('NO_TEXT_LAYER',
      '「' + textOf(source.title) + '」的章节「' + textOf(found.chapter) + '」没有可读取的文字。');
  }
  return {
    ok: true,
    text,
    label: found.chapter ? '「' + found.chapter + '」' : '选中位置',
    chapter: found.chapter || null,
  };
}

function parseTimeLabel(raw) {
  const parts = String(raw).split(':').map(Number);
  if (!parts.length || parts.some(part => !Number.isFinite(part))) return Number.NaN;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function cueLine(cue) {
  return '[' + timeLabel(cue.start) + '] ' + cue.text.replace(/\s*\n\s*/g, ' ').trim();
}

function videoContent(source, content, locator) {
  const duration = Number(source.duration);
  let start;
  let end;
  if (locator.kind === 'time') {
    start = locator.start;
    end = locator.end;
  } else {
    if (!Number.isFinite(duration) || duration <= 0) {
      return fail('INVALID_RANGE', '资料还没有时长，无法按百分比读取');
    }
    start = roundOne(duration * locator.start / 100);
    end = roundOne(duration * locator.end / 100);
  }
  const label = formatSeconds(start) + '–' + formatSeconds(end);
  const cues = asArray(content?.cues)
    .map(cue => ({
      start: Number(cue?.start),
      end: Number(cue?.end),
      text: textOf(cue?.text).trim(),
    }))
    .filter(cue => cue.text && Number.isFinite(cue.start))
    .sort((a, b) => a.start - b.start);
  if (cues.length) {
    const selected = cues.filter(cue => (Number.isFinite(cue.end) ? cue.end : cue.start) >= start
      && cue.start <= end);
    if (!selected.length) {
      return fail('READ_RANGE_EMPTY', '该时间段内没有字幕或逐字稿（' + label + '）');
    }
    return { ok: true, text: selected.map(cueLine).join('\n'), label, chapter: null };
  }

  const transcript = normalizeText(content?.transcript);
  if (!transcript) {
    return fail('NO_TEXT_LAYER',
      '「' + textOf(source.title) + '」没有已导入的字幕或逐字稿，AI 无法读取；'
      + '不会自动转写，请先导入 SRT/VTT 字幕或逐字稿。');
  }
  const lines = transcript.split('\n').map(line => line.trim()).filter(Boolean);
  const stamped = lines.map(line => {
    const match = /^\[([\d:]+)\]\s*(.*)$/.exec(line);
    if (!match) return null;
    const at = parseTimeLabel(match[1]);
    return Number.isFinite(at) ? { at, text: match[2] || line } : null;
  });
  if (stamped.every(Boolean)) {
    const selected = stamped.filter(row => row.at >= start && row.at <= end);
    if (!selected.length) {
      return fail('READ_RANGE_EMPTY', '该时间段内没有字幕或逐字稿（' + label + '）');
    }
    return {
      ok: true,
      text: selected.map(row => '[' + timeLabel(row.at) + '] ' + row.text).join('\n'),
      label,
      chapter: null,
    };
  }
  return {
    ok: true,
    text: transcript,
    label,
    chapter: null,
    notice: '逐字稿没有时间轴，无法按时间段截取，已返回全部文字。',
  };
}

/**
 * 把平台层提取的内容按范围拼成可读文字，并按 MAX_READ_CHARS 分块。
 * 返回的 nextOffset 可直接作为下一次读取的 offset。
 */
export function readSourceText(source, content, request) {
  if (!source || typeof source !== 'object' || !source.kind) {
    return fail('SOURCE_NOT_FOUND', '请选择要读取的资料');
  }
  if (!request || typeof request !== 'object' || !request.locator) {
    return fail('INVALID_RANGE', '请设置要读取的资料范围');
  }
  let assembled;
  if (source.kind === 'pdf') assembled = pdfContent(source, content, request.locator);
  else if (source.kind === 'book') assembled = bookContent(source, content, request.locator);
  else if (source.kind === 'video') assembled = videoContent(source, content, request.locator);
  else return fail('UNSUPPORTED_SOURCE_KIND', '不支持的资料类型');
  if (!assembled.ok) return assembled;

  const full = assembled.text;
  const totalChars = full.length;
  const offset = Math.max(0, Number(request.offset) || 0);
  if (offset > totalChars) {
    return fail('INVALID_OFFSET', '读取偏移超出资料范围（共 ' + totalChars + ' 字）');
  }
  let end = Math.min(totalChars, offset + MAX_READ_CHARS);
  const truncated = end < totalChars;
  if (truncated) {
    // 尽量在换行处结束，避免把一句话截成两半；找不到合适换行时按字数硬切。
    const floor = offset + Math.floor(MAX_READ_CHARS * 0.6);
    const newline = full.lastIndexOf('\n', end - 1);
    if (newline >= floor) end = newline + 1;
  }
  const text = full.slice(offset, end);
  return {
    ok: true,
    text,
    locator: request.locator,
    label: assembled.label,
    chapter: assembled.chapter ?? null,
    chars: text.length,
    totalChars,
    truncated,
    nextOffset: truncated ? end : null,
    notice: truncated
      ? '内容较长，本次只返回 ' + text.length + ' 字；继续读取请传 offset: ' + end + '。'
      : textOf(assembled.notice),
  };
}
