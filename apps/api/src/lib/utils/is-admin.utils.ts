import { Logger } from '@nestjs/common';

import { CustomRequest } from '@/lib/types/request.type';
import { BaseLocale } from '@/shared/entities/base_locale.entity';
import {
  DelegationClaims,
  parseDelegationToken,
} from '@/lib/utils/delegation.utils';

const logger = new Logger('Delegation');

export function isSuperAdmin(req: CustomRequest) {
  const adminToken = process.env.ADMIN_TOKEN;
  // Sans ADMIN_TOKEN configuré, personne n'est superadmin
  // (sinon "Bearer undefined" serait accepté)
  return (
    Boolean(adminToken) && req.headers.authorization === `Bearer ${adminToken}`
  );
}

// JWT de délégation de mes-donnees-geo, décodé une seule fois par requête.
// null si le header Authorization n'en contient pas de valide.
export function getDelegation(req: CustomRequest): DelegationClaims | null {
  if (req.delegation === undefined) {
    req.delegation = parseDelegationToken(req.headers.authorization);
  }

  return req.delegation;
}

function isDelegatedAdmin(req: CustomRequest, baseLocale: BaseLocale) {
  const delegation = getDelegation(req);
  if (!delegation || delegation.commune !== baseLocale.commune) {
    return false;
  }

  // Traçabilité des modifications faites via mes-donnees-geo
  if (req.method !== 'GET') {
    logger.log(
      `${req.method} ${req.originalUrl} sur la BAL ${baseLocale.id} (commune ${
        delegation.commune
      }) par ${delegation.email ?? delegation.sub} [jti ${
        delegation.jti ?? '-'
      }]`,
    );
  }

  return true;
}

export function isAdmin(req: CustomRequest, baseLocale: BaseLocale) {
  return (
    req.headers.authorization === `Bearer ${baseLocale.token}` ||
    isSuperAdmin(req) ||
    isDelegatedAdmin(req, baseLocale)
  );
}
