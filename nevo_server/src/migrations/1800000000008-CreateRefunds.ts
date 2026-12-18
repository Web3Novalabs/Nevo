import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRefunds1800000000008 implements MigrationInterface {
  name = 'CreateRefunds1800000000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "refunds" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "pool_id" character varying(255) NOT NULL,
        "donor_wallet" character varying(56) NOT NULL,
        "amount" numeric(39,0) NOT NULL,
        "refund_tx_hash" character varying(64) NOT NULL,
        "reconciliation_drift" numeric(39,0) NOT NULL DEFAULT 0,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_refunds_id" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_refunds_refund_tx_hash" ON "refunds" ("refund_tx_hash")`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_refunds_pool_id" ON "refunds" ("pool_id")`);
    await queryRunner.query(
      `CREATE INDEX "IDX_refunds_donor_wallet" ON "refunds" ("donor_wallet")`,
    );
    await queryRunner.query(
      `ALTER TABLE "donations" ADD COLUMN "refunded_at" TIMESTAMP, ADD COLUMN "refund_tx_hash" character varying(64)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "donations" DROP COLUMN "refund_tx_hash", DROP COLUMN "refunded_at"`,
    );
    await queryRunner.query(`DROP TABLE "refunds"`);
  }
}
