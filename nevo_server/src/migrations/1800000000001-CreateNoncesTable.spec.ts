import { QueryRunner } from 'typeorm';
import { CreateNoncesTable1800000000001 } from './1800000000001-CreateNoncesTable';

describe('CreateNoncesTable1800000000001', () => {
  let migration: CreateNoncesTable1800000000001;
  let queryRunner: jest.Mocked<QueryRunner>;

  beforeEach(() => {
    migration = new CreateNoncesTable1800000000001();
    queryRunner = {
      query: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<QueryRunner>;
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  const getExecutedSql = (): string[] =>
    queryRunner.query.mock.calls.map((call) => call[0]);

  describe('up', () => {
    it('creates the nonces table with the expected columns and types', async () => {
      await migration.up(queryRunner);

      const sql = getExecutedSql();
      expect(sql).toHaveLength(3);

      const createTableSql = sql[0];

      expect(createTableSql).toMatch(/CREATE TABLE\s+"?nonces"?/i);
      expect(createTableSql).toMatch(/"id"\s+uuid\s+NOT NULL\s+DEFAULT\s+uuid_generate_v4\(\)/i);
      expect(createTableSql).toMatch(/"nonce"\s+character varying\(255\)\s+NOT NULL/i);
      expect(createTableSql).toMatch(/"public_key"\s+character varying\(56\)\s+NOT NULL/i);
      expect(createTableSql).toMatch(/"created_at"\s+TIMESTAMP\s+NOT NULL\s+DEFAULT\s+now\(\)/i);
      expect(createTableSql).toMatch(/"expires_at"\s+TIMESTAMP\s+NOT NULL/i);
      expect(createTableSql).toMatch(/"used"\s+boolean\s+NOT NULL\s+DEFAULT\s+false/i);
      expect(createTableSql).toMatch(/PRIMARY KEY\s+\("id"\)/i);
    });

    it('creates unique index on nonce and index on public_key', async () => {
      await migration.up(queryRunner);

      const sql = getExecutedSql();
      expect(sql[1]).toMatch(/CREATE UNIQUE INDEX\s+"IDX_d4de55e1fe2897bbab03766a97"\s+ON\s+"nonces"\s+\("nonce"\)/i);
      expect(sql[2]).toMatch(/CREATE INDEX\s+"IDX_b4f66db42abccde1b492075f4d"\s+ON\s+"nonces"\s+\("public_key"\)/i);
    });
  });

  describe('down', () => {
    it('drops indexes and table in reverse order', async () => {
      await migration.down(queryRunner);

      const sql = getExecutedSql();
      expect(sql).toHaveLength(3);
      expect(sql[0]).toMatch(/DROP INDEX\s+"public"\."IDX_b4f66db42abccde1b492075f4d"/i);
      expect(sql[1]).toMatch(/DROP INDEX\s+"public"\."IDX_d4de55e1fe2897bbab03766a97"/i);
      expect(sql[2]).toMatch(/DROP TABLE\s+"nonces"/i);
    });
  });
});
