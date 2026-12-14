import { flattenToc } from '../src/reader/toc.js';

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;

export function textFromPdfItems(items) {
  let output = '';
  for (const item of items) {
    const text = typeof item?.str === 'string' ? item.str : '';
    if (!text) continue;
    // 中文按字排列时不要插空格；西文单词之间保留空格。
    const last = output.at(-1) || '';
    const needSpace = output && !/\s$/.test(output) && !CJK.test(last) && !CJK.test(text[0]);
    output += (needSpace ? ' ' : '') + text;
  }
  return output.replace(/\s+/g, ' ').trim();
}

async function bookOutline(book) {
  const entries = [];
  for (const item of flattenToc(book.toc)) {
    let index = Number.NaN;
    if (item.href) {
      try {
        const resolved = await book.resolveHref?.(item.href);
        const resolvedIndex = typeof resolved === 'number' ? resolved : resolved?.index;
        if (Number.isFinite(resolvedIndex)) index = resolvedIndex;
      } catch { /* 目录项无法解析时退回到顺序下标 */ }
    }
    entries.push({ label: item.label, depth: item.depth, index });
  }
  const sections = Array.isArray(book.sections) ? book.sections : [];
  let cursor = 0;
  for (const entry of entries) {
    if (!Number.isFinite(entry.index)) entry.index = Math.min(cursor, Math.max(0, sections.length - 1));
    cursor = Math.max(cursor, entry.index + 1);
  }
  entries.sort((a, b) => a.index - b.index || a.depth - b.depth);
  return entries;
}

function outlineRanges(entries, sectionCount) {
  if (!entries.length) {
    return Array.from({ length: sectionCount }, (_, index) => ({
      label: '第 ' + (index + 1) + ' 节', depth: 0, start: index, end: index + 1,
    }));
  }
  const ranges = [];
  for (const [position, entry] of entries.entries()) {
    let end = sectionCount;
    for (const next of entries.slice(position + 1)) {
      if (next.index > entry.index && next.depth <= entry.depth) {
        end = next.index;
        break;
      }
    }
    const start = Math.max(0, Math.min(entry.index, sectionCount - 1));
    ranges.push({
      label: entry.label || '第 ' + (start + 1) + ' 节',
      depth: entry.depth,
      start,
      end: Math.max(start + 1, Math.min(end, sectionCount)),
    });
  }
  return ranges;
}

export function sectionText(doc) {
  if (!doc) return '';
  for (const node of doc.querySelectorAll('script, style, nav, noscript')) node.remove();
  const blocks = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,dd,dt,figcaption')];
  const text = (blocks.length
    ? blocks.map((node) => node.textContent.trim()).filter(Boolean).join('\n\n')
    : (doc.body || doc.documentElement || doc).textContent || '').trim();
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function chapterExcerpt(sections, { start, startAnchor, stop, stopAnchor, limit, signal }) {
  if (!Number.isInteger(start) || start < 0) return '';
  let text = '';
  const hasEndAnchor = typeof stopAnchor === 'function';
  for (let i = start; i < sections.length && (i < stop || (i === stop && hasEndAnchor)); i++) {
    signal?.throwIfAborted();
    const doc = await sections[i]?.createDocument?.();
    signal?.throwIfAborted();
    const body = doc?.body || doc?.documentElement;
    if (!body) continue;

    const range = doc.createRange();
    range.selectNodeContents(body);
    const setBoundary = (anchor, end) => {
      if (typeof anchor !== 'function') return;
      const node = anchor(doc);
      if (node?.startContainer && body.contains(node.startContainer)) {
        if (end) range.setEnd(node.startContainer, node.startOffset);
        else range.setStart(node.startContainer, node.startOffset);
      } else if (node !== body && node?.nodeType && body.contains(node)) {
        if (end) range.setEndBefore(node);
        else range.setStartBefore(node);
      } else if (end) {
        // Foliate's no-fragment anchor returns 0 (the start of the section).
        range.setEnd(body, 0);
      }
    };
    if (i === start) setBoundary(startAnchor, false);
    if (i === stop) setBoundary(stopAnchor, true);

    const fragment = range.cloneContents();
    const block = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    block.append(fragment);
    const excerpt = sectionText(block);
    if (excerpt) text += (text ? '\n\n' : '') + excerpt;
    if (text.length >= limit) break;
  }
  return text.slice(0, limit);
}

export async function bookSectionRows(book, locator) {
  const sections = Array.isArray(book.sections) ? book.sections : [];
  if (!sections.length) return [];
  const ranges = outlineRanges(await bookOutline(book), sections.length);

  let range;
  let start = 0;
  if (locator.kind === 'chapter') {
    const chapter = locator.chapter;
    range = ranges.find((item) => item.label === chapter)
      || ranges.find((item) => item.label.toLowerCase() === chapter.toLowerCase());
    if (!range) throw Error('电子书里找不到章节「' + chapter + '」');
    start = range.start;
  } else {
    let index = Number.NaN;
    try {
      const resolved = book.resolveCFI?.(locator.cfi);
      const resolvedIndex = typeof resolved === 'number' ? resolved : resolved?.index;
      if (Number.isFinite(resolvedIndex)) index = resolvedIndex;
    } catch { /* 退回到匹配节 CFI 前缀 */ }
    if (!Number.isFinite(index)) {
      const cfiBase = (value) => (value.endsWith(')') ? value.slice(0, -1) : value);
      const base = cfiBase(locator.cfi);
      index = sections.findIndex((section) => {
        const cfi = typeof section?.cfi === 'string' ? section.cfi : '';
        if (!cfi) return false;
        return cfi === locator.cfi || locator.cfi.startsWith(cfiBase(cfi)) || cfi.startsWith(base);
      });
    }
    if (!Number.isFinite(index) || index < 0) throw Error('找不到 CFI「' + locator.cfi + '」所在的位置');
    start = index;
    range = ranges.find((item) => item.start <= index && index < item.end)
      || ranges.find((item) => item.start >= index)
      || ranges.at(-1);
  }

  const end = range ? Math.max(start + 1, range.end) : Math.min(start + 1, sections.length);
  const rows = [];
  for (let index = start; index < Math.min(end, sections.length); index += 1) {
    let text = '';
    try {
      text = sectionText(await sections[index]?.createDocument?.());
    } catch {
      text = '';
    }
    rows.push({
      index,
      chapter: range?.label || '',
      cfi: typeof sections[index]?.cfi === 'string' ? sections[index].cfi : '',
      text,
    });
  }
  return rows;
}

export async function extractPdfPages(doc, start, end) {
  const pages = [];
  const last = Math.min(end, Number(doc.numPages) || end);
  for (let page = start; page <= last; page += 1) {
    try {
      const sheet = await doc.getPage(page);
      const content = await sheet.getTextContent();
      pages.push({ page, text: textFromPdfItems(content.items) });
    } catch {
      pages.push({ page, text: '' });
    }
  }
  return { pages };
}

export async function extractBookSections(book, locator) {
  if (locator.kind !== 'chapter' && locator.kind !== 'cfi') {
    throw Error('电子书资料需按章节或 CFI 读取');
  }
  return { sections: await bookSectionRows(book, locator) };
}
