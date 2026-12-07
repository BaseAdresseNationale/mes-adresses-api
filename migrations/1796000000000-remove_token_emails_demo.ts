import { MigrationInterface, QueryRunner } from 'typeorm';

// L'accès aux BAL passe désormais par l'Espace Opérateur (JWT de délégation
// de mes-donnees-geo) ou le superadmin : le token de BAL, les emails des
// administrateurs et les BAL de démonstration disparaissent.
export class RemoveTokenEmailsDemo1796000000000 implements MigrationInterface {
  name = 'RemoveTokenEmailsDemo1796000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Les voies, toponymes, numéros et positions suivent par CASCADE
    await queryRunner.query(
      `DELETE FROM "bases_locales" WHERE "status" = 'demo'`,
    );

    await queryRunner.query(`ALTER TABLE "bases_locales" DROP COLUMN "token"`);
    await queryRunner.query(`ALTER TABLE "bases_locales" DROP COLUMN "emails"`);

    // Postgres ne permet pas de retirer une valeur d'un enum : on le recrée
    await queryRunner.query(
      `ALTER TYPE "public"."bases_locales_status_enum" RENAME TO "bases_locales_status_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."bases_locales_status_enum" AS ENUM('draft', 'published', 'replaced')`,
    );
    await queryRunner.query(
      `ALTER TABLE "bases_locales" ALTER COLUMN "status" TYPE "public"."bases_locales_status_enum" USING "status"::"text"::"public"."bases_locales_status_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."bases_locales_status_enum_old"`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."bases_locales_status_enum" RENAME TO "bases_locales_status_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."bases_locales_status_enum" AS ENUM('draft', 'published', 'demo', 'replaced')`,
    );
    await queryRunner.query(
      `ALTER TABLE "bases_locales" ALTER COLUMN "status" TYPE "public"."bases_locales_status_enum" USING "status"::"text"::"public"."bases_locales_status_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."bases_locales_status_enum_old"`,
    );

    // Les tokens et emails supprimés ne sont pas récupérables : colonnes recréées vides
    await queryRunner.query(
      `ALTER TABLE "bases_locales" ADD "emails" text array`,
    );
    await queryRunner.query(
      `ALTER TABLE "bases_locales" ADD "token" character varying(20)`,
    );
  }
}
