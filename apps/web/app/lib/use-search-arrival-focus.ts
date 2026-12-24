'use client';

import { useEffect, useRef } from 'react';
import type { SearchArrival } from '@zhiyu/storage';

export type SearchArrivalOutcome = 'found' | 'missing';

/**
 * 容器型目标（含多张卡片的牌组、很长的摘录或测验）高于视口大部分时，
 * 定位其起始边/可访问标题，而不是把中部居中导致名称滚出屏幕。
 */
export function searchArrivalScrollBlock(
  targetHeight: number,
  viewportHeight: number,
): 'start' | 'center' {
  const height = Number.isFinite(targetHeight) ? Math.max(0, targetHeight) : 0;
  const viewport = Number.isFinite(viewportHeight) ? Math.max(1, viewportHeight) : 1;
  return height > viewport * 0.72 ? 'start' : 'center';
}

function modalIsOpen(): boolean {
  try {
    return Boolean(
      document.querySelector('dialog:modal, dialog[open][aria-modal="true"]'),
    );
  } catch {
    return false;
  }
}

/**
 * 页面数据就绪后的一次性条目定位。面板提供目标选择器与可选的展开准备；
 * 目标不在、被筛选隐藏或短暂延迟挂载时只在有限帧内重试，绝不靠动画结束。
 * 真正聚焦到目标后才回报 found；超时、缺失或不可见都回报 missing，由项目壳播报与落标题。
 */
export function useSearchArrivalFocus({
  arrival,
  ready,
  missing,
  prepare,
  selector,
  onHandled,
}: {
  arrival: SearchArrival | null;
  ready: boolean;
  missing: boolean;
  prepare?: (arrival: SearchArrival) => void;
  selector: (arrival: SearchArrival) => string;
  onHandled: (arrival: SearchArrival, outcome: SearchArrivalOutcome) => void;
}) {
  const prepareRef = useRef(prepare);
  prepareRef.current = prepare;
  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const onHandledRef = useRef(onHandled);
  onHandledRef.current = onHandled;

  useEffect(() => {
    if (!arrival || !ready) return undefined;
    let cancelled = false;
    let frame = 0;
    let attempts = 0;
    let prepared = false;

    const report = (outcome: SearchArrivalOutcome) => {
      if (cancelled) return;
      cancelled = true;
      onHandledRef.current(arrival, outcome);
    };

    const attempt = () => {
      if (cancelled) return;
      // 模态对话框打开时，浏览器会拒绝外部聚焦并屏蔽页面；此时目标并不
      // 一定缺失，暂停尝试直到模态关闭，避免把锁定误报成“已删除”。
      if (modalIsOpen()) {
        frame = requestAnimationFrame(attempt);
        return;
      }
      if (missing) {
        report('missing');
        return;
      }
      if (!prepared) {
        prepared = true;
        prepareRef.current?.(arrival);
      }
      let target: HTMLElement | null = null;
      try {
        target = document.querySelector<HTMLElement>(selectorRef.current(arrival));
      } catch {
        target = null;
      }
      const usable =
        target &&
        target.getClientRects().length > 0 &&
        !target.closest('[inert]');
      if (target && usable) {
        const height = target.getBoundingClientRect().height;
        const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
        target.scrollIntoView({
          block: searchArrivalScrollBlock(height, viewportHeight),
          inline: 'nearest',
        });
        target.focus({ preventScroll: true });
        if (document.activeElement === target) {
          report('found');
          return;
        }
      }
      attempts += 1;
      // 展开 details / 折叠祖先或清除摘录筛选后，节点可能下一帧才出现。
      if (attempts < 24) {
        frame = requestAnimationFrame(attempt);
        return;
      }
      report('missing');
    };

    frame = requestAnimationFrame(attempt);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [arrival, ready, missing]);
}
