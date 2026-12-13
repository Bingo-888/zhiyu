import type { CardReviewLog, CardSchedule } from './cards.js';
import { MAX_CARD_TAGS, type Card, type Deck } from './decks.js';

const SEPARATOR = '\u0000';

export interface ImportedCardInput {
  front: string;
  back: string;
  suspended?: boolean;
  schedule?: CardSchedule | Record<string, unknown> | null;
  reviews?: CardReviewLog[] | unknown[];
  ankiKey?: string;
  tags?: string[];
}

export interface ExportableAnkiCard {
  id: string;
  front: string;
  back: string;
  deck: string;
  tags: string[];
  suspended: boolean;
  schedule: CardSchedule;
  reviews: CardReviewLog[];
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function tagsOf(card: { tags?: unknown } | null | undefined): string[] {
  if (!Array.isArray(card?.tags)) return [];
  return card.tags
    .filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0)
    .map((tag) => tag.trim())
    .slice(0, MAX_CARD_TAGS);
}

export function qaSignature(card: { front?: unknown; back?: unknown }): string {
  return `qa:${textOf(card.front)}${SEPARATOR}${textOf(card.back)}`;
}

/** 去重签名：有 Anki 标识时按标识，否则按正反面内容。 */
export function projectCardSignature(card: { ankiKey?: unknown; front?: unknown; back?: unknown }): string {
  const ankiKey = textOf(card?.ankiKey);
  if (ankiKey) return `anki:${ankiKey}`;
  return qaSignature(card);
}

/**
 * 把 Anki 解析出的通用卡片映射为 `importCards` 载荷，并跳过与目标牌组已有卡片
 * （或同一文件内前面的卡片）重复的内容。按 Anki 标识或正反面去重。
 */
export function importedProjectCards(
  imported: readonly ImportedCardInput[],
  existingCards: readonly { ankiKey?: unknown; front?: unknown; back?: unknown }[] = [],
): { cards: ImportedCardInput[]; duplicates: number } {
  const seenAnki = new Set(
    existingCards.map((card) => textOf(card?.ankiKey)).filter(Boolean),
  );
  const seenQa = new Set(existingCards.map(qaSignature));
  const cards: ImportedCardInput[] = [];
  let duplicates = 0;

  for (const card of imported) {
    const front = textOf(card?.front);
    const back = textOf(card?.back);
    if (!front || !back) continue;
    const ankiKey = textOf(card?.ankiKey);
    const tags = tagsOf(card);
    const payload: ImportedCardInput = {
      front,
      back,
      suspended: Boolean(card?.suspended),
      ...(card?.schedule ? { schedule: card.schedule } : {}),
      ...(Array.isArray(card?.reviews) ? { reviews: card.reviews } : {}),
      ...(ankiKey ? { ankiKey } : {}),
      ...(tags.length ? { tags } : {}),
    };
    const qa = qaSignature(payload);
    if ((ankiKey && seenAnki.has(ankiKey)) || seenQa.has(qa)) {
      duplicates += 1;
      continue;
    }
    if (ankiKey) seenAnki.add(ankiKey);
    seenQa.add(qa);
    cards.push(payload);
  }
  return { cards, duplicates };
}

/**
 * 项目卡片映射为 Anki 导出的通用卡片：牌组名称取 `deck.title`。
 * 没有牌组记录的卡片回落到“默认牌组”，保证导出不会因单条脏数据失败。
 */
export function exportableProjectCards(
  cards: readonly Card[],
  decks: readonly Deck[],
): ExportableAnkiCard[] {
  const deckById = new Map(decks.filter((deck) => deck?.id).map((deck) => [deck.id, deck]));
  return cards.flatMap((card) => {
    const front = textOf(card?.front);
    const back = textOf(card?.back);
    if (!front || !back) return [];
    return [
      {
        id: String(card?.id ?? ''),
        front,
        back,
        deck: textOf(deckById.get(card?.deckId)?.title) || '默认牌组',
        tags: tagsOf(card),
        suspended: Boolean(card?.suspended),
        schedule: card.schedule,
        reviews: Array.isArray(card.reviews) ? card.reviews : [],
      },
    ];
  });
}
