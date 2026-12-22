import type {
  CardProvenance,
  CardProvenanceSource,
} from '@zhiyu/storage';

/** 原生出处回查的稳定文案；与 Web 保持同一语义，不通过 basis 文案猜测来源。 */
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

/** 同一宿主已有出处阅读会话时返回 busy，被拒绝的请求不得在关闭后抢焦点。 */
export type ProvenanceOpenResult = 'opened' | 'busy';

export type ProvenanceOutcome =
  | {
      status: 'available';
      annotationId: string;
      source: CardProvenanceSource;
    }
  | { status: 'unavailable' }
  | { status: 'error' };

/**
 * 只接受共享仓储返回的真实存活关系，并核对请求时的项目与卡片身份。
 * 字段缺失或身份不一致按通用读取失败处理，不误报「已移除」。
 */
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

/** 读取失败保留入口；确定性失效撤下入口并把焦点交还卡面答案或卡片。 */
export function provenanceFocusTarget(
  outcome: 'available' | 'unavailable' | 'error',
  hasTrigger = true,
): 'trigger' | 'fallback' {
  if (outcome === 'unavailable') return 'fallback';
  if (hasTrigger) return 'trigger';
  return 'fallback';
}
