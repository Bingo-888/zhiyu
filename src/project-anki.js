/**
 * 项目内 Anki 交换适配（DOM-free，可在 Node 中单测）。
 *
 * `src/anki.js` 只认识通用的问答卡（`deck` 名称、`schedule`、`reviews`）；项目内的
 * 卡片通过 `deckId` 归属牌组。这里负责两层之间的映射、重复判定与导出范围，
 * 写入仍交给项目操作层（`card.import`）。
 */

const SEPARATOR = '\u0000';
const MAX_TAGS = 20;

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function textOf(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function tagsOf(card) {
  return asArray(card?.tags).filter(tag => typeof tag === 'string' && tag.trim())
    .map(tag => tag.trim()).slice(0, MAX_TAGS);
}

/** 去重签名：有 Anki 标识时按标识，否则按正反面内容。 */
export function projectCardSignature(card) {
  const ankiKey = textOf(card?.ankiKey);
  if (ankiKey) return 'anki:' + ankiKey;
  return 'qa:' + textOf(card?.front) + SEPARATOR + textOf(card?.back);
}

/**
 * 把 Anki 解析出的通用卡片映射为 `card.import` 载荷，并跳过与目标牌组已有卡片
 * （或同一文件内前面的卡片）重复的内容。返回卡片载荷与重复数量。
 */
export function importedProjectCards(imported, existingCards = []) {
  const seen = new Set(asArray(existingCards).map(projectCardSignature));
  const cards = [];
  let duplicates = 0;
  for (const card of asArray(imported)) {
    const front = textOf(card?.front);
    const back = textOf(card?.back);
    if (!front || !back) continue;
    const payload = {
      front,
      back,
      suspended: Boolean(card?.suspended),
      ...(card?.schedule ? { schedule: card.schedule } : {}),
      ...(Array.isArray(card?.reviews) ? { reviews: card.reviews } : {}),
      ...(textOf(card?.ankiKey) ? { ankiKey: textOf(card.ankiKey) } : {}),
      ...(tagsOf(card).length ? { tags: tagsOf(card) } : {}),
    };
    const signature = projectCardSignature(payload);
    if (seen.has(signature)) {
      duplicates += 1;
      continue;
    }
    seen.add(signature);
    cards.push(payload);
  }
  return { cards, duplicates };
}

/**
 * 项目卡片映射为 Anki 导出的通用卡片：牌组名称取 `deck.title`。
 * 没有牌组记录的卡片回落到“默认牌组”，保证导出不会因单条脏数据失败。
 */
export function exportableProjectCards(cards, decks) {
  const deckById = new Map(asArray(decks).filter(deck => deck?.id).map(deck => [deck.id, deck]));
  return asArray(cards).flatMap(card => {
    const front = textOf(card?.front);
    const back = textOf(card?.back);
    if (!front || !back) return [];
    return [{
      id: String(card?.id ?? ''),
      front,
      back,
      deck: textOf(deckById.get(card?.deckId)?.title) || '默认牌组',
      tags: tagsOf(card),
      suspended: Boolean(card?.suspended),
      schedule: card?.schedule,
      reviews: asArray(card?.reviews),
    }];
  });
}
