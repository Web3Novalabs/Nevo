import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateProcessedEventsAndDeadLetters1800000000009
  implements MigrationInterface
{
  name = 'CreateProcessedEventsAndDeadLetters1800000000009';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(
      `CREATE TABLE "processed_events" (
        "event_id" character varying(100) NOT NULL,
        "ledger" bigint,
        "tx_hash" character varying(64),
        "topic" character varying(64) NOT NULL,
        "processed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_processed_events" PRIMARY KEY ("event_id")
      )`,
    );
    await queryRunner.query(
      `CREATE TABLE "indexer_dead_letters" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "event_id" character varying(100) NOT NULL,
        "raw_xdr" text,
        "topic" character varying(64) NOT NULL,
        "payload" jsonb NOT NULL,
        "error" text NOT NULL,
        "attempts" integer NOT NULL DEFAULT 1,
        "replayed_at" TIMESTAMP WITH TIME ZONE,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_indexer_dead_letters" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_indexer_dead_letters_event_id" ON "indexer_dead_letters" ("event_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "indexer_dead_letters"`);
    await queryRunner.query(`DROP TABLE "processed_events"`);
  }
}
