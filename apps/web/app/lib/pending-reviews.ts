







const pending = new Set<{ done: Promise<void> }>();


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


export async function waitForPendingReviewWrites(): Promise<void> {
  while (pending.size > 0) {
    await Promise.allSettled([...pending].map((entry) => entry.done));
  }
}
