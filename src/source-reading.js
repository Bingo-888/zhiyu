/**
 * AI 资料读取的纯函数适配层（DOM-free，可在 Node 中单测）。
 *
 * 读取分两步：normalizeReadRequest 只根据资料本身校验范围（页码、时间、
 * 章节或 CFI），不做任何文件解析；readSourceText 接收由平台层提取好的内容
 * （PDF 每页文字、电子书每节文字、视频字幕/逐字稿），返回带定位的文字。
 * 没有文字层或字幕时明确拒绝：0.5.0 不自动转写，也不做 OCR。
 */

import {
  MAX_BOOK_CHAPTER_LENGTH,
  formatSeconds,
  normalizeLocator,
  parseTimeInput,
} from './outline.js';
import { subtitleTranscript, timeLabel } from './subtitles.js';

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
  const checked = normalizeLocator(source, locator);
  if (!checked.ok) return checked;
  if (checked.locator.end - checked.locator.start + 1 > MAX_READ_PAGES) {
    return fail('RANGE_TOO_LARGE', '一次最多读取 ' + MAX_READ_PAGES + ' 页，请分批读取');
  }
  return checked;
}

function bookLocator(source, locator) {
  if (locator.kind === 'cfi') {
    const cfi = textOf(locator.cfi).trim();
    if (!cfi) return fail('INVALID_RANGE', '请填写电子书 CFI 定位');
    if (cfi.length > MAX_READ_CFI_LENGTH) return fail('INVALID_RANGE', 'CFI 定位过长');
    return { ok: true, locator: { kind: 'cfi', cfi } };
  }
  const checked = normalizeLocator(source, locator);
  if (!checked.ok) {
    // 章节范围之外的定位（例如页码）对电子书没有意义，给出专门的提示。
    return checked.code === 'RANGE_KIND_MISMATCH'
      ? fail('RANGE_KIND_MISMATCH', '电子书资料需按章节或 CFI 读取')
      : checked;
  }
  return checked;
}

function videoLocator(source, locator) {
  if (locator.kind !== 'time') return fail('RANGE_KIND_MISMATCH', '视频资料需按时间范围读取');
  return normalizeLocator(source, locator);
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
    : source.kind === 'book' ? bookLocator(source, locator) : videoLocator(source, locator);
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
  // 只返回提取到的页，避免资料页数未知时把不存在的页码当成空白页。
  const available = [];
  for (let page = locator.start; page <= locator.end; page += 1) {
    if (pages.has(page)) available.push(page);
  }
  if (!available.length) {
    return fail('READ_RANGE_NOT_FOUND',
      '「' + textOf(source.title) + '」没有' + pageLabel(locator.start, locator.end)
      + '，可能页数信息不完整或尚未打开过这份资料。');
  }
  const blocks = [];
  let hasText = false;
  for (const page of available) {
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

function videoContent(source, content, locator) {
  const start = locator.start;
  const end = locator.end;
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
    return { ok: true, text: subtitleTranscript(selected), label, chapter: null };
  }

  const transcript = normalizeText(content?.transcript);
  if (!transcript) {
    return fail('NO_TEXT_LAYER',
      '「' + textOf(source.title) + '」没有已导入的字幕或逐字稿，AI 无法读取；'
      + '不会自动转写，请先导入 SRT/VTT 字幕或逐字稿。');
  }
  // 逐字稿按 "[时:分:秒]" 行分块；块内的续行跟随该时间点。
  const blocks = [];
  let current = null;
  for (const line of transcript.split('\n').map(item => item.trim()).filter(Boolean)) {
    const match = /^\[([\d:]+)\]\s*(.*)$/.exec(line);
    const at = match ? parseTimeInput(match[1]) : Number.NaN;
    if (Number.isFinite(at)) {
      current = { at, lines: [match[2] || line] };
      blocks.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (blocks.length) {
    const selected = blocks.filter(block => block.at >= start && block.at <= end);
    if (!selected.length) {
      return fail('READ_RANGE_EMPTY', '该时间段内没有字幕或逐字稿（' + label + '）');
    }
    return {
      ok: true,
      text: selected.map(block => '[' + timeLabel(block.at) + '] ' + block.lines.join(' ')).join('\n'),
      label,
      chapter: null,
    };
  }
  return {
    ok: true,
    text: transcript,
    label: '逐字稿',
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
