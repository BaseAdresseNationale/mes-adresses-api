import { Injectable, NestMiddleware } from '@nestjs/common';
import { Response, NextFunction } from 'express';

import { CustomRequest } from '@/lib/types/request.type';
import { getDelegation, isSuperAdmin } from '@/lib/utils/is-admin.utils';

// Pour les routes qui visent une commune sans BAL existante (ex : création) :
// admin si superadmin ou si le JWT de délégation porte sur la commune du body.
// Le contrôle est ensuite fait par AdminGuard, comme pour les routes de BAL.
@Injectable()
export class CommuneMiddleware implements NestMiddleware {
  use(req: CustomRequest, res: Response, next: NextFunction) {
    const commune = req.body?.commune;
    req.isAdmin =
      isSuperAdmin(req) ||
      (typeof commune === 'string' && getDelegation(req)?.commune === commune);
    next();
  }
}
