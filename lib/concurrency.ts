export function createConcurrencyLimiter(maximum: number) {
  if (!Number.isInteger(maximum) || maximum < 1) {
    throw new RangeError("maximum must be a positive integer");
  }

  let active = 0;
  const queue: Array<() => void> = [];

  return async function limit<T>(operation: () => Promise<T>): Promise<T> {
    if (active >= maximum) {
      await new Promise<void>((resolve) => queue.push(resolve));
    }

    active += 1;
    try {
      return await operation();
    } finally {
      active -= 1;
      queue.shift()?.();
    }
  };
}

export async function mapWithConcurrency<T, R>(
  values: readonly T[],
  maximum: number,
  worker: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const limit = createConcurrencyLimiter(maximum);
  return Promise.all(
    values.map((value, index) => limit(() => worker(value, index))),
  );
}
