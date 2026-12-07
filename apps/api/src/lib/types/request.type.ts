import { Request } from 'express';

import { Numero } from '@/shared/entities/numero.entity';
import { Voie } from '@/shared/entities/voie.entity';
import { Toponyme } from '@/shared/entities/toponyme.entity';
import { BaseLocale } from '@/shared/entities/base_locale.entity';
import { DelegationClaims } from '@/lib/utils/delegation.utils';

export interface CustomRequest extends Request {
  token?: string;
  isAdmin?: boolean;
  // JWT de délégation de mes-donnees-geo (undefined = pas encore décodé,
  // null = absent ou invalide), voir getDelegation()
  delegation?: DelegationClaims | null;
  numero?: Numero;
  toponyme?: Toponyme;
  baseLocale: BaseLocale;
  voie?: Voie;
}
