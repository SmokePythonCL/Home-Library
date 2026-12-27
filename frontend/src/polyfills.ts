/** What foliate-js and pdf.js need on Safari before 17.4. Also runs inside the PDF worker. */

type GroupBy = <T, K>(items: Iterable<T>, key: (item: T, index: number) => K) => Map<K, T[]>;

const groupToMap: GroupBy = (items, key) => {
  const groups = new Map();
  let index = 0;
  for (const item of items) {
    const k = key(item, index++);
    const group = groups.get(k);
    if (group) group.push(item);
    else groups.set(k, [item]);
  }
  return groups;
};

const MapCtor = Map as unknown as { groupBy?: GroupBy };
const ObjectCtor = Object as unknown as { groupBy?: unknown };

MapCtor.groupBy ??= groupToMap;
ObjectCtor.groupBy ??= <T>(items: Iterable<T>, key: (item: T, index: number) => PropertyKey) =>
  Object.assign(Object.create(null), Object.fromEntries(groupToMap(items, key)));

const PromiseCtor = Promise as unknown as { withResolvers?: unknown };
PromiseCtor.withResolvers ??= () => {
  let resolve: unknown, reject: unknown;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const AbortSignalCtor = AbortSignal as unknown as { any?: unknown };
AbortSignalCtor.any ??= (signals: Iterable<AbortSignal>) => {
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
};

export {};
