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
