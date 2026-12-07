import { MigrationInterface, QueryRunner } from 'typeorm';

// Plus de corbeille : les éléments archivés (deleted_at renseigné) sont
// supprimés définitivement, puis la colonne deleted_at est retirée.
export class RemoveSoftDelete1796000000001 implements MigrationInterface {
  name = 'RemoveSoftDelete1796000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // BAL archivées : voies, toponymes, numéros et positions suivent en cascade
    await queryRunner.query(
      `DELETE FROM "bases_locales" WHERE "deleted_at" IS NOT NULL`,
    );
    // Voies archivées : leurs numéros suivent en cascade
    await queryRunner.query(
      `DELETE FROM "voies" WHERE "deleted_at" IS NOT NULL`,
    );
    // Numéros archivés restants (voie active)
    await queryRunner.query(
      `DELETE FROM "numeros" WHERE "deleted_at" IS NOT NULL`,
    );
    // Toponymes archivés : numeros.toponyme_id est en ON DELETE NO ACTION,
    // on détache d'abord les numéros qui y seraient encore rattachés
    await queryRunner.query(
      `UPDATE "numeros" SET "toponyme_id" = NULL WHERE "toponyme_id" IN (SELECT "id" FROM "toponymes" WHERE "deleted_at" IS NOT NULL)`,
    );
    await queryRunner.query(
      `DELETE FROM "toponymes" WHERE "deleted_at" IS NOT NULL`,
    );

    for (const table of ['bases_locales', 'voies', 'toponymes', 'numeros']) {
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP COLUMN "deleted_at"`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Les éléments supprimés ne sont pas récupérables
    for (const table of ['bases_locales', 'voies', 'toponymes', 'numeros']) {
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD "deleted_at" TIMESTAMP`,
      );
    }
  }
}
