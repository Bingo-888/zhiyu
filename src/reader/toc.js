/**
 * Foliate 目录的扁平化（DOM-free）。
 *
 * book-reader 的目录面板和 AI 资料读取都需要把嵌套的 TOC 转成带层级的行；
 * 两处共用同一份实现，避免目录标签的清理规则出现分歧。
 */

const clean = (value, max = 500) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function flattenToc(items, depth = 0, output = []) {
  if (!Array.isArray(items)) return output;
  for (const item of items) {
    if (!item) continue;
    output.push({
      href: item.href || item.url || '',
      label: clean(item.label || item.title || '未命名章节', 240),
      depth,
    });
    flattenToc(item.subitems || item.items, depth + 1, output);
  }
  return output;
}
