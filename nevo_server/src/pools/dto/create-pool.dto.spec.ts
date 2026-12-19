import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { ContractService } from '../../contract/contract.service';
import { PoolsController } from '../pools.controller';
import { PoolsService } from '../pools.service';

/**
 * Pins down the POST /pools body contract as it behaves under the global
 * ValidationPipe: which payloads are accepted, which are rejected, and that
 * unknown fields are forbidden.
 */
describe('CreatePoolDto (POST /pools body contract)', () => {
  let app: INestApplication;
  let create: jest.Mock;

  /** A minimal fully-valid payload that should always pass validation. */
  const validBody = {
    contractPoolId: 'pool-abc-123',
    creatorWallet: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCW7M',
    title: 'Clean Water Initiative',
    description: 'Providing clean drinking water to rural communities.',
    goal: '1000000000',
  };

  beforeEach(async () => {
    create = jest.fn().mockResolvedValue({ id: 1, ...validBody });

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [PoolsController],
      providers: [
        {
          provide: PoolsService,
          useValue: {
            create,
            findAll: jest.fn(),
            findOneMerged: jest.fn(),
            updateMeta: jest.fn(),
            findByContractId: jest.fn(),
            buildWithdrawTx: jest.fn(),
            buildClosePoolTx: jest.fn(),
          },
        },
        { provide: ContractService, useValue: {} },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    // Same configuration as main.ts.
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    jest.clearAllMocks();
  });

  it('accepts a fully valid payload and reaches the service', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send(validBody)
      .expect(201);

    expect(create).toHaveBeenCalledWith(validBody);
  });

  it('accepts an optional category and imageUrl alongside the required fields', async () => {
    const bodyWithOptionals = {
      ...validBody,
      category: 'health',
      imageUrl: 'https://example.com/image.png',
    };

    await request(app.getHttpServer())
      .post('/pools')
      .send(bodyWithOptionals)
      .expect(201);

    expect(create).toHaveBeenCalledWith(bodyWithOptionals);
  });

  it('rejects a missing required field (contractPoolId) with 400', async () => {
    const bodyWithoutId: Record<string, unknown> = { ...validBody };
    delete bodyWithoutId.contractPoolId;
    await request(app.getHttpServer())
      .post('/pools')
      .send(bodyWithoutId)
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a missing required field (creatorWallet) with 400', async () => {
    const bodyWithoutWallet: Record<string, unknown> = { ...validBody };
    delete bodyWithoutWallet.creatorWallet;
    await request(app.getHttpServer())
      .post('/pools')
      .send(bodyWithoutWallet)
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a malformed creatorWallet with 400', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, creatorWallet: 'not-a-stellar-key' })
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  // Title boundary: limit - 1, limit, limit + 1 (contract MAX_TITLE_LENGTH = 256 bytes).
  it.each([
    ['limit - 1', 255, 201],
    ['limit', 256, 201],
    ['limit + 1', 257, 400],
  ])('title at %s (%i bytes) responds %i', async (_label, length, status) => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, title: 'A'.repeat(length) })
      .expect(status);

    expect(create).toHaveBeenCalledTimes(status === 201 ? 1 : 0);
  });

  it('measures the title in UTF-8 bytes, not characters', async () => {
    // 129 two-byte characters = 258 bytes: over the limit despite 129 chars.
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, title: 'é'.repeat(129) })
      .expect(400);
    // 128 two-byte characters = exactly 256 bytes.
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, title: 'é'.repeat(128) })
      .expect(201);
  });

  // Description boundary (contract MAX_DESCRIPTION_LENGTH = 500 bytes).
  it.each([
    ['limit - 1', 499, 201],
    ['limit', 500, 201],
    ['limit + 1', 501, 400],
  ])(
    'description at %s (%i bytes) responds %i',
    async (_label, length, status) => {
      await request(app.getHttpServer())
        .post('/pools')
        .send({ ...validBody, description: 'B'.repeat(length) })
        .expect(status);

      expect(create).toHaveBeenCalledTimes(status === 201 ? 1 : 0);
    },
  );

  it('measures the description in UTF-8 bytes, not characters', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, description: 'é'.repeat(251) })
      .expect(400);
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, description: 'é'.repeat(250) })
      .expect(201);
  });

  // Goal upper bound: the contract stores an i128.
  it('accepts the largest i128 goal', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, goal: '170141183460469231731687303715884105727' })
      .expect(201);
  });

  it('rejects a goal one above i128::MAX with 400', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, goal: '170141183460469231731687303715884105728' })
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a category that exceeds 100 characters with 400', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, category: 'C'.repeat(101) })
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  it('accepts a category exactly at the 100-character limit', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, category: 'C'.repeat(100) })
      .expect(201);
  });

  it('rejects an invalid imageUrl string with 400', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, imageUrl: 'not-a-url' })
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a non-numeric goal string with 400', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, goal: 'not-a-number' })
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a zero goal with 400', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, goal: '0' })
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a leading-zero goal ("01") with 400', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, goal: '01' })
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a leading-zero goal ("007") with 400', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, goal: '007' })
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  it('accepts a goal beyond Number.MAX_SAFE_INTEGER (string/regex validated)', async () => {
    const body = {
      ...validBody,
      goal: '99999999999999999999999999',
    };

    await request(app.getHttpServer()).post('/pools').send(body).expect(201);

    expect(create).toHaveBeenCalledWith(body);
  });

  it('rejects a negative goal with 400', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, goal: '-1' })
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  it('rejects unknown extra fields under forbidNonWhitelisted with 400', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, extraField: 'surprise' })
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a non-URL imageUrl with 400', async () => {
    await request(app.getHttpServer())
      .post('/pools')
      .send({ ...validBody, imageUrl: 'not a url' })
      .expect(400);

    expect(create).not.toHaveBeenCalled();
  });

  it('accepts a valid https imageUrl alongside the required fields', async () => {
    const body = { ...validBody, imageUrl: 'https://example.com/pool.png' };
    await request(app.getHttpServer()).post('/pools').send(body).expect(201);

    expect(create).toHaveBeenCalledWith(body);
  });

  it('accepts a null imageUrl (nullable optional field)', async () => {
    const body = { ...validBody, imageUrl: null };
    await request(app.getHttpServer()).post('/pools').send(body).expect(201);

    expect(create).toHaveBeenCalledWith(body);
  });
});
