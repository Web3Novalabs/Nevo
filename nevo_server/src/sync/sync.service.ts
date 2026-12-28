import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, QueryFailedError, Repository } from 'typeorm';
import {
  Address,
  Asset,
  FeeBumpTransaction,
  StrKey,
  TransactionBuilder,
  scValToNative,
  rpc as StellarRpc,
  type xdr,
} from '@stellar/stellar-sdk';
import {
  ADVISORY_LOCK_KEYS,
  AdvisoryLockService,
} from '../common/advisory-lock.service.js';
import { PoolsService } from '../pools/pools.service.js';
import { DonationsService } from '../donations/donations.service.js';
import { HistoryService } from '../transactions/history.service.js';
import { StellarConfig } from '../contract/stellar.config.js';
import { Pool, PoolStatus } from '../pools/pool.entity.js';
import { Donation } from '../donations/donation.entity.js';
import { SyncState } from './sync-state.entity.js';
import { ProcessedEvent } from './processed-event.entity.js';
import { IndexerDeadLetter } from './indexer-dead-letter.entity.js';

const MAX_ATTEMPTS = 4;
const BACKOFF_BASE_MS = 250;
const TRANSIENT_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  '57P01',
  '40001',
  '40P01',
]);

/** Transient: connectivity / timeouts / serialization. Everything else is permanent. */
export function isTransientError(error: unknown): boolean {
  const err = error as { code?: string; message?: string; name?: string };
  if (err?.code && (TRANSIENT_CODES.has(err.code) || err.code.startsWith('08'))) {
    return true;
  }
  return /timeout|timed out|ECONN|connection terminated|socket hang up/i.test(
    `${err?.name ?? ''} ${err?.message ?? ''}`,
  );
}

/** Minimal shape of a Stellar Horizon Soroban contract event. */
export interface HorizonContractEvent {
  /** Event topic; index 0 is the event symbol, index 1 is the pool_id. */
  topic: string[];
  /**
   * Event data value; entries are `scValToNative`-decoded and stringified
   * (e.g. `['GDONOR123', '500', '500']` for a contribution).
   */
  value: string[];
  /** Transaction hash — may be undefined for non-donation events. */
  txHash?: string;
  /** Soroban RPC event id (`<ledger>-<tx>-<op>-<event>`): the idempotency key. */
  id?: string;
  ledger?: number;
}

/** Maps on-chain PoolState names to the DB PoolStatus enum. */
const POOL_STATE_TO_STATUS: Record<string, PoolStatus> = {
  Active: PoolStatus.Active,
  Paused: PoolStatus.Paused,
  Completed: PoolStatus.Completed,
  Cancelled: PoolStatus.Cancelled,
  Disbursed: PoolStatus.Disbursed,
  Closed: PoolStatus.Closed,
};

/**
 * Exact event symbols emitted by the contract, per `EVENTS_REFERENCE.md`:
 * - `pool_crtd` — pool created
 * - `contrib`   — contribution made via `donate` / `donate_with_token`
 * - `pool_cls`  — pool closed
 * - `don_refnd` — donation refunded
 * - `app_sub`   — application submitted
 * - `pool_stat` — pool state changed
 * - `sp_accpt`  — pool sponsorship transfer accepted
 */
type EventHandler = (event: HorizonContractEvent) => Promise<void>;

@Injectable()
export class SyncService implements OnModuleInit {
  private readonly logger = new Logger(SyncService.name);
  private currentCursor: string | null = null;

  private readonly rpcServer: StellarRpc.Server;

  /** Topic-symbol → handler map, keyed by the exact symbols from EVENTS_REFERENCE.md. */
  private readonly handlers: Record<string, EventHandler>;

  constructor(
    private readonly poolsService: PoolsService,
    private readonly donationsService: DonationsService,
    @InjectRepository(SyncState)
    private readonly syncStateRepo: Repository<SyncState>,
    private readonly dataSource: DataSource,
    @InjectRepository(IndexerDeadLetter)
    private readonly deadLetters: Repository<IndexerDeadLetter>,
    private readonly advisoryLock: AdvisoryLockService,
    private readonly stellar: StellarConfig,
    @Optional() private readonly history?: HistoryService,
  ) {
    this.rpcServer = new StellarRpc.Server(stellar.rpcUrl);
    this.handlers = {
      pool_crtd: (e) => this.processPoolCreatedEvent(e),
      pool_tok: (e) => this.processPoolTokenSetEvent(e),
      contrib: (e) => this.processDonationEvent(e),
      pool_cls: (e) => this.processPoolClosedEvent(e),
      don_refnd: (e) => this.processRefundEvent(e),
      app_sub: (e) => this.processApplicationSubmittedEvent(e),
      pool_stat: (e) => this.processPoolStateEvent(e),
      sp_accpt: (e) => this.processSponsorAcceptedEvent(e),
    };
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async syncPoolDeadlines(): Promise<void> {
    await this.advisoryLock.runExclusive(
      ADVISORY_LOCK_KEYS.poolDeadlineSync,
      'SyncService.syncPoolDeadlines',
      () => this.poolsService.syncApplicationDeadlines(),
    );
  }

  async onModuleInit() {
    const state = await this.syncStateRepo.findOne({
      where: { key: 'horizon_cursor' },
    });
    if (state) {
      this.currentCursor = state.value;
    }
  }

  getCursor(): string | null {
    return this.currentCursor;
  }

  async saveCursor(cursor: string): Promise<void> {
    this.currentCursor = cursor;
    await this.syncStateRepo.save({ key: 'horizon_cursor', value: cursor });
  }

  /**
   * Fetches contract events via Soroban RPC `getEvents` and dispatches them
   * to the handlers registered in {@link handlers}. Runs under the advisory
   * lock so multiple instances can't poll the same cursor concurrently.
   *
   * The cursor is persisted after each processed page (`saveCursor`), so a
   * restart resumes where the last run stopped. On first start or when the
   * saved cursor has fallen out of RPC retention, polling starts from the
   * configured ledger (`syncStartLedger` / the RPC's oldest ledger).
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async pollHorizonEvents(): Promise<void> {
    await this.advisoryLock.runExclusive(
      ADVISORY_LOCK_KEYS.syncHorizonEvents,
      'SyncService.pollHorizonEvents',
      async () => {
        const filters: StellarRpc.Api.EventFilter[] = [
          { type: 'contract', contractIds: [this.stellar.contractId] },
        ];

        let cursor = this.currentCursor;
        if (cursor && (await this.isCursorStale(cursor))) {
          // The cursor fell out of RPC retention; restart from the
          // configured start ledger (or the RPC's oldest ledger).
          cursor = null;
          this.currentCursor = null;
        }

        let request: StellarRpc.Api.GetEventsRequest;
        if (cursor) {
          request = { filters, cursor };
        } else {
          request = { filters, startLedger: await this.startLedger() };
        }

        for (;;) {
          const response = await this.rpcServer.getEvents(request);
          const events = response.events ?? [];
          const advance = !!response.cursor && events.length > 0;
          for (let i = 0; i < events.length; i++) {
            const isLast = i === events.length - 1;
            await this.processEvent(
              events[i],
              advance && isLast ? response.cursor : undefined,
            );
          }
          if (!advance) break;
          this.currentCursor = response.cursor;
          request = { filters, cursor: response.cursor };
        }
        await this.warnIfDeadLetters();
      },
    );
  }

  /**
   * Ledger to start polling from: the configured `SYNC_START_LEDGER`, else
   * the RPC's oldest retained ledger.
   */
  private async startLedger(): Promise<number> {
    const configured = this.stellar.syncStartLedger;
    if (configured > 0) return configured;
    try {
      const health = await this.rpcServer.getHealth();
      return health.oldestLedger;
    } catch {
      return configured;
    }
  }

  /** True when the saved cursor has fallen out of RPC retention. */
  private async isCursorStale(cursor: string): Promise<boolean> {
    try {
      const health = await this.rpcServer.getHealth();
      return Number(cursor) < health.oldestLedger;
    } catch {
      return false;
    }
  }

  /**
   * Decodes a Soroban RPC contract event into the flat
   * {@link HorizonContractEvent} shape used by the event handlers:
   * topic/value entries are `scValToNative`-decoded and stringified.
   */
  private decodeEvent(
    event: StellarRpc.Api.EventResponse,
  ): HorizonContractEvent {
    const topic = (event.topic ?? []).map((v) => String(scValToNative(v)));
    const nativeValue: unknown = scValToNative(event.value);
    // `pool_stat` values arrive as [[oldState], [newState]] (the contract
    // publishes contracttype enums as ScVal::Vec([Symbol])); unwrap them.
    const value = (
      Array.isArray(nativeValue) ? nativeValue : [nativeValue]
    ).map((v) =>
      Array.isArray(v) && v.length === 1 && typeof v[0] === 'string'
        ? v[0]
        : String(v),
    );
    return {
      topic,
      value,
      txHash: event.txHash || undefined,
      id: event.id,
      ledger: event.ledger,
    };
  }

  /**
   * Applies one event exactly once. The event id is the idempotency key: it is
   * recorded in `processed_events` (together with the cursor when this is the
   * last event of a page) in one DB transaction after the handler succeeds.
   * Transient errors are retried with bounded exponential backoff and then
   * rethrown (the cursor does not advance); permanent errors are written to
   * `indexer_dead_letters` and indexing moves on.
   */
  async processEvent(
    event: StellarRpc.Api.EventResponse,
    cursor?: string,
  ): Promise<void> {
    let decoded: HorizonContractEvent;
    try {
      decoded = this.decodeEvent(event);
    } catch (error) {
      await this.deadLetter(event, null, error, 1, cursor);
      return;
    }
    if (await this.isProcessed(decoded.id)) {
      if (cursor) await this.saveCursor(cursor);
      return;
    }
    const symbol = decoded.topic[0];
    const handler = symbol ? this.handlers[symbol] : undefined;

    let attempts = 0;
    for (;;) {
      attempts++;
      try {
        if (handler) await handler(decoded);
        else this.logger.debug(`No handler for event topic "${symbol}"`);
        await this.markProcessed(decoded, cursor);
        return;
      } catch (error) {
        if (isTransientError(error)) {
          if (attempts >= MAX_ATTEMPTS) throw error;
          await new Promise((r) =>
            setTimeout(r, BACKOFF_BASE_MS * 2 ** (attempts - 1)),
          );
          continue;
        }
        await this.deadLetter(event, decoded, error, attempts, cursor);
        return;
      }
    }
  }

  private async isProcessed(eventId?: string): Promise<boolean> {
    if (!eventId) return false;
    return this.dataSource
      .getRepository(ProcessedEvent)
      .exists({ where: { eventId } });
  }

  private async markProcessed(
    decoded: HorizonContractEvent,
    cursor?: string,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      if (decoded.id) {
        await manager
          .createQueryBuilder()
          .insert()
          .into(ProcessedEvent)
          .values({
            eventId: decoded.id,
            ledger: decoded.ledger != null ? String(decoded.ledger) : null,
            txHash: decoded.txHash ?? null,
            topic: decoded.topic[0] ?? '',
          })
          .orIgnore()
          .execute();
      }
      if (cursor) {
        await manager.save(SyncState, { key: 'horizon_cursor', value: cursor });
      }
    });
    if (cursor) this.currentCursor = cursor;
  }

  private async deadLetter(
    event: StellarRpc.Api.EventResponse,
    decoded: HorizonContractEvent | null,
    error: unknown,
    attempts: number,
    cursor?: string,
  ): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    this.logger.error(`Event ${event.id} dead-lettered: ${message}`);
    let rawXdr: string | null = null;
    try {
      rawXdr = event.value.toXDR('base64');
    } catch {
      rawXdr = null;
    }
    await this.dataSource.transaction(async (manager) => {
      await manager
        .createQueryBuilder()
        .insert()
        .into(IndexerDeadLetter)
        .values({
          eventId: event.id,
          rawXdr,
          topic: decoded?.topic[0] ?? 'undecodable',
          payload: {
            topic: decoded?.topic ?? [],
            value: decoded?.value ?? [],
            txHash: decoded?.txHash,
          },
          error: message,
          attempts,
        })
        .orIgnore()
        .execute();
      if (cursor) {
        await manager.save(SyncState, { key: 'horizon_cursor', value: cursor });
      }
    });
    if (cursor) this.currentCursor = cursor;
  }

  private async warnIfDeadLetters(): Promise<void> {
    const pending = await this.deadLetters.count({
      where: { replayedAt: IsNull() },
    });
    if (pending > 0) {
      this.logger.warn(
        `indexer_dead_letters_pending=${pending} — see GET /admin/indexer/dead-letters`,
      );
    }
  }

  async listDeadLetters(): Promise<IndexerDeadLetter[]> {
    return this.deadLetters.find({ order: { createdAt: 'DESC' }, take: 200 });
  }

  /** Re-applies a dead-lettered event after a code fix; applied at most once. */
  async replayDeadLetter(id: string): Promise<IndexerDeadLetter> {
    const letter = await this.deadLetters.findOne({ where: { id } });
    if (!letter) throw new NotFoundException('Dead letter not found');
    if (letter.replayedAt) return letter;
    const handler = this.handlers[letter.payload.topic[0]];
    if (!handler) throw new NotFoundException('No handler for event topic');
    const decoded: HorizonContractEvent = {
      ...letter.payload,
      id: letter.eventId,
    };
    if (!(await this.isProcessed(letter.eventId))) {
      await handler(decoded);
      await this.markProcessed(decoded);
    }
    letter.replayedAt = new Date();
    return this.deadLetters.save(letter);
  }

  /**
   * Processes a `pool_crtd` (pool created) event emitted by the Stellar smart contract.
   *
   * Expected event shape:
   * - `topic[0]` — Event symbol `"pool_crtd"`.
   * - `topic[1]` — The on-chain pool identifier (`contractPoolId`).
   * - `value[0]` — Wallet address of the pool creator (`creatorWallet`).
   * - `value[1]` — Fundraising goal amount in base units (`goal`).
   * - `value[2]` — Pool title (`title`).
   * - `value[3]` — Pool description (`description`).
   *
   * The method first checks for duplicate transactions (both within-run and persisted).
   * If the transaction is not a duplicate, it upserts the pool record via `PoolsService`.
   *
   * @param event - The Horizon contract event to process.
   */
  async processPoolCreatedEvent(event: HorizonContractEvent): Promise<void> {
    const contractPoolId = event.topic[1];
    const creatorWallet = event.value[0];
    const goal = event.value[1];
    const title = event.value[2];
    const description = event.value[3];

    await this.poolsService.upsertFromChain({
      contractPoolId,
      creatorWallet,
      goal,
      title,
      description,
    });
    if (event.txHash) {
      await this.history?.record(creatorWallet, {
        txHash: event.txHash,
        type: 'pool_creation',
        status: 'completed',
        amount: '0',
        recipient: creatorWallet,
      });
    }
  }

  async processPoolTokenSetEvent(event: HorizonContractEvent): Promise<void> {
    const contractPoolId = event.topic[1];
    const tokenAddress = event.value[1];
    if (
      !contractPoolId ||
      !/^\d+$/.test(contractPoolId) ||
      Number(contractPoolId) > 0xffffffff ||
      !tokenAddress ||
      !StrKey.isValidContract(tokenAddress)
    ) {
      throw new Error('Invalid pool_tok event');
    }
    await this.poolsService.setTokenFromChain(contractPoolId, tokenAddress);
  }

  /**
   * Processes a `pool_cls` (pool closed) event emitted by the Stellar smart contract.
   *
   * Expected event shape:
   * - `topic[0]` — Event symbol `"pool_cls"`.
   * - `topic[1]` — The on-chain pool identifier (`contractPoolId`).
   * - `value` — Not used for this event type (empty array).
   *
   * The method checks for duplicate transactions, then marks the pool as
   * Closed via `PoolsService.markStatus()`.
   *
   * @param event - The Horizon contract event to process.
   */
  async processPoolClosedEvent(event: HorizonContractEvent): Promise<void> {
    const contractPoolId = event.topic[1];
    const pool = await this.poolsService.markStatus(
      contractPoolId,
      PoolStatus.Closed,
    );
    if (event.txHash && pool) {
      await this.history?.record(pool.creatorWallet, {
        txHash: event.txHash,
        type: 'pool_close',
        status: 'completed',
        amount: '0',
        recipient: contractPoolId,
      });
    }
  }

  /**
   * Processes a `pool_stat` event emitted by the contract's `set_pool_state`.
   *
   * Expected event shape (after decoding):
   * - `topic[0]` — Event symbol `"pool_stat"`.
   * - `topic[1]` — The on-chain pool identifier (`contractPoolId`).
   * - `value[1]` — New on-chain state name (e.g. `"Completed"`).
   *
   * Maps the on-chain state to the DB `PoolStatus` and stores it.
   *
   * @param event - The Horizon contract event to process.
   */
  async processPoolStateEvent(event: HorizonContractEvent): Promise<void> {
    const contractPoolId = event.topic[1];
    const stateName = event.value[1];
    const status = stateName ? POOL_STATE_TO_STATUS[stateName] : undefined;
    if (!status) return;
    await this.poolsService.markStatus(contractPoolId, status);
  }

  /**
   * Processes a `sp_accpt` (sponsorship accepted) event emitted by the
   * contract's `accept_sponsor` function.
   *
   * Expected event shape:
   * - `topic[0]` — Event symbol `"sp_accpt"`.
   * - `topic[1]` — The on-chain pool identifier (`contractPoolId`).
   * - `value[0]` — Wallet address of the previous sponsor.
   * - `value[1]` — Wallet address of the new sponsor (`creatorWallet`).
   *
   * Repoints the pool's stored creator/sponsor wallet at the new sponsor so the
   * API's creator-ownership checks follow the on-chain transfer. A no-op when
   * the event is missing its pool id or new sponsor.
   *
   * @param event - The Horizon contract event to process.
   */
  async processSponsorAcceptedEvent(
    event: HorizonContractEvent,
  ): Promise<void> {
    const contractPoolId = event.topic[1];
    const newSponsor = event.value[1];
    if (!contractPoolId || !newSponsor) return;
    await this.poolsService.updateSponsor(contractPoolId, newSponsor);
  }

  /**
   * Processes an `app_sub` (application submitted) event emitted by the contract.
   *
   * Expected event shape:
   * - `topic[0]` — Event symbol `"app_sub"`.
   * - `topic[1]` — The on-chain pool identifier (`contractPoolId`).
   * - `value[0]` — Wallet address of the applicant (`applicantWallet`).
   *
   * Application records are managed by the applications module; this handler
   * exists so the event is acknowledged rather than silently dropped.
   *
   * @param event - The Horizon contract event to process.
   */
  async processApplicationSubmittedEvent(
    event: HorizonContractEvent,
  ): Promise<void> {
    this.logger.debug(
      `Application submitted for pool ${event.topic[1]} by ${event.value[0]}`,
    );
  }

  /** Short display code; the exact token is stored in `tokenContract`. */
  private assetCode(
    tokenContract: string | null,
    poolToken?: string | null,
  ): string {
    const native = Asset.native().contractId(this.stellar.networkPassphrase);
    if (tokenContract === native) return 'XLM';
    if (poolToken && poolToken.length <= 12) return poolToken;
    return tokenContract ? 'TOKEN' : 'XLM';
  }

  /**
   * Reads the `token` argument of the matching `donate_with_token` call from
   * the transaction, including calls made through another contract.
   */
  private async resolveDonationToken(
    txHash: string,
    poolId: string,
    donor: string,
  ): Promise<string | null> {
    try {
      const response = await this.rpcServer.getTransaction(txHash);
      if (response.status !== StellarRpc.Api.GetTransactionStatus.SUCCESS) {
        return null;
      }
      const parsed = TransactionBuilder.fromXDR(
        response.envelopeXdr,
        this.stellar.networkPassphrase,
      );
      const tx =
        parsed instanceof FeeBumpTransaction
          ? parsed.innerTransaction
          : parsed;
      const op = tx.operations[0];
      if (op?.type !== 'invokeHostFunction') return null;

      const calls: xdr.InvokeContractArgs[] = [];
      if (op.func.switch().name === 'hostFunctionTypeInvokeContract') {
        calls.push(op.func.invokeContract());
      }
      const walk = (node: xdr.SorobanAuthorizedInvocation): void => {
        const fn = node.function();
        if (fn.switch().name === 'sorobanAuthorizedFunctionTypeContractFn') {
          calls.push(fn.contractFn());
        }
        node.subInvocations().forEach(walk);
      };
      (op.auth ?? []).forEach((entry) => walk(entry.rootInvocation()));

      for (const call of calls) {
        const args = call.args();
        if (
          call.functionName().toString() === 'donate_with_token' &&
          Address.fromScAddress(call.contractAddress()).toString() ===
            this.stellar.contractId &&
          args.length >= 3 &&
          String(scValToNative(args[0])) === poolId &&
          String(scValToNative(args[1])) === donor
        ) {
          return String(scValToNative(args[2]));
        }
      }
    } catch (error) {
      this.logger.warn(
        `Could not read token for tx ${txHash}: ${String(error)}`,
      );
    }
    return null;
  }

  /**
   * Processes a `contrib` (contribution) event emitted by the contract's
   * `donate` / `donate_with_token` functions.
   *
   * Both `recordDonation` and the subsequent `incrementRaised` / `setRaised`
   * are executed inside a single Postgres transaction (issue #1695) so a
   * crash between the two writes cannot leave an uncounted row.
   * `incrementRaised` is skipped when `recordDonation` returns an existing
   * row (unique-constraint hit on `tx_hash`), preventing double-counting of
   * replayed events.
   *
   * Expected event shape:
   * - `topic[0]` — Event symbol `"contrib"`.
   * - `topic[1]` — The on-chain pool identifier (`contractPoolId`).
   * - `value[0]` — Wallet address of the donor (`donorWallet`).
   * - `value[1]` — Contribution amount in base units (`amount`).
   * - `value[2]` — The pool's running total after this contribution
   *   (`newTotal`), **not** an asset code.
   * - `txHash` — **Required** for contribution events. If missing, the event is skipped with a warning.
   *
   * @param event - The Horizon contract event to process.
   */
  async processDonationEvent(event: HorizonContractEvent): Promise<void> {
    if (!event.txHash) {
      this.logger.warn('Contribution event missing txHash — skipping');
      return;
    }

    const contractPoolId = event.topic[1];
    const donorWallet = event.value[0];
    const amount = event.value[1];
    const newTotal = event.value[2];

    // The event carries no token, so read it from the donation transaction.
    const pool = await this.poolsService.findByContractId(contractPoolId);
    const poolToken = pool?.tokenAddress;
    const tokenContract =
      (await this.resolveDonationToken(
        event.txHash,
        contractPoolId,
        donorWallet,
      )) ?? (poolToken && StrKey.isValidContract(poolToken) ? poolToken : null);
    if (!tokenContract) {
      this.logger.warn(`No token contract resolved for tx ${event.txHash}`);
    }
    const asset = this.assetCode(tokenContract, poolToken);

    const donationData = {
      poolId: contractPoolId,
      donorWallet,
      amount,
      asset,
      tokenContract,
      txHash: event.txHash,
    };

    // Issue #1695: wrap recordDonation + raised update in a single atomic
    // transaction so a crash between the two writes cannot leave the pool
    // balance inconsistent.  When recordDonation returns an existing row
    // (duplicate tx_hash), raised is NOT incremented a second time.
    let isNewRow = true;

    if (this.dataSource) {
      await this.dataSource.transaction(async (manager) => {
        const donationRepo = manager.getRepository(Donation);

        try {
          await donationRepo.save(
            donationRepo.create({
              poolId: donationData.poolId,
              donorWallet: donationData.donorWallet,
              amount: donationData.amount,
              asset: donationData.asset,
              tokenContract: donationData.tokenContract ?? null,
              txHash: donationData.txHash,
            }),
          );
        } catch (error) {
          if (
            error instanceof QueryFailedError &&
            'code' in error.driverError &&
            (error.driverError as { code?: string }).code === '23505'
          ) {
            // Duplicate: donation already recorded — do not increment raised.
            isNewRow = false;
            return;
          }
          throw error;
        }

        // Only update raised when a new donation row was actually inserted.
        const poolRepo = manager.getRepository(Pool);
        const poolRecord = await poolRepo.findOne({
          where: { contractPoolId },
        });
        if (poolRecord) {
          if (newTotal !== undefined && newTotal !== '') {
            poolRecord.raised = newTotal;
          } else {
            const currentRaised = BigInt(poolRecord.raised || '0');
            poolRecord.raised = (currentRaised + BigInt(amount)).toString();
          }
          await poolRepo.save(poolRecord);
        }
      });
    } else {
      // Fallback path (no DataSource injected, e.g. tests without a real DB).
      try {
        await this.donationsService.recordDonation(donationData);
      } catch (error) {
        if (
          error instanceof Error &&
          (error as NodeJS.ErrnoException).code === '23505'
        ) {
          this.logger.warn(
            `Donation already recorded for tx ${event.txHash} — skipping`,
          );
          return;
        }
        throw error;
      }

      if (newTotal !== undefined && newTotal !== '') {
        await this.poolsService.setRaised(contractPoolId, newTotal);
      } else {
        await this.poolsService.incrementRaised(contractPoolId, amount);
      }
    }

    // Mirror the contract: a contribution that reaches the goal moves the
    // pool to Completed (`donate` sets `PoolState::Completed` when
    // `collected >= goal`).
    if (isNewRow) {
      const updated = await this.poolsService.findByContractId(contractPoolId);
      if (
        updated &&
        BigInt(updated.raised || '0') >= BigInt(updated.goal || '0')
      ) {
        await this.poolsService.markStatus(contractPoolId, PoolStatus.Completed);
      }
    }
  }

  /**
   * Alias kept for backward compatibility with existing callers that use the
   * old name `processContributionEvent`.
   * @deprecated Use `processDonationEvent` instead.
   */
  async processContributionEvent(event: HorizonContractEvent): Promise<void> {
    return this.processDonationEvent(event);
  }

  /**
   * Processes a `don_refnd` (donation refunded) event emitted by the contract.
   *
   * Expected event shape:
   * - `topic[0]` — Event symbol `"don_refnd"`.
   * - `topic[1]` — The on-chain pool identifier (`contractPoolId`).
   * - `value[0]` — Wallet address of the donor (`donorWallet`).
   * - `value[1]` — Refunded amount in base units (`amount`).
   * - `value[2]` — Donor count after the refund (issue #1809). Optional: events
   *   emitted by earlier contract versions omit it, and it is not read here.
   * - `txHash` — **Required** for refund events. If missing, the event is skipped with a warning.
   *
   * Persists the refund, marks matching donations, and decrements raised in
   * one transaction. Replayed refund transactions are ignored by recordRefund.
   *
   * @param event - The Horizon contract event to process.
   */
  async processRefundEvent(event: HorizonContractEvent): Promise<void> {
    if (!event.txHash) {
      this.logger.warn('Refund event missing txHash — skipping');
      return;
    }

    const contractPoolId = event.topic[1];
    const donorWallet = event.value[0];
    const amount = event.value[1];

    await this.donationsService.recordRefund({
      poolId: contractPoolId,
      donorWallet,
      amount,
      txHash: event.txHash,
    });
  }

  /**
   * Alias kept for backward compatibility with existing callers that use the
   * old name `processDonationRefundedEvent`.
   * @deprecated Use `processRefundEvent` instead.
   */
  async processDonationRefundedEvent(
    event: HorizonContractEvent,
  ): Promise<void> {
    return this.processRefundEvent(event);
  }
}