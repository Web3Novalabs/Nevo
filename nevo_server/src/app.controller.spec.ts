import { HttpStatus } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { getDataSourceToken } from '@nestjs/typeorm';
import { rpc as StellarRpc } from '@stellar/stellar-sdk';
import type { Response } from 'express';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { StellarConfig } from './contract/stellar.config';

describe('AppController', () => {
  let appController: AppController;
  let mockDataSource: { query: jest.Mock };
  let mockGetLatestLedger: jest.Mock;

  beforeEach(async () => {
    mockDataSource = {
      query: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    };
    mockGetLatestLedger = jest.fn().mockResolvedValue({ sequence: 12345 });

    jest.spyOn(StellarRpc, 'Server').mockImplementation(
      () =>
        ({
          getLatestLedger: mockGetLatestLedger,
        }) as unknown as StellarRpc.Server,
    );

    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        { provide: JwtService, useValue: {} },
        { provide: getDataSourceToken(), useValue: mockDataSource },
        {
          provide: StellarConfig,
          useValue: { rpcUrl: 'https://soroban-testnet.stellar.org' },
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(appController.getHello()).toBe('Hello World!');
    });
  });

  describe('health', () => {
    it('should return ok status with timestamp', () => {
      const result = appController.getHealth();
      expect(result.status).toBe('ok');
      expect(result.timestamp).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
      );
    });
  });

  describe('health/ready', () => {
    const createMockRes = () =>
      ({
        status: jest.fn(),
      }) as unknown as Response;

    it('returns 200 and ok status when both DB and RPC are reachable', async () => {
      const res = createMockRes();
      const result = await appController.getReadiness(res);

      expect(mockDataSource.query).toHaveBeenCalledWith('SELECT 1');
      expect(mockGetLatestLedger).toHaveBeenCalledTimes(1);
      expect(res.status).not.toHaveBeenCalled();
      expect(result.status).toBe('ok');
      expect(result.checks).toEqual({
        database: { status: 'ok' },
        rpc: { status: 'ok' },
      });
    });

    it('returns 503 when database check fails and RPC succeeds', async () => {
      mockDataSource.query.mockRejectedValue(new Error('connection refused'));
      const res = createMockRes();

      const result = await appController.getReadiness(res);

      expect(res.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
      expect(result.status).toBe('error');
      expect(result.checks.database).toEqual({
        status: 'error',
        error: 'Database unavailable',
      });
      expect(result.checks.rpc).toEqual({ status: 'ok' });
    });

    it('returns 503 when RPC check fails and database succeeds', async () => {
      mockGetLatestLedger.mockRejectedValue(new Error('rpc unreachable'));
      const res = createMockRes();

      const result = await appController.getReadiness(res);

      expect(res.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
      expect(result.status).toBe('error');
      expect(result.checks.database).toEqual({ status: 'ok' });
      expect(result.checks.rpc).toEqual({
        status: 'error',
        error: 'Stellar RPC unavailable',
      });
    });

    it('returns 503 when both database and RPC checks fail', async () => {
      mockDataSource.query.mockRejectedValue(new Error('db down'));
      mockGetLatestLedger.mockRejectedValue(new Error('rpc down'));
      const res = createMockRes();

      const result = await appController.getReadiness(res);

      expect(res.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
      expect(result.status).toBe('error');
      expect(result.checks.database).toEqual({
        status: 'error',
        error: 'Database unavailable',
      });
      expect(result.checks.rpc).toEqual({
        status: 'error',
        error: 'Stellar RPC unavailable',
      });
    });
  });
});
