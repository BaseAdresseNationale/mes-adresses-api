import { BaseLocale } from '@/shared/entities/base_locale.entity';
import { Revision } from '@/shared/modules/api_depot/api-depot.types';

// Une révision est celle d'une BAL si elle a été publiée par cette BAL (balId)
// et si c'est la dernière révision que la BAL a publiée (lastUploadedRevisionId)
export function isRevisionOfBal(
  revision: Revision | null,
  baseLocale: Pick<BaseLocale, 'id' | 'sync'>,
): boolean {
  if (!revision) {
    return false;
  }

  return (
    revision.context?.extras?.balId === baseLocale.id &&
    revision.id === baseLocale.sync?.lastUploadedRevisionId
  );
}
