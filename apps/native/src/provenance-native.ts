import type {
  CardProvenance,
  CardProvenanceSource,
} from '@zhiyu/storage';


export const PROVENANCE_ACTION_LABEL = '查看原文';
export const PROVENANCE_BUSY_LABEL = '正在核对原文…';
export const PROVENANCE_UNAVAILABLE_MESSAGE = '原文摘录或资料已移除，卡片仍保留';
export const PROVENANCE_READ_FAILURE_MESSAGE = '暂时无法读取原文出处，请重试。';

export type ProvenanceOpenRequest = {
  projectId: string;
  cardId: string;
  annotationId: string;
  source: CardProvenanceSource;
};


export type ProvenanceOpenResult = 'opened' | 'busy';

export type ProvenanceOutcome =
  | {
      status: 'available';
      annotationId: string;
      source: CardProvenanceSource;
    }
  | { status: 'unavailable' }
  | { status: 'error' };





export function resolveProvenanceOutcome(
  result: CardProvenance | null | undefined,
  expected: { projectId: string; cardId: string },
): ProvenanceOutcome {
  if (!result || typeof result !== 'object') return { status: 'error' };
  if (result.status !== 'available' && result.status !== 'unavailable') {
    return { status: 'error' };
  }
  if (result.projectId !== expected.projectId || result.cardId !== expected.cardId) {
    return { status: 'error' };
  }
  if (result.status === 'unavailable') return { status: 'unavailable' };
  if (
    typeof result.annotationId !== 'string'
    || !result.annotationId.trim()
    || !result.source
  ) {
    return { status: 'error' };
  }
  return {
    status: 'available',
    annotationId: result.annotationId,
    source: result.source,
  };
}


export function provenanceFocusTarget(
  outcome: 'available' | 'unavailable' | 'error',
  hasTrigger = true,
): 'trigger' | 'fallback' {
  if (outcome === 'unavailable') return 'fallback';
  if (hasTrigger) return 'trigger';
  return 'fallback';
}
