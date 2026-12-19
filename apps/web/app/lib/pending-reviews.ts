/**
 * 同一文档内的复习评分/撤回写入跟踪器。
 *
 * 浏览器后退会让 /today 卸载并立即挂载项目页，但同一 JS 上下文中的写入
 * 事务仍会完成。项目页读取总览与今日队列前先等待这些评分或撤回事务落盘，避免读取到
 * 旧计数后又错过随后落盘的写入。跨标签页/刷新不共享本模块；刷新由
 * TodayReviewPage 的 beforeunload 提示保护。
 */
const pending = new Set<{ done: Promise<void> }>();

/** 跟踪一次 reviewCard / undoLastReview 写入，并在成功或失败后释放等待者。 */
export function trackPendingReviewWrite<T>(promise: Promise<T>): Promise<T> {
  let markDone: () => void = () => {};
  const entry = {
    done: new Promise<void>((resolve) => {
      markDone = resolve;
    }),
  };
  pending.add(entry);
  const finish = () => {
    pending.delete(entry);
    markDone();
  };
  return promise.then(
    (value) => {
      finish();
      return value;
    },
    (error: unknown) => {
      finish();
      throw error;
    },
  );
}

/** 等待当前所有在途复习写入结束；写入自己的错误由发起方展示。 */
export async function waitForPendingReviewWrites(): Promise<void> {
  while (pending.size > 0) {
    await Promise.allSettled([...pending].map((entry) => entry.done));
  }
}
