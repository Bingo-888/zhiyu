import { intervalLabel, type CardReviewLog, type CardSchedule } from './cards.js';
import {
  deckCards,
  isCardReviewed,
  MAX_CARD_TAGS,
  validateCardBasis,
  validateCardText,
  validateDeckTitle,
  type Card,
  type Deck,
} from './decks.js';
import type { ProjectRepository } from './repository.js';

const SEPARATOR = '\u0000';

export interface ImportedCardInput {
  front: string;
  back: string;
  deck?: string;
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
    const deck = textOf(card?.deck);
    const payload: ImportedCardInput = {
      front,
      back,
      ...(deck ? { deck } : {}),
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

export function ankiExportFilename(title: string, format: 'apkg' | 'tsv'): string {
  const safe = String(title).replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 60) || 'zhiyu';
  return `zhiyu-${safe}.${format}`;
}

export function buildCardUpdatePatch(
  card: Card,
  input: { front: string; back: string; basis?: string; hasBasisField: boolean },
): { ok: true; patch: { front?: string; back?: string; basis?: string | null } } | { ok: false; error: string } {
  const f = validateCardText(input.front, '正面');
  if (!f.ok) return { ok: false, error: f.error };
  const b = validateCardText(input.back, '背面');
  if (!b.ok) return { ok: false, error: b.error };
  const patch: { front?: string; back?: string; basis?: string | null } = {};
  if (f.text !== card.front) patch.front = f.text;
  if (b.text !== card.back) patch.back = b.text;
  if (input.hasBasisField) {
    const trimmed = (input.basis ?? '').trim();
    if (!trimmed) {
      if (card.basis) patch.basis = '';
    } else {
      const checked = validateCardBasis(trimmed);
      if (!checked.ok) return { ok: false, error: checked.error };
      if (checked.text !== card.basis) patch.basis = checked.text;
    }
  }
  return { ok: true, patch };
}

export function reviewEmptySummary(
  scoped: readonly Card[],
  deck: Deck | null,
  nextDue: Card | null,
): { title: string; description: string } {
  const suspendedUnreviewed = scoped.filter((c) => c.suspended && !isCardReviewed(c)).length;
  const title = scoped.length ? '没有到期的卡片' : deck ? '牌组里没有卡片' : '项目里没有卡片';
  const description = !scoped.length
    ? '这个牌组还没有卡片，先到卡片页添加或导入 Anki 卡片。'
    : suspendedUnreviewed
      ? `还有 ${suspendedUnreviewed} 张暂停的卡片没有复习，恢复后即可继续。`
      : nextDue
        ? `下一张卡预计 ${intervalLabel(nextDue.schedule.due)} 后到期。`
        : '新的到期卡片会在这里出现。';
  return { title, description };
}

export function reviewDoneSummary(
  total: number,
  deck: Deck | null,
  taskCompleted: boolean,
  nextDue: Card | null,
): string {
  return (
    `本轮共复习 ${total} 张卡片。`
    + (deck && taskCompleted ? `「${deck.title}」牌组任务点已完成。` : '')
    + (nextDue ? `下一张卡预计 ${intervalLabel(nextDue.schedule.due)} 后到期。` : '')
  );
}

export type AnkiImportTargetValidation =
  | { ok: true }
  | { ok: false; error: string };

export function validateAnkiImportTarget(input: {
  destination: string;
  title: string;
  chapterId: string;
}): AnkiImportTargetValidation {
  if (input.destination === 'new') {
    const checked = validateDeckTitle(input.title);
    if (!checked.ok) return { ok: false, error: checked.error };
  }
  if ((input.destination === 'new' || input.destination === 'byDeck') && !input.chapterId) {
    return { ok: false, error: '请选择牌组所属章节' };
  }
  return { ok: true };
}

export interface ImportAnkiOutcome {
  imported: number;
  duplicates: number;
  decksCreated: number;
  status: string;
}

export async function importAnkiToProject(
  repo: Pick<ProjectRepository, 'importAnkiByDecks' | 'saveDeckTask' | 'importCards'>,
  options: {
    projectId: string;
    chapterId: string;
    destination: string;
    title: string;
    parsed: readonly ImportedCardInput[];
    existingCards: readonly Card[];
  },
): Promise<ImportAnkiOutcome> {
  const { projectId, chapterId, destination, title, parsed, existingCards } = options;
  if (destination === 'byDeck') {
    const outcome = await repo.importAnkiByDecks(projectId, chapterId, parsed);
    return {
      ...outcome,
      status: outcome.imported === 0
        ? `没有新的卡片可导入，已跳过 ${outcome.duplicates} 张重复卡片`
        : `已导入 ${outcome.imported} 张卡片`
            + (outcome.decksCreated ? `（新建 ${outcome.decksCreated} 个牌组）` : '')
            + (outcome.duplicates ? `，跳过 ${outcome.duplicates} 张重复卡片` : ''),
    };
  }
  const isNew = destination === 'new';
  const existing = isNew ? [] : deckCards(existingCards, destination);
  const mapped = importedProjectCards(parsed, existing);
  if (!mapped.cards.length) {
    return {
      imported: 0,
      duplicates: mapped.duplicates,
      decksCreated: 0,
      status: `没有新的卡片可导入，已跳过 ${mapped.duplicates} 张重复卡片`,
    };
  }
  let targetDeckId = destination;
  if (isNew) {
    const created = await repo.saveDeckTask(projectId, {
      chapter: chapterId,
      title: title.trim(),
    });
    targetDeckId = created.deckId;
  }
  const result = await repo.importCards(projectId, targetDeckId, mapped.cards);
  return {
    imported: result.cards.length,
    duplicates: mapped.duplicates,
    decksCreated: isNew ? 1 : 0,
    status: `已导入 ${result.cards.length} 张卡片`
      + (mapped.duplicates ? `，跳过 ${mapped.duplicates} 张重复卡片` : ''),
  };
}
