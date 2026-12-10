import {
  DATABASE_CHECK_TIMEOUT_MS,
  DatabaseCheck,
  type DatabaseClient,
} from './database.check';

function clientThat(answer: () => Promise<unknown>): DatabaseClient {
  return { $queryRawUnsafe: jest.fn(answer) };
}

describe('DatabaseCheck', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('is named database', () => {
    expect(new DatabaseCheck(clientThat(() => Promise.resolve([]))).name).toBe(
      'database',
    );
  });

  it('is ready when the database answers', async () => {
    const query = jest.fn(() => Promise.resolve([{ '?column?': 1 }]));
    const db: DatabaseClient = { $queryRawUnsafe: query };
    await expect(new DatabaseCheck(db).isReady()).resolves.toBe(true);
    expect(query).toHaveBeenCalledWith('SELECT 1');
  });

  it('is not ready when the query fails', async () => {
    const db = clientThat(() => Promise.reject(new Error('ECONNREFUSED')));
    await expect(new DatabaseCheck(db).isReady()).resolves.toBe(false);
  });

  it('is not ready when the database does not answer in time', async () => {
    jest.useFakeTimers();
    const db = clientThat(() => new Promise(() => {}));
    const ready = new DatabaseCheck(db).isReady();
    jest.advanceTimersByTime(DATABASE_CHECK_TIMEOUT_MS);
    await expect(ready).resolves.toBe(false);
  });
});
