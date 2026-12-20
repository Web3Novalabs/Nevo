jest.mock('../pools/pools.service.js', () => ({ PoolsService: class {} }));
jest.mock('../donations/donations.service.js', () => ({
  DonationsService: class {},
}));
jest.mock('../transactions/history.service.js', () => ({
  HistoryService: class {},
}));
jest.mock('../contract/stellar.config.js', () => ({ StellarConfig: class {} }));

import { nativeToScVal } from '@stellar/stellar-sdk';
import { SyncService } from './sync.service';

type Row = Record<string, unknown>;

function makeService() {
  const processed = new Set<string>();
  const deadLetters: Row[] = [];
  let cursor: string | null = null;
  const handlerCalls: string[] = [];

  const manager = {
    createQueryBuilder: () => {
      let target = '';
      let vals: Row = {};
      const qb = {
        insert: () => qb,
        into: (e: { name: string }) => ((target = e.name), qb),
        values: (v: Row) => ((vals = v), qb),
        orIgnore: () => qb,
        execute: () => {
          if (target === 'ProcessedEvent') processed.add(vals.eventId as string);
          else if (!deadLetters.some((d) => d.eventId === vals.eventId)) {
            deadLetters.push({ ...vals, id: `dl-${deadLetters.length}` });
          }
          return Promise.resolve();
        },
      };
      return qb;
    },
    save: (_e: unknown, row: { value: string }) => {
      cursor = row.value;
      return Promise.resolve();
    },
  };
  const dataSource = {
    transaction: (fn: (m: typeof manager) => Promise<void>) => fn(manager),
    getRepository: () => ({
      exists: ({ where }: { where: { eventId: string } }) =>
        Promise.resolve(processed.has(where.eventId)),
    }),
  };
  const deadLetterRepo = {
    findOne: ({ where }: { where: { id: string } }) =>
      Promise.resolve(deadLetters.find((d) => d.id === where.id) ?? null),
    save: (row: Row) => Promise.resolve(row),
    count: () => Promise.resolve(deadLetters.length),
  };
  const recordRefund = jest.fn().mockResolvedValue(true);
  const poolsService = {
    decrementRaised: jest.fn(),
    upsertFromChain: jest.fn((a: { contractPoolId: string }) => {
      handlerCalls.push(a.contractPoolId);
      return Promise.resolve();
    }),
    markStatus: jest.fn().mockResolvedValue(null),
  };
  const stellar = {
    contractId: 'C',
    rpcUrl: 'https://localhost',
    networkPassphrase: 'x',
    syncStartLedger: 0,
  };
  const service = new SyncService(
    poolsService as never,
    { recordRefund } as never,
    {
      save: (r: { value: string }) => {
        cursor = r.value;
        return Promise.resolve();
      },
    } as never,
    dataSource as never,
    deadLetterRepo as never,
    {} as never,
    stellar as never,
  );
  return {
    service,
    processed,
    deadLetters,
    poolsService,
    recordRefund,
    handlerCalls,
    getCursor: () => cursor,
  };
}

function event(id: string, poolId: string, txHash = 'tx1', creator = 'GABC') {
  return {
    id,
    ledger: 10,
    txHash,
    topic: [
      nativeToScVal('pool_crtd', { type: 'symbol' }),
      nativeToScVal(poolId, { type: 'string' }),
    ],
    value: nativeToScVal([creator, '1000']) as never,
  } as never;
}

describe('SyncService per-event idempotency and dead letters', () => {
  it('processes two events sharing a tx hash', async () => {
    const { service, handlerCalls } = makeService();
    await service.processEvent(event('1-0-0-0', 'p1'));
    await service.processEvent(event('1-0-0-1', 'p2'));
    expect(handlerCalls).toEqual(['p1', 'p2']);
  });

  it('replaying an already processed event is a no-op and still advances the cursor', async () => {
    const { service, handlerCalls, getCursor } = makeService();
    await service.processEvent(event('1-0-0-0', 'p1'), 'c1');
    await service.processEvent(event('1-0-0-0', 'p1'), 'c2');
    expect(handlerCalls).toEqual(['p1']);
    expect(getCursor()).toBe('c2');
  });

  it('a poison event is dead-lettered and the next event still processes', async () => {
    const { service, poolsService, deadLetters, handlerCalls } = makeService();
    poolsService.upsertFromChain.mockImplementationOnce(() =>
      Promise.reject(new Error("Cannot convert '' to a BigInt")),
    );
    await service.processEvent(event('1-0-0-0', 'bad'), undefined);
    await service.processEvent(event('1-0-0-1', 'p2'));
    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0].eventId).toBe('1-0-0-0');
    expect(handlerCalls).toEqual(['p2']);
  });

  it('retries a transient error and then succeeds', async () => {
    jest.useFakeTimers();
    const { service, poolsService, deadLetters, handlerCalls } = makeService();
    const transient = Object.assign(new Error('refused'), {
      code: 'ECONNREFUSED',
    });
    poolsService.upsertFromChain.mockImplementationOnce(() =>
      Promise.reject(transient),
    );
    const run = service.processEvent(event('1-0-0-0', 'p1'));
    await jest.runAllTimersAsync();
    await run;
    jest.useRealTimers();
    expect(handlerCalls).toEqual(['p1']);
    expect(deadLetters).toHaveLength(0);
  });

  it('replays a dead letter once after the fix', async () => {
    const { service, poolsService, deadLetters, handlerCalls } = makeService();
    poolsService.upsertFromChain.mockImplementationOnce(() =>
      Promise.reject(new Error('bad value')),
    );
    await service.processEvent(event('1-0-0-0', 'p1'));
    const id = deadLetters[0].id as string;

    await service.replayDeadLetter(id);
    await service.replayDeadLetter(id);
    expect(handlerCalls).toEqual(['p1']);
  });
});

describe('SyncService refund delegation', () => {
  it('lets the atomic refund recorder own the balance change', async () => {
    const { service, poolsService, recordRefund } = makeService();
    const refund = {
      topic: ['don_refnd', 'pool-5'],
      value: ['GDONOR', '300'],
      txHash: 'refund-tx',
    };

    await service.processRefundEvent(refund);

    expect(recordRefund).toHaveBeenCalledTimes(1);
    expect(recordRefund).toHaveBeenCalledWith({
      poolId: 'pool-5',
      donorWallet: 'GDONOR',
      amount: '300',
      txHash: 'refund-tx',
    });
    expect(poolsService.decrementRaised).not.toHaveBeenCalled();
  });

  it('does not record a refund without an on-chain transaction hash', async () => {
    const { service, poolsService, recordRefund } = makeService();

    await service.processRefundEvent({
      topic: ['don_refnd', 'pool-5'],
      value: ['GDONOR', '300'],
    });

    expect(recordRefund).not.toHaveBeenCalled();
    expect(poolsService.decrementRaised).not.toHaveBeenCalled();
  });
});
