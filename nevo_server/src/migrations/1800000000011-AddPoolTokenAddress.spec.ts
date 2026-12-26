import type { QueryRunner } from 'typeorm';
import { AddPoolTokenAddress1800000000011 } from './1800000000011-AddPoolTokenAddress';

describe('AddPoolTokenAddress1800000000011 migration', () => {
  it('adds and drops the nullable token_address column', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    const runner = { query } as unknown as QueryRunner;
    const migration = new AddPoolTokenAddress1800000000011();

    await migration.up(runner);
    expect(query).toHaveBeenCalledWith(
      'ALTER TABLE pools ADD COLUMN token_address varchar(56)',
    );

    await migration.down(runner);
    expect(query).toHaveBeenCalledWith(
      'ALTER TABLE pools DROP COLUMN token_address',
    );
  });
});
