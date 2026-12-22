import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPoolTokenAddress1800000000011 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE pools ADD COLUMN token_address varchar(56)',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE pools DROP COLUMN token_address');
  }
}
