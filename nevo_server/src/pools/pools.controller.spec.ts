import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PoolsController } from './pools.controller';
import { PoolsService } from './pools.service';
import { JwtService } from '@nestjs/jwt';
import { DonationsService } from '../donations/donations.service';
import { ContractService } from '../contract/contract.service';
import { JwtStrategy } from '../auth/jwt.strategy';
import { UsersService } from '../users/users.service';
import { FilterPoolsDto } from './dto/filter-pools.dto';
import { UpdatePoolDto } from './dto/update-pool.dto';
import { DonatePoolDto } from './dto/donate-pool.dto';

describe('PoolsController', () => {
  let controller: PoolsController;
  let service: PoolsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PoolsController],
      providers: [
        {
          provide: PoolsService,
          useValue: {
            findAll: jest.fn().mockImplementation((query: FilterPoolsDto) =>
              Promise.resolve({
                data: [],
                total: 0,
                page: query.page ?? 1,
                limit: query.limit ?? 20,
              }),
            ),
            findOneMerged: jest.fn(),
            create: jest.fn(),
            updateMeta: jest.fn(),
            findByContractId: jest.fn(),
            buildWithdrawTx: jest.fn(),
            buildClosePoolTx: jest.fn(),
            getCategories: jest.fn().mockResolvedValue([]),
          },
        },
        {
          provide: ContractService,
          useValue: {
            buildDonateTransaction: jest.fn(),
            buildClosePoolTransaction: jest.fn(),
            getPoolOnChain: jest.fn(),
          },
        },
        {
          provide: JwtService,
          useValue: {},
        },
      ],
    }).compile();

    controller = module.get<PoolsController>(PoolsController);
    service = module.get<PoolsService>(PoolsService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should call service.findAll with query parameters', async () => {
    const query: FilterPoolsDto = { page: 2, limit: 5, search: 'Water' };
    const spy = jest.spyOn(service, 'findAll');

    const result = await controller.findAll(query);

    expect(spy).toHaveBeenCalledWith(query);
    expect(result.page).toBe(2);
    expect(result.limit).toBe(5);
  });

  describe('findOne', () => {
    it('should return a pool when found', async () => {
      const mockPool = { contractPoolId: '1', title: 'Test Pool' };
      jest.spyOn(service, 'findOneMerged').mockResolvedValue(mockPool);

      const result = await controller.findOne('1');

      expect(result).toEqual(mockPool);
      expect(service.findOneMerged).toHaveBeenCalledWith('1');
    });

    it('should throw NotFoundException when pool not found', async () => {
      jest.spyOn(service, 'findOneMerged').mockResolvedValue(null);

      await expect(controller.findOne('999')).rejects.toThrow('Pool not found');
    });
  });

  describe('updateMeta', () => {
    it('should update pool metadata', async () => {
      const dto: UpdatePoolDto = { description: 'Updated description' };
      const mockPool = {
        contractPoolId: '1',
        description: 'Updated description',
      };
      jest
        .spyOn(service, 'findByContractId')
        .mockResolvedValue({ contractPoolId: '1', creatorWallet: 'GCREATOR' });
      jest.spyOn(service, 'updateMeta').mockResolvedValue(mockPool);

      const result = await controller.updateMeta('1', dto, {
        user: { publicKey: 'GCREATOR' },
      });

      expect(result).toEqual(mockPool);
      expect(service.updateMeta).toHaveBeenCalledWith('1', dto);
    });

    it('should throw NotFoundException when pool not found', async () => {
      const dto: UpdatePoolDto = { description: 'Updated description' };
      jest.spyOn(service, 'findByContractId').mockResolvedValue(null);

      await expect(
        controller.updateMeta('999', dto, { user: { publicKey: 'GCREATOR' } }),
      ).rejects.toThrow('Pool not found');
      expect(service.updateMeta).not.toHaveBeenCalled();
    });
  });
});

// ---------------------------------------------------------------------------
// Issue #1696 — POST /pools: JWT auth, on-chain sponsor verification, 409
// ---------------------------------------------------------------------------

describe('PoolsController (create — Issue #1696)', () => {
  const creatorFixture = 'G' + 'A'.repeat(55);
  const differentFixture = 'G' + 'B'.repeat(55);
  let app: INestApplication;
  let poolsService: {
    findByContractId: jest.Mock;
    create: jest.Mock;
  };
  let contractService: {
    getPoolOnChain: jest.Mock;
  };
  const jwtSecret = process.env.JWT_SECRET ?? 'dev-secret';

  /**
   * Signs a minimal JWT whose `sub` claim is the given public key.
   * The JwtStrategy maps `payload.sub` → `publicKey` when `publicKey` is absent.
   */
  const signToken = (sub: string) =>
    new JwtService({ secret: jwtSecret }).sign({ sub, tokenVersion: 0 });

  /**
   * Minimal valid CreatePoolDto payload (without `creatorWallet` — it must
   * be derived from the JWT and not accepted from the body).
   */
  const validBody = {
    contractPoolId: '42',
    creatorWallet: creatorFixture,
    title: 'My Pool',
    description: 'A pool description',
    goal: '1000000000',
  };

  beforeEach(async () => {
    poolsService = {
      findByContractId: jest.fn(),
      create: jest.fn(),
    };
    contractService = {
      getPoolOnChain: jest.fn(),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [PoolsController],
      providers: [
        { provide: PoolsService, useValue: poolsService },
        { provide: DonationsService, useValue: {} },
        { provide: ContractService, useValue: contractService },
        { provide: JwtService, useValue: {} },
        {
          provide: UsersService,
          useValue: {
            findByPublicKey: jest
              .fn()
              .mockImplementation((publicKey: string) =>
                Promise.resolve({ publicKey, tokenVersion: 0 }),
              ),
          },
        },
        JwtStrategy,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  // ── (1) Unauthenticated request returns 401 ──────────────────────────────

  it('rejects an unauthenticated POST /pools with 401', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send(validBody)
      .expect(401);

    expect(poolsService.findByContractId).not.toHaveBeenCalled();
    expect(contractService.getPoolOnChain).not.toHaveBeenCalled();
    expect(poolsService.create).not.toHaveBeenCalled();
  });

  // ── (2) Duplicate contractPoolId returns 409 ─────────────────────────────

  it('returns 409 Conflict when contractPoolId is already registered', async () => {
    poolsService.findByContractId.mockResolvedValue({
      contractPoolId: '42',
      creatorWallet: creatorFixture,
    });
    const token = signToken(creatorFixture);

    await request(app.getHttpServer())
      .post('/pools')
      .set('Authorization', `Bearer ${token}`)
      .send(validBody)
      .expect(409);

    expect(contractService.getPoolOnChain).not.toHaveBeenCalled();
    expect(poolsService.create).not.toHaveBeenCalled();
  });

  // ── (3) Non-existent on-chain pool returns 404 ───────────────────────────

  it('returns 404 when the on-chain pool does not exist', async () => {
    poolsService.findByContractId.mockResolvedValue(null);
    contractService.getPoolOnChain.mockResolvedValue(null);
    const token = signToken(creatorFixture);

    await request(app.getHttpServer())
      .post('/pools')
      .set('Authorization', `Bearer ${token}`)
      .send(validBody)
      .expect(404);

    expect(poolsService.create).not.toHaveBeenCalled();
  });

  // ── (4) Mismatched on-chain sponsor returns 403 ───────────────────────────

  it('returns 403 when the authenticated wallet is not the on-chain sponsor', async () => {
    poolsService.findByContractId.mockResolvedValue(null);
    contractService.getPoolOnChain.mockResolvedValue({
      id: 42,
      creator: creatorFixture, // real owner
      goal: 1000000000n,
      collected: 0n,
      closed: false,
    });
    // Attacker signs in as a different wallet
    const token = signToken(differentFixture);

    await request(app.getHttpServer())
      .post('/pools')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...validBody, contractPoolId: '42' })
      .expect(403);

    expect(poolsService.create).not.toHaveBeenCalled();
  });

  // ── (5) Valid creation by the on-chain sponsor succeeds (201) ─────────────

  it('creates the pool and returns 201 when the JWT wallet matches the on-chain sponsor', async () => {
    const sponsorWallet = creatorFixture;
    poolsService.findByContractId.mockResolvedValue(null);
    contractService.getPoolOnChain.mockResolvedValue({
      id: 42,
      creator: sponsorWallet,
      goal: 1000000000n,
      collected: 0n,
      closed: false,
    });
    poolsService.create.mockResolvedValue({
      contractPoolId: '42',
      creatorWallet: sponsorWallet,
      title: 'My Pool',
      description: 'A pool description',
      goal: '1000000000',
    });
    const token = signToken(sponsorWallet);

    const res = await request(app.getHttpServer())
      .post('/pools')
      .set('Authorization', `Bearer ${token}`)
      .send(validBody)
      .expect(201);

    expect(res.body.contractPoolId).toBe('42');
    // creatorWallet in the saved record must come from the JWT, not the body.
    expect(poolsService.create).toHaveBeenCalledWith(
      expect.objectContaining({ creatorWallet: sponsorWallet }),
    );
  });

  // ── (6) creatorWallet in the body is ignored; JWT wallet is used ──────────

  it('ignores a client-supplied creatorWallet and uses the JWT wallet instead', async () => {
    const sponsorWallet = creatorFixture;
    poolsService.findByContractId.mockResolvedValue(null);
    contractService.getPoolOnChain.mockResolvedValue({
      id: 42,
      creator: sponsorWallet,
      goal: 1000000000n,
      collected: 0n,
      closed: false,
    });
    poolsService.create.mockResolvedValue({
      contractPoolId: '42',
      creatorWallet: sponsorWallet,
    });
    const token = signToken(sponsorWallet);

    await request(app.getHttpServer())
      .post('/pools')
      .set('Authorization', `Bearer ${token}`)
      // body supplies a different wallet — it must be ignored
      .send({ ...validBody, creatorWallet: differentFixture })
      .expect(201);

    // The service must have been called with the JWT wallet, not the body wallet.
    expect(poolsService.create).toHaveBeenCalledWith(
      expect.objectContaining({ creatorWallet: sponsorWallet }),
    );
  });

  // ── (7) Non-numeric contractPoolId is rejected as 404 ────────────────────

  it('returns 404 when contractPoolId is not a valid number', async () => {
    poolsService.findByContractId.mockResolvedValue(null);
    const token = signToken(creatorFixture);

    await request(app.getHttpServer())
      .post('/pools')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...validBody, contractPoolId: 'not-a-number' })
      .expect(404);

    expect(contractService.getPoolOnChain).not.toHaveBeenCalled();
    expect(poolsService.create).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Metadata update auth tests
// ---------------------------------------------------------------------------

describe('PoolsController (updateMeta auth)', () => {
  let app: INestApplication;
  let poolsService: {
    findByContractId: jest.Mock;
    updateMeta: jest.Mock;
  };
  const jwtSecret = process.env.JWT_SECRET ?? 'dev-secret';
  const signToken = (sub: string) =>
    new JwtService({ secret: jwtSecret }).sign({ sub, tokenVersion: 0 });
  const dto: UpdatePoolDto = { description: 'Updated description' };

  beforeEach(async () => {
    poolsService = {
      findByContractId: jest
        .fn()
        .mockResolvedValue({ contractPoolId: '1', creatorWallet: 'GCREATOR' }),
      updateMeta: jest.fn().mockResolvedValue({ contractPoolId: '1', ...dto }),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [PoolsController],
      providers: [
        { provide: PoolsService, useValue: poolsService },
        { provide: DonationsService, useValue: {} },
        { provide: ContractService, useValue: {} },
        { provide: JwtService, useValue: {} },
        {
          provide: UsersService,
          useValue: {
            findByPublicKey: jest
              .fn()
              .mockImplementation((publicKey: string) =>
                Promise.resolve({ publicKey, tokenVersion: 0 }),
              ),
          },
        },
        JwtStrategy,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects an unauthenticated update with 401', async () => {
    await request(app.getHttpServer()).patch('/pools/1').send(dto).expect(401);

    expect(poolsService.findByContractId).not.toHaveBeenCalled();
    expect(poolsService.updateMeta).not.toHaveBeenCalled();
  });

  it('forbids an update from a wallet that is not the pool creator', async () => {
    await request(app.getHttpServer())
      .patch('/pools/1')
      .set('Authorization', `Bearer ${signToken('GATTACKER')}`)
      .send(dto)
      .expect(403);

    expect(poolsService.updateMeta).not.toHaveBeenCalled();
  });

  it('lets the pool creator update the metadata', async () => {
    await request(app.getHttpServer())
      .patch('/pools/1')
      .set('Authorization', `Bearer ${signToken('GCREATOR')}`)
      .send(dto)
      .expect(200)
      .expect({ contractPoolId: '1', ...dto });

    expect(poolsService.updateMeta).toHaveBeenCalledWith('1', dto);
  });

  it('returns 404 when the pool does not exist', async () => {
    poolsService.findByContractId.mockResolvedValue(null);

    await request(app.getHttpServer())
      .patch('/pools/999')
      .set('Authorization', `Bearer ${signToken('GCREATOR')}`)
      .send(dto)
      .expect(404);

    expect(poolsService.updateMeta).not.toHaveBeenCalled();
  });
});

describe('PoolsController (withdraw auth)', () => {
  let app: INestApplication;
  let poolsService: {
    findByContractId: jest.Mock;
    buildWithdrawTx: jest.Mock;
  };
  const jwtSecret = process.env.JWT_SECRET ?? 'dev-secret';
  const signToken = (sub: string) =>
    new JwtService({ secret: jwtSecret }).sign({ sub, tokenVersion: 0 });

  beforeEach(async () => {
    poolsService = {
      findByContractId: jest.fn(),
      buildWithdrawTx: jest.fn(),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [PoolsController],
      providers: [
        { provide: PoolsService, useValue: poolsService },
        { provide: DonationsService, useValue: {} },
        { provide: ContractService, useValue: {} },
        { provide: JwtService, useValue: {} },
        {
          provide: UsersService,
          useValue: {
            findByPublicKey: jest
              .fn()
              .mockImplementation((publicKey: string) =>
                Promise.resolve({ publicKey, tokenVersion: 0 }),
              ),
          },
        },
        JwtStrategy,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects an unauthenticated withdraw request', async () => {
    await request(app.getHttpServer()).post('/pools/1/withdraw').expect(401);

    expect(poolsService.findByContractId).not.toHaveBeenCalled();
  });

  it('derives the requester wallet from the JWT instead of the body', async () => {
    poolsService.findByContractId.mockResolvedValue({
      contractPoolId: '1',
      creatorWallet: 'GCREATOR',
    });
    poolsService.buildWithdrawTx.mockResolvedValue({
      unsignedXdr: 'xdr',
      poolId: '1',
    });
    const token = signToken('GCREATOR');

    await request(app.getHttpServer())
      .post('/pools/1/withdraw')
      .set('Authorization', `Bearer ${token}`)
      .send({ requesterWallet: 'GATTACKER' })
      .expect(201);

    expect(poolsService.buildWithdrawTx).toHaveBeenCalled();
  });

  it('authorizes the indexed sponsor after transfer', async () => {
    poolsService.findByContractId.mockResolvedValue({
      contractPoolId: '1',
      creatorWallet: 'GNEWSPONSOR',
    });
    poolsService.buildWithdrawTx.mockResolvedValue({
      unsignedXdr: 'xdr',
      poolId: '1',
    });
    const token = signToken('GNEWSPONSOR');

    await request(app.getHttpServer())
      .post('/pools/1/withdraw')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(poolsService.buildWithdrawTx).toHaveBeenCalled();
  });

  it('forbids the previous sponsor after transfer', async () => {
    poolsService.findByContractId.mockResolvedValue({
      contractPoolId: '1',
      creatorWallet: 'GNEWSPONSOR',
    });
    const token = signToken('GOLDSPONSOR');

    await request(app.getHttpServer())
      .post('/pools/1/withdraw')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    expect(poolsService.buildWithdrawTx).not.toHaveBeenCalled();
  });

  it('forbids withdrawal when the JWT wallet is not the pool creator', async () => {
    poolsService.findByContractId.mockResolvedValue({
      contractPoolId: '1',
      creatorWallet: 'GCREATOR',
    });
    const token = signToken('GATTACKER');

    await request(app.getHttpServer())
      .post('/pools/1/withdraw')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    expect(poolsService.buildWithdrawTx).not.toHaveBeenCalled();
  });

  it('returns 404 when pool does not exist for withdraw', async () => {
    poolsService.findByContractId.mockResolvedValue(null);
    const token = signToken('GCREATOR');

    await request(app.getHttpServer())
      .post('/pools/999/withdraw')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    expect(poolsService.buildWithdrawTx).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Close auth tests
// ---------------------------------------------------------------------------

describe('PoolsController (close auth)', () => {
  let app: INestApplication;
  let poolsService: {
    findByContractId: jest.Mock;
    buildClosePoolTx: jest.Mock;
  };
  const jwtSecret = process.env.JWT_SECRET ?? 'dev-secret';
  const signToken = (sub: string) =>
    new JwtService({ secret: jwtSecret }).sign({ sub, tokenVersion: 0 });

  beforeEach(async () => {
    poolsService = {
      findByContractId: jest.fn(),
      buildClosePoolTx: jest.fn(),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [PoolsController],
      providers: [
        { provide: PoolsService, useValue: poolsService },
        { provide: DonationsService, useValue: {} },
        { provide: ContractService, useValue: {} },
        { provide: JwtService, useValue: {} },
        {
          provide: UsersService,
          useValue: {
            findByPublicKey: jest
              .fn()
              .mockImplementation((publicKey: string) =>
                Promise.resolve({ publicKey, tokenVersion: 0 }),
              ),
          },
        },
        JwtStrategy,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects an unauthenticated close request', async () => {
    await request(app.getHttpServer()).post('/pools/1/close').expect(401);

    expect(poolsService.findByContractId).not.toHaveBeenCalled();
  });

  it('allows close when JWT wallet is the pool creator', async () => {
    poolsService.findByContractId.mockResolvedValue({
      contractPoolId: '1',
      creatorWallet: 'GCREATOR',
    });
    poolsService.buildClosePoolTx.mockResolvedValue({
      unsignedXdr: 'xdr',
    });
    const token = signToken('GCREATOR');

    await request(app.getHttpServer())
      .post('/pools/1/close')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(poolsService.buildClosePoolTx).toHaveBeenCalled();
  });

  it('forbids close when the JWT wallet is not the pool creator', async () => {
    poolsService.findByContractId.mockResolvedValue({
      contractPoolId: '1',
      creatorWallet: 'GCREATOR',
    });
    const token = signToken('GATTACKER');

    await request(app.getHttpServer())
      .post('/pools/1/close')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    expect(poolsService.buildClosePoolTx).not.toHaveBeenCalled();
  });

  it('returns 404 when pool does not exist for close', async () => {
    poolsService.findByContractId.mockResolvedValue(null);
    const token = signToken('GCREATOR');

    await request(app.getHttpServer())
      .post('/pools/999/close')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    expect(poolsService.buildClosePoolTx).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Donate auth tests
// ---------------------------------------------------------------------------

describe('PoolsController (donate auth)', () => {
  let app: INestApplication;
  let poolsService: {
    findByContractId: jest.Mock;
    buildDonateTx: jest.Mock;
  };
  const jwtSecret = process.env.JWT_SECRET ?? 'dev-secret';
  const signToken = (sub: string) =>
    new JwtService({ secret: jwtSecret }).sign({ sub, tokenVersion: 0 });

  beforeEach(async () => {
    poolsService = {
      findByContractId: jest.fn(),
      buildDonateTx: jest.fn(),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [PoolsController],
      providers: [
        { provide: PoolsService, useValue: poolsService },
        { provide: DonationsService, useValue: {} },
        { provide: ContractService, useValue: {} },
        { provide: JwtService, useValue: {} },
        {
          provide: UsersService,
          useValue: {
            findByPublicKey: jest
              .fn()
              .mockImplementation((publicKey: string) =>
                Promise.resolve({ publicKey, tokenVersion: 0 }),
              ),
          },
        },
        JwtStrategy,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects an unauthenticated donate request', async () => {
    await request(app.getHttpServer()).post('/pools/1/donate').expect(401);

    expect(poolsService.findByContractId).not.toHaveBeenCalled();
  });

  it('builds donation transaction for authenticated user', async () => {
    poolsService.findByContractId.mockResolvedValue({
      contractPoolId: '1',
      creatorWallet: 'GCREATOR',
      tokenAddress: 'GTOKEN',
    });
    poolsService.buildDonateTx.mockResolvedValue({
      unsignedXdr: 'unsigned_xdr',
      poolId: '1',
    });
    const token = signToken('GDONOR');
    const dto: DonatePoolDto = { amount: '10000000' };

    await request(app.getHttpServer())
      .post('/pools/1/donate')
      .set('Authorization', `Bearer ${token}`)
      .send(dto)
      .expect(201)
      .expect({ unsignedXdr: 'unsigned_xdr' });

    expect(poolsService.buildDonateTx).toHaveBeenCalledWith(
      expect.objectContaining({ contractPoolId: '1', tokenAddress: 'GTOKEN' }),
      'GDONOR',
      '10000000',
    );
  });

  it('returns 404 when pool does not exist for donate', async () => {
    poolsService.findByContractId.mockResolvedValue(null);
    const token = signToken('GDONOR');
    const dto: DonatePoolDto = { amount: '10000000' };

    await request(app.getHttpServer())
      .post('/pools/999/donate')
      .set('Authorization', `Bearer ${token}`)
      .send(dto)
      .expect(404);

    expect(poolsService.buildDonateTx).not.toHaveBeenCalled();
  });
});

describe('PoolsController GET /pools/categories', () => {
  it('returns categories from PoolsService', async () => {
    const categories = [
      { category: 'healthcare', count: 4 },
      { category: 'education', count: 2 },
    ];
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PoolsController],
      providers: [
        {
          provide: PoolsService,
          useValue: {
            getCategories: jest.fn().mockResolvedValue(categories),
            findOneMerged: jest.fn(),
          },
        },
        { provide: ContractService, useValue: {} },
        { provide: JwtService, useValue: {} },
      ],
    }).compile();

    const app = module.createNestApplication();
    await app.init();
    try {
      await request(app.getHttpServer())
        .get('/pools/categories')
        .expect(200)
        .expect(categories);
    } finally {
      await app.close();
    }
  });
});
