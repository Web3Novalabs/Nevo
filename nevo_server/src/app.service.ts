import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { rpc as StellarRpc } from '@stellar/stellar-sdk';
import { DataSource } from 'typeorm';
import { StellarConfig } from './contract/stellar.config.js';

export const READINESS_CHECK_TIMEOUT_MS = 3_000;

export interface ReadinessCheckResult {
  status: 'ok' | 'error';
  error?: string;
}

export interface ReadinessResponse {
  status: 'ok' | 'error';
  timestamp: string;
  checks: {
    database: ReadinessCheckResult;
    rpc: ReadinessCheckResult;
  };
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

@Injectable()
export class AppService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly stellarConfig: StellarConfig,
  ) {}

  getHello(): string {
    return 'Hello World!';
  }

  async getReadiness(): Promise<ReadinessResponse> {
    const [database, rpc] = await Promise.all([
      this.checkDatabase(),
      this.checkRpc(),
    ]);

    const status =
      database.status === 'ok' && rpc.status === 'ok' ? 'ok' : 'error';

    return {
      status,
      timestamp: new Date().toISOString(),
      checks: { database, rpc },
    };
  }

  private async checkDatabase(): Promise<ReadinessCheckResult> {
    try {
      await withTimeout(
        this.dataSource.query('SELECT 1'),
        READINESS_CHECK_TIMEOUT_MS,
        'Database check',
      );
      return { status: 'ok' };
    } catch {
      return {
        status: 'error',
        error: 'Database unavailable',
      };
    }
  }

  private async checkRpc(): Promise<ReadinessCheckResult> {
    try {
      const server = new StellarRpc.Server(this.stellarConfig.rpcUrl);
      await withTimeout(
        server.getLatestLedger(),
        READINESS_CHECK_TIMEOUT_MS,
        'Stellar RPC check',
      );
      return { status: 'ok' };
    } catch {
      return {
        status: 'error',
        error: 'Stellar RPC unavailable',
      };
    }
  }
}
