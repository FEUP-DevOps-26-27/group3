type AnyMock = jest.Mock<any, any[]>;
export type PrismaMock = Record<string, Record<string, AnyMock>> & {
  $transaction: AnyMock;
  $queryRaw: AnyMock;
  $executeRaw: AnyMock;
};

export function prismaMock(): PrismaMock {
  const members = new Map<string | symbol, unknown>();
  const modelMock = () => {
    const methods = new Map<string | symbol, jest.Mock>();
    return new Proxy(
      {},
      {
        get: (_target, method) => {
          if (!methods.has(method)) {
            methods.set(method, jest.fn());
          }
          return methods.get(method);
        },
      },
    );
  };
  const client: PrismaMock = new Proxy({} as PrismaMock, {
    get: (_target, prop) => {
      if (prop === 'then') {
        return undefined;
      }
      if (!members.has(prop)) {
        if (prop === '$transaction') {
          members.set(
            prop,
            jest.fn((fn: (tx: unknown) => unknown) => fn(client)),
          );
        } else if (typeof prop === 'string' && prop.startsWith('$')) {
          members.set(prop, jest.fn());
        } else {
          members.set(prop, modelMock());
        }
      }
      return members.get(prop);
    },
  });
  return client;
}
