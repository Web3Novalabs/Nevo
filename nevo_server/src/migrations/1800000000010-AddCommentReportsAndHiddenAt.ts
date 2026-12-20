import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCommentReportsAndHiddenAt1800000000010
  implements MigrationInterface
{
  name = 'AddCommentReportsAndHiddenAt1800000000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "comments" ADD COLUMN "hidden_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `CREATE TABLE "comment_reports" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "comment_id" uuid NOT NULL,
        "reporter_wallet" character varying(255) NOT NULL,
        "reason" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_comment_reports" PRIMARY KEY ("id"),
        CONSTRAINT "FK_comment_reports_comment_id" FOREIGN KEY ("comment_id") REFERENCES "comments"("id") ON DELETE CASCADE
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_comment_reports_comment_reporter" ON "comment_reports" ("comment_id", "reporter_wallet")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_comment_reports_comment_id" ON "comment_reports" ("comment_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_comment_reports_comment_id"`);
    await queryRunner.query(`DROP INDEX "UQ_comment_reports_comment_reporter"`);
    await queryRunner.query(`DROP TABLE "comment_reports"`);
    await queryRunner.query(`ALTER TABLE "comments" DROP COLUMN "hidden_at"`);
  }
}
